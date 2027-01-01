import { createDevInstance } from "../../scripts/dev-mode/api";
import { createBlankRecords } from "../../scripts/dev-mode/records";
import { describe, expect, test } from "bun:test";
import { masterInputSchema } from "@kataria-syntex/shared";
import viteConfig from "../../vite.config.ts";
import {
  addChallanType,
  setUpChallan,
  createSampleApi,
} from "../fixtures/sample-api";
import { createSampleRecords } from "../fixtures/sample-records";
import { DEV_CODE, DEV_LOGIN } from "../../scripts/dev-mode/records";

const jsonHeaders = { "Content-Type": "application/json" };
const postJson = (
  api: ReturnType<typeof createSampleApi>,
  path: string,
  body: object,
) =>
  api.request(path, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });

describe("local UI test", () => {
  test("unified code login answers one generic challenge and claims the sample session", async () => {
    const api = createSampleApi();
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
      { requestId, claimSecret, code: "ABCDEFGH", ticket },
      { requestId, claimSecret: "x".repeat(43), code: DEV_CODE, ticket },
      { requestId, claimSecret, code: DEV_CODE, ticket: "stale-ticket" },
      {
        requestId: crypto.randomUUID(),
        claimSecret,
        code: DEV_CODE,
        ticket,
      },
    ]) {
      const res = await postJson(api, "/api/auth/login/claim", body);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "invalid_code" });
    }
    // Small letters and the dash are accepted, as the server accepts them.
    const typed = `${DEV_CODE.slice(0, 4)}-${DEV_CODE.slice(4)}`.toLowerCase();
    const claimed = await postJson(api, "/api/auth/login/claim", {
      requestId,
      claimSecret,
      code: typed,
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
          code: DEV_CODE,
          ticket,
        })
      ).status,
    ).toBe(401);
  });

  test("qr sign-in starts, approves and claims the standing sample request", async () => {
    const api = createSampleApi();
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
      code: DEV_LOGIN.code,
      claimSecret: DEV_LOGIN.claimSecret,
      ticket: DEV_LOGIN.ticket,
    });
    // The client never chooses a purpose; the server derives it.
    expect(
      (await postJson(api, "/api/auth/qr/start", { purpose: "owner" })).status,
    ).toBe(400);

    // Info lookup by id and by code, dashed or plain, carries no proof state.
    const info = await api.request(`/api/auth/qr/info?id=${DEV_LOGIN.id}`);
    const infoBody = (await info.json()) as Record<string, unknown>;
    expect(infoBody).toEqual({
      id: DEV_LOGIN.id,
      status: "pending",
      deviceLabel: DEV_LOGIN.deviceLabel,
      platform: "desktop",
      expiresAt: expect.any(String),
      accountName: "Test user",
    });
    for (const code of [DEV_LOGIN.code, DEV_LOGIN.code.replace(/-/g, "")]) {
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
      code: DEV_LOGIN.code,
      claimSecret: DEV_LOGIN.claimSecret,
      ticket: DEV_LOGIN.ticket,
    };
    const pending = await postJson(api, "/api/auth/qr/status", pollBody);
    expect(pending.status).toBe(200);
    expect(await pending.json()).toEqual({ status: "pending" });

    // Approve by full code; the outcome carries no code and no delivery.
    const approved = await postJson(api, "/api/auth/qr/approve", {
      code: DEV_LOGIN.code,
    });
    expect(approved.status).toBe(200);
    expect(await approved.json()).toEqual({
      grantedTo: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      grantedName: "Test user",
      grantedSelf: true,
    });
    // A second approval conflicts, and the waiting side now claims the session.
    expect(
      (await postJson(api, "/api/auth/qr/approve", { code: DEV_LOGIN.code }))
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
    const infoAfter = await api.request(`/api/auth/qr/info?id=${DEV_LOGIN.id}`);
    expect(((await infoAfter.json()) as { status: string }).status).toBe(
      "approved",
    );
  });

  test("qr approve rejects unknown requests, wrong suffixes and old shapes", async () => {
    const api = createSampleApi();
    const approve = (body: object) =>
      postJson(api, "/api/auth/qr/approve", body);
    // Approve by id plus the shown suffix works on a fresh request.
    expect(
      (
        await approve({
          id: DEV_LOGIN.id,
          suffix: DEV_LOGIN.code.slice(-4),
        })
      ).status,
    ).toBe(200);
    const fresh = createSampleApi();
    const approveFresh = (body: object) =>
      postJson(fresh, "/api/auth/qr/approve", body);
    const wrongSuffix = await approveFresh({
      id: DEV_LOGIN.id,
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
          code: DEV_LOGIN.code,
          targetUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          claimMethod: "qr",
        })
      ).status,
    ).toBe(400);
    // A wrong ticket on the waiting side is a credential failure.
    const badPoll = await postJson(fresh, "/api/auth/qr/status", {
      code: DEV_LOGIN.code,
      claimSecret: DEV_LOGIN.claimSecret,
      ticket: "stale-ticket",
    });
    expect(badPoll.status).toBe(401);
    expect(await badPoll.json()).toEqual({ error: "invalid_code" });
  });

  test("opens with a sample account and rejects account security actions", async () => {
    const api = createSampleApi();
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
    const api = createSampleApi();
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
        await api.request(`/api/auth/qr/info?id=${DEV_LOGIN.id}`, {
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
        code: DEV_CODE,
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
            plugin.name === "threads-local-test",
        ),
    ).toBe(false);
    expect(production.define?.["import.meta.env.VITE_API_URL"]).toBeUndefined();
  });

  test("masters register endpoints paginate forward and backward across full datasets", async () => {
    const api = createSampleApi();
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
    const api = createSampleApi();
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
          companyId: "test-company",
          date: "2026-10-28",
          orders: [
            {
              partyId: "test-owner",
              deliveryLocationId: null,
              denier: "150/48",
              colorId: null,
              jobWorkerId: null,
              targetKg: 80 + index,
              targetCones: null,
              notes: `BIN-${refBase}-${index + 1}`,
            },
          ],
        }),
      });
      expect(created.status).toBe(201);
      const { orders: createdOrders } = (await created.json()) as {
        orders: { id: string; number: number; revision: number }[];
      };
      const order = createdOrders[0]!;
      lastNumber = order.number;
      const deleted = await api.request(
        `/api/orders/${order.id}?company=test-company&revision=${order.revision}`,
        { method: "DELETE" },
      );
      expect(deleted.status).toBe(204);
    }

    const binPage1 = (await (
      await api.request(
        "/api/recycle-bin?company=test-company&sort=title&direction=asc",
      )
    ).json()) as {
      items: Array<{
        id: string;
        entity: string;
        title: string;
        purgeAt: string;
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
        `/api/recycle-bin?company=test-company&sort=title&direction=asc&cursor=${encodeURIComponent(JSON.stringify(binPage1.nextCursor))}`,
      )
    ).json()) as typeof binPage1;
    expect(binPage2.items.length).toBeGreaterThan(0);
    expect(binPage2.prevCursor?.edge).toBe("prev");

    const binBack = (await (
      await api.request(
        `/api/recycle-bin?company=test-company&sort=title&direction=asc&cursor=${encodeURIComponent(JSON.stringify(binPage2.prevCursor))}`,
      )
    ).json()) as typeof binPage1;
    expect(binBack.items.map((item) => item.id)).toEqual(
      binPage1.items.map((item) => item.id),
    );
    expect(binBack.prevCursor).toBeNull();

    const filteredBin = (await (
      await api.request(
        `/api/recycle-bin?company=test-company&q=${encodeURIComponent(`ORD-${lastNumber}`)}`,
      )
    ).json()) as typeof binPage1;
    expect(filteredBin.summary.count).toBe(1);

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
        await api.request("/api/recycle-bin?company=test-company", {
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
  boxNo: "",
  lotNo,
  denier: "150/48",
  colorId: null,
  colorLabel: "",
  bags: "1",
  cones: "3",
  grossKg: "3",
  packingTareKg: "0.2",
  skipTareIds: [],
  packType: "box",
});

