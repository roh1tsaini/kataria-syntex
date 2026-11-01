import { describe, expect, test } from "bun:test";
import {
  jobSendSchema,
  jobSendRecordSchema,
  pendingJobKg,
  type JobSend,
  type JobReceiptInput,
} from "@kataria-syntex/shared";
import {
  jobConeBatches,
  receiptAllocation,
  splitJobWeight,
} from "./job-work-calculations";

export function sampleSend(): JobSend {
  return jobSendRecordSchema.parse({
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
    bags: 0,
    cones: 100,
    capacityCones: 100,
    alertDays: 3,
    kgBasis: "unknown",
    tubeTare: null,
    bagTare: null,
    manualLess: true,
    remarks: null,
    byName: "User",
    createdAt: "2026-10-25T00:00:00.000Z",
    rows: [
      {
        id: "row",
        batchId: "row",
        colorId: null,
        colorName: null,
        cones: 100,
        kg: 10,
        bags: 0,
        receivedCones: 0,
        coveredKg: 0,
      },
    ],
    receipts: [],
  });
}
const input = (
  value: Partial<JobReceiptInput["rows"][number]> = {},
): JobReceiptInput["rows"][number] => ({
  sendRowId: "row",
  full: false,
  cones: 40,
  coveredKg: null,
  returnedKg: null,
  colorId: null,
  lotNo: null,
  ...value,
});

describe("job-work allocation", () => {
  test("split weights conserve grams across partial capacity and uneven batches", () => {
    expect(jobConeBatches(321, 80)).toEqual([80, 80, 80, 80, 1]);
    for (const kg of [0.005, 1.001, 1000.007]) {
      const weights = splitJobWeight(kg, [1, 1, 1]);
      expect(
        weights.reduce((sum, weight) => sum + Math.round(weight * 1000), 0),
      ).toBe(Math.round(kg * 1000));
      expect(weights.every((weight) => weight > 0)).toBe(true);
    }
  });
  test("raw sends retain unknown cones and cap the number of dye batches", () => {
    expect(jobConeBatches(null, 80)).toEqual([null]);
    expect(() => jobConeBatches(201, 1)).toThrow("invalid_job_work");
    expect(() => splitJobWeight(0.001, [1, 1])).toThrow("invalid_job_work");
  });
  test("measured gain does not consume extra sent weight", () => {
    const send = sampleSend();
    const row = send.rows[0];
    if (!row) throw new Error("Missing row");
    expect(receiptAllocation(send, row, input({ returnedKg: 4.3 }))).toEqual({
      cones: 40,
      coveredKg: 4,
      returnedKg: 4.3,
      stockKg: 4.3,
    });
    expect(
      pendingJobKg({
        ...send,
        rows: [{ ...row, coveredKg: 4, receivedCones: 40 }],
      }),
    ).toBe(6);
  });
  test("a full return without weight carries only the outstanding portion", () => {
    const send = sampleSend();
    const source = send.rows[0];
    if (!source) throw new Error("Missing row");
    const row = { ...source, coveredKg: 4, receivedCones: 40 };
    expect(
      receiptAllocation(send, row, input({ full: true, cones: null })),
    ).toEqual({ cones: 60, coveredKg: 6, returnedKg: null, stockKg: 6 });
    expect(() =>
      receiptAllocation(send, row, input({ full: true, cones: 50 })),
    ).toThrow("invalid_job_work");
  });
  test("over-receipts and a repeated completed return are rejected", () => {
    const send = sampleSend();
    const source = send.rows[0];
    if (!source) throw new Error("Missing row");
    expect(() =>
      receiptAllocation(send, source, input({ cones: 101 })),
    ).toThrow("invalid_job_work");
    expect(() =>
      receiptAllocation(
        send,
        { ...source, coveredKg: 10, receivedCones: 100 },
        input({ full: true }),
      ),
    ).toThrow("job_work_conflict");
  });
  test("raw partial returns distinguish covered sent weight from actual returned kg", () => {
    const send = sampleSend();
    const source = send.rows[0];
    if (!source) throw new Error("Missing row");
    const row = { ...source, cones: null };
    expect(
      receiptAllocation(
        send,
        row,
        input({ cones: null, coveredKg: 5, returnedKg: 5.4 }),
      ),
    ).toMatchObject({ coveredKg: 5, stockKg: 5.4 });
    expect(() => receiptAllocation(send, row, input({ cones: null }))).toThrow(
      "invalid_job_work",
    );
  });
  test("tube-inclusive returns deduct copied tare, unknown basis does not", () => {
    const send = sampleSend();
    const row = send.rows[0];
    if (!row) throw new Error("Missing row");
    send.tubeTare = { name: "PVC", grams: 25 };
    send.kgBasis = "includes_tubes";
    expect(
      receiptAllocation(send, row, input({ returnedKg: 4.8 })).stockKg,
    ).toBe(3.8);
    expect(() =>
      receiptAllocation(send, row, input({ returnedKg: 0.9 })),
    ).toThrow("invalid_job_work");
    send.kgBasis = "unknown";
    expect(
      receiptAllocation(send, row, input({ returnedKg: 4.8 })).stockKg,
    ).toBe(4.8);
  });
  test("successive partial cone returns reconcile to the exact last gram", () => {
    const send = sampleSend();
    const row = send.rows[0];
    if (!row) throw new Error("Missing row");
    row.cones = 3;
    row.kg = 1.001;
    const portions: number[] = [];
    for (let i = 0; i < 3; i++) {
      const result = receiptAllocation(send, row, input({ cones: 1 }));
      portions.push(result.coveredKg);
      row.receivedCones++;
      row.coveredKg =
        Math.round((row.coveredKg + result.coveredKg) * 1000) / 1000;
    }
    expect(portions).toEqual([0.334, 0.333, 0.334]);
    expect(row.coveredKg).toBe(1.001);
  });
  test("send input rejects fractional cones, malformed dates and sub-gram weights", () => {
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
    expect(jobSendSchema.safeParse(value).success).toBe(true);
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
