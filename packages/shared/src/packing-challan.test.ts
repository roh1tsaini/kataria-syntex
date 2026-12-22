import { describe, expect, test } from "bun:test";
import {
  challanFieldsSchema,
  challanRecordSchema,
  challanRegisterCriteriaSchema,
  challanSeriesSettingInputSchema,
  jobWorkReceiveFieldsSchema,
  jobWorkReceiveRowSchema,
  jobWorkReceiveRecordSchema,
  jobWorkSendCloseSchema,
  jobWorkSendFieldsSchema,
  jobWorkSendRecordSchema,
  packingFieldsSchema,
} from "./packing-challan";
import {
  CHALLAN_SERIES,
  CHALLAN_SERIES_LABELS,
  JOB_WORK_SERIES_LABELS,
  MAX_OPERATION_NUMBER_LENGTH,
  MAX_SERIES_PREFIX_LENGTH,
  MAX_SERIES_SUFFIX_LENGTH,
  challanRowWeights,
  challanTareBreakdown,
  directRowWeights,
  formatOperationNumber,
  packingBoxWeights,
  packingTotals,
} from "./packing-challan-core";

const box = {
  key: "box1",
  boxNo: "BOX-1",
  cones: "5",
  grossKg: "10",
  baseTareKg: "",
  lessKg: null as string | null,
  isReject: false,
  rejectNote: "",
};

const packing = {
  companyId: "company",
  date: "2026-01-02",
  lotNo: "L1",
  colorId: null,
  colorLabel: "",
  denier: "30",
  remarks: "",
  boxes: [box],
};

const challanRow = {
  key: "row1",
  sourceBatchId: "batch1",
  boxNo: "BOX-1",
  lotNo: "",
  denier: "30",
  colorId: null,
  colorLabel: "",
  bags: "1",
  cones: "5",
  grossKg: "10",
  baseTareKg: "",
  lessKg: "0.5",
};

const challan = {
  companyId: "company",
  challanType: "delivery" as const,
  seriesCode: "DC1",
  customHeading: "",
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
  sourceBatchId: null,
  boxNo: "",
  lotNo: "L1",
};

const sendRow = { ...challanRow };

const send = {
  companyId: "company",
  date: "2026-01-02",
  jobWorkerId: "worker",
  jobWorkerName: "Worker",
  rows: [sendRow],
};

const receiveRow = {
  key: "row1",
  boxNo: "BOX-1",
  lotNo: "L1",
  denier: "30",
  colorId: null,
  colorLabel: "",
  bags: "1",
  cones: "5",
  grossKg: "10",
  baseTareKg: "",
  lessKg: null as string | null,
  isReject: false,
  rejectNote: "",
};

const receive = {
  companyId: "company",
  date: "2026-01-02",
  jobWorkerId: "worker",
  jobWorkerName: "Worker",
  rows: [receiveRow],
};

