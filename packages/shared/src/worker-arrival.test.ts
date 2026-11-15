import { expect, test } from "bun:test";
import {
  introducesOrdinaryWorkerReturn,
  requiresWorkerArrivalCorrectionReason,
  workerArrivalCreateSchema,
  workerArrivalPageSchema,
  type WorkerArrivalInput,
} from "./worker-arrival";
const portion = (recovered = false): WorkerArrivalInput["outputs"][number] => ({
  id: crypto.randomUUID(),
  recovered,
  matchingStatus: "matched",
  measurements: { grossKg: null, tareKg: null, netKg: 5 },
  qcStatus: "good",
  lotNo: null,
  denier: null,
  colorId: null,
  bags: null,
  cones: null,
  sourceLinks: [
    { sendId: "send", netKg: null, coneRelation: "unknown", cones: null },
  ],
});
const arrival = (outputs: ReturnType<typeof portion>[]) =>
  workerArrivalCreateSchema.parse({
    id: crypto.randomUUID(),
    companyId: "company",
    workerId: "worker",
    date: "2026-11-09",
    challanNo: null,
    notes: null,
    measurements: { grossKg: null, tareKg: null, netKg: null },
    outputs,
  });
test("arrival pages require an explicit bounded unchecked QC count", () => {
  const row = {
    id: crypto.randomUUID(),
    companyId: "company",
    workerId: "worker",
    date: "2026-11-09",
    challanNo: null,
    notes: null,
    netKg: null,
    revision: 1,
    matchingStatus: "matched",
    portionCount: 2,
    pendingRecoveryPortionCount: 0,
    failedPortionCount: 1,
  };
  const page = (uncheckedPortionCount: unknown) => ({
    arrivals: [{ ...row, uncheckedPortionCount }],
    nextCursor: null,
  });
  expect(workerArrivalPageSchema.safeParse(page(0)).success).toBe(true);
  expect(workerArrivalPageSchema.safeParse(page(1)).success).toBe(true);
  for (const count of [undefined, -1, 0.5, 201])
    expect(workerArrivalPageSchema.safeParse(page(count)).success).toBe(false);
});
test("recovery is explicit, not a missing-field compatibility default", () => {
  const input = arrival([portion()]);
  const { recovered: _removed, ...missing } = input.outputs[0] ?? portion();
  expect(
    workerArrivalCreateSchema.safeParse({ ...input, outputs: [missing] })
      .success,
  ).toBe(false);
});
test("closed-send recovery checks each newly matched physical portion", () => {
  const old = arrival([portion()]);
  expect(introducesOrdinaryWorkerReturn(null, old, "send")).toBe(true);
  const added = portion(true);
  expect(
    introducesOrdinaryWorkerReturn(
      old,
      { ...old, outputs: [...old.outputs, added] },
      "send",
    ),
  ).toBe(false);
  expect(
    introducesOrdinaryWorkerReturn(
      old,
      { ...old, outputs: [...old.outputs, { ...added, recovered: false }] },
      "send",
    ),
  ).toBe(true);
  const unmatched = {
    ...old,
    outputs: old.outputs.map((item) => ({
      ...item,
      matchingStatus: "needs_matching" as const,
    })),
  };
  expect(introducesOrdinaryWorkerReturn(unmatched, old, "send")).toBe(true);
  expect(
    introducesOrdinaryWorkerReturn(
      unmatched,
      {
        ...old,
        outputs: old.outputs.map((item) => ({ ...item, recovered: true })),
      },
      "send",
    ),
  ).toBe(false);
});
test("correcting a recovery marker requires a reason; measurement correction is not a second return", () => {
  const old = arrival([portion(true)]);
  const changed = {
    ...old,
    outputs: old.outputs.map((item) => ({ ...item, recovered: false })),
  };
  expect(requiresWorkerArrivalCorrectionReason(old, changed)).toBe(true);
  const weighed = {
    ...old,
    outputs: old.outputs.map((item) => ({
      ...item,
      measurements: { ...item.measurements, netKg: 4 },
    })),
  };
  expect(introducesOrdinaryWorkerReturn(old, weighed, "send")).toBe(false);
  expect(requiresWorkerArrivalCorrectionReason(old, weighed)).toBe(true);
});
