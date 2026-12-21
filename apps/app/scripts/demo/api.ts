import { demoSearchApi } from "./search.ts";
import { demoOverviewApi } from "./overview.ts";
import { demoOperationRegisters } from "./operation-registers.ts";
import { demoMastersApi } from "./masters.ts";
import { demoOrdersApi } from "./orders.ts";
import { demoAnalysisApi } from "./analysis.ts";
import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import {
  readScopedCursor,
  registerScope,
  registerWords,
  REGISTER_BATCH,
} from "../../src/server/lib/register-read.ts";
import { z } from "zod";
import {
  recycleBinCriteriaSchema,
  recycleBinCursorSchema,
  formatOrderNumber,
  LOGIN_OTP_LENGTH,
  type RecycleBinCriteria,
  type RecycleBinCursor,
  type QrLoginInfo,
  type RecycleItem,
  type AuthSessionPayload,
  type LoginStartResult,
  type QrApproveOutcome,
  type QrClaimResult,
  type QrLoginStartResult,
} from "@kataria-syntex/shared";
import {
  createDemoRecords,
  DEMO_CODE,
  DEMO_LOGIN,
  DEMO_TOKEN,
} from "./content/records.ts";

const DAY = 86_400_000;

/** Sample responses for UI review only. Never imported by the production API. */
export function createDemoApi() {
  const data = createDemoRecords();
  const app = new Hono();
  // Pre-authentication paths stay reachable after sign-out: the same set the
  // client treats as login flows, where a wrong code never ends a session.
  const openPaths = new Set([
    "/api/health",
    "/api/auth/config",
    "/api/auth/demo/session",
    "/api/auth/login/start",
    "/api/auth/login/claim",
    "/api/auth/qr/start",
    "/api/auth/qr/status",
  ]);
  app.use("/api/*", async (c, next) => {
    if (!openPaths.has(c.req.path) && getCookie(c, "demo-signed-out") === "1")
      return c.json({ error: "unauthorized" }, 401);
    await next();
  });
  // Signing out ends the sample session in this browser, the same as a real
  // revoked session. Reopening the sample workspace starts a fresh one.
  app.post("/api/auth/logout", (c) => {
    setCookie(c, "demo-signed-out", "1", {
      httpOnly: true,
      sameSite: "Lax",
      path: "/api",
    });
    return c.json({ ok: true });
  });
  app.post("/api/auth/demo/session", (c) => {
    deleteCookie(c, "demo-signed-out", { path: "/api" });
    return c.json({ ok: true });
  });
  const masters = demoMastersApi(data);
  let findOrder:
    ((id: string) => { companyId: string; orderNo: string } | null) | null =
    null;
  const operations = demoOperationRegisters(
    data,
    (id) => findOrder?.(id) ?? null,
    masters.findMaster,
  );
  const orders = demoOrdersApi(data, operations, masters);
  findOrder = (id) => {
    const order = orders.findOrder(id);
    return order
      ? { companyId: order.companyId, orderNo: formatOrderNumber(order.number) }
      : null;
  };
  app.route("/api/overview", demoOverviewApi({ data, orders, operations }));
  app.route("/api/orders", orders.app);

  app.get("/api/health", (c) => c.json({ ok: true }));
  app.get("/api/auth/me", (c) => c.json({ user: data.user }));
  app.get("/api/auth/config", (c) => c.json({ turnstileSiteKey: null }));
  // Unified code login: one flow. The start answer is the same generic
  // challenge for every identifier, so it reveals neither existence nor
  // account details. The sample workspace holds one account and one well-known
  // code, which keeps every demo code prompt drivable without a delivery
  // channel.
  const loginCodeSchema = z.string().length(LOGIN_OTP_LENGTH).regex(/^\d+$/);
  const loginChallenges = new Map<
    string,
    { claimSecret: string; ticket: string; expiresAt: number }
  >();
  app.post("/api/auth/login/start", async (c) => {
    const parsed = z
      .object({
        identifier: z.string().trim().min(1).max(200),
        requestId: z.string().min(1).max(64),
        claimSecret: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
        turnstileToken: z.string().max(2048).optional(),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const expiresAt = Date.now() + 300_000;
    const ticket = crypto.randomUUID();
    loginChallenges.set(parsed.data.requestId, {
      claimSecret: parsed.data.claimSecret,
      ticket,
      expiresAt,
    });
    const result: LoginStartResult = {
      requestId: parsed.data.requestId,
      expiresAt: new Date(expiresAt).toISOString(),
      ticket,
    };
    return c.json(result);
  });
  app.post("/api/auth/login/claim", async (c) => {
    const parsed = z
      .object({
        requestId: z.string().min(1).max(64),
        claimSecret: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
        code: loginCodeSchema,
        ticket: z.string().min(1).max(1400),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const challenge = loginChallenges.get(parsed.data.requestId);
    // One generic credential failure covers a stale request, a wrong secret
    // or ticket, an expired challenge and a wrong code, so the answer never
    // says which part failed.
    if (
      !challenge ||
      challenge.expiresAt <= Date.now() ||
      challenge.claimSecret !== parsed.data.claimSecret ||
      challenge.ticket !== parsed.data.ticket ||
      parsed.data.code !== DEMO_CODE
    )
      return c.json({ error: "invalid_code" }, 401);
    loginChallenges.delete(parsed.data.requestId);
    deleteCookie(c, "demo-signed-out", { path: "/api" });
    const payload: AuthSessionPayload = { user: data.user, token: DEMO_TOKEN };
    return c.json(payload);
  });
  app.get("/api/auth/devices", (c) => c.json({ devices: data.devices }));
  // QR sign-in: one flow, and the client never chooses a purpose. The sample
  // workspace keeps one standing request that the approve screen looks up and
  // approves while the waiting side polls for the decision.
  let qrApproved = false;
  // The standing sample request stays open for the whole review session.
  const qrExpiresAt = Date.now() + 30 * DAY;
  const normalizeQrCode = (value: string) =>
    value.replace(/[\s-]/g, "").toUpperCase();
  const demoQrCode = normalizeQrCode(DEMO_LOGIN.code);
  app.post("/api/auth/qr/start", async (c) => {
    const parsed = z
      .object({
        turnstileToken: z.string().max(2048).optional(),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const result: QrLoginStartResult = {
      code: DEMO_LOGIN.code,
      claimSecret: DEMO_LOGIN.claimSecret,
      payload: `${new URL(c.req.url).origin}/login/scan/${DEMO_LOGIN.id}`,
      expiresAt: new Date(qrExpiresAt).toISOString(),
      ticket: DEMO_LOGIN.ticket,
    };
    return c.json(result);
  });
  app.get("/api/auth/qr/info", (c) => {
    const parsed = z
      .union([
        z.object({ id: z.string().min(1) }).strict(),
        z.object({ code: z.string().min(1) }).strict(),
      ])
      .safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const found =
      ("id" in parsed.data && parsed.data.id === DEMO_LOGIN.id) ||
      ("code" in parsed.data &&
        normalizeQrCode(parsed.data.code) === demoQrCode);
    let info: QrLoginInfo;
    if (!found) {
      info = {
        id: null,
        status: "not_found",
        deviceLabel: null,
        platform: null,
        expiresAt: null,
        accountName: null,
      };
    } else if (qrExpiresAt <= Date.now()) {
      info = {
        id: DEMO_LOGIN.id,
        status: "expired",
        deviceLabel: DEMO_LOGIN.deviceLabel,
        platform: "desktop",
        expiresAt: new Date(qrExpiresAt).toISOString(),
        accountName: data.user.name,
      };
    } else {
      info = {
        id: DEMO_LOGIN.id,
        status: qrApproved ? "approved" : "pending",
        deviceLabel: DEMO_LOGIN.deviceLabel,
        platform: "desktop",
        expiresAt: new Date(qrExpiresAt).toISOString(),
        accountName: data.user.name,
      };
    }
    return c.json(info);
  });
  app.post("/api/auth/qr/approve", async (c) => {
    const parsed = z
      .union([
        z
          .object({
            id: z.string().min(1),
            suffix: z.string().min(1).max(8),
          })
          .strict(),
        z.object({ code: z.string().min(1).max(64) }).strict(),
      ])
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const ref = parsed.data;
    const found =
      "code" in ref
        ? normalizeQrCode(ref.code) === demoQrCode
        : ref.id === DEMO_LOGIN.id;
    if (!found) return c.json({ error: "qr_code_invalid" }, 400);
    if ("suffix" in ref && ref.suffix !== DEMO_LOGIN.code.slice(-4))
      return c.json({ error: "qr_code_mismatch" }, 400);
    if (qrExpiresAt <= Date.now())
      return c.json({ error: "qr_code_expired" }, 400);
    if (qrApproved) return c.json({ error: "qr_already_approved" }, 409);
    qrApproved = true;
    const outcome: QrApproveOutcome = {
      grantedTo: data.user.id,
      grantedName: data.user.name,
      grantedSelf: true,
    };
    return c.json(outcome);
  });
  app.post("/api/auth/qr/status", async (c) => {
    const parsed = z
      .object({
        code: z.string().min(1).max(64),
        claimSecret: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
        ticket: z.string().min(1).max(1400),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    // A wrong code, claim secret or ticket is one generic credential failure.
    if (
      normalizeQrCode(parsed.data.code) !== demoQrCode ||
      parsed.data.claimSecret !== DEMO_LOGIN.claimSecret ||
      parsed.data.ticket !== DEMO_LOGIN.ticket
    )
      return c.json({ error: "invalid_code" }, 401);
    let result: QrClaimResult;
    if (qrExpiresAt <= Date.now()) {
      result = { status: "expired" };
    } else if (!qrApproved) {
      result = { status: "pending" };
    } else {
      deleteCookie(c, "demo-signed-out", { path: "/api" });
      result = { status: "ok", user: data.user, token: DEMO_TOKEN };
    }
    return c.json(result);
  });
  app.delete("/api/auth/devices/:id", (c) => {
    const index = data.devices.findIndex(
      (device) => device.id === c.req.param("id"),
    );
    const device = data.devices[index];
    if (!device) return c.json({ error: "not_found" }, 404);
    if (device.isCurrent) return c.json({ error: "forbidden" }, 403);
    data.devices.splice(index, 1);
    return c.json({ ok: true, revokedCurrent: false });
  });

  app.route("/api/search", demoSearchApi({ data, orders, operations }));
  app.route(
    "/api/analysis",
    demoAnalysisApi({
      data,
      operations,
      orders,
      allMasters: masters.allMasters,
    }),
  );
  app.route("/api", masters.app);
  app.route("/api", operations.app);
  app.get("/api/recycle-bin", async (c) => {
    const parsed = recycleBinCriteriaSchema.safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const criteria = parsed.data;
    const scope = await registerScope(
      { userId: data.user.id, authVersion: data.user.authVersion },
      "recycle-bin",
      criteria,
    );
    const cursor = readScopedCursor(
      c.req.query("cursor"),
      scope,
      recycleBinCursorSchema,
    );
    if (cursor === null) return c.json({ error: "invalid_request" }, 400);

    const nowMs = Date.now();
    const cutoff = nowMs - 30 * DAY;
    const weekUpper = nowMs - (30 - 7) * DAY;
    const allItems: RecycleItem[] = [
      ...orders.recycleItems(criteria.company),
      ...operations.recycleItems(criteria.company),
      ...masters.recycleItems(),
    ];

    const words = registerWords(criteria.q);
    const compare = (
      a: RecycleItem,
      b: RecycleItem,
      sort: RecycleBinCriteria["sort"],
      direction: RecycleBinCriteria["direction"],
    ) => {
      const dir = direction === "asc" ? 1 : -1;
      let cmp = 0;
      if (sort === "purgeAt") {
        if (
          a.purgeAt !== b.purgeAt &&
          (a.purgeAt === null || b.purgeAt === null)
        )
          return a.purgeAt === null ? 1 : -1;
        cmp = (a.purgeAt ?? "").localeCompare(b.purgeAt ?? "");
      } else if (sort === "title") {
        cmp = a.title.toLowerCase().localeCompare(b.title.toLowerCase());
      } else {
        cmp = a.deletedAt.localeCompare(b.deletedAt);
      }
      return (
        dir * cmp ||
        b.deletedAt.localeCompare(a.deletedAt) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
      );
    };

    const matching = allItems
      .filter((item) => {
        if (criteria.deletedAfter && item.deletedAt < criteria.deletedAfter)
          return false;
        if (criteria.deletedBefore && item.deletedAt > criteria.deletedBefore)
          return false;
        if (
          criteria.deadline === "week" &&
          (item.purgeAt === null ||
            Date.parse(item.deletedAt) <= cutoff ||
            Date.parse(item.deletedAt) > weekUpper)
        ) {
          return false;
        }
        if (words.length) {
          const text = `${item.title} ${item.description}`.toLowerCase();
          if (!words.every((word) => text.includes(word))) return false;
        }
        return true;
      })
      .sort((a, b) => compare(a, b, criteria.sort, criteria.direction));

    const reverse = Boolean(cursor && cursor.edge === "prev");
    const cursorRef: RecycleItem | null = cursor
      ? {
          entity: cursor.entity,
          id: cursor.id,
          title: typeof cursor.value === "string" ? cursor.value : "",
          description: "",
          companyName: null,
          deletedAt: cursor.deletedAt,
          purgeAt: criteria.sort === "purgeAt" ? (cursor.value ?? null) : null,
        }
      : null;
    const windowItems = cursorRef
      ? matching.filter((item) => {
          const ord = compare(
            item,
            cursorRef,
            criteria.sort,
            criteria.direction,
          );
          return reverse ? ord < 0 : ord > 0;
        })
      : matching;
    const sliced = reverse
      ? windowItems.slice(-(REGISTER_BATCH + 1))
      : windowItems.slice(0, REGISTER_BATCH + 1);
    const hasMore = sliced.length > REGISTER_BATCH;
    const items = reverse
      ? sliced.slice(-REGISTER_BATCH)
      : sliced.slice(0, REGISTER_BATCH);
    const first = items[0];
    const last = items.at(-1);
    const makeCursor = (
      item: RecycleItem,
      edge?: "prev",
    ): RecycleBinCursor => ({
      scope,
      entity: item.entity,
      id: item.id,
      deletedAt: item.deletedAt,
      ...(criteria.sort === "deletedAt"
        ? {}
        : {
            value:
              criteria.sort === "title"
                ? item.title.toLowerCase()
                : item.purgeAt,
          }),
      ...(edge ? { edge } : {}),
    });

    return c.json({
      items,
      summary: {
        count: matching.length,
        total: allItems.length,
      },
      nextCursor:
        (reverse ? Boolean(last) : hasMore && Boolean(last)) && last
          ? makeCursor(last)
          : null,
      prevCursor:
        (reverse
          ? hasMore && Boolean(first)
          : Boolean(cursor) && Boolean(first)) && first
          ? makeCursor(first, "prev")
          : null,
    });
  });
  app.post("/api/recycle-bin/order/:id/restore", (c) => {
    const company = z
      .string()
      .trim()
      .min(1)
      .max(36)
      .safeParse(c.req.query("company"));
    if (!company.success) return c.json({ error: "invalid_request" }, 400);
    if (!orders.restore(c.req.param("id"), company.data))
      return c.json({ error: "not_found" }, 404);
    return c.json({ status: "restored" });
  });

  app.all("/api/auth/*", (c) => c.json({ error: "forbidden" }, 403));
  app.notFound((c) => c.json({ error: "not_found" }, 404));
  app.onError(() =>
    Response.json({ error: "invalid_request" }, { status: 400 }),
  );
  return app;
}
