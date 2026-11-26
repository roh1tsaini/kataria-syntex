import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { rawCreateOperationLookupSchema } from "@kataria-syntex/shared";
import { app } from "../../src/server/index";
import type { Env } from "../../src/server/env";
import { APP_VERSION } from "../../src/server/lib/app-version";
import {
  fixtureWorkRoleId,
  fixtureWorkRoleRow,
} from "../../src/server/db/auth-fixture";

type Row = Record<string, string | number | null>;
type Field = { table: string | null; column: string; name: string };

const OPERATION_SCOPE = "raw-material.create";
const token = "A".repeat(43);
const operationId = "b146e1e0-d7cb-4ee4-bd2c-139d5826a7b4";
const createdAt = new Date().toISOString();
const databaseEnv = {
  DATABASE_URL: "mysql://test:test@database.example.invalid/test",
} as Env;
const baseHeaders = {
  Authorization: `Bearer ${token}`,
  "X-App-Version": APP_VERSION,
  "Content-Type": "application/json",
};
const body = {
  companyId: "company-id",
  supplierId: "supplier-id",
  ownerId: "company-id",
  date: "2026-10-31",
  lotNo: " LOT-1 ",
  netKg: 10.123,
  grossKg: 11,
  tareKg: 0.877,
  notes: " Printed box reference C-1 ",
  denier: " 120D ",
  challanNo: " C-1 ",
};
// Expected normalized receipt and stock evidence.
const defaultReceiptFields = {
  entryKind: "receipt",
  eachBagKg: null,
  boxes: null,
  doNo: null,
  invoiceNo: null,
  creditNoteWithStock: false,
} as const;
const normalized = {
  ...defaultReceiptFields,
  companyId: "company-id",
  supplierId: "supplier-id",
  ownerId: "company-id",
  date: "2026-10-31",
  lotNo: "LOT-1",
  netKg: 10.123,
  grossKg: 11,
  tareKg: 0.877,
  bags: null,
  cones: null,
  notes: "Printed box reference C-1",
  denier: "120D",
  challanNo: "C-1",
};
const committedEntry = {
  ...defaultReceiptFields,
  id: "11111111-1111-4111-8111-111111111111",
  date: "2026-10-31",
  supplierId: "supplier-id",
  supplierName: "Supplier",
  ownerId: "company-id",
  ownerType: "company",
  ownerName: "Company",
  lotNo: "LOT-1",
  netKg: 10.123,
  grossKg: 11,
  tareKg: 0.877,
  bags: null,
  cones: null,
  notes: "Printed box reference C-1",
  denier: "120D",
  challanNo: "C-1",
  createdAt,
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

type TransportOptions = {
  user?: string;
  role?: string;
  noWorkAccess?: boolean;
  permissions?: string[];
  receipt?: Row | null;
  /** Simulates another account's row: only returned when the query filters by it. */
  receiptForUser?: string;
  missingCompany?: boolean;
  partyTags?: string;
  casChanged?: number;
  revokedSession?: boolean;
};

function transport(options: TransportOptions = {}) {
  const queries: string[] = [];
  const now = new Date();
  const nowIso = now.toISOString();
  const futureIso = new Date(now.getTime() + 30 * 86_400_000).toISOString();
  const user = options.user ?? "staff";
  const tables: Record<string, Row> = {
    users: {
      id: user,
      name: "Staff member",
      username: "staff.member",
      phone: "+919987654321",
      email: null,
      role: options.role ?? "staff",
      status: "active",
      permission_version: 1,
      work_role_id: options.noWorkAccess ? null : fixtureWorkRoleId,
    },
    work_roles: options.permissions
      ? {
          ...fixtureWorkRoleRow,
          permissions: JSON.stringify(options.permissions),
          all_work_permissions: 0,
        }
      : fixtureWorkRoleRow,
    devices: {
      id: "device",
      label: "Browser",
      platform: "web",
      revoked_at: null,
      last_seen_at: nowIso,
    },
    sessions: {
      id: "session",
      revoked_at: options.revokedSession ? nowIso : null,
      expires_at: futureIso,
    },
    companies: { id: "company-id", name: "Company", deleted_at: null },
    parties: {
      id: "supplier-id",
      name: "Supplier",
      tags: options.partyTags ?? '["supplier"]',
      deleted_at: null,
    },
    history: { version: 0 },
    history_version_counters: { key: "raw_entry:test", last_version: 0 },
    stock_operations: options.receipt ?? {},
  };
  const valueFor = (field: Field, locked: boolean): string | number | null => {
    // A session revoked between authentication and the write lock must still
    // fail inside the transaction so stock and receipt roll back together.
    if (
      field.table === "sessions" &&
      field.column === "revoked_at" &&
      options.revokedSession
    )
      return locked ? nowIso : null;
    if (field.table === "work_roles" && options.noWorkAccess && !locked)
      return null;
    return field.table ? (tables[field.table]?.[field.column] ?? null) : null;
  };
  const send = (query: string, count: number, changed = 0): Response => {
    const locked = /for update/i.test(query);
    const fields = selectedFields(query);
    const rows = Array.from({ length: count }, () =>
      fields.map((field) => {
        const value = valueFor(field, locked);
        return value == null ? null : String(value);
      }),
    );
    return Response.json(
      {
        rows,
        types: fields.map((field) => ({
          name: field.name,
          type: typeof valueFor(field, locked) === "number" ? "INT" : "VARCHAR",
        })),
        rowsAffected: changed,
      },
      { headers: { "TiDB-Session": "test-session" } },
    );
  };

  const handler = async (
    _input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const raw: unknown = init?.body;
    if (typeof raw !== "string") throw new Error("unexpected request body");
    const parsed: unknown = JSON.parse(raw);
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !("query" in parsed) ||
      typeof parsed.query !== "string"
    )
      throw new Error("unexpected request body");
    const query = parsed.query;
    queries.push(query);

    if (/^(begin|commit|rollback)$/i.test(query)) return send(query, 0);
    if (/^select/i.test(query)) {
      const selected = new Set(
        selectedFields(query).flatMap((field) =>
          field.table ? [field.table] : [],
        ),
      );
      if (selected.has("stock_operations")) {
        const visible =
          options.receipt &&
          (!options.receiptForUser ||
            query.includes(`'${options.receiptForUser}'`));
        return send(query, visible ? 1 : 0);
      }
      if (selected.has("history_version_counters")) return send(query, 1);
      if (selected.has("work_roles")) return send(query, 1);
      if (selected.has("history")) return send(query, 1);
      if (selected.has("companies"))
        return send(query, options.missingCompany ? 0 : 1);
      if (selected.has("parties")) return send(query, 1);
      if (selected.has("users") || selected.has("devices"))
        return send(query, 1);
      if (selected.has("sessions")) return send(query, 1);
      throw new Error(`unexpected select: ${query}`);
    }
    if (/^insert into `stock_operations`/i.test(query))
      return send(query, 0, 1);
    if (/^update `stock_operations`/i.test(query))
      return send(query, 0, options.casChanged ?? 1);
    if (/^(insert|update|delete)/i.test(query)) return send(query, 0, 1);
    throw new Error(`unexpected query: ${query}`);
  };
  spyOn(globalThis, "fetch").mockImplementation(
    handler as unknown as typeof fetch,
  );

  return queries;
}

