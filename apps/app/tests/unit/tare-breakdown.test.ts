import { describe, expect, test } from "bun:test";
import {
  boxNetKg,
  challanRowWeights,
  tareBreakdown,
} from "@kataria-syntex/shared/challan-core";
import {
  computeLotTotals,
  jobWorkTotals,
} from "@kataria-syntex/shared/flow-core";
import type { TareItemSnapshot } from "@kataria-syntex/shared/tare-item";
import {
  computeBoxMetrics,
  packingTareError,
  packingTareToSave,
  patchTareSkips,
  sumBoxMetrics,
} from "@/ui/lib/weight-field";

const tube: TareItemSnapshot = {
  id: "tube-1",
  label: "Paper tube",
  weightKg: 0.1,
  appliesTo: "cone",
  oneTime: false,
};
const carton: TareItemSnapshot = {
  id: "carton-1",
  label: "Carton",
  weightKg: 0.35,
  appliesTo: "row",
  oneTime: false,
};
const tareItems = [tube, carton];

describe("total tare", () => {
  test("adds packing tare, per-cone items and per-row items", () => {
    const row = {
      cones: "10",
      grossKg: "15",
      packingTareKg: "0.05",
      skipTareIds: [],
    };
    expect(tareBreakdown(row, tareItems)).toEqual({
      cones: 10,
      grossKg: 15,
      packingTareKg: 0.05,
      items: [
        {
          id: "tube-1",
          label: "Paper tube",
          weightKg: 0.1,
          appliesTo: "cone",
          skipped: false,
          totalKg: 1,
        },
        {
          id: "carton-1",
          label: "Carton",
          weightKg: 0.35,
          appliesTo: "row",
          skipped: false,
          totalKg: 0.35,
        },
      ],
      itemsKg: 1.35,
      lessKg: 1.4,
      netKg: 13.6,
    });
    expect(challanRowWeights(row, tareItems)).toEqual({
      grossKg: 15,
      lessKg: 1.4,
      netKg: 13.6,
    });
  });

  test("an item left out of a row deducts nothing there", () => {
    const row = {
      cones: "10",
      grossKg: "15",
      packingTareKg: "",
      skipTareIds: ["carton-1"],
    };
    const breakdown = tareBreakdown(row, tareItems);
    expect(
      breakdown.items.map(({ skipped, totalKg }) => [skipped, totalKg]),
    ).toEqual([
      [false, 1],
      [true, 0],
    ]);
    expect(breakdown.lessKg).toBe(1);
    expect(breakdown.netKg).toBe(14);
  });

  test("a one-time weight counts like any other item", () => {
    const once: TareItemSnapshot = {
      id: "once",
      label: "One-time weight",
      weightKg: 0.02,
      appliesTo: "cone",
      oneTime: true,
    };
    expect(tareBreakdown({ cones: "50", grossKg: "60" }, [once]).lessKg).toBe(
      1,
    );
  });

  test("a row with no cones takes per-row items only", () => {
    for (const cones of ["", "0"]) {
      const breakdown = tareBreakdown({ cones, grossKg: "10" }, tareItems);
      expect(breakdown.items.map((item) => item.totalKg)).toEqual([0, 0.35]);
      expect(breakdown.netKg).toBe(9.65);
    }
  });

  test("nothing chosen and nothing typed leaves net at gross", () => {
    expect(
      challanRowWeights({ cones: "10", grossKg: "12.345", packingTareKg: "" }),
    ).toEqual({ grossKg: 12.345, lessKg: 0, netKg: 12.345 });
  });

  test("a box that is not weighed has no net", () => {
    expect(boxNetKg({ cones: "10", grossKg: "" }, tareItems)).toBeNull();
    expect(boxNetKg({ cones: "10", grossKg: "15" }, tareItems)).toBe(13.65);
  });

  test("job work lots and records deduct the same way", () => {
    const boxes = [
      { cones: "10", grossKg: "15", packingTareKg: "0.05", skipTareIds: [] },
      {
        cones: "20",
        grossKg: "25",
        packingTareKg: "",
        skipTareIds: ["tube-1"],
      },
      { cones: "5", grossKg: "", packingTareKg: "", skipTareIds: [] },
    ];
    expect(computeLotTotals(boxes, tareItems)).toEqual({
      sentCones: 35,
      sentKg: 38.25,
    });
    expect(jobWorkTotals([{ boxes }], tareItems)).toEqual({
      totalLots: 1,
      totalBoxes: 3,
      totalCones: 35,
      totalGrossKg: 40,
      totalLessKg: 1.75,
      totalNetKg: 38.25,
    });
  });
});

describe("weights while typing", () => {
  const box = (over: Partial<Parameters<typeof computeBoxMetrics>[0]>) => ({
    cones: "10",
    grossKg: "15",
    packingTareKg: "0.05",
    skipTareIds: [] as string[],
    ...over,
  });

  test("totals split packing tare from tare items", () => {
    const rows = [box({}), box({ grossKg: "" })].map((row) =>
      computeBoxMetrics(row, tareItems),
    );
    expect(sumBoxMetrics(rows)).toEqual({
      boxes: 2,
      cones: 20,
      grossKg: 15,
      packingTareKg: 0.05,
      itemsKg: 1.35,
      netKg: 13.6,
      hasNegativeNet: false,
    });
  });

  test("flags a box whose tare is above its gross", () => {
    const row = computeBoxMetrics(box({ grossKg: "1" }), tareItems);
    expect(row.negativeNet).toBe(true);
    expect(sumBoxMetrics([row]).hasNegativeNet).toBe(true);
  });

  test("checks and saves packing tare", () => {
    expect(packingTareError("")).toBeUndefined();
    expect(packingTareError("0.5")).toBeUndefined();
    expect(packingTareError("-1")).toBeTruthy();
    expect(packingTareError("0.12345")).toBeTruthy();
    expect(packingTareToSave(" ")).toBe("");
    expect(packingTareToSave("0.50")).toBe("0.5");
  });

  test("leaves an item out of chosen rows and forgets removed items", () => {
    const rows = [
      { key: "a", skipTareIds: [] as string[] },
      { key: "b", skipTareIds: ["tube-1"] },
    ];
    const skipped = patchTareSkips(rows, {
      itemId: "carton-1",
      rowKeys: ["b"],
      skip: true,
    });
    expect(skipped.map((row) => row.skipTareIds)).toEqual([
      [],
      ["tube-1", "carton-1"],
    ]);
    expect(
      patchTareSkips(skipped, {
        itemId: "tube-1",
        rowKeys: ["b"],
        skip: false,
      })[1]?.skipTareIds,
    ).toEqual(["carton-1"]);
    expect(patchTareSkips(skipped, { keep: [tube] })[1]?.skipTareIds).toEqual([
      "tube-1",
    ]);
  });
});
