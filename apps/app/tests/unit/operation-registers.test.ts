import { describe, expect, test } from "bun:test";
import {
  challanFieldsSchema,
  challanRecordSchema,
  challanRowWeights,
  challanSaveSchema,
  challanSeriesSchema,
  challanSeriesSettingsSaveSchema,
  colorRecipeSaveSchema,
  colorMasterInputSchema,
  packingBoxWeights,
  packingFieldsSchema,
  packingRecordSchema,
  packingSaveSchema,
  type ChallanRecord,
  type MasterRecord,
  type PackingRecord,
  type PackingSave,
} from "@kataria-syntex/shared";
import {
  buildChallanRecord,
  buildPackingRecord,
  mergeRecipe,
  RegisterError,
  restoreOperationSnapshot,
  stockAllocation,
  stockNeeds,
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
      sourceBatchId: "batch-raw-1",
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
      vehicleNo: "GJ-05-AB-1234",
      driver: "Ramesh",
      ewayBillNo: "",
      hsnCode: "5402",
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

    for (const reserved of ["DC1", "JWS1", "RT1", "JW1"]) {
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
    expect(created.totalBoxes).toBe(2);
    expect(created.rejectBoxes).toBe(1);
    expect(created.totalCones).toBe(15);
    expect(created.totalNetKg).toBe(15.05);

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
            challanType: "return",
            seriesCode: "RT1",
          },
        },
        created,
        UUID_2,
        "2026-11-26T10:10:00.000Z",
        "DC1-1",
      ),
    ).toThrow(RegisterError);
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
    expect(stockNeeds(packing).get("batch-raw-1")).toBe(15.05);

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
      stockNeeds({ ...delivery, challanType: "job_send", seriesCode: "JWS1" })
        .size,
    ).toBe(0);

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
      vehicleNo: "GJ-05-OLD",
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

  test("mergeRecipe appends, updates with optimistic lock check, and validates recipe schema", () => {
    const color: Extract<MasterRecord, { kind: "color" }> = {
      id: "color-1",
      ...colorMasterInputSchema.parse({
        kind: "color",
        name: "Royal Blue",
        code: "RB-01",
        recipes: [
          {
            id: "rec-1",
            yarnName: "300D",
            yarnType: "polyester",
            timeMinutes: 45,
            temperatureC: 130,
            liquorRatio: "1:10",
            bathPh: "5.5",
            targetBatchKg: 100,
            steps: "",
            version: 1,
            items: [{ name: "Blue R", role: "dye", gramsPerKg: 2 }],
          },
        ],
      }),
    };

    const parsed = colorRecipeSaveSchema.parse({
      colorId: "color-1",
      expectedVersion: 1,
      shadeName: "Royal Blue",
      shadeCode: "RB-01",
      isDark: false,
      recipe: {
        id: "rec-1",
        yarnName: "300D/96",
        yarnType: "polyester",
        timeMinutes: 50,
        temperatureC: 130,
        liquorRatio: "1:10",
        bathPh: "5.2",
        targetBatchKg: 120,
        steps: "Heat slowly",
        items: [{ name: "Blue R", role: "dye", gramsPerKg: 2.5 }],
      },
    });
    const merged = mergeRecipe(parsed, color);
    expect(merged.recipes).toHaveLength(1);
    expect(merged.recipes[0]!.yarnName).toBe("300D/96");

    const newerColor = { ...color, name: "Updated Blue" };
    const expectedShade = {
      shadeName: "Royal Blue",
      shadeCode: "RB-01",
      isDark: false,
    };
    expect(mergeRecipe({ ...parsed, expectedShade }, newerColor).name).toBe(
      "Updated Blue",
    );
    expect(
      mergeRecipe({ ...parsed, expectedShade, shadeCode: "NEW" }, color).code,
    ).toBe("NEW");
    expect(() =>
      mergeRecipe({ ...parsed, expectedShade, shadeCode: "NEW" }, newerColor),
    ).toThrow(RegisterError);

    expect(() =>
      mergeRecipe({ ...parsed, expectedVersion: 99 }, color),
    ).toThrow(RegisterError);

    const noLot = packingFieldsSchema.parse({
      ...basePackingSave().fields,
      lotNo: "  ",
    });
    expect(noLot.lotNo).toBe("");
  });

  test("decodes legacy records with defaulted fields and validates series settings", () => {
    const legacyPacking = packingRecordSchema.parse({
      id: UUID_1,
      companyId: COMPANY,
      sourceBatchId: "raw-1",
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
      vehicleNo: "",
      driver: "",
      ewayBillNo: "",
      hsnCode: "",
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
    expect(legacyChallan.consigneePartyId).toBeNull();
    expect(legacyChallan.through).toBe("");
    expect(legacyChallan.ppRrMrNo).toBe("");
    expect(legacyChallan.lrNo).toBe("");
    expect(legacyChallan.broker).toBe("");
    expect(legacyChallan.buyersOrderNo).toBe("");
    expect(legacyChallan.invoiceNo).toBe("");
    expect(legacyChallan.financialYear).toBe("");

    const parsedSettings = challanSeriesSettingsSaveSchema.parse({
      companyId: COMPANY,
      settings: [{ series: "dc1", resetOnFinancialYear: true }],
    });
    expect(parsedSettings.settings[0]).toEqual({
      series: "DC1",
      resetOnFinancialYear: true,
    });
  });
});
