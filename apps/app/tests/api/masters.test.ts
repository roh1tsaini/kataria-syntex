import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { app } from "../../src/server/index";
import { writeAuthority } from "../../src/server/db/auth-fixture";
import { databaseEnv, headers, sessionReply } from "./session-fixture";

afterEach(() => mock.restore());

const jsonHeaders = { ...headers, "Content-Type": "application/json" };
const kinds = ["company", "party", "quality", "color", "tare_item"] as const;
const tables = {
  company: "companies",
  party: "parties",
  quality: "qualities",
  color: "colors",
  tare_item: "tare_items",
} as const;

function emptyReply() {
  return Response.json(
    { rows: [], types: [], rowsAffected: 0 },
    { headers: { "TiDB-Session": "test-session" } },
  );
}

function rowReply(row: Record<string, string | number | null>) {
  return rowsReply([row]);
}

function rowsReply(rows: Record<string, string | number | null>[]) {
  const first = rows[0] ?? {};
  return Response.json(
    {
      rows: rows.map((row) =>
        Object.values(row).map((value) =>
          value === null ? null : String(value),
        ),
      ),
      types: Object.entries(first).map(([name, value]) => ({
        name,
        type: typeof value === "number" ? "INT" : "VARCHAR",
      })),
      rowsAffected: 0,
    },
    { headers: { "TiDB-Session": "test-session" } },
  );
}

function authorityReply(query: string, userId: string): Response | null {
  const authority = writeAuthority(userId);
  for (const entry of authority) {
    if (!entry.query.test(query)) continue;
    const row = entry.row;
    if (query.includes("from `users`"))
      return rowReply({
        id: row.id ?? null,
        name: row.name ?? null,
        phone: row.phone ?? null,
        email: row.email ?? null,
        status: row.status ?? null,
        auth_version: row.auth_version ?? null,
      });
    if (query.includes("from `devices`"))
      return rowReply({
        id: row.id ?? null,
        revoked_at: row.revoked_at ?? null,
        last_seen_at: row.last_seen_at ?? null,
      });
    return rowReply({
      id: row.id ?? null,
      revoked_at: row.revoked_at ?? null,
      expires_at: row.expires_at ?? null,
    });
  }
  return null;
}

function mockApi(handler: (query: string) => Response | null) {
  const bodies: string[] = [];
  spyOn(globalThis, "fetch").mockImplementation((async (
    _url: string | URL | Request,
    init?: RequestInit,
  ) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { query?: string };
    const query = body.query ?? "";
    bodies.push(query);
    if (/^(begin|commit|rollback)$/i.test(query)) return emptyReply();
    if (query.includes("from `sessions`") && !/for update/i.test(query))
      return sessionReply({ userId: "staff" });
    const authority = authorityReply(query, "staff");
    if (authority) return authority;
    if (/^select .*from `history_version_counters`.*for update$/.test(query))
      return rowReply({ last_version: 1, legacy_max: 1 });
    return handler(query) ?? emptyReply();
  }) as unknown as typeof fetch);
  return bodies;
}

function fullRow(
  kind: (typeof kinds)[number],
  name: string,
): Record<string, string | number | null> {
  const timestamps = {
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    deleted_at: null,
  };
  switch (kind) {
    case "company":
      return {
        id: "row-1",
        name,
        address: "",
        gstin: "",
        pan: "",
        phones: "[]",
        email: "",
        website: "",
        ...timestamps,
      };
    case "party":
      return {
        id: "row-1",
        name,
        address: "",
        gstin: "",
        mobile: "",
        city: "",
        state: "",
        ...timestamps,
      };
    case "quality":
    case "color":
      return { id: "row-1", name, ...timestamps };
    case "tare_item":
      return {
        id: "row-1",
        name,
        weight_kg: null,
        applies_to: "cone",
        ...timestamps,
      };
  }
}

