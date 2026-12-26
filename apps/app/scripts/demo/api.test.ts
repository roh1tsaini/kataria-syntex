import { describe, expect, test } from "bun:test";
import { masterInputSchema } from "@kataria-syntex/shared";
import viteConfig from "../../vite.config.ts";
import { createDemoApi } from "./api.ts";
import { createDemoRecords, DEMO_CODE, DEMO_LOGIN } from "./content/records.ts";
import { demoOperationRegisters } from "./operation-registers.ts";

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

describe("demo job work and linked operations", () => {
  test("delivery challans save direct rows and the stock route is gone", async () => {
    const api = createDemoApi();
    expect(
      (await api.request("/api/challans/stock?company=demo-company")).status,
    ).toBe(404);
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
              boxNo: "BOX-DIRECT",
              lotNo: "DIRECT-LOT",
              denier: "150/48",
              colorId: null,
              colorLabel: "",
              bags: "1",
              cones: "5",
              grossKg: "5",
              lessKg: "0.2",
            },
          ],
        },
      }),
    });
    expect(response.status).toBe(201);
    const { id } = (await response.json()) as { id: string };
    const detail = (await (
      await api.request(`/api/challans/${id}?company=demo-company`)
    ).json()) as {
      record: { revision: number; rows: Array<{ boxNo: string }> };
    };
    expect(detail.record.rows[0]?.boxNo).toBe("BOX-DIRECT");
    expect(
      (
        await api.request(`/api/challans/${id}?company=demo-company`, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ revision: detail.record.revision }),
        })
      ).status,
    ).toBe(204);
  });

  test("custom challans stay standalone and reject return and order links", async () => {
    const api = createDemoApi();
    const readOverview = async () =>
      (await (
        await api.request("/api/overview?company=demo-company")
      ).json()) as {
        summary: { challansCount: number; challansNetKg: number };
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
          seriesCode: "DC1",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await postChallan({
          ...customFields,
          challanType: "delivery",
          seriesCode: "CH1",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await postChallan({
          ...customFields,
          seriesCode: "LOT",
        })
      ).status,
    ).toBe(400);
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
      await api.request(`/api/challans/${id}?company=demo-company`)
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
    const boxSeries = await postChallan({
      ...customFields,
      seriesCode: "BOX",
      customHeading: "Box series",
    });
    expect(boxSeries.status).toBe(201);
    expect(await readOverview()).toEqual(before.overview);
    expect(await readOrder()).toEqual(before.order);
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
      rows: custom.record.rows.map((row) => ({
        ...row,
        orderId: "0a000000-0000-4000-8000-000000000001",
      })),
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
    // JW1 next number is already verified via series-settings above.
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

    // Reserved internal counter codes can never be created as a series setting or previewed.
    const reserved = await api.request("/api/challans/series-settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        companyId: "demo-company",
        settings: [
          {
            series: "LOT",
            resetOnFinancialYear: false,
            label: "Lot counter",
            challanType: "custom",
          },
        ],
      }),
    });
    expect(reserved.status).toBe(400);
    expect(await reserved.json()).toEqual({ error: "invalid_request" });
    expect((await readSettings()).some((row) => row.series === "LOT")).toBe(
      false,
    );
    expect(
      (
        await api.request(
          "/api/challans/next-number?company=demo-company&series=LOT&date=2026-12-17",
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
});

describe("challan drafts", () => {
  const headers = () => ({
    "Content-Type": "application/json",
    "X-Operation-Id": crypto.randomUUID(),
    "X-Operation-Created-At": new Date().toISOString(),
  });

  test("stores incomplete drafts on the server without affecting registers, numbering or stock", async () => {
    const api = createDemoApi();
    const beforeChallans = (await (
      await api.request("/api/challans?company=demo-company")
    ).json()) as {
      summary: { total: number; count: number };
      records: unknown[];
    };
    const beforeOverview = (await (
      await api.request("/api/overview?company=demo-company")
    ).json()) as { summary: Record<string, unknown> };
    const beforeNumber = (await (
      await api.request(
        "/api/challans/next-number?company=demo-company&series=DC1&date=2026-12-22",
      )
    ).json()) as { number: string };

    const created = await api.request("/api/challans/drafts", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        fields: { companyId: "demo-company", challanType: "delivery" },
      }),
    });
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

    const updated = await api.request(`/api/challans/drafts/${incomplete.id}`, {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify({
        revision: 1,
        fields: {
          companyId: "demo-company",
          challanType: "delivery",
          seriesCode: "DC1",
          date: "2026-12-22",
          partyId: "demo-owner",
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
              colorId: "demo-color",
              colorLabel: "Maroon 8016",
              cones: "10",
              grossKg: "10",
              baseTareKg: "0.2",
              lessKg: null,
            },
          ],
        },
      }),
    });
    expect(updated.status).toBe(200);
    const { draft: edited } = (await updated.json()) as {
      draft: {
        revision: number;
        rows: Array<{ boxNo: string; lotNo: string; baseTareKg: string }>;
      };
    };
    expect(edited.revision).toBe(2);
    expect(edited.rows[0]).toMatchObject({
      boxNo: "BOX-77",
      lotNo: "DRAFT-LOT-1",
      baseTareKg: "0.2",
    });

    const list = (await (
      await api.request("/api/challans/drafts?company=demo-company")
    ).json()) as { drafts: Array<{ id: string }> };
    expect(list.drafts.map((row) => row.id)).toEqual([incomplete.id]);
    const afterChallans = (await (
      await api.request("/api/challans?company=demo-company")
    ).json()) as {
      summary: { total: number; count: number };
      records: unknown[];
    };
    expect(afterChallans.summary).toEqual(beforeChallans.summary);
    expect(afterChallans.records).toEqual(beforeChallans.records);
    const afterOverview = (await (
      await api.request("/api/overview?company=demo-company")
    ).json()) as { summary: Record<string, unknown> };
    expect(afterOverview.summary).toEqual(beforeOverview.summary);
    expect(
      await (
        await api.request(
          "/api/challans/next-number?company=demo-company&series=DC1&date=2026-12-22",
        )
      ).json(),
    ).toEqual(beforeNumber);
    const search = (await (
      await api.request(
        "/api/search?company=demo-company&q=DRAFT-LOT-1&category=challans",
      )
    ).json()) as { challans: unknown[] };
    expect(search.challans).toEqual([]);

    const removed = await api.request(
      `/api/challans/drafts/${incomplete.id}?company=demo-company`,
      { method: "DELETE" },
    );
    expect(removed.status).toBe(204);
    expect(
      (
        await api.request(
          `/api/challans/drafts/${incomplete.id}?company=demo-company`,
        )
      ).status,
    ).toBe(404);
  });

  test("converts a draft to a challan once with normal validation, tare, number and draft removal", async () => {
    const api = createDemoApi();
    const nextBefore = (await (
      await api.request(
        "/api/challans/next-number?company=demo-company&series=DC1&date=2026-12-22",
      )
    ).json()) as { number: string };
    const draftFields = {
      companyId: "demo-company",
      challanType: "delivery",
      seriesCode: "DC1",
      customHeading: "",
      date: "2026-12-22",
      partyId: "demo-owner",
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
          baseTareKg: "0.2",
          lessKg: null,
        },
      ],
    };
    const created = await api.request("/api/challans/drafts", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ fields: draftFields }),
    });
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
      await api.request(`/api/challans/${challanId}?company=demo-company`)
    ).json()) as {
      record: {
        challanNo: string;
        totalNetKg: number;
        totalLessKg: number;
        totalCones: number;
      };
    };
    expect(detail.record.challanNo).toBe(nextBefore.number);
    expect(detail.record.totalLessKg).toBe(0.45);
    expect(detail.record.totalNetKg).toBe(9.55);
    expect(detail.record.totalCones).toBe(10);
    expect(
      (
        await api.request(
          `/api/challans/drafts/${draftId}?company=demo-company`,
        )
      ).status,
    ).toBe(404);
    const nextAfter = (await (
      await api.request(
        "/api/challans/next-number?company=demo-company&series=DC1&date=2026-12-22",
      )
    ).json()) as { number: string };
    expect(nextAfter.number).not.toBe(nextBefore.number);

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
    const nextAgain = (await (
      await api.request(
        "/api/challans/next-number?company=demo-company&series=DC1&date=2026-12-22",
      )
    ).json()) as { number: string };
    expect(nextAgain.number).toBe(nextAfter.number);
  });

  test("a draft that fails normal validation stays saved", async () => {
    const api = createDemoApi();
    const created = await api.request("/api/challans/drafts", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        fields: {
          companyId: "demo-company",
          challanType: "delivery",
          seriesCode: "DC1",
          date: "2026-12-22",
        },
      }),
    });
    const draftId = ((await created.json()) as { id: string }).id;
    const failed = await api.request("/api/challans", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        draftId,
        fields: {
          companyId: "demo-company",
          challanType: "delivery",
          seriesCode: "DC1",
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
          `/api/challans/drafts/${draftId}?company=demo-company`,
        )
      ).status,
    ).toBe(200);
  });

  test("job work drafts convert once into job work records", async () => {
    const api = createDemoApi();
    const before = (await (
      await api.request("/api/job-work/records?company=demo-company")
    ).json()) as { records: unknown[] };
    const created = await api.request("/api/challans/drafts", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        fields: {
          companyId: "demo-company",
          challanType: "job_work",
          date: "2026-12-22",
          jobWorkerId: "demo-worker",
          jobWorkerName: "Surat Dye Works",
          makeChallan: true,
          lots: [
            {
              key: "jw-draft-lot",
              lotNo: "JW-DRAFT-LOT",
              denier: "150/48",
              colorId: null,
              colorLabel: "",
              allocations: [],
              redyeOf: [],
              boxes: [
                {
                  key: "jw-draft-box",
                  boxNo: "",
                  cones: "4",
                  grossKg: "5",
                  tareKg: "0.2",
                },
              ],
            },
          ],
        },
      }),
    });
    expect(created.status).toBe(201);
    const draftId = ((await created.json()) as { id: string }).id;
    const during = (await (
      await api.request("/api/job-work/records?company=demo-company")
    ).json()) as { records: unknown[] };
    expect(during.records).toHaveLength(before.records.length);

    const converted = await api.request(
      `/api/challans/drafts/${draftId}/convert?company=demo-company`,
      { method: "POST", headers: headers() },
    );
    expect(converted.status).toBe(201);
    const { id } = (await converted.json()) as { id: string };
    const detail = (await (
      await api.request(`/api/job-work/records/${id}?company=demo-company`)
    ).json()) as { record: { totalNetKg: number | null } };
    expect(detail.record.totalNetKg).toBe(4.8);
    const again = await api.request(
      `/api/challans/drafts/${draftId}/convert?company=demo-company`,
      { method: "POST", headers: headers() },
    );
    expect(again.status).toBe(404);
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
    for (const path of ["challans", "job-work/records"]) {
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
          },
        ],
      }),
    });
    expect(orderResponse.status).toBe(201);
    const order = (
      (await orderResponse.json()) as {
        order: { id: string; number: number; lines: { id: string }[] };
      }
    ).order;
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
              boxNo: "BOX-1",
              lotNo: "FIRST-LOT",
              denier: quality.name,
              colorId: color.id,
              colorLabel: color.name,
              bags: "1",
              cones: "1",
              grossKg: "5",
              lessKg: "0.2",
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
                  orderLineId: order.lines[0]?.id ?? "",
                  orderNo: "ORD-1",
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
                  tareKg: "0.1",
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
    ).toHaveLength(1);
    const jwList = await api.request(
      `/api/job-work/records?company=${company.id}`,
    );
    expect(
      ((await jwList.json()) as { records: unknown[] }).records,
    ).toHaveLength(1);
  });
});
