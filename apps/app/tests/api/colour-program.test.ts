import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { app } from "../../src/server/index";
import type { Env } from "../../src/server/env";
import { APP_VERSION } from "../../src/server/lib/app-version";
import {
  fixtureWorkRoleId,
  fixtureWorkRoleRow,
} from "../../src/server/db/auth-fixture";

type Row = Record<string, string | number | null>;
type Field = { table: string | null; column: string; name: string };

const token = "A".repeat(43);
const entryId = "11111111-1111-4111-8111-111111111111";
const companyId = "company-1";
const nowIso = new Date().toISOString();
const env = {
  DATABASE_URL: "mysql://test:test@database.example.invalid/test",
} as Env;
const jsonHeaders = {
  Authorization: `Bearer ${token}`,
  "X-App-Version": APP_VERSION,
  "Content-Type": "application/json",
};

const basePayload = {
  id: entryId,
  companyId,
  date: "2026-11-26",
  workerId: "worker-1",
  denier: "300 LICHI",
  colorId: "color-1",
  deliveryPartyId: "party-1",
  brokerId: "broker-1",
  plannedKg: 120.5,
  notes: "First batch",
};

const storedEntryRow: Row = {
  id: entryId,
  company_id: companyId,
  date: "2026-11-26",
  send_id: null,
  send_row_id: null,
  worker_id: "worker-1",
  denier: "300 LICHI",
  color_id: "color-1",
  delivery_party_id: "party-1",
  broker_id: "broker-1",
  planned_kg: 120.5,
  notes: "First batch",
  revision: 1,
  created_by: "staff",
  created_at: nowIso,
  updated_at: nowIso,
  deleted_at: null,
};

function selectedFields(query: string): Field[] {
  const list = /^select (.+?) from /i.exec(query)?.[1];
  if (!list) return [];
  const fromTable = /from `([^`]+)`/i.exec(query)?.[1] ?? null;
  return list.split(", ").map((field) => {
    const matches = [...field.matchAll(/`([^`]+)`\.`([^`]+)`/g)];
    const last = matches.at(-1);
    const plain = /^`([^`]+)`/.exec(field)?.[1];
    const alias = / as `([^`]+)`$/i.exec(field)?.[1];
    const column = last?.[2] ?? plain ?? field;
    return {
      table: last?.[1] ?? fromTable,
      column,
      name: alias ?? column,
    };
  });
}

function installColourProgramDb(
  existingEntry: Row | null,
  permissions: string[] = ["job_work.manage"],
  historyRow?: Row | null,
) {
  const tables: Record<string, Row> = {
    users: {
      id: "staff",
      name: "Staff",
      username: "staff",
      phone: "+919987654321",
      email: null,
      role: "staff",
      status: "active",
      permission_version: 1,
      work_role_id: fixtureWorkRoleId,
    },
    devices: {
      id: "colour-program-device",
      label: "Browser",
      platform: "web",
      revoked_at: null,
      last_seen_at: nowIso,
    },
    sessions: {
      id: "colour-program-session",
      revoked_at: null,
      expires_at: null,
    },
    work_roles: {
      ...fixtureWorkRoleRow,
      permissions: JSON.stringify(permissions),
      all_work_permissions: 0,
    },
    companies: {
      id: companyId,
      deleted_at: null,
    },
    // History appends take the next version from the durable counter.
    history_version_counters: { last_version: 1 },
    cp_worker: { name: "Surat Dye Works" },
    colors: { id: "color-1", name: "Navy", code: "101" },
    cp_delivery_party: { name: "Apex Fabrics" },
    cp_broker: { name: "Mehta Agents" },
    ...(existingEntry ? { colour_program_entries: existingEntry } : {}),
    ...(historyRow ? { history: historyRow } : {}),
  };

  // Edits re-check the picked parties and their usage tags, so a party read
  // answers the row whose id the statement asks for.
  const partyRows: Row[] = [
    {
      id: "worker-1",
      name: "Surat Dye Works",
      tags: JSON.stringify(["job worker"]),
    },
    { id: "worker-2", name: "Navkar Dyeing", tags: "[]" },
    { id: "party-1", name: "Apex Fabrics", tags: "[]" },
    { id: "party-2", name: "Priya Textiles", tags: "[]" },
    { id: "broker-1", name: "Mehta Agents", tags: "[]" },
    { id: "party-3", name: "Shah Traders", tags: "[]" },
    { id: "party-4", name: "Vora Exports", tags: "[]" },
  ];

  const queries: string[] = [];

  spyOn(globalThis, "fetch").mockImplementation((async (
    _url: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const parsed = JSON.parse(String(init?.body ?? "{}")) as { query?: string };
    const query = parsed.query ?? "";
    queries.push(query);

    if (/^(begin|commit|rollback)$/i.test(query)) {
      return Response.json(
        { rows: [], types: [], rowsAffected: 0 },
        { headers: { "TiDB-Session": "colour-program-test-session" } },
      );
    }

    if (/^select /i.test(query)) {
      // The list's company-total count answers from the stored entry row.
      if (/count\(\*\)/i.test(query)) {
        return Response.json(
          {
            rows: [[tables.colour_program_entries ? "1" : "0"]],
            types: [{ name: "value", type: "INT" }],
            rowsAffected: 1,
          },
          { headers: { "TiDB-Session": "colour-program-test-session" } },
        );
      }
      // The counter read answers the newest retained version from a scalar
      // subquery on `history`, so its own table is the outer one.
      const scalarCounter = /from `history_version_counters`/i.test(query);
      const fromTable = scalarCounter
        ? "history_version_counters"
        : (/from `([^`]+)`/i.exec(query)?.[1] ?? "");
      const fields = selectedFields(query);
      // Every quoted literal in a party read is one of the ids it asks for.
      const askedIds = [...query.matchAll(/'([^']+)'/g)].map(
        (match) => match[1] ?? "",
      );
      const partySources =
        fromTable === "parties" && !scalarCounter
          ? partyRows.filter(
              (row) => !askedIds.length || askedIds.includes(String(row.id)),
            )
          : [];
      const sources: Row[] = partySources.length
        ? partySources
        : tables[fromTable]
          ? [tables[fromTable]]
          : [];
      const valueOf = (field: Field, source: Row | undefined) =>
        field.table && field.table !== "parties"
          ? tables[field.table]?.[field.column]
          : source?.[field.column];
      const types = fields.map((field) => {
        const value = sources
          .map((source) => valueOf(field, source))
          .find((value) => value != null);
        return {
          name: field.name,
          type:
            typeof value === "number"
              ? Number.isInteger(value)
                ? "INT"
                : "DOUBLE"
              : "VARCHAR",
        };
      });
      const rows = sources.map((source) =>
        fields.map((field) => {
          const value = valueOf(field, source);
          return value == null ? null : String(value);
        }),
      );
      return Response.json(
        { rows, types, rowsAffected: rows.length ? 1 : 0 },
        { headers: { "TiDB-Session": "colour-program-test-session" } },
      );
    }

    return Response.json(
      { rows: [], types: [], rowsAffected: 1 },
      { headers: { "TiDB-Session": "colour-program-test-session" } },
    );
  }) as unknown as typeof fetch);

  return queries;
}

