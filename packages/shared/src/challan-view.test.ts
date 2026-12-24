import { describe, expect, test } from "bun:test";
import {
  challanTitle,
  deliveryChallanView,
  jobWorkSendView,
} from "./challan-view";
import {
  challanRecordSchema,
  type ChallanRecord,
  type JobWorkSendRecord,
} from "./challan";

const record: JobWorkSendRecord = {
  id: "send-1",
  revision: 1,
  updatedAt: "2026-01-02T00:00:00.000Z",
  companyId: "company",
  date: "2026-01-02",
  dueDate: null,
  jobWorkerId: "worker",
  jobWorkerName: "Shree Dyers",
  orderId: null,
  orderNo: "ORD-7",
  deliveryLocationId: null,
  deliveryLocationLabel: "",
  remarks: "Dye deep",
  closedManually: false,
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
  sendNo: "JW1-5",
  financialYear: "FY 2026-27",
  reason: "",
  totalRows: 1,
  totalBags: 1,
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

describe("job work send print view", () => {
  test("prints as a Job Work Challan with the worker as party", () => {
    const view = jobWorkSendView(record, sources);
    expect(view.title).toBe("Job Work Challan");
    expect(view.number).toBe("JW1-5");
    expect(view.party.name).toBe("Shree Dyers");
    expect(view.orderNo).toBe("ORD-7");
    expect("buyersOrderNo" in view).toBe(false);
    expect(view.remarks).toBe("Dye deep");
    expect(view.copies).toEqual(["Original", "Duplicate"]);
    expect(view.rows[0]).toEqual({
      boxNo: "1596",
      bags: 1,
      cheese: 5,
      grossKg: 10,
      lessKg: 0.5,
      netKg: 9.5,
      denier: "30",
      color: "Coffee",
      lotNo: "L1",
    });
  });

  test("prints the job worker delivery address with the saved label as fallback", () => {
    const worker = {
      kind: "party" as const,
      id: "worker",
      name: "Shree Dyers",
      address: "Surat",
      gstin: "",
      mobile: "",
      locations: [{ id: "loc1", address: "Unit 1, GIDC" }],
      jobWorker: null,
      city: "",
      state: "",
    };
    expect(
      jobWorkSendView(
        {
          ...record,
          deliveryLocationId: "loc1",
          deliveryLocationLabel: "Saved label",
        },
        { ...sources, jobWorker: worker },
      ).deliveryAt,
    ).toEqual({ address: "Unit 1, GIDC" });
    expect(
      jobWorkSendView(
        {
          ...record,
          deliveryLocationId: "removed-loc",
          deliveryLocationLabel: "Saved label",
        },
        { ...sources, jobWorker: worker },
      ).deliveryAt,
    ).toEqual({ address: "Saved label" });
    expect(
      jobWorkSendView(
        {
          ...record,
          deliveryLocationId: "loc1",
          deliveryLocationLabel: "Saved label",
        },
        sources,
      ).deliveryAt,
    ).toEqual({ address: "Saved label" });
    expect(jobWorkSendView(record, sources).deliveryAt).toBeNull();
  });

  test("adds a triplicate when asked", () => {
    expect(
      jobWorkSendView(record, sources, { triplicate: true }).copies,
    ).toEqual(["Original", "Duplicate", "Triplicate"]);
  });

  test("prints only trimmed series terms and leaves blank terms empty", () => {
    expect(
      jobWorkSendView(record, {
        ...sources,
        seriesTerms: "  Line one\nLine two  ",
      }).firm.terms,
    ).toBe("Line one\nLine two");
    expect(
      jobWorkSendView(record, { ...sources, seriesTerms: "   " }).firm.terms,
    ).toBe("");
    expect(jobWorkSendView(record, sources).firm.terms).toBe("");
  });

  test("never prints reject rows on a job work challan", () => {
    const rejectRow = {
      ...record.rows[0],
      key: "row2",
      boxNo: "BOX-2",
      lotNo: "REJECTED",
      isReject: true,
    };
    const view = jobWorkSendView(
      { ...record, rows: [...record.rows, rejectRow] },
      sources,
    );
    expect(view.rows).toHaveLength(1);
    expect(view.rows[0]?.lotNo).toBe("L1");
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
});
