import { devSearchApi } from "./search.ts";
import { devOperationRegisters } from "./operation-registers.ts";
import { devMastersApi } from "./masters.ts";
import { devOrdersApi } from "./orders.ts";
import { createDevChallanTypes } from "./challan-types.ts";
import { createDevJobWorkFlow } from "./job-work-flow.ts";
import type { DevStateSnapshot } from "./state-store.ts";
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
  createBlankRecords,
  type DevRecords,
  DEV_CODE,
  DEV_LOGIN,
  DEV_TOKEN,
} from "./records.ts";
import {
  isLoginCode,
  normalizeLoginCode,
} from "@kataria-syntex/shared/auth-core";
import { canView } from "@kataria-syntex/shared/access";
import { historyQuerySchema } from "@kataria-syntex/shared/history";
import { requiredAccess } from "./access.ts";
import { devHistory, diffSnapshots } from "./history.ts";
import { devUsersApi } from "./users.ts";
import { devAiApi } from "./ai.ts";

const DAY = 86_400_000;

/** Local Dev mode responses with snapshot export/import. Never imported by production builds. */
export type DevInstance = ReturnType<typeof createDevInstance>;

export function createDevInstance(data: DevRecords = createBlankRecords()) {
  const app = new Hono();
  // Pre-authentication paths stay reachable after sign-out: the same set the
  // client treats as login flows, where a wrong code never ends a session.
  const openPaths = new Set([
    "/api/health",
    "/api/auth/config",
    "/api/auth/dev/session",
    "/api/auth/login/start",
    "/api/auth/login/claim",
    "/api/auth/qr/start",
    "/api/auth/qr/status",
  ]);
  app.use("/api/*", async (c, next) => {
    if (openPaths.has(c.req.path)) return next();
    if (getCookie(c, "dev-signed-out") === "1")
      return c.json({ error: "unauthorized" }, 401);
    // As the server does: the client refreshes its profile when this moves.
    c.header("X-Auth-Version", String(data.user.authVersion));
    const allowed = requiredAccess(c.req.method, c.req.path.slice(5));
    if (allowed && !allowed(data.user))
      return c.json({ error: "forbidden" }, 403);
    await next();
  });
  const history = devHistory(
    data.history,
    (id) => data.companies.find((row) => row.id === id)?.name ?? null,
  );
  // Writes to business records: History compares the records before and after.
  app.use("/api/*", async (c, next) => {
    const recorded =
      c.req.method !== "GET" &&
      /^\/api\/(orders|job-work|challans|color-recipes|masters|recycle-bin)\b/.test(
        c.req.path,
      );
    if (!recorded) return next();
    const before = exportState();
    await next();
    if (c.res.ok)
      history.record(data.user.name, diffSnapshots(before, exportState()));
  });
  // Signing out ends the local Dev mode session in this browser, the same as
  // a real revoked session. Reopening Dev mode starts a fresh one.
  app.post("/api/auth/logout", (c) => {
    setCookie(c, "dev-signed-out", "1", {
      httpOnly: true,
      sameSite: "Lax",
      path: "/api",
    });
    return c.json({ ok: true });
  });
  app.post("/api/auth/dev/session", (c) => {
    deleteCookie(c, "dev-signed-out", { path: "/api" });
    return c.json({ ok: true });
  });
  const masters = devMastersApi(data);
  let findOrder:
    | ((
        id: string,
      ) => { companyId: string; orderNo: string; partyId: string } | null)
    | null = null;
  let flowRef: ReturnType<typeof createDevJobWorkFlow> | null = null;
  const types = createDevChallanTypes(data.challanTypes, (company) =>
    operations.heldNumbers(company),
  );
  const operations: ReturnType<typeof devOperationRegisters> =
    devOperationRegisters(
      data,
      types,
      (id) => findOrder?.(id) ?? null,
      masters.findMaster,
      () => flowRef,
    );
  const orders = devOrdersApi(
    data,
    operations,
    masters,
    (companyId, orderId, status, targetCones, targetKg) =>
      flowRef
        ? flowRef.orderProgressFor(
            companyId,
            orderId,
            status,
            targetCones,
            targetKg,
          )
        : {
            orderedCones: targetCones,
            orderedKg: targetKg,
            sentCones: 0,
            sentKg: 0,
            toSendCones:
              targetCones !== null && targetCones > 0 ? targetCones : null,
            toSendKg: targetKg !== null && targetKg > 0 ? targetKg : null,
            pendingCones: 0,
            pendingKg: 0,
            goodCones: 0,
            goodKg: 0,
            readyCones: 0,
            readyKg: 0,
            rejectedCones: 0,
            rejectedOpenCones: 0,
            lostCones: 0,
            lostKg: 0,
            deliveredCones: 0,
            deliveredKg: 0,
            counted: true,
            hasReturn: false,
            hasOpenLot: false,
          },
    (companyId, orderId) =>
      flowRef ? flowRef.orderWeightDiffKg(companyId, orderId) : null,
    () => flowRef,
  );
  findOrder = (id) => {
    const order = orders.findOrder(id);
    return order
      ? {
          companyId: order.companyId,
          orderNo: order.orderNo,
          partyId: order.partyId,
        }
      : null;
  };
  const flow = createDevJobWorkFlow(
    data,
    types,
    () => ({
      allActiveOrders: orders.allActiveOrders,
      findOrder: orders.findOrder,
    }),
    operations.consumeJobWorkDraft,
  );
  flowRef = flow;
  for (const seed of data.operationSeeds) {
    if (seed.kind !== "challan" || seed.record.challanType !== "delivery")
      continue;
    flow.syncDeliveryChallan(
      seed.record.companyId,
      seed.record.id,
      seed.record.rows,
      seed.record.tareItems,
      seed.record.finishOrderIds,
      seed.record.updatedAt,
    );
  }
  app.get("/api/orders/rows", flow.orderRowsHandler);
  app.route("/api/orders", orders.app);
  app.route("/api/job-work", flow.jobWorkApp);

  app.get("/api/health", (c) => c.json({ ok: true }));
  app.get("/api/auth/me", (c) => c.json({ user: data.user }));
  app.get("/api/auth/config", (c) => c.json({ turnstileSiteKey: null }));
  // Unified code login: one flow. The start answer is the same generic
  // challenge for every identifier, so it reveals neither existence nor
  // account details. Dev mode holds one local account and one well-known
  // code, which keeps every code prompt drivable without a delivery channel.
  const loginCodeSchema = z
    .string()
    .max(24)
    .transform(normalizeLoginCode)
    .refine(isLoginCode);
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
      parsed.data.code !== DEV_CODE
    )
      return c.json({ error: "invalid_code" }, 401);
    loginChallenges.delete(parsed.data.requestId);
    deleteCookie(c, "dev-signed-out", { path: "/api" });
    const payload: AuthSessionPayload = { user: data.user, token: DEV_TOKEN };
    return c.json(payload);
  });
  app.get("/api/auth/devices", (c) => c.json({ devices: data.devices }));
  // QR sign-in: one flow, and the client never chooses a purpose. Dev mode
  // keeps one standing request that the approve screen looks up and approves
  // while the waiting side polls for the decision.
  let qrApproved = false;
  // The standing request stays open for the whole local session.
  const qrExpiresAt = Date.now() + 30 * DAY;
  const normalizeQrCode = (value: string) =>
    value.replace(/[\s-]/g, "").toUpperCase();
  const devQrCode = normalizeQrCode(DEV_LOGIN.code);
  app.post("/api/auth/qr/start", async (c) => {
    const parsed = z
      .object({
        turnstileToken: z.string().max(2048).optional(),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const result: QrLoginStartResult = {
      code: DEV_LOGIN.code,
      claimSecret: DEV_LOGIN.claimSecret,
      payload: `${new URL(c.req.url).origin}/login/scan/${DEV_LOGIN.id}`,
      expiresAt: new Date(qrExpiresAt).toISOString(),
      ticket: DEV_LOGIN.ticket,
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
      ("id" in parsed.data && parsed.data.id === DEV_LOGIN.id) ||
      ("code" in parsed.data &&
        normalizeQrCode(parsed.data.code) === devQrCode);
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
        id: DEV_LOGIN.id,
        status: "expired",
        deviceLabel: DEV_LOGIN.deviceLabel,
        platform: "desktop",
        expiresAt: new Date(qrExpiresAt).toISOString(),
        accountName: data.user.name,
      };
    } else {
      info = {
        id: DEV_LOGIN.id,
        status: qrApproved ? "approved" : "pending",
        deviceLabel: DEV_LOGIN.deviceLabel,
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
        ? normalizeQrCode(ref.code) === devQrCode
        : ref.id === DEV_LOGIN.id;
    if (!found) return c.json({ error: "qr_code_invalid" }, 400);
    if ("suffix" in ref && ref.suffix !== DEV_LOGIN.code.slice(-4))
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
      normalizeQrCode(parsed.data.code) !== devQrCode ||
      parsed.data.claimSecret !== DEV_LOGIN.claimSecret ||
      parsed.data.ticket !== DEV_LOGIN.ticket
    )
      return c.json({ error: "invalid_code" }, 401);
    let result: QrClaimResult;
    if (qrExpiresAt <= Date.now()) {
      result = { status: "expired" };
    } else if (!qrApproved) {
      result = { status: "pending" };
    } else {
      deleteCookie(c, "dev-signed-out", { path: "/api" });
      result = { status: "ok", user: data.user, token: DEV_TOKEN };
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

  app.route("/api/users", devUsersApi(data, history));
  app.route(
    "/api/ai",
    devAiApi(
      () => data.user.name,
      (changes) => history.record(data.user.name, changes),
    ),
  );
  app.get("/api/history", (c) => {
    const parsed = historyQuerySchema.safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    return c.json(history.list(parsed.data));
  });
  app.route("/api/search", devSearchApi({ data, orders, operations, flow }));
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
      ...flow.recycleItems(criteria.company),
      ...masters.recycleItems(),
    ].filter((item) => {
      // Only what this person could restore is listed.
      const rule = requiredAccess("POST", `recycle-bin/${item.entity}`);
      return !rule || rule(data.user);
    });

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
        cmp = a.purgeAt.localeCompare(b.purgeAt);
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
          (Date.parse(item.deletedAt) <= cutoff ||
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
          purgeAt: typeof cursor.value === "string" ? cursor.value : "",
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
  app.post("/api/recycle-bin/job_work/:id/restore", (c) => {
    const company = z
      .string()
      .trim()
      .min(1)
      .max(36)
      .safeParse(c.req.query("company"));
    if (!company.success) return c.json({ error: "invalid_request" }, 400);
    try {
      if (!flow.restoreRecord(c.req.param("id"), company.data))
        return c.json({ error: "not_found" }, 404);
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        "status" in error &&
        typeof error.code === "string" &&
        typeof error.status === "number"
      ) {
        return c.json({ error: error.code }, error.status as 400 | 404 | 409);
      }
      throw error;
    }
    return c.json({ status: "restored" });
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

  function exportState(): DevStateSnapshot {
    const ops = operations.exportState();
    const ord = orders.exportState();
    const fl = flow.exportState();
    const heldTypes = types.exportState();
    return {
      masters: masters.exportState(),
      colorRecipes: ops.colorRecipes,
      orders: ord.orders,
      orderNumbering: ord.orderNumbering,
      orderCounters: ord.counters,
      operationRecords: ops.records,
      drafts: ops.drafts,
      operationNumbers: heldTypes.numbers,
      challanTypes: heldTypes.challanTypes,
      flowRecords: fl.records,
      flowLots: fl.lots,
      flowReturns: fl.returns,
      flowDeliveryLines: fl.deliveryLines,
      flowCounters: fl.counters,
      users: structuredClone(data.managedUsers),
      history: structuredClone(data.history),
    };
  }

  function importState(snapshot: DevStateSnapshot) {
    data.managedUsers.splice(0, data.managedUsers.length, ...snapshot.users);
    data.history.splice(0, data.history.length, ...snapshot.history);
    masters.replaceState(snapshot.masters);
    operations.replaceState({
      records: snapshot.operationRecords,
      drafts: snapshot.drafts,
      colorRecipes: snapshot.colorRecipes,
    });
    types.replaceState({
      numbers: snapshot.operationNumbers,
      challanTypes: snapshot.challanTypes,
    });
    orders.replaceState({
      orders: snapshot.orders,
      orderNumbering: snapshot.orderNumbering,
      counters: snapshot.orderCounters,
    });
    flow.replaceState({
      records: snapshot.flowRecords,
      lots: snapshot.flowLots,
      returns: snapshot.flowReturns,
      deliveryLines: snapshot.flowDeliveryLines,
      counters: snapshot.flowCounters,
    });
    // Ensure DCBOX/LOT counters never lag behind restored delivery challans.
    for (const entry of snapshot.operationRecords) {
      if (entry.kind === "challan" && "rows" in entry.record) {
        for (const row of entry.record.rows) {
          flow.bumpCounterPast(entry.record.companyId, "DCBOX", row.boxNo);
          flow.bumpCounterPast(entry.record.companyId, "LOT", row.lotNo);
        }
      }
    }
  }

  return { app, data, orders, flow, exportState, importState };
}
