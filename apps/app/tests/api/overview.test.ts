import { afterEach, describe, expect, test, mock, spyOn } from "bun:test";
import type {
  OverviewLanePage,
  OverviewResponse,
} from "@kataria-syntex/shared/overview";
import { app } from "../../src/server/index";
import type { Env } from "../../src/server/env";
import { APP_VERSION } from "../../src/server/lib/app-version";
import {
  fixtureWorkRoleId,
  fixtureWorkRoleRow,
} from "../../src/server/db/auth-fixture";
import {
  isRawLaneActionable,
  rawLaneStockSummary,
} from "../../src/server/modules/overview";
import { resolveBatchRawStockSummary } from "../../src/server/modules/raw-stock";

// The Factory stock lane reads the same physical-check evidence as the
// register: paper columns alone would hide a receipt whose corrected weight
// now sits below what moved, and would keep showing one a check already
// emptied. The filter runs in SQL, so these fixtures mirror it and compare the
// mirror with the shared resolver on every row they serve.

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

type Check = {
  remainingKg: number;
  allocatedKgAtCheck: number;
  stockRevision: number;
};

type Entry = {
  id: string;
  date: string;
  createdAt: string;
  netKg: number | null;
  allocatedKg: number;
  allMaterialMoved: 0 | 1;
  quantityReviewRequired: 0 | 1;
  stockRevision: number;
  check?: Check;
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

/** A position in the register order the lane pages by. */
type Key = Pick<Entry, "date" | "createdAt" | "id">;

/** Register order: date, then createdAt, with the id descending. */
function compareAsc(a: Key, b: Key): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  if (a.id === b.id) return 0;
  return a.id > b.id ? -1 : 1;
}

/** Whole grams, as the lane filter and the shared resolver both compare. */
function grams(kg: number): number {
  return Math.round(kg * 1000);
}

/**
 * Mirror of `rawLaneActionable` in `src/server/modules/overview.ts`: the same
 * branches, the same guards and the same gram rounding, so the fake database
 * answers the query the way TiDB would. The parity test below holds it to the
 * shared resolver.
 */
function laneActionable(row: Entry): boolean {
  const allocatedGrams = grams(row.allocatedKg);
  const check = row.check;
  // A check newer than the receipt revision is supplied but invalid.
  if (check && check.stockRevision > row.stockRevision) return true;
  if (allocatedGrams < 0) return true;
  if (check && check.stockRevision <= row.stockRevision) {
    const delta = allocatedGrams - grams(check.allocatedKgAtCheck);
    const remaining = grams(check.remainingKg);
    if (delta < 0) return true;
    if (delta > remaining) return true;
    if (
      row.quantityReviewRequired !== 0 &&
      check.stockRevision !== row.stockRevision
    )
      return true;
    return row.allMaterialMoved === 0 && delta < remaining;
  }
  // Without a check: a review flag, then an unknown weight, then the paper
  // balance.
  if (row.quantityReviewRequired !== 0) return true;
  if (row.netKg === null) return row.allMaterialMoved === 0;
  const paperBalance = grams(row.netKg) - allocatedGrams;
  if (paperBalance < 0) return true;
  return row.allMaterialMoved === 0 && paperBalance > 0;
}

/** The shared resolver's answer for the same row: the source of truth. */
function resolvedStock(row: Entry) {
  return resolveBatchRawStockSummary(
    {
      stockRevision: row.stockRevision,
      kg: row.netKg,
      allocatedKg: row.allocatedKg,
      allMaterialMoved: row.allMaterialMoved,
      quantityReviewRequired: row.quantityReviewRequired,
    },
    row.check ? checkSnapshot(row) : null,
  );
}

function resolvedActionable(row: Entry): boolean {
  return isRawLaneActionable(resolvedStock(row));
}

function checkSnapshot(row: Entry) {
  if (!row.check) throw new Error("invalid_fixture");
  return {
    id: `check-${row.id}`,
    remainingKg: row.check.remainingKg,
    allocatedKgAtCheck: row.check.allocatedKgAtCheck,
    stockRevision: row.check.stockRevision,
    userId: "user-id",
    at: `${row.date}T05:00:00.000Z`,
  };
}

