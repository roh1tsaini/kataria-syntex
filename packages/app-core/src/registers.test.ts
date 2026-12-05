import { expect, test } from "bun:test";
import type { RawEntry, RecycleItem } from "@kataria-syntex/shared";
import {
  selectRawEntries,
  selectRecycleItems,
  type RawEntryFilters,
  type RegisterSort,
  type RawEntrySortKey,
} from "./registers";

const now = new Date(2026, 9, 28, 12);
const filters: RawEntryFilters = {
  supplierId: "",
  ownerId: "",
  denier: "",
  period: "all",
};
const newest: RegisterSort<RawEntrySortKey> = {
  key: "date",
  direction: "desc",
};
function receipt(id: string, changes: Partial<RawEntry> = {}): RawEntry {
  return {
    id,
    entryKind: "receipt",
    date: "2026-10-28",
    supplierId: "supplier-1",
    supplierName: "Shreeji Yarns",
    ownerId: "company-1",
    ownerType: "company",
    ownerName: "Kataria Syntex",
    lotNo: null,
    netKg: 100,
    grossKg: null,
    tareKg: null,
    bags: null,
    eachBagKg: null,
    cones: null,
    boxes: null,
    notes: null,
    denier: null,
    doNo: null,
    challanNo: null,
    invoiceNo: null,
    creditNoteWithStock: false,
    createdAt: "2026-10-28T06:30:00.000Z",
    ...changes,
  };
}
const ids = (rows: { id: string }[]) => rows.map((row) => row.id);

test("unknown weights stay separate from numeric weight sorting in both directions", () => {
  const entries = [
    receipt("unknown", { netKg: null }),
    receipt("small", { netKg: 1 }),
    receipt("large", { netKg: 10 }),
  ];
  expect(
    ids(
      selectRawEntries(entries, "", filters, {
        key: "netKg",
        direction: "asc",
      }),
    ),
  ).toEqual(["small", "large", "unknown"]);
  expect(
    ids(
      selectRawEntries(entries, "", filters, {
        key: "netKg",
        direction: "desc",
      }),
    ),
  ).toEqual(["large", "small", "unknown"]);
});

test("search combines case-insensitive words across record fields with all filters", () => {
  const entries = [
    receipt("match", { lotNo: "KS-10", denier: "150/48" }),
    receipt("other-supplier", {
      supplierId: "supplier-2",
      lotNo: "KS-10",
      denier: "150/48",
    }),
    receipt("other-owner", {
      ownerId: "party-1",
      lotNo: "KS-10",
      denier: "150/48",
    }),
    receipt("other-denier", { lotNo: "KS-10", denier: "75/36" }),
    receipt("old", { lotNo: "KS-10", denier: "150/48", date: "2026-10-01" }),
  ];
  expect(
    ids(
      selectRawEntries(
        entries,
        "  SHREEJI   ks-10 syntex  ",
        {
          supplierId: "supplier-1",
          ownerId: "company-1",
          denier: "150/48",
          period: "week",
        },
        newest,
        now,
      ),
    ),
  ).toEqual(["match"]);
  expect(
    selectRawEntries(entries, "no such challan", filters, newest, now),
  ).toEqual([]);
  expect(selectRawEntries(entries, "   ", filters, newest, now)).toHaveLength(
    entries.length,
  );
});

test("senderless receipts remain searchable by notes and sort after named senders", () => {
  const entries = [
    receipt("named"),
    receipt("senderless", {
      supplierId: null,
      supplierName: null,
      notes: "Printed box reference 06-26",
    }),
  ];
  expect(ids(selectRawEntries(entries, "06-26", filters, newest, now))).toEqual(
    ["senderless"],
  );
  expect(
    ids(
      selectRawEntries(
        entries,
        "",
        filters,
        { key: "supplierName", direction: "asc" },
        now,
      ),
    ),
  ).toEqual(["named", "senderless"]);
});

