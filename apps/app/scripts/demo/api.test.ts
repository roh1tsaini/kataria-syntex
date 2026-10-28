import { describe, expect, test } from "bun:test";
import { z } from "zod";
import type { RawSnapshot } from "@kataria-syntex/shared";
import viteConfig from "../../vite.config.ts";
import { createDemoApi } from "./api.ts";
import { DEMO_LOGIN } from "./content/records.ts";

const input = {
  date: "2026-10-28",
  supplierId: "demo-supplier-1",
  ownerId: "demo-company",
  lotNo: "DEMO-TEST",
  netKg: 100,
  grossKg: null,
  denier: null,
  challanNo: null,
} satisfies RawSnapshot;

describe("local UI demo", () => {
  test("device approval accepts only the local sample request or code", async () => {
    const api = createDemoApi();
    const info = await api.request(`/api/auth/qr/info?id=${DEMO_LOGIN.id}`);
    expect(await info.json()).toMatchObject({
      status: "pending",
      deviceLabel: DEMO_LOGIN.deviceLabel,
    });
    const approve = (body: object) =>
      api.request("/api/auth/qr/approve", {
        method: "POST",
        body: JSON.stringify(body),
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
  });
  test("opens with a sample account and rejects account security actions", async () => {
    const api = createDemoApi();
    const me = await api.request("/api/auth/me");
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ user: { id: "demo-user" } });
    for (const path of ["password/change", "otp/request", "qr/approve"]) {
      const result = await api.request(`/api/auth/${path}`, { method: "POST" });
      expect(result.status).toBe(403);
    }
    expect((await api.request("/api/unimplemented")).status).toBe(404);
  });

  test("keeps receipt edits, history and recycle-bin changes in sample data", async () => {
    const api = createDemoApi();
    const created = await api.request("/api/raw-material", {
      method: "POST",
      body: JSON.stringify({ ...input, companyId: "demo-company" }),
      headers: { "Content-Type": "application/json" },
    });
    expect(created.status).toBe(201);
    const { entry } = z
      .object({ entry: z.object({ id: z.string() }) })
      .parse(await created.json());
    const path = `/api/raw-material/${entry.id}`;
    const updated = await api.request(path, {
      method: "PUT",
      body: JSON.stringify({ ...input, netKg: 120 }),
      headers: { "Content-Type": "application/json" },
    });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({ entry: { netKg: 120 } });
    const history = await api.request(`${path}/history`);
    expect(await history.json()).toMatchObject({
      versions: [
        { version: 2, kind: "edit", data: { netKg: 120 } },
        { version: 1, kind: "create", data: { netKg: 100 } },
      ],
    });
    const restored = await api.request(`${path}/versions/1/restore`, {
      method: "POST",
    });
    expect(await restored.json()).toMatchObject({ entry: { netKg: 100 } });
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
        expect.objectContaining({ id: entry.id }),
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
        expect.objectContaining({ id: entry.id, netKg: 100 }),
      ]),
    });
    const freshDemo = createDemoApi();
    expect((await freshDemo.request(path, { method: "DELETE" })).status).toBe(
      404,
    );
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
});