/** What the lane page actually ships for the row. */
function laneStock(row: Entry) {
  return rawLaneStockSummary(
    {
      stockRevision: row.stockRevision,
      kg: row.netKg,
      allocatedKg: row.allocatedKg,
      allMaterialMoved: row.allMaterialMoved,
      quantityReviewRequired: row.quantityReviewRequired,
    },
    row.check ? checkSnapshot(row) : null,
  );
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

/** One receipt as the lane query reads it, with its latest physical check. */
function laneSource(row: Entry): Source {
  const check = row.check;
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
    lane_check: check
      ? {
          id: `check-${row.id}`,
          batch_id: `batch-${row.id}`,
          stock_revision: check.stockRevision,
          user_id: "user-id",
          at: `${row.date}T05:00:00.000Z`,
          evidence: JSON.stringify({
            kind: "physical_check",
            remainingKg: check.remainingKg,
            allocatedKgAtCheck: check.allocatedKgAtCheck,
          }),
        }
      : {},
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

/**
 * The keyset bound the lane appends for a cursor, read back from the SQL the
 * driver inlines its values into. All three keys travel together, because the
 * register order needs the date before it can compare the rest.
 */
function laneCursor(query: string, descending: boolean): Key | null {
  const value = (pattern: RegExp) => pattern.exec(query)?.[1];
  const bound = descending
    ? {
        date: value(/`raw_entries`\.`date` < '([^']*)'/),
        createdAt: value(/`raw_entries`\.`created_at` < '([^']*)'/),
        id: value(/`raw_entries`\.`id` > '([^']*)'/),
      }
    : {
        date: value(/`raw_entries`\.`date` > '([^']*)'/),
        createdAt: value(/`raw_entries`\.`created_at` > '([^']*)'/),
        id: value(/`raw_entries`\.`id` < '([^']*)'/),
      };
  return bound.date && bound.createdAt && bound.id
    ? { date: bound.date, createdAt: bound.createdAt, id: bound.id }
    : null;
}

/**
 * Answer one lane page the way TiDB would: filter the actionable receipts,
 * keep the keyset range the cursor names, order and cut the page. The page
 * reads outwards from the cursor, so the next page arrives newest first and the
 * previous page arrives oldest first.
 */
function lanePage(actionable: readonly Entry[], query: string): Response {
  const limit = Number(/limit (\d+)/i.exec(query)?.[1] ?? actionable.length);
  const descending = /order by `raw_entries`\.`date` desc/i.test(query);
  const cursor = laneCursor(query, descending);
  const inRange = cursor
    ? actionable.filter((row) =>
        descending ? compareAsc(row, cursor) < 0 : compareAsc(row, cursor) > 0,
      )
    : actionable;
  const page = descending
    ? inRange.slice(-limit).reverse()
    : inRange.slice(0, limit);
  return tableReply(query, page.map(laneSource));
}

