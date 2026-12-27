import { describe, expect, test } from "bun:test";
import {
  completeSortOptions,
  keepRegisterRead,
  oppositeSortLabel,
  sameRegisterRows,
  SORT_LABEL_PAIRS,
} from "./register-controls";

/**
 * The keepers behind every register read: a refresh that repeats what is
 * already on screen keeps the previous array, so the mounted virtual window,
 * the derive maps and every row's props keep their identity. A real change has
 * to reach the rows, including a value that carries no enumerable keys.
 */

type Row = {
  id: string;
  lotNo: string;
  netKg: number;
  receivedOn?: Date | null;
};

const row = (id: string, netKg: number, lotNo = `LOT-${id}`): Row => ({
  id,
  lotNo,
  netKg,
});

const rows = (): Row[] => [row("a", 10), row("b", 20)];

describe("sameRegisterRows", () => {
  test("an identical array keeps its identity", () => {
    const before = rows();
    expect(sameRegisterRows(before, before)).toBe(true);
  });

  test("a read that repeats every field is equal", () => {
    expect(sameRegisterRows(rows(), rows())).toBe(true);
  });

  test("a changed field is not equal", () => {
    const after = rows();
    const second = after[1];
    if (!second) throw new Error("The fixture needs two rows.");
    second.netKg = 21;
    expect(sameRegisterRows(rows(), after)).toBe(false);
  });

  test("a changed length, order or id is not equal", () => {
    expect(sameRegisterRows(rows(), [row("a", 10)])).toBe(false);
    expect(sameRegisterRows(rows(), [...rows()].reverse())).toBe(false);
    expect(sameRegisterRows(rows(), [row("a", 10), row("c", 20)])).toBe(false);
  });

  test("a null read is a change, and two nulls are equal", () => {
    expect(sameRegisterRows<Row>(null, null)).toBe(true);
    expect(sameRegisterRows(null, rows())).toBe(false);
    expect(sameRegisterRows(rows(), null)).toBe(false);
  });

  test("a changed key order with the same fields stays equal", () => {
    const before = { id: "a", lotNo: "LOT-a", netKg: 10 };
    const after = { netKg: 10, id: "a", lotNo: "LOT-a" };
    expect(sameRegisterRows([before], [after])).toBe(true);
  });

  test("a changed Date field is not equal", () => {
    const before = [{ ...row("a", 10), receivedOn: new Date("2026-10-28") }];
    const same = [{ ...row("a", 10), receivedOn: new Date("2026-10-28") }];
    const changed = [{ ...row("a", 10), receivedOn: new Date("2026-10-29") }];
    // Two dates carrying the same instant are still two values, and a row that
    // renders one has to be told when it changed.
    expect(sameRegisterRows(before, same)).toBe(false);
    expect(sameRegisterRows(before, changed)).toBe(false);
    expect(sameRegisterRows(before, before)).toBe(true);
  });

  test("a changed symbol-keyed value is not equal", () => {
    const key = Symbol("revision");
    const before = [{ ...row("a", 10), [key]: 1 }];
    const after = [{ ...row("a", 10), [key]: 2 }];
    expect(sameRegisterRows(before, after)).toBe(false);
  });

  test("a changed Map value is not equal", () => {
    const before = [{ ...row("a", 10), stock: new Map([["a", 1]]) }];
    const after = [{ ...row("a", 10), stock: new Map([["a", 2]]) }];
    expect(sameRegisterRows(before, after)).toBe(false);
  });
});

describe("keepRegisterRead", () => {
  test("an equal read keeps the previous array", () => {
    const kept = rows();
    expect(keepRegisterRead(kept, rows(), sameRegisterRows)).toBe(kept);
  });

  test("a changed field gives the new array", () => {
    const kept = rows();
    const next = [row("a", 10), row("b", 21)];
    expect(keepRegisterRead(kept, next, sameRegisterRows)).toBe(next);
  });

  test("the first read of any value is kept as it is", () => {
    const first = rows();
    expect(keepRegisterRead<Row[] | null>(null, first, sameRegisterRows)).toBe(
      first,
    );
  });
});

describe("register sort options", () => {
  test("a declared direction always brings its opposite along", () => {
    expect(oppositeSortLabel("No direction here")).toBeNull();

    const completed = completeSortOptions([
      { label: "Date: newest first", sort: { key: "date", direction: "desc" } },
      { label: "Party: A to Z", sort: { key: "party", direction: "asc" } },
    ]);
    // One entry per direction, each opposite directly after its sibling, so the
    // picker reads as pairs and the default stays first.
    expect(completed.map((option) => option.label)).toEqual([
      "Date: newest first",
      "Date: oldest first",
      "Party: A to Z",
      "Party: Z to A",
    ]);
    // A declaration that already states both directions is never repeated.
    expect(
      completeSortOptions([
        {
          label: "Date: newest first",
          sort: { key: "date", direction: "desc" },
        },
        {
          label: "Date: oldest first",
          sort: { key: "date", direction: "asc" },
        },
      ]).length,
    ).toBe(2);
  });

  test("one label closes one direction pair", () => {
    // A label's opposite is read from its ending, so a word that closes two
    // pairs would silently steal the other pair's opposite.
    const labels = SORT_LABEL_PAIRS.flat();
    expect(new Set(labels).size).toBe(labels.length);
    for (const [first, second] of SORT_LABEL_PAIRS) {
      expect(oppositeSortLabel(`Field: ${first}`)).toBe(`Field: ${second}`);
      expect(oppositeSortLabel(`Field: ${second}`)).toBe(`Field: ${first}`);
    }
  });
});
