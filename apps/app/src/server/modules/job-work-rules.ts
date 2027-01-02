/** Job Work sums and shapes that need no database. Dev mode uses them too. */
import type {
  JobWorkLotStateRecord,
  JobWorkRejectItem,
  JobWorkReturnCreate,
  JobWorkWorkerSummary,
} from "@kataria-syntex/shared/job-work-flow";
import { roundKg } from "@kataria-syntex/shared/weight";
import { RegisterError } from "./operation-register-rules";

/** Lot numbers are the same whatever their case or outer spaces. */
export const lotKey = (lotNo: string) => lotNo.trim().toLowerCase();

/** Total cones under each lot. */
export function conesByLot(
  rows: readonly { lotId: string; cones: number }[],
): Map<string, number> {
  const totals = new Map<string, number>();
  for (const row of rows)
    totals.set(row.lotId, (totals.get(row.lotId) ?? 0) + row.cones);
  return totals;
}

/** The columns a return's form fills. */
export const returnFields = (
  input: Pick<JobWorkReturnCreate, "date"> & Partial<JobWorkReturnCreate>,
) => ({
  date: input.date,
  cones: input.cones ?? null,
  kg: input.kg ?? null,
  rejectedCones: input.rejectedCones ?? 0,
  rejectedKg: input.rejectedKg ?? 0,
  note: input.note ?? "",
});

type AssignedFields = {
  colorId: string | null;
  allocations: readonly { orderId: string; cones: number | null }[];
};

/** Whether a lot already has the color and orders a form is saving. */
export const sameAssignment = (
  now: AssignedFields,
  input: Partial<AssignedFields>,
) =>
  (input.colorId === undefined || input.colorId === now.colorId) &&
  (input.allocations === undefined ||
    (input.allocations.length === now.allocations.length &&
      input.allocations.every(
        ({ orderId, cones }, index) =>
          now.allocations[index]?.orderId === orderId &&
          now.allocations[index].cones === cones,
      )));

/** Whether a return already holds what a form is saving. */
export const sameReturn = (
  now: ReturnType<typeof returnFields>,
  fields: ReturnType<typeof returnFields>,
) =>
  now.date === fields.date &&
  now.cones === fields.cones &&
  now.kg === fields.kg &&
  now.rejectedCones === fields.rejectedCones &&
  now.rejectedKg === fields.rejectedKg &&
  now.note === fields.note;

/**
 * Refuses a form filled from a lot someone else has changed since. A save that
 * is already there is the same one again after a lost answer.
 */
export function assertLotSeen(
  lot: { updatedAt: string },
  lotUpdatedAt: string | undefined,
  alreadySaved = false,
): void {
  if (
    lotUpdatedAt !== undefined &&
    lotUpdatedAt !== lot.updatedAt &&
    !alreadySaved
  )
    throw new RegisterError("operation_revision_changed", 409);
}

/** The cone counts a box had most often, up to 8. */
export function usualCones(
  lots: readonly { denier: string; boxes: readonly { cones: string }[] }[],
  denier: string | undefined,
): number[] {
  const wanted = denier?.trim().toLowerCase();
  const counts = new Map<number, number>();
  for (const lot of lots) {
    if (wanted && lot.denier.trim().toLowerCase() !== wanted) continue;
    for (const box of lot.boxes) {
      const cones = Number(box.cones);
      if (cones > 0) counts.set(cones, (counts.get(cones) ?? 0) + 1);
    }
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1] || b[0] - a[0])
    .slice(0, 8)
    .map(([cones]) => cones);
}

/** A lot as the rejects list shows it, or nothing when none are left. */
export function rejectItem(lot: JobWorkLotStateRecord): JobWorkRejectItem[] {
  if (lot.availableRejectsCones <= 0) return [];
  return [
    {
      lotId: lot.id,
      recordId: lot.recordId,
      lotNo: lot.lotNo,
      date: lot.date,
      jobWorkerId: lot.jobWorkerId,
      jobWorkerName: lot.jobWorkerName,
      denier: lot.denier,
      colorId: lot.colorId,
      colorLabel: lot.colorLabel,
      rejectedCones: lot.rejectedCones,
      rejectedKg: lot.rejectedKg,
      redyedCones: lot.redyedFromCones,
      removedCones: lot.rejectsRemovedCones,
      availableCones: lot.availableRejectsCones,
      allocations: lot.allocations,
    },
  ];
}

type WorkerLot = Pick<
  JobWorkLotStateRecord,
  | "jobWorkerId"
  | "jobWorkerName"
  | "date"
  | "closedAt"
  | "sentCones"
  | "sentKg"
  | "goodCones"
  | "goodKg"
  | "rejectedCones"
  | "rejectedKg"
  | "lostCones"
  | "lostKg"
  | "pendingCones"
  | "pendingKg"
  | "counted"
> & { hasOrder: boolean };

/** What each job worker was sent, gave back and still has. */
export function summarizeWorkers(
  lots: Iterable<WorkerLot>,
): JobWorkWorkerSummary[] {
  const byWorker = new Map<string, JobWorkWorkerSummary>();
  for (const lot of lots) {
    const summary = byWorker.get(lot.jobWorkerId) ?? {
      jobWorkerId: lot.jobWorkerId,
      jobWorkerName: lot.jobWorkerName,
      sentCones: 0,
      sentKg: 0,
      goodCones: 0,
      goodKg: 0,
      rejectedCones: 0,
      rejectedKg: 0,
      lostCones: 0,
      lostKg: 0,
      pendingCones: 0,
      pendingKg: 0,
      lotsOut: 0,
      conesOutNoOrder: 0,
      uncountedLots: 0,
      oldestOpenDate: null,
    };
    byWorker.set(lot.jobWorkerId, summary);
    summary.sentCones += lot.sentCones ?? 0;
    summary.sentKg = roundKg(summary.sentKg + (lot.sentKg ?? 0));
    summary.goodCones += lot.goodCones ?? 0;
    summary.goodKg = roundKg(summary.goodKg + (lot.goodKg ?? 0));
    summary.rejectedCones += lot.rejectedCones;
    summary.rejectedKg = roundKg(summary.rejectedKg + lot.rejectedKg);
    summary.lostCones += lot.lostCones;
    summary.lostKg = roundKg(summary.lostKg + lot.lostKg);
    summary.pendingCones += lot.pendingCones ?? 0;
    summary.pendingKg = roundKg(summary.pendingKg + (lot.pendingKg ?? 0));
    if (!lot.counted) summary.uncountedLots += 1;
    if (lot.closedAt !== null) continue;
    summary.lotsOut += 1;
    if (!lot.hasOrder) summary.conesOutNoOrder += lot.pendingCones ?? 0;
    if (!summary.oldestOpenDate || lot.date < summary.oldestOpenDate)
      summary.oldestOpenDate = lot.date;
  }
  return [...byWorker.values()].sort((a, b) =>
    a.jobWorkerName.localeCompare(b.jobWorkerName),
  );
}