afterEach(() => mock.restore());

describe("Color program create idempotency", () => {
  test("same id with the exact same payload returns the original entry without inserting again", async () => {
    const queries = installColourProgramDb(storedEntryRow);

    const response = await app.request(
      "/api/job-work/colour-program",
      {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify(basePayload),
      },
      env,
    );

    expect(response.status).toBe(201);
    const body = (await response.json()) as {
      entry: Record<string, unknown>;
    };
    expect(body.entry).toMatchObject({
      id: entryId,
      companyId,
      date: "2026-11-26",
      sendId: null,
      sendNumber: null,
      sendRowId: null,
      workerId: "worker-1",
      workerName: "Surat Dye Works",
      denier: "300 LICHI",
      colorId: "color-1",
      colorCode: "101",
      colorName: "Navy",
      deliveryPartyId: "party-1",
      deliveryPartyName: "Apex Fabrics",
      brokerId: "broker-1",
      brokerName: "Mehta Agents",
      plannedKg: 120.5,
      deliveredKg: 0,
      pendingKg: 120.5,
      status: "pending",
      notes: "First batch",
      deliveries: [],
      revision: 1,
    });
    expect(
      queries.some((query) =>
        /^insert into `colour_program_entries`/i.test(query),
      ),
    ).toBe(false);
    expect(queries.includes("COMMIT")).toBe(true);
  });

  test.each([
    ["plannedKg", { plannedKg: 150 }],
    ["date", { date: "2026-11-27" }],
    ["denier", { denier: "2/40 SPUN" }],
    ["colorId", { colorId: "color-2" }],
    ["workerId", { workerId: null }],
    ["deliveryPartyId", { deliveryPartyId: null }],
    ["brokerId", { brokerId: null }],
    ["notes", { notes: "Edited note" }],
  ])(
    "same id with changed %s conflicts with job_work_conflict",
    async (_field, override) => {
      const queries = installColourProgramDb(storedEntryRow);

      const response = await app.request(
        "/api/job-work/colour-program",
        {
          method: "POST",
          headers: jsonHeaders,
          body: JSON.stringify({ ...basePayload, ...override }),
        },
        env,
      );

      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: "job_work_conflict" });
      expect(
        queries.some((query) =>
          /^insert into `colour_program_entries`/i.test(query),
        ),
      ).toBe(false);
      expect(queries.includes("ROLLBACK")).toBe(true);
    },
  );

  test.each([
    ["another creator", { created_by: "other-staff" }],
    ["a send-linked entry", { send_id: "send-1", send_row_id: "row-1" }],
    ["a deleted entry", { deleted_at: nowIso }],
  ])(
    "same id conflicts when the stored row belongs to %s",
    async (_caseName, rowOverride) => {
      const queries = installColourProgramDb({
        ...storedEntryRow,
        ...rowOverride,
      });

      const response = await app.request(
        "/api/job-work/colour-program",
        {
          method: "POST",
          headers: jsonHeaders,
          body: JSON.stringify(basePayload),
        },
        env,
      );

      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: "job_work_conflict" });
      expect(queries.includes("ROLLBACK")).toBe(true);
    },
  );
});