describe("test job work and linked operations", () => {
  test("delivery challans save direct rows and the stock route is gone", async () => {
    const api = createSampleApi();
    expect(
      (await api.request("/api/challans/stock?company=test-company")).status,
    ).toBe(404);
    const response = await api.request("/api/challans", {
      method: "POST",
      headers: operationHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: {
          companyId: "test-company",
          challanType: "delivery",
          typeId: "delivery",
          typeName: "Delivery Challan",
          date: "2026-12-17",
          partyId: "test-owner",
          partyName: "Shah Textiles",
          deliveryLocationId: null,
          deliveryLocationLabel: "",
          remarks: "",
          rows: [
            {
              key: crypto.randomUUID(),
              boxNo: "BOX-DIRECT",
              lotNo: "DIRECT-LOT",
              denier: "150/48",
              colorId: null,
              colorLabel: "",
              bags: "1",
              cones: "5",
              grossKg: "5",
              packingTareKg: "0.2",
              skipTareIds: [],
              packType: "box",
            },
          ],
        },
      }),
    });
    expect(response.status).toBe(201);
    const { id } = (await response.json()) as { id: string };
    const detail = (await (
      await api.request(`/api/challans/${id}?company=test-company`)
    ).json()) as {
      record: { revision: number; rows: Array<{ boxNo: string }> };
    };
    expect(detail.record.rows[0]?.boxNo).toBe("BOX-DIRECT");
    expect(
      (
        await api.request(`/api/challans/${id}?company=test-company`, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ revision: detail.record.revision }),
        })
      ).status,
    ).toBe(204);
  });

  test("custom challans stay standalone and reject return and order links", async () => {
    const api = createSampleApi();
    const readOrder = async () =>
      (await (
        await api.request(
          "/api/orders/0a000000-0000-4000-8000-000000000002?company=test-company",
        )
      ).json()) as {
        order: { progress: { dispatchedKg: number; dispatchedCones: number } };
      };
    const before = {
      order: await readOrder(),
    };
    const customFields = {
      companyId: "test-company",
      challanType: "custom",
      typeId: "ch1",
      typeName: "Gate pass",
      date: "2026-12-17",
      partyId: "test-owner",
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
    expect(
      (
        await postChallan({
          ...customFields,
          challanType: "return",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await postChallan({
          ...customFields,
          typeId: "delivery",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await postChallan({
          ...customFields,
          challanType: "delivery",
          typeId: "ch1",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await postChallan({
          ...customFields,
          typeId: "missing",
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await postChallan({
          ...customFields,
          rows: [
            {
              ...customFields.rows[0],
              orderId: "0a000000-0000-4000-8000-000000000001",
            },
          ],
        })
      ).status,
    ).toBe(400);
    const created = await postChallan(customFields);
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    const detail = (await (
      await api.request(`/api/challans/${id}?company=test-company`)
    ).json()) as {
      record: {
        challanNo: string;
        rows: Array<{ boxNo: string; orderId?: string | null }>;
      };
    };
    expect(detail.record.challanNo).toBe("CH1-2");
    expect(detail.record.rows.every((row) => !row.orderId)).toBe(true);
    expect(
      detail.record.rows[0] && "sourceBatchId" in detail.record.rows[0],
    ).toBe(false);
    expect(await readOrder()).toEqual(before.order);
  });

  test("recycle-bin restore rejects a non-standalone custom challan", async () => {
    const data = createSampleRecords();
    const custom = data.operationSeeds.find(
      (seed) => seed.kind === "challan" && seed.record.challanType === "custom",
    );
    if (!custom || custom.kind !== "challan") {
      throw new Error("Missing custom challan sample");
    }
    custom.record = {
      ...custom.record,
      rows: custom.record.rows.map((row) => ({
        ...row,
        orderId: "0a000000-0000-4000-8000-000000000001",
      })),
    };
    const { app } = createDevInstance(data);
    const id = custom.record.id;
    const deleted = await app.request(
      `/api/challans/${id}?company=test-company`,
      {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: custom.record.revision }),
      },
    );
    expect(deleted.status).toBe(204);
    const restored = await app.request(
      `/api/recycle-bin/challan/${id}/restore?company=test-company`,
      { method: "POST" },
    );
    expect(restored.status).toBe(400);
    expect(await restored.json()).toEqual({ error: "invalid_request" });
    const detail = await app.request(
      `/api/challans/${id}?company=test-company`,
    );
    expect(detail.status).toBe(404);
  });

  test("a firm adds, renumbers and deletes a custom challan", async () => {
    const api = createSampleApi();
    const list = async () =>
      (
        (await (
          await api.request(
            "/api/challans/types?company=test-company&date=2026-12-17",
          )
        ).json()) as { types: { id: string; nextChallanNo: string }[] }
      ).types;
    const type = {
      companyId: "test-company",
      name: "Outward",
      prefix: "KS/",
      suffix: "/26",
    };
    const id = await addChallanType(api, { ...type, nextNumber: 41 });
    const nextOf = async () =>
      (await list()).find((row) => row.id === id)?.nextChallanNo;
    expect(await nextOf()).toBe("KS/41/26");
    const make = async () => {
      const saved = await api.request("/api/challans", {
        method: "POST",
        headers: operationHeaders(),
        body: JSON.stringify({
          revision: null,
          reason: "",
          fields: {
            companyId: "test-company",
            challanType: "custom",
            typeId: id,
            date: "2026-12-17",
            partyId: "test-owner",
            partyName: "Shah Textiles",
            deliveryLocationId: null,
            deliveryLocationLabel: "",
            remarks: "",
            rows: [looseRow("LOT-1")],
          },
        }),
      });
      expect(saved.status).toBe(201);
      const made = ((await saved.json()) as { id: string }).id;
      const { record } = (await (
        await api.request(`/api/challans/${made}?company=test-company`)
      ).json()) as { record: { challanNo: string; typeName: string } };
      return record;
    };
    const save = (over: object) =>
      api.request(`/api/challans/types/${id}`, {
        method: "PUT",
        headers: jsonHeaders,
        body: JSON.stringify({ ...type, ...over }),
      });
    expect(await make()).toMatchObject({
      challanNo: "KS/41/26",
      typeName: "Outward",
    });
    expect(await nextOf()).toBe("KS/42/26");

    // A number already printed never prints again.
    const reused = await save({ nextNumber: 41 });
    expect(reused.status).toBe(409);
    expect(await reused.json()).toEqual({ error: "challan_number_used" });

    // A new prefix may start from 1. Going back to the old one may not.
    expect((await save({ prefix: "G/", nextNumber: 1 })).status).toBe(200);
    expect((await make()).challanNo).toBe("G/1/26");
    expect((await save({ prefix: "KS/" })).status).toBe(409);

    // A blank prefix prints plain numbers.
    expect((await save({ prefix: "", suffix: "", nextNumber: 7 })).status).toBe(
      200,
    );
    expect((await make()).challanNo).toBe("7");

    // Names stay apart, whatever their case and spaces.
    for (const name of ["delivery challan", "CustomChallan"])
      expect((await save({ name })).status).toBe(409);

    const removed = await api.request(
      `/api/challans/types/${id}?company=test-company`,
      { method: "DELETE" },
    );
    expect(removed.status).toBe(204);
    expect(await nextOf()).toBeUndefined();
    const { records } = (await (
      await api.request("/api/challans?company=test-company&q=outward")
    ).json()) as { records: { challanNo: string }[] };
    expect(records.map((row) => row.challanNo).sort()).toEqual([
      "7",
      "G/1/26",
      "KS/41/26",
    ]);
  });

  test("each firm sets up its own two fixed challans, once", async () => {
    const api = createSampleApi();
    const company = "test-company-2";
    const list = async () =>
      (
        (await (
          await api.request(`/api/challans/types?company=${company}`)
        ).json()) as {
          types: { id: string; name: string; nextChallanNo: string }[];
        }
      ).types;
    const send = (method: string, id: string, over: object = {}) =>
      api.request(`/api/challans/types/${id}`, {
        method,
        headers: jsonHeaders,
        body: JSON.stringify({
          companyId: company,
          name:
            id === "delivery"
              ? "Delivery Challan"
              : "Job Work Delivery Challan",
          ...over,
        }),
      });
    expect(await list()).toMatchObject([
      { id: "delivery", name: "Delivery Challan", ready: false },
      { id: "job_work", name: "Job Work Delivery Challan", ready: false },
    ]);
    expect((await send("PUT", "delivery")).status).toBe(404);

    // Two people at the same moment make one, and the first answer stands.
    const both = await Promise.all([
      send("POST", "delivery", { prefix: "A" }),
      send("POST", "delivery", { prefix: "B" }),
    ]);
    expect(both.map((saved) => saved.status)).toEqual([201, 409]);
    expect(await both[1]?.json()).toEqual({ error: "challan_type_ready" });
    expect((await send("POST", "job_work", { nextNumber: 5 })).status).toBe(
      201,
    );
    expect(await list()).toMatchObject([
      { id: "delivery", nextChallanNo: "A-1", ready: true },
      { id: "job_work", nextChallanNo: "5", ready: true },
    ]);

    // Settings change; the name does not, and neither goes away.
    expect((await send("PUT", "delivery", { prefix: "C" })).status).toBe(200);
    expect((await send("PUT", "delivery", { name: "Gate" })).status).toBe(400);
    for (const id of ["delivery", "job_work"])
      expect(
        (
          await api.request(`/api/challans/types/${id}?company=${company}`, {
            method: "DELETE",
          })
        ).status,
      ).toBe(400);
    expect((await list())[0]?.nextChallanNo).toBe("C-1");

    const log = await (await api.request("/api/history")).text();
    expect(log).toContain("Delivery Challan settings");
  });

  test("numbers start again each financial year when asked", async () => {
    const api = createSampleApi();
    const id = await addChallanType(api, {
      name: "Yearly",
      nextNumber: 9,
      resetOnFinancialYear: true,
    });
    const nextOn = async (date: string) =>
      (
        (await (
          await api.request(
            `/api/challans/types?company=test-company&date=${date}`,
          )
        ).json()) as { types: { id: string; nextNumber: number }[] }
      ).types.find((row) => row.id === id)?.nextNumber;
    const today = new Date(Date.now() + 330 * 60_000)
      .toISOString()
      .slice(0, 10);
    expect(await nextOn(today)).toBe(9);
    expect(await nextOn("2031-04-01")).toBe(1);
  });

  test("the Challans list holds every kind, and only what the person may see", async () => {
    const kinds = async (api: ReturnType<typeof createSampleApi>) =>
      (
        (await (
          await api.request("/api/challans?company=test-company")
        ).json()) as { records: { kind: string; challanNo: string | null }[] }
      ).records;
    const all = await kinds(createSampleApi());
    expect(new Set(all.map((row) => row.kind))).toEqual(
      new Set(["challan", "job_work"]),
    );
    // Yarn sent without a challan is not a challan.
    expect(all.every((row) => row.challanNo)).toBe(true);
    const jobWork = await kinds(createSampleApi({ job_work: "view" }));
    expect(new Set(jobWork.map((row) => row.kind))).toEqual(
      new Set(["job_work"]),
    );
    const dispatch = await kinds(createSampleApi({ challans: "view" }));
    expect(new Set(dispatch.map((row) => row.kind))).toEqual(
      new Set(["challan"]),
    );
  });

  test("summary.types counts each visible series regardless of filters, skips deleted challans, and uses the newest name", async () => {
    const api = createSampleApi();
    const readSummary = async (
      target: ReturnType<typeof createSampleApi>,
      query = "",
    ) => {
      const response = await target.request(
        `/api/challans?company=test-company${query}`,
      );
      expect(response.status).toBe(200);
      return (
        (await response.json()) as {
          summary: {
            total: number;
            count: number;
            types: { typeId: string; typeName: string; count: number }[];
          };
        }
      ).summary;
    };
    const makeCustom = async (typeId: string, date: string) => {
      const saved = await api.request("/api/challans", {
        method: "POST",
        headers: operationHeaders(),
        body: JSON.stringify({
          revision: null,
          reason: "",
          fields: {
            companyId: "test-company",
            challanType: "custom",
            typeId,
            date,
            partyId: "test-owner",
            partyName: "Shah Textiles",
            deliveryLocationId: null,
            deliveryLocationLabel: "",
            remarks: "",
            rows: [looseRow("LOT-SUM")],
          },
        }),
      });
      expect(saved.status).toBe(201);
      return ((await saved.json()) as { id: string }).id;
    };

    const typeId = await addChallanType(api, {
      name: "Old Pass",
      prefix: "OP/",
    });
    await makeCustom(typeId, "2026-12-10");
    const renamed = await api.request(`/api/challans/types/${typeId}`, {
      method: "PUT",
      headers: jsonHeaders,
      body: JSON.stringify({
        companyId: "test-company",
        name: "Alpha Pass",
        prefix: "OP/",
        suffix: "",
        terms: "",
        resetOnFinancialYear: false,
      }),
    });
    expect(renamed.status).toBe(200);
    await makeCustom(typeId, "2026-12-15");
    const deletedId = await makeCustom(typeId, "2026-12-20");

    const removed = await api.request(
      `/api/challans/${deletedId}?company=test-company`,
      {
        method: "DELETE",
        headers: jsonHeaders,
        body: JSON.stringify({ revision: 1 }),
      },
    );
    expect(removed.status).toBe(204);

    const baseSummary = await readSummary(api);
    const alpha = baseSummary.types.find((entry) => entry.typeId === typeId);
    expect(alpha).toEqual({ typeId, typeName: "Alpha Pass", count: 2 });
    // Order is by typeName then typeId.
    const sorted = [...baseSummary.types].sort(
      (a, b) =>
        a.typeName.localeCompare(b.typeName) ||
        a.typeId.localeCompare(b.typeId),
    );
    expect(baseSummary.types).toEqual(sorted);

    // Search and typeId filters leave summary.types unchanged.
    const filtered = await readSummary(
      api,
      `&q=no-such-match&typeId=${typeId}`,
    );
    expect(filtered.count).toBe(0);
    expect(filtered.types).toEqual(baseSummary.types);

    // A person who sees only job work gets only job work series.
    const jwOnly = await readSummary(createSampleApi({ job_work: "view" }));
    expect(jwOnly.types.length).toBeGreaterThan(0);
    expect(jwOnly.types.every((entry) => entry.typeId !== typeId)).toBe(true);
    expect(jwOnly.total).toBe(
      jwOnly.types.reduce((sum, entry) => sum + entry.count, 0),
    );
  });
});

describe("challan drafts", () => {
  const headers = () => ({
    "Content-Type": "application/json",
    "X-Operation-Id": crypto.randomUUID(),
    "X-Operation-Created-At": new Date().toISOString(),
  });

  test("stores incomplete drafts on the server without affecting registers, numbering or stock", async () => {
    const api = createSampleApi();
    const beforeChallans = (await (
      await api.request("/api/challans?company=test-company")
    ).json()) as {
      summary: { total: number; count: number };
      records: unknown[];
    };
    const readNextDc1 = async () => {
      const listed = (await (
        await api.request(
          "/api/challans/types?company=test-company&date=2026-12-22",
        )
      ).json()) as {
        types: Array<{ id: string; nextChallanNo: string }>;
      };
      return listed.types.find((item) => item.id === "delivery")?.nextChallanNo;
    };
    const beforeNumber = await readNextDc1();

    const created = await api.request(
      "/api/challans/drafts?company=test-company",
      {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          fields: {
            companyId: "test-company",
            challanType: "delivery",
            remarks: "Half filled",
          },
        }),
      },
    );
    expect(created.status).toBe(201);
    const { draft: incomplete } = (await created.json()) as {
      draft: {
        id: string;
        revision: number;
        date: string;
        partyId: string | null;
        rows: unknown[];
        challanNo?: string;
      };
    };
    expect(incomplete).toMatchObject({
      revision: 1,
      date: "",
      partyId: null,
      rows: [],
    });
    expect(incomplete.challanNo).toBeUndefined();

    const updated = await api.request(
      `/api/challans/drafts/${incomplete.id}?company=test-company`,
      {
        method: "PUT",
        headers: headers(),
        body: JSON.stringify({
          revision: 1,
          fields: {
            companyId: "test-company",
            challanType: "delivery",
            typeId: "delivery",
            date: "2026-12-22",
            partyId: "test-owner",
            partyName: "Shah Textiles",
            tareItems: [
              {
                id: "tube-1",
                label: "Paper tube",
                weightKg: 0.025,
                appliesTo: "cone",
              },
            ],
            rows: [
              {
                key: "draft-row-1",
                boxNo: "BOX-77",
                lotNo: "DRAFT-LOT-1",
                denier: "150/48",
                colorId: "test-color",
                colorLabel: "Maroon 8016",
                cones: "10",
                grossKg: "10",
                packingTareKg: "0.2",
                skipTareIds: [],
                packType: "box",
              },
            ],
          },
        }),
      },
    );
    expect(updated.status).toBe(200);
    const { draft: edited } = (await updated.json()) as {
      draft: {
        revision: number;
        rows: Array<{ boxNo: string; lotNo: string; packingTareKg: string }>;
      };
    };
    expect(edited.revision).toBe(2);
    expect(edited.rows[0]).toMatchObject({
      boxNo: "BOX-77",
      lotNo: "DRAFT-LOT-1",
      packingTareKg: "0.2",
    });

    const list = (await (
      await api.request("/api/challans/drafts?company=test-company")
    ).json()) as { drafts: Array<{ id: string }> };
    expect(list.drafts.map((row) => row.id)).toEqual([incomplete.id]);
    const afterChallans = (await (
      await api.request("/api/challans?company=test-company")
    ).json()) as {
      summary: { total: number; count: number };
      records: unknown[];
    };
    expect(afterChallans.summary).toEqual(beforeChallans.summary);
    expect(afterChallans.records).toEqual(beforeChallans.records);
    expect(await readNextDc1()).toBe(beforeNumber);
    const search = (await (
      await api.request(
        "/api/search?company=test-company&q=DRAFT-LOT-1&category=challans",
      )
    ).json()) as { challans: unknown[] };
    expect(search.challans).toEqual([]);

    const removed = await api.request(
      `/api/challans/drafts/${incomplete.id}?company=test-company`,
      { method: "DELETE" },
    );
    expect(removed.status).toBe(204);
    expect(
      (
        await api.request(
          `/api/challans/drafts/${incomplete.id}?company=test-company`,
        )
      ).status,
    ).toBe(404);
  });

  test("converts a draft to a challan once with normal validation, tare, number and draft removal", async () => {
    const api = createSampleApi();
    const readNextDc1 = async () => {
      const listed = (await (
        await api.request(
          "/api/challans/types?company=test-company&date=2026-12-22",
        )
      ).json()) as {
        types: Array<{ id: string; nextChallanNo: string }>;
      };
      return listed.types.find((item) => item.id === "delivery")?.nextChallanNo;
    };
    const nextBefore = await readNextDc1();
    const draftFields = {
      companyId: "test-company",
      challanType: "delivery",
      typeId: "delivery",
      typeName: "Delivery Challan",
      date: "2026-12-22",
      partyId: "test-owner",
      partyName: "Shah Textiles",
      orderId: null,
      orderNo: "",
      deliveryLocationId: null,
      deliveryLocationLabel: "",
      remarks: "",
      tareItems: [
        {
          id: "tube-1",
          label: "Paper tube",
          weightKg: 0.025,
          appliesTo: "cone",
        },
      ],
      rows: [
        {
          key: "draft-row-1",
          boxNo: "BOX-77",
          lotNo: "DRAFT-LOT-2",
          denier: "150/48",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "10",
          grossKg: "10",
          packingTareKg: "0.2",
          skipTareIds: [],
          packType: "box",
        },
      ],
    };
    const created = await api.request(
      "/api/challans/drafts?company=test-company",
      {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ fields: draftFields }),
      },
    );
    expect(created.status).toBe(201);
    const draftId = ((await created.json()) as { id: string }).id;

    const saved = await api.request("/api/challans", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        draftId,
        fields: draftFields,
      }),
    });
    expect(saved.status).toBe(201);
    const { id: challanId } = (await saved.json()) as { id: string };
    const detail = (await (
      await api.request(`/api/challans/${challanId}?company=test-company`)
    ).json()) as {
      record: {
        challanNo: string;
        totalNetKg: number;
        totalLessKg: number;
        totalCones: number;
      };
    };
    expect(detail.record.challanNo).toBe(nextBefore);
    expect(detail.record.totalLessKg).toBe(0.45);
    expect(detail.record.totalNetKg).toBe(9.55);
    expect(detail.record.totalCones).toBe(10);
    expect(
      (
        await api.request(
          `/api/challans/drafts/${draftId}?company=test-company`,
        )
      ).status,
    ).toBe(404);
    const nextAfter = await readNextDc1();
    expect(nextAfter).not.toBe(nextBefore);

    const second = await api.request("/api/challans", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        draftId,
        fields: draftFields,
      }),
    });
    expect(second.status).toBe(404);
    expect(await second.json()).toEqual({ error: "not_found" });
    expect(await readNextDc1()).toBe(nextAfter);
  });

  test("a draft that fails normal validation stays saved", async () => {
    const api = createSampleApi();
    const created = await api.request(
      "/api/challans/drafts?company=test-company",
      {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          fields: {
            companyId: "test-company",
            challanType: "delivery",
            typeId: "delivery",
            date: "2026-12-22",
            remarks: "Half filled",
          },
        }),
      },
    );
    const draftId = ((await created.json()) as { id: string }).id;
    const failed = await api.request("/api/challans", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        draftId,
        fields: {
          companyId: "test-company",
          challanType: "delivery",
          typeId: "delivery",
          date: "2026-12-22",
          partyId: "",
          partyName: "",
          rows: [],
        },
      }),
    });
    expect(failed.status).toBe(400);
    expect(
      (
        await api.request(
          `/api/challans/drafts/${draftId}?company=test-company`,
        )
      ).status,
    ).toBe(200);
  });
});

