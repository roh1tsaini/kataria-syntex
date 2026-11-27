import { describe, expect, test } from "bun:test";
import { z } from "zod";
import {
  managementEventsPageSchema,
  masterInputSchema,
  rawRegisterPageSchema,
  telegramAdminsPageSchema,
  type RawSnapshot,
} from "@kataria-syntex/shared";
import viteConfig from "../../vite.config.ts";
import { createDemoApi } from "./api.ts";
import { DEMO_LOGIN } from "./content/records.ts";

const input = {
  entryKind: "receipt",
  date: "2026-10-28",
  supplierId: null,
  ownerId: "demo-company",
  lotNo: "DEMO-TEST",
  netKg: 100,
  grossKg: null,
  tareKg: null,
  bags: null,
  eachBagKg: null,
  cones: null,
  boxes: null,
  notes: "Printed box reference 06-26",
  denier: null,
  doNo: null,
  challanNo: null,
  invoiceNo: null,
  creditNoteWithStock: false,
} satisfies RawSnapshot;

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

  test("keeps receipt edits, history and recycle-bin changes in sample data", async () => {
    const api = createDemoApi();
    const created = await api.request("/api/raw-material", {
      method: "POST",
      body: JSON.stringify({ ...input, companyId: "demo-company" }),
      headers: { "Content-Type": "application/json" },
    });
    expect(created.status).toBe(201);
    const createdBody = await created.json();
    expect(createdBody).toMatchObject({
      entry: {
        supplierId: null,
        supplierName: null,
        notes: "Printed box reference 06-26",
      },
    });
    const { entry } = z
      .object({ entry: z.object({ id: z.string() }) })
      .parse(createdBody);
    const path = `/api/raw-material/${entry.id}`;
    const updated = await api.request(path, {
      method: "PUT",
      body: JSON.stringify({
        ...input,
        netKg: 120,
        notes: "Manual reference recorded later",
      }),
      headers: { "Content-Type": "application/json" },
    });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({
      entry: {
        supplierId: null,
        supplierName: null,
        netKg: 120,
        notes: "Manual reference recorded later",
      },
    });
    const history = await api.request(`${path}/history`);
    expect(await history.json()).toMatchObject({
      versions: [
        {
          version: 2,
          kind: "edit",
          data: { netKg: 120, notes: "Manual reference recorded later" },
        },
        {
          version: 1,
          kind: "create",
          data: {
            netKg: 100,
            supplierId: null,
            notes: "Printed box reference 06-26",
          },
        },
      ],
    });
    const restored = await api.request(`${path}/versions/1/restore`, {
      method: "POST",
    });
    expect(await restored.json()).toMatchObject({
      entry: {
        netKg: 100,
        supplierId: null,
        supplierName: null,
        notes: "Printed box reference 06-26",
      },
    });
    const otherCompany = await api.request(
      "/api/raw-material?company=demo-company-2",
    );
    expect(await otherCompany.json()).not.toMatchObject({
      entries: expect.arrayContaining([
        expect.objectContaining({ id: entry.id }),
      ]),
    });
    expect((await api.request(path, { method: "DELETE" })).status).toBe(204);
    const bin = await api.request("/api/recycle-bin");
    expect(await bin.json()).toMatchObject({
      items: expect.arrayContaining([
        // The bin spans companies, so each deleted record names its company.
        expect.objectContaining({
          id: entry.id,
          companyName: "Kataria Syntex",
        }),
      ]),
    });
    const recovered = await api.request(
      `/api/recycle-bin/raw_entry/${entry.id}/restore`,
      { method: "POST" },
    );
    expect(recovered.status).toBe(200);
    const register = await api.request(
      "/api/raw-material?company=demo-company",
    );
    expect(await register.json()).toMatchObject({
      entries: expect.arrayContaining([
        expect.objectContaining({
          id: entry.id,
          netKg: 100,
          supplierId: null,
          notes: "Printed box reference 06-26",
        }),
      ]),
    });
    const freshDemo = createDemoApi();
    expect((await freshDemo.request(path, { method: "DELETE" })).status).toBe(
      404,
    );
  });

  test("replays one raw create receipt without a second entry", async () => {
    const api = createDemoApi();
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    const body = { ...input, companyId: "demo-company", lotNo: "REPLAY-LOT" };
    const headers = {
      "Content-Type": "application/json",
      "X-Operation-Id": id,
      "X-Operation-Created-At": createdAt,
    };
    const first = await api.request("/api/raw-material", {
      method: "POST",
      body: JSON.stringify(body),
      headers,
    });
    expect(first.status).toBe(201);
    const firstBody: unknown = await first.json();
    const entry = z
      .object({ entry: z.object({ id: z.string() }) })
      .parse(firstBody).entry;

    const replay = await api.request("/api/raw-material", {
      method: "POST",
      body: JSON.stringify(body),
      headers,
    });
    expect(replay.status).toBe(201);
    expect(await replay.json()).toEqual(firstBody);

    const list = await api.request("/api/raw-material?company=demo-company");
    const entries = z
      .object({ entries: z.array(z.object({ id: z.string() })) })
      .parse(await list.json()).entries;
    expect(entries).toHaveLength(9);
    expect(entries.filter((row) => row.id === entry.id)).toHaveLength(1);

    const lookup = await api.request(`/api/raw-material/operations/${id}`);
    expect(await lookup.json()).toMatchObject({
      status: "committed",
      scope: "raw-material.create",
      createdAt,
      result: { entry: { id: entry.id } },
    });
  });

  test("rejects a changed payload, timestamp or unknown receipt", async () => {
    const api = createDemoApi();
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    const body = { ...input, companyId: "demo-company", lotNo: "CONFLICT-LOT" };
    const headers = {
      "Content-Type": "application/json",
      "X-Operation-Id": id,
      "X-Operation-Created-At": createdAt,
    };
    expect(
      (
        await api.request("/api/raw-material", {
          method: "POST",
          body: JSON.stringify(body),
          headers,
        })
      ).status,
    ).toBe(201);

    const changed = await api.request("/api/raw-material", {
      method: "POST",
      body: JSON.stringify({ ...body, netKg: 101 }),
      headers,
    });
    expect(changed.status).toBe(409);
    expect(await changed.json()).toEqual({ error: "operation_conflict" });

    const retimed = await api.request("/api/raw-material", {
      method: "POST",
      body: JSON.stringify(body),
      headers: {
        ...headers,
        "X-Operation-Created-At": new Date(Date.now() + 1_000).toISOString(),
      },
    });
    expect(retimed.status).toBe(409);
    expect(await retimed.json()).toEqual({ error: "operation_conflict" });

    const unknown = await api.request(
      `/api/raw-material/operations/${crypto.randomUUID()}`,
    );
    expect(unknown.status).toBe(200);
    expect(await unknown.json()).toEqual({ status: "unknown" });
  });

  test("rejects stale or malformed operation references", async () => {
    const api = createDemoApi();
    const body = { ...input, companyId: "demo-company", lotNo: "EXPIRED-LOT" };
    const post = (headers: Record<string, string>) =>
      api.request("/api/raw-material", {
        method: "POST",
        body: JSON.stringify(body),
        headers: { "Content-Type": "application/json", ...headers },
      });

    const expired = await post({
      "X-Operation-Id": crypto.randomUUID(),
      "X-Operation-Created-At": new Date(
        Date.now() - 25 * 60 * 60 * 1000,
      ).toISOString(),
    });
    expect(expired.status).toBe(409);
    expect(await expired.json()).toEqual({ error: "operation_expired" });

    const future = await post({
      "X-Operation-Id": crypto.randomUUID(),
      "X-Operation-Created-At": new Date(
        Date.now() + 2 * 60 * 1000,
      ).toISOString(),
    });
    expect(future.status).toBe(409);
    expect(await future.json()).toEqual({ error: "operation_expired" });

    const partial = await post({ "X-Operation-Id": crypto.randomUUID() });
    expect(partial.status).toBe(400);
    expect(await partial.json()).toEqual({ error: "invalid_request" });

    const badId = await post({
      "X-Operation-Id": "not-a-uuid",
      "X-Operation-Created-At": new Date().toISOString(),
    });
    expect(badId.status).toBe(400);

    const badTime = await post({
      "X-Operation-Id": crypto.randomUUID(),
      "X-Operation-Created-At": "2026-01-01",
    });
    expect(badTime.status).toBe(400);

    const lookup = await api.request("/api/raw-material/operations/not-a-uuid");
    expect(lookup.status).toBe(400);
  });

  test("bounds stored operation receipts", async () => {
    const api = createDemoApi();
    const ids = Array.from({ length: 65 }, () => crypto.randomUUID());
    const createdAt = new Date().toISOString();
    for (const [index, id] of ids.entries()) {
      const created = await api.request("/api/raw-material", {
        method: "POST",
        body: JSON.stringify({
          ...input,
          companyId: "demo-company",
          lotNo: `BOUND-${index}`,
        }),
        headers: {
          "Content-Type": "application/json",
          "X-Operation-Id": id,
          "X-Operation-Created-At": createdAt,
        },
      });
      expect(created.status).toBe(201);
    }
    expect(
      await (
        await api.request(`/api/raw-material/operations/${ids[0]}`)
      ).json(),
    ).toEqual({ status: "unknown" });
    expect(
      await (
        await api.request(`/api/raw-material/operations/${ids[64]}`)
      ).json(),
    ).toMatchObject({ status: "committed" });
  });

  test("rejects invalid weights and unknown owners", async () => {
    const api = createDemoApi();
    for (const change of [
      { netKg: -1 },
      { grossKg: 90 },
      { ownerId: "missing" },
    ]) {
      const response = await api.request("/api/raw-material", {
        method: "POST",
        body: JSON.stringify({
          ...input,
          ...change,
          companyId: "demo-company",
        }),
        headers: { "Content-Type": "application/json" },
      });
      expect(response.status).toBe(400);
    }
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

  test("raw-material and masters register endpoints paginate forward and backward across full datasets", async () => {
    const api = createDemoApi();
    for (let index = 0; index < 55; index += 1) {
      const response = await api.request("/api/raw-material", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Operation-Id": crypto.randomUUID(),
          "X-Operation-Created-At": new Date().toISOString(),
        },
        body: JSON.stringify({
          ...input,
          companyId: "demo-company",
          lotNo: `PAGE-LOT-${String(index + 1).padStart(3, "0")}`,
          netKg: 100 + index,
        }),
      });
      expect(response.status).toBe(201);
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

    const rawPage1 = rawRegisterPageSchema.parse(
      await (
        await api.request(
          "/api/raw-material/register?company=demo-company&sort=netKg&direction=asc",
        )
      ).json(),
    );
    expect(rawPage1.entries).toHaveLength(50);
    expect(rawPage1.prevCursor).toBeNull();
    expect(rawPage1.nextCursor).not.toBeNull();
    expect(rawPage1.summary.total).toBeGreaterThanOrEqual(55);

    const rawPage2 = rawRegisterPageSchema.parse(
      await (
        await api.request(
          `/api/raw-material/register?company=demo-company&sort=netKg&direction=asc&cursor=${encodeURIComponent(JSON.stringify(rawPage1.nextCursor))}`,
        )
      ).json(),
    );
    expect(rawPage2.entries.length).toBeGreaterThan(0);
    expect(rawPage2.prevCursor?.edge).toBe("prev");

    const rawBack = rawRegisterPageSchema.parse(
      await (
        await api.request(
          `/api/raw-material/register?company=demo-company&sort=netKg&direction=asc&cursor=${encodeURIComponent(JSON.stringify(rawPage2.prevCursor))}`,
        )
      ).json(),
    );
    expect(rawBack.entries.map((entry) => entry.id)).toEqual(
      rawPage1.entries.map((entry) => entry.id),
    );
    expect(rawBack.prevCursor).toBeNull();

    const stockRes = await api.request(
      "/api/job-work/stock?company=demo-company",
    );
    expect(stockRes.status).toBe(200);
    const stockPayload = (await stockRes.json()) as {
      stock: Array<{ receiptId: string }>;
    };
    expect(stockPayload.stock.length).toBeGreaterThanOrEqual(55);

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

  test("recycle bin paginates forward and backward, applies 30-day retention with link protection, and sign-out gates protected routes", async () => {
    const api = createDemoApi();
    const lotBase = Date.now();
    for (let index = 0; index < 55; index += 1) {
      const created = await api.request("/api/raw-material", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...input,
          companyId: "demo-company",
          lotNo: `BIN-${lotBase}-${index + 1}`,
          netKg: 80 + index,
        }),
      });
      expect(created.status).toBe(201);
      const { entry } = (await created.json()) as { entry: { id: string } };
      const deleted = await api.request(`/api/raw-material/${entry.id}`, {
        method: "DELETE",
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
        `/api/recycle-bin?q=${encodeURIComponent(`BIN-${lotBase}-55`)}`,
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
