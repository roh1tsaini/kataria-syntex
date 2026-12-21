import { expect, test } from "bun:test";
import type { RecycleItem } from "@kataria-syntex/shared";
import {
  makeCustomRegisterPeriod,
  registerPeriodBounds,
  registerPeriodActive,
  registerPeriodParts,
  selectRecycleItems,
} from "./registers";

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

test("custom register ranges are inclusive and support open ends", () => {
  expect(registerPeriodActive(makeCustomRegisterPeriod("", ""))).toBe(false);
  expect(registerPeriodActive(makeCustomRegisterPeriod("2026-10-12", ""))).toBe(
    true,
  );
  const items = [
    { ...binned("older", 1), deletedAt: new Date(2026, 9, 10).toISOString() },
    { ...binned("start", 2), deletedAt: new Date(2026, 9, 12).toISOString() },
    { ...binned("end", 3), deletedAt: new Date(2026, 9, 20).toISOString() },
    { ...binned("newer", 4), deletedAt: new Date(2026, 9, 26).toISOString() },
  ];
  const custom = makeCustomRegisterPeriod("2026-10-12", "2026-10-20");
  expect(registerPeriodParts(custom)).toEqual({
    first: "2026-10-12",
    last: "2026-10-20",
  });
  expect(registerPeriodBounds(custom)).toEqual({
    first: "2026-10-12",
    last: "2026-10-20",
  });
  expect(
    ids(
      selectRecycleItems(
        items,
        "",
        { period: custom, deadline: "all" },
        { key: "deletedAt", direction: "asc" },
        now,
      ),
    ),
  ).toEqual(["start", "end"]);
  expect(
    ids(
      selectRecycleItems(
        items,
        "",
        {
          period: makeCustomRegisterPeriod("2026-10-20", ""),
          deadline: "all",
        },
        { key: "deletedAt", direction: "asc" },
        now,
      ),
    ),
  ).toEqual(["end", "newer"]);
  expect(
    ids(
      selectRecycleItems(
        items,
        "",
        {
          period: makeCustomRegisterPeriod("", "2026-10-12"),
          deadline: "all",
        },
        { key: "deletedAt", direction: "asc" },
        now,
      ),
    ),
  ).toEqual(["older", "start"]);
});
