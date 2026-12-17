import { describe, expect, test } from "bun:test";
import { jobWorkSendView } from "./challan-view";
import type { JobWorkSendRecord } from "./packing-challan";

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
  vehicleNo: "GJ-05-1234",
  remarks: "Dye deep",
  closedManually: false,
  rows: [
    {
      key: "row1",
      sourceBatchId: "batch1",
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
    expect(view.buyersOrderNo).toBe("ORD-7");
    expect(view.vehicleNo).toBe("GJ-05-1234");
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

  test("adds a triplicate when asked", () => {
    expect(
      jobWorkSendView(record, sources, { triplicate: true }).copies,
    ).toEqual(["Original", "Duplicate", "Triplicate"]);
  });
});
