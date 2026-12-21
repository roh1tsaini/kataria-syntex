import { and, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { formatOrderNumber } from "@kataria-syntex/shared/orders-core";
import {
  packingBoxWeights,
  roundKg3,
} from "@kataria-syntex/shared/packing-challan-core";
import type {
  JobWorkPendingStatus,
  ReceiveStockChoice,
} from "@kataria-syntex/shared/packing-challan-core";
import {
  jobWorkReceiveRecordSchema,
  jobWorkSendRecordSchema,
  packingRecordSchema,
} from "@kataria-syntex/shared/packing-challan";
import type {
  JobWorkReceiveRecord,
  JobWorkSendRecord,
  PackingRecord,
} from "@kataria-syntex/shared/packing-challan";
import type { AuthContext } from "../auth/session";
import { businessTransaction } from "../auth/permissions";
import { companies, operationRecords, orders, parties } from "../db/schema";
import type { Database, Db, Transaction } from "../lib/db";
import { caseRowValues } from "../lib/case-row-values";
import { appendVersion, appendVersions } from "../lib/history";
import { bulkRowBytes, chunkBounded } from "../lib/history-counters";
import { containsWord, registerWords } from "../lib/register-read";
import { RegisterError } from "./operation-register-rules";

/**
 * A job-work party must exist; a new choice must be live, while edits and
 * restores may keep a party binned after the record was saved.
 */
export async function validateJobWorker(
  tx: Transaction,
  id: string,
  options: { allowDeleted?: boolean } = {},
): Promise<string> {
  const [party] = await tx
    .select({ id: parties.id, name: parties.name })
    .from(parties)
    .where(
      options.allowDeleted
        ? eq(parties.id, id)
        : and(eq(parties.id, id), isNull(parties.deletedAt)),
    )
    .limit(1)
    .for("update");
  if (!party) throw new RegisterError("invalid_request", 400);
  return party.name;
}

/** An optional Order link must be live in the same firm; returns its number. */
export async function validateOrderReference(
  tx: Transaction,
  company: string,
  orderId: string | null,
): Promise<string> {
  if (!orderId) return "";
  const [order] = await tx
    .select({ id: orders.id, number: orders.number })
    .from(orders)
    .where(
      and(
        eq(orders.id, orderId),
        eq(orders.companyId, company),
        isNull(orders.deletedAt),
      ),
    )
    .limit(1)
    .for("update");
  if (!order) throw new RegisterError("invalid_request", 400);
  return formatOrderNumber(order.number);
}

/** Pending weight below this reads as nothing left to receive. */
const PENDING_KG_EPSILON = 0.0005;

export type JobWorkSendCredit = {
  receivedGoodKg: number;
  receivedRejectKg: number;
  receivedCones: number;
};

function emptyCredit(): JobWorkSendCredit {
  return { receivedGoodKg: 0, receivedRejectKg: 0, receivedCones: 0 };
}

/**
 * Splits each receive across the sends it names, in link order, so a shared
 * receive is never credited whole to every linked send. A send takes at most
 * what it still has pending; weight no linked send can still hold stays
 * uncredited instead of overfilling the last send. Receives are read oldest
 * first, so the split is stable.
 */
export function allocateReceiveCredits(
  sends: readonly JobWorkSendRecord[],
  receives: readonly JobWorkReceiveRecord[],
): Map<string, JobWorkSendCredit> {
  const sendById = new Map(sends.map((send) => [send.id, send]));
  const credits = new Map<string, JobWorkSendCredit>(
    sends.map((send) => [send.id, emptyCredit()]),
  );
  const ordered = [...receives].sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
  );
  for (const receive of ordered) {
    const links = receive.sendLinks.flatMap((link) => {
      const send = sendById.get(link.sendId);
      return send ? [send] : [];
    });
    if (!links.length) continue;
    let good = receive.totalGoodKg;
    let reject = receive.totalRejectKg;
    let cones = receive.totalCones;
    for (const send of links) {
      const credit = credits.get(send.id);
      if (!credit) continue;
      const kgCapacity = Math.max(
        0,
        roundKg3(
          send.totalNetKg - credit.receivedGoodKg - credit.receivedRejectKg,
        ),
      );
      const goodShare = Math.min(good, kgCapacity);
      const rejectShare = Math.min(reject, Math.max(0, kgCapacity - goodShare));
      const coneCapacity = Math.max(0, send.totalCones - credit.receivedCones);
      const coneShare = Math.min(cones, coneCapacity);
      credit.receivedGoodKg = roundKg3(credit.receivedGoodKg + goodShare);
      credit.receivedRejectKg = roundKg3(credit.receivedRejectKg + rejectShare);
      credit.receivedCones = roundKg3(credit.receivedCones + coneShare);
      good = roundKg3(good - goodShare);
      reject = roundKg3(reject - rejectShare);
      cones = roundKg3(cones - coneShare);
    }
  }
  return credits;
}

