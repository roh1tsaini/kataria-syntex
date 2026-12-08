import { asc, inArray, sql } from "drizzle-orm";
import type { JobSend } from "@kataria-syntex/shared/job-work";
import { introducesOrdinaryWorkerReturn } from "@kataria-syntex/shared/worker-arrival";
import { resolveWorkerBalance } from "@kataria-syntex/shared/worker-balance";
import type { WorkerArrivalInput } from "@kataria-syntex/shared/worker-arrival";
import type { WorkerReturnContribution } from "@kataria-syntex/shared/worker-return";
import { workerSendBalances } from "../db/worker-returns";
import type { Transaction } from "../lib/db";
import { JobWorkError } from "./job-work-calculations";

function adjust(current: number, removed: number, added: number): number {
  if (
    ![current, removed, added].every(
      (count) => Number.isSafeInteger(count) && count >= 0,
    ) ||
    current < removed
  )
    throw new JobWorkError("job_work_conflict");
  const next = current - removed + added;
  if (!Number.isSafeInteger(next)) throw new JobWorkError("job_work_conflict");
  return next;
}

function cones(input: WorkerArrivalInput | null, sendId: string) {
  let known = 0;
  let unknown = 0;
  let nonComparable = 0;
  for (const output of input?.outputs ?? []) {
    if (output.matchingStatus !== "matched") continue;
    for (const link of output.sourceLinks) {
      if (link.sendId !== sendId) continue;
      if (link.coneRelation !== "same") nonComparable++;
      else {
        const count =
          link.cones ?? (output.sourceLinks.length === 1 ? output.cones : null);
        if (count === null) unknown++;
        else known = adjust(known, 0, count);
      }
    }
  }
  return { known, unknown, nonComparable };
}

/** Apply the difference for one arrival, not its full quantity again after matching or weighing. */
export async function applyWorkerArrivalBalances(
  tx: Transaction,
  sends: JobSend[],
  before: {
    arrival: WorkerArrivalInput;
    contributions: WorkerReturnContribution[];
  } | null,
  after: {
    arrival: WorkerArrivalInput;
    contributions: WorkerReturnContribution[];
  },
  now: string,
) {
  const ids = [
    ...new Set(
      [...(before?.contributions ?? []), ...after.contributions].map(
        (item) => item.sendId,
      ),
    ),
  ].sort();
  if (ids.length === 0) return;
  const currents = await tx
    .select()
    .from(workerSendBalances)
    .where(inArray(workerSendBalances.sendId, ids))
    .orderBy(asc(workerSendBalances.sendId))
    .for("update");
  const currentById = new Map(currents.map((row) => [row.sendId, row]));
  const writes: (typeof workerSendBalances.$inferInsert)[] = [];
  for (const id of ids) {
    const send = sends.find((item) => item.id === id);
    if (!send) throw new JobWorkError("invalid_job_work");
    const removed = before?.contributions.find((item) => item.sendId === id);
    const added = after.contributions.find((item) => item.sendId === id);
    const current = currentById.get(id);
    if (
      (!current && removed) ||
      (current &&
        (current.companyId !== send.companyId ||
          current.workerId !== send.workerId ||
          current.sentNetKg !== send.netKg ||
          current.sentCones !== send.cones))
    )
      throw new JobWorkError("job_work_conflict");
    // Physical completion ends ordinary arrivals even while missing cases stay
    // open, so both markers block a first ordinary return; recovered yarn and
    // edits that add no ordinary portion still pass.
    if (
      (current?.closedAt != null || current?.physicalCompleteAt != null) &&
      (!added ||
        introducesOrdinaryWorkerReturn(
          before?.arrival ?? null,
          after.arrival,
          id,
        ))
    )
      throw new JobWorkError("worker_send_closed");
    const previous = resolveWorkerBalance({
      sentNetKg: send.netKg,
      receivedKnownNetKg: current?.receivedKnownNetKg ?? 0,
      unknownReturnCount: current?.unknownReturnCount ?? 0,
      settledMissingKnownNetKg: current?.settledMissingKnownNetKg ?? 0,
      unknownMissingSettlementCount:
        current?.unknownMissingSettlementCount ?? 0,
      closed: current?.closedAt !== null && current?.closedAt !== undefined,
    });
    const knownGrams = adjust(
      Math.round(previous.receivedKnownNetKg * 1000),
      Math.round((removed?.knownNetKg ?? 0) * 1000),
      Math.round((added?.knownNetKg ?? 0) * 1000),
    );
    const removedCones = cones(before?.arrival ?? null, id);
    const addedCones = cones(after.arrival, id);
    const values = {
      receivedKnownNetKg: knownGrams / 1000,
      unknownReturnCount: adjust(
        previous.unknownReturnCount,
        Number(removed?.hasUnknownWeight ?? false),
        Number(added?.hasUnknownWeight ?? false),
      ),
      returnedSameConesKnown: adjust(
        current?.returnedSameConesKnown ?? 0,
        removedCones.known,
        addedCones.known,
      ),
      unknownSameConeReturnCount: adjust(
        current?.unknownSameConeReturnCount ?? 0,
        removedCones.unknown,
        addedCones.unknown,
      ),
      nonComparableReturnCount: adjust(
        current?.nonComparableReturnCount ?? 0,
        removedCones.nonComparable,
        addedCones.nonComparable,
      ),
      revision: adjust(current?.revision ?? 0, 0, 1),
      updatedAt: now,
    };
    writes.push({
      ...current,
      sendId: id,
      companyId: send.companyId,
      workerId: send.workerId,
      sentNetKg: send.netKg,
      sentCones: send.cones,
      ...values,
    });
  }
  // Only the canonical send ID is unique here. Metadata, settlements and closure
  // were checked under the lock and are not overwritten by the duplicate branch.
  await tx
    .insert(workerSendBalances)
    .values(writes)
    .onDuplicateKeyUpdate({
      set: {
        receivedKnownNetKg: sql`values(received_known_net_kg)`,
        unknownReturnCount: sql`values(unknown_return_count)`,
        returnedSameConesKnown: sql`values(returned_same_cones_known)`,
        unknownSameConeReturnCount: sql`values(unknown_same_cone_return_count)`,
        nonComparableReturnCount: sql`values(non_comparable_return_count)`,
        revision: sql`values(revision)`,
        updatedAt: sql`values(updated_at)`,
      },
    });
}
