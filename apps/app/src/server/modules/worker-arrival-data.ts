import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gt,
  inArray,
  lt,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { jobSendRecordSchema } from "@kataria-syntex/shared/job-work";
import {
  resolveWorkerReturn,
  workerReturnInputSchema,
} from "@kataria-syntex/shared/worker-return";
import {
  workerArrivalCreateSchema,
  workerArrivalDisplayNetKg,
  workerArrivalPageSchema,
  workerArrivalRecordSchema,
} from "@kataria-syntex/shared/worker-arrival";
import type {
  WorkerArrivalInput,
  WorkerArrivalListCriteria,
  WorkerArrivalPage,
} from "@kataria-syntex/shared/worker-arrival";
import { jobSends, parties } from "../db/schema";
import {
  workerArrivals,
  workerReturnOutputs,
  workerReturnSources,
} from "../db/worker-returns";
import type { Database, Db } from "../lib/db";
import { JobWorkError } from "./job-work-calculations";
import {
  containsWord,
  oppositeDirection,
  registerAfter,
  registerBefore,
  registerOrder,
  registerWords,
} from "../lib/register-read";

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

type ArrivalOutput = typeof workerReturnOutputs.$inferSelect;
type ArrivalLink = typeof workerReturnSources.$inferSelect;

/** Positions are dense and unique, and one arrival stays bounded. */
function checkedOutputs(outputs: ArrivalOutput[]): ArrivalOutput[] {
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
  return outputs;
}

/** Every link names a send of this company, worker and source batch. */
async function loadArrivalSends(
  db: Db,
  links: readonly ArrivalLink[],
  companyId: string,
  workerId: string,
  lock = false,
) {
  const sends = await loadWorkerSends(
    db,
    links.map((link) => link.sendId),
    companyId,
    workerId,
    lock,
  );
  for (const link of links) {
    const send = sends.find((item) => item.id === link.sendId);
    if (!send || send.sourceBatchId !== link.sourceBatchId)
      throw new JobWorkError("job_work_conflict");
  }
  return sends;
}

/** One read per table, each locked with the caller's transaction. */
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
  const outputs = checkedOutputs(
    await (lock ? outputsQuery.for("update") : outputsQuery),
  );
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
  const sends = await loadArrivalSends(
    db,
    links,
    companyId,
    header.workerId,
    lock,
  );
  return { header, outputs, links, sends };
}

type WorkerArrivalState = Awaited<ReturnType<typeof loadWorkerArrivalState>>;

/**
 * The same state from one snapshot: a save landing between two table reads can
 * pair a fresh header with portions it never saw, so the page read joins the
 * header, its portions and their links instead. TiDB answers the join from one
 * statement and one snapshot, then the referenced sends ride one more read.
 * Portions and links repeat once per join row, so they are deduplicated by
 * their own primary keys and keep the order the register already relied on.
 */
async function readArrivalState(
  db: Database,
  id: string,
  companyId: string,
): Promise<WorkerArrivalState> {
  const rows = await db
    .select({
      header: workerArrivals,
      output: workerReturnOutputs,
      link: workerReturnSources,
    })
    .from(workerArrivals)
    .leftJoin(
      workerReturnOutputs,
      eq(workerReturnOutputs.arrivalId, workerArrivals.id),
    )
    .leftJoin(
      workerReturnSources,
      eq(workerReturnSources.outputId, workerReturnOutputs.id),
    )
    .where(
      and(eq(workerArrivals.id, id), eq(workerArrivals.companyId, companyId)),
    )
    .orderBy(
      asc(workerReturnOutputs.position),
      asc(workerReturnOutputs.id),
      asc(workerReturnSources.outputId),
      asc(workerReturnSources.sendId),
    );
  const [first] = rows;
  if (!first) throw new JobWorkError("not_found");
  const outputs = new Map<string, ArrivalOutput>();
  const links = new Map<string, Map<string, ArrivalLink>>();
  for (const row of rows) {
    if (row.output) outputs.set(row.output.id, row.output);
    const link = row.link;
    if (!link) continue;
    const bySend = links.get(link.outputId) ?? new Map<string, ArrivalLink>();
    bySend.set(link.sendId, link);
    links.set(link.outputId, bySend);
  }
  const portions = checkedOutputs([...outputs.values()]);
  const sources = [...links.values()].flatMap((bySend) => [...bySend.values()]);
  const sends = await loadArrivalSends(
    db,
    sources,
    companyId,
    first.header.workerId,
  );
  return { header: first.header, outputs: portions, links: sources, sends };
}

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
    ...(header.workerInvoiceNo
      ? { workerInvoiceNo: header.workerInvoiceNo }
      : {}),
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
      ...(output.gainKg !== null ? { gainKg: output.gainKg } : {}),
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

