import { and, asc, desc, eq, inArray, lt, or } from "drizzle-orm";
import {
  jobSendRecordSchema,
  resolveWorkerReturn,
  workerReturnInputSchema,
  workerArrivalRecordSchema,
  workerArrivalCreateSchema,
  workerArrivalPageSchema,
  workerArrivalDisplayNetKg,
  type WorkerArrivalPage,
  type WorkerArrivalInput,
} from "@kataria-syntex/shared";
import { jobSends } from "../db/schema";
import {
  workerArrivals,
  workerReturnOutputs,
  workerReturnSources,
} from "../db/worker-returns";
import type { Database, Db } from "../lib/db";
import { JobWorkError } from "./job-work-calculations";

export async function loadWorkerSends(
  db: Db,
  ids: readonly string[],
  companyId: string,
  workerId: string,
  lock = false,
) {
  const unique = [...new Set(ids)].sort();
  if (unique.length > 200) throw new JobWorkError("invalid_job_work");
  if (unique.length === 0) return [];
  const query = db
    .select()
    .from(jobSends)
    .where(inArray(jobSends.id, unique))
    .orderBy(asc(jobSends.id));
  const rows = await (lock ? query.for("update") : query);
  if (rows.length !== unique.length) throw new JobWorkError("invalid_job_work");
  return rows.map((row) => {
    const data: unknown = JSON.parse(row.data);
    const send = jobSendRecordSchema.parse(data);
    if (
      row.companyId !== companyId ||
      row.workerId !== workerId ||
      send.id !== row.id ||
      send.companyId !== companyId ||
      send.workerId !== workerId ||
      send.sourceBatchId !== row.sourceBatchId
    )
      throw new JobWorkError("invalid_job_work");
    return send;
  });
}

export async function loadWorkerArrivalState(
  db: Db,
  id: string,
  companyId: string,
  lock = false,
) {
  const headerQuery = db
    .select()
    .from(workerArrivals)
    .where(
      and(eq(workerArrivals.id, id), eq(workerArrivals.companyId, companyId)),
    )
    .limit(1);
  const [header] = await (lock ? headerQuery.for("update") : headerQuery);
  if (!header) throw new JobWorkError("not_found");
  const outputsQuery = db
    .select()
    .from(workerReturnOutputs)
    .where(eq(workerReturnOutputs.arrivalId, id))
    .orderBy(asc(workerReturnOutputs.position), asc(workerReturnOutputs.id));
  const outputs = await (lock ? outputsQuery.for("update") : outputsQuery);
  if (outputs.length === 0 || outputs.length > 200)
    throw new JobWorkError("job_work_conflict");
  if (
    new Set(outputs.map((output) => output.position)).size !== outputs.length ||
    outputs.some(
      (output) =>
        !Number.isSafeInteger(output.position) ||
        output.position < 0 ||
        output.position >= outputs.length,
    )
  )
    throw new JobWorkError("job_work_conflict");
  const linksQuery = db
    .select()
    .from(workerReturnSources)
    .where(
      inArray(
        workerReturnSources.outputId,
        outputs.map((output) => output.id),
      ),
    )
    .orderBy(
      asc(workerReturnSources.outputId),
      asc(workerReturnSources.sendId),
    );
  const links = await (lock ? linksQuery.for("update") : linksQuery);
  const sends = await loadWorkerSends(
    db,
    links.map((link) => link.sendId),
    companyId,
    header.workerId,
    lock,
  );
  for (const link of links) {
    const send = sends.find((item) => item.id === link.sendId);
    if (!send || send.sourceBatchId !== link.sourceBatchId)
      throw new JobWorkError("job_work_conflict");
  }
  return { header, outputs, links, sends };
}

export type WorkerArrivalState = Awaited<
  ReturnType<typeof loadWorkerArrivalState>
>;

export function resolveArrival(
  input: WorkerArrivalInput,
  sends: Awaited<ReturnType<typeof loadWorkerSends>>,
) {
  const parsed = workerReturnInputSchema.safeParse({
    measurements: input.measurements,
    sources: sends.map((send) => ({
      sendId: send.id,
      ownerId: send.ownerId,
      ownerType: send.ownerType,
    })),
    outputs: input.outputs.map((output) => ({
      id: output.id,
      matchingStatus: output.matchingStatus,
      measurements: output.measurements,
      sourceLinks: output.sourceLinks.map((link) => ({
        sendId: link.sendId,
        netKg: link.netKg,
      })),
    })),
  });
  if (!parsed.success) throw new JobWorkError("invalid_job_work");
  return resolveWorkerReturn(parsed.data);
}