test("natural sorting keeps missing lots last in both directions without mutating data", () => {
  const entries = [
    receipt("missing"),
    receipt("ten", { lotNo: "KS-10" }),
    receipt("two", { lotNo: "KS-2" }),
  ];
  expect(
    ids(
      selectRawEntries(
        entries,
        "",
        filters,
        { key: "lotNo", direction: "asc" },
        now,
      ),
    ),
  ).toEqual(["two", "ten", "missing"]);
  expect(
    ids(
      selectRawEntries(
        entries,
        "",
        filters,
        { key: "lotNo", direction: "desc" },
        now,
      ),
    ),
  ).toEqual(["ten", "two", "missing"]);
  expect(ids(entries)).toEqual(["missing", "ten", "two"]);
});

test("weights sort numerically, including decimal values", () => {
  const entries = [
    receipt("big", { netKg: 1200 }),
    receipt("small", { netKg: 9.125 }),
    receipt("middle", { netKg: 80.5 }),
  ];
  expect(
    ids(
      selectRawEntries(
        entries,
        "",
        filters,
        { key: "netKg", direction: "asc" },
        now,
      ),
    ),
  ).toEqual(["small", "middle", "big"]);
  expect(
    ids(
      selectRawEntries(
        entries,
        "",
        filters,
        { key: "netKg", direction: "desc" },
        now,
      ),
    ),
  ).toEqual(["big", "middle", "small"]);
});

test("same-day receipts use creation time for deterministic ordering", () => {
  const entries = [
    receipt("earlier", { createdAt: "2026-10-28T05:00:00Z" }),
    receipt("later"),
  ];
  expect(ids(selectRawEntries(entries, "", filters, newest, now))).toEqual([
    "later",
    "earlier",
  ]);
});

test("date periods include their first calendar day and today, excluding future receipts", () => {
  const entries = [
    "2026-10-29",
    "2026-10-28",
    "2026-10-22",
    "2026-10-21",
    "2026-10-01",
    "2026-09-29",
    "2026-09-28",
  ].map((date) => receipt(date, { date }));
  const select = (period: RawEntryFilters["period"]) =>
    ids(selectRawEntries(entries, "", { ...filters, period }, newest, now));
  expect(select("today")).toEqual(["2026-10-28"]);
  expect(select("week")).toEqual(["2026-10-28", "2026-10-22"]);
  expect(select("month")).toEqual([
    "2026-10-28",
    "2026-10-22",
    "2026-10-21",
    "2026-10-01",
    "2026-09-29",
  ]);
  expect(select("this-month")).toEqual([
    "2026-10-28",
    "2026-10-22",
    "2026-10-21",
    "2026-10-01",
  ]);
});

test("date boundaries remain correct when the period crosses a year", () => {
  const entries = [
    receipt("inside", { date: "2025-12-28" }),
    receipt("outside", { date: "2025-12-27" }),
  ];
  expect(
    ids(
      selectRawEntries(
        entries,
        "",
        { ...filters, period: "week" },
        newest,
        new Date(2026, 0, 3, 1),
      ),
    ),
  ).toEqual(["inside"]);
});

function binned(id: string, days: number): RecycleItem {
  const purge = new Date(now);
  purge.setDate(purge.getDate() + days);
  return {
    id,
    entity: "raw_entry",
    title: "Shreeji · 120 kg",
    description: "Kataria Syntex · Lot KS-10",
    companyName: "Kataria Syntex",
    deletedAt: now.toISOString(),
    purgeAt: purge.toISOString(),
  };
}

test("bin search and deadline filters combine and include the seven-day boundary", () => {
  const items = [
    binned("later", 8),
    binned("boundary", 7),
    binned("soon", 1),
    binned("expired", -1),
  ];
  expect(
    ids(
      selectRecycleItems(
        items,
        "KATARIA  ks-10",
        { period: "today", deadline: "week" },
        { key: "purgeAt", direction: "asc" },
        now,
      ),
    ),
  ).toEqual(["soon", "boundary"]);
  expect(
    selectRecycleItems(
      items,
      "unmatched company",
      { period: "all", deadline: "all" },
      { key: "title", direction: "asc" },
      now,
    ),
  ).toEqual([]);
});

