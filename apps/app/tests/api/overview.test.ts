import { afterEach, describe, expect, test, mock, spyOn } from "bun:test";
import type {
  OverviewLanePage,
  OverviewResponse,
} from "@kataria-syntex/shared";
import { app } from "../../src/server/index";
import type { Env } from "../../src/server/env";
import { APP_VERSION } from "../../src/server/lib/app-version";
import {
  fixtureWorkRoleId,
  fixtureWorkRoleRow,
} from "../../src/server/db/auth-fixture";

// The Factory stock lane reads the same physical-check evidence as the
// register: paper columns alone would hide a receipt whose corrected weight
// now sits below what moved, and would keep showing one a check already
// emptied.

afterEach(() => mock.restore());

const token = "A".repeat(43);
const headers = {
  Authorization: `Bearer ${token}`,
  "X-App-Version": APP_VERSION,
};
const databaseEnv = {
  DATABASE_URL: "mysql://test:test@database.example.invalid/test",
} as Env;
const company = "00000000-0000-4000-8000-000000000001";

type Cell = string | number | null;
type Source = Record<string, Record<string, Cell>>;
type Field = { table: string | null; column: string; name: string };

type Entry = {
  id: string;
  date: string;
  createdAt: string;
  netKg: number | null;
  allocatedKg: number;
  allMaterialMoved: 0 | 1;
  quantityReviewRequired: 0 | 1;
  stockRevision: number;
  check?: {
    remainingKg: number;
    allocatedKgAtCheck: number;
    stockRevision: number;
  };
};

function entry(overrides: Partial<Entry> & Pick<Entry, "id" | "date">): Entry {
  return {
    createdAt: `${overrides.date}T04:00:00.000Z`,
    netKg: 100,
    allocatedKg: 0,
    allMaterialMoved: 0,
    quantityReviewRequired: 0,
    stockRevision: 1,
    ...overrides,
  };
}

/** A position in the register order the lane scans and pages by. */
type Key = Pick<Entry, "date" | "createdAt" | "id">;

/** Register order: date, then createdAt, with the id descending. */
function compareAsc(a: Key, b: Key): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  if (a.id === b.id) return 0;
  return a.id > b.id ? -1 : 1;
}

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

/**
 * The driver casts every column by its declared type, so a numeric column that
 * answers VARCHAR arrives as a string and fails the shared stock schema.
 */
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

/** Rows for the selected columns only: the fake answers by name, not order. */
function tableReply(query: string, sources: Source[]): Response {
  const fields = selectedFields(query);
  const cells = sources.map((source) =>
    fields.map((field) =>
      field.table ? (source[field.table]?.[field.column] ?? null) : null,
    ),
  );
  const rows = cells.map((row) =>
    row.map((value) => (value === null ? null : String(value))),
  );
  return Response.json(
    {
      rows,
      types: fields.map((field, index) => ({
        name: field.name,
        type: columnType(cells.map((row) => row[index] ?? null)),
      })),
      rowsAffected: 0,
    },
    { headers: { "TiDB-Session": "test-session" } },
  );
}

function entrySource(row: Entry): Source {
  return {
    raw_entries: {
      id: row.id,
      batch_id: `batch-${row.id}`,
      entry_kind: "receipt",
      date: row.date,
      supplier_id: "supplier-id",
      created_at: row.createdAt,
      credit_note_with_stock: 0,
      deleted_at: null,
    },
    batches: {
      id: `batch-${row.id}`,
      company_id: company,
      owner_id: company,
      kg: row.netKg,
      allocated_kg: row.allocatedKg,
      all_material_moved: row.allMaterialMoved,
      quantity_review_required: row.quantityReviewRequired,
      stock_revision: row.stockRevision,
      lot_no: `LOT-${row.id}`,
      denier: "120D",
    },
    parties: { id: "supplier-id", name: "Supplier" },
    owner_company: { id: company, name: "Company" },
    owner_party: { id: null, name: null },
  };
}

function checkSource(row: Entry): Source {
  const check = row.check!;
  return {
    raw_stock_evidence: {
      id: `check-${row.id}`,
      batch_id: `batch-${row.id}`,
      kind: "physical_check",
      stock_revision: check.stockRevision,
      user_id: "user-id",
      at: `${row.date}T05:00:00.000Z`,
      evidence: JSON.stringify({
        kind: "physical_check",
        remainingKg: check.remainingKg,
        allocatedKgAtCheck: check.allocatedKgAtCheck,
      }),
    },
  };
}