export type JobWorkSendProgress = {
  receivedGoodKg: number;
  receivedRejectKg: number;
  receivedCones: number;
  pendingKg: number;
  pendingStatus: JobWorkPendingStatus;
};

/**
 * The one pending reading: net sent minus everything received, good or
 * reject. A send is done when that reaches zero after something came back,
 * or when it was closed by hand. The shared status list has no separate
 * "closed" value, so a closed send reads completed and callers keep the
 * closed flag for their own filters.
 *
 * The credit must be the one `allocateReceiveCredits` computed over every
 * linked send: derived from this send alone, a shared receive would read
 * whole to one send. A missing credit, or one beyond what the send holds,
 * is a job-work conflict and never a silent completed badge.
 */
export function jobWorkSendProgress(
  send: JobWorkSendRecord,
  credit: JobWorkSendCredit | undefined,
): JobWorkSendProgress {
  if (!credit) throw new RegisterError("operation_job_work_unavailable");
  const receivedGoodKg = roundKg3(credit.receivedGoodKg);
  const receivedRejectKg = roundKg3(credit.receivedRejectKg);
  const receivedKg = roundKg3(receivedGoodKg + receivedRejectKg);
  // The shared split rounds each share to grams, so a credit can drift a
  // fraction of a gram past the send; anything beyond that contradicts the
  // send rows themselves.
  if (receivedKg - send.totalNetKg > 0.01) {
    throw new RegisterError("operation_job_work_unavailable");
  }
  const pendingKg = roundKg3(Math.max(0, send.totalNetKg - receivedKg));
  const pendingStatus: JobWorkPendingStatus = send.closedManually
    ? "completed"
    : pendingKg <= PENDING_KG_EPSILON && receivedKg > 0
      ? "completed"
      : receivedKg > 0
        ? "partial"
        : "open";
  return {
    receivedGoodKg,
    receivedRejectKg,
    receivedCones: credit.receivedCones,
    pendingKg,
    pendingStatus,
  };
}

/**
 * Locks the sends a receive names, in id order, and checks they are live,
 * in the same firm and with the same job worker. A send that is already
 * closed or fully received cannot take a new link: its stock is gone. Links
 * the receive being edited already had stay allowed.
 */
export async function validateSendLinks(
  tx: Transaction,
  company: string,
  jobWorkerId: string,
  links: readonly { sendId: string }[],
  alreadyLinked: readonly { sendId: string }[] = [],
): Promise<JobWorkSendRecord[]> {
  const ids = [...new Set(links.map((link) => link.sendId))].sort();
  if (!ids.length) return [];
  const rows = await tx
    .select()
    .from(operationRecords)
    .where(
      and(
        inArray(operationRecords.id, ids),
        eq(operationRecords.kind, "job_work_send"),
        eq(operationRecords.companyId, company),
        isNull(operationRecords.deletedAt),
      ),
    )
    .orderBy(operationRecords.id)
    .for("update");
  if (rows.length !== ids.length) {
    throw new RegisterError("operation_job_work_unavailable");
  }
  const sends = rows.map((row) =>
    jobWorkSendRecordSchema.parse(JSON.parse(row.data)),
  );
  if (sends.some((send) => send.jobWorkerId !== jobWorkerId)) {
    throw new RegisterError("operation_job_work_unavailable");
  }
  const receives = await receivesForSends(tx, company, ids);
  const credits = allocateReceiveCredits(sends, receives);
  const allowed = new Set(alreadyLinked.map((link) => link.sendId));
  for (const send of sends) {
    const progress = jobWorkSendProgress(send, credits.get(send.id));
    if (
      (send.closedManually || progress.pendingStatus === "completed") &&
      !allowed.has(send.id)
    ) {
      throw new RegisterError("operation_job_work_unavailable");
    }
  }
  return sends;
}