describe("master routes duplicate names", () => {
  test.each([
    ["company", "Kataria Syntex", "  kataria   syntex "],
    ["party", "Shah Textiles", " shah   textiles "],
    ["quality", "2/40 SPUN", " 2/40   spun "],
    ["color", "Maroon", "  maroon "],
    ["tare_item", "Paper tube", " paper   TUBE "],
  ] as const)(
    "POST /api/masters/%s rejects an active duplicate with 409",
    async (kind, existingName, submittedName) => {
      const table = tables[kind];
      const bodies = mockApi((query) =>
        query.startsWith(`select \`id\`, \`name\` from \`${table}\``)
          ? rowReply({ id: "existing-1", name: existingName })
          : null,
      );
      const response = await app.request(
        `/api/masters/${kind}`,
        {
          method: "POST",
          headers: jsonHeaders,
          body: JSON.stringify({ kind, name: submittedName }),
        },
        databaseEnv,
      );
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: "master_name_taken" });
      expect(bodies.some((body) => body.includes(`lock:master:${kind}`))).toBe(
        true,
      );
      expect(
        bodies.some((body) => body.startsWith(`insert into \`${table}\``)),
      ).toBe(false);
    },
  );

  test("POST /api/parties rejects a duplicate party name with 409", async () => {
    const bodies = mockApi((query) =>
      query.startsWith("select `id`, `name` from `parties`")
        ? rowReply({ id: "party-1", name: "Shah Textiles" })
        : null,
    );
    const response = await app.request(
      "/api/parties",
      {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({ name: "  shah   textiles " }),
      },
      databaseEnv,
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "master_name_taken" });
    expect(bodies.some((body) => body.includes("lock:master:party"))).toBe(
      true,
    );
  });

  test("PUT excludes the edited record from the duplicate-name scan", async () => {
    const bodies = mockApi((query) => {
      if (/^select `id` from `colors`.*for update$/.test(query))
        return rowReply({ id: "col-1" });
      if (query.startsWith("select `id`, `name` from `colors`"))
        return rowReply({ id: "col-1", name: "Maroon" });
      if (/^select .*from `colors`/.test(query))
        return rowReply({
          id: "col-1",
          name: "Maroon",
          created_at: "2026-01-01T00:00:00.000Z",
          updated_at: "2026-01-01T00:00:00.000Z",
          deleted_at: null,
        });
      return null;
    });
    const response = await app.request(
      "/api/masters/color/col-1",
      {
        method: "PUT",
        headers: jsonHeaders,
        body: JSON.stringify({ kind: "color", name: "Maroon 2" }),
      },
      databaseEnv,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      record: { id: string; name: string };
    };
    expect(body.record).toMatchObject({ id: "col-1", name: "Maroon 2" });
    expect(bodies.some((body) => body.includes("lock:master:color"))).toBe(
      true,
    );
  });
});

describe("master delete route", () => {
  test("DELETE blocks removing the last active company with 409", async () => {
    const bodies = mockApi((query) => {
      if (
        /^select `id` from `companies`.*`id` = 'comp-1'.*for update$/.test(
          query,
        )
      )
        return rowReply({ id: "comp-1" });
      if (/^select `id` from `companies`.*for update$/.test(query))
        return rowReply({ id: "comp-1" });
      return null;
    });
    const response = await app.request(
      "/api/masters/company/comp-1",
      { method: "DELETE", headers },
      databaseEnv,
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "last_company_delete" });
    expect(bodies.some((body) => body.startsWith("update `companies`"))).toBe(
      false,
    );
    const activeScan = bodies.find((body) =>
      /^select `id` from `companies`.*`deleted_at` is null.*for update$/.test(
        body,
      ),
    );
    expect(activeScan).toBeDefined();
    expect(
      bodies.findIndex((body) => body.includes("lock:master:company")),
    ).toBeLessThan(bodies.indexOf(activeScan ?? ""));
  });

  test("DELETE soft deletes a company when another active company remains", async () => {
    const bodies = mockApi((query) => {
      if (
        /^select `id` from `companies`.*`id` = 'comp-1'.*for update$/.test(
          query,
        )
      )
        return rowReply({ id: "comp-1" });
      if (/^select `id` from `companies`.*for update$/.test(query))
        return rowsReply([{ id: "comp-1" }, { id: "comp-2" }]);
      if (query.startsWith("select `id`, `name` from `companies`"))
        return rowReply({ id: "comp-1", name: "Kataria Syntex" });
      if (/^select .*from `companies`/.test(query))
        return rowReply(fullRow("company", "Kataria Syntex"));
      return null;
    });
    const response = await app.request(
      "/api/masters/company/comp-1",
      { method: "DELETE", headers },
      databaseEnv,
    );
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(
      bodies.some(
        (body) =>
          body.startsWith("update `companies`") &&
          body.includes("`deleted_at`") &&
          body.includes("`updated_at`"),
      ),
    ).toBe(true);
    expect(
      bodies.some((body) => body.startsWith("insert into `history`")),
    ).toBe(true);
  });

  test("DELETE answers 404 for a missing or binned master", async () => {
    mockApi(() => null);
    const response = await app.request(
      "/api/masters/quality/missing",
      { method: "DELETE", headers },
      databaseEnv,
    );
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });
});

