import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { app } from "../../src/server/index";
import type { Env } from "../../src/server/env";
import { APP_VERSION } from "../../src/server/lib/app-version";
import {
  fixtureAuth,
  fixtureWorkRoleId,
  fixtureWorkRoleRow,
} from "../../src/server/db/auth-fixture";

// A receipt leaves the register only while nothing has consumed it. Physical
// moves write an allocation row, but a job-work send raises the source's
// allocated weight without one, so the send alone has to hold the receipt.

afterEach(() => mock.restore());

type Cell = string | number | null;
type Source = Record<string, Record<string, Cell>>;
type Field = { table: string | null; column: string; name: string };

const token = "A".repeat(43);
const headers = {
  Authorization: `Bearer ${token}`,
  "X-App-Version": APP_VERSION,
};
const databaseEnv = {
  DATABASE_URL: "mysql://test:test@database.example.invalid/test",
} as Env;
const company = "00000000-0000-4000-8000-000000000001";
const entryId = "3f9a1c62-0d4b-4a56-9f8e-2c1d7b5a6410";
const batchId = "7c1d9e34-5a62-4b78-8d90-1e2f3a4b5c60";
const auth = fixtureAuth("2b7f0c94-6d31-4f8a-9b2e-5a1c8d3e7f24");

type Receipt = {
  /** Weight already committed against the source batch. */
  allocatedKg: number;
  /** Job work send that took stock from this batch, if any. */
  sendId: string | null;
  /** Packing/challan allocation that took stock from this batch, if any. */
  allocationId: string | null;
};