const updatePayload = {
  companyId,
  date: "2026-11-27",
  workerId: "worker-1",
  denier: "2/40 SPUN",
  colorId: "color-1",
  deliveryPartyId: null,
  brokerId: null,
  plannedKg: 150,
  notes: "Corrected weight",
};

function updateEntry(body: Record<string, unknown>) {
  return app.request(
    `/api/job-work/colour-program/${entryId}`,
    {
      method: "PUT",
      headers: jsonHeaders,
      body: JSON.stringify(body),
    },
    env,
  );
}

describe("Color program entry update", () => {
  test("saves corrected facts and records a history version", async () => {
    const queries = installColourProgramDb(storedEntryRow);

    const response = await updateEntry({
      ...updatePayload,
      revision: 1,
    });

    expect(response.status).toBe(200);
    const body = (await response.json()) as { entry: Record<string, unknown> };
    expect(body.entry).toMatchObject({
      id: entryId,
      companyId,
      workerName: "Surat Dye Works",
      colorName: "Navy",
    });
    expect(
      queries.some((query) =>
        /^update `colour_program_entries` set .*`updated_at`/i.test(query),
      ),
    ).toBe(true);
    expect(
      queries.some((query) =>
        /^update `colour_program_entries` set .*`revision` = 2/i.test(query),
      ),
    ).toBe(true);
    expect(queries.some((query) => /^insert into `history`/i.test(query))).toBe(
      true,
    );
    expect(queries.includes("COMMIT")).toBe(true);
  });

  test("refuses a save opened before a newer change", async () => {
    const queries = installColourProgramDb(storedEntryRow);

    const response = await updateEntry({
      ...updatePayload,
      revision: 2,
    });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "colour_program_revision_conflict",
    });
    expect(
      queries.some((query) => /^update `colour_program_entries`/i.test(query)),
    ).toBe(false);
    expect(queries.includes("ROLLBACK")).toBe(true);
  });

  test("needs the planning permission", async () => {
    installColourProgramDb(storedEntryRow, ["job_work.settle"]);

    const response = await updateEntry({
      ...updatePayload,
      revision: 1,
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "forbidden" });
  });

  test("leaves a send's planned color group to that send", async () => {
    const queries = installColourProgramDb({
      ...storedEntryRow,
      send_id: "send-1",
      send_row_id: "row-1",
    });

    const response = await updateEntry({
      ...updatePayload,
      revision: 1,
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_job_work" });
    expect(
      queries.some((query) => /^update `colour_program_entries`/i.test(query)),
    ).toBe(false);
  });
});

function deleteEntry() {
  return app.request(
    `/api/job-work/colour-program/${entryId}?company=${companyId}`,
    { method: "DELETE", headers: jsonHeaders },
    env,
  );
}

/** Positions of the two row locks a colour-program write takes, in order. */
function lockOrder(queries: string[]) {
  return {
    company: queries.findIndex((query) =>
      /^select `id` from `companies`.*for update$/i.test(query),
    ),
    entry: queries.findIndex((query) =>
      /^select .* from `colour_program_entries`.*for update$/i.test(query),
    ),
  };
}

