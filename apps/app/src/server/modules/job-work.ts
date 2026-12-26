import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { formatOrderNumber } from "@kataria-syntex/shared/orders-core";
import { roundKg3 } from "@kataria-syntex/shared/challan-core";
import type { JobWorkPendingStatus } from "@kataria-syntex/shared/challan-core";
import {
  jobWorkReceiveRecordSchema,
  jobWorkSendRecordSchema,
} from "@kataria-syntex/shared/challan";
import type {
  JobWorkReceiveRecord,
  JobWorkSendRecord,
} from "@kataria-syntex/shared/challan";
import type { AuthContext } from "../auth/session";
import { businessTransaction } from "../auth/permissions";
import {
  companies,
  locations,
  operationRecords,
  orders,
  parties,
} from "../db/schema";
import type { Database, Db, Transaction } from "../lib/db";
import { caseRowValues } from "../lib/case-row-values";
import { bulkRowBytes, chunkBounded } from "../lib/bulk-write";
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

/**
 * A delivery address must belong to the record's party; returns its saved
 * title and address snapshot, or blank values when no address is chosen.
 * Edits and restores may keep the stored snapshot when the address was
 * removed from the party since.
 */
export async function validateDeliveryLocation(
  tx: Transaction,
  partyId: string,
  deliveryLocationId: string | null,
  options: {
    allowMissing?: boolean;
    fallbackTitle?: string;
    fallbackLabel?: string;
  } = {},
): Promise<{ title: string; address: string }> {
  if (!deliveryLocationId) return { title: "", address: "" };
  const [location] = await tx
    .select({
      id: locations.id,
      title: locations.title,
      address: locations.address,
    })
    .from(locations)
    .where(
      and(eq(locations.id, deliveryLocationId), eq(locations.partyId, partyId)),
    )
    .limit(1)
    .for("update");
  if (!location) {
    if (options.allowMissing)
      return {
        title: options.fallbackTitle ?? "",
        address: options.fallbackLabel ?? "",
      };
    throw new RegisterError("invalid_request", 400);
  }
  return { title: location.title, address: location.address };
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

/** The send fields the receive-credit split reads. */
export type JobWorkSendCreditInput = Pick<
  JobWorkSendRecord,
  "id" | "totalNetKg" | "totalCones"
>;

/** The send fields the pending reading reads. */
export type JobWorkSendProgressInput = Pick<
  JobWorkSendRecord,
  "totalNetKg" | "closedManually"
>;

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
  sends: readonly JobWorkSendCreditInput[],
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
  send: JobWorkSendProgressInput,
  credit: JobWorkSendCredit | undefined,
): JobWorkSendProgress {
  if (!credit) throw new RegisterError("operation_job_work_unavailable");
  const receivedGoodKg = roundKg3(credit.receivedGoodKg);
  const receivedRejectKg = roundKg3(credit.receivedRejectKg);
  const receivedKg = roundKg3(receivedGoodKg + receivedRejectKg);
  // The shared split rounds each share to 0.001 kg, so a credit can drift a
  // fraction of 0.001 kg past the send; anything beyond that contradicts the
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
  const context = await loadJobWorkSendCreditContext(tx, company, ids);
  const credits = allocateReceiveCredits(
    [...sends, ...context.siblings],
    context.receives,
  );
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

/** Whether two send states keep the same worker and the same sent rows. */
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
 * Close linked sends inside the receive transaction. The record writes run as
 * bounded bulk statements inside the same sequential transaction, so closing
 * the 50 sends a receive can link costs a flat handful of round trips instead
 * of four to six per send.
 */
export async function closeSends(
  tx: Transaction,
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

/** Send ids per receive lookup, so a large register never builds one huge OR. */
const RECEIVE_LOOKUP_BATCH = 200;

/**
 * Receives that name any of these sends in their send links. JSON_CONTAINS
 * narrows in SQL; the parsed record decides, so no stored text is trusted.
 * Large send sets are looked up in bounded batches.
 */
export async function receivesForSends(
  db: Db,
  company: string,
  sendIds: readonly string[],
): Promise<JobWorkReceiveRecord[]> {
  if (!sendIds.length) return [];
  const unique = [...new Set(sendIds)];
  const receives: JobWorkReceiveRecord[] = [];
  const seen = new Set<string>();
  for (let start = 0; start < unique.length; start += RECEIVE_LOOKUP_BATCH) {
    const batch = unique.slice(start, start + RECEIVE_LOOKUP_BATCH);
    const rows = await db
      .select({ id: operationRecords.id, data: operationRecords.data })
      .from(operationRecords)
      .where(
        and(
          eq(operationRecords.kind, "job_work_receive"),
          eq(operationRecords.companyId, company),
          isNull(operationRecords.deletedAt),
          or(
            ...batch.map(
              (id) =>
                sql`json_contains(json_extract(${operationRecords.data}, '$.sendLinks[*].sendId'), json_quote(${id}))`,
            ),
          ),
        ),
      );
    for (const row of rows) {
      // A receive whose links span batches matches more than one query.
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      try {
        const parsed = jobWorkReceiveRecordSchema.safeParse(
          JSON.parse(row.data),
        );
        if (parsed.success) receives.push(parsed.data);
      } catch {
        // A corrupt legacy receive reads as absent.
      }
    }
  }
  return receives;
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

export type JobWorkSendCreditContext = {
  receives: JobWorkReceiveRecord[];
  siblings: JobWorkSendRecord[];
};

/**
 * The full connected component of these sends: every live receive naming a
 * send in the component and every live sibling send those receives also name,
 * repeated until no new send or receive joins. A receive splits across every
 * send it names, in link order, so a sibling's own earlier receives still
 * take their share before the set is credited. Callers that already read the
 * receives for the starting sends pass them in to avoid a second scan.
 */
export async function loadJobWorkSendCreditContext(
  db: Db,
  company: string,
  sendIds: readonly string[],
  options: { receives?: readonly JobWorkReceiveRecord[] } = {},
): Promise<JobWorkSendCreditContext> {
  const known = new Set(sendIds);
  const receivesById = new Map<string, JobWorkReceiveRecord>();
  const addReceives = (list: readonly JobWorkReceiveRecord[]) => {
    for (const receive of list) receivesById.set(receive.id, receive);
  };
  if (options.receives) addReceives(options.receives);
  else addReceives(await receivesForSends(db, company, sendIds));
  const siblingsById = new Map<string, JobWorkSendRecord>();
  while (true) {
    const nextIds = [
      ...new Set(
        [...receivesById.values()].flatMap((receive) =>
          receive.sendLinks.map((link) => link.sendId),
        ),
      ),
    ]
      .filter((id) => !known.has(id))
      .sort();
    if (!nextIds.length) break;
    for (const id of nextIds) known.add(id);
    const loaded = await liveSendsByIds(db, company, nextIds);
    for (const send of loaded) siblingsById.set(send.id, send);
    if (!loaded.length) continue;
    addReceives(
      await receivesForSends(
        db,
        company,
        loaded.map((send) => send.id),
      ),
    );
  }
  return {
    receives: [...receivesById.values()],
    siblings: [...siblingsById.values()],
  };
}

/**
 * SQL guards for every top-level field the send record schema requires, so a
 * corrupt row is skipped before it can enter pending totals or a page.
 */
export function jobWorkSendRowGuards() {
  const data = operationRecords.data;
  const type = (path: string) => sql`json_type(json_extract(${data}, ${path}))`;
  const numeric = (path: string) =>
    sql`${type(path)} in ('INTEGER', 'DOUBLE', 'DECIMAL', 'UNSIGNED INTEGER')`;
  return [
    sql`json_valid(${data}) = 1`,
    sql`${type("$.id")} = 'STRING'`,
    sql`${type("$.companyId")} = 'STRING'`,
    sql`${type("$.date")} = 'STRING'`,
    sql`${type("$.sendNo")} = 'STRING'`,
    sql`json_unquote(json_extract(${data}, '$.sendNo')) <> ''`,
    sql`${type("$.jobWorkerId")} = 'STRING'`,
    sql`${type("$.jobWorkerName")} = 'STRING'`,
    sql`json_unquote(json_extract(${data}, '$.jobWorkerName')) <> ''`,
    sql`${type("$.rows")} = 'ARRAY'`,
    sql`json_length(json_extract(${data}, '$.rows')) between 1 and 100`,
    sql`(${type("$.closedManually")} is null or ${type("$.closedManually")} = 'BOOLEAN')`,
    sql`${type("$.revision")} in ('INTEGER', 'UNSIGNED INTEGER')`,
    sql`cast(json_extract(${data}, '$.revision') as signed) between 1 and 2147483647`,
    sql`${type("$.updatedAt")} = 'STRING'`,
    sql`${type("$.reason")} = 'STRING'`,
    numeric("$.totalRows"),
    numeric("$.totalBags"),
    numeric("$.totalCones"),
    numeric("$.totalGrossKg"),
    numeric("$.totalLessKg"),
    numeric("$.totalNetKg"),
  ];
}

/** Fill each send's received figures and pending badge from live receives. */
export async function hydrateJobWorkSends(
  db: Db,
  records: JobWorkSendRecord[],
  options: { receives?: readonly JobWorkReceiveRecord[] } = {},
): Promise<JobWorkSendRecord[]> {
  if (!records.length) return records;
  const company = records[0]?.companyId;
  if (!company) return records;
  const { receives, siblings } = await loadJobWorkSendCreditContext(
    db,
    company,
    records.map((record) => record.id),
    options,
  );
  const credits = allocateReceiveCredits([...records, ...siblings], receives);
  return records.map((send) => ({
    ...send,
    ...jobWorkSendProgress(send, credits.get(send.id)),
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
    return { id };
  });
}