describe("blank Dev mode", () => {
  test("starts with only the local user and browser, then builds the first records", async () => {
    const records = createBlankRecords();
    expect(records.companies).toEqual([]);
    expect(records.parties).toEqual([]);
    expect(records.qualities).toEqual([]);
    expect(records.masters).toEqual([]);
    expect(records.devColorRecipes).toEqual([]);
    expect(records.orderSeeds).toEqual([]);
    expect(records.operationSeeds).toEqual([]);
    expect(records.user).toMatchObject({
      id: "dev-user",
      name: "Dev mode",
      email: "dev@local.test",
      phone: "+919800000000",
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

    const api = createDevInstance().app;
    const me = (await (await api.request("/api/auth/me")).json()) as {
      user: { id: string; name: string; email: string; phone: string };
    };
    expect(me.user).toMatchObject({
      id: "dev-user",
      name: "Dev mode",
      email: "dev@local.test",
      phone: "+919800000000",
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
    const emptyChallans = await api.request(
      `/api/challans?company=${company.id}`,
    );
    expect(emptyChallans.status).toBe(200);
    expect(
      ((await emptyChallans.json()) as { records: unknown[] }).records,
    ).toEqual([]);
    // A new firm has the two fixed challans, and nobody has set them up.
    expect(
      await (
        await api.request(`/api/challans/types?company=${company.id}`)
      ).json(),
    ).toMatchObject({
      types: [
        { id: "delivery", ready: false },
        { id: "job_work", ready: false },
      ],
    });
    const emptyRows = await api.request(
      `/api/orders/rows?company=${company.id}`,
    );
    expect(emptyRows.status).toBe(200);
    expect(
      ((await emptyRows.json()) as { summary: { count: number } }).summary
        .count,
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
        date: "2026-12-22",
        orders: [
          {
            partyId: buyer.id,
            deliveryLocationId: null,
            denier: quality.name,
            colorId: color.id,
            jobWorkerId: null,
            targetKg: 50,
            targetCones: null,
            notes: "First order",
          },
        ],
      }),
    });
    expect(orderResponse.status).toBe(201);
    const order = (
      (await orderResponse.json()) as {
        orders: { id: string; number: number; orderNo: string }[];
      }
    ).orders[0]!;
    expect(order.number).toBe(1);

    const challanResponse = await api.request("/api/challans", {
      method: "POST",
      headers: opHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: {
          companyId: company.id,
          challanType: "delivery",
          typeId: await setUpChallan(api, "delivery", {
            companyId: company.id,
            prefix: "DC1",
          }),
          typeName: "Delivery Challan",
          date: "2026-12-22",
          partyId: buyer.id,
          partyName: buyer.name,
          deliveryLocationId: null,
          deliveryLocationLabel: "",
          remarks: "",
          rows: [
            {
              key: crypto.randomUUID(),
              boxNo: "BOX-1",
              lotNo: "FIRST-LOT",
              denier: quality.name,
              colorId: color.id,
              colorLabel: color.name,
              bags: "1",
              cones: "1",
              grossKg: "5",
              packingTareKg: "0.2",
              skipTareIds: [],
              packType: "box",
            },
          ],
        },
      }),
    });
    expect(challanResponse.status).toBe(201);
    expect(
      (await api.request(`/api/challans/stock?company=${company.id}`)).status,
    ).toBe(404);

    const jobWorkResponse = await api.request("/api/job-work/records", {
      method: "POST",
      headers: opHeaders(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: {
          companyId: company.id,
          date: "2026-12-22",
          jobWorkerId: worker.id,
          jobWorkerName: worker.name,
          deliveryLocationId: null,
          deliveryLocationLabel: "",
          remarks: "",
          makeChallan: true,
          typeId: await setUpChallan(api, "job_work", {
            companyId: company.id,
            prefix: "JW1",
          }),
          typeName: "Job Work Delivery Challan",
          lots: [
            {
              key: crypto.randomUUID(),
              lotNo: "FIRST-LOT",
              denier: quality.name,
              colorId: color.id,
              colorLabel: color.name,
              allocations: [
                {
                  orderId: order.id,
                  orderNo: order.orderNo,
                  partyName: buyer.name,
                  cones: 2,
                },
              ],
              redyeOf: [],
              boxes: [
                {
                  key: crypto.randomUUID(),
                  boxNo: "",
                  cones: "2",
                  grossKg: "4",
                  packingTareKg: "0.1",
                  skipTareIds: [],
                  packType: "box",
                },
              ],
            },
          ],
        },
      }),
    });
    expect(jobWorkResponse.status).toBe(201);

    const recipes = await api.request("/api/color-recipes");
    expect(recipes.status).toBe(200);
    expect(
      ((await recipes.json()) as { items: Array<{ id: string }> }).items,
    ).toHaveLength(1);
    const orders = await api.request(`/api/orders?company=${company.id}`);
    expect(
      ((await orders.json()) as { orders: Array<{ number: number }> }).orders,
    ).toHaveLength(1);
    const challanList = await api.request(
      `/api/challans?company=${company.id}`,
    );
    expect(
      ((await challanList.json()) as { records: unknown[] }).records,
    ).toHaveLength(2);
  });
});
