import { describe, expect, test } from "bun:test";
import {
  boxWeights,
  challanDraftFieldsSchema,
  challanFieldsSchema,
  challanRecordSchema,
  challanRowWeights,
  challanSaveSchema,
  challanSeriesSchema,
  challanTareBreakdown,
  challanSeriesSettingsSaveSchema,
  type ChallanRecord,
} from "@kataria-syntex/shared";
import {
  assertSeriesCodeAvailable,
  buildChallanRecord,
  RegisterError,
  restoreOperationSnapshot,
  stockAllocation,
  stockNeeds,
  stockNeedsForRelease,
} from "../../src/server/modules/operation-register-rules";

const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";
const UUID_3 = "33333333-3333-4333-8333-333333333333";
const COMPANY = "comp-1";

function baseChallanSave() {
  return challanSaveSchema.parse({
    revision: null,
    reason: "",
    fields: {
      companyId: COMPANY,
      challanType: "delivery" as const,
      seriesCode: "DC1",
      customHeading: "",
      date: "2026-11-26",
      partyId: "party-1",
      partyName: "Shree Textiles",
      deliveryLocationId: null,
      deliveryLocationLabel: "",
      tareItems: [],
      remarks: "",
      rows: [
        {
          key: "row-1",
          sourceBatchId: "packed-batch-1",
          boxNo: "BOX-1",
          lotNo: "KS-101",
          denier: "150D/48",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "10",
          grossKg: "10.6",
          baseTareKg: "",
          lessKg: "0.6",
        },
      ],
    },
  });
}