function selectedFields(query: string): Field[] {
  const list = /^select (.+?) from /i.exec(query)?.[1];
  if (!list) return [];
  const fromTable = /from `([^`]+)`/i.exec(query)?.[1] ?? null;
  return list.split(", ").map((field) => {
    const matches = [...field.matchAll(/`([^`]+)`\.`([^`]+)`/g)];
    const last = matches.at(-1);
    const plain = /^`([^`]+)`$/.exec(field)?.[1];
    const alias = / as `([^`]+)`$/i.exec(field)?.[1];
    const column = last?.[2] ?? plain ?? field;
    return {
      table: last?.[1] ?? fromTable,
      column,
      name: alias ?? column,
    };
  });
}

/** The driver casts every column by its declared type, so numbers must say so. */
function columnType(values: readonly Cell[]): string {
  return values.some((value) => typeof value === "number")
    ? "DOUBLE"
    : "VARCHAR";
}

function reply(rows: Cell[][], names: string[]): Response {
  return Response.json(
    {
      rows,
      types: names.map((name, index) => ({
        name,
        type: columnType(rows.map((row) => row[index] ?? null)),
      })),
      rowsAffected: 0,
    },
    { headers: { "TiDB-Session": "test-session" } },
  );
}

/** Rows for a joined select, resolved through the table each field names. */
function tableReply(query: string, sources: Source[]): Response {
  const fields = selectedFields(query);
  const cells = sources.map((source) =>
    fields.map((field) =>
      field.table ? (source[field.table]?.[field.column] ?? null) : null,
    ),
  );
  return Response.json(
    {
      rows: cells.map((row) =>
        row.map((value) => (value === null ? null : String(value))),
      ),
      types: fields.map((field, index) => ({
        name: field.name,
        type: columnType(cells.map((row) => row[index] ?? null)),
      })),
      rowsAffected: 0,
    },
    { headers: { "TiDB-Session": "test-session" } },
  );
}

/** Single-table rows: the transaction locks read one row and never join. */
function flatReply(query: string, row: Record<string, Cell>): Response {
  const fields = selectedFields(query);
  const values = fields.map((field) => row[field.column] ?? null);
  return Response.json(
    {
      rows: [values.map((value) => (value === null ? null : String(value)))],
      types: fields.map((field) => ({
        name: field.name,
        type: columnType([row[field.column] ?? null]),
      })),
      rowsAffected: 0,
    },
    { headers: { "TiDB-Session": "test-session" } },
  );
}

function receiptSource(receipt: Receipt): Source {
  return {
    raw_entries: {
      id: entryId,
      batch_id: batchId,
      entry_kind: "receipt",
      date: "2026-11-02",
      supplier_id: "supplier-id",
      gross_kg: 50,
      tare_kg: 0,
      bags: 1,
      each_bag_kg: 50,
      notes: null,
      do_no: null,
      supplier_challan_no: "CH-1",
      invoice_no: null,
      credit_note_with_stock: 0,
      created_at: "2026-11-02T04:00:00.000Z",
      deleted_at: null,
    },
    batches: {
      id: batchId,
      company_id: company,
      owner_id: company,
      kg: 50,
      allocated_kg: receipt.allocatedKg,
      all_material_moved: 0,
      quantity_review_required: 0,
      stock_revision: 3,
      lot_no: "LOT-1",
      denier: "120D",
    },
    parties: { id: "supplier-id", name: "Supplier" },
  };
}

function sessionReply() {
  const now = new Date();
  const workRole = fixtureWorkRoleRow;
  return Response.json(
    {
      rows: [
        [
          auth.userId,
          "Staff member",
          "staff.member",
          "+919987654321",
          null,
          auth.sessionId,
          auth.deviceId,
          "Browser",
          "web",
          "staff",
          "active",
          "1",
          fixtureWorkRoleId,
          null,
          null,
          new Date(now.getTime() + 30 * 86_400_000).toISOString(),
          now.toISOString(),
          ...Object.values(workRole).map((value) =>
            value === null ? null : String(value),
          ),
          null,
        ],
      ],
      types: [
        "user_id",
        "name",
        "username",
        "phone",
        "email",
        "session_id",
        "device_id",
        "device_label",
        "device_platform",
        "role",
        "status",
        "permission_version",
        "work_role_id",
        "session_revoked_at",
        "device_revoked_at",
        "expires_at",
        "last_seen_at",
        ...Object.keys(fixtureWorkRoleRow),
        "key",
      ].map((name) => ({
        name,
        type:
          name === "permission_version" ||
          name === "version" ||
          name === "all_work_permissions"
            ? "INT"
            : "VARCHAR",
      })),
      rowsAffected: 0,
    },
    { headers: { "TiDB-Session": "test-session" } },
  );
}

/** Write-authority locks: user, device, session, then the work role. */
function authorityReply(query: string): Response | null {
  if (!/for update$/.test(query)) return null;
  if (/from `users`/.test(query))
    return flatReply(query, {
      id: auth.userId,
      role: "staff",
      status: "active",
      permission_version: 1,
      work_role_id: fixtureWorkRoleId,
    });
  if (/from `devices`/.test(query))
    return flatReply(query, {
      id: auth.deviceId,
      revoked_at: null,
      last_seen_at: "2026-01-01T00:00:00.000Z",
    });
  if (/from `sessions`/.test(query))
    return flatReply(query, {
      id: auth.sessionId,
      revoked_at: null,
      expires_at: "2099-01-01T00:00:00.000Z",
    });
  if (/from `work_roles`/.test(query))
    return flatReply(query, { ...fixtureWorkRoleRow });
  return null;
}

function transport(receipt: Receipt) {
  const source = receiptSource(receipt);
  const queries: string[] = [];
  spyOn(globalThis, "fetch").mockImplementation((async (
    _input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const parsed: unknown = JSON.parse(String(init?.body ?? "{}"));
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !("query" in parsed) ||
      typeof parsed.query !== "string"
    )
      throw new Error("unexpected request body");
    const query = parsed.query;
    queries.push(query);
    if (/^(begin|commit|rollback)$/i.test(query)) return reply([], []);
    // The receipt itself: the live-row read and the transaction's locked read.
    if (/from `raw_entries`/.test(query)) return tableReply(query, [source]);
    // The transaction locks read one row per table, so they answer first.
    const locked = authorityReply(query);
    if (locked) return locked;
    if (/from `sessions`/.test(query)) return sessionReply();
    if (/from `operation_batch_allocations`/.test(query))
      return tableReply(
        query,
        receipt.allocationId
          ? [
              {
                operation_batch_allocations: {
                  record_id: receipt.allocationId,
                },
              },
            ]
          : [],
      );
    if (/from `job_sends`/.test(query))
      return tableReply(
        query,
        receipt.sendId ? [{ job_sends: { id: receipt.sendId } }] : [],
      );
    if (/from `history_version_counters`/.test(query))
      return flatReply(query, { last_version: 1 });
    if (/from `history`/.test(query)) return tableReply(query, []);
    if (/^(insert|update) /i.test(query)) return reply([[1]], ["rows"]);
    throw new Error(`unexpected query: ${query}`);
  }) as unknown as typeof fetch);
  return queries;
}

function remove(id: string) {
  return app.request(
    `/api/raw-material/${id}`,
    {
      method: "DELETE",
      headers,
    },
    databaseEnv,
  );
}

describe("raw receipt delete", () => {
  test("a receipt a job-work send took stock from stays in the register", async () => {
    // Nothing has allocated it yet, so paper allocated weight alone looks
    // clean; the send is the only proof its stock already moved.
    const queries = transport({
      allocatedKg: 0,
      sendId: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
      allocationId: null,
    });
    const response = await remove(entryId);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "stock_already_moved" });
    expect(queries.some((query) => /from `job_sends`/.test(query))).toBe(true);
    expect(queries.some((query) => /^rollback$/i.test(query))).toBe(true);
    expect(queries.some((query) => /^(insert|update) /i.test(query))).toBe(
      false,
    );
  });

  test("a receipt with allocated weight never reaches the send lookup", async () => {
    const queries = transport({
      allocatedKg: 12.5,
      sendId: null,
      allocationId: null,
    });
    const response = await remove(entryId);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "stock_already_moved" });
    expect(queries.some((query) => /from `job_sends`/.test(query))).toBe(false);
    expect(queries.some((query) => /^(insert|update) /i.test(query))).toBe(
      false,
    );
  });

  test("a receipt nothing has consumed still goes to the bin", async () => {
    const queries = transport({
      allocatedKg: 0,
      sendId: null,
      allocationId: null,
    });
    const response = await remove(entryId);
    expect(response.status).toBe(204);
    expect(queries.some((query) => /from `job_sends`/.test(query))).toBe(true);
    expect(queries.some((query) => /^update `raw_entries`/i.test(query))).toBe(
      true,
    );
    expect(queries.some((query) => /^update `batches`/i.test(query))).toBe(
      true,
    );
    expect(queries.some((query) => /^insert into `history`/i.test(query))).toBe(
      true,
    );
    expect(queries.some((query) => /^commit$/i.test(query))).toBe(true);
  });
});
