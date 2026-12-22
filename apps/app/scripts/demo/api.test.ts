import { describe, expect, test } from "bun:test";
import { masterInputSchema } from "@kataria-syntex/shared";
import viteConfig from "../../vite.config.ts";
import { createDemoApi } from "./api.ts";
import { createDemoRecords, DEMO_CODE, DEMO_LOGIN } from "./content/records.ts";
import { demoOperationRegisters } from "./operation-registers.ts";
import { demoOrdersApi } from "./orders.ts";
import { demoOverviewApi } from "./overview.ts";

const jsonHeaders = { "Content-Type": "application/json" };
const postJson = (
  api: ReturnType<typeof createDemoApi>,
  path: string,
  body: object,
) =>
  api.request(path, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });

describe("local UI demo", () => {
  test("unified code login answers one generic challenge and claims the sample session", async () => {
    const api = createDemoApi();
    const claimSecret = "s".repeat(43);
    const start = (identifier: string) =>
      postJson(api, "/api/auth/login/start", {
        identifier,
        requestId: crypto.randomUUID(),
        claimSecret,
      });
    // Known and unknown identifiers get the same generic answer: the start
    // response reveals neither existence nor role.
    const known = await start("+919987654321");
    const unknown = await start("nobody@example.test");
    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    const knownBody = (await known.json()) as Record<string, unknown>;
    const unknownBody = (await unknown.json()) as Record<string, unknown>;
    expect(Object.keys(knownBody).sort()).toEqual([
      "expiresAt",
      "requestId",
      "ticket",
    ]);
    expect(Object.keys(unknownBody).sort()).toEqual(
      Object.keys(knownBody).sort(),
    );
    // An old-shaped start body is rejected.
    expect(
      (
        await postJson(api, "/api/auth/login/start", {
          identifier: "+919987654321",
          purpose: "owner",
        })
      ).status,
    ).toBe(400);

    const requestId = knownBody.requestId as string;
    const ticket = knownBody.ticket as string;
    // A wrong code, secret or ticket and a stale request all fail the same
    // way, with the login-flow 401 that never ends a session.
    for (const body of [
      { requestId, claimSecret, code: "00000000", ticket },
      { requestId, claimSecret: "x".repeat(43), code: DEMO_CODE, ticket },
      { requestId, claimSecret, code: DEMO_CODE, ticket: "stale-ticket" },
      {
        requestId: crypto.randomUUID(),
        claimSecret,
        code: DEMO_CODE,
        ticket,
      },
    ]) {
      const res = await postJson(api, "/api/auth/login/claim", body);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "invalid_code" });
    }
    const claimed = await postJson(api, "/api/auth/login/claim", {
      requestId,
      claimSecret,
      code: DEMO_CODE,
      ticket,
    });
    expect(claimed.status).toBe(200);
    const payload = (await claimed.json()) as {
      user: { id: string };
      token: string;
    };
    expect(payload.user.id).toBe("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    expect(payload.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // A consumed challenge cannot be replayed.
    expect(
      (
        await postJson(api, "/api/auth/login/claim", {
          requestId,
          claimSecret,
          code: DEMO_CODE,
          ticket,
        })
      ).status,
    ).toBe(401);
  });

  test("qr sign-in starts, approves and claims the standing sample request", async () => {
    const api = createDemoApi();
    const started = await postJson(api, "/api/auth/qr/start", {});
    expect(started.status).toBe(200);
    const startBody = (await started.json()) as Record<string, unknown>;
    expect(Object.keys(startBody).sort()).toEqual([
      "claimSecret",
      "code",
      "expiresAt",
      "payload",
      "ticket",
    ]);
    expect(startBody).toMatchObject({
      code: DEMO_LOGIN.code,
      claimSecret: DEMO_LOGIN.claimSecret,
      ticket: DEMO_LOGIN.ticket,
    });
    // The client never chooses a purpose; the server derives it.
    expect(
      (await postJson(api, "/api/auth/qr/start", { purpose: "owner" })).status,
    ).toBe(400);

    // Info lookup by id and by code, dashed or plain, carries no proof state.
    const info = await api.request(`/api/auth/qr/info?id=${DEMO_LOGIN.id}`);
    const infoBody = (await info.json()) as Record<string, unknown>;
    expect(infoBody).toEqual({
      id: DEMO_LOGIN.id,
      status: "pending",
      deviceLabel: DEMO_LOGIN.deviceLabel,
      platform: "desktop",
      expiresAt: expect.any(String),
      accountName: "Demo user",
    });
    for (const code of [DEMO_LOGIN.code, DEMO_LOGIN.code.replace(/-/g, "")]) {
      const lookup = await api.request(
        `/api/auth/qr/info?code=${encodeURIComponent(code)}`,
      );
      expect(((await lookup.json()) as { status: string }).status).toBe(
        "pending",
      );
    }
    const missing = await api.request(
      "/api/auth/qr/info?code=OTHER-ACCOUNT-CODE",
    );
    expect(await missing.json()).toEqual({
      id: null,
      status: "not_found",
      deviceLabel: null,
      platform: null,
      expiresAt: null,
      accountName: null,
    });

    // The waiting side polls before and after the decision.
    const pollBody = {
      code: DEMO_LOGIN.code,
      claimSecret: DEMO_LOGIN.claimSecret,
      ticket: DEMO_LOGIN.ticket,
    };
    const pending = await postJson(api, "/api/auth/qr/status", pollBody);
    expect(pending.status).toBe(200);
    expect(await pending.json()).toEqual({ status: "pending" });

    // Approve by full code; the outcome carries no code and no delivery.
    const approved = await postJson(api, "/api/auth/qr/approve", {
      code: DEMO_LOGIN.code,
    });
    expect(approved.status).toBe(200);
    expect(await approved.json()).toEqual({
      grantedTo: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      grantedName: "Demo user",
      grantedSelf: true,
    });
    // A second approval conflicts, and the waiting side now claims the session.
    expect(
      (await postJson(api, "/api/auth/qr/approve", { code: DEMO_LOGIN.code }))
        .status,
    ).toBe(409);
    const claimed = await postJson(api, "/api/auth/qr/status", pollBody);
    expect(claimed.status).toBe(200);
    const claimedBody = (await claimed.json()) as Record<string, unknown>;
    expect(claimedBody).toMatchObject({
      status: "ok",
      user: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
    });
    expect(claimedBody.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const infoAfter = await api.request(
      `/api/auth/qr/info?id=${DEMO_LOGIN.id}`,
    );
    expect(((await infoAfter.json()) as { status: string }).status).toBe(
      "approved",
    );
  });

  test("qr approve rejects unknown requests, wrong suffixes and old shapes", async () => {
    const api = createDemoApi();
    const approve = (body: object) =>
      postJson(api, "/api/auth/qr/approve", body);
    // Approve by id plus the shown suffix works on a fresh request.
    expect(
      (
        await approve({
          id: DEMO_LOGIN.id,
          suffix: DEMO_LOGIN.code.slice(-4),
        })
      ).status,
    ).toBe(200);
    const fresh = createDemoApi();
    const approveFresh = (body: object) =>
      postJson(fresh, "/api/auth/qr/approve", body);
    const wrongSuffix = await approveFresh({
      id: DEMO_LOGIN.id,
      suffix: "ZZZZ",
    });
    expect(wrongSuffix.status).toBe(400);
    expect(await wrongSuffix.json()).toEqual({ error: "qr_code_mismatch" });
    const unknownId = await approveFresh({
      id: "another-account",
      suffix: "ABCD",
    });
    expect(unknownId.status).toBe(400);
    expect(await unknownId.json()).toEqual({ error: "qr_code_invalid" });
    const unknownCode = await approveFresh({ code: "OTHER-ACCOUNT-CODE" });
    expect(unknownCode.status).toBe(400);
    expect(await unknownCode.json()).toEqual({ error: "qr_code_invalid" });
    // The old request shape (targetUserId, claimMethod) is rejected outright.
    expect(
      (
        await approveFresh({
          code: DEMO_LOGIN.code,
          targetUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          claimMethod: "qr",
        })
      ).status,
    ).toBe(400);
    // A wrong ticket on the waiting side is a credential failure.
    const badPoll = await postJson(fresh, "/api/auth/qr/status", {
      code: DEMO_LOGIN.code,
      claimSecret: DEMO_LOGIN.claimSecret,
      ticket: "stale-ticket",
    });
    expect(badPoll.status).toBe(401);
    expect(await badPoll.json()).toEqual({ error: "invalid_code" });
  });

  test("opens with a sample account and rejects account security actions", async () => {
    const api = createDemoApi();
    const me = await api.request("/api/auth/me");
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({
      user: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
    });
    // Retired auth paths answer through the forbidden catch-all.
    for (const path of [
      "password/change",
      "otp/request",
      "owner/totp/verify",
      "owner/enrollment/start",
      "owner/enrollment/confirm",
      "owner/prove",
      "owner/proof/start",
      "owner/proof/verify",
      "staff-login/start",
      "staff-login/claim",
      "staff-login/codes",
      "login/codes",
      "work-roles",
      "management-events",
      "telegram-admins",
    ]) {
      const result = await api.request(`/api/auth/${path}`, { method: "POST" });
      expect(result.status).toBe(403);
    }
    // In-app staff registration is gone; accounts come from the owner's
    // registration channel only.
    expect((await postJson(api, "/api/auth/staff", {})).status).toBe(403);
    // A malformed approve body is a bad request, not a forbidden one.
    expect(
      (await api.request("/api/auth/qr/approve", { method: "POST" })).status,
    ).toBe(400);
    expect((await api.request("/api/unimplemented")).status).toBe(404);
  });

  test("sign-out keeps the login flow reachable and a claim reopens the sample session", async () => {
    const api = createDemoApi();
    const logout = await api.request("/api/auth/logout", { method: "POST" });
    expect(logout.status).toBe(200);
    const cookie = logout.headers.get("set-cookie")?.split(";")[0] ?? "";
    // Pre-authentication paths stay open after sign-out.
    const claimSecret = "s".repeat(43);
    const start = await api.request("/api/auth/login/start", {
      method: "POST",
      headers: { ...jsonHeaders, Cookie: cookie },
      body: JSON.stringify({
        identifier: "+919987654321",
        requestId: crypto.randomUUID(),
        claimSecret,
      }),
    });
    expect(start.status).toBe(200);
    // Authenticated routes stay gated.
    expect(
      (
        await api.request("/api/auth/devices", {
          headers: { Cookie: cookie },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await api.request(`/api/auth/qr/info?id=${DEMO_LOGIN.id}`, {
          headers: { Cookie: cookie },
        })
      ).status,
    ).toBe(401);
    // Claiming the sample code reopens the session.
    const started = (await start.json()) as {
      requestId: string;
      ticket: string;
    };
    const claim = await api.request("/api/auth/login/claim", {
      method: "POST",
      headers: { ...jsonHeaders, Cookie: cookie },
      body: JSON.stringify({
        requestId: started.requestId,
        claimSecret,
        code: DEMO_CODE,
        ticket: started.ticket,
      }),
    });
    expect(claim.status).toBe(200);
    const reopened = claim.headers.get("set-cookie")?.split(";")[0] ?? "";
    expect(
      (await api.request("/api/auth/me", { headers: { Cookie: reopened } }))
        .status,
    ).toBe(200);
  });

  test("does not load environment files, proxy live APIs or enter production builds", async () => {
    if (typeof viteConfig !== "function")
      throw new Error("Expected a Vite config factory");
    const devMode = await viteConfig({
      command: "serve",
      mode: "dev-mode",
      isPreview: false,
    });
    expect(devMode.envDir).toBe(false);
    expect(devMode.envPrefix).toEqual([]);
    expect(devMode.server?.host).toBe("localhost");
    expect(devMode.server?.proxy).toBeUndefined();
    expect(devMode.define?.["import.meta.env.VITE_API_URL"]).toBe('""');
    await expect(
      viteConfig({ command: "build", mode: "dev-mode" }),
    ).rejects.toThrow("Dev mode is local-only. Use bun run dev:mode.");
    await expect(
      viteConfig({ command: "serve", mode: "dev-mode", isPreview: true }),
    ).rejects.toThrow("Dev mode is local-only. Use bun run dev:mode.");
    const production = await viteConfig({
      command: "build",
      mode: "production",
    });
    const plugins = await Promise.all(production.plugins ?? []);
    expect(
      plugins
        .flat()
        .some(
          (plugin) =>
            plugin &&
            typeof plugin === "object" &&
            "name" in plugin &&
            plugin.name === "kataria-local-demo",
        ),
    ).toBe(false);
    expect(production.define?.["import.meta.env.VITE_API_URL"]).toBeUndefined();
  });

  test("masters register endpoints paginate forward and backward across full datasets", async () => {
    const api = createDemoApi();
    let lastNumber = 0;
    for (let index = 0; index < 55; index += 1) {
      const color = await api.request("/api/masters/color", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          masterInputSchema.parse({
            kind: "color",
            name: `Page Shade ${String(index + 1).padStart(3, "0")}`,
          }),
        ),
      });
      expect(color.status).toBe(201);
    }

    const colorPage1 = (await (
      await api.request("/api/masters/color/register?direction=asc")
    ).json()) as {
      records: Array<{ id: string }>;
      nextCursor: { scope: string; id: string; name: string } | null;
      prevCursor: {
        scope: string;
        id: string;
        name: string;
        edge: "prev";
      } | null;
      count: number;
      total: number;
    };
    expect(colorPage1.records).toHaveLength(50);
    expect(colorPage1.prevCursor).toBeNull();
    expect(colorPage1.nextCursor).not.toBeNull();

    const colorPage2 = (await (
      await api.request(
        `/api/masters/color/register?direction=asc&cursor=${encodeURIComponent(JSON.stringify(colorPage1.nextCursor))}`,
      )
    ).json()) as typeof colorPage1;
    expect(colorPage2.records.length).toBeGreaterThan(0);
    expect(colorPage2.prevCursor?.edge).toBe("prev");

    const colorBack = (await (
      await api.request(
        `/api/masters/color/register?direction=asc&cursor=${encodeURIComponent(JSON.stringify(colorPage2.prevCursor))}`,
      )
    ).json()) as typeof colorPage1;
    expect(colorBack.records.map((row) => row.id)).toEqual(
      colorPage1.records.map((row) => row.id),
    );
    expect(colorBack.prevCursor).toBeNull();
  });

  test("recycle bin paginates forward and backward, applies 30-day retention, and sign-out gates protected routes", async () => {
    const api = createDemoApi();
    const refBase = Date.now();
    let lastNumber = 0;
    for (let index = 0; index < 55; index += 1) {
      const created = await api.request("/api/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Operation-Id": crypto.randomUUID(),
          "X-Operation-Created-At": new Date().toISOString(),
        },
        body: JSON.stringify({
          companyId: "demo-company",
          partyId: "demo-owner",
          date: "2026-10-28",
          dueDate: null,
          deliveryLocationId: null,
          notes: `BIN-${refBase}-${index + 1}`,
          lines: [
            {
              denier: "150/48",
              colorId: null,
              targetKg: 80 + index,
              targetCones: null,
              notes: null,
            },
          ],
        }),
      });
      expect(created.status).toBe(201);
      const { order } = (await created.json()) as {
        order: { id: string; number: number; revision: number };
      };
      lastNumber = order.number;
      const deleted = await api.request(
        `/api/orders/${order.id}?company=demo-company`,
        {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ revision: order.revision }),
        },
      );
      expect(deleted.status).toBe(204);
    }

    const binPage1 = (await (
      await api.request(
        "/api/recycle-bin?company=demo-company&sort=title&direction=asc",
      )
    ).json()) as {
      items: Array<{
        id: string;
        entity: string;
        title: string;
        purgeAt: string | null;
      }>;
      summary: { count: number; total: number };
      nextCursor: unknown;
      prevCursor: { edge?: string } | null;
    };
    expect(binPage1.items).toHaveLength(50);
    expect(binPage1.prevCursor).toBeNull();
    expect(binPage1.nextCursor).not.toBeNull();
    expect(binPage1.summary.total).toBeGreaterThanOrEqual(55);

    const binPage2 = (await (
      await api.request(
        `/api/recycle-bin?company=demo-company&sort=title&direction=asc&cursor=${encodeURIComponent(JSON.stringify(binPage1.nextCursor))}`,
      )
    ).json()) as typeof binPage1;
    expect(binPage2.items.length).toBeGreaterThan(0);
    expect(binPage2.prevCursor?.edge).toBe("prev");

    const binBack = (await (
      await api.request(
        `/api/recycle-bin?company=demo-company&sort=title&direction=asc&cursor=${encodeURIComponent(JSON.stringify(binPage2.prevCursor))}`,
      )
    ).json()) as typeof binPage1;
    expect(binBack.items.map((item) => item.id)).toEqual(
      binPage1.items.map((item) => item.id),
    );
    expect(binBack.prevCursor).toBeNull();

    const filteredBin = (await (
      await api.request(
        `/api/recycle-bin?company=demo-company&q=${encodeURIComponent(`ORD-${lastNumber}`)}`,
      )
    ).json()) as typeof binPage1;
    expect(filteredBin.summary.count).toBe(1);
    expect(filteredBin.items[0]?.purgeAt).not.toBeNull();

    // Sign-out cookie gates protected API routes while health/config remain reachable
    const logoutRes = await api.request("/api/auth/logout", { method: "POST" });
    expect(logoutRes.status).toBe(200);
    const cookie =
      logoutRes.headers.get("set-cookie")?.split(";")[0] ?? "dev-signed-out=1";
    expect(
      (await api.request("/api/health", { headers: { Cookie: cookie } }))
        .status,
    ).toBe(200);
    expect(
      (await api.request("/api/auth/config", { headers: { Cookie: cookie } }))
        .status,
    ).toBe(200);
    expect(
      (await api.request("/api/auth/me", { headers: { Cookie: cookie } }))
        .status,
    ).toBe(401);
    expect(
      (
        await api.request("/api/recycle-bin?company=demo-company", {
          headers: { Cookie: cookie },
        })
      ).status,
    ).toBe(401);
  });
});

