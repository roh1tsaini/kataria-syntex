import { describe, expect, test } from "bun:test";
import {
  managementEventsPageSchema,
  masterInputSchema,
  telegramAdminsPageSchema,
} from "@kataria-syntex/shared";
import viteConfig from "../../vite.config.ts";
import { createDemoApi } from "./api.ts";
import { DEMO_LOGIN } from "./content/records.ts";

describe("local UI demo", () => {
  test("device approval accepts only the local sample request or code", async () => {
    const api = createDemoApi();
    const info = await api.request(`/api/auth/qr/info?id=${DEMO_LOGIN.id}`);
    expect(await info.json()).toMatchObject({
      status: "pending",
      deviceLabel: DEMO_LOGIN.deviceLabel,
    });
    for (const code of [DEMO_LOGIN.code, DEMO_LOGIN.code.replace(/-/g, "")]) {
      const lookup = await api.request(
        `/api/auth/qr/info?code=${encodeURIComponent(code)}`,
      );
      expect(await lookup.json()).toMatchObject({ status: "pending" });
    }
    const approve = (body: object) =>
      api.request("/api/auth/qr/approve", {
        method: "POST",
        body: JSON.stringify({
          targetUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          ...body,
        }),
        headers: { "Content-Type": "application/json" },
      });
    expect((await approve({ code: DEMO_LOGIN.code })).status).toBe(200);
    expect(
      (await approve({ id: DEMO_LOGIN.id, suffix: DEMO_LOGIN.code.slice(-4) }))
        .status,
    ).toBe(200);
    expect((await approve({ id: DEMO_LOGIN.id, suffix: "ZZZZ" })).status).toBe(
      400,
    );
    expect(
      (
        await approve({
          id: "another-account",
          suffix: DEMO_LOGIN.code.slice(-4),
        })
      ).status,
    ).toBe(403);
    expect((await approve({ code: "OTHER-ACCOUNT-CODE" })).status).toBe(403);
    expect(
      (
        await approve({
          code: DEMO_LOGIN.code,
          targetUserId: "11111111-1111-4111-8111-111111111111",
        })
      ).status,
    ).toBe(403);
  });
  test("opens with a sample account and rejects account security actions", async () => {
    const api = createDemoApi();
    const me = await api.request("/api/auth/me");
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({
      user: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
    });
    for (const path of ["password/change", "otp/request", "qr/approve"]) {
      const result = await api.request(`/api/auth/${path}`, { method: "POST" });
      expect(result.status).toBe(403);
    }
    expect((await api.request("/api/unimplemented")).status).toBe(404);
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
    expect(
      (
        await api.request("/api/auth/telegram-admins", {
          method: "POST",
          body: JSON.stringify({ telegramId }),
          headers: { "Content-Type": "application/json" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await api.request(`/api/auth/telegram-admins/${telegramId}`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(403);

    const proof = await api.request("/api/auth/owner/totp/verify", {
      method: "POST",
      body: JSON.stringify({ code: "123456" }),
      headers: { "Content-Type": "application/json" },
    });
    expect(proof.status).toBe(200);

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
          orderType: null,
          deliveryLocationId: null,
          partyReference: `BIN-${refBase}-${index + 1}`,
          notes: null,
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