/** Whether two send versions keep the same worker and the same sent rows. */
function sameSendRows(
  before: JobWorkSendRecord,
  after: JobWorkSendRecord,
): boolean {
  if (before.rows.length !== after.rows.length) return false;
  const nextByKey = new Map(after.rows.map((row) => [row.key, row]));
  return before.rows.every((row) => {
    const next = nextByKey.get(row.key);
    return (
      next !== undefined &&
      next.sourceBatchId === row.sourceBatchId &&
      next.boxNo === row.boxNo &&
      next.lotNo === row.lotNo &&
      next.denier === row.denier &&
      next.colorId === row.colorId &&
      next.cones === row.cones &&
      next.grossKg === row.grossKg &&
      next.lessKg === row.lessKg
    );
  });
}

/**
 * A send with live linked receives keeps its worker and its rows: a receive
 * credits what the send still holds, so removing or shrinking a sent row
 * would free a carton that is still out. Metadata edits (remarks, vehicle,
 * dueDate) stay allowed. When the worker or rows change, the same link check
 * that guards binning applies.
 */
export async function assertSendEditSafe(
  tx: Transaction,
  company: string,
  before: JobWorkSendRecord,
  after: JobWorkSendRecord,
): Promise<void> {
  if (before.jobWorkerId === after.jobWorkerId && sameSendRows(before, after))
    return;
  await assertSendLinksClear(tx, company, before.id);
}

/**
 * Close linked sends inside the receive transaction, with one version each.
 * The record writes, the version allocation and the history append all run as
 * bounded bulk statements inside the same sequential transaction, so closing
 * the 50 sends a receive can link costs a flat handful of round trips instead
 * of four to six per send. Version numbering, the before/after snapshots and
 * the rollback atomicity are exactly the single-row behavior.
 */
export async function closeSends(
  tx: Transaction,
  userId: string,
  sends: readonly JobWorkSendRecord[],
  now: string,
): Promise<void> {
  const closing = sends.filter((send) => !send.closedManually);
  if (closing.length === 0) return;
  const records = closing.map((send) => {
    const after: JobWorkSendRecord = {
      ...send,
      closedManually: true,
      revision: send.revision + 1,
      updatedAt: now,
    };
    return { before: send, after, data: JSON.stringify(after) };
  });
  for (const chunk of chunkBounded(records, (record) =>
    bulkRowBytes(record.data),
  )) {
    await tx
      .update(operationRecords)
      .set({
        data: caseRowValues(
          chunk.map((record) => ({ id: record.before.id, data: record.data })),
          "data",
          operationRecords.id,
          operationRecords.data,
        ),
        updatedAt: now,
      })
      .where(
        inArray(
          operationRecords.id,
          chunk.map((record) => record.before.id),
        ),
      );
  }
  await appendVersions(
    tx,
    records.map((record) => ({
      entity: "job_work_send",
      recordId: record.before.id,
      kind: "edit" as const,
      before: record.before,
      data: record.after,
      userId,
    })),
  );
}

/** A send leaves the bin or is binned only when no live receive names it. */
export async function assertSendLinksClear(
  tx: Transaction,
  company: string,
  sendId: string,
): Promise<void> {
  const [row] = await tx
    .select({ id: operationRecords.id })
    .from(operationRecords)
    .where(
      and(
        eq(operationRecords.kind, "job_work_receive"),
        eq(operationRecords.companyId, company),
        isNull(operationRecords.deletedAt),
        sql`json_contains(json_extract(${operationRecords.data}, '$.sendLinks[*].sendId'), json_quote(${sendId}))`,
      ),
    )
    .limit(1);
  if (row) throw new RegisterError("operation_job_work_unavailable");
}

/**
 * Receives that name any of these sends in their send links. JSON_CONTAINS
 * narrows in SQL; the parsed record decides, so no stored text is trusted.
 */