function post(
  operationHeaders: Record<string, string>,
  payload: Record<string, unknown> = body,
) {
  return app.request(
    "/api/raw-material",
    {
      method: "POST",
      headers: { ...baseHeaders, ...operationHeaders },
      body: JSON.stringify(payload),
    },
    databaseEnv,
  );
}

function lookup(id: string, headers: Record<string, string> = baseHeaders) {
  return app.request(
    `/api/raw-material/operations/${id}`,
    { headers },
    databaseEnv,
  );
}

function operationHeaders(id = operationId, time = createdAt) {
  return {
    "X-Operation-Id": id,
    "X-Operation-Created-At": time,
  };
}

function canonical(value: unknown): string {
  if (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "string" ||
    typeof value === "number"
  )
    return JSON.stringify(value);
  if (Array.isArray(value))
    return `[${value.map((item) => canonical(item)).join(",")}]`;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`)
      .join(",")}}`;
  }
  throw new Error("unsupported value");
}

async function operationHash(payload: unknown): Promise<string> {
  const text = canonical({ scope: OPERATION_SCOPE, payload });
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function committedReceipt(
  hash: string,
  entry: typeof committedEntry = committedEntry,
  scope = OPERATION_SCOPE,
): Row {
  return {
    user_id: "staff",
    id: operationId,
    created_at: createdAt,
    expires_at: new Date(Date.parse(createdAt) + 30 * 86_400_000).toISOString(),
    scope,
    request_hash: hash,
    state: "committed",
    result_version: 1,
    result: JSON.stringify({ entry }),
  };
}

/** Reads the JSON the stock-operation updater stored inside the SQL literal. */
function storedResult(query: string): string | null {
  for (const marker of ["`result` = '", "result = '"]) {
    const start = query.indexOf(marker);
    if (start < 0) continue;
    const end = query.indexOf("' where", start);
    if (end < 0) continue;
    return query.slice(start + marker.length, end).replace(/\\(['"\\])/g, "$1");
  }
  return null;
}

afterEach(() => mock.restore());

const malformedOperationHeaders: Array<Record<string, string>> = [
  { "X-Operation-Id": operationId },
  { "X-Operation-Created-At": createdAt },
  {
    "X-Operation-Id": operationId.toUpperCase(),
    "X-Operation-Created-At": createdAt,
  },
  {
    "X-Operation-Id": operationId,
    "X-Operation-Created-At": "2026-10-31T10:00:00Z",
  },
];

describe("raw-material safe-save receipts", () => {
  test.each(malformedOperationHeaders)(
    "partial or malformed operation headers fail before business SQL: %j",
    async (headers) => {
      const queries = transport();
      const response = await post(headers);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid_request" });
      expect(queries.every((query) => /^select/i.test(query))).toBe(true);
      expect(queries.some((query) => /token_hash/i.test(query))).toBe(true);
    },
  );

  test("first save writes stock, history and the bounded receipt once", async () => {
    const queries = transport();
    const response = await post(operationHeaders());
    expect(response.status).toBe(201);
    const saved = (await response.json()) as { entry: typeof committedEntry };
    expect(saved.entry).toMatchObject({
      date: "2026-10-31",
      supplierId: "supplier-id",
      supplierName: "Supplier",
      ownerId: "company-id",
      ownerType: "company",
      ownerName: "Company",
      lotNo: "LOT-1",
      netKg: 10.123,
      grossKg: 11,
      tareKg: 0.877,
      bags: null,
      cones: null,
      notes: "Printed box reference C-1",
      denier: "120D",
      challanNo: "C-1",
    });
    expect(saved.entry.id).toMatch(/^[0-9a-f-]{36}$/);

    const stockWrites = queries.filter((query) =>
      /^insert into `(batches|raw_entries|history)`/i.test(query),
    );
    expect(stockWrites).toHaveLength(3);
    expect(
      queries.find((query) => /^insert into `raw_entries`/i.test(query)),
    ).toContain("tare_kg");
    expect(
      queries.find((query) => /^insert into `raw_entries`/i.test(query)),
    ).toContain("notes");
    expect(
      queries.filter((query) => /^insert into `stock_operations`/.test(query)),
    ).toHaveLength(1);

    const receiptInsert =
      queries.find((query) => /^insert into `stock_operations`/.test(query)) ??
      "";
    expect(receiptInsert).toMatch(/'pending'/);
    expect(receiptInsert).toMatch(/[0-9a-f]{64}/);
    // The payload itself is never persisted; only its hash.
    expect(receiptInsert).not.toContain("LOT-1");
    expect(receiptInsert).not.toContain("supplier-id");

    const receiptUpdate =
      queries.find((query) => /^update `stock_operations`/.test(query)) ?? "";
    const stored = storedResult(receiptUpdate);
    expect(stored).not.toBeNull();
    expect(JSON.parse(stored ?? "null")).toEqual({ entry: saved.entry });

    const firstInsert = queries.findIndex((query) =>
      /^insert into `(batches|raw_entries|history)`/.test(query),
    );
    const receiptSelect = queries.findIndex((query) =>
      /^select .* from `stock_operations`/.test(query),
    );
    expect(receiptSelect).toBeGreaterThan(-1);
    expect(receiptSelect).toBeLessThan(firstInsert);
    expect(queries.at(-1)).toBe("COMMIT");
  });

  test("saves a receipt without a sender and keeps optional references", async () => {
    const queries = transport();
    const response = await post(
      {},
      {
        ...body,
        supplierId: null,
        notes: "Printed box reference 06-26",
      },
    );
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      entry: {
        supplierId: null,
        supplierName: null,
        notes: "Printed box reference 06-26",
      },
    });
    const insert =
      queries.find((query) => /^insert into `raw_entries`/i.test(query)) ?? "";
    expect(insert).toContain("supplier_id");
    expect(insert).toContain("notes");
    expect(insert).toContain("Printed box reference 06-26");
  });

  test("saves and returns unknown kg with known bag and cone counts", async () => {
    const queries = transport();
    const response = await post(
      {},
      {
        ...body,
        supplierId: null,
        netKg: null,
        grossKg: null,
        tareKg: null,
        bags: 4,
        cones: 19,
      },
    );
    expect(response.status, queries.join("\n")).toBe(201);
    const saved = (await response.json()) as {
      entry: typeof committedEntry;
    };
    expect(saved.entry).toMatchObject({
      netKg: null,
      grossKg: null,
      tareKg: null,
      bags: 4,
      cones: 19,
    });
    expect(
      queries.find((query) => /^insert into `batches`/i.test(query)),
    ).toContain(", null,");
    const receiptInsert =
      queries.find((query) => /^insert into `raw_entries`/i.test(query)) ?? "";
    expect(receiptInsert).toContain("bags");
    expect(receiptInsert).toContain("cones");
    expect(receiptInsert).toContain("4");
    expect(receiptInsert).toContain("19");
  });

  test("derives stored net kg from gross and tare", async () => {
    const queries = transport();
    const response = await post(
      {},
      { ...body, netKg: null, grossKg: 13, tareKg: 0.655 },
    );
    expect(response.status, queries.join("\n")).toBe(201);
    expect(await response.json()).toMatchObject({
      entry: { netKg: 12.345, grossKg: 13, tareKg: 0.655 },
    });
  });

  test("accepts any existing party as sender regardless of its tags", async () => {
    const queries = transport({ partyTags: '["customer"]' });
    const response = await post({}, body);
    expect(response.status, queries.join("\n")).toBe(201);
    expect(await response.json()).toMatchObject({
      entry: { supplierId: "supplier-id", supplierName: "Supplier" },
    });
    expect(queries.some((query) => /^update `parties`/.test(query))).toBe(
      false,
    );
  });

  test("rejects a net that disagrees with entered gross and tare", async () => {
    const queries = transport();
    const response = await post({}, { ...body, tareKg: 0.878 });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_request" });
    expect(
      queries.some((query) =>
        /^insert into `(batches|raw_entries|history)`/i.test(query),
      ),
    ).toBe(false);
  });

  test("stores an explicitly entered zero tare", async () => {
    const queries = transport();
    const response = await post(
      {},
      {
        ...body,
        netKg: 10.123,
        grossKg: 10.123,
        tareKg: 0,
      },
    );
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      entry: { netKg: 10.123, grossKg: 10.123, tareKg: 0 },
    });
    expect(
      queries.find((query) => /^insert into `raw_entries`/i.test(query)),
    ).toContain("tare_kg");
  });

  test("an exact repeat returns the first response without touching stock", async () => {
    const hash = await operationHash(normalized);
    const queries = transport({ receipt: committedReceipt(hash) });
    // Same values, different key order: canonical hashing must still match.
    const reordered = {
      challanNo: "C-1",
      denier: "120D",
      grossKg: 11,
      tareKg: 0.877,
      bags: null,
      cones: null,
      notes: "Printed box reference C-1",
      netKg: 10.123,
      lotNo: "LOT-1",
      ownerId: "company-id",
      supplierId: "supplier-id",
      date: "2026-10-31",
      companyId: "company-id",
    };

    const response = await post(operationHeaders(), reordered);
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ entry: committedEntry });
    expect(
      queries.some((query) => /^(insert|update|delete)/i.test(query)),
    ).toBe(false);
    expect(
      queries.some((query) => /^select .* from `stock_operations`/.test(query)),
    ).toBe(true);
    expect(queries.at(-1)).toBe("COMMIT");
  });

  test("changed body, time or scope conflicts without stock writes", async () => {
    const hash = await operationHash(normalized);
    const variants: Array<{
      headers: Record<string, string>;
      receipt: Row;
      payload?: typeof body;
    }> = [
      {
        headers: operationHeaders(),
        receipt: committedReceipt(hash),
        payload: { ...body, lotNo: "OTHER" },
      },
      {
        headers: operationHeaders(
          operationId,
          new Date(Date.parse(createdAt) - 1000).toISOString(),
        ),
        receipt: committedReceipt(hash),
      },
      {
        headers: operationHeaders(),
        receipt: committedReceipt(hash, committedEntry, "raw-material.update"),
      },
    ];

    for (const variant of variants) {
      const queries = transport({ receipt: variant.receipt });
      const response = await post(variant.headers, variant.payload ?? body);
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: "operation_conflict" });
      expect(
        queries.some((query) => /^(insert|update|delete)/i.test(query)),
      ).toBe(false);
      expect(queries.at(-1)).toBe("ROLLBACK");
    }
  });

  test("a business validation failure rolls back the pending receipt and stock", async () => {
    const queries = transport({ missingCompany: true });
    const response = await post(operationHeaders());
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "invalid_request",
      field: "companyId",
    });
    expect(
      queries.some((query) => /^insert into `stock_operations`/.test(query)),
    ).toBe(true);
    expect(queries.some((query) => /^insert into `batches`/.test(query))).toBe(
      false,
    );
    expect(queries.at(-1)).toBe("ROLLBACK");
  });

  test("a lost receipt completion rolls stock back instead of committing", async () => {
    const queries = transport({ casChanged: 0 });
    const response = await post(operationHeaders());
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "internal_server_error" });
    expect(queries.some((query) => /^insert into `batches`/.test(query))).toBe(
      true,
    );
    expect(queries.at(-1)).toBe("ROLLBACK");
    expect(queries).not.toContain("COMMIT");
  });

  test("a revoked session rolls back before stock or receipt writes", async () => {
    const queries = transport({ revokedSession: true });
    const response = await post(operationHeaders());
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "forbidden" });
    expect(
      queries.some((query) =>
        /^insert into `(stock_operations|batches|raw_entries|history)`/.test(
          query,
        ),
      ),
    ).toBe(false);
    expect(queries.at(-1)).toBe("ROLLBACK");
  });

  test("lookup returns only the caller's committed create receipt", async () => {
    const hash = await operationHash(normalized);
    const queries = transport({ receipt: committedReceipt(hash) });
    const response = await lookup(operationId);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: "committed",
      scope: OPERATION_SCOPE,
      createdAt,
      result: { entry: committedEntry },
    });
    const select =
      queries.find((query) =>
        /^select .* from `stock_operations`/.test(query),
      ) ?? "";
    expect(select).toContain(`'staff'`);
  });

  test("unknown, pending and other-scope receipts stay unknown", async () => {
    const hash = await operationHash(normalized);
    for (const receipt of [
      null,
      { ...committedReceipt(hash), state: "pending", result: null },
      committedReceipt(hash, committedEntry, "raw-material.update"),
      null,
    ]) {
      transport({ receipt });
      const response = await lookup(operationId);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ status: "unknown" });
    }
  });

  test("another user's receipt is not exposed", async () => {
    const hash = await operationHash(normalized);
    const queries = transport({
      receipt: committedReceipt(hash),
      receiptForUser: "owner",
    });
    const response = await lookup(operationId);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "unknown" });
    const select =
      queries.find((query) =>
        /^select .* from `stock_operations`/.test(query),
      ) ?? "";
    expect(select).toContain(`'staff'`);
    expect(select).not.toContain(`'owner'`);
  });

  test("unauthenticated, non-admin and malformed lookups fail closed", async () => {
    let queries = transport();
    const unauthenticated = await app.request(
      `/api/raw-material/operations/${operationId}`,
      { headers: { "X-App-Version": APP_VERSION } },
    );
    expect(unauthenticated.status).toBe(401);
    expect(await unauthenticated.json()).toEqual({ error: "unauthorized" });

    queries = transport({ noWorkAccess: true });
    const forbidden = await lookup(operationId);
    expect(forbidden.status).toBe(403);
    expect(await forbidden.json()).toEqual({ error: "forbidden" });
    expect(queries.some((query) => /from `stock_operations`/.test(query))).toBe(
      false,
    );

    queries = transport();
    const malformed = await lookup("not-a-uuid");
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toEqual({ error: "invalid_request" });
    expect(queries.some((query) => /from `stock_operations`/.test(query))).toBe(
      false,
    );
  });

  test("expired-intent lookup acquires write authority locks and returns not_saved only when no receipt exists in window", async () => {
    const expiredAt = new Date(
      Date.now() - (86_400_000 + 120_000),
    ).toISOString();
    const queries = transport({ receipt: null });
    const response = await app.request(
      `/api/raw-material/operations/${operationId}?createdAt=${encodeURIComponent(expiredAt)}`,
      { headers: baseHeaders },
      databaseEnv,
    );
    expect(response.status).toBe(200);
    const body = rawCreateOperationLookupSchema.parse(await response.json());
    expect(body).toEqual({
      status: "not_saved",
      scope: OPERATION_SCOPE,
      id: operationId,
      createdAt: expiredAt,
    });
    expect(queries).toContain("BEGIN");
    expect(queries).toContain("COMMIT");
    expect(
      queries.some((query) => /from `users`.*for update/i.test(query)),
    ).toBe(true);
    expect(
      queries.some((query) =>
        /from `stock_operations`.*for update/i.test(query),
      ),
    ).toBe(true);
    expect(
      queries.some((query) => /^(?:insert|update|delete) /i.test(query)),
    ).toBe(false);
  });

  test("expired-intent lookup keeps outside-window, pending and other-scope receipts unknown, while committed evidence still resolves", async () => {
    const hash = await operationHash(normalized);
    const expiredAt = new Date(
      Date.now() - (86_400_000 + 120_000),
    ).toISOString();
    for (const row of [
      { ...committedReceipt(hash), state: "pending", result: null },
      committedReceipt(hash, committedEntry, "raw-material.update"),
    ]) {
      transport({ receipt: row });
      const res = await app.request(
        `/api/raw-material/operations/${operationId}?createdAt=${encodeURIComponent(expiredAt)}`,
        { headers: baseHeaders },
        databaseEnv,
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ status: "unknown" });
    }

    const tooFresh = new Date(Date.now() - 86_400_000).toISOString();
    const tooOld = new Date(Date.now() - 29 * 86_400_000 - 1000).toISOString();
    for (const outside of [tooFresh, tooOld]) {
      const noReceiptQueries = transport({ receipt: null });
      const unknownRes = await app.request(
        `/api/raw-material/operations/${operationId}?createdAt=${encodeURIComponent(outside)}`,
        { headers: baseHeaders },
        databaseEnv,
      );
      expect(unknownRes.status).toBe(200);
      expect(await unknownRes.json()).toEqual({ status: "unknown" });
      expect(noReceiptQueries).not.toContain("BEGIN");

      transport({ receipt: committedReceipt(hash) });
      const committedRes = await app.request(
        `/api/raw-material/operations/${operationId}?createdAt=${encodeURIComponent(outside)}`,
        { headers: baseHeaders },
        databaseEnv,
      );
      expect(committedRes.status).toBe(200);
      expect(await committedRes.json()).toMatchObject({ status: "committed" });
    }
  });

  test("expired-intent lookup enforces canonical query validation and receipts.manage write authority", async () => {
    const expiredAt = new Date(
      Date.now() - (86_400_000 + 120_000),
    ).toISOString();
    for (const badQuery of [
      `createdAt=not-a-date`,
      `createdAt=${encodeURIComponent("2026-10-31T10:00:00Z")}`,
      `createdAt=${encodeURIComponent(expiredAt)}&extra=1`,
    ]) {
      const queries = transport();
      const bad = await app.request(
        `/api/raw-material/operations/${operationId}?${badQuery}`,
        { headers: baseHeaders },
        databaseEnv,
      );
      expect(bad.status).toBe(400);
      expect(await bad.json()).toEqual({ error: "invalid_request" });
      expect(
        queries.some((query) => /from `stock_operations`/.test(query)),
      ).toBe(false);
    }

    const queries = transport({ permissions: ["stock.view"], receipt: null });
    const denied = await app.request(
      `/api/raw-material/operations/${operationId}?createdAt=${encodeURIComponent(expiredAt)}`,
      { headers: baseHeaders },
      databaseEnv,
    );
    expect(denied.status).toBe(403);
    expect(await denied.json()).toEqual({ error: "forbidden" });
    expect(queries.at(-1)).toBe("ROLLBACK");
  });

  test("raw-material routes validate id parameters before hitting SQL", async () => {
    const overlong = "a".repeat(65);
    for (const [method, path, payload] of [
      ["PUT", `/api/raw-material/${overlong}`, body],
      ["DELETE", `/api/raw-material/${overlong}`, undefined],
      ["GET", `/api/raw-material/${overlong}/history`, undefined],
      ["POST", `/api/raw-material/${overlong}/versions/1/restore`, undefined],
      ["PUT", "/api/raw-material/%20%20", body],
    ] as const) {
      const queries = transport();
      const res = await app.request(
        path,
        {
          method,
          headers: baseHeaders,
          ...(payload ? { body: JSON.stringify(payload) } : {}),
        },
        databaseEnv,
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_request" });
      expect(
        queries.filter((query) => /from `raw_entries`/.test(query)),
      ).toHaveLength(0);
    }
  });
});