export function workerArrivalRecord(state: WorkerArrivalState) {
  const { header, outputs, links, sends } = state;
  if (
    outputs.some((output) => output.recovered !== 0 && output.recovered !== 1)
  )
    throw new JobWorkError("job_work_conflict");
  const arrival = workerArrivalCreateSchema.parse({
    id: header.id,
    companyId: header.companyId,
    workerId: header.workerId,
    date: header.date,
    challanNo: header.challanNo,
    notes: header.notes,
    measurements: {
      grossKg: header.grossKg,
      tareKg: header.tareKg,
      netKg: header.netKg,
    },
    outputs: outputs.map((output) => ({
      id: output.id,
      matchingStatus: output.matchingStatus,
      recovered: output.recovered === 1,
      qcStatus: output.qcStatus,
      lotNo: output.lotNo,
      denier: output.denier,
      colorId: output.colorId,
      bags: output.bags,
      cones: output.cones,
      measurements: {
        grossKg: output.grossKg,
        tareKg: output.tareKg,
        netKg: output.netKg,
      },
      sourceLinks: links
        .filter((link) => link.outputId === output.id)
        .map((link) => ({
          sendId: link.sendId,
          netKg: link.netKg,
          cones: link.cones,
          coneRelation: link.coneRelation,
        })),
    })),
  });
  const resolution = resolveArrival(arrival, sends);
  return workerArrivalRecordSchema.parse({
    arrival,
    revision: header.revision,
    createdBy: header.createdBy,
    updatedBy: header.updatedBy,
    createdAt: header.createdAt,
    updatedAt: header.updatedAt,
    sources: sends.map((send) => ({
      sendId: send.id,
      sourceBatchId: send.sourceBatchId,
      ownerId: send.ownerId,
      ownerType: send.ownerType,
    })),
    batches: Object.fromEntries(
      outputs.map((output) => [output.id, output.batchId]),
    ),
    matchingStatus: resolution.matchingStatus,
    contributions: resolution.contributions,
  });
}

/** A transaction keeps header, output and source reads on one consistent snapshot. */
export function readWorkerArrival(db: Database, id: string, companyId: string) {
  return db.transaction(async (tx) =>
    workerArrivalRecord(await loadWorkerArrivalState(tx, id, companyId)),
  );
}

/** Bounded header and portion reads avoid loading every arrival's source history. */
export function listWorkerArrivals(
  db: Database,
  companyId: string,
  before?: NonNullable<WorkerArrivalPage["nextCursor"]>,
) {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(workerArrivals)
      .where(
        and(
          eq(workerArrivals.companyId, companyId),
          before
            ? or(
                lt(workerArrivals.date, before.date),
                and(
                  eq(workerArrivals.date, before.date),
                  lt(workerArrivals.id, before.id),
                ),
              )
            : undefined,
        ),
      )
      .orderBy(desc(workerArrivals.date), desc(workerArrivals.id))
      .limit(51);
    const headers = rows.slice(0, 50);
    const portions = headers.length
      ? await tx
          .select({
            arrivalId: workerReturnOutputs.arrivalId,
            matchingStatus: workerReturnOutputs.matchingStatus,
            recovered: workerReturnOutputs.recovered,
            qcStatus: workerReturnOutputs.qcStatus,
            netKg: workerReturnOutputs.netKg,
          })
          .from(workerReturnOutputs)
          .where(
            inArray(
              workerReturnOutputs.arrivalId,
              headers.map((item) => item.id),
            ),
          )
      : [];
    const byArrival = new Map<string, typeof portions>();
    for (const portion of portions) {
      const group = byArrival.get(portion.arrivalId) ?? [];
      group.push(portion);
      byArrival.set(portion.arrivalId, group);
    }
    const arrivals = headers.map((header) => {
      const outputs = byArrival.get(header.id) ?? [];
      const matched = outputs.filter(
        (output) => output.matchingStatus === "matched",
      ).length;
      return {
        id: header.id,
        companyId: header.companyId,
        workerId: header.workerId,
        date: header.date,
        challanNo: header.challanNo,
        notes: header.notes,
        netKg: workerArrivalDisplayNetKg(
          header.netKg,
          outputs.map((output) => output.netKg),
        ),
        revision: header.revision,
        portionCount: outputs.length,
        pendingRecoveryPortionCount: outputs.filter(
          (output) => output.recovered === 1,
        ).length,
        uncheckedPortionCount: outputs.filter(
          (output) => output.qcStatus === "unchecked",
        ).length,
        failedPortionCount: outputs.filter(
          (output) => output.qcStatus === "failed",
        ).length,
        matchingStatus:
          matched === outputs.length
            ? "matched"
            : matched === 0
              ? "needs_matching"
              : "partially_matched",
      };
    });
    const last = headers.at(-1);
    return workerArrivalPageSchema.parse({
      arrivals,
      nextCursor:
        rows.length > 50 && last ? { date: last.date, id: last.id } : null,
    });
  });
}