/**
 * Read-only, so it opens no transaction: one joined statement reads the header,
 * its portions and their links from a single snapshot in one round trip, and
 * the referenced sends ride one more bounded read. A snapshot transaction would
 * add a begin and a commit round trip to a pure page read.
 */
export function readWorkerArrival(db: Database, id: string, companyId: string) {
  return readArrivalState(db, id, companyId).then(workerArrivalRecord);
}

/** Bounded header and portion reads avoid loading every arrival's source history. */
export async function listWorkerArrivals(
  db: Database,
  companyId: string,
  before?: NonNullable<WorkerArrivalPage["nextCursor"]>,
  criteria?: WorkerArrivalListCriteria,
): Promise<WorkerArrivalPage> {
  // Read-only: independent reads run concurrently instead of one snapshot transaction.
  const workerName = sql<string>`lower(coalesce(${parties.name}, 'Worker unavailable'))`;
  const sort = criteria?.sort ?? "date";
  const direction = criteria?.direction ?? "desc";
  const words = registerWords(criteria?.q);
  const edge = before?.edge ?? "next";
  const reverse = Boolean(before && edge === "prev");
  const outputs = (matched: boolean) =>
    exists(
      db
        .select({ id: workerReturnOutputs.id })
        .from(workerReturnOutputs)
        .where(
          and(
            eq(workerReturnOutputs.arrivalId, workerArrivals.id),
            (matched ? eq : ne)(workerReturnOutputs.matchingStatus, "matched"),
          ),
        ),
    );
  const matchingLabel = sql`case when not ${outputs(false)} then 'matched' when ${outputs(true)} then 'partly matched' else 'needs matching' end`;
  const qcOutput = (status: "unchecked" | "failed") =>
    exists(
      db
        .select({ id: workerReturnOutputs.id })
        .from(workerReturnOutputs)
        .where(
          and(
            eq(workerReturnOutputs.arrivalId, workerArrivals.id),
            eq(workerReturnOutputs.qcStatus, status),
          ),
        ),
    );
  const qcLabel = sql`concat(case when ${qcOutput("unchecked")} then 'awaiting qc ' else '' end, case when ${qcOutput("failed")} then 'failed portion' else '' end)`;
  const formattedDate = sql<string>`concat(${workerArrivals.date}, ' ', coalesce(date_format(${workerArrivals.date}, '%e %b %Y'), ''))`;
  const matching = and(
    eq(workerArrivals.companyId, companyId),
    ...words.map((word) =>
      containsWord(
        word,
        workerName,
        workerArrivals.challanNo,
        workerArrivals.workerInvoiceNo,
        workerArrivals.notes,
        workerArrivals.id,
        matchingLabel,
        qcLabel,
        formattedDate,
      ),
    ),
  );
  const forwardDateTie = before
    ? or(
        lt(workerArrivals.date, before.date),
        and(
          eq(workerArrivals.date, before.date),
          lt(workerArrivals.id, before.id),
        ),
      )
    : undefined;
  const backwardDateTie = before
    ? or(
        gt(workerArrivals.date, before.date),
        and(
          eq(workerArrivals.date, before.date),
          gt(workerArrivals.id, before.id),
        ),
      )
    : undefined;
  const sortField = sort === "worker" ? workerName : workerArrivals.date;
  // A receipt left unweighed shows its weighed portions instead, so the
  // summary sums the same figure the rows display.
  const portionTotals = db
    .select({
      arrivalId: workerReturnOutputs.arrivalId,
      kg: sql<number | null>`sum(${workerReturnOutputs.netKg})`.as(
        "portion_net_kg",
      ),
      count: sql<number>`count(*)`.mapWith(Number).as("portion_count"),
      matched:
        sql<number>`count(case when ${workerReturnOutputs.matchingStatus} = 'matched' then 1 end)`
          .mapWith(Number)
          .as("matched_count"),
    })
    .from(workerReturnOutputs)
    .groupBy(workerReturnOutputs.arrivalId)
    .as("portion_totals");
  const rowsQuery = db
    .select({
      id: workerArrivals.id,
      companyId: workerArrivals.companyId,
      workerId: workerArrivals.workerId,
      date: workerArrivals.date,
      challanNo: workerArrivals.challanNo,
      workerInvoiceNo: workerArrivals.workerInvoiceNo,
      notes: workerArrivals.notes,
      netKg: workerArrivals.netKg,
      revision: workerArrivals.revision,
      workerName: workerName.as("register_worker_name"),
      workerDisplayName: parties.name,
    })
    .from(workerArrivals)
    .leftJoin(parties, eq(parties.id, workerArrivals.workerId))
    .where(
      and(
        matching,
        before
          ? reverse
            ? registerBefore(
                sortField,
                direction,
                sort === "worker" ? (before.worker ?? "") : before.date,
                sort === "worker"
                  ? backwardDateTie
                  : gt(workerArrivals.id, before.id),
              )
            : registerAfter(
                sortField,
                direction,
                sort === "worker" ? (before.worker ?? "") : before.date,
                sort === "worker"
                  ? forwardDateTie
                  : lt(workerArrivals.id, before.id),
              )
          : undefined,
      ),
    )
    .orderBy(
      ...(reverse
        ? [
            ...registerOrder(sortField, oppositeDirection(direction)),
            ...(sort === "worker" ? [asc(workerArrivals.date)] : []),
            asc(workerArrivals.id),
          ]
        : [
            ...registerOrder(sortField, direction),
            ...(sort === "worker" ? [desc(workerArrivals.date)] : []),
            desc(workerArrivals.id),
          ]),
    )
    .limit(51);
  const companyCountQuery = db
    .select({ total: count() })
    .from(workerArrivals)
    .where(eq(workerArrivals.companyId, companyId));
  const summaryQuery = db
    .select({
      totalMatching: count(),
      netKg:
        sql<number>`round(coalesce(sum(coalesce(${workerArrivals.netKg}, ${portionTotals.kg}, 0)), 0), 3)`
          .mapWith(Number)
          .as("received_kg"),
      unweighedCount:
        sql<number>`count(case when coalesce(${workerArrivals.netKg}, ${portionTotals.kg}) is null then 1 end)`
          .mapWith(Number)
          .as("unweighed_count"),
      partlyMatchedCount:
        sql<number>`count(case when ${portionTotals.matched} > 0 and ${portionTotals.matched} < ${portionTotals.count} then 1 end)`
          .mapWith(Number)
          .as("partly_matched_count"),
      needsMatchingCount:
        sql<number>`count(case when coalesce(${portionTotals.matched}, 0) = 0 then 1 end)`
          .mapWith(Number)
          .as("needs_matching_count"),
    })
    .from(workerArrivals)
    // The matching predicate reads the worker name, so the summary needs
    // the same party join the rows query uses.
    .leftJoin(parties, eq(parties.id, workerArrivals.workerId))
    .leftJoin(portionTotals, eq(portionTotals.arrivalId, workerArrivals.id))
    .where(matching);

  const [rows, companyCountRows, summaryRows] = await Promise.all([
    rowsQuery,
    criteria && words.length ? companyCountQuery : Promise.resolve(null),
    criteria ? summaryQuery : Promise.resolve([]),
  ]);
  const headers = reverse ? rows.slice(0, 50).reverse() : rows.slice(0, 50);
  const portions = headers.length
    ? await db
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
      ...(header.workerDisplayName
        ? { workerName: header.workerDisplayName }
        : {}),
      date: header.date,
      challanNo: header.challanNo,
      ...(header.workerInvoiceNo
        ? { workerInvoiceNo: header.workerInvoiceNo }
        : {}),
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
  const first = headers[0];
  const last = headers.at(-1);
  const hasMore = rows.length > 50;
  const makeCursor = (row: (typeof headers)[number], cursorEdge?: "prev") => ({
    date: row.date,
    id: row.id,
    ...(sort === "worker" ? { worker: row.workerName } : {}),
    ...(cursorEdge ? { edge: cursorEdge } : {}),
  });
  // The summary aggregate already counts the matching rows, so the page
  // total comes from it instead of a second identical count query.
  const totalMatching = criteria
    ? (summaryRows[0]?.totalMatching ?? 0)
    : undefined;
  const total = criteria
    ? companyCountRows
      ? (companyCountRows[0]?.total ?? 0)
      : totalMatching
    : undefined;
  return workerArrivalPageSchema.parse({
    arrivals,
    nextCursor:
      (reverse ? Boolean(last) : hasMore && Boolean(last)) && last
        ? makeCursor(last)
        : null,
    prevCursor:
      (reverse ? hasMore && Boolean(first) : Boolean(before && first)) && first
        ? makeCursor(first, "prev")
        : null,
    ...(total !== undefined ? { total } : {}),
    ...(totalMatching !== undefined ? { totalMatching } : {}),
    ...(summaryRows[0] ? { summary: summaryRows[0] } : {}),
  });
}