test("bin deletion periods use local calendar days rather than UTC date slices", () => {
  const localMidnight = new Date(2026, 9, 28, 0, 1);
  const item = {
    ...binned("midnight", 2),
    deletedAt: localMidnight.toISOString(),
  };
  expect(
    ids(
      selectRecycleItems(
        [item],
        "",
        { period: "today", deadline: "all" },
        { key: "deletedAt", direction: "desc" },
        now,
      ),
    ),
  ).toEqual(["midnight"]);
});

test("raw entry search matches DO no, invoice no, opening stock and credit note labels", () => {
  const entries = [
    receipt("regular", {
      doNo: "DO-412",
      invoiceNo: "INV-99",
      creditNoteWithStock: true,
    }),
    receipt("opening", {
      entryKind: "opening_stock",
      supplierId: null,
      supplierName: null,
    }),
  ];
  expect(ids(selectRawEntries(entries, "do-412", filters, newest))).toEqual([
    "regular",
  ]);
  expect(ids(selectRawEntries(entries, "inv-99", filters, newest))).toEqual([
    "regular",
  ]);
  expect(
    ids(selectRawEntries(entries, "credit note", filters, newest)),
  ).toEqual(["regular"]);
  expect(
    ids(selectRawEntries(entries, "opening stock", filters, newest)),
  ).toEqual(["opening"]);
});

test("missing optional fields never match the word undefined", () => {
  const entries = [
    receipt("sparse", {
      supplierName: undefined,
      ownerName: undefined,
      lotNo: undefined,
      notes: undefined,
      denier: undefined,
      doNo: undefined,
      challanNo: undefined,
      invoiceNo: undefined,
    }),
  ];
  expect(selectRawEntries(entries, "undefined", filters, newest)).toEqual([]);
  expect(selectRawEntries(entries, "kataria syntex", filters, newest)).toEqual(
    [],
  );
  expect(ids(selectRawEntries(entries, "", filters, newest))).toEqual([
    "sparse",
  ]);
});

test("every word matches one field and empty fields add no words", () => {
  const entries = [
    receipt("cross", { supplierName: "Shreeji Yarns", lotNo: "KS-10" }),
    receipt("blank", {
      supplierName: "",
      ownerName: "",
      lotNo: "",
      notes: "",
      denier: "",
      doNo: "",
      challanNo: "",
      invoiceNo: "",
    }),
  ];
  expect(
    ids(selectRawEntries(entries, "shreeji ks-10", filters, newest)),
  ).toEqual(["cross"]);
  expect(ids(selectRawEntries(entries, "ks-10", filters, newest))).toEqual([
    "cross",
  ]);
  // One word that no field holds rejects the row even when another word does.
  expect(selectRawEntries(entries, "shreeji missing", filters, newest)).toEqual(
    [],
  );
  // Empty fields contribute no words, so a blank row only survives no search.
  expect(ids(selectRawEntries(entries, "  ", filters, newest))).toEqual([
    "blank",
    "cross",
  ]);
});

test("retained stock evidence has no deadline and sorts after dated records", () => {
  const retained: RecycleItem = { ...binned("retained", 1), purgeAt: null };
  const items = [retained, binned("soon", 1), binned("later", 5)];
  for (const direction of ["asc", "desc"] as const) {
    const selected = selectRecycleItems(
      items,
      "",
      { period: "all", deadline: "all" },
      { key: "purgeAt", direction },
      now,
    );
    expect(selected.at(-1)?.id).toBe("retained");
  }
  expect(
    ids(
      selectRecycleItems(
        items,
        "",
        { period: "all", deadline: "week" },
        { key: "purgeAt", direction: "asc" },
        now,
      ),
    ),
  ).toEqual(["soon", "later"]);
});
