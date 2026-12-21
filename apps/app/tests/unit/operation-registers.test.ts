import { describe, expect, test } from "bun:test";
import {
  challanFieldsSchema,
  challanRecordSchema,
  challanRowWeights,
  challanSaveSchema,
  challanSeriesSchema,
  challanTareBreakdown,
  challanSeriesSettingsSaveSchema,
  packingBoxWeights,
  packingFieldsSchema,
  packingRecordSchema,
  packingSaveSchema,
  type ChallanRecord,
  type PackingRecord,
  type PackingSave,
} from "@kataria-syntex/shared";
import {
  assertSeriesCodeAvailable,
  buildChallanRecord,
  buildPackingRecord,
  normalizePackingRecord,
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

function basePackingSave(): PackingSave {
  return packingSaveSchema.parse({
    revision: null,
    reason: "",
    fields: {
      companyId: COMPANY,
      sourceBatchId: "batch-source-1",
      date: "2026-11-26",
      lotNo: "KS-101",
      colorId: null,
      colorLabel: "Undyed / Raw",
      denier: "150D/48",
      tubeTareId: "tube-1",
      tubeTareLabel: "Paper · 20 g",
      tubeGrams: 20,
      boxTareId: "box-1",
      boxTareLabel: "5-ply · 400 g",
      boxGrams: 400,
      remarks: "",
      boxes: [
        {
          key: "box-key-1",
          boxNo: "",
          unit: "kg" as const,
          gross: "10.6",
          cones: "10",
          manualLess: false,
          less: "",
          isReject: false,
          rejectNote: "",
        },
        {
          key: "box-key-2",
          boxNo: "",
          unit: "g" as const,
          gross: "5400",
          cones: "5",
          manualLess: true,
          less: "350",
          isReject: true,
          rejectNote: "Cone stain",
        },
      ],
    },
  });
}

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
          lessKg: "0.6",
        },
      ],
    },
  });
}