describe("operation register domain helpers", () => {
  test("computes box and challan weights rounded to 3 decimals", () => {
    const tareItems = [
      {
        id: "tube-1",
        label: "Paper tube",
        weightKg: 0.02,
        appliesTo: "cone" as const,
      },
      {
        id: "box-1",
        label: "Carton",
        weightKg: 0.4,
        appliesTo: "row" as const,
      },
    ];
    const kgBox = boxWeights(
      {
        cones: "10",
        grossKg: "10.6",
        baseTareKg: "",
        lessKg: null,
      },
      tareItems,
    );
    expect(kgBox).toEqual({
      grossKg: 10.6,
      lessKg: 0.6,
      cones: 10,
      netKg: 10,
    });
    const directBox = boxWeights(
      {
        cones: "5",
        grossKg: "5.4",
        baseTareKg: "",
        lessKg: "0.35",
      },
      tareItems,
    );
    expect(directBox).toEqual({
      grossKg: 5.4,
      lessKg: 0.35,
      cones: 5,
      netKg: 5.05,
    });
    expect(
      challanRowWeights(
        {
          sourceBatchId: null,
          cones: "10",
          grossKg: "12.345",
          baseTareKg: "",
          lessKg: "0.345",
        },
        [],
      ),
    ).toEqual({ grossKg: 12.345, lessKg: 0.345, netKg: 12 });
  });

  test("computes challan tare from the header formula and row overrides", () => {
    const row = {
      sourceBatchId: null,
      cones: "20",
      grossKg: "25",
      baseTareKg: "0.2",
      lessKg: null as string | null,
    };
    const tareItems = [
      {
        id: "tube-1",
        label: "Paper tube",
        weightKg: 0.1,
        appliesTo: "cone" as const,
      },
    ];
    expect(challanRowWeights(row, tareItems)).toEqual({
      grossKg: 25,
      lessKg: 2.2,
      netKg: 22.8,
    });
    const breakdown = challanTareBreakdown(row, tareItems);
    expect(breakdown.mode).toBe("formula");
    expect(breakdown.items[0]?.totalKg).toBe(2);
    expect(breakdown.baseTareKg).toBe(0.2);
    expect(breakdown.formulaLessKg).toBe(2.2);
    expect(breakdown.netKg).toBe(22.8);
    expect(challanRowWeights({ ...row, lessKg: "2.5" }, tareItems)).toEqual({
      grossKg: 25,
      lessKg: 2.5,
      netKg: 22.5,
    });
    expect(challanRowWeights({ ...row, lessKg: "" }, tareItems).lessKg).toBe(0);
    expect(
      challanRowWeights(
        { ...row, sourceBatchId: "batch-1", lessKg: "0.6" },
        tareItems,
      ),
    ).toEqual({ grossKg: 25, lessKg: 0.6, netKg: 24.4 });
    expect(challanRowWeights({ ...row, baseTareKg: "" }, []).lessKg).toBe(0);
  });

  test("validates challan input schemas strictly", () => {
    expect(challanSeriesSchema.parse(" dc1 ")).toBe("DC1");
    expect(challanSeriesSchema.safeParse("ß".repeat(16)).success).toBe(false);
    for (const reserved of ["DC1", "JW1", "JWR", "BOX"]) {
      const badCustom = {
        ...baseChallanSave().fields,
        challanType: "custom" as const,
        customHeading: "Sample Gate Pass",
        seriesCode: reserved,
      };
      expect(challanFieldsSchema.safeParse(badCustom).success).toBe(false);
    }
    const validCustom = {
      ...baseChallanSave().fields,
      challanType: "custom" as const,
      customHeading: "Sample Gate Pass",
      seriesCode: "SMP/26",
      rows: [{ ...baseChallanSave().fields.rows[0]!, sourceBatchId: null }],
    };
    expect(challanFieldsSchema.safeParse(validCustom).success).toBe(true);
  });

  test("draft input accepts incomplete empty fields and preserves entered details", () => {
    const empty = challanDraftFieldsSchema.parse({});
    expect(empty.challanType).toBe("delivery");
    expect(empty.partyId).toBeNull();
    expect(empty.date).toBe("");
    expect(empty.rows).toEqual([]);
    const partial = challanDraftFieldsSchema.parse({
      companyId: COMPANY,
      challanType: "custom",
      seriesCode: "CH1",
      partyName: "Shree Textiles",
      rows: [
        {
          key: "r1",
          boxNo: "BOX-1",
          lotNo: "L1",
          denier: "150D",
          cones: "10",
          grossKg: "12.345",
          baseTareKg: "0.2",
          lessKg: null,
        },
      ],
    });
    expect(partial.rows[0]).toMatchObject({
      boxNo: "BOX-1",
      cones: "10",
      grossKg: "12.345",
      baseTareKg: "0.2",
      lessKg: null,
    });
  });

  test("buildChallanRecord enforces edit reason and unchanging series/type while summing totals", () => {
    const created = buildChallanRecord(
      baseChallanSave(),
      null,
      UUID_2,
      "2026-11-26T10:00:00.000Z",
      "DC1-1",
    );
    expect(created.challanNo).toBe("DC1-1");
    expect(created.totalRows).toBe(1);
    expect(created.totalBags).toBe(1);
    expect(created.totalCones).toBe(10);
    expect(created.totalNetKg).toBe(10);
    const legacyCustom: ChallanRecord = {
      ...baseChallanSave().fields,
      id: UUID_2,
      updatedAt: "2026-11-26T10:00:00.000Z",
      revision: 1,
      reason: "",
      challanNo: "RT1-1",
      financialYear: "FY 2026-27",
      totalRows: 1,
      totalBags: 1,
      totalCones: 10,
      totalGrossKg: 10.6,
      totalLessKg: 0.6,
      totalNetKg: 10,
      challanType: "custom",
      seriesCode: "RT1",
      customHeading: "Legacy return",
    };
    expect(stockNeeds(legacyCustom).size).toBe(0);
    expect(stockNeedsForRelease(legacyCustom).get("packed-batch-1")).toBe(10);
  });

  test("stockNeeds and stockAllocation enforce measured ceiling and delta math", () => {
    const delivery: ChallanRecord = {
      ...baseChallanSave().fields,
      financialYear: "FY 2026-27",
      id: UUID_2,
      updatedAt: "2026-11-26T10:00:00.000Z",
      revision: 1,
      reason: "",
      challanNo: "DC1-1",
      totalRows: 1,
      totalBags: 1,
      totalCones: 10,
      totalGrossKg: 10.6,
      totalLessKg: 0.6,
      totalNetKg: 10,
    };
    expect(stockNeeds(delivery).get("packed-batch-1")).toBe(10);
    expect(
      stockAllocation(
        {
          kg: 50,
          allocatedKg: 20,
          quantityReviewRequired: 0,
          allMaterialMoved: 0,
        },
        15,
        25,
      ),
    ).toBe(30);
    expect(() =>
      stockAllocation(
        {
          kg: 50,
          allocatedKg: 45,
          quantityReviewRequired: 0,
          allMaterialMoved: 0,
        },
        0,
        6,
      ),
    ).toThrow(RegisterError);
    expect(() =>
      stockAllocation(
        {
          kg: null,
          allocatedKg: 0,
          quantityReviewRequired: 1,
          allMaterialMoved: 0,
        },
        0,
        5,
      ),
    ).toThrow(RegisterError);
  });

  test("restoreOperationSnapshot keeps live identity/series and increments revision", () => {
    const liveChallan: ChallanRecord = {
      ...baseChallanSave().fields,
      financialYear: "FY 2026-27",
      id: UUID_2,
      updatedAt: "2026-11-26T10:05:00.000Z",
      revision: 2,
      reason: "Updated lorry",
      challanNo: "DC1-5",
      totalRows: 1,
      totalBags: 1,
      totalCones: 10,
      totalGrossKg: 10.6,
      totalLessKg: 0.6,
      totalNetKg: 10,
    };
    const oldChallanSnapshot: ChallanRecord = {
      ...liveChallan,
      revision: 1,
      challanNo: "DC1-1",
    };
    const restoredChallan = restoreOperationSnapshot(
      "challan",
      liveChallan,
      JSON.stringify(oldChallanSnapshot),
      1,
      "2026-11-26T11:00:00.000Z",
    );
    expect("challanNo" in restoredChallan && restoredChallan.challanNo).toBe(
      "DC1-5",
    );
    expect("reason" in restoredChallan && restoredChallan.reason).toBe(
      "Restored version 1",
    );
    expect(restoredChallan.revision).toBe(3);
  });

  test("decodes legacy challan records with defaulted fields and validates series settings", () => {
    const legacyChallan = challanRecordSchema.parse({
      id: UUID_2,
      companyId: COMPANY,
      challanType: "delivery",
      seriesCode: "DC1",
      customHeading: "",
      date: "2026-11-26",
      partyId: "party-1",
      partyName: "Shree Textiles",
      deliveryLocationId: null,
      deliveryLocationLabel: "",
      remarks: "",
      rows: [
        {
          key: "r1",
          sourceBatchId: UUID_3,
          boxNo: "BOX-1",
          lotNo: "KS-10",
          denier: "150D",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "10",
          grossKg: "10",
          baseTareKg: "",
          lessKg: "0",
        },
      ],
      revision: 1,
      updatedAt: "2026-11-26T10:00:00.000Z",
      reason: "",
      challanNo: "DC1-1",
      totalRows: 1,
      totalBags: 1,
      totalCones: 10,
      totalGrossKg: 10,
      totalLessKg: 0,
      totalNetKg: 10,
    });
    expect(legacyChallan.financialYear).toBe("");
    expect(
      challanSeriesSettingsSaveSchema.safeParse({
        companyId: COMPANY,
        settings: [
          {
            series: "BOX",
            resetOnFinancialYear: false,
            terms: "",
          },
        ],
      }).success,
    ).toBe(false);
    expect(() => assertSeriesCodeAvailable("RT1")).toThrow(RegisterError);
  });
});