describe("packing and challan links", () => {
  test("packing defaults its optional order and receive links", () => {
    const parsed = packingFieldsSchema.parse(packing);
    expect(parsed.orderId).toBeNull();
    expect(parsed.orderNo).toBe("");
    expect(parsed.sourceReceiveId).toBeNull();
    expect(parsed.sourceReceiveNo).toBe("");
    expect(parsed.tareItems).toEqual([]);
    expect(parsed.boxes[0]?.baseTareKg).toBe("");
    expect(parsed.boxes[0]?.lessKg).toBeNull();
    expect(
      packingFieldsSchema.safeParse({
        ...packing,
        orderId: "order-1",
        orderNo: "ORD-7",
        sourceReceiveId: "receive-1",
        sourceReceiveNo: "JWR-3",
      }).success,
    ).toBe(true);
  });

  test("a blank or zero direct tare reads as zero, so the net equals the gross", () => {
    // A typed less may stay blank or zero: the box weighed straight to net
    // keeps net = gross. A null less uses the header tare items and base tare.
    const direct = { ...box, lessKg: "" };
    expect(
      packingFieldsSchema.safeParse({ ...packing, boxes: [direct] }).success,
    ).toBe(true);
    expect(
      packingFieldsSchema.safeParse({
        ...packing,
        boxes: [{ ...direct, lessKg: "0" }],
      }).success,
    ).toBe(true);
    const blank = packingBoxWeights(direct, []);
    expect(blank.lessKg).toBe(0);
    expect(blank.netKg).toBe(blank.grossKg);
    const zero = packingBoxWeights({ ...direct, lessKg: "0" }, []);
    expect(zero.netKg).toBe(zero.grossKg);
    expect(packingBoxWeights({ ...direct, lessKg: "2" }, []).netKg).toBe(8);
    const tareItems = [
      {
        id: "tube-1",
        label: "Paper tube",
        weightKg: 0.1,
        appliesTo: "cone" as const,
      },
    ];
    expect(packingBoxWeights(box, tareItems).lessKg).toBe(0.5);
    expect(
      packingBoxWeights({ ...box, baseTareKg: "0.05" }, tareItems).lessKg,
    ).toBe(0.55);
    expect(
      packingBoxWeights({ ...box, baseTareKg: "0.05" }, tareItems).netKg,
    ).toBe(9.45);
    // The net must still land above zero.
    expect(
      packingFieldsSchema.safeParse({
        ...packing,
        boxes: [{ ...direct, grossKg: "1", lessKg: "2" }],
      }).success,
    ).toBe(false);
  });

  test("only delivery and custom challan types exist", () => {
    expect(CHALLAN_SERIES).toEqual({ delivery: "DC1", custom: "CH1" });
    expect(CHALLAN_SERIES_LABELS).toEqual({
      delivery: "Delivery challan",
      custom: "Custom challan",
    });
    expect(JOB_WORK_SERIES_LABELS).toEqual({
      send: "Job Work Challan",
      receive: "Job Work Receive",
    });
    expect(
      challanFieldsSchema.safeParse({
        ...challan,
        challanType: "return",
        seriesCode: "RT1",
      }).success,
    ).toBe(false);
    expect(
      challanSeriesSettingInputSchema.safeParse({
        series: "RT1",
        resetOnFinancialYear: false,
        challanType: "return",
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

  test("delivery challans may import packed boxes", () => {
    expect(challanFieldsSchema.safeParse(challan).success).toBe(true);
  });

  test("custom challans print loose rows only without stock or order links", () => {
    const custom = {
      ...challan,
      challanType: "custom" as const,
      seriesCode: "CH1",
      customHeading: "Job work finish",
      rows: [looseChallanRow],
    };
    expect(challanFieldsSchema.safeParse(custom).success).toBe(true);
    expect(
      challanFieldsSchema.safeParse({
        ...custom,
        rows: [challanRow],
      }).success,
    ).toBe(false);
    expect(
      challanFieldsSchema.safeParse({
        ...custom,
        orderId: "order-1",
      }).success,
    ).toBe(false);
    expect(
      challanFieldsSchema.safeParse({
        ...custom,
        orderNo: "ORD-7",
      }).success,
    ).toBe(false);
    const parsed = challanFieldsSchema.parse({
      ...custom,
      rows: [{ ...looseChallanRow, boxId: "box-1" }],
    });
    const firstRow = parsed.rows[0];
    expect(firstRow && "boxId" in firstRow).toBe(false);
    expect(parsed.orderId).toBeNull();
    expect(parsed.orderNo).toBe("");
  });

  test("a custom challan never takes a job-work or reserved series", () => {
    for (const seriesCode of ["JW1", "JWR", "DC1", "BOX"]) {
      expect(
        challanFieldsSchema.safeParse({
          ...challan,
          challanType: "custom",
          customHeading: "Custom",
          seriesCode,
          rows: [looseChallanRow],
        }).success,
      ).toBe(false);
    }
  });

  test("series settings allow JW1 but never BOX", () => {
    expect(
      challanSeriesSettingInputSchema.parse({
        series: "jw1",
        resetOnFinancialYear: true,
      }),
    ).toEqual({
      series: "JW1",
      resetOnFinancialYear: true,
      label: "",
      terms: "",
      suffix: "",
    });
    expect(
      challanSeriesSettingInputSchema.safeParse({
        series: "BOX",
        resetOnFinancialYear: true,
      }).success,
    ).toBe(false);
  });

  test("built-in series keep their type and label, custom series set their own", () => {
    // A built-in series refuses a different challanType or a label.
    expect(
      challanSeriesSettingInputSchema.safeParse({
        series: "DC1",
        resetOnFinancialYear: false,
        challanType: "custom",
      }).success,
    ).toBe(false);
    expect(
      challanSeriesSettingInputSchema.safeParse({
        series: "CH1",
        resetOnFinancialYear: false,
        label: "My label",
      }).success,
    ).toBe(false);
    // But terms, prefix, suffix and the yearly reset stay editable on
    // built-ins, including the Job Work Challan series.
    expect(
      challanSeriesSettingInputSchema.safeParse({
        series: "DC1",
        resetOnFinancialYear: true,
        terms: "1. Please do not mix lots.",
      }).success,
    ).toBe(true);
    for (const series of ["DC1", "JW1", "CH1", "JWR"]) {
      expect(
        challanSeriesSettingInputSchema.safeParse({
          series,
          resetOnFinancialYear: false,
          prefix: "KS/",
          suffix: "/26",
        }).success,
      ).toBe(true);
    }
    expect(
      challanSeriesSettingInputSchema.parse({
        series: "JW1",
        resetOnFinancialYear: true,
        challanType: "custom",
        terms: "Job work terms",
        suffix: "  /26  ",
      }),
    ).toEqual({
      series: "JW1",
      resetOnFinancialYear: true,
      challanType: "custom",
      label: "",
      terms: "Job work terms",
      suffix: "/26",
    });
    // A user-defined series takes its own label, type and terms.
    const custom = challanSeriesSettingInputSchema.parse({
      series: "smp",
      resetOnFinancialYear: true,
      label: "Sample Pass",
      challanType: "custom",
      terms: "1. Sample not for sale.",
      suffix: " A ",
    });
    expect(custom).toEqual({
      series: "SMP",
      resetOnFinancialYear: true,
      label: "Sample Pass",
      challanType: "custom",
      terms: "1. Sample not for sale.",
      suffix: "A",
    });
  });

  test("series suffix trims, defaults blank and stops at 24 characters", () => {
    expect(
      challanSeriesSettingInputSchema.parse({
        series: "DC1",
        resetOnFinancialYear: false,
      }).suffix,
    ).toBe("");
    expect(
      challanSeriesSettingInputSchema.safeParse({
        series: "DC1",
        resetOnFinancialYear: false,
        suffix: "x".repeat(MAX_SERIES_SUFFIX_LENGTH),
      }).success,
    ).toBe(true);
    expect(
      challanSeriesSettingInputSchema.safeParse({
        series: "DC1",
        resetOnFinancialYear: false,
        suffix: "x".repeat(MAX_SERIES_SUFFIX_LENGTH + 1),
      }).success,
    ).toBe(false);
    expect(formatOperationNumber("DC1", 1)).toBe("DC1-1");
    expect(formatOperationNumber("DC1-", 2, "  A ")).toBe("DC1-2A");
    expect(formatOperationNumber("JW1", 7, "/26")).toBe("JW1-7/26");
    expect(formatOperationNumber("KS/", 12, "/26")).toBe("KS/12/26");
    expect(formatOperationNumber("CH1", 3, "   ")).toBe("CH1-3");
  });

  test("series prefix trims, stays optional, allows blank and stops at 24 characters", () => {
    expect(
      challanSeriesSettingInputSchema.parse({
        series: "DC1",
        resetOnFinancialYear: false,
      }),
    ).not.toHaveProperty("prefix");
    expect(
      challanSeriesSettingInputSchema.parse({
        series: "DC1",
        resetOnFinancialYear: false,
        prefix: "  KS/  ",
      }).prefix,
    ).toBe("KS/");
    expect(
      challanSeriesSettingInputSchema.parse({
        series: "DC1",
        resetOnFinancialYear: false,
        prefix: "",
      }).prefix,
    ).toBe("");
    expect(
      challanSeriesSettingInputSchema.safeParse({
        series: "DC1",
        resetOnFinancialYear: false,
        prefix: "x".repeat(MAX_SERIES_PREFIX_LENGTH),
      }).success,
    ).toBe(true);
    expect(
      challanSeriesSettingInputSchema.safeParse({
        series: "DC1",
        resetOnFinancialYear: false,
        prefix: "x".repeat(MAX_SERIES_PREFIX_LENGTH + 1),
      }).success,
    ).toBe(false);
    expect(formatOperationNumber("", 1)).toBe("1");
    expect(formatOperationNumber("   ", 2, "/26")).toBe("2/26");
    expect(formatOperationNumber("KS/", 3)).toBe("KS/3");
    expect(formatOperationNumber("DC1", 4, "A")).toBe("DC1-4A");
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
      reason: "",
      totalRows: 1,
      totalBags: 1,
    };
    expect(
      challanRecordSchema.parse({
        ...challan,
        ...recordBase,
        challanNo: number,
      }).challanNo,
    ).toBe(number);
    expect(
      jobWorkSendRecordSchema.parse({
        ...send,
        ...recordBase,
        sendNo: number,
      }).sendNo,
    ).toBe(number);
    const receiveRecord = jobWorkReceiveRecordSchema.parse({
      ...receive,
      ...recordBase,
      receiveNo: number,
      sendLinks: [{ sendId: "send-1", sendNo: number }],
      totalGoodKg: 10,
      totalRejectKg: 0,
    });
    expect(receiveRecord.receiveNo).toBe(number);
    expect(receiveRecord.sendLinks[0]?.sendNo).toBe(number);
    expect(
      packingFieldsSchema.parse({
        ...packing,
        sourceReceiveNo: number,
      }).sourceReceiveNo,
    ).toBe(number);
  });

  test("packing totals exclude reject boxes and keep their info separate", () => {
    const good = {
      ...box,
      key: "good",
      boxNo: "BOX-1",
      grossKg: "10",
      cones: "5",
      lessKg: "1",
      isReject: false,
    };
    const reject = {
      ...box,
      key: "reject",
      boxNo: "BOX-2",
      grossKg: "4",
      cones: "2",
      lessKg: "1",
      isReject: true,
      rejectNote: "Off shade",
    };
    expect(packingTotals([good, reject], [])).toEqual({
      totalBoxes: 1,
      totalCones: 5,
      totalGrossKg: 10,
      totalLessKg: 1,
      totalNetKg: 9,
      rejectBoxes: 1,
      rejectNetKg: 3,
    });
    expect(packingTotals([reject], [])).toEqual({
      totalBoxes: 0,
      totalCones: 0,
      totalGrossKg: 0,
      totalLessKg: 0,
      totalNetKg: 0,
      rejectBoxes: 1,
      rejectNetKg: 3,
    });
    const tareItems = [
      {
        id: "tube-1",
        label: "Paper tube",
        weightKg: 0.1,
        appliesTo: "cone" as const,
      },
    ];
    expect(
      packingTotals(
        [
          { ...good, lessKg: null },
          { ...reject, lessKg: null },
        ],
        tareItems,
      ),
    ).toEqual({
      totalBoxes: 1,
      totalCones: 5,
      totalGrossKg: 10,
      totalLessKg: 0.5,
      totalNetKg: 9.5,
      rejectBoxes: 1,
      rejectNetKg: 3.8,
    });
  });

  test("old stored records with removed fields still parse", () => {
    // Schemas strip unknown keys, so old rows read fine without carrying
    // removed transport and reference values into the current record.
    const legacy = challanRecordSchema.parse({
      ...challan,
      brokerId: "broker-1",
      broker: "Old Broker",
      buyersOrderNo: "BUY-OLD",
      invoiceNo: "INV-OLD",
      hsnCode: "5402",
      orderId: "order-1",
      orderNo: "ORD-7",
      consigneePartyId: "party-2",
      consigneeName: "Surat Weaver",
      consigneeAddress: "Pandesara GIDC",
      throughPartyId: "party-3",
      through: "Ratan Transport",
      ppRrMrNo: "PP-12",
      lrNo: "LR-34",
      vehicleNo: "GJ-05-AB-1234",
      driver: "Ramesh",
      ewayBillNo: "987654321000",
      id: "challan-1",
      revision: 1,
      updatedAt: "2026-01-02T00:00:00.000Z",
      totalCones: 5,
      totalGrossKg: 10,
      totalLessKg: 0.5,
      totalNetKg: 9.5,
      challanNo: "DC1-1",
      financialYear: "FY 2026-27",
      reason: "",
      totalRows: 1,
      totalBags: 1,
    });
    expect(legacy.challanNo).toBe("DC1-1");
    expect(legacy.orderId).toBe("order-1");
    expect(legacy.orderNo).toBe("ORD-7");
    expect("brokerId" in legacy).toBe(false);
    expect("broker" in legacy).toBe(false);
    expect("buyersOrderNo" in legacy).toBe(false);
    expect("invoiceNo" in legacy).toBe(false);
    expect("hsnCode" in legacy).toBe(false);
    expect("consigneeName" in legacy).toBe(false);
    expect("through" in legacy).toBe(false);
    expect("vehicleNo" in legacy).toBe(false);
    expect("ewayBillNo" in legacy).toBe(false);

    const legacySend = jobWorkSendRecordSchema.parse({
      ...send,
      vehicleNo: "GJ-05-AB-1234",
      id: "send-1",
      revision: 1,
      updatedAt: "2026-01-02T00:00:00.000Z",
      totalCones: 5,
      totalGrossKg: 10,
      totalLessKg: 0.5,
      totalNetKg: 9.5,
      sendNo: "JW1-1",
      financialYear: "FY 2026-27",
      reason: "",
      totalRows: 1,
      totalBags: 1,
    });
    expect(legacySend.sendNo).toBe("JW1-1");
    expect("vehicleNo" in legacySend).toBe(false);
  });
});

describe("challan tare formula", () => {
  const looseRow = {
    key: "loose1",
    sourceBatchId: null,
    boxNo: "",
    lotNo: "L1",
    denier: "30",
    colorId: null,
    colorLabel: "",
    bags: "1",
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

  test("formula tare follows cones and header items", () => {
    expect(challanRowWeights(looseRow, tareItems)).toEqual({
      grossKg: 25,
      lessKg: 2.2,
      netKg: 22.8,
    });
    const breakdown = challanTareBreakdown(looseRow, tareItems);
    expect(breakdown.mode).toBe("formula");
    expect(breakdown.cones).toBe(20);
    expect(breakdown.items).toEqual([
      {
        id: "tube-1",
        label: "Paper tube",
        weightKg: 0.1,
        appliesTo: "cone",
        totalKg: 2,
      },
    ]);
    expect(breakdown.baseTareKg).toBe(0.2);
    expect(breakdown.formulaLessKg).toBe(2.2);
    expect(breakdown.lessKg).toBe(2.2);
    expect(breakdown.netKg).toBe(22.8);
  });

  test("mixes per-cone and per-row items with the row base tare", () => {
    const header = [
      {
        id: "tube-1",
        label: "Paper tube",
        weightKg: 0.1,
        appliesTo: "cone" as const,
      },
      {
        id: "tube-2",
        label: "PVC tube",
        weightKg: 0.042,
        appliesTo: "cone" as const,
      },
      {
        id: "box-1",
        label: "Carton",
        weightKg: 0.35,
        appliesTo: "row" as const,
      },
    ];
    const row = { ...looseRow, cones: "10", grossKg: "15", baseTareKg: "0.05" };
    expect(challanRowWeights(row, header)).toEqual({
      grossKg: 15,
      lessKg: 1.82,
      netKg: 13.18,
    });
    const breakdown = challanTareBreakdown(row, header);
    expect(breakdown.items.map((item) => item.totalKg)).toEqual([
      1, 0.42, 0.35,
    ]);
    expect(breakdown.baseTareKg).toBe(0.05);
    expect(breakdown.formulaLessKg).toBe(1.82);
  });

  test("per-row items count with blank or zero cones while per-cone items read zero", () => {
    const header = [
      {
        id: "tube-1",
        label: "Paper tube",
        weightKg: 0.1,
        appliesTo: "cone" as const,
      },
      {
        id: "box-1",
        label: "Carton",
        weightKg: 0.35,
        appliesTo: "row" as const,
      },
    ];
    for (const cones of ["", "0"]) {
      const row = { ...looseRow, cones, baseTareKg: "" };
      expect(challanRowWeights(row, header)).toEqual({
        grossKg: 25,
        lessKg: 0.35,
        netKg: 24.65,
      });
      const breakdown = challanTareBreakdown(row, header);
      expect(breakdown.mode).toBe("formula");
      expect(breakdown.items.map((item) => item.totalKg)).toEqual([0, 0.35]);
      expect(breakdown.formulaLessKg).toBe(0.35);
    }
  });

  test("an empty header leaves the formula tare at zero", () => {
    expect(challanRowWeights({ ...looseRow, baseTareKg: "" }, [])).toEqual({
      grossKg: 25,
      lessKg: 0,
      netKg: 25,
    });
    expect(challanRowWeights(looseRow)).toEqual({
      grossKg: 25,
      lessKg: 0.2,
      netKg: 24.8,
    });
    const breakdown = challanTareBreakdown({ ...looseRow, baseTareKg: "" }, []);
    expect(breakdown.mode).toBe("zero");
    expect(breakdown.items).toEqual([]);
    expect(breakdown.formulaLessKg).toBe(0);
  });

  test("a typed row tare overrides the header formula but keeps it for edit mode", () => {
    const direct = { ...looseRow, lessKg: "2.5" };
    expect(challanRowWeights(direct, tareItems)).toEqual({
      grossKg: 25,
      lessKg: 2.5,
      netKg: 22.5,
    });
    const directBreakdown = challanTareBreakdown(direct, tareItems);
    expect(directBreakdown.mode).toBe("direct");
    expect(directBreakdown.formulaLessKg).toBe(2.2);
    expect(directBreakdown.lessKg).toBe(2.5);

    const cleared = { ...looseRow, lessKg: "" };
    expect(challanRowWeights(cleared, tareItems)).toEqual({
      grossKg: 25,
      lessKg: 0,
      netKg: 25,
    });
    const clearedBreakdown = challanTareBreakdown(cleared, tareItems);
    expect(clearedBreakdown.mode).toBe("direct");
    expect(clearedBreakdown.formulaLessKg).toBe(2.2);
    expect(clearedBreakdown.lessKg).toBe(0);

    const zero = { ...looseRow, lessKg: "0" };
    expect(challanRowWeights(zero, tareItems)).toEqual({
      grossKg: 25,
      lessKg: 0,
      netKg: 25,
    });
    const zeroBreakdown = challanTareBreakdown(zero, tareItems);
    expect(zeroBreakdown.mode).toBe("direct");
    expect(zeroBreakdown.formulaLessKg).toBe(2.2);
    expect(zeroBreakdown.lessKg).toBe(0);
  });

  test("a packed box row keeps its saved tare and ignores header items and row base tare", () => {
    const packedRow = {
      ...looseRow,
      sourceBatchId: "batch1",
      boxNo: "BOX-1",
      baseTareKg: "5",
      lessKg: "0.6",
    };
    expect(challanRowWeights(packedRow, tareItems)).toEqual({
      grossKg: 25,
      lessKg: 0.6,
      netKg: 24.4,
    });
    const breakdown = challanTareBreakdown(packedRow, tareItems);
    expect(breakdown.mode).toBe("packed");
    expect(breakdown.items).toEqual([]);
    expect(breakdown.baseTareKg).toBe(0);
    expect(breakdown.formulaLessKg).toBe(0);
    expect(breakdown.lessKg).toBe(0.6);
    expect(
      challanRowWeights({ ...packedRow, lessKg: null }, tareItems).lessKg,
    ).toBe(0);
    expect(
      challanRowWeights({ ...packedRow, lessKg: "" }, tareItems).lessKg,
    ).toBe(0);
  });

  test("challan schema defaults header tare and applies formula to null rows", () => {
    const parsed = challanFieldsSchema.parse({
      ...challan,
      rows: [looseRow],
    });
    expect(parsed.tareItems).toEqual([]);
    expect(parsed.rows[0]?.baseTareKg).toBe("0.2");
    expect(parsed.rows[0]?.lessKg).toBeNull();
    const withFormula = challanFieldsSchema.parse({
      ...challan,
      tareItems,
      rows: [looseRow],
    });
    expect(withFormula.tareItems).toEqual(tareItems);
    expect(withFormula.rows[0]?.baseTareKg).toBe("0.2");
  });

  test("challan schema rejects a row whose header tare reaches its gross", () => {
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

describe("job work send", () => {
  test("defaults its optional links and header fields", () => {
    const parsed = jobWorkSendFieldsSchema.parse(send);
    expect(parsed.dueDate).toBeNull();
    expect(parsed.orderId).toBeNull();
    expect(parsed.orderNo).toBe("");
    expect(parsed.closedManually).toBe(false);
  });

  test("a loose row needs a lot or box number and a denier", () => {
    expect(
      jobWorkSendFieldsSchema.safeParse({
        ...send,
        rows: [{ ...sendRow, sourceBatchId: null, lotNo: "", boxNo: "" }],
      }).success,
    ).toBe(false);
    expect(
      jobWorkSendFieldsSchema.safeParse({
        ...send,
        rows: [{ ...sendRow, sourceBatchId: null, lotNo: "L1" }],
      }).success,
    ).toBe(true);
  });

  test("rejects duplicate keys and zero net weight", () => {
    expect(
      jobWorkSendFieldsSchema.safeParse({
        ...send,
        rows: [sendRow, sendRow],
      }).success,
    ).toBe(false);
    expect(
      jobWorkSendFieldsSchema.safeParse({
        ...send,
        rows: [{ ...sendRow, grossKg: "0.5", lessKg: "0.5" }],
      }).success,
    ).toBe(false);
  });

  test("a send row stores only gross and direct less weights", () => {
    const parsed = jobWorkSendFieldsSchema.parse({
      ...send,
      rows: [{ ...sendRow, baseTareKg: "1" }],
    });
    expect(parsed.rows[0] && "baseTareKg" in parsed.rows[0]).toBe(false);
    expect(parsed.rows[0]?.lessKg).toBe("0.5");
  });

  test("reads direct weights with a blank less as zero", () => {
    expect(directRowWeights("10", "")).toEqual({
      grossKg: 10,
      lessKg: 0,
      netKg: 10,
    });
    expect(directRowWeights("10", "0.5")).toEqual({
      grossKg: 10,
      lessKg: 0.5,
      netKg: 9.5,
    });
  });

  test("closing a send asks for a revision and a flag", () => {
    expect(jobWorkSendCloseSchema.parse({ revision: 2, closed: true })).toEqual(
      {
        revision: 2,
        closed: true,
      },
    );
  });

  test("reads a saved send with its totals and derived pending state", () => {
    const parsed = jobWorkSendRecordSchema.parse({
      ...send,
      dueDate: null,
      orderId: null,
      orderNo: "",
      remarks: "",
      closedManually: false,
      id: "send-1",
      revision: 1,
      updatedAt: "2026-01-02T00:00:00.000Z",
      totalCones: 5,
      totalGrossKg: 10,
      totalLessKg: 0.5,
      totalNetKg: 9.5,
      sendNo: "JW1-1",
      financialYear: "FY 2026-27",
      reason: "",
      totalRows: 1,
      totalBags: 1,
      receivedGoodKg: 9,
      pendingStatus: "partial",
    });
    expect(parsed.pendingStatus).toBe("partial");
    expect(parsed.totalNetKg).toBe(9.5);
  });
});

describe("job work receive", () => {
  test("defaults tares, links and switches", () => {
    const parsed = jobWorkReceiveFieldsSchema.parse(receive);
    expect(parsed.sendLinks).toEqual([]);
    expect(parsed.closeLinkedSends).toBe(false);
    expect(parsed.alreadyPacked).toBe(false);
    expect(parsed.tareItems).toEqual([]);
  });

  test("already packed cartons need a cone count", () => {
    expect(
      jobWorkReceiveFieldsSchema.safeParse({
        ...receive,
        alreadyPacked: true,
        rows: [{ ...receiveRow, cones: "" }],
      }).success,
    ).toBe(false);
  });

  test("a blank direct tare reads as zero and formula tare uses header items", () => {
    const blank = jobWorkReceiveRowSchema.parse({ ...receiveRow, lessKg: "" });
    expect(blank.lessKg).toBe("");
    const tareItems = [
      {
        id: "tube-1",
        label: "Paper tube",
        weightKg: 0.1,
        appliesTo: "cone" as const,
      },
    ];
    const row = { ...receiveRow, baseTareKg: "0.2", lessKg: null };
    expect(
      jobWorkReceiveFieldsSchema.safeParse({
        ...receive,
        tareItems,
        rows: [row],
      }).success,
    ).toBe(true);
    expect(packingBoxWeights(row, tareItems)).toEqual({
      grossKg: 10,
      lessKg: 0.7,
      netKg: 9.3,
      cones: 5,
    });
  });

  test("the computed net weight must be more than zero", () => {
    expect(
      jobWorkReceiveFieldsSchema.safeParse({
        ...receive,
        rows: [{ ...receiveRow, grossKg: "0" }],
      }).success,
    ).toBe(false);
  });

  test("applies per-row tare items even with zero cones", () => {
    const tareItems = [
      {
        id: "box-1",
        label: "Carton",
        weightKg: 0.3,
        appliesTo: "row" as const,
      },
    ];
    const row = { ...receiveRow, cones: "", lessKg: null };
    expect(
      jobWorkReceiveFieldsSchema.safeParse({
        ...receive,
        tareItems,
        rows: [row],
      }).success,
    ).toBe(true);
    expect(packingBoxWeights(row, tareItems)).toEqual({
      grossKg: 10,
      lessKg: 0.3,
      netKg: 9.7,
      cones: 0,
    });
  });

  test("links each pending send once", () => {
    expect(
      jobWorkReceiveFieldsSchema.safeParse({
        ...receive,
        sendLinks: [{ sendId: "send-1" }, { sendId: "send-1" }],
      }).success,
    ).toBe(false);
  });

  test("reads a saved receive with box batch ids and packing progress", () => {
    const parsed = jobWorkReceiveRecordSchema.parse({
      ...receive,
      id: "receive-1",
      revision: 1,
      updatedAt: "2026-01-02T00:00:00.000Z",
      totalCones: 5,
      totalGrossKg: 10,
      totalLessKg: 0,
      totalNetKg: 10,
      receiveNo: "JWR-1",
      financialYear: "FY 2026-27",
      reason: "",
      rows: [{ ...receiveRow, batchId: "batch-1" }],
      totalRows: 1,
      totalBags: 1,
      totalGoodKg: 10,
      totalRejectKg: 0,
      packedKg: 4,
      remainingToPackKg: 6,
    });
    expect(parsed.rows[0]?.batchId).toBe("batch-1");
    expect(parsed.remainingToPackKg).toBe(6);
  });
});