function transport(entries: readonly Entry[]) {
  const ordered = [...entries].sort(compareAsc);
  // Every row the fake serves must keep the filter and the shared resolver in
  // agreement, so a drifted clause fails instead of quietly changing a page.
  for (const row of ordered) {
    if (laneActionable(row) !== resolvedActionable(row))
      throw new Error(`lane filter disagrees with the resolver: ${row.id}`);
  }
  const actionable = ordered.filter(laneActionable);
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
      if (/round\(coalesce/.test(query))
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
      const selected = /^select (.+?) from /i.exec(query)?.[1]?.trim();
      // The count is one grouped query, not a scan of the whole register.
      if (selected === "count(*)")
        return reply([[actionable.length]], ["count"]);
      return lanePage(actionable, query);
    }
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
    expect(queries.some((query) => /lane_check/.test(query))).toBe(true);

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
    // read cannot disagree with the register either.
    const back = encodeURIComponent(JSON.stringify(second.raw?.prevCursor));
    const again = (await (
      await overview(`&lane=stock&cursor=${back}`)
    ).json()) as OverviewLanePage;
    expect(again.count).toBe(51);
    expect(again.raw?.entries.map((item) => item.id)).toEqual(
      first.raw?.entries.map((item) => item.id),
    );
  });

  test("counts 205 actionable receipts in one query and pages by keyset", async () => {
    // 205 actionable receipts: the count is a single grouped query, and each
    // page asks for one row past the batch to learn whether more follow.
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

    // One count query and one page query serve the whole request: no 200-row
    // scan batch and no follow-up evidence read.
    const counts = queries.filter(
      (query) =>
        /from `raw_entries`/.test(query) &&
        /^select count\(\*\) from/i.test(query),
    );
    expect(counts).toHaveLength(1);
    const scans = queries.filter(
      (query) => /from `raw_entries`/.test(query) && /limit \d+/i.test(query),
    );
    expect(scans).toHaveLength(1);
    expect(scans[0]).toContain("limit 51");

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

describe("overview Factory stock filter parity", () => {
  // Every branch of the shared resolver, so the SQL filter and the resolver
  // cannot drift apart on an edge case the pages above never reach.
  const cases: Array<[string, Entry, boolean]> = [
    [
      "paper balance left",
      entry({ id: "a", date: "2026-01-01", netKg: 100, allocatedKg: 40 }),
      true,
    ],
    [
      "paper balance emptied",
      entry({ id: "b", date: "2026-01-01", netKg: 100, allocatedKg: 100 }),
      false,
    ],
    [
      "paper balance past the receipt",
      entry({ id: "c", date: "2026-01-01", netKg: 80, allocatedKg: 90 }),
      true,
    ],
    [
      "unknown weight",
      entry({ id: "e", date: "2026-01-01", netKg: null, allocatedKg: 0 }),
      true,
    ],
    [
      "unknown weight closed",
      entry({
        id: "f",
        date: "2026-01-01",
        netKg: null,
        allocatedKg: 0,
        allMaterialMoved: 1,
      }),
      false,
    ],
    [
      "review flag without a check",
      entry({
        id: "g",
        date: "2026-01-01",
        netKg: 100,
        allocatedKg: 100,
        quantityReviewRequired: 1,
      }),
      true,
    ],
    [
      "everything moved",
      entry({
        id: "h",
        date: "2026-01-01",
        netKg: 100,
        allocatedKg: 100,
        allMaterialMoved: 1,
      }),
      false,
    ],
    [
      "check still holds stock",
      entry({
        id: "i",
        date: "2026-01-01",
        netKg: 100,
        allocatedKg: 40,
        stockRevision: 2,
        check: { remainingKg: 30, allocatedKgAtCheck: 40, stockRevision: 2 },
      }),
      true,
    ],
    [
      "check used up by later moves",
      entry({
        id: "j",
        date: "2026-01-01",
        netKg: 100,
        allocatedKg: 70,
        stockRevision: 2,
        check: { remainingKg: 30, allocatedKgAtCheck: 40, stockRevision: 2 },
      }),
      false,
    ],
    [
      "check remainder exactly used",
      entry({
        id: "k",
        date: "2026-01-01",
        netKg: 100,
        allocatedKg: 60,
        stockRevision: 2,
        check: { remainingKg: 20, allocatedKgAtCheck: 40, stockRevision: 2 },
      }),
      false,
    ],
    [
      "check overtaken by a release",
      entry({
        id: "l",
        date: "2026-01-01",
        netKg: 100,
        allocatedKg: 30,
        stockRevision: 2,
        check: { remainingKg: 30, allocatedKgAtCheck: 40, stockRevision: 2 },
      }),
      true,
    ],
    [
      "check older than a review flag",
      entry({
        id: "m",
        date: "2026-01-01",
        netKg: 100,
        allocatedKg: 40,
        stockRevision: 3,
        quantityReviewRequired: 1,
        check: { remainingKg: 30, allocatedKgAtCheck: 40, stockRevision: 2 },
      }),
      true,
    ],
    [
      "check newer than the receipt",
      entry({
        id: "n",
        date: "2026-01-01",
        netKg: 100,
        allocatedKg: 100,
        stockRevision: 2,
        allMaterialMoved: 1,
        check: { remainingKg: 0, allocatedKgAtCheck: 100, stockRevision: 3 },
      }),
      true,
    ],
    [
      "check emptied by a completed move",
      entry({
        id: "o",
        date: "2026-01-01",
        netKg: 100,
        allocatedKg: 90,
        stockRevision: 2,
        allMaterialMoved: 1,
        check: { remainingKg: 0, allocatedKgAtCheck: 90, stockRevision: 2 },
      }),
      false,
    ],
    [
      "unweighed receipt one gram short",
      entry({
        id: "q",
        date: "2026-01-01",
        netKg: 12.345,
        allocatedKg: 12.344,
      }),
      true,
    ],
  ];

  for (const [name, row, expected] of cases) {
    test(`agrees on ${name}`, () => {
      expect(resolvedActionable(row)).toBe(expected);
      expect(laneActionable(row)).toBe(expected);
    });
  }

  test("shapes a negative allocation the summary schema refuses", () => {
    // A negative allocation cannot pass the summary schema, so the lane shapes
    // it as needing a check with nothing available, and leaves the paper
    // remainder unknown instead of shipping the whole page as a 500.
    const negative = entry({
      id: "negative",
      date: "2026-01-01",
      netKg: 100,
      allocatedKg: -1,
    });
    expect(laneActionable(negative)).toBe(true);
    expect(() => resolvedActionable(negative)).toThrow();
    const shaped = laneStock(negative);
    expect(shaped).toMatchObject({
      allocatedKg: 0,
      availableKg: 0,
      receiptRemainingKg: null,
      requiresCheck: true,
      differenceKg: null,
    });
    expect(isRawLaneActionable(shaped)).toBe(true);
  });

  test("keeps a sub-gram negative allocation actionable and shaped", () => {
    // Rounding to whole grams reads this as zero, and the register then treats
    // the receipt as untouched paper stock: actionable, and still unshapeable by
    // the resolver because the column itself is negative.
    const tiny = entry({
      id: "tiny-negative",
      date: "2026-01-01",
      netKg: 100,
      allocatedKg: -0.0005,
    });
    expect(laneActionable(tiny)).toBe(true);
    expect(() => resolvedActionable(tiny)).toThrow();
    expect(laneStock(tiny)).toMatchObject({
      allocatedKg: 0,
      requiresCheck: true,
    });
  });

  test("shapes a negative allocation without a check newer than the receipt", () => {
    // The shaped row must report the same check the shared resolver reports:
    // a check from a later edit is absent, never the newest one stored.
    const negative = entry({
      id: "negative-check",
      date: "2026-01-01",
      netKg: 100,
      allocatedKg: -1,
      stockRevision: 2,
      check: { remainingKg: 0, allocatedKgAtCheck: 100, stockRevision: 3 },
    });
    expect(laneStock(negative)).toMatchObject({
      allocatedKg: 0,
      requiresCheck: true,
      latestCheck: null,
    });
  });

  test("keeps a check newer than the receipt supplied but invalid", () => {
    // Handing the shared resolver a pre-nulled check reads the newer check as
    // absent rather than supplied but invalid, so the paper balance answers
    // instead and the page ships a receipt the lane filter keeps: actionable,
    // with nothing available and a check pending.
    const older = entry({
      id: "newer-check",
      date: "2026-01-01",
      netKg: 100,
      allocatedKg: 40,
      stockRevision: 2,
      check: { remainingKg: 30, allocatedKgAtCheck: 40, stockRevision: 3 },
    });
    const shaped = laneStock(older);
    expect(shaped).toMatchObject({
      availableKg: 0,
      requiresCheck: true,
      latestCheck: null,
    });
    expect(shaped).toEqual(resolvedStock(older));
    expect(isRawLaneActionable(shaped)).toBe(true);
    expect(laneActionable(older)).toBe(true);
  });
});
