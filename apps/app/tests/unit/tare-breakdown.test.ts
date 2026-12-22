import { describe, expect, test } from "bun:test";
import {
  challanRowWeights,
  challanTareBreakdown,
  packingBoxTareBreakdown,
  packingBoxWeights,
} from "@kataria-syntex/shared/packing-challan-core";

const tareItems = [
  {
    id: "tube-1",
    label: "Paper tube",
    weightKg: 0.1,
    appliesTo: "cone" as const,
  },
  {
    id: "carton-1",
    label: "Carton",
    weightKg: 0.35,
    appliesTo: "row" as const,
  },
];

describe("unified tare breakdown", () => {
  test("combines per-cone items, per-row items and the row base tare", () => {
    const row = {
      sourceBatchId: null,
      cones: "10",
      grossKg: "15",
      baseTareKg: "0.05",
      lessKg: null as string | null,
    };
    expect(challanRowWeights(row, tareItems)).toEqual({
      grossKg: 15,
      lessKg: 1.4,
      netKg: 13.6,
    });
    const breakdown = challanTareBreakdown(row, tareItems);
    expect(breakdown.mode).toBe("formula");
    expect(breakdown.items).toEqual([
      {
        id: "tube-1",
        label: "Paper tube",
        weightKg: 0.1,
        appliesTo: "cone",
        totalKg: 1,
      },
      {
        id: "carton-1",
        label: "Carton",
        weightKg: 0.35,
        appliesTo: "row",
        totalKg: 0.35,
      },
    ]);
    expect(breakdown.baseTareKg).toBe(0.05);
    expect(breakdown.formulaLessKg).toBe(1.4);
    expect(breakdown.netKg).toBe(13.6);
    expect(packingBoxTareBreakdown(row, tareItems)).toEqual(breakdown);
  });

  test("per-row items count once with blank cones while per-cone items read zero", () => {
    const row = {
      sourceBatchId: null,
      cones: "",
      grossKg: "10",
      baseTareKg: "",
      lessKg: null,
    };
    const breakdown = challanTareBreakdown(row, tareItems);
    expect(breakdown.mode).toBe("formula");
    expect(breakdown.items.map((item) => item.totalKg)).toEqual([0, 0.35]);
    expect(breakdown.lessKg).toBe(0.35);
    expect(breakdown.netKg).toBe(9.65);
  });

  test("null follows the formula while empty and zero strings stay direct zero", () => {
    const base = {
      sourceBatchId: null,
      cones: "10",
      grossKg: "15",
      baseTareKg: "0.05",
    };
    const formula = challanTareBreakdown({ ...base, lessKg: null }, tareItems);
    expect(formula.mode).toBe("formula");
    expect(formula.lessKg).toBe(1.4);
    expect(formula.netKg).toBe(13.6);

    for (const lessKg of ["", "0"]) {
      const direct = challanTareBreakdown({ ...base, lessKg }, tareItems);
      expect(direct.mode).toBe("direct");
      expect(direct.lessKg).toBe(0);
      expect(direct.formulaLessKg).toBe(1.4);
      expect(direct.netKg).toBe(15);
      expect(challanRowWeights({ ...base, lessKg }, tareItems)).toEqual({
        grossKg: 15,
        lessKg: 0,
        netKg: 15,
      });
    }

    const typed = challanTareBreakdown({ ...base, lessKg: "2.5" }, tareItems);
    expect(typed.mode).toBe("direct");
    expect(typed.lessKg).toBe(2.5);
    expect(typed.formulaLessKg).toBe(1.4);
    expect(typed.netKg).toBe(12.5);
    expect(packingBoxWeights({ ...base, lessKg: "" }, tareItems).lessKg).toBe(
      0,
    );
  });

  test("a picked packed box keeps its saved tare and ignores header and base tare", () => {
    const packed = {
      sourceBatchId: "batch-1",
      cones: "10",
      grossKg: "15",
      baseTareKg: "5",
      lessKg: "0.6",
    };
    expect(challanRowWeights(packed, tareItems)).toEqual({
      grossKg: 15,
      lessKg: 0.6,
      netKg: 14.4,
    });
    const breakdown = challanTareBreakdown(packed, tareItems);
    expect(breakdown.mode).toBe("packed");
    expect(breakdown.items).toEqual([]);
    expect(breakdown.baseTareKg).toBe(0);
    expect(breakdown.formulaLessKg).toBe(0);
    expect(breakdown.lessKg).toBe(0.6);
  });
});