async function receivesForSends(
  db: Db,
  company: string,
  sendIds: readonly string[],
): Promise<JobWorkReceiveRecord[]> {
  if (!sendIds.length) return [];
  const rows = await db
    .select({ id: operationRecords.id, data: operationRecords.data })
    .from(operationRecords)
    .where(
      and(
        eq(operationRecords.kind, "job_work_receive"),
        eq(operationRecords.companyId, company),
        isNull(operationRecords.deletedAt),
        or(
          ...sendIds.map(
            (id) =>
              sql`json_contains(json_extract(${operationRecords.data}, '$.sendLinks[*].sendId'), json_quote(${id}))`,
          ),
        ),
      ),
    );
  return rows.flatMap((row) => {
    try {
      const parsed = jobWorkReceiveRecordSchema.safeParse(JSON.parse(row.data));
      return parsed.success ? [parsed.data] : [];
    } catch {
      return [];
    }
  });
}

/** Live sends of one firm by id, in id order; corrupt rows read as absent. */
async function liveSendsByIds(
  db: Db,
  company: string,
  ids: readonly string[],
): Promise<JobWorkSendRecord[]> {
  if (!ids.length) return [];
  const rows = await db
    .select({ id: operationRecords.id, data: operationRecords.data })
    .from(operationRecords)
    .where(
      and(
        inArray(operationRecords.id, ids),
        eq(operationRecords.kind, "job_work_send"),
        eq(operationRecords.companyId, company),
        isNull(operationRecords.deletedAt),
      ),
    )
    .orderBy(operationRecords.id);
  return rows.flatMap((row) => {
    try {
      const parsed = jobWorkSendRecordSchema.safeParse(JSON.parse(row.data));
      return parsed.success ? [parsed.data] : [];
    } catch {
      return [];
    }
  });
}

export type ReceiveLinkedSendTotals = {
  linkedSendSentKg: number;
  linkedSendCumulativeReceivedKg: number;
};

/**
 * Total sent weight of the sends a receive names and the cumulative weight of
 * every live receive linked to any of those sends. The detail banner compares
 * these totals so 60 + 50 received against a 100 kg send still warns.
 */
export async function receiveLinkedSendTotals(
  db: Db,
  company: string,
  sendIds: readonly string[],
): Promise<ReceiveLinkedSendTotals> {
  const ids = [...new Set(sendIds)].filter(Boolean);
  if (!ids.length) {
    return { linkedSendSentKg: 0, linkedSendCumulativeReceivedKg: 0 };
  }
  const sendRows = await db
    .select({ data: operationRecords.data })
    .from(operationRecords)
    .where(
      and(
        inArray(operationRecords.id, ids),
        eq(operationRecords.kind, "job_work_send"),
        eq(operationRecords.companyId, company),
        isNull(operationRecords.deletedAt),
      ),
    );
  let sentKg = 0;
  for (const row of sendRows) {
    try {
      const parsed = jobWorkSendRecordSchema.safeParse(JSON.parse(row.data));
      if (parsed.success) sentKg += parsed.data.totalNetKg;
    } catch {
      // A corrupt legacy send reads as absent from the total.
    }
  }
  const receives = await receivesForSends(db, company, ids);
  const receivedKg = receives.reduce(
    (total, receive) => total + receive.totalNetKg,
    0,
  );
  return {
    linkedSendSentKg: roundKg3(sentKg),
    linkedSendCumulativeReceivedKg: roundKg3(receivedKg),
  };
}

/** Fill each send's received figures and pending badge from live receives. */
export async function hydrateJobWorkSends(
  db: Db,
  records: JobWorkSendRecord[],
): Promise<JobWorkSendRecord[]> {
  if (!records.length) return records;
  const company = records[0]?.companyId;
  if (!company) return records;
  const receives = await receivesForSends(
    db,
    company,
    records.map((record) => record.id),
  );
  // A receive splits across every send it names, in link order, so a send
  // outside this set still takes its share before these sends are credited.
  // Fetch any linked send the set does not cover (same firm, live sends
  // only) and include it in the split; the returned rows stay this set, and
  // no missing sibling means no extra query.
  const known = new Set(records.map((record) => record.id));
  const siblingIds = [
    ...new Set(
      receives.flatMap((receive) =>
        receive.sendLinks.map((link) => link.sendId),
      ),
    ),
  ]
    .filter((id) => !known.has(id))
    .sort();
  const creditSends = siblingIds.length
    ? [...records, ...(await liveSendsByIds(db, company, siblingIds))]
    : records;
  const credits = allocateReceiveCredits(creditSends, receives);
  return records.map((send) => ({
    ...send,
    ...jobWorkSendProgress(send, credits.get(send.id)),
  }));
}