describe("operation register domain helpers", () => {
  test("computes box and challan weights rounded to 3 decimals", () => {
    const kgBox = packingBoxWeights(
      {
        key: "k1",
        boxNo: "",
        unit: "kg",
        gross: "10.6",
        cones: "10",
        manualLess: false,
        less: "",
        isReject: false,
        rejectNote: "",
      },
      20,
      400,
    );
    expect(kgBox).toEqual({
      grossKg: 10.6,
      lessKg: 0.6,
      cones: 10,
      netKg: 10,
    });

    const gramBox = packingBoxWeights(
      {
        key: "k2",
        boxNo: "",
        unit: "g",
        gross: "5400",
        cones: "5",
        manualLess: true,
        less: "350",
        isReject: false,
        rejectNote: "",
      },
      20,
      400,
    );
    expect(gramBox).toEqual({
      grossKg: 5.4,
      lessKg: 0.35,
      cones: 5,
      netKg: 5.05,
    });

    expect(
      challanRowWeights({
        key: "r1",
        sourceBatchId: "b1",
        boxNo: "BOX-1",
        lotNo: "KS-101",
        denier: "150D",
        colorId: null,
        colorLabel: "",
        bags: "1",
        cones: "10",
        grossKg: "12.345",
        lessKg: "0.345",
      }),
    ).toEqual({ grossKg: 12.345, lessKg: 0.345, netKg: 12 });
  });

  test("computes challan tare from the header formula and row overrides", () => {
    const row = {
      key: "r-formula",
      sourceBatchId: null,
      boxNo: "",
      lotNo: "KS-101",
      denier: "150D",
      colorId: null,
      colorLabel: "",
      bags: "1",
      cones: "20",
      grossKg: "25",
      lessKg: null,
    };
    const header = {
      tareItems: [{ id: "tube-1", label: "Paper tube", grams: 100 }],
      baseTareGrams: 200,
    };
    expect(challanRowWeights(row, header)).toEqual({
      grossKg: 25,
      lessKg: 2.2,
      netKg: 22.8,
    });
    const breakdown = challanTareBreakdown(row, header);
    expect(breakdown.mode).toBe("formula");
    expect(breakdown.items[0]?.totalKg).toBe(2);
    expect(breakdown.baseTareKg).toBe(0.2);
    expect(breakdown.formulaLessKg).toBe(2.2);
    expect(breakdown.netKg).toBe(22.8);

    expect(challanRowWeights({ ...row, lessKg: "2.5" }, header)).toEqual({
      grossKg: 25,
      lessKg: 2.5,
      netKg: 22.5,
    });
    expect(challanRowWeights({ ...row, lessKg: "" }, header).lessKg).toBe(0);
    expect(
      challanRowWeights(
        { ...row, sourceBatchId: "batch-1", lessKg: "0.6" },
        header,
      ),
    ).toEqual({ grossKg: 25, lessKg: 0.6, netKg: 24.4 });
    expect(
      challanRowWeights(row, { tareItems: [], baseTareGrams: 0 }).lessKg,
    ).toBe(0);
    expect(
      challanRowWeights(row, {
        tareItems: [
          { id: "tube-1", label: "Paper tube", grams: 100 },
          { id: "tube-2", label: "PVC tube", grams: 42 },
        ],
        baseTareGrams: 50,
      }).lessKg,
    ).toBe(2.89);
  });

  test("buildChallanRecord keeps header tare and totals the formula net", () => {
    const save = challanSaveSchema.parse({
      revision: null,
      reason: "",
      fields: {
        ...baseChallanSave().fields,
        tareItems: [{ id: "tube-1", label: "Paper tube", grams: 100 }],
        baseTareGrams: 200,
        rows: [
          {
            key: "row-1",
            sourceBatchId: null,
            boxNo: "",
            lotNo: "KS-101",
            denier: "150D/48",
            colorId: null,
            colorLabel: "",
            bags: "1",
            cones: "20",
            grossKg: "25",
            lessKg: null,
          },
        ],
      },
    });
    const record = buildChallanRecord(
      save,
      null,
      UUID_2,
      "2026-11-26T10:00:00.000Z",
      "DC1-1",
    );
    expect(record.tareItems).toEqual(save.fields.tareItems);
    expect(record.baseTareGrams).toBe(200);
    expect(record.totalGrossKg).toBe(25);
    expect(record.totalLessKg).toBe(2.2);
    expect(record.totalNetKg).toBe(22.8);
  });

  test("challan schema rejects negative net from header tare", () => {
    expect(
      challanFieldsSchema.safeParse({
        ...baseChallanSave().fields,
        tareItems: [{ id: "tube-1", label: "Paper tube", grams: 100 }],
        baseTareGrams: 200,
        rows: [
          {
            ...baseChallanSave().fields.rows[0]!,
            sourceBatchId: null,
            boxNo: "",
            lotNo: "KS-101",
            lessKg: null,
            cones: "20",
            grossKg: "2.2",
          },
        ],
      }).success,
    ).toBe(false);
  });

  test("validates packing and challan input schemas strictly", () => {
    expect(challanSeriesSchema.parse(" dc1 ")).toBe("DC1");
    expect(challanSeriesSchema.safeParse("ß".repeat(16)).success).toBe(false);
    const validPack = packingFieldsSchema.safeParse(basePackingSave().fields);
    expect(validPack.success).toBe(true);
    expect(
      packingFieldsSchema.safeParse({
        ...basePackingSave().fields,
        lotNo: "L".repeat(41),
      }).success,
    ).toBe(false);

    const fourDecimals = basePackingSave().fields;
    fourDecimals.boxes[0]!.gross = "10.1234";
    expect(packingFieldsSchema.safeParse(fourDecimals).success).toBe(false);

    const blankCones = basePackingSave().fields;
    blankCones.boxes[0]!.cones = "";
    expect(packingFieldsSchema.safeParse(blankCones).success).toBe(false);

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

    const noLot = packingFieldsSchema.parse({
      ...basePackingSave().fields,
      lotNo: "  ",
    });
    expect(noLot.lotNo).toBe("");
  });

  test("buildPackingRecord preserves existing boxes/batchIds and allocates sequence only for new boxes", async () => {
    const allocCalls: number[] = [];
    const created = await buildPackingRecord(
      basePackingSave(),
      null,
      UUID_1,
      "2026-11-26T10:00:00.000Z",
      async (count) => {
        allocCalls.push(count);
        return 10;
      },
    );
    expect(allocCalls).toEqual([2]);
    expect(created.revision).toBe(1);
    expect(created.boxes.map((b) => b.boxNo)).toEqual(["BOX-10", "BOX-11"]);
    expect(created.totalBoxes).toBe(1);
    expect(created.rejectBoxes).toBe(1);
    expect(created.rejectNetKg).toBe(5.05);
    expect(created.totalCones).toBe(10);
    expect(created.totalGrossKg).toBe(10.6);
    expect(created.totalLessKg).toBe(0.6);
    expect(created.totalNetKg).toBe(10);

    const editSave = basePackingSave();
    editSave.revision = 1;
    editSave.fields.boxes = [
      editSave.fields.boxes[0]!,
      {
        ...editSave.fields.boxes[1]!,
        key: "box-key-3",
        gross: "6000",
        isReject: false,
        rejectNote: "",
      },
    ];
    const updated = await buildPackingRecord(
      editSave,
      created,
      UUID_1,
      "2026-11-26T10:05:00.000Z",
      async (count) => {
        allocCalls.push(count);
        return 12;
      },
    );
    expect(allocCalls).toEqual([2, 1]);
    expect(updated.revision).toBe(2);
    expect(updated.boxes[0]!.boxNo).toBe("BOX-10");
    expect(updated.boxes[0]!.batchId).toBe(created.boxes[0]!.batchId);
    expect(updated.boxes[1]!.boxNo).toBe("BOX-12");
    expect(updated.boxes[1]!.batchId).not.toBe(created.boxes[1]!.batchId);
    expect(updated.totalBoxes).toBe(2);
    expect(updated.rejectBoxes).toBe(0);
    expect(updated.rejectNetKg).toBe(0);
    expect(updated.totalCones).toBe(15);
    expect(updated.totalGrossKg).toBe(16.6);
    expect(updated.totalLessKg).toBe(0.95);
    expect(updated.totalNetKg).toBe(15.65);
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
    const movedDate = buildChallanRecord(
      {
        ...baseChallanSave(),
        revision: 1,
        reason: "Corrected date",
        fields: { ...baseChallanSave().fields, date: "2027-04-01" },
      },
      created,
      UUID_2,
      "2027-04-01T10:00:00.000Z",
      created.challanNo,
    );
    expect(movedDate.financialYear).toBe("FY 2026-27");
    expect(movedDate.date).toBe("2027-04-01");

    expect(() =>
      buildChallanRecord(
        { ...baseChallanSave(), revision: 1, reason: "   " },
        created,
        UUID_2,
        "2026-11-26T10:10:00.000Z",
        "DC1-1",
      ),
    ).toThrow(RegisterError);

    expect(() =>
      buildChallanRecord(
        {
          ...baseChallanSave(),
          revision: 1,
          reason: "Switch type",
          fields: {
            ...baseChallanSave().fields,
            challanType: "custom",
            seriesCode: "CH1",
            customHeading: "Switch type",
          },
        },
        created,
        UUID_2,
        "2026-11-26T10:10:00.000Z",
        "DC1-1",
      ),
    ).toThrow(RegisterError);
  });

  test("RT1 is reserved on the server while legacy RT1 edits and release needs stay allowed", () => {
    expect(() => assertSeriesCodeAvailable("RT1")).toThrow(RegisterError);
    expect(() => assertSeriesCodeAvailable("RT1", "RT1")).not.toThrow();
    expect(() => assertSeriesCodeAvailable("CH1")).not.toThrow();

    const rt1Save = challanSaveSchema.parse({
      revision: null,
      reason: "",
      fields: {
        ...baseChallanSave().fields,
        seriesCode: "RT1",
      },
    });
    expect(() =>
      buildChallanRecord(
        rt1Save,
        null,
        UUID_2,
        "2026-11-26T10:00:00.000Z",
        "RT1-1",
      ),
    ).toThrow(RegisterError);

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

  test("normalizePackingRecord recomputes good-only totals from box rows", () => {
    const stored: PackingRecord = {
      ...basePackingSave().fields,
      id: UUID_1,
      financialYear: "FY 2026-27",
      updatedAt: "2026-11-26T10:00:00.000Z",
      revision: 1,
      totalBoxes: 2,
      rejectBoxes: 1,
      totalCones: 15,
      totalGrossKg: 16,
      totalLessKg: 0.95,
      totalNetKg: 15.05,
      boxes: [
        {
          ...basePackingSave().fields.boxes[0]!,
          boxNo: "BOX-1",
          batchId: "b1",
        },
        {
          ...basePackingSave().fields.boxes[1]!,
          boxNo: "BOX-2",
          batchId: "b2",
        },
      ],
    };
    const normalized = normalizePackingRecord(stored);
    expect(normalized).toMatchObject({
      totalBoxes: 1,
      rejectBoxes: 1,
      rejectNetKg: 5.05,
      totalCones: 10,
      totalGrossKg: 10.6,
      totalLessKg: 0.6,
      totalNetKg: 10,
    });
  });

  test("restoreOperationSnapshot normalizes reject-inclusive packing totals to good-only", () => {
    const legacySnapshot: PackingRecord = {
      ...basePackingSave().fields,
      id: UUID_1,
      financialYear: "FY 2026-27",
      updatedAt: "2026-11-26T10:00:00.000Z",
      revision: 1,
      totalBoxes: 2,
      rejectBoxes: 1,
      totalCones: 15,
      totalGrossKg: 16,
      totalLessKg: 0.95,
      totalNetKg: 15.05,
      boxes: [
        {
          ...basePackingSave().fields.boxes[0]!,
          boxNo: "BOX-1",
          batchId: UUID_2,
        },
        {
          ...basePackingSave().fields.boxes[1]!,
          boxNo: "BOX-2",
          batchId: UUID_3,
        },
      ],
    };
    const livePacking: PackingRecord = {
      ...legacySnapshot,
      revision: 3,
      updatedAt: "2026-11-26T10:05:00.000Z",
    };
    const restored = restoreOperationSnapshot(
      "packing",
      livePacking,
      JSON.stringify(legacySnapshot),
      1,
      "2026-11-26T11:00:00.000Z",
    );
    expect(restored).toMatchObject({
      id: UUID_1,
      revision: 4,
      totalBoxes: 1,
      rejectBoxes: 1,
      rejectNetKg: 5.05,
      totalCones: 10,
      totalGrossKg: 10.6,
      totalLessKg: 0.6,
      totalNetKg: 10,
    });
  });

  test("stockNeeds and stockAllocation enforce measured ceiling and delta math", () => {
    const packing: PackingRecord = {
      ...basePackingSave().fields,
      financialYear: "FY 2026-27",
      id: UUID_1,
      updatedAt: "2026-11-26T10:00:00.000Z",
      revision: 1,
      totalBoxes: 2,
      rejectBoxes: 1,
      totalCones: 15,
      totalGrossKg: 16,
      totalLessKg: 0.95,
      totalNetKg: 15.05,
      boxes: [
        {
          ...basePackingSave().fields.boxes[0]!,
          boxNo: "BOX-1",
          batchId: "b1",
        },
        {
          ...basePackingSave().fields.boxes[1]!,
          boxNo: "BOX-2",
          batchId: "b2",
        },
      ],
    };
    expect(stockNeeds(packing).size).toBe(0);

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
    const livePacking: PackingRecord = {
      ...basePackingSave().fields,
      financialYear: "FY 2026-27",
      id: UUID_1,
      updatedAt: "2026-11-26T10:05:00.000Z",
      revision: 3,
      totalBoxes: 1,
      rejectBoxes: 0,
      totalCones: 10,
      totalGrossKg: 10.6,
      totalLessKg: 0.6,
      totalNetKg: 10,
      boxes: [
        {
          ...basePackingSave().fields.boxes[0]!,
          boxNo: "BOX-1",
          batchId: UUID_3,
        },
      ],
    };
    const oldSnapshot: PackingRecord = {
      ...livePacking,
      revision: 1,
      remarks: "Original note",
    };
    const restoredPack = restoreOperationSnapshot(
      "packing",
      livePacking,
      JSON.stringify(oldSnapshot),
      1,
      "2026-11-26T11:00:00.000Z",
    );
    expect(restoredPack.revision).toBe(4);
    expect(restoredPack.remarks).toBe("Original note");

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

  test("decodes legacy records with defaulted fields and validates series settings", () => {
    const legacyPacking = packingRecordSchema.parse({
      id: UUID_1,
      companyId: COMPANY,
      sourceBatchId: "source-1",
      date: "2026-11-26",
      lotNo: "KS-10",
      colorId: null,
      colorLabel: "",
      denier: "150D",
      tubeTareId: null,
      tubeTareLabel: "None (0 g)",
      tubeGrams: 0,
      boxTareId: null,
      boxTareLabel: "None (0 g)",
      boxGrams: 0,
      remarks: "",
      boxes: [
        {
          key: "b1",
          boxNo: "BOX-1",
          batchId: UUID_3,
          unit: "kg",
          gross: "10",
          cones: "10",
          manualLess: false,
          less: "",
          isReject: false,
          rejectNote: "",
        },
      ],
      revision: 1,
      updatedAt: "2026-11-26T10:00:00.000Z",
      totalBoxes: 1,
      rejectBoxes: 0,
      totalCones: 10,
      totalGrossKg: 10,
      totalLessKg: 0,
      totalNetKg: 10,
    });
    expect(legacyPacking.customerId).toBeNull();
    expect(legacyPacking.customerName).toBe("");
    expect(legacyPacking.financialYear).toBe("");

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

    const parsedSettings = challanSeriesSettingsSaveSchema.parse({
      companyId: COMPANY,
      settings: [{ series: "dc1", resetOnFinancialYear: true }],
    });
    expect(parsedSettings.settings[0]).toEqual({
      series: "DC1",
      resetOnFinancialYear: true,
      label: "",
      terms: "",
      suffix: "",
    });
  });
});
