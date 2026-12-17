import { expect, test } from "bun:test";
import type { RecycleItem } from "@kataria-syntex/shared";
import { selectRecycleItems } from "./registers";

const now = new Date(2026, 9, 28, 12);
const ids = (rows: { id: string }[]) => rows.map((row) => row.id);

function binned(id: string, days: number): RecycleItem {
  const purge = new Date(now);
  purge.setDate(purge.getDate() + days);
  return {
    id,
    entity: "order",
    title: "ORD-1 · Shreeji",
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

test("retained items without a deadline sort after dated records", () => {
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
