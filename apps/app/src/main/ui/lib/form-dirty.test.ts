import { describe, expect, test } from "bun:test";
import { isSnapshotDirty } from "./form-dirty";

describe("isSnapshotDirty", () => {
  test("reads scalar fields like the JSON comparison did", () => {
    const baseline = ["party-1", "2026-04-01", 3, true];
    expect(isSnapshotDirty(baseline, ["party-1", "2026-04-01", 3, true])).toBe(
      false,
    );
    expect(isSnapshotDirty(baseline, ["party-1", "2026-04-02", 3, true])).toBe(
      true,
    );
    expect(isSnapshotDirty(baseline, ["party-1", "2026-04-01"])).toBe(true);
  });

  test("a row edited and restored to its first values is clean again", () => {
    const baseline = [{ key: "a", grossKg: "10", cones: "4" }];
    const edited = [{ key: "a", grossKg: "11", cones: "4" }];
    const restored = [{ ...baseline[0], grossKg: "10" }];
    expect(isSnapshotDirty(baseline, edited)).toBe(true);
    expect(isSnapshotDirty(baseline, restored)).toBe(false);
  });

  test("untouched rows keep their identity and stay out of the compare", () => {
    const second = { key: "b", grossKg: "5" };
    const baseline = [{ key: "a", grossKg: "10" }, second];
    const current = [{ key: "a", grossKg: "12" }, second];
    expect(isSnapshotDirty(baseline, current)).toBe(true);
    expect(isSnapshotDirty(baseline, [baseline[0], second])).toBe(false);
  });

  test("nested measurements and link lists compare by value", () => {
    const baseline = [
      {
        measurements: { netText: "9", grossText: "10", tareText: "" },
        links: [{ sendId: "s1", net: "9" }],
      },
    ];
    const same = [
      {
        measurements: { netText: "9", grossText: "10", tareText: "" },
        links: [{ sendId: "s1", net: "9" }],
      },
    ];
    const changed = [
      {
        measurements: { netText: "8", grossText: "10", tareText: "" },
        links: [{ sendId: "s1", net: "9" }],
      },
    ];
    expect(isSnapshotDirty(baseline, same)).toBe(false);
    expect(isSnapshotDirty(baseline, changed)).toBe(true);
  });

  test("undefined object keys and array slots match JSON", () => {
    expect(isSnapshotDirty([{ a: 1 }], [{ a: 1, b: undefined }])).toBe(false);
    expect(isSnapshotDirty([[undefined]], [[null]])).toBe(false);
    expect(isSnapshotDirty([{ a: undefined }], [{}])).toBe(false);
    expect(isSnapshotDirty([{ a: 1 }], [{ a: undefined }])).toBe(true);
  });

  test("NaN and the infinities read as null, as JSON writes them", () => {
    expect(isSnapshotDirty([Number.NaN], [null])).toBe(false);
    expect(isSnapshotDirty([Number.NaN], [Number.NaN])).toBe(false);
    expect(isSnapshotDirty([Number.POSITIVE_INFINITY], [null])).toBe(false);
    expect(
      isSnapshotDirty([Number.POSITIVE_INFINITY], [Number.NEGATIVE_INFINITY]),
    ).toBe(false);
    expect(isSnapshotDirty([Number.NaN], [5])).toBe(true);
    expect(isSnapshotDirty([{ kg: Number.NaN }], [{ kg: null }])).toBe(false);
  });

  test("non-plain values compare by their JSON text", () => {
    const day = new Date("2026-04-01T00:00:00.000Z");
    const sameDay = new Date("2026-04-01T00:00:00.000Z");
    const otherDay = new Date("2026-04-02T00:00:00.000Z");
    expect(isSnapshotDirty([day], [sameDay])).toBe(false);
    expect(isSnapshotDirty([day], [otherDay])).toBe(true);
    expect(isSnapshotDirty([new Map([["a", 1]])], [new Map([["a", 1]])])).toBe(
      false,
    );
    class Row {
      grossKg = "10";
    }
    expect(isSnapshotDirty([new Row()], [{ grossKg: "10" }])).toBe(false);
    expect(isSnapshotDirty([new Row()], [{ grossKg: "11" }])).toBe(true);
  });

  test("sparse holes read as null and never hide a real value", () => {
    const sparse: unknown[] = [];
    sparse.length = 2;
    sparse[1] = 1;
    expect(isSnapshotDirty(sparse, [null, 1])).toBe(false);
    expect(isSnapshotDirty(sparse, [5, 1])).toBe(true);
    expect(isSnapshotDirty(sparse, [undefined, 1])).toBe(false);
  });

  test("object key order does not count as a change", () => {
    expect(isSnapshotDirty([{ a: 1, b: 2 }], [{ b: 2, a: 1 }])).toBe(false);
  });

  test("an added or removed row is dirty", () => {
    const baseline = [{ key: "a" }];
    expect(isSnapshotDirty(baseline, [{ key: "a" }, { key: "b" }])).toBe(true);
    expect(isSnapshotDirty(baseline, [])).toBe(true);
  });
});
