import { describe, expect, test } from "bun:test";
import { challanTitle, deliveryChallanView, jobWorkView } from "./challan-view";
import { challanRecordSchema, type ChallanRecord } from "./challan";
import type { JobWorkRecord } from "./job-work-flow";

const record: JobWorkRecord = {
  id: "jw-0",
  revision: 1,
  updatedAt: "2026-01-02T00:00:00.000Z",
  companyId: "company",
  date: "2026-01-02",
  jobWorkerId: "worker",
  jobWorkerName: "Shree Dyers",
  deliveryLocationId: null,
  deliveryLocationLabel: "",
  remarks: "Dye deep",
  makeChallan: true,
  lots: [
    {
      key: "lot1",
      id: "lot-1",
      lotNo: "L1",
      denier: "30",
      colorId: null,
      colorLabel: "Coffee",
      allocations: [
        {
          orderId: "order-7",
          orderLineId: "line-7",
          orderNo: "ORD-7",
          partyName: "Shree Textiles",
          cones: 5,
        },
      ],
      redyeOf: [],
      boxes: [
        {
          key: "row1",
          boxNo: "BOX-1596",
          cones: "5",
          grossKg: "10",
          tareKg: "0.5",
        },
      ],
      sentCones: 5,
      sentKg: 9.5,
      isRedye: false,
    },
  ],
  challanNo: "JW1-5",
  financialYear: "FY 2026-27",
  reason: "",
  totalLots: 1,
  totalBoxes: 1,
  totalCones: 5,
  totalGrossKg: 10,
  totalLessKg: 0.5,
  totalNetKg: 9.5,
};

const sources = {
  company: null,
  companyName: "Kataria Syntex",
  jobWorker: null,
  colors: new Map(),
};

describe("job work print view", () => {
  test("prints as a Job Work Challan with the worker as party", () => {
    const view = jobWorkView(record, sources);
    expect(view.title).toBe("Job Work Challan");
    expect(view.number).toBe("JW1-5");
    expect(view.party.name).toBe("Shree Dyers");
    expect(view.orderNo).toBe("ORD-7");
    expect("buyersOrderNo" in view).toBe(false);
    expect(view.remarks).toBe("Dye deep");
    expect(view.copies).toEqual(["Original", "Duplicate"]);
    expect(view.rows[0]).toEqual({
      boxNo: "1596",
      bags: null,
      cheese: 5,
      grossKg: 10,
      lessKg: 0.5,
      netKg: 9.5,
      denier: "30",
      color: "Coffee",
      lotNo: "L1",
    });
  });

  test("prints the saved address snapshot under the party name without duplicating it", () => {
    const worker = {
      kind: "party" as const,
      id: "worker",
      name: "Shree Dyers",
      gstin: "",
      mobile: "",
      locations: [{ id: "loc1", address: "Unit 1, GIDC" }],
    };
    const saved = jobWorkView(
      {
        ...record,
        deliveryLocationId: "loc1",
        deliveryLocationLabel: "Saved snapshot address",
      },
      { ...sources, jobWorker: worker },
    );
    expect(saved.party.address).toBe("Saved snapshot address");
    expect("deliveryAt" in saved).toBe(false);

    const removed = jobWorkView(
      {
        ...record,
        deliveryLocationId: "removed-loc",
        deliveryLocationLabel: "Saved snapshot address",
      },
      { ...sources, jobWorker: worker },
    );
    expect(removed.party.address).toBe("Saved snapshot address");

    const none = jobWorkView(record, { ...sources, jobWorker: worker });
    expect(none.party.address).toBe("");
  });

  test("jobWorkView groups boxes by lot and refuses No challan records", () => {
    const jwRecord = {
      companyId: "company",
      date: "2026-01-02",
      jobWorkerId: "worker",
      jobWorkerName: "Shree Dyers",
      deliveryLocationId: "loc1",
      deliveryLocationLabel: "Unit 1, GIDC",
      remarks: "",
      makeChallan: true,
      id: "jw-1",
      revision: 1,
      updatedAt: "2026-01-02T00:00:00.000Z",
      challanNo: "JW1-9",
      financialYear: "FY 2026-27",
      reason: "",
      lots: [
        {
          key: "l1",
          id: "lot-1",
          lotNo: "101",
          denier: "150/48",
          colorId: null,
          colorLabel: "",
          allocations: [],
          redyeOf: [],
          boxes: [
            {
              key: "b1",
              boxNo: "1",
              cones: "30",
              grossKg: "32.5",
              tareKg: "2.5",
            },
          ],
          isRedye: false,
          sentCones: 30,
          sentKg: 30,
        },
        {
          key: "l2",
          id: "lot-2",
          lotNo: "102",
          denier: "75/36",
          colorId: "c1",
          colorLabel: "Red",
          allocations: [],
          redyeOf: [],
          boxes: [
            {
              key: "b2",
              boxNo: "2",
              cones: "40",
              grossKg: "44",
              tareKg: "4",
            },
          ],
          isRedye: false,
          sentCones: 40,
          sentKg: 40,
        },
      ],
      totalLots: 2,
      totalBoxes: 2,
      totalCones: 70,
      totalGrossKg: 76.5,
      totalLessKg: 6.5,
      totalNetKg: 70,
    };
    const view = jobWorkView(jwRecord, sources);
    expect(view.title).toBe("Job Work Challan");
    expect(view.number).toBe("JW1-9");
    expect(view.party.address).toBe("Unit 1, GIDC");
    expect(view.groupByLot).toBe(true);
    expect(view.rows.map((r) => r.lotNo)).toEqual(["101", "102"]);
    expect(view.rows[0]?.color).toBe("");
    expect(view.rows[1]?.color).toBe("Red");
    expect(() =>
      jobWorkView(
        { ...jwRecord, makeChallan: false, challanNo: null },
        sources,
      ),
    ).toThrow("no_challan");
  });

  test("prints an unweighed box with blank weights, never zero", () => {
    const [lot] = record.lots;
    if (!lot) throw new Error("Expected a lot");
    const view = jobWorkView(
      {
        ...record,
        lots: [
          {
            ...lot,
            boxes: [
              { key: "b1", boxNo: "1", cones: "50", grossKg: "", tareKg: "" },
            ],
          },
        ],
      },
      sources,
    );
    expect(view.rows[0]).toMatchObject({
      cheese: 50,
      grossKg: null,
      lessKg: null,
      netKg: null,
    });
  });

  test("adds a triplicate when asked", () => {
    expect(jobWorkView(record, sources, { triplicate: true }).copies).toEqual([
      "Original",
      "Duplicate",
      "Triplicate",
    ]);
  });

  test("prints only trimmed series terms and leaves blank terms empty", () => {
    expect(
      jobWorkView(record, {
        ...sources,
        seriesTerms: "  Line one\nLine two  ",
      }).firm.terms,
    ).toBe("Line one\nLine two");
    expect(
      jobWorkView(record, { ...sources, seriesTerms: "   " }).firm.terms,
    ).toBe("");
    expect(jobWorkView(record, sources).firm.terms).toBe("");
  });
});

