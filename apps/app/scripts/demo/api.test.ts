import { describe, expect, test } from "bun:test";
import {
  managementEventsPageSchema,
  masterInputSchema,
  telegramAdminsPageSchema,
  type LoginCodesPage,
} from "@kataria-syntex/shared";
import viteConfig from "../../vite.config.ts";
import { createDemoApi } from "./api.ts";
import { DEMO_CODE, DEMO_LOGIN } from "./content/records.ts";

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

  test("the owner code view lists live staff codes only", async () => {
    const api = createDemoApi();
    const res = await api.request("/api/auth/login/codes");
    expect(res.status).toBe(200);
    const page = (await res.json()) as LoginCodesPage;
    expect(page.nextCursor).toBeNull();
    expect(page.codes.map((row) => row.userId).sort()).toEqual([
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
    ]);
    for (const code of page.codes) {
      expect(code.code).toMatch(/^\d{8}$/);
      expect(Date.parse(code.expiresAt)).toBeGreaterThan(Date.now());
    }
    // The retired staff-login path is gone.
    expect((await api.request("/api/auth/staff-login/codes")).status).toBe(403);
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
    expect(infoBody).toMatchObject({
      status: "pending",
      deviceLabel: DEMO_LOGIN.deviceLabel,
      purpose: "owner",
    });
    expect(infoBody.ownerProofReady).toBeUndefined();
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
    expect(((await missing.json()) as { status: string }).status).toBe(
      "not_found",
    );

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
      "staff-login/start",
      "staff-login/claim",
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
        await api.request("/api/auth/login/codes", {
          headers: { Cookie: cookie },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await api.request("/api/auth/owner/proof/start", {
          method: "POST",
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

  test("demo Telegram administrators require owner proof and record valid audit events", async () => {
    const api = createDemoApi();
    const list = async () =>
      telegramAdminsPageSchema.parse(
        await (await api.request("/api/auth/telegram-admins")).json(),
      );
    const events = async () =>
      managementEventsPageSchema.parse(
        await (await api.request("/api/auth/management-events")).json(),
      );
    const telegramId = "745671239";

    const initialAdmins = await list();
    expect(initialAdmins.primaryOwnerId).toBe("900000001");
    expect(
      initialAdmins.admins.some((row) => row.telegramId === "900000001"),
    ).toBe(false);
    expect((await events()).items).toHaveLength(3);
    const deniedAdd = await postJson(api, "/api/auth/telegram-admins", {
      telegramId,
    });
    expect(deniedAdd.status).toBe(403);
    expect(await deniedAdd.json()).toEqual({ error: "owner_proof_required" });
    const deniedDelete = await api.request(
      `/api/auth/telegram-admins/${telegramId}`,
      { method: "DELETE" },
    );
    expect(deniedDelete.status).toBe(403);
    expect(await deniedDelete.json()).toEqual({
      error: "owner_proof_required",
    });

    // The step-up proof: start sends a fresh code, verify checks it.
    const proofStart = await api.request("/api/auth/owner/proof/start", {
      method: "POST",
    });
    expect(proofStart.status).toBe(200);
    expect(await proofStart.json()).toMatchObject({ delivery: "delivered" });
    const wrongCode = await postJson(api, "/api/auth/owner/proof/verify", {
      code: "00000000",
    });
    expect(wrongCode.status).toBe(400);
    expect(await wrongCode.json()).toEqual({ error: "invalid_code" });
    // The retired totp route is gone.
    expect(
      (await postJson(api, "/api/auth/owner/totp/verify", { code: "123456" }))
        .status,
    ).toBe(403);
    const proof = await postJson(api, "/api/auth/owner/proof/verify", {
      code: DEMO_CODE,
    });
    expect(proof.status).toBe(200);
    expect(await proof.json()).toEqual({ ok: true, validForSeconds: 300 });

    const added = await api.request("/api/auth/telegram-admins", {
      method: "POST",
      body: JSON.stringify({ telegramId }),
      headers: { "Content-Type": "application/json" },
    });
    expect(added.status).toBe(200);
    expect((await list()).admins).toContainEqual(
      expect.objectContaining({ telegramId, enabled: true }),
    );

    const removed = await api.request(
      `/api/auth/telegram-admins/${telegramId}`,
      { method: "DELETE" },
    );
    expect(removed.status).toBe(200);
    expect((await list()).admins).toContainEqual(
      expect.objectContaining({ telegramId, enabled: false }),
    );
    expect((await events()).items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          actorSource: "session",
          actorId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          action: "admin.add",
          subjectId: telegramId,
        }),
        expect.objectContaining({
          actorSource: "session",
          actorId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          action: "admin.remove",
          subjectId: telegramId,
        }),
      ]),
    );
  });

  test("staff reset-access and device revoke require owner proof and record audit events", async () => {
    const api = createDemoApi();
    const events = async () =>
      managementEventsPageSchema.parse(
        await (await api.request("/api/auth/management-events")).json(),
      );
    // The stock manager carries the seeded device; the packing operator starts
    // with none, which is the empty state the UI specs exercise.
    const staffId = "22222222-2222-4222-8222-222222222222";
    const deviceId = "d2222222-2222-4222-8222-222222222222";
    const staffList = async () =>
      (await (await api.request("/api/auth/staff")).json()) as {
        staff: Array<{ id: string; permissionVersion: number }>;
      };

    // Both routes demand a fresh owner proof first.
    const deniedReset = await api.request(
      `/api/auth/staff/${staffId}/reset-access`,
      { method: "POST" },
    );
    expect(deniedReset.status).toBe(403);
    expect(await deniedReset.json()).toEqual({
      error: "owner_proof_required",
    });
    const deniedRevoke = await api.request(
      `/api/auth/staff/${staffId}/devices/${deviceId}`,
      { method: "DELETE" },
    );
    expect(deniedRevoke.status).toBe(403);
    expect(await deniedRevoke.json()).toEqual({
      error: "owner_proof_required",
    });

    // Step up with the demo code.
    await api.request("/api/auth/owner/proof/start", { method: "POST" });
    const proof = await postJson(api, "/api/auth/owner/proof/verify", {
      code: DEMO_CODE,
    });
    expect(proof.status).toBe(200);

    // Unknown staff, malformed staff ids, malformed device ids and unknown
    // devices are rejected.
    expect(
      (
        await api.request("/api/auth/staff/not-a-uuid/reset-access", {
          method: "POST",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await api.request(
          "/api/auth/staff/99999999-9999-4999-8999-999999999999/reset-access",
          { method: "POST" },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await api.request("/api/auth/staff/not-a-uuid/devices/demo-phone", {
          method: "DELETE",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await api.request(`/api/auth/staff/${staffId}/devices/not-a-uuid`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await api.request(
          "/api/auth/staff/99999999-9999-4999-8999-999999999999/devices/d9999999-9999-4999-8999-999999999999",
          { method: "DELETE" },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await api.request(
          `/api/auth/staff/${staffId}/devices/d9999999-9999-4999-8999-999999999999`,
          { method: "DELETE" },
        )
      ).status,
    ).toBe(404);

    // A valid reset bumps the permission version and records the event.
    const before = await staffList();
    const beforeVersion =
      before.staff.find((row) => row.id === staffId)?.permissionVersion ?? 0;
    const reset = await api.request(`/api/auth/staff/${staffId}/reset-access`, {
      method: "POST",
    });
    expect(reset.status).toBe(200);
    expect(await reset.json()).toEqual({ ok: true });
    const after = await staffList();
    expect(
      after.staff.find((row) => row.id === staffId)?.permissionVersion,
    ).toBe(beforeVersion + 1);

    // The staff devices list shows the seeded device before revocation.
    const devicesBefore = (await (
      await api.request(`/api/auth/staff/${staffId}/devices`)
    ).json()) as { devices: Array<{ id: string; revokedAt: string | null }> };
    expect(devicesBefore.devices).toHaveLength(1);
    expect(devicesBefore.devices[0]?.id).toBe(deviceId);
    expect(devicesBefore.devices[0]?.revokedAt).toBeNull();

    // A valid device revoke answers the production shape and marks the device.
    const revoke = await api.request(
      `/api/auth/staff/${staffId}/devices/${deviceId}`,
      { method: "DELETE" },
    );
    expect(revoke.status).toBe(200);
    expect(await revoke.json()).toEqual({ ok: true, revokedCurrent: false });

    const devicesAfter = (await (
      await api.request(`/api/auth/staff/${staffId}/devices`)
    ).json()) as { devices: Array<{ id: string; revokedAt: string | null }> };
    expect(devicesAfter.devices[0]?.revokedAt).not.toBeNull();

    expect((await events()).items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: "staff.reset",
          subjectId: staffId,
        }),
        expect.objectContaining({
          action: "device.revoke",
          subjectId: deviceId,
        }),
      ]),
    );
  });

  test("does not load environment files, proxy live APIs or enter production builds", async () => {
    if (typeof viteConfig !== "function")
      throw new Error("Expected a Vite config factory");
    const demo = await viteConfig({
      command: "serve",
      mode: "demo",
      isPreview: false,
    });
    expect(demo.envDir).toBe(false);
    expect(demo.envPrefix).toEqual([]);
    expect(demo.server?.host).toBe("localhost");
    expect(demo.server?.proxy).toBeUndefined();
    expect(demo.define?.["import.meta.env.VITE_API_URL"]).toBe('""');
    await expect(
      viteConfig({ command: "build", mode: "demo" }),
    ).rejects.toThrow("local-only");
    await expect(
      viteConfig({ command: "serve", mode: "demo", isPreview: true }),
    ).rejects.toThrow("local-only");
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
      const deleted = await api.request(`/api/orders/${order.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: order.revision }),
      });
      expect(deleted.status).toBe(204);
    }

    const binPage1 = (await (
      await api.request("/api/recycle-bin?sort=title&direction=asc")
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
        `/api/recycle-bin?sort=title&direction=asc&cursor=${encodeURIComponent(JSON.stringify(binPage1.nextCursor))}`,
      )
    ).json()) as typeof binPage1;
    expect(binPage2.items.length).toBeGreaterThan(0);
    expect(binPage2.prevCursor?.edge).toBe("prev");

    const binBack = (await (
      await api.request(
        `/api/recycle-bin?sort=title&direction=asc&cursor=${encodeURIComponent(JSON.stringify(binPage2.prevCursor))}`,
      )
    ).json()) as typeof binPage1;
    expect(binBack.items.map((item) => item.id)).toEqual(
      binPage1.items.map((item) => item.id),
    );
    expect(binBack.prevCursor).toBeNull();

    const filteredBin = (await (
      await api.request(
        `/api/recycle-bin?q=${encodeURIComponent(`ORD-${lastNumber}`)}`,
      )
    ).json()) as typeof binPage1;
    expect(filteredBin.summary.count).toBe(1);
    expect(filteredBin.items[0]?.purgeAt).not.toBeNull();

    // Sign-out cookie gates protected API routes while health/config remain reachable
    const logoutRes = await api.request("/api/auth/logout", { method: "POST" });
    expect(logoutRes.status).toBe(200);
    const cookie =
      logoutRes.headers.get("set-cookie")?.split(";")[0] ?? "demo-signed-out=1";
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
      (await api.request("/api/recycle-bin", { headers: { Cookie: cookie } }))
        .status,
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
  unit: "kg",
  boxNo: "BOX-900",
  lotNo: "TEST-RCV",
  denier: "150/48",
  colorId: null,
  colorLabel: "",
  bags: "1",
  cones: "5",
  gross: "5",
  manualLess: true,
  less: "0.2",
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
  tubeTareId: null,
  tubeTareLabel: "",
  tubeGrams: 0,
  boxTareId: null,
  boxTareLabel: "",
  boxGrams: 0,
  remarks: "",
  rows: [receiveRow()],
  ...overrides,
});

describe("demo job work and linked operations", () => {
  test("job work sends carry sample pending work, number, close, history and recycle bin", async () => {
    const api = createDemoApi();
    const me = await (await api.request("/api/auth/me")).json();
    expect(me.user.workRole.permissions).toContain("job_work.manage");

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
    const bin = (await (await api.request("/api/recycle-bin")).json()) as {
      items: Array<{ entity: string; id: string }>;
    };
    expect(bin.items).toContainEqual(
      expect.objectContaining({ entity: "job_work_send", id }),
    );
    expect(
      (
        await api.request(`/api/recycle-bin/job_work_send/${id}/restore`, {
          method: "POST",
        })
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
          tubeTareId: null,
          tubeTareLabel: "",
          tubeGrams: 0,
          boxTareId: null,
          boxTareLabel: "",
          boxGrams: 0,
          remarks: "",
          boxes: [
            {
              key: crypto.randomUUID(),
              boxNo: "",
              unit: "kg",
              gross: "0.5",
              cones: "1",
              manualLess: true,
              less: "0.1",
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
              gross: "6",
              less: "0.3",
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

  test("every challan type imports a packed box and locks it until the challan is deleted", async () => {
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
    for (const [challanType, seriesCode] of [
      ["delivery", "DC1"],
      ["return", "RT1"],
      ["custom", "CH1"],
    ] as const) {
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
            challanType,
            seriesCode,
            customHeading: challanType === "custom" ? "Job work finish" : "",
            date: "2026-12-17",
            partyId: "demo-owner",
            partyName: "Shah Textiles",
            deliveryLocationId: null,
            deliveryLocationLabel: "",
            hsnCode: "",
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
    }
  });

  test("job work series settings include JW1 and keep its next number", async () => {
    const api = createDemoApi();
    const settings = (
      (await (
        await api.request("/api/challans/series-settings?company=demo-company")
      ).json()) as {
        settings: Array<{ series: string; nextNumber: string }>;
      }
    ).settings;
    expect(settings).toContainEqual(
      expect.objectContaining({ series: "JW1", nextNumber: "JW1-4" }),
    );
    expect(settings).toContainEqual(
      expect.objectContaining({ series: "JWR", nextNumber: "JWR-3" }),
    );
    const saved = await api.request("/api/challans/series-settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        companyId: "demo-company",
        settings: [{ series: "JW1", resetOnFinancialYear: true }],
      }),
    });
    expect(saved.status).toBe(200);
    expect(
      await (
        await api.request(
          "/api/job-work/sends/next-number?company=demo-company&date=2026-12-17",
        )
      ).json(),
    ).toEqual({ number: "JW1-4" });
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
          rows: [receiveRow({ gross: "12", less: "0" })],
        }),
      }),
    });
    expect(shared.status).toBe(201);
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
          tubeTareId: null,
          tubeTareLabel: "",
          tubeGrams: 0,
          boxTareId: null,
          boxTareLabel: "",
          boxGrams: 0,
          remarks: "",
          boxes: [
            {
              key: crypto.randomUUID(),
              boxNo: "",
              unit: "kg",
              gross: "1",
              cones: "1",
              manualLess: true,
              less: "0.1",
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
          rows: [receiveRow({ boxNo: "", gross: "4", less: "0.1" })],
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
          rows: [receiveRow({ boxNo, gross: "4", less: "0.1" })],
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
          rows: [receiveRow({ boxNo: "BOX-9998", gross: "2", less: "0.1" })],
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
});
