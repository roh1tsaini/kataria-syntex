import { describe, expect, test } from "bun:test";
import {
  jobSendRecordSchema,
  jobSendSchema,
} from "@kataria-syntex/shared/job-work";
import { jobConeBatches } from "./job-work-calculations";

describe("job-work cone planning", () => {
  test("plans capacity-sized cone groups and a partial final group", () => {
    expect(jobConeBatches(321, 80)).toEqual([80, 80, 80, 80, 1]);
  });

  test("keeps unknown cones and uses the full count without a capacity", () => {
    expect(jobConeBatches(null, 80)).toEqual([null]);
    expect(jobConeBatches(201, null)).toEqual([201]);
  });

  test("caps the planned group count", () => {
    expect(() => jobConeBatches(201, 1)).toThrow("invalid_job_work");
  });
});

describe("job-work schemas", () => {
  test("send snapshots require allMaterialMoved and keep planned groups count-only", () => {
    const snapshot = {
      id: "send",
      companyId: "company",
      number: "JW1-1",
      date: "2026-10-25",
      workerId: "worker",
      workerName: "Worker",
      workerAddress: null,
      workerGstin: null,
      companyName: "Company",
      companyAddress: null,
      companyGstin: null,
      companyPan: null,
      companyMobile: null,
      companyTerms: null,
      ownerId: "company",
      ownerType: "company",
      ownerName: "Company",
      sourceBatchId: "source",
      lotNo: "LOT-1",
      denier: "150/48",
      material: "soft",
      grossKg: 10,
      lessKg: 0,
      netKg: 10,
      allMaterialMoved: false,
      bags: 0,
      cones: 100,
      capacityCones: 100,
      alertDays: 3,
      tubeTare: null,
      bagTare: null,
      manualLess: true,
      remarks: null,
      byName: "User",
      createdAt: "2026-10-25T00:00:00.000Z",
      rows: [
        {
          id: "planned-group-1",
          colorId: null,
          colorName: null,
          cones: 100,
        },
      ],
    };

    expect(jobSendRecordSchema.parse(snapshot).rows).toEqual(snapshot.rows);
    expect(
      jobSendRecordSchema.safeParse({
        ...snapshot,
        allMaterialMoved: undefined,
      }).success,
    ).toBe(false);
  });

  test("send input retains its defaults and validates weights, dates, and cones", () => {
    const value = {
      id: crypto.randomUUID(),
      companyId: "company",
      workerId: "worker",
      sourceBatchId: "source",
      date: "2026-10-28",
      material: "raw",
      grossKg: 1,
      manualLessKg: 0,
      cones: null,
      bags: 0,
      tubeTareId: null,
      bagTareId: null,
      colorIds: [null],
      remarks: null,
    };

    expect(jobSendSchema.parse(value).allMaterialMoved).toBe(false);
    expect(
      jobSendSchema.parse({ ...value, allMaterialMoved: true })
        .allMaterialMoved,
    ).toBe(true);
    expect(jobSendSchema.safeParse({ ...value, grossKg: 0.0001 }).success).toBe(
      false,
    );
    expect(
      jobSendSchema.safeParse({ ...value, date: "2026-02-30" }).success,
    ).toBe(false);
    expect(
      jobSendSchema.safeParse({ ...value, material: "soft", cones: 3.5 })
        .success,
    ).toBe(false);
  });
});