/**
 * Good (non-reject) net kilograms a Packing record pulled back through its
 * Receive link. Reject cartons never counted as good receive stock, so they
 * stay out of both the progress read and the over-packing check.
 */
function packingGoodKg(record: PackingRecord): number {
  return record.boxes.reduce(
    (total, box) =>
      box.isReject
        ? total
        : roundKg3(
            total +
              packingBoxWeights(box, record.tubeGrams, record.boxGrams).netKg,
          ),
    0,
  );
}

/**
 * Packing progress for receives: what Packing has already pulled back in
 * through the Receive link, and what is still waiting to be packed.
 */
export async function hydrateJobWorkReceives(
  db: Db,
  records: JobWorkReceiveRecord[],
): Promise<JobWorkReceiveRecord[]> {
  if (!records.length) return records;
  const company = records[0]?.companyId;
  if (!company) return records;
  const ids = records.map((record) => record.id);
  const packingRows = await db
    .select({ data: operationRecords.data })
    .from(operationRecords)
    .where(
      and(
        eq(operationRecords.kind, "packing"),
        eq(operationRecords.companyId, company),
        isNull(operationRecords.deletedAt),
        inArray(
          sql`json_unquote(json_extract(${operationRecords.data}, '$.sourceReceiveId'))`,
          ids,
        ),
      ),
    );
  const packed = new Map<string, number>();
  for (const row of packingRows) {
    try {
      const parsed = packingRecordSchema.safeParse(JSON.parse(row.data));
      if (!parsed.success || !parsed.data.sourceReceiveId) continue;
      packed.set(
        parsed.data.sourceReceiveId,
        roundKg3(
          (packed.get(parsed.data.sourceReceiveId) ?? 0) +
            packingGoodKg(parsed.data),
        ),
      );
    } catch {
      // A corrupt legacy row never blocks the receive register.
    }
  }
  return records.map((receive) => {
    const packedKg = receive.alreadyPacked
      ? receive.totalGoodKg
      : (packed.get(receive.id) ?? 0);
    return {
      ...receive,
      packedKg,
      remainingToPackKg: roundKg3(Math.max(0, receive.totalGoodKg - packedKg)),
    };
  });
}

/**
 * Packing pulled back against one receive may never exceed the good weight
 * that receive brought in. Every live Packing record naming the receive
 * counts, except the record being edited, whose stored boxes the save
 * replaces; the incoming record's own good boxes count toward the total.
 */
export async function assertPackingFitsReceive(
  tx: Transaction,
  company: string,
  receive: JobWorkReceiveRecord,
  record: PackingRecord,
  excludeId: string | null,
): Promise<void> {
  const rows = await tx
    .select({ id: operationRecords.id, data: operationRecords.data })
    .from(operationRecords)
    .where(
      and(
        eq(operationRecords.kind, "packing"),
        eq(operationRecords.companyId, company),
        isNull(operationRecords.deletedAt),
        eq(
          sql`json_unquote(json_extract(${operationRecords.data}, '$.sourceReceiveId'))`,
          receive.id,
        ),
        excludeId ? ne(operationRecords.id, excludeId) : undefined,
      ),
    )
    .for("update");
  let packedKg = packingGoodKg(record);
  for (const row of rows) {
    try {
      const parsed = packingRecordSchema.safeParse(JSON.parse(row.data));
      if (parsed.success) {
        packedKg = roundKg3(packedKg + packingGoodKg(parsed.data));
      }
    } catch {
      // A corrupt legacy row never blocks the save.
    }
  }
  if (packedKg > roundKg3(receive.totalGoodKg + 0.001)) {
    throw new RegisterError("operation_job_work_unavailable");
  }
}

function uniqueText(values: readonly (string | null)[]): string {
  return [
    ...new Set(values.filter((value): value is string => Boolean(value))),
  ].join(", ");
}

/**
 * Receives Packing can pull back in: live records with good weight still left
 * to pack, newest first, optionally narrowed by words. The SQL read stays
 * uncapped because the "still left to pack" test needs the packing links; a
 * limit here would drop older open receives behind newer packed ones.
 */