function sessionReply() {
  const now = new Date();
  const workRole = {
    ...fixtureWorkRoleRow,
    permissions: JSON.stringify(["stock.view"]),
    all_work_permissions: 0,
  };
  return Response.json(
    {
      rows: [
        [
          "staff",
          "Staff member",
          "staff.member",
          "+919987654321",
          null,
          "session",
          "device",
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

/**
 * The keyset bound the lane appends after its first scan batch, read back from
 * the SQL the driver inlines its values into. All three keys travel together,
 * because the register order needs the date before it can compare the rest.
 */
function laneAfter(query: string): Key | null {
  const value = (pattern: RegExp) => pattern.exec(query)?.[1];
  const date = value(/`raw_entries`\.`date` > '([^']*)'/);
  const createdAt = value(/`raw_entries`\.`created_at` > '([^']*)'/);
  const id = value(/`raw_entries`\.`id` < '([^']*)'/);
  return date && createdAt && id ? { date, createdAt, id } : null;
}

function transport(entries: readonly Entry[]) {
  const ordered = [...entries].sort(compareAsc);
  const checks = ordered.filter((row) => row.check);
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
    // Every request authenticates first, including the follow-up lane reads.
    if (/from `sessions`/.test(query)) return sessionReply();
    queries.push(query);
    if (/from `raw_entries`/.test(query)) {
      if (/count\(/.test(query))
        return reply(
          [
            [
              ordered.length,
              ordered.reduce((sum, row) => sum + (row.netKg ?? 0), 0),
              ordered.filter((row) => row.netKg === null).length,
              ordered.length ? 1 : 0,
            ],
          ],
          ["total", "knownKg", "unweighedCount", "supplierCount"],
        );
      // Honour the batch limit and the keyset bound the scan sends, so a lane
      // that needs more than one batch really continues from where it stopped.
      const limit = Number(/limit (\d+)/i.exec(query)?.[1] ?? ordered.length);
      const after = laneAfter(query);
      const batch = after
        ? ordered.filter((row) => compareAsc(row, after) > 0)
        : ordered;
      return tableReply(query, batch.slice(0, limit).map(entrySource));
    }
    if (/from `raw_stock_evidence`/.test(query))
      return tableReply(query, checks.map(checkSource));
    // The other Home lanes only need to answer: this file reads Factory stock.
    if (/from `job_sends`/.test(query))
      return /count\(/.test(query)
        ? reply([[0, 0]], ["count", "x"])
        : reply([], []);
    if (/from `worker_arrivals`/.test(query))
      return /count\(/.test(query) ? reply([[0]], ["count"]) : reply([], []);
    if (/from `orders`/.test(query))
      return /count\(/.test(query) ? reply([[0]], ["count"]) : reply([], []);
    throw new Error(`unexpected query: ${query}`);
  }) as unknown as typeof fetch);
  return queries;
}

function overview(query: string) {
  return app.request(
    `/api/overview?company=${company}${query}`,
    { headers },
    databaseEnv,
  );
}

const finished = entry({
  id: "finished",
  date: "2026-11-01",
  netKg: 100,
  allocatedKg: 100,
  allMaterialMoved: 1,
});

describe("overview Factory stock lane", () => {
  test("keeps a receipt whose corrected weight sits below what already moved", async () => {
    // 100 kg corrected to 80 kg after 90 kg moved: the paper balance is
    // negative, so the receipt still needs a physical check.
    const corrected = entry({
      id: "corrected",
      date: "2026-11-03",
      netKg: 80,
      allocatedKg: 90,
    });
    const queries = transport([finished, corrected]);
    const response = await overview("");
    expect(response.status).toBe(200);
    const body = (await response.json()) as OverviewResponse;
    expect(body.allowed.raw).toBe(true);
    expect(body.raw?.entries.map((item) => item.id)).toEqual(["corrected"]);
    expect(body.raw?.stock.corrected).toMatchObject({
      receiptRemainingKg: -10,
      availableKg: 0,
      requiresCheck: true,
    });
    expect(body.summary.raw).toEqual({
      total: 2,
      actionable: 1,
      knownKg: 180,
      unweighedCount: 0,
      supplierCount: 1,
    });
    expect(queries.some((query) => /raw_stock_evidence/.test(query))).toBe(
      true,
    );

    const lane = await overview("&lane=stock");
    const page = (await lane.json()) as OverviewLanePage;
    expect(page.count).toBe(1);
    expect(page.raw?.entries.map((item) => item.id)).toEqual(["corrected"]);
    expect(page.raw?.nextCursor).toBeNull();
  });

  test("drops a receipt a retained physical check already emptied", async () => {
    // Paper still reads 100 kg with 90 kg moved, but the last check found
    // nothing left, so Home must not offer it as available factory stock.
    const checkedEmpty = entry({
      id: "checked-empty",
      date: "2026-11-02",
      netKg: 100,
      allocatedKg: 90,
      stockRevision: 2,
      check: { remainingKg: 0, allocatedKgAtCheck: 90, stockRevision: 2 },
    });
    transport([finished, checkedEmpty]);
    const response = await overview("&lane=stock");
    expect(response.status).toBe(200);
    const page = (await response.json()) as OverviewLanePage;
    expect(page.count).toBe(0);
    expect(page.raw?.entries).toEqual([]);
    expect(page.raw?.nextCursor).toBeNull();
    expect(page.raw?.prevCursor).toBeNull();
  });

  test("pages match the actionable count and skip finished receipts", async () => {
    // One row past the lane batch, so the first page fills and a second page
    // has to continue exactly where the register left off.
    const open = Array.from({ length: 51 }, (_, index) =>
      entry({
        id: `open-${String(index).padStart(2, "0")}`,
        date: new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10),
        netKg: 100,
        allocatedKg: 10,
      }),
    );
    const emptied = entry({
      id: "mid-check",
      date: "2026-01-26",
      netKg: 100,
      allocatedKg: 90,
      stockRevision: 2,
      check: { remainingKg: 0, allocatedKgAtCheck: 90, stockRevision: 2 },
    });
    transport([...open, emptied, finished]);

    const first = (await (
      await overview("&lane=stock")
    ).json()) as OverviewLanePage;
    expect(first.count).toBe(51);
    expect(first.raw?.entries).toHaveLength(50);
    expect(first.raw?.nextCursor).not.toBeNull();
    expect(first.raw?.prevCursor).toBeNull();

    const cursor = encodeURIComponent(JSON.stringify(first.raw?.nextCursor));
    const second = (await (
      await overview(`&lane=stock&cursor=${cursor}`)
    ).json()) as OverviewLanePage;
    expect(second.count).toBe(51);
    expect(second.raw?.entries).toHaveLength(1);
    expect(second.raw?.nextCursor).toBeNull();
    expect(second.raw?.prevCursor).not.toBeNull();

    const ids = [
      ...(first.raw?.entries ?? []),
      ...(second.raw?.entries ?? []),
    ].map((item) => item.id);
    expect(ids).toEqual(open.map((row) => row.id).reverse());
    expect(ids).not.toContain("mid-check");
    expect(ids).not.toContain("finished");

    // Walking back returns the same page and the same count, so the reversed
    // scan cannot disagree with the register either.
    const back = encodeURIComponent(JSON.stringify(second.raw?.prevCursor));
    const again = (await (
      await overview(`&lane=stock&cursor=${back}`)
    ).json()) as OverviewLanePage;
    expect(again.count).toBe(51);
    expect(again.raw?.entries.map((item) => item.id)).toEqual(
      first.raw?.entries.map((item) => item.id),
    );
  });

  test("continues past one scan batch without losing the count", async () => {
    // 205 actionable receipts: the first scan batch stops at the 200th, so the
    // page only fills when the keyset continuation picks up the last five.
    const deep = Array.from({ length: 205 }, (_, index) =>
      entry({
        id: `deep-${String(index).padStart(3, "0")}`,
        date: new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10),
        netKg: 100,
        allocatedKg: 10,
      }),
    );
    const queries = transport(deep);

    const first = (await (
      await overview("&lane=stock")
    ).json()) as OverviewLanePage;
    expect(first.count).toBe(205);
    expect(first.raw?.entries.map((item) => item.id)).toEqual(
      deep
        .slice(155)
        .reverse()
        .map((row) => row.id),
    );
    expect(first.raw?.nextCursor).not.toBeNull();

    // The first request asked for a full batch and then continued from the
    // keyset bound of the last row it read, not from the start again.
    const scans = queries.filter(
      (query) => /from `raw_entries`/.test(query) && !/count\(/.test(query),
    );
    expect(scans.some((query) => /limit 200/i.test(query))).toBe(true);
    expect(
      scans.filter((query) => /`raw_entries`\.`date` > '/.test(query)),
    ).toHaveLength(1);

    const cursor = encodeURIComponent(JSON.stringify(first.raw?.nextCursor));
    const second = (await (
      await overview(`&lane=stock&cursor=${cursor}`)
    ).json()) as OverviewLanePage;
    expect(second.count).toBe(205);
    expect(second.raw?.entries.map((item) => item.id)).toEqual(
      deep
        .slice(105, 155)
        .reverse()
        .map((row) => row.id),
    );
    expect(second.raw?.nextCursor).not.toBeNull();
  });
});