describe("shared master restore route", () => {
  test.each(kinds)(
    "%s restores without a company query parameter",
    async (kind) => {
      const table = tables[kind];
      const deletedAt = new Date(Date.now() - 86_400_000).toISOString();
      const name = `Restored ${kind}`;
      const bodies = mockApi((query) => {
        if (
          query.startsWith(
            `select \`id\`, \`name\`, \`deleted_at\` from \`${table}\``,
          )
        )
          return rowReply({ id: "row-1", name, deleted_at: deletedAt });
        if (query.startsWith(`select \`id\`, \`name\` from \`${table}\``))
          return emptyReply();
        if (/^select .*from `locations`/.test(query)) return emptyReply();
        if (/^select .*from `job_workers`/.test(query)) return emptyReply();
        if (query.includes(`from \`${table}\``))
          return rowReply(fullRow(kind, name));
        return null;
      });
      const response = await app.request(
        `/api/recycle-bin/${kind}/row-1/restore`,
        { method: "POST", headers },
        databaseEnv,
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ status: "restored" });
      expect(bodies.some((body) => body.includes(`lock:master:${kind}`))).toBe(
        true,
      );
      expect(
        bodies.some(
          (body) =>
            body.startsWith(`update \`${table}\``) &&
            body.includes("`deleted_at` = null"),
        ),
      ).toBe(true);
    },
  );

  test.each(kinds)(
    "%s restore rejects an active duplicate name with 409",
    async (kind) => {
      const table = tables[kind];
      const deletedAt = new Date(Date.now() - 86_400_000).toISOString();
      const bodies = mockApi((query) => {
        if (
          query.startsWith(
            `select \`id\`, \`name\`, \`deleted_at\` from \`${table}\``,
          )
        )
          return rowReply({
            id: "row-1",
            name: "Conflict Name",
            deleted_at: deletedAt,
          });
        if (query.startsWith(`select \`id\`, \`name\` from \`${table}\``))
          return rowReply({ id: "other-1", name: " conflict   name " });
        return null;
      });
      const response = await app.request(
        `/api/recycle-bin/${kind}/row-1/restore`,
        { method: "POST", headers },
        databaseEnv,
      );
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: "master_name_taken" });
      expect(
        bodies.some((body) => body.startsWith(`update \`${table}\``)),
      ).toBe(false);
    },
  );

  test("restore rejects a master deleted more than 30 days ago", async () => {
    const table = tables.quality;
    const bodies = mockApi((query) =>
      query.startsWith(
        `select \`id\`, \`name\`, \`deleted_at\` from \`${table}\``,
      )
        ? rowReply({
            id: "row-1",
            name: "Old quality",
            deleted_at: new Date(Date.now() - 31 * 86_400_000).toISOString(),
          })
        : null,
    );
    const response = await app.request(
      "/api/recycle-bin/quality/row-1/restore",
      { method: "POST", headers },
      databaseEnv,
    );
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
    const lock = bodies.findIndex((body) =>
      body.includes("lock:master:quality"),
    );
    const targetLock = bodies.findIndex((body) =>
      /^select `id`, `name`, `deleted_at` from `qualities`.*for update$/.test(
        body,
      ),
    );
    expect(lock).toBeGreaterThan(-1);
    expect(targetLock).toBeGreaterThan(lock);
    expect(bodies.some((body) => body.startsWith(`update \`${table}\``))).toBe(
      false,
    );
  });
});