const challanRecord: ChallanRecord = challanRecordSchema.parse({
  id: "challan-1",
  revision: 1,
  updatedAt: "2026-01-02T00:00:00.000Z",
  companyId: "company",
  challanType: "delivery",
  seriesCode: "DC1",
  customHeading: "",
  date: "2026-01-02",
  partyId: "party-1",
  partyName: "Shree Textiles",
  deliveryLocationId: null,
  deliveryLocationLabel: "",
  remarks: "",
  rows: [
    {
      key: "row1",
      boxNo: "BOX-1596",
      lotNo: "L1",
      denier: "30",
      colorId: null,
      colorLabel: "Coffee",
      bags: "1",
      cones: "5",
      grossKg: "10",
      lessKg: "0.5",
    },
  ],
  challanNo: "DC1-5",
  financialYear: "FY 2026-27",
  reason: "",
  totalRows: 1,
  totalBags: 1,
  totalCones: 5,
  totalGrossKg: 10,
  totalLessKg: 0.5,
  totalNetKg: 9.5,
});

describe("delivery challan print view", () => {
  test("prints the delivery and custom titles without a return type", () => {
    expect(challanTitle(challanRecord)).toBe("Delivery Challan");
    expect(
      challanTitle({
        ...challanRecord,
        challanType: "custom",
        seriesCode: "CH1",
        customHeading: "Gate Pass",
      }),
    ).toBe("Gate Pass");
    expect(
      challanTitle({
        ...challanRecord,
        challanType: "custom",
        seriesCode: "CH1",
        customHeading: "",
      }),
    ).toBe("Challan");
  });

  test("never prints reject rows on a delivery challan", () => {
    const rejectRow = {
      ...challanRecord.rows[0],
      key: "row2",
      boxNo: "BOX-2",
      lotNo: "REJECTED",
      isReject: true,
    };
    const view = deliveryChallanView(
      { ...challanRecord, rows: [...challanRecord.rows, rejectRow] },
      { ...sources, party: null },
    );
    expect(view.rows).toHaveLength(1);
    expect(view.rows[0]?.lotNo).toBe("L1");
  });

  test("applies saved header tare items and row base tare to loose rows", () => {
    const recordWithTare = challanRecordSchema.parse({
      ...challanRecord,
      tareItems: [
        {
          id: "tube-1",
          label: "Paper tube",
          weightKg: 0.1,
          appliesTo: "cone",
        },
      ],
      rows: [
        {
          key: "row2",
          boxNo: "",
          lotNo: "L1",
          denier: "30",
          colorId: null,
          colorLabel: "Coffee",
          bags: "1",
          cones: "10",
          grossKg: "15",
          baseTareKg: "0.05",
          lessKg: null,
        },
      ],
    });
    const view = deliveryChallanView(recordWithTare, {
      ...sources,
      party: null,
    });
    expect(view.rows[0]).toMatchObject({
      grossKg: 15,
      lessKg: 1.05,
      netKg: 13.95,
    });
  });

  test("prints only trimmed series terms and leaves blank terms empty", () => {
    expect(
      deliveryChallanView(challanRecord, {
        ...sources,
        party: null,
        seriesTerms: "  Series terms  ",
      }).firm.terms,
    ).toBe("Series terms");
    expect(
      deliveryChallanView(challanRecord, {
        ...sources,
        party: null,
        seriesTerms: "   ",
      }).firm.terms,
    ).toBe("");
    expect(
      deliveryChallanView(challanRecord, { ...sources, party: null }).firm
        .terms,
    ).toBe("");
  });

  test("groups delivery challan rows by lot while preserving first-seen lot order", () => {
    const mixed = challanRecordSchema.parse({
      ...challanRecord,
      rows: [
        { ...challanRecord.rows[0], key: "r1", boxNo: "1", lotNo: "102" },
        { ...challanRecord.rows[0], key: "r2", boxNo: "2", lotNo: "101" },
        { ...challanRecord.rows[0], key: "r3", boxNo: "3", lotNo: "102" },
      ],
    });
    const view = deliveryChallanView(mixed, { ...sources, party: null });
    expect(view.groupByLot).toBe(true);
    expect(view.rows.map((r) => `${r.lotNo}:${r.boxNo}`)).toEqual([
      "102:1",
      "102:3",
      "101:2",
    ]);
  });
});