describe("Color program write locks", () => {
  test("locks the company row before the entry on update", async () => {
    const queries = installColourProgramDb(storedEntryRow);

    const response = await updateEntry({ ...updatePayload, revision: 1 });

    expect(response.status).toBe(200);
    const { company, entry } = lockOrder(queries);
    expect(company).toBeGreaterThan(-1);
    expect(entry).toBeGreaterThan(company);
  });

  test("locks the company row before the entry on delete", async () => {
    const queries = installColourProgramDb(storedEntryRow);

    const response = await deleteEntry();

    expect(response.status).toBe(200);
    const { company, entry } = lockOrder(queries);
    expect(company).toBeGreaterThan(-1);
    expect(entry).toBeGreaterThan(company);
  });

  test("locks picked parties in ascending id order whatever their role", async () => {
    const queries = installColourProgramDb(storedEntryRow);

    const response = await updateEntry({
      ...updatePayload,
      workerId: "worker-2",
      deliveryPartyId: "party-3",
      brokerId: "party-2",
      revision: 1,
    });

    expect(response.status).toBe(200);
    // One locking read in ascending id order, whatever each party's role.
    const locks = queries.filter((query) =>
      /^select .* from `parties`.*for update$/i.test(query),
    );
    expect(locks).toHaveLength(1);
    expect(
      [...(locks[0]?.matchAll(/'([^']+)'/g) ?? [])].map((m) => m[1]),
    ).toEqual(["party-2", "party-3", "worker-2"]);
  });
});

describe("Color program entry history", () => {
  const snapshot = {
    date: "2026-11-26",
    workerId: "worker-1",
    denier: "300 LICHI",
    colorId: "color-1",
    deliveryPartyId: "party-1",
    brokerId: "broker-1",
    plannedKg: 120.5,
    notes: "First batch",
  };

  test.each([
    ["a stored null", "null"],
    ["a database null", null],
  ])(
    "a created entry reads back with before null (%s)",
    async (_name, before) => {
      installColourProgramDb(storedEntryRow, ["job_work.manage"], {
        version: 1,
        kind: "create",
        at: nowIso,
        data: JSON.stringify(snapshot),
        before_data: before,
      });

      const response = await app.request(
        `/api/job-work/colour-program/${entryId}/history`,
        { headers: jsonHeaders },
        env,
      );

      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        versions: {
          kind: string;
          before: unknown;
          data: { plannedKg: number };
        }[];
      };
      expect(body.versions).toHaveLength(1);
      expect(body.versions[0]?.kind).toBe("create");
      expect(body.versions[0]?.before).toBeNull();
      expect(body.versions[0]?.data.plannedKg).toBe(120.5);
    },
  );
});

describe("Color program entry delete", () => {
  test("deletes a standalone entry and keeps the ok envelope", async () => {
    const queries = installColourProgramDb(storedEntryRow);

    const response = await deleteEntry();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(
      queries.some((query) =>
        /^update `colour_program_entries` set .*`deleted_at`/i.test(query),
      ),
    ).toBe(true);
    expect(queries.includes("COMMIT")).toBe(true);
  });

  test("refuses a send-linked entry without changing the database", async () => {
    const queries = installColourProgramDb({
      ...storedEntryRow,
      send_id: "send-1",
      send_row_id: "row-1",
    });

    const response = await deleteEntry();

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_job_work" });
    expect(queries.some((query) => /^(update|insert) /i.test(query))).toBe(
      false,
    );
    expect(queries.includes("ROLLBACK")).toBe(true);
  });
});

describe("Color program reads", () => {
  test("list carries the unfiltered company total beside filtered items", async () => {
    installColourProgramDb(storedEntryRow);

    const response = await app.request(
      `/api/job-work/colour-program?company=${companyId}&q=nomatchword`,
      { headers: jsonHeaders },
      env,
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      items: unknown[];
      total: number;
    };
    expect(body.items).toHaveLength(0);
    expect(body.total).toBe(1);
  });

  test("single entry reads back by id with its joined names", async () => {
    installColourProgramDb(storedEntryRow);

    const response = await app.request(
      `/api/job-work/colour-program/${entryId}?company=${companyId}`,
      { headers: jsonHeaders },
      env,
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      entry: { id: string; workerName: string; colorName: string };
    };
    expect(body.entry).toMatchObject({
      id: entryId,
      workerName: "Surat Dye Works",
      colorName: "Navy",
    });
  });
});
