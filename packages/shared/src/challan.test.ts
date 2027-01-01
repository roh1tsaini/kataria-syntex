import { describe, expect, test } from "bun:test";
import {
  challanFieldsSchema,
  challanRecordSchema,
  challanRegisterCriteriaSchema,
  challanTypeSaveSchema,
  typedChallanNumberSchema,
} from "./challan";
import {
  CHALLAN_TYPES,
  challanTypeOf,
  isChallanNameTaken,
  withFixedChallans,
  MAX_CHALLAN_START_NUMBER,
  MAX_OPERATION_NUMBER_LENGTH,
  MAX_SERIES_PREFIX_LENGTH,
  MAX_SERIES_SUFFIX_LENGTH,
  firstFreeNumber,
  formatOperationNumber,
  numberAffixes,
  readOperationNumber,
} from "./challan-core";

const challanRow = {
  key: "row1",
  boxNo: "BOX-1",
  lotNo: "",
  denier: "30",
  colorId: null,
  colorLabel: "",
  bags: "1",
  cones: "5",
  grossKg: "10",
  packingTareKg: "0.5",
  skipTareIds: [] as string[],
  packType: "box",
};

const challan = {
  companyId: "company",
  challanType: "delivery" as const,
  typeId: "delivery",
  typeName: "Delivery Challan",
  date: "2026-01-02",
  partyId: "party",
  partyName: "Party",
  deliveryLocationId: null,
  deliveryLocationLabel: "",
  remarks: "",
  rows: [challanRow],
};

const looseChallanRow = {
  ...challanRow,
  boxNo: "",
  lotNo: "L1",
};

describe("challan and job work links", () => {
  test("a challan does one of three things", () => {
    expect(CHALLAN_TYPES).toEqual(["delivery", "job_work", "custom"]);
    expect(
      challanFieldsSchema.safeParse({
        ...challan,
        challanType: "return",
        typeId: "rt1",
      }).success,
    ).toBe(false);
    expect(
      challanRegisterCriteriaSchema.safeParse({
        company: "company",
        challanType: "return",
      }).success,
    ).toBe(false);
    expect(
      challanRegisterCriteriaSchema.safeParse({
        company: "company",
        challanType: "custom",
      }).success,
    ).toBe(true);
  });

  test("delivery challans accept direct rows with optional box numbers", () => {
    expect(challanFieldsSchema.safeParse(challan).success).toBe(true);
    const parsed = challanFieldsSchema.parse({
      ...challan,
      rows: [{ ...challanRow, sourceBatchId: "batch1" }],
    });
    expect(parsed.rows[0]?.boxNo).toBe("BOX-1");
    expect(parsed.rows[0] && "sourceBatchId" in parsed.rows[0]).toBe(false);
  });

  test("custom challans stay standalone without order links", () => {
    const custom = {
      ...challan,
      challanType: "custom" as const,
      typeId: "ch1",
      typeName: "Job work finish",
      rows: [looseChallanRow],
    };
    expect(challanFieldsSchema.safeParse(custom).success).toBe(true);
    expect(
      challanFieldsSchema.safeParse({
        ...custom,
        rows: [challanRow],
      }).success,
    ).toBe(true);
    expect(
      challanFieldsSchema.safeParse({
        ...custom,
        rows: [{ ...looseChallanRow, orderId: "order-1" }],
      }).success,
    ).toBe(false);
    expect(
      challanFieldsSchema.safeParse({
        ...custom,
        rows: [{ ...looseChallanRow, lotId: "lot-1" }],
      }).success,
    ).toBe(false);
    const parsed = challanFieldsSchema.parse({
      ...custom,
      rows: [{ ...looseChallanRow, boxId: "box-1" }],
    });
    const firstRow = parsed.rows[0];
    expect(firstRow && "boxId" in firstRow).toBe(false);
    expect(firstRow?.orderId).toBeNull();
    expect(firstRow?.lotId).toBeNull();
  });

  const type = {
    companyId: "company",
    name: "Outward",
  };

  test("a challan's settings need a name, and the rest may stay blank", () => {
    expect(challanTypeSaveSchema.parse(type)).toEqual({
      ...type,
      prefix: "",
      suffix: "",
      terms: "",
      resetOnFinancialYear: false,
    });
    for (const bad of [
      { name: "  " },
      { prefix: "x".repeat(MAX_SERIES_PREFIX_LENGTH + 1) },
      { suffix: "x".repeat(MAX_SERIES_SUFFIX_LENGTH + 1) },
      { nextNumber: 0 },
      { nextNumber: 1.5 },
    ])
      expect(challanTypeSaveSchema.safeParse({ ...type, ...bad }).success).toBe(
        false,
      );
  });

  test("a printed number reads back only in its own format", () => {
    for (const [prefix, suffix] of [
      ["", ""],
      ["KS", ""],
      ["KS/", "/26"],
      ["", "/26"],
    ] as const)
      expect(
        readOperationNumber(
          formatOperationNumber(prefix, 12, suffix),
          prefix,
          suffix,
        ),
      ).toBe(12);
    expect(readOperationNumber("KS-12", "KS/")).toBeNull();
    expect(readOperationNumber("KS/12/26", "KS/")).toBeNull();
    expect(readOperationNumber("12", "KS")).toBeNull();
    expect(readOperationNumber("", "")).toBeNull();
    expect(formatOperationNumber("KS-", 2, "  A ")).toBe("KS-2A");
    expect(formatOperationNumber("   ", 2, "/26")).toBe("2/26");
  });

  test("maximum formatted operation numbers pass every record schema", () => {
    const prefix = "P".repeat(MAX_SERIES_PREFIX_LENGTH);
    const fySuffix = "/2026-27";
    const suffix =
      fySuffix + "S".repeat(MAX_SERIES_SUFFIX_LENGTH - fySuffix.length);
    const sequence = Number.MAX_SAFE_INTEGER;
    const number = formatOperationNumber(prefix, sequence, suffix);
    expect(number).toBe(`${prefix}-${sequence}${suffix}`);
    expect(number).toHaveLength(
      MAX_SERIES_PREFIX_LENGTH +
        1 +
        String(sequence).length +
        MAX_SERIES_SUFFIX_LENGTH,
    );
    expect(number.length).toBeLessThanOrEqual(MAX_OPERATION_NUMBER_LENGTH);

    const recordBase = {
      id: "record-1",
      revision: 1,
      updatedAt: "2026-01-02T00:00:00.000Z",
      totalCones: 5,
      totalGrossKg: 10,
      totalLessKg: 0.5,
      totalNetKg: 9.5,
      financialYear: "FY 2026-27",
      finishOrderIds: [],
      reason: "",
      totalRows: 1,
      totalBags: 1,
    };
    expect(
      challanRecordSchema.parse({
        ...challan,
        ...recordBase,
        tareItems: [],
        rows: challan.rows.map((row) => ({
          ...row,
          orderId: null,
          lotId: null,
        })),
        challanNo: number,
      }).challanNo,
    ).toBe(number);
  });
});