const operationHeaders = () => ({
  "Content-Type": "application/json",
  "X-Operation-Id": crypto.randomUUID(),
  "X-Operation-Created-At": new Date().toISOString(),
});
const looseRow = (lotNo: string) => ({
  key: crypto.randomUUID(),
  sourceBatchId: null,
  boxNo: "",
  lotNo,
  denier: "150/48",
  colorId: null,
  colorLabel: "",
  bags: "1",
  cones: "3",
  grossKg: "3",
  lessKg: "0.2",
});
const sendFields = (overrides: object = {}) => ({
  companyId: "demo-company",
  date: "2026-12-17",
  dueDate: null,
  jobWorkerId: "demo-worker",
  jobWorkerName: "Surat Dye Works",
  orderId: null,
  orderNo: "",
  remarks: "",
  closedManually: false,
  rows: [looseRow("TEST-LOT")],
  ...overrides,
});
const receiveRow = (overrides: object = {}) => ({
  key: crypto.randomUUID(),
  boxNo: "BOX-900",
  lotNo: "TEST-RCV",
  denier: "150/48",
  colorId: null,
  colorLabel: "",
  bags: "1",
  cones: "5",
  grossKg: "5",
  baseTareKg: "",
  lessKg: "0.2",
  isReject: false,
  rejectNote: "",
  ...overrides,
});
const receiveFields = (overrides: object = {}) => ({
  companyId: "demo-company",
  date: "2026-12-17",
  jobWorkerId: "demo-worker",
  jobWorkerName: "Surat Dye Works",
  workerChallanNo: "",
  orderId: null,
  orderNo: "",
  sendLinks: [],
  closeLinkedSends: false,
  alreadyPacked: false,
  tareItems: [],
  remarks: "",
  rows: [receiveRow()],
  ...overrides,
});