export async function listReceiveStock(
  db: Db,
  _user: AuthContext,
  companyId: string,
  search?: string,
  limit = 50,
): Promise<ReceiveStockChoice[]> {
  const bounded = Math.max(1, Math.min(200, Math.trunc(limit) || 50));
  const words = registerWords(search);
  const rows = await db
    .select({ id: operationRecords.id, data: operationRecords.data })
    .from(operationRecords)
    .where(
      and(
        eq(operationRecords.kind, "job_work_receive"),
        eq(operationRecords.companyId, companyId),
        isNull(operationRecords.deletedAt),
        ...words.map((word) =>
          containsWord(
            word,
            operationRecords.date,
            sql`json_unquote(json_extract(${operationRecords.data}, '$.receiveNo'))`,
            sql`json_unquote(json_extract(${operationRecords.data}, '$.jobWorkerName'))`,
            sql`json_unquote(json_extract(${operationRecords.data}, '$.orderNo'))`,
            sql`cast(json_extract(${operationRecords.data}, '$.rows[*].lotNo') as char)`,
            sql`cast(json_extract(${operationRecords.data}, '$.rows[*].denier') as char)`,
            sql`cast(json_extract(${operationRecords.data}, '$.rows[*].colorLabel') as char)`,
          ),
        ),
      ),
    )
    .orderBy(desc(operationRecords.date), desc(operationRecords.id));
  const receives = rows.flatMap((row) => {
    try {
      const parsed = jobWorkReceiveRecordSchema.safeParse(JSON.parse(row.data));
      return parsed.success ? [parsed.data] : [];
    } catch {
      return [];
    }
  });
  const hydrated = await hydrateJobWorkReceives(db, receives);
  return hydrated
    .filter(
      (receive) =>
        !receive.alreadyPacked && (receive.remainingToPackKg ?? 0) > 0,
    )
    .slice(0, bounded)
    .map((receive) => ({
      id: receive.id,
      receiveNo: receive.receiveNo,
      date: receive.date,
      jobWorkerId: receive.jobWorkerId,
      jobWorkerName: receive.jobWorkerName,
      orderId: receive.orderId,
      orderNo: receive.orderNo,
      lotNo: uniqueText(receive.rows.map((row) => row.lotNo)),
      denier: uniqueText(receive.rows.map((row) => row.denier)),
      colorId: receive.rows.find((row) => row.colorId)?.colorId ?? null,
      colorLabel: uniqueText(receive.rows.map((row) => row.colorLabel)),
      goodKg: receive.totalGoodKg,
      packedKg: receive.packedKg ?? 0,
      remainingKg: receive.remainingToPackKg ?? 0,
      cones: receive.totalCones,
    }));
}

async function lockCompany(tx: Transaction, company: string): Promise<void> {
  const [known] = await tx
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.id, company), isNull(companies.deletedAt)))
    .limit(1)
    .for("update");
  if (!known) throw new RegisterError("not_found", 404);
}

/**
 * Close or reopen a send by hand. Reopening keeps the received figures, which
 * are always derived; closing never changes stock. The route always passes
 * the company the caller scoped the request to.
 */
export async function closeJobWorkSend(
  db: Database,
  auth: AuthContext,
  companyId: string,
  id: string,
  input: { revision: number; closed: boolean },
): Promise<{ id: string }> {
  return businessTransaction(db, auth, async (tx) => {
    const company = companyId;
    await lockCompany(tx, company);
    const [row] = await tx
      .select()
      .from(operationRecords)
      .where(
        and(
          eq(operationRecords.id, id),
          eq(operationRecords.kind, "job_work_send"),
          eq(operationRecords.companyId, company),
        ),
      )
      .limit(1)
      .for("update");
    if (!row || row.deletedAt) throw new RegisterError("not_found", 404);
    const previous = jobWorkSendRecordSchema.parse(JSON.parse(row.data));
    if (previous.revision !== input.revision) {
      throw new RegisterError("operation_revision_changed");
    }
    if (previous.closedManually === input.closed) return { id };
    const now = new Date().toISOString();
    const record: JobWorkSendRecord = {
      ...previous,
      closedManually: input.closed,
      revision: previous.revision + 1,
      updatedAt: now,
    };
    await tx
      .update(operationRecords)
      .set({ data: JSON.stringify(record), updatedAt: now })
      .where(eq(operationRecords.id, id));
    await appendVersion(tx, {
      entity: "job_work_send",
      recordId: id,
      kind: "edit",
      before: previous,
      data: record,
      userId: auth.userId,
    });
    return { id };
  });
}