describe("challan tare rules", () => {
  const looseRow = {
    key: "loose1",
    boxNo: "",
    lotNo: "L1",
    denier: "30",
    colorId: null,
    colorLabel: "",
    bags: "1",
    cones: "20",
    grossKg: "25",
    packingTareKg: "0.2",
  };
  const tareItems = [
    {
      id: "tube-1",
      label: "Paper tube",
      weightKg: 0.1,
      appliesTo: "cone" as const,
    },
  ];

  test("a challan starts with no tare items and no row left out of any", () => {
    const parsed = challanFieldsSchema.parse({
      ...challan,
      rows: [looseRow],
    });
    expect(parsed.tareItems).toEqual([]);
    expect(parsed.rows[0]?.packingTareKg).toBe("0.2");
    expect(parsed.rows[0]?.skipTareIds).toEqual([]);
    const withFormula = challanFieldsSchema.parse({
      ...challan,
      tareItems,
      rows: [looseRow],
    });
    expect(withFormula.tareItems).toEqual([
      { ...tareItems[0]!, oneTime: false },
    ]);
  });

  test("challan schema rejects a row whose tare reaches its gross", () => {
    const tooHeavy = {
      ...challan,
      tareItems,
      rows: [{ ...looseRow, grossKg: "2.2" }],
    };
    expect(challanFieldsSchema.safeParse(tooHeavy).success).toBe(false);
    expect(
      challanFieldsSchema.safeParse({
        ...tooHeavy,
        rows: [{ ...looseRow, grossKg: "2.201" }],
      }).success,
    ).toBe(true);
  });
});

describe("typed challan numbers", () => {
  test("only the number part is accepted, within the range a type can count", () => {
    expect(typedChallanNumberSchema.parse({ number: 50 })).toEqual({
      number: 50,
      continues: false,
    });
    for (const number of [0, -1, 1.5, "5", MAX_CHALLAN_START_NUMBER + 1])
      expect(typedChallanNumberSchema.safeParse({ number }).success).toBe(
        false,
      );
  });

  test("the first free number steps over every used one", () => {
    expect(firstFreeNumber(49, [50])).toBe(49);
    expect(firstFreeNumber(50, [50, 51, 53])).toBe(52);
    expect(firstFreeNumber(1, [])).toBe(1);
  });

  test("a prefix and a suffix stand apart from the number", () => {
    expect(numberAffixes(" JE ", "/26")).toEqual({ head: "JE-", tail: "/26" });
    expect(numberAffixes("KS/")).toEqual({ head: "KS/", tail: "" });
    expect(numberAffixes("")).toEqual({ head: "", tail: "" });
  });
});

describe("the two fixed challans", () => {
  test("stand first, set up or not, with the custom ones by name", () => {
    const own = (id: string, name: string) => ({
      id,
      name,
      challanType: challanTypeOf(id),
      prefix: "",
      suffix: "",
      terms: "",
      resetOnFinancialYear: false,
      nextNumber: 1,
      nextChallanNo: "1",
      ready: true,
    });
    expect(
      withFixedChallans([
        own("a1", "Sample"),
        own("a2", "gate pass"),
        own("job_work", "Job Work Delivery Challan"),
      ]).map(({ id, ready }) => [id, ready]),
    ).toEqual([
      ["delivery", false],
      ["job_work", true],
      ["a2", true],
      ["a1", true],
    ]);
  });

  test("a name is taken whatever its case and spaces", () => {
    expect(isChallanNameTaken("DELIVERY  challan", [])).toBe(true);
    expect(isChallanNameTaken("Gatepass", ["Gate Pass"])).toBe(true);
    expect(isChallanNameTaken("Sample", ["Gate Pass"])).toBe(false);
  });
});