describe("demo job work and linked operations", () => {
  test("job work sends carry sample pending work, number, close, history and recycle bin", async () => {
    const api = createDemoApi();
    const me = await (await api.request("/api/auth/me")).json();
    expect(me.user).toEqual({
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      name: "Demo user",
      phone: "+919987654321",
      email: "demo@example.test",
      status: "active",
      authVersion: 1,
      createdAt: expect.any(String),
    });

    const page = (await (
      await api.request(
        "/api/job-work/sends?company=demo-company&sort=date&direction=desc",
      )
    ).json()) as {
      records: Array<{
        id: string;
        sendNo: string;
        dueDate: string | null;
        pendingStatus: string;
        receivedGoodKg: number;
        closedManually: boolean;
        revision: number;
        totalNetKg: number;
      }>;
      summary: { pendingKg: number };
    };
    expect(page.records.length).toBeGreaterThanOrEqual(3);
    expect(page.summary.pendingKg).toBeGreaterThan(0);
    const overdue = page.records.find((row) => row.sendNo === "JW1-1");
    expect(overdue?.pendingStatus).toBe("open");
    expect(overdue?.dueDate).toBeTruthy();
    const partial = page.records.find((row) => row.sendNo === "JW1-2");
    expect(partial?.pendingStatus).toBe("partial");
    expect(partial?.receivedGoodKg ?? 0).toBeGreaterThan(0);
    const completed = page.records.find((row) => row.sendNo === "JW1-3");
    expect(completed?.pendingStatus).toBe("completed");
    expect(completed?.closedManually).toBe(true);

    expect(
      await (
        await api.request(
          "/api/job-work/sends/next-number?company=demo-company&date=2026-12-17",
        )
      ).json(),
    ).toEqual({ number: "JW1-4" });

    const created = await api.request("/api/job-work/sends", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: sendFields(),
      }),
    });
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    let detail = (await (
      await api.request(`/api/job-work/sends/${id}?company=demo-company`)
    ).json()) as {
      record: {
        sendNo: string;
        totalNetKg: number;
        revision: number;
        pendingStatus: string;
        closedManually: boolean;
      };
    };
    expect(detail.record.sendNo).toBe("JW1-4");
    expect(detail.record.totalNetKg).toBe(2.8);
    expect(detail.record.pendingStatus).toBe("open");

    const closed = await api.request(`/api/job-work/sends/${id}/close`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision: detail.record.revision, closed: true }),
    });
    expect(closed.status).toBe(200);
    detail = (await (
      await api.request(`/api/job-work/sends/${id}?company=demo-company`)
    ).json()) as typeof detail;
    expect(detail.record.closedManually).toBe(true);
    expect(detail.record.pendingStatus).toBe("completed");

    const history = (await (
      await api.request(
        `/api/job-work/sends/${id}/history?company=demo-company`,
      )
    ).json()) as { versions: unknown[] };
    expect(history.versions).toHaveLength(2);

    const deleted = await api.request(
      `/api/job-work/sends/${id}?company=demo-company`,
      {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: detail.record.revision }),
      },
    );
    expect(deleted.status).toBe(204);
    const bin = (await (
      await api.request("/api/recycle-bin?company=demo-company")
    ).json()) as {
      items: Array<{ entity: string; id: string }>;
    };
    expect(bin.items).toContainEqual(
      expect.objectContaining({ entity: "job_work_send", id }),
    );
    expect(
      (
        await api.request(
          `/api/recycle-bin/job_work_send/${id}/restore?company=demo-company`,
          { method: "POST" },
        )
      ).status,
    ).toBe(200);
  });

  test("job work receives feed packing stock and already-packed cartons feed challans", async () => {
    const api = createDemoApi();
    const created = await api.request("/api/job-work/receives", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: receiveFields({
          orderId: "0a000000-0000-4000-8000-000000000001",
        }),
      }),
    });
    expect(created.status).toBe(201);
    const stock = (await (
      await api.request(
        "/api/job-work/receives/stock?company=demo-company&q=TEST-RCV",
      )
    ).json()) as Array<{
      id: string;
      receiveNo: string;
      lotNo: string;
      remainingKg: number;
      orderId: string | null;
    }>;
    expect(stock).toContainEqual(
      expect.objectContaining({
        receiveNo: "JWR-3",
        lotNo: "TEST-RCV",
        remainingKg: 4.8,
      }),
    );
    const source = stock[0];
    if (!source) throw new Error("Missing receive stock");
    const packing = await api.request("/api/packing", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: {
          companyId: "demo-company",
          date: "2026-12-17",
          lotNo: "LINK-LOT",
          colorId: null,
          colorLabel: "",
          denier: "150/48",
          customerId: null,
          orderId: source.orderId,
          orderNo: "",
          sourceReceiveId: source.id,
          sourceReceiveNo: source.receiveNo,
          tareItems: [],
          remarks: "",
          boxes: [
            {
              key: crypto.randomUUID(),
              boxNo: "",
              cones: "1",
              grossKg: "0.5",
              baseTareKg: "",
              lessKg: "0.1",
              isReject: false,
              rejectNote: "",
            },
          ],
        },
      }),
    });
    expect(packing.status).toBe(201);
    const packingId = ((await packing.json()) as { id: string }).id;
    const packingDetail = (await (
      await api.request(`/api/packing/${packingId}?company=demo-company`)
    ).json()) as {
      record: {
        sourceReceiveNo: string;
        orderNo: string;
        availableBoxes: number;
        availableNetKg: number;
      };
      lockedBoxIds: string[];
      boxStatuses: Array<{ status: string }>;
    };
    expect(packingDetail.record.sourceReceiveNo).toBe("JWR-3");
    expect(packingDetail.record.orderNo).toBe("ORD-1");
    expect(packingDetail.record.availableBoxes).toBe(1);
    expect(packingDetail.record.availableNetKg).toBe(0.4);
    expect(packingDetail.lockedBoxIds).toEqual([]);
    expect(packingDetail.boxStatuses.map((row) => row.status)).toEqual([
      "available",
    ]);
    const remaining = (await (
      await api.request(
        "/api/job-work/receives/stock?company=demo-company&q=TEST-RCV",
      )
    ).json()) as Array<{ remainingKg: number }>;
    expect(remaining[0]?.remainingKg).toBe(4.4);

    const packed = await api.request("/api/job-work/receives", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: receiveFields({
          alreadyPacked: true,
          sendLinks: [
            { sendId: "d1000000-0000-4000-8000-000000000001", sendNo: "JW1-1" },
          ],
          closeLinkedSends: true,
          rows: [
            receiveRow({
              boxNo: "BOX-901",
              lotNo: "TEST-PACKED",
              cones: "5",
              grossKg: "6",
              lessKg: "0.3",
            }),
          ],
        }),
      }),
    });
    expect(packed.status).toBe(201);
    const send = (await (
      await api.request(
        "/api/job-work/sends/d1000000-0000-4000-8000-000000000001?company=demo-company",
      )
    ).json()) as { record: { pendingStatus: string; closedManually: boolean } };
    expect(send.record.closedManually).toBe(true);
    expect(send.record.pendingStatus).toBe("completed");

    const challanStock = (await (
      await api.request("/api/challans/stock?company=demo-company")
    ).json()) as {
      stock: Array<{
        id: string;
        lotNo: string | null;
        denier: string | null;
        colorId: string | null;
        availableKg: number;
        box: { boxNo: string; grossKg: number; lessKg: number; cones: number };
      }>;
    };
    expect(challanStock.stock).toContainEqual(
      expect.objectContaining({ lotNo: "TEST-PACKED", availableKg: 5.7 }),
    );
  });

  test("delivery challans import a packed box and lock it until deleted", async () => {
    const api = createDemoApi();
    const readStock = async () =>
      (
        (await (
          await api.request("/api/challans/stock?company=demo-company")
        ).json()) as {
          stock: Array<{
            id: string;
            lotNo: string | null;
            denier: string | null;
            colorId: string | null;
            box: {
              boxNo: string;
              grossKg: number;
              lessKg: number;
              cones: number;
            };
          }>;
        }
      ).stock;
    const box = (await readStock())[0];
    if (!box) throw new Error("Missing packed stock");
    const response = await api.request("/api/challans", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: {
          companyId: "demo-company",
          challanType: "delivery",
          seriesCode: "DC1",
          customHeading: "",
          date: "2026-12-17",
          partyId: "demo-owner",
          partyName: "Shah Textiles",
          deliveryLocationId: null,
          deliveryLocationLabel: "",
          remarks: "",
          rows: [
            {
              key: crypto.randomUUID(),
              sourceBatchId: box.id,
              boxNo: box.box.boxNo,
              lotNo: box.lotNo ?? "",
              denier: box.denier ?? "",
              colorId: box.colorId,
              colorLabel: "",
              bags: "1",
              cones: String(box.box.cones),
              grossKg: String(box.box.grossKg),
              lessKg: String(box.box.lessKg),
            },
          ],
        },
      }),
    });
    expect(response.status).toBe(201);
    const { id } = (await response.json()) as { id: string };
    expect((await readStock()).some((row) => row.id === box.id)).toBe(false);
    const detail = (await (
      await api.request(`/api/challans/${id}?company=demo-company`)
    ).json()) as { record: { revision: number } };
    expect(
      (
        await api.request(`/api/challans/${id}?company=demo-company`, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ revision: detail.record.revision }),
        })
      ).status,
    ).toBe(204);
    expect((await readStock()).some((row) => row.id === box.id)).toBe(true);
  });

  test("custom challans stay standalone and reject return, order and packed box links", async () => {
    const api = createDemoApi();
    const stock = (
      (await (
        await api.request("/api/challans/stock?company=demo-company")
      ).json()) as { stock: Array<{ id: string }> }
    ).stock;
    const readOverview = async () =>
      (await (
        await api.request("/api/overview?company=demo-company")
      ).json()) as {
        summary: { challansCount: number; challansNetKg: number };
      };
    const readAnalysis = async () =>
      (await (
        await api.request(
          "/api/analysis?company=demo-company&tab=packing_godown",
        )
      ).json()) as {
        totals: { dispatchedKg: number };
        packingRows: Array<{ dispatchedKg: number }>;
      };
    const readOrder = async () =>
      (await (
        await api.request(
          "/api/orders/0a000000-0000-4000-8000-000000000002?company=demo-company",
        )
      ).json()) as {
        order: { progress: { dispatchedKg: number; dispatchedCones: number } };
      };
    const before = {
      overview: await readOverview(),
      analysis: await readAnalysis(),
      order: await readOrder(),
    };
    const customFields = {
      companyId: "demo-company",
      challanType: "custom",
      seriesCode: "CH1",
      customHeading: "Gate pass",
      date: "2026-12-17",
      partyId: "demo-owner",
      partyName: "Shah Textiles",
      deliveryLocationId: null,
      deliveryLocationLabel: "",
      remarks: "",
      rows: [looseRow("CUSTOM-LOT")],
    };
    const postChallan = (fields: object) =>
      api.request("/api/challans", {
        method: "POST",
        headers: operationHeaders(),
        body: JSON.stringify({ revision: null, reason: "", fields }),
      });
    // The removed return type and RT1 series are rejected outright.
    expect(
      (
        await postChallan({
          ...customFields,
          challanType: "return",
          seriesCode: "RT1",
        })
      ).status,
    ).toBe(400);
    // RT1 stays reserved: neither custom nor delivery can create it.
    expect(
      (
        await postChallan({
          ...customFields,
          seriesCode: "RT1",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await postChallan({
          ...customFields,
          challanType: "delivery",
          seriesCode: "RT1",
        })
      ).status,
    ).toBe(400);
    // Custom challans reject order links and packed boxes.
    expect(
      (
        await postChallan({
          ...customFields,
          orderId: "0a000000-0000-4000-8000-000000000001",
          orderNo: "ORD-1",
        })
      ).status,
    ).toBe(400);
    const firstBox = stock[0];
    if (!firstBox) throw new Error("Missing packed stock");
    expect(
      (
        await postChallan({
          ...customFields,
          rows: [
            {
              ...looseRow("CUSTOM-LOT"),
              sourceBatchId: firstBox.id,
              boxNo: "BOX-1",
            },
          ],
        })
      ).status,
    ).toBe(400);
    const created = await postChallan(customFields);
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    const detail = (await (
      await api.request(`/api/challans/${id}?company=demo-company`)
    ).json()) as {
      record: {
        challanNo: string;
        orderId: string | null;
        orderNo: string;
        rows: Array<{ sourceBatchId: string | null }>;
      };
    };
    expect(detail.record.challanNo).toBe("CH1-2");
    expect(detail.record.orderId).toBeNull();
    expect(detail.record.orderNo).toBe("");
    expect(detail.record.rows.every((row) => row.sourceBatchId === null)).toBe(
      true,
    );
    expect(
      (
        (await (
          await api.request("/api/challans/stock?company=demo-company")
        ).json()) as { stock: Array<{ id: string }> }
      ).stock.map((row) => row.id),
    ).toEqual(stock.map((row) => row.id));
    expect(await readOverview()).toEqual(before.overview);
    expect(await readAnalysis()).toEqual(before.analysis);
    expect(await readOrder()).toEqual(before.order);
  });

  test("legacy RT1 custom challans can be edited in place but not created or switched to", async () => {
    const data = createDemoRecords();
    const custom = data.operationSeeds.find(
      (seed) => seed.kind === "challan" && seed.record.challanType === "custom",
    );
    if (!custom || custom.kind !== "challan") {
      throw new Error("Missing custom challan sample");
    }
    const legacy = {
      ...custom.record,
      id: crypto.randomUUID(),
      challanNo: "RT1-1",
      seriesCode: "RT1",
      rows: custom.record.rows.map((row) => ({
        ...row,
        key: crypto.randomUUID(),
      })),
    };
    data.operationSeeds.push({ kind: "challan", record: legacy });
    const operations = demoOperationRegisters(data);
    const fields = {
      companyId: "demo-company",
      challanType: "custom",
      seriesCode: "RT1",
      customHeading: "Legacy return pass",
      date: legacy.date,
      partyId: "demo-owner",
      partyName: "Shah Textiles",
      orderId: null,
      orderNo: "",
      deliveryLocationId: null,
      deliveryLocationLabel: "",
      tareItems: [],
      remarks: "Legacy record",
      rows: [
        {
          key: crypto.randomUUID(),
          sourceBatchId: null,
          boxNo: "",
          lotNo: "LEGACY-RT1",
          denier: "150/48",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "3",
          grossKg: "3",
          lessKg: "0.2",
        },
      ],
    };
    const created = await operations.app.request("/challans", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({ revision: null, reason: "", fields }),
    });
    expect(created.status).toBe(400);
    expect(await created.json()).toEqual({ error: "invalid_request" });

    const edited = await operations.app.request(
      `/challans/${legacy.id}?company=demo-company`,
      {
        method: "PUT",
        headers: operationHeaders(),
        body: JSON.stringify({
          revision: legacy.revision,
          reason: "edit legacy record",
          fields: { ...fields, remarks: "Edited legacy record" },
        }),
      },
    );
    expect(edited.status).toBe(200);
    const detail = (await (
      await operations.app.request(
        `/challans/${legacy.id}?company=demo-company`,
      )
    ).json()) as {
      record: {
        seriesCode: string;
        challanNo: string;
        remarks: string;
        revision: number;
      };
    };
    expect(detail.record).toMatchObject({
      seriesCode: "RT1",
      challanNo: "RT1-1",
      remarks: "Edited legacy record",
      revision: legacy.revision + 1,
    });

    const switched = await operations.app.request(
      `/challans/${custom.record.id}?company=demo-company`,
      {
        method: "PUT",
        headers: operationHeaders(),
        body: JSON.stringify({
          revision: custom.record.revision,
          reason: "switch to reserved series",
          fields,
        }),
      },
    );
    expect(switched.status).toBe(400);
    expect(await switched.json()).toEqual({ error: "invalid_request" });
  });

  test("recycle-bin restore rejects a non-standalone custom challan", async () => {
    const data = createDemoRecords();
    const custom = data.operationSeeds.find(
      (seed) => seed.kind === "challan" && seed.record.challanType === "custom",
    );
    if (!custom || custom.kind !== "challan") {
      throw new Error("Missing custom challan sample");
    }
    custom.record = {
      ...custom.record,
      orderId: "0a000000-0000-4000-8000-000000000001",
      orderNo: "ORD-1",
    };
    const operations = demoOperationRegisters(data);
    const id = custom.record.id;
    const deleted = await operations.app.request(
      `/challans/${id}?company=demo-company`,
      {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: custom.record.revision }),
      },
    );
    expect(deleted.status).toBe(204);
    const restored = await operations.app.request(
      `/recycle-bin/challan/${id}/restore?company=demo-company`,
      { method: "POST" },
    );
    expect(restored.status).toBe(400);
    expect(await restored.json()).toEqual({ error: "invalid_request" });
    const detail = await operations.app.request(
      `/challans/${id}?company=demo-company`,
    );
    expect(detail.status).toBe(404);
  });

  test("job work series settings include JW1 and editable prefix and suffix", async () => {
    const api = createDemoApi();
    const readSettings = async () =>
      (
        (await (
          await api.request(
            "/api/challans/series-settings?company=demo-company",
          )
        ).json()) as {
          settings: Array<{
            series: string;
            prefix: string;
            suffix: string;
            nextNumber: string;
          }>;
        }
      ).settings;
    const initial = await readSettings();
    expect(initial).toContainEqual(
      expect.objectContaining({
        series: "JW1",
        prefix: "JW1",
        suffix: "",
        nextNumber: "JW1-4",
      }),
    );
    expect(initial).toContainEqual(
      expect.objectContaining({
        series: "JWR",
        prefix: "JWR",
        suffix: "",
        nextNumber: "JWR-3",
      }),
    );
    expect(initial).toContainEqual(
      expect.objectContaining({
        series: "DC1",
        prefix: "DC1",
        suffix: "",
        nextNumber: "DC1-3",
      }),
    );
    expect(initial).toContainEqual(
      expect.objectContaining({
        series: "CH1",
        prefix: "CH1",
        suffix: "",
        nextNumber: "CH1-2",
      }),
    );
    const saved = await api.request("/api/challans/series-settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        companyId: "demo-company",
        settings: [
          {
            series: "JW1",
            resetOnFinancialYear: true,
            prefix: "KS/",
            suffix: "/26",
          },
          {
            series: "DC1",
            resetOnFinancialYear: false,
            prefix: "KS/",
            suffix: "/26",
          },
          {
            series: "CH1",
            resetOnFinancialYear: false,
            prefix: "GATE",
            suffix: "-A",
          },
          {
            series: "BARE",
            resetOnFinancialYear: false,
            label: "Bare pass",
            challanType: "custom",
            prefix: "",
            suffix: "",
          },
          {
            series: "KS",
            resetOnFinancialYear: false,
            label: "KS pass",
            challanType: "custom",
            prefix: "KS/",
            suffix: "/26",
          },
        ],
      }),
    });
    expect(saved.status).toBe(200);
    const formatted = await readSettings();
    expect(formatted).toContainEqual(
      expect.objectContaining({
        series: "JW1",
        prefix: "KS/",
        suffix: "/26",
        nextNumber: "KS/4/26",
      }),
    );
    expect(formatted).toContainEqual(
      expect.objectContaining({
        series: "DC1",
        prefix: "KS/",
        suffix: "/26",
        nextNumber: "KS/3/26",
      }),
    );
    expect(formatted).toContainEqual(
      expect.objectContaining({
        series: "CH1",
        prefix: "GATE",
        suffix: "-A",
        nextNumber: "GATE-2-A",
      }),
    );
    expect(formatted).toContainEqual(
      expect.objectContaining({
        series: "BARE",
        prefix: "",
        suffix: "",
        nextNumber: "1",
      }),
    );
    expect(formatted).toContainEqual(
      expect.objectContaining({
        series: "KS",
        prefix: "KS/",
        suffix: "/26",
        nextNumber: "KS/1/26",
      }),
    );
    expect(
      await (
        await api.request(
          "/api/job-work/sends/next-number?company=demo-company&date=2026-12-17",
        )
      ).json(),
    ).toEqual({ number: "KS/4/26" });
    expect(
      await (
        await api.request(
          "/api/challans/next-number?company=demo-company&series=DC1&date=2026-12-17",
        )
      ).json(),
    ).toEqual({ number: "KS/3/26" });
    expect(
      await (
        await api.request(
          "/api/challans/next-number?company=demo-company&series=BARE&date=2026-12-17",
        )
      ).json(),
    ).toEqual({ number: "1" });

    const send = await api.request("/api/job-work/sends", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: sendFields({ date: "2026-12-17" }),
      }),
    });
    expect(send.status).toBe(201);
    expect(
      (
        (await (
          await api.request(
            `/api/job-work/sends/${((await send.json()) as { id: string }).id}?company=demo-company`,
          )
        ).json()) as { record: { sendNo: string } }
      ).record.sendNo,
    ).toBe("KS/4/26");

    const delivery = await api.request("/api/challans", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: {
          companyId: "demo-company",
          challanType: "delivery",
          seriesCode: "DC1",
          customHeading: "",
          date: "2026-12-17",
          partyId: "demo-owner",
          partyName: "Shah Textiles",
          deliveryLocationId: null,
          deliveryLocationLabel: "",
          remarks: "",
          rows: [looseRow("DC-LOT")],
        },
      }),
    });
    expect(delivery.status).toBe(201);
    expect(
      (
        (await (
          await api.request(
            `/api/challans/${((await delivery.json()) as { id: string }).id}?company=demo-company`,
          )
        ).json()) as { record: { challanNo: string } }
      ).record.challanNo,
    ).toBe("KS/3/26");

    const bare = await api.request("/api/challans", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: {
          companyId: "demo-company",
          challanType: "custom",
          seriesCode: "BARE",
          customHeading: "Bare pass",
          date: "2026-12-17",
          partyId: "demo-owner",
          partyName: "Shah Textiles",
          deliveryLocationId: null,
          deliveryLocationLabel: "",
          remarks: "",
          rows: [looseRow("BARE-LOT")],
        },
      }),
    });
    expect(bare.status).toBe(201);
    expect(
      (
        (await (
          await api.request(
            `/api/challans/${((await bare.json()) as { id: string }).id}?company=demo-company`,
          )
        ).json()) as { record: { challanNo: string } }
      ).record.challanNo,
    ).toBe("1");

    const ks = await api.request("/api/challans", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: {
          companyId: "demo-company",
          challanType: "custom",
          seriesCode: "KS",
          customHeading: "KS pass",
          date: "2026-12-17",
          partyId: "demo-owner",
          partyName: "Shah Textiles",
          deliveryLocationId: null,
          deliveryLocationLabel: "",
          remarks: "",
          rows: [looseRow("KS-LOT")],
        },
      }),
    });
    expect(ks.status).toBe(201);
    expect(
      (
        (await (
          await api.request(
            `/api/challans/${((await ks.json()) as { id: string }).id}?company=demo-company`,
          )
        ).json()) as { record: { challanNo: string } }
      ).record.challanNo,
    ).toBe("KS/1/26");

    // RT1 can never be created as a new series setting or previewed.
    const reserved = await api.request("/api/challans/series-settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        companyId: "demo-company",
        settings: [
          {
            series: "RT1",
            resetOnFinancialYear: false,
            label: "Return pass",
            challanType: "custom",
          },
        ],
      }),
    });
    expect(reserved.status).toBe(400);
    expect(await reserved.json()).toEqual({ error: "invalid_request" });
    expect((await readSettings()).some((row) => row.series === "RT1")).toBe(
      false,
    );
    expect(
      (
        await api.request(
          "/api/challans/next-number?company=demo-company&series=RT1&date=2026-12-17",
        )
      ).status,
    ).toBe(400);

    // A missing prefix preserves the stored prefix instead of clearing it.
    const preserved = await api.request("/api/challans/series-settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        companyId: "demo-company",
        settings: [{ series: "JW1", resetOnFinancialYear: true }],
      }),
    });
    expect(preserved.status).toBe(200);
    expect(
      (await readSettings()).find((row) => row.series === "JW1"),
    ).toMatchObject({ prefix: "KS/" });
  });

  test("reject boxes stay out of packing totals, overview, analysis and order progress", async () => {
    const api = createDemoApi();
    const readOrder = async () =>
      (await (
        await api.request(
          "/api/orders/0a000000-0000-4000-8000-000000000001?company=demo-company",
        )
      ).json()) as {
        order: {
          progress: { packedKg: number; packedCones: number };
        };
        linkedRecords: Array<{
          kind: string;
          id: string;
          netKg: number;
          cones: number;
        }>;
      };
    const beforeOrder = await readOrder();
    const packing = await api.request("/api/packing", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: {
          companyId: "demo-company",
          date: "2026-12-17",
          lotNo: "REJECT-TOTAL-LOT",
          colorId: null,
          colorLabel: "",
          denier: "150/48",
          customerId: "demo-owner",
          customerName: "Shah Textiles",
          orderId: "0a000000-0000-4000-8000-000000000001",
          orderNo: "ORD-1",
          sourceReceiveId: null,
          sourceReceiveNo: "",
          tareItems: [],
          remarks: "",
          boxes: [
            {
              key: crypto.randomUUID(),
              boxNo: "BOX-GOOD",
              cones: "5",
              grossKg: "10",
              baseTareKg: "",
              lessKg: null,
              isReject: false,
              rejectNote: "",
            },
            {
              key: crypto.randomUUID(),
              boxNo: "BOX-REJECT",
              cones: "2",
              grossKg: "4",
              baseTareKg: "",
              lessKg: "1",
              isReject: true,
              rejectNote: "Off shade",
            },
          ],
        },
      }),
    });
    expect(packing.status).toBe(201);
    const { id } = (await packing.json()) as { id: string };
    const detail = (await (
      await api.request(`/api/packing/${id}?company=demo-company`)
    ).json()) as {
      record: {
        totalBoxes: number;
        rejectBoxes: number;
        rejectNetKg: number;
        totalCones: number;
        totalGrossKg: number;
        totalLessKg: number;
        totalNetKg: number;
      };
    };
    expect(detail.record).toMatchObject({
      totalBoxes: 1,
      rejectBoxes: 1,
      rejectNetKg: 3,
      totalCones: 5,
      totalGrossKg: 10,
      totalLessKg: 0,
      totalNetKg: 10,
    });
    const packingList = (await (
      await api.request("/api/packing?company=demo-company&q=REJECT-TOTAL-LOT")
    ).json()) as {
      summary: {
        totalBoxes: number;
        rejectBoxes: number;
        rejectNetKg: number;
        totalGrossKg: number;
        totalLessKg: number;
        totalNetKg: number;
        totalCones: number;
      };
    };
    expect(packingList.summary).toMatchObject({
      totalBoxes: 1,
      rejectBoxes: 1,
      rejectNetKg: 3,
      totalGrossKg: 10,
      totalLessKg: 0,
      totalNetKg: 10,
      totalCones: 5,
    });
    const overview = (await (
      await api.request("/api/overview?company=demo-company&q=REJECT-TOTAL-LOT")
    ).json()) as {
      summary: { packingBoxesCount: number; packingNetKg: number };
    };
    expect(overview.summary.packingBoxesCount).toBe(1);
    expect(overview.summary.packingNetKg).toBe(10);
    const analysis = (await (
      await api.request(
        "/api/analysis?company=demo-company&tab=packing_godown&q=REJECT-TOTAL-LOT",
      )
    ).json()) as {
      totals: { packedKg: number };
      packingRows: Array<{ lotNo: string; packedKg: number }>;
    };
    expect(analysis.totals.packedKg).toBe(10);
    expect(
      analysis.packingRows.find((row) => row.lotNo === "REJECT-TOTAL-LOT"),
    ).toMatchObject({ packedKg: 10 });
    const afterOrder = await readOrder();
    const packingLinked = afterOrder.linkedRecords.find(
      (row) => row.kind === "packing" && row.id === id,
    );
    expect(packingLinked).toMatchObject({ netKg: 10, cones: 5 });
    expect(afterOrder.order.progress.packedKg).toBe(
      beforeOrder.order.progress.packedKg + 10,
    );
    expect(afterOrder.order.progress.packedCones).toBe(
      beforeOrder.order.progress.packedCones + 5,
    );
  });

  test("packing register summary and net sort ignore legacy reject-inclusive stored totals", async () => {
    const data = createDemoRecords();
    const template = data.operationSeeds.find(
      (seed) => seed.kind === "packing",
    );
    if (!template || template.kind !== "packing") {
      throw new Error("Missing packing sample");
    }
    const baseBox = template.record.boxes[0];
    if (!baseBox) throw new Error("Missing sample box");
    const legacyRejectInclusive = {
      ...template.record,
      id: crypto.randomUUID(),
      lotNo: "LEGACY-REJECT-TOTAL",
      tareItems: [],
      boxes: [
        {
          ...baseBox,
          key: crypto.randomUUID(),
          batchId: crypto.randomUUID(),
          boxNo: "LEGACY-GOOD",
          grossKg: "10",
          cones: "5",
          baseTareKg: "",
          lessKg: null,
          isReject: false,
          rejectNote: "",
        },
        {
          ...baseBox,
          key: crypto.randomUUID(),
          batchId: crypto.randomUUID(),
          boxNo: "LEGACY-REJECT",
          grossKg: "20",
          cones: "4",
          baseTareKg: "",
          lessKg: null,
          isReject: true,
          rejectNote: "Off shade",
        },
      ],
      totalBoxes: 2,
      rejectBoxes: 1,
      rejectNetKg: 20,
      totalGrossKg: 30,
      totalLessKg: 0,
      totalNetKg: 30,
      totalCones: 9,
    };
    const legacyGoodOnly = {
      ...legacyRejectInclusive,
      id: crypto.randomUUID(),
      lotNo: "LEGACY-GOOD-ONLY",
      boxes: [
        {
          ...baseBox,
          key: crypto.randomUUID(),
          batchId: crypto.randomUUID(),
          boxNo: "LEGACY-GOOD-2",
          grossKg: "15",
          cones: "1",
          baseTareKg: "",
          lessKg: null,
          isReject: false,
          rejectNote: "",
        },
      ],
      totalBoxes: 1,
      rejectBoxes: 0,
      rejectNetKg: 0,
      totalGrossKg: 15,
      totalLessKg: 0,
      totalNetKg: 15,
      totalCones: 1,
    };
    data.operationSeeds.push(
      { kind: "packing", record: legacyRejectInclusive },
      { kind: "packing", record: legacyGoodOnly },
    );
    const operations = demoOperationRegisters(data);
    const response = await operations.app.request(
      "/packing?company=demo-company&q=LEGACY-&sort=netKg&direction=desc",
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      records: Array<{ lotNo: string; totalNetKg: number }>;
      summary: {
        count: number;
        totalBoxes: number;
        rejectBoxes: number;
        rejectNetKg: number;
        totalGrossKg: number;
        totalLessKg: number;
        totalNetKg: number;
        totalCones: number;
      };
    };
    expect(body.records.map((row) => row.lotNo)).toEqual([
      "LEGACY-GOOD-ONLY",
      "LEGACY-REJECT-TOTAL",
    ]);
    expect(body.records[1]?.totalNetKg).toBe(10);
    expect(body.summary).toMatchObject({
      count: 2,
      totalBoxes: 2,
      rejectBoxes: 1,
      rejectNetKg: 20,
      totalGrossKg: 25,
      totalLessKg: 0,
      totalNetKg: 25,
      totalCones: 6,
    });
    const detail = await operations.app.request(
      `/packing/${legacyRejectInclusive.id}?company=demo-company`,
    );
    expect(detail.status).toBe(200);
    const detailBody = (await detail.json()) as {
      record: {
        totalBoxes: number;
        rejectBoxes: number;
        rejectNetKg: number;
        totalGrossKg: number;
        totalLessKg: number;
        totalNetKg: number;
        totalCones: number;
      };
    };
    expect(detailBody.record).toMatchObject({
      totalBoxes: 1,
      rejectBoxes: 1,
      rejectNetKg: 20,
      totalGrossKg: 10,
      totalLessKg: 0,
      totalNetKg: 10,
      totalCones: 5,
    });
    const orders = demoOrdersApi(data, operations);
    const overviewApp = demoOverviewApi({ data, orders, operations });
    const overview = (await (
      await overviewApp.request("/?company=demo-company&q=LEGACY-REJECT-TOTAL")
    ).json()) as {
      summary: {
        packingCount: number;
        packingBoxesCount: number;
        packingNetKg: number;
      };
      packing: {
        records: Array<{ id: string; totalNetKg: number; totalBoxes: number }>;
      };
    };
    expect(overview.summary).toMatchObject({
      packingCount: 1,
      packingBoxesCount: 1,
      packingNetKg: 10,
    });
    expect(overview.packing.records).toContainEqual(
      expect.objectContaining({
        id: legacyRejectInclusive.id,
        totalBoxes: 1,
        totalNetKg: 10,
      }),
    );
  });

  test("analysis fills each tab and alerts from the same sample records", async () => {
    const api = createDemoApi();
    const read = async (tab: string) =>
      (await (
        await api.request(`/api/analysis?company=demo-company&tab=${tab}`)
      ).json()) as {
        tab: string;
        jobWorkerRows: Array<{ jobWorkerName: string; pendingKg: number }>;
        orderFlowRows: Array<{ orderNumber: number; orderedKg: number }>;
        packingRows: Array<{ packedKg: number; dispatchedKg: number }>;
        alerts: Array<{ kind: string }>;
        totals: {
          sentKg: number;
          receivedKg: number;
          packedKg: number;
          dispatchedKg: number;
        };
      };
    const jobWorker = await read("job_worker");
    expect(jobWorker.jobWorkerRows.length).toBeGreaterThan(0);
    expect(
      jobWorker.jobWorkerRows.some(
        (row) => row.jobWorkerName === "Surat Dye Works",
      ),
    ).toBe(true);
    expect(jobWorker.jobWorkerRows.some((row) => row.pendingKg > 0)).toBe(true);
    expect(jobWorker.totals.sentKg).toBeGreaterThan(0);
    const kinds = jobWorker.alerts.map((row) => row.kind);
    expect(kinds).toContain("overdue_job_work");
    expect(kinds).toContain("reject");

    const orderFlow = await read("order_flow");
    expect(orderFlow.orderFlowRows.some((row) => row.orderNumber === 1)).toBe(
      true,
    );
    expect(orderFlow.orderFlowRows.every((row) => row.orderedKg >= 0)).toBe(
      true,
    );

    // The formatted order number (ORD-1) narrows the flow to that one order.
    const searched = (await (
      await api.request(
        "/api/analysis?company=demo-company&tab=order_flow&q=ORD-1",
      )
    ).json()) as { orderFlowRows: Array<{ orderNumber: number }> };
    expect(searched.orderFlowRows.map((row) => row.orderNumber)).toEqual([1]);

    const packing = await read("packing_godown");
    expect(packing.packingRows.length).toBeGreaterThan(0);
    expect(packing.totals.packedKg).toBeGreaterThan(0);
    expect(packing.totals.dispatchedKg).toBeGreaterThan(0);

    const response = await api.request("/api/analysis?company=other");
    expect(response.status).toBe(404);
  });

  test("over-receipt is allowed and flagged in analysis", async () => {
    const api = createDemoApi();
    const send = await api.request("/api/job-work/sends", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: sendFields({
          rows: [
            { ...looseRow("OVER-RECEIPT-LOT"), grossKg: "5", lessKg: "0" },
          ],
        }),
      }),
    });
    expect(send.status).toBe(201);
    const { id: sendId } = (await send.json()) as { id: string };
    const receive = await api.request("/api/job-work/receives", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: receiveFields({
          sendLinks: [{ sendId, sendNo: "" }],
          rows: [
            receiveRow({
              lotNo: "OVER-RECEIPT-LOT",
              grossKg: "8",
              lessKg: "0",
            }),
          ],
        }),
      }),
    });
    expect(receive.status).toBe(201);
    const analysis = (await (
      await api.request("/api/analysis?company=demo-company&tab=job_worker")
    ).json()) as {
      alerts: Array<{ kind: string; message: string }>;
    };
    expect(analysis.alerts).toContainEqual(
      expect.objectContaining({
        kind: "pending_job_work",
        message: expect.stringContaining(
          "Received more than sent for OVER-RECEIPT-LOT",
        ),
      }),
    );
  });

  test("receive detail linked totals stay uncapped across over-receipts", async () => {
    const api = createDemoApi();
    const send = await api.request("/api/job-work/sends", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: sendFields({
          rows: [
            { ...looseRow("CUMULATIVE-LOT"), grossKg: "100", lessKg: "0" },
          ],
        }),
      }),
    });
    expect(send.status).toBe(201);
    const { id: sendId } = (await send.json()) as { id: string };
    const createReceive = async (gross: string, boxNo: string) => {
      const res = await api.request("/api/job-work/receives", {
        method: "POST",
        headers: operationHeaders(),
        body: JSON.stringify({
          revision: null,
          reason: "",
          fields: receiveFields({
            sendLinks: [{ sendId, sendNo: "" }],
            rows: [
              receiveRow({
                boxNo,
                lotNo: "CUMULATIVE-LOT",
                grossKg: gross,
                lessKg: "0",
              }),
            ],
          }),
        }),
      });
      expect(res.status).toBe(201);
      return ((await res.json()) as { id: string }).id;
    };
    const firstId = await createReceive("60", "BOX-CUM-1");
    const secondId = await createReceive("50", "BOX-CUM-2");
    for (const [id, totalNetKg] of [
      [firstId, 60],
      [secondId, 50],
    ] as const) {
      const detail = (await (
        await api.request(`/api/job-work/receives/${id}?company=demo-company`)
      ).json()) as {
        linkedSendCumulativeReceivedKg: number;
        linkedSendSentKg: number;
        record: { totalNetKg: number };
      };
      expect(detail.record.totalNetKg).toBe(totalNetKg);
      expect(detail.linkedSendSentKg).toBe(100);
      expect(detail.linkedSendCumulativeReceivedKg).toBe(110);
    }
  });

  test("send credits cap at the sent total while linked receive totals and analysis stay uncapped", async () => {
    const api = createDemoApi();
    const send = await api.request("/api/job-work/sends", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: sendFields({
          rows: [{ ...looseRow("CAPPED-LOT"), grossKg: "100", lessKg: "0" }],
        }),
      }),
    });
    expect(send.status).toBe(201);
    const { id: sendId } = (await send.json()) as { id: string };
    const receive = await api.request("/api/job-work/receives", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: receiveFields({
          sendLinks: [{ sendId, sendNo: "" }],
          rows: [
            receiveRow({
              lotNo: "CAPPED-LOT",
              grossKg: "120",
              lessKg: "0",
            }),
          ],
        }),
      }),
    });
    expect(receive.status).toBe(201);
    const { id: receiveId } = (await receive.json()) as { id: string };
    const sendDetail = (await (
      await api.request(`/api/job-work/sends/${sendId}?company=demo-company`)
    ).json()) as {
      record: {
        receivedGoodKg: number;
        receivedRejectKg: number;
        pendingKg: number;
        pendingStatus: string;
      };
    };
    expect(
      sendDetail.record.receivedGoodKg + sendDetail.record.receivedRejectKg,
    ).toBe(100);
    expect(sendDetail.record.pendingKg).toBe(0);
    expect(sendDetail.record.pendingStatus).toBe("completed");
    const receiveDetail = (await (
      await api.request(
        `/api/job-work/receives/${receiveId}?company=demo-company`,
      )
    ).json()) as {
      record: { totalNetKg: number };
      linkedSendSentKg: number;
      linkedSendCumulativeReceivedKg: number;
    };
    expect(receiveDetail.record.totalNetKg).toBe(120);
    expect(receiveDetail.linkedSendSentKg).toBe(100);
    expect(receiveDetail.linkedSendCumulativeReceivedKg).toBe(120);
    const analysis = (await (
      await api.request("/api/analysis?company=demo-company&tab=job_worker")
    ).json()) as {
      alerts: Array<{ kind: string; message: string }>;
    };
    expect(analysis.alerts).toContainEqual(
      expect.objectContaining({
        kind: "pending_job_work",
        message: expect.stringContaining(
          "Received more than sent for CAPPED-LOT",
        ),
      }),
    );
  });

  test("splits a shared receive across its sends and guards send links, edits and deletes", async () => {
    const api = createDemoApi();
    const createSend = async (grossKg: string) => {
      const res = await api.request("/api/job-work/sends", {
        method: "POST",
        headers: operationHeaders(),
        body: JSON.stringify({
          revision: null,
          reason: "",
          fields: sendFields({
            rows: [{ ...looseRow("SHARED-LOT"), grossKg, lessKg: "0" }],
          }),
        }),
      });
      expect(res.status).toBe(201);
      return ((await res.json()) as { id: string }).id;
    };
    const sendA = await createSend("10");
    const sendB = await createSend("10");
    // One 12 kg receive names both sends; the FIFO split credits the send
    // stored first (send links keep sorted id order) up to its capacity and
    // leaves the remainder on the last send, never the whole receive on both.
    const shared = await api.request("/api/job-work/receives", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: receiveFields({
          sendLinks: [
            { sendId: sendA, sendNo: "" },
            { sendId: sendB, sendNo: "" },
          ],
          rows: [receiveRow({ grossKg: "12", lessKg: "0" })],
        }),
      }),
    });
    expect(shared.status).toBe(201);
    const sharedId = ((await shared.json()) as { id: string }).id;
    const sharedDetail = (await (
      await api.request(
        `/api/job-work/receives/${sharedId}?company=demo-company`,
      )
    ).json()) as {
      linkedSendCumulativeReceivedKg: number;
      linkedSendSentKg: number;
      record: { totalNetKg: number };
    };
    expect(sharedDetail.linkedSendSentKg).toBe(20);
    expect(sharedDetail.linkedSendCumulativeReceivedKg).toBe(12);
    expect(sharedDetail.record.totalNetKg).toBe(12);
    const [firstId, secondId] = [sendA, sendB].sort();
    const readSend = async (id: string) =>
      (await (
        await api.request(`/api/job-work/sends/${id}?company=demo-company`)
      ).json()) as {
        record: {
          revision: number;
          receivedGoodKg: number;
          pendingKg: number;
          pendingStatus: string;
          rows: Array<Record<string, unknown>>;
        };
      };
    const first = await readSend(firstId);
    const second = await readSend(secondId);
    expect(first.record.receivedGoodKg).toBe(10);
    expect(first.record.pendingKg).toBe(0);
    expect(first.record.pendingStatus).toBe("completed");
    expect(second.record.receivedGoodKg).toBe(2);
    expect(second.record.pendingKg).toBe(8);
    expect(second.record.pendingStatus).toBe("partial");

    // A completed send cannot take a new link, and neither can another worker's.
    const relink = await api.request("/api/job-work/receives", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: receiveFields({
          sendLinks: [{ sendId: firstId, sendNo: "" }],
        }),
      }),
    });
    expect(relink.status).toBe(409);
    expect(await relink.json()).toEqual({
      error: "operation_job_work_unavailable",
    });
    const wrongWorker = await api.request("/api/job-work/receives", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: receiveFields({
          jobWorkerId: "demo-owner",
          jobWorkerName: "Shah Textiles",
          sendLinks: [{ sendId: secondId, sendNo: "" }],
        }),
      }),
    });
    expect(wrongWorker.status).toBe(409);

    // Rows cannot change while a live receive links the send; metadata can.
    const rowEdit = await api.request(`/api/job-work/sends/${secondId}`, {
      method: "PUT",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: second.record.revision,
        reason: "shrink",
        fields: sendFields({
          rows: [{ ...looseRow("SHARED-LOT"), grossKg: "5", lessKg: "0" }],
        }),
      }),
    });
    expect(rowEdit.status).toBe(409);
    expect(await rowEdit.json()).toEqual({
      error: "operation_job_work_unavailable",
    });
    const metaEdit = await api.request(`/api/job-work/sends/${secondId}`, {
      method: "PUT",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: second.record.revision,
        reason: "meta",
        fields: sendFields({
          remarks: "metadata only",
          rows: second.record.rows,
        }),
      }),
    });
    expect(metaEdit.status).toBe(200);

    // Deleting a send with live linked receives is a job-work conflict.
    const afterMeta = await readSend(secondId);
    const deleted = await api.request(
      `/api/job-work/sends/${secondId}?company=demo-company`,
      {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: afterMeta.record.revision }),
      },
    );
    expect(deleted.status).toBe(409);
    expect(await deleted.json()).toEqual({
      error: "operation_job_work_unavailable",
    });
  });

  test("allows deleting a receive its packings link to, and locks already-packed cartons", async () => {
    const api = createDemoApi();
    // A loose receive can be binned even while a packing names it.
    const loose = await api.request("/api/job-work/receives", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: receiveFields(),
      }),
    });
    expect(loose.status).toBe(201);
    const looseId = ((await loose.json()) as { id: string }).id;
    const looseDetail = (await (
      await api.request(
        `/api/job-work/receives/${looseId}?company=demo-company`,
      )
    ).json()) as {
      record: { revision: number; rows: Array<{ batchId: string | null }> };
      lockedBoxIds: string[];
    };
    // Loose rows carry no batch id, and the detail answers lockedBoxIds.
    expect(looseDetail.record.rows.every((row) => row.batchId === null)).toBe(
      true,
    );
    expect(looseDetail.lockedBoxIds).toEqual([]);
    const packing = await api.request("/api/packing", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: {
          companyId: "demo-company",
          date: "2026-12-17",
          lotNo: "BIN-LOT",
          colorId: null,
          colorLabel: "",
          denier: "150/48",
          customerId: null,
          orderId: null,
          orderNo: "",
          sourceReceiveId: looseId,
          sourceReceiveNo: "",
          tareItems: [],
          remarks: "",
          boxes: [
            {
              key: crypto.randomUUID(),
              boxNo: "",
              cones: "1",
              grossKg: "1",
              baseTareKg: "",
              lessKg: "0.1",
              isReject: false,
              rejectNote: "",
            },
          ],
        },
      }),
    });
    expect(packing.status).toBe(201);
    const deleted = await api.request(
      `/api/job-work/receives/${looseId}?company=demo-company`,
      {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: looseDetail.record.revision }),
      },
    );
    expect(deleted.status).toBe(204);

    // An already-packed receive with a blank carton number takes the next
    // BOX sequence number and owns a batch id.
    const packed = await api.request("/api/job-work/receives", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: receiveFields({
          alreadyPacked: true,
          rows: [receiveRow({ boxNo: "", grossKg: "4", lessKg: "0.1" })],
        }),
      }),
    });
    expect(packed.status).toBe(201);
    const packedId = ((await packed.json()) as { id: string }).id;
    const packedDetail = (await (
      await api.request(
        `/api/job-work/receives/${packedId}?company=demo-company`,
      )
    ).json()) as {
      record: {
        revision: number;
        rows: Array<{ batchId: string | null; boxNo: string }>;
      };
      lockedBoxIds: string[];
    };
    const packedRow = packedDetail.record.rows[0];
    expect(packedRow?.boxNo).toMatch(/^BOX-\d+$/);
    expect(typeof packedRow?.batchId).toBe("string");
    const boxNo = packedRow?.boxNo ?? "";

    // A carton number names one physical box across the whole pool.
    const dupe = await api.request("/api/job-work/receives", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: receiveFields({
          alreadyPacked: true,
          rows: [receiveRow({ boxNo, grossKg: "4", lessKg: "0.1" })],
        }),
      }),
    });
    expect(dupe.status).toBe(409);
    expect(await dupe.json()).toEqual({ error: "operation_conflict" });

    // Once a send holds the carton, the receive cannot drop or delete it.
    const stock = (await (
      await api.request("/api/challans/stock?company=demo-company")
    ).json()) as {
      stock: Array<{ id: string; box: { boxNo: string } }>;
    };
    const held = stock.stock.find((row) => row.box.boxNo === boxNo);
    expect(held).toBeTruthy();
    if (!held) throw new Error("Missing packed box");
    const send = await api.request("/api/job-work/sends", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: sendFields({
          rows: [
            {
              key: crypto.randomUUID(),
              sourceBatchId: held.id,
              boxNo,
              lotNo: "TEST-RCV",
              denier: "150/48",
              colorId: null,
              colorLabel: "",
              bags: "1",
              cones: "5",
              grossKg: "4",
              lessKg: "0.1",
            },
          ],
        }),
      }),
    });
    expect(send.status).toBe(201);
    const lockedDetail = (await (
      await api.request(
        `/api/job-work/receives/${packedId}?company=demo-company`,
      )
    ).json()) as { lockedBoxIds: string[]; record: { revision: number } };
    expect(lockedDetail.lockedBoxIds).toContain(held.id);
    const editLocked = await api.request(`/api/job-work/receives/${packedId}`, {
      method: "PUT",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: lockedDetail.record.revision,
        reason: "drop locked row",
        fields: receiveFields({
          alreadyPacked: true,
          rows: [
            receiveRow({ boxNo: "BOX-9998", grossKg: "2", lessKg: "0.1" }),
          ],
        }),
      }),
    });
    expect(editLocked.status).toBe(409);
    expect(await editLocked.json()).toEqual({
      error: "operation_job_work_unavailable",
    });
    const deleteLocked = await api.request(
      `/api/job-work/receives/${packedId}?company=demo-company`,
      {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: lockedDetail.record.revision }),
      },
    );
    expect(deleteLocked.status).toBe(409);
    expect(await deleteLocked.json()).toEqual({
      error: "operation_job_work_unavailable",
    });
  });

  test("bounds receive stock reads, scopes send close by company, and badges sends in search", async () => {
    const api = createDemoApi();
    expect(
      (
        await api.request(
          "/api/job-work/receives/stock?company=demo-company&limit=500",
        )
      ).status,
    ).toBe(400);
    expect(
      (await api.request("/api/job-work/receives/stock?limit=50")).status,
    ).toBe(400);
    expect(
      (
        await api.request(
          "/api/job-work/receives/stock?company=demo-company&limit=200&q=TEST",
        )
      ).status,
    ).toBe(200);

    const created = await api.request("/api/job-work/sends", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: sendFields(),
      }),
    });
    expect(created.status).toBe(201);
    const id = ((await created.json()) as { id: string }).id;
    const close = (company?: string, revision = 1, closed = true) =>
      api.request(
        `/api/job-work/sends/${id}/close${company ? `?company=${company}` : ""}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ revision, closed }),
        },
      );
    expect((await close()).status).toBe(200);
    expect((await close("other-company", 2, false)).status).toBe(404);
    expect((await close("demo-company", 2, false)).status).toBe(200);

    const search = async (q: string) =>
      (await (
        await api.request(
          `/api/search?company=demo-company&q=${encodeURIComponent(q)}&category=job_work`,
        )
      ).json()) as { job_work: Array<{ title: string; badge: string }> };
    const open = await search("JW1-1");
    expect(open.job_work.find((row) => row.title === "JW1-1")?.badge).toBe(
      "Pending",
    );
    const partial = await search("JW1-2");
    expect(partial.job_work.find((row) => row.title === "JW1-2")?.badge).toBe(
      "Partial",
    );
    const closed = await search("JW1-3");
    expect(closed.job_work.find((row) => row.title === "JW1-3")?.badge).toBe(
      "Received",
    );
  });

  test("repeated send close and reopen calls keep the revision and history unchanged", async () => {
    const api = createDemoApi();
    const created = await api.request("/api/job-work/sends", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: sendFields(),
      }),
    });
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    const close = (revision: number, closed: boolean) =>
      api.request(`/api/job-work/sends/${id}/close?company=demo-company`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision, closed }),
      });
    const read = async () => {
      const detail = (await (
        await api.request(`/api/job-work/sends/${id}?company=demo-company`)
      ).json()) as { record: { revision: number; closedManually: boolean } };
      const history = (await (
        await api.request(
          `/api/job-work/sends/${id}/history?company=demo-company`,
        )
      ).json()) as { versions: unknown[] };
      return {
        revision: detail.record.revision,
        closedManually: detail.record.closedManually,
        history: history.versions.length,
      };
    };
    expect((await close(1, true)).status).toBe(200);
    expect(await read()).toEqual({
      revision: 2,
      closedManually: true,
      history: 2,
    });
    expect((await close(2, true)).status).toBe(200);
    expect(await read()).toEqual({
      revision: 2,
      closedManually: true,
      history: 2,
    });
    expect((await close(2, false)).status).toBe(200);
    expect(await read()).toEqual({
      revision: 3,
      closedManually: false,
      history: 3,
    });
    expect((await close(3, false)).status).toBe(200);
    expect(await read()).toEqual({
      revision: 3,
      closedManually: false,
      history: 3,
    });
  });
});

describe("blank Dev mode", () => {
  test("starts with only the local user and browser, then builds the first records", async () => {
    const records = createDemoRecords({ seed: false });
    expect(records.companies).toEqual([]);
    expect(records.parties).toEqual([]);
    expect(records.qualities).toEqual([]);
    expect(records.masters).toEqual([]);
    expect(records.demoColorRecipes).toEqual([]);
    expect(records.orderSeeds).toEqual([]);
    expect(records.operationSeeds).toEqual([]);
    expect(records.user).toMatchObject({
      id: "dev-user",
      name: "Dev mode",
      email: "dev@local.test",
      phone: "+910000000000",
      status: "active",
      authVersion: 1,
    });
    expect(records.devices).toEqual([
      expect.objectContaining({
        label: "This browser",
        userAgent: "Local dev mode browser",
        isCurrent: true,
      }),
    ]);

    const api = createDemoApi({ seed: false });
    const me = (await (await api.request("/api/auth/me")).json()) as {
      user: { id: string; name: string; email: string; phone: string };
    };
    expect(me.user).toMatchObject({
      id: "dev-user",
      name: "Dev mode",
      email: "dev@local.test",
      phone: "+910000000000",
    });
    const devices = (await (await api.request("/api/auth/devices")).json()) as {
      devices: Array<{ label: string; userAgent: string; isCurrent: boolean }>;
    };
    expect(devices.devices).toEqual([
      expect.objectContaining({
        label: "This browser",
        userAgent: "Local dev mode browser",
        isCurrent: true,
      }),
    ]);
    for (const kind of ["company", "party", "quality", "color", "tare_item"]) {
      const result = await api.request(`/api/masters/${kind}`);
      expect(result.status).toBe(200);
      expect(await result.json()).toEqual({ records: [] });
    }
    expect(await (await api.request("/api/companies")).json()).toEqual({
      companies: [],
    });
    expect(await (await api.request("/api/parties")).json()).toEqual({
      parties: [],
    });
    expect(await (await api.request("/api/qualities")).json()).toEqual({
      qualities: [],
    });
    expect(await (await api.request("/api/color-recipes")).json()).toEqual({
      items: [],
    });
    expect(await (await api.request("/api/search?q=anything")).json()).toEqual({
      orders: [],
      packing: [],
      job_work: [],
      challans: [],
      masters: [],
    });

    const createMaster = async (body: object) => {
      const kind = (body as { kind: string }).kind;
      const result = await api.request(`/api/masters/${kind}`, {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify(body),
      });
      expect(result.status).toBe(201);
      return ((await result.json()) as { record: { id: string; name: string } })
        .record;
    };
    const company = await createMaster(
      masterInputSchema.parse({ kind: "company", name: "Blank Firm" }),
    );
    const buyer = await createMaster(
      masterInputSchema.parse({ kind: "party", name: "First Buyer" }),
    );
    const worker = await createMaster(
      masterInputSchema.parse({
        kind: "party",
        name: "First Dye Works",
        jobWorker: { alertDays: 3 },
      }),
    );
    const quality = await createMaster(
      masterInputSchema.parse({ kind: "quality", name: "150/48" }),
    );
    const color = await createMaster(
      masterInputSchema.parse({ kind: "color", name: "Maroon" }),
    );
    const tare = await createMaster(
      masterInputSchema.parse({
        kind: "tare_item",
        name: "Paper tube",
        weightKg: 0.025,
        appliesTo: "cone",
      }),
    );

    const emptyOrders = await api.request(`/api/orders?company=${company.id}`);
    expect(emptyOrders.status).toBe(200);
    expect(
      ((await emptyOrders.json()) as { orders: unknown[] }).orders,
    ).toEqual([]);
    for (const path of ["packing", "challans", "job-work/sends"]) {
      const result = await api.request(`/api/${path}?company=${company.id}`);
      expect(result.status).toBe(200);
      expect(((await result.json()) as { records: unknown[] }).records).toEqual(
        [],
      );
    }
    const emptyOverview = await api.request(
      `/api/overview?company=${company.id}`,
    );
    expect(emptyOverview.status).toBe(200);
    expect(
      ((await emptyOverview.json()) as { summary: { ordersCount: number } })
        .summary.ordersCount,
    ).toBe(0);

    const recipe = await postJson(api, "/api/color-recipes", {
      qualityId: quality.id,
      colorId: color.id,
      note: "First recipe",
      swatchHex: "#7a1e2e",
    });
    expect(recipe.status).toBe(201);

    const opHeaders = () => ({
      ...jsonHeaders,
      "X-Operation-Id": crypto.randomUUID(),
      "X-Operation-Created-At": new Date().toISOString(),
    });
    const orderResponse = await api.request("/api/orders", {
      method: "POST",
      headers: opHeaders(),
      body: JSON.stringify({
        companyId: company.id,
        partyId: buyer.id,
        date: "2026-12-22",
        dueDate: null,
        deliveryLocationId: null,
        notes: "First order",
        lines: [
          {
            denier: quality.name,
            colorId: color.id,
            targetKg: 50,
            targetCones: null,
            notes: null,
          },
        ],
      }),
    });
    expect(orderResponse.status).toBe(201);
    const order = (
      (await orderResponse.json()) as {
        order: { id: string; number: number };
      }
    ).order;
    expect(order.number).toBe(1);

    const packingResponse = await api.request("/api/packing", {
      method: "POST",
      headers: opHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: {
          companyId: company.id,
          date: "2026-12-22",
          lotNo: "FIRST-LOT",
          colorId: color.id,
          colorLabel: color.name,
          denier: quality.name,
          customerId: buyer.id,
          customerName: buyer.name,
          orderId: order.id,
          orderNo: "",
          sourceReceiveId: null,
          sourceReceiveNo: "",
          tareItems: [
            {
              id: tare.id,
              label: tare.name,
              weightKg: 0.025,
              appliesTo: "cone",
            },
          ],
          remarks: "",
          boxes: [
            {
              key: crypto.randomUUID(),
              boxNo: "BOX-1",
              cones: "1",
              grossKg: "5",
              baseTareKg: "",
              lessKg: null,
              isReject: false,
              rejectNote: "",
            },
          ],
        },
      }),
    });
    expect(packingResponse.status).toBe(201);
    const packingId = ((await packingResponse.json()) as { id: string }).id;
    expect(packingId).toBeTruthy();

    const stockResponse = await api.request(
      `/api/challans/stock?company=${company.id}`,
    );
    expect(stockResponse.status).toBe(200);
    const stock = (
      (await stockResponse.json()) as {
        stock: Array<{
          id: string;
          lotNo: string | null;
          denier: string | null;
          colorId: string | null;
          box: {
            boxNo: string;
            grossKg: number;
            lessKg: number;
            cones: number;
          };
        }>;
      }
    ).stock;
    const box = stock[0];
    if (!box) throw new Error("Missing first packed box");
    const challanResponse = await api.request("/api/challans", {
      method: "POST",
      headers: opHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: {
          companyId: company.id,
          challanType: "delivery",
          seriesCode: "DC1",
          customHeading: "",
          date: "2026-12-22",
          partyId: buyer.id,
          partyName: buyer.name,
          deliveryLocationId: null,
          deliveryLocationLabel: "",
          remarks: "",
          rows: [
            {
              key: crypto.randomUUID(),
              sourceBatchId: box.id,
              boxNo: box.box.boxNo,
              lotNo: box.lotNo ?? "",
              denier: box.denier ?? "",
              colorId: box.colorId,
              colorLabel: color.name,
              bags: "1",
              cones: String(box.box.cones),
              grossKg: String(box.box.grossKg),
              lessKg: String(box.box.lessKg),
            },
          ],
        },
      }),
    });
    expect(challanResponse.status).toBe(201);

    const sendResponse = await api.request("/api/job-work/sends", {
      method: "POST",
      headers: opHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: {
          companyId: company.id,
          date: "2026-12-22",
          dueDate: null,
          jobWorkerId: worker.id,
          jobWorkerName: worker.name,
          orderId: order.id,
          orderNo: "",
          remarks: "",
          closedManually: false,
          rows: [
            {
              key: crypto.randomUUID(),
              sourceBatchId: null,
              boxNo: "",
              lotNo: "FIRST-LOT",
              denier: quality.name,
              colorId: color.id,
              colorLabel: color.name,
              bags: "1",
              cones: "2",
              grossKg: "4",
              lessKg: "0.1",
            },
          ],
        },
      }),
    });
    expect(sendResponse.status).toBe(201);

    const recipes = await api.request("/api/color-recipes");
    expect(recipes.status).toBe(200);
    expect(
      ((await recipes.json()) as { items: Array<{ id: string }> }).items,
    ).toHaveLength(1);
    const orders = await api.request(`/api/orders?company=${company.id}`);
    expect(
      ((await orders.json()) as { orders: Array<{ number: number }> }).orders,
    ).toHaveLength(1);
    const packingList = await api.request(`/api/packing?company=${company.id}`);
    expect(
      ((await packingList.json()) as { records: unknown[] }).records,
    ).toHaveLength(1);
    const challanList = await api.request(
      `/api/challans?company=${company.id}`,
    );
    expect(
      ((await challanList.json()) as { records: unknown[] }).records,
    ).toHaveLength(1);
    const sendList = await api.request(
      `/api/job-work/sends?company=${company.id}`,
    );
    expect(
      ((await sendList.json()) as { records: unknown[] }).records,
    ).toHaveLength(1);
  });
});
