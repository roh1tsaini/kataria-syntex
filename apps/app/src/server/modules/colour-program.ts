import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  inArray,
  isNull,
  or,
} from "drizzle-orm";
import { alias } from "drizzle-orm/mysql-core";
import {
  colourProgramEntrySchema,
  colourProgramHistoryPayloadSchema,
  colourProgramListResponseSchema,
  colourProgramSnapshotSchema,
  colourProgramStatus,
  computeColourProgramPendingKg,
} from "@kataria-syntex/shared/colour-program";
import type {
  ColourProgramCreateInput,
  ColourProgramDeliveryCreateInput,
  ColourProgramEntry,
  ColourProgramHistoryPayload,
  ColourProgramHistorySnapshot,
  ColourProgramListResponse,
  ColourProgramQuery,
  ColourProgramSnapshot,
  ColourProgramUpdateInput,
} from "@kataria-syntex/shared/colour-program";
import { roundJobKg } from "@kataria-syntex/shared/job-work-core";
import { IN_HOUSE_PARTY_ID } from "@kataria-syntex/shared/master-kinds";
import { businessTransaction } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
import {
  colourProgramDeliveries,
  colourProgramEntries,
  colors,
  companies,
  jobSends,
  parties,
  users,
} from "../db/schema";
import { toIso } from "../lib/datetime";
import { type Database, type Db, type Transaction } from "../lib/db";
import { appendVersion, listVersions } from "../lib/history";
import { containsWord, registerWords } from "../lib/register-read";
import { generateId } from "../lib/token";
import { JobWorkError } from "./job-work-calculations";
import { tagPartyByUse } from "./masters";

/** The editable facts of one entry, after trimming and empty-to-null. */
type EntryFields = {
  date: string;
  workerId?: string | null | undefined;
  denier?: string | null | undefined;
  colorId?: string | null | undefined;
  deliveryPartyId?: string | null | undefined;
  brokerId?: string | null | undefined;
  plannedKg: number;
  notes?: string | null | undefined;
};

type NormalizedEntry = {
  date: string;
  workerId: string | null;
  denier: string | null;
  colorId: string | null;
  deliveryPartyId: string | null;
  brokerId: string | null;
  plannedKg: number;
  notes: string | null;
};

function normalizeEntry(input: EntryFields): NormalizedEntry {
  return {
    date: input.date,
    workerId: input.workerId ?? null,
    denier: input.denier?.trim() || null,
    colorId: input.colorId ?? null,
    deliveryPartyId: input.deliveryPartyId ?? null,
    brokerId: input.brokerId ?? null,
    plannedKg: roundJobKg(input.plannedKg),
    notes: input.notes?.trim() || null,
  };
}

/**
 * Every colour-program write takes this order, so two of them cannot deadlock:
 * users, devices, sessions and work roles (from `businessTransaction`), then
 * `companies`, then `colour_program_entries`, then `parties` in ascending id
 * order. A firm lock taken here is what keeps the entry and party locks below
 * from ever being held in another write's opposite order.
 */
async function lockCompany(tx: Transaction, companyId: string): Promise<void> {
  const [company] = await tx
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.id, companyId), isNull(companies.deletedAt)))
    .for("update");
  if (!company) throw new JobWorkError("not_found");
}

async function validateEntryReferences(
  tx: Transaction,
  entry: NormalizedEntry,
): Promise<void> {
  if (entry.workerId === IN_HOUSE_PARTY_ID)
    throw new JobWorkError("invalid_job_work");
  const partyIds = [
    ...new Set(
      [entry.workerId, entry.deliveryPartyId, entry.brokerId].filter(
        (value): value is string => Boolean(value),
      ),
    ),
  ];
  if (partyIds.length) {
    const foundParties = await tx
      .select({ id: parties.id })
      .from(parties)
      .where(and(inArray(parties.id, partyIds), isNull(parties.deletedAt)));
    if (foundParties.length !== partyIds.length)
      throw new JobWorkError("invalid_job_work");
  }
  if (entry.colorId) {
    const [foundColor] = await tx
      .select({ id: colors.id })
      .from(colors)
      .where(and(eq(colors.id, entry.colorId), isNull(colors.deletedAt)));
    if (!foundColor) throw new JobWorkError("invalid_job_work");
  }
}

/**
 * Picked parties learn how they are used, so later pickers list them first.
 * Two concurrent writes that each pick a different pair of the same parties
 * would otherwise lock them in opposite orders and deadlock, so the ids are
 * deduplicated and taken in ascending order.
 */
async function tagEntryParties(
  tx: Transaction,
  entry: NormalizedEntry,
  userId: string,
): Promise<void> {
  const tagsByPartyId = new Map<string, string[]>();
  const use = (id: string | null, tag: string) => {
    if (!id) return;
    const tags = tagsByPartyId.get(id) ?? [];
    if (!tags.includes(tag)) tags.push(tag);
    tagsByPartyId.set(id, tags);
  };
  use(entry.workerId, "job worker");
  use(entry.deliveryPartyId, "customer");
  use(entry.brokerId, "broker");
  const ids = [...tagsByPartyId.keys()].sort();
  if (ids.length)
    await tx
      .select({ id: parties.id })
      .from(parties)
      .where(inArray(parties.id, ids))
      .for("update");
  for (const id of ids)
    for (const tag of tagsByPartyId.get(id) ?? [])
      await tagPartyByUse(tx, id, tag, userId);
}

function entrySnapshot(entry: NormalizedEntry): ColourProgramSnapshot {
  return {
    date: entry.date,
    workerId: entry.workerId,
    denier: entry.denier,
    colorId: entry.colorId,
    deliveryPartyId: entry.deliveryPartyId,
    brokerId: entry.brokerId,
    plannedKg: entry.plannedKg,
    notes: entry.notes,
  };
}

async function loadColourProgramEntries(
  db: Db,
  companyId: string,
  filters: {
    entryId?: string;
    workerId?: string;
    deliveryPartyId?: string;
    brokerId?: string;
    words?: readonly string[];
  } = {},
): Promise<ColourProgramEntry[]> {
  const workerParty = alias(parties, "cp_worker");
  const deliveryParty = alias(parties, "cp_delivery_party");
  const brokerParty = alias(parties, "cp_broker");

  const rows = await db
    .select({
      entry: colourProgramEntries,
      sendNumber: jobSends.number,
      workerName: workerParty.name,
      colorName: colors.name,
      colorCode: colors.code,
      deliveryPartyName: deliveryParty.name,
      brokerName: brokerParty.name,
    })
    .from(colourProgramEntries)
    .leftJoin(jobSends, eq(jobSends.id, colourProgramEntries.sendId))
    .leftJoin(workerParty, eq(workerParty.id, colourProgramEntries.workerId))
    .leftJoin(colors, eq(colors.id, colourProgramEntries.colorId))
    .leftJoin(
      deliveryParty,
      eq(deliveryParty.id, colourProgramEntries.deliveryPartyId),
    )
    .leftJoin(brokerParty, eq(brokerParty.id, colourProgramEntries.brokerId))
    .where(
      and(
        eq(colourProgramEntries.companyId, companyId),
        isNull(colourProgramEntries.deletedAt),
        filters.entryId
          ? eq(colourProgramEntries.id, filters.entryId)
          : undefined,
        filters.workerId
          ? eq(colourProgramEntries.workerId, filters.workerId)
          : undefined,
        filters.deliveryPartyId
          ? eq(colourProgramEntries.deliveryPartyId, filters.deliveryPartyId)
          : undefined,
        filters.brokerId
          ? eq(colourProgramEntries.brokerId, filters.brokerId)
          : undefined,
        ...(filters.words ?? []).map((word) =>
          or(
            containsWord(
              word,
              colourProgramEntries.date,
              jobSends.number,
              workerParty.name,
              colourProgramEntries.denier,
              colors.code,
              colors.name,
              deliveryParty.name,
              brokerParty.name,
              colourProgramEntries.notes,
            ),
            exists(
              db
                .select({ id: colourProgramDeliveries.id })
                .from(colourProgramDeliveries)
                .where(
                  and(
                    eq(
                      colourProgramDeliveries.entryId,
                      colourProgramEntries.id,
                    ),
                    isNull(colourProgramDeliveries.deletedAt),
                    containsWord(word, colourProgramDeliveries.challanNo),
                  ),
                ),
            ),
          ),
        ),
      ),
    )
    .orderBy(
      desc(colourProgramEntries.date),
      desc(colourProgramEntries.createdAt),
    );

  if (!rows.length) return [];

  const deliveryRows = await db
    .select({
      delivery: colourProgramDeliveries,
      userName: users.name,
    })
    .from(colourProgramDeliveries)
    .leftJoin(users, eq(users.id, colourProgramDeliveries.userId))
    .where(
      and(
        eq(colourProgramDeliveries.companyId, companyId),
        isNull(colourProgramDeliveries.deletedAt),
        inArray(
          colourProgramDeliveries.entryId,
          rows.map((row) => row.entry.id),
        ),
      ),
    )
    .orderBy(
      asc(colourProgramDeliveries.date),
      asc(colourProgramDeliveries.createdAt),
    );

  const deliveriesByEntry = new Map<string, ColourProgramEntry["deliveries"]>();
  for (const row of deliveryRows) {
    const list = deliveriesByEntry.get(row.delivery.entryId) ?? [];
    list.push({
      id: row.delivery.id,
      date: row.delivery.date,
      kg: roundJobKg(row.delivery.kg),
      challanNo: row.delivery.challanNo,
      notes: row.delivery.notes,
      byName: row.userName ?? "Unknown",
      createdAt: row.delivery.createdAt,
    });
    deliveriesByEntry.set(row.delivery.entryId, list);
  }

  return rows.map((row) => {
    const deliveries = deliveriesByEntry.get(row.entry.id) ?? [];
    const deliveredGrams = deliveries.reduce(
      (sum, item) => sum + Math.round(item.kg * 1000),
      0,
    );
    const plannedKg = roundJobKg(row.entry.plannedKg);
    const deliveredKg = roundJobKg(deliveredGrams / 1000);
    return colourProgramEntrySchema.parse({
      id: row.entry.id,
      companyId: row.entry.companyId,
      date: row.entry.date,
      sendId: row.entry.sendId,
      sendNumber: row.sendNumber ?? null,
      sendRowId: row.entry.sendRowId,
      workerId: row.entry.workerId,
      workerName: row.workerName ?? null,
      denier: row.entry.denier,
      colorId: row.entry.colorId,
      colorCode: row.colorCode ?? null,
      colorName: row.colorName ?? null,
      deliveryPartyId: row.entry.deliveryPartyId,
      deliveryPartyName: row.deliveryPartyName ?? null,
      brokerId: row.entry.brokerId,
      brokerName: row.brokerName ?? null,
      plannedKg,
      deliveredKg,
      pendingKg: computeColourProgramPendingKg(plannedKg, deliveredKg),
      status: colourProgramStatus(plannedKg, deliveredKg),
      notes: row.entry.notes,
      deliveries,
      revision: row.entry.revision,
      createdAt: row.entry.createdAt,
      updatedAt: row.entry.updatedAt,
    });
  });
}

export async function listColourProgram(
  db: Database,
  query: ColourProgramQuery,
): Promise<ColourProgramListResponse> {
  const words = registerWords(query.q);
  const [entries, totalRows] = await Promise.all([
    loadColourProgramEntries(db, query.company, {
      workerId: query.workerId,
      deliveryPartyId: query.deliveryPartyId,
      brokerId: query.brokerId,
      words,
    }),
    // The company's whole entry count, before any narrowing above, so the
    // register shows its unfiltered total from this same response.
    db
      .select({ value: count() })
      .from(colourProgramEntries)
      .where(
        and(
          eq(colourProgramEntries.companyId, query.company),
          isNull(colourProgramEntries.deletedAt),
        ),
      ),
  ]);
  const total = totalRows[0]?.value ?? 0;
  const filtered = entries.filter((entry) => {
    if (query.status === "pending" && entry.status === "delivered")
      return false;
    if (query.status === "delivered" && entry.status !== "delivered")
      return false;
    if (!words.length) return true;
    const haystack = [
      entry.date,
      entry.sendNumber,
      entry.workerName,
      entry.denier,
      entry.colorCode,
      entry.colorName,
      entry.deliveryPartyName,
      entry.brokerName,
      entry.notes,
      ...entry.deliveries.map((item) => item.challanNo),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return words.every((word) => haystack.includes(word));
  });

  let plannedGrams = 0;
  let deliveredGrams = 0;
  let pendingGrams = 0;
  let pendingCount = 0;
  let deliveredCount = 0;

  for (const item of filtered) {
    plannedGrams += Math.round(item.plannedKg * 1000);
    deliveredGrams += Math.round(item.deliveredKg * 1000);
    pendingGrams += Math.round(item.pendingKg * 1000);
    if (item.status === "delivered") deliveredCount += 1;
    else pendingCount += 1;
  }

  return colourProgramListResponseSchema.parse({
    items: filtered,
    total,
    summary: {
      plannedKg: roundJobKg(plannedGrams / 1000),
      deliveredKg: roundJobKg(deliveredGrams / 1000),
      pendingKg: roundJobKg(pendingGrams / 1000),
      pendingCount,
      deliveredCount,
    },
  });
}

/** One entry by id, for save recovery and layer restore: the loader's
 *  entry filter keeps this to a single entry instead of the whole list. */
export async function getColourProgramEntry(
  db: Database,
  companyId: string,
  id: string,
): Promise<ColourProgramEntry | null> {
  const [entry] = await loadColourProgramEntries(db, companyId, {
    entryId: id,
  });
  return entry ?? null;
}

export async function createColourProgramEntry(
  db: Database,
  input: ColourProgramCreateInput,
  auth: AuthContext,
): Promise<ColourProgramEntry> {
  return businessTransaction(db, auth, "job_work.manage", async (tx) => {
    await lockCompany(tx, input.companyId);

    const normalized = normalizeEntry(input);

    const [existing] = await tx
      .select({
        id: colourProgramEntries.id,
        companyId: colourProgramEntries.companyId,
        date: colourProgramEntries.date,
        sendId: colourProgramEntries.sendId,
        sendRowId: colourProgramEntries.sendRowId,
        workerId: colourProgramEntries.workerId,
        denier: colourProgramEntries.denier,
        colorId: colourProgramEntries.colorId,
        deliveryPartyId: colourProgramEntries.deliveryPartyId,
        brokerId: colourProgramEntries.brokerId,
        plannedKg: colourProgramEntries.plannedKg,
        notes: colourProgramEntries.notes,
        createdBy: colourProgramEntries.createdBy,
        deletedAt: colourProgramEntries.deletedAt,
      })
      .from(colourProgramEntries)
      .where(eq(colourProgramEntries.id, input.id))
      .for("update");
    if (existing) {
      if (
        existing.companyId !== input.companyId ||
        existing.deletedAt !== null ||
        existing.createdBy !== auth.userId ||
        existing.sendId !== null ||
        existing.sendRowId !== null ||
        existing.date !== normalized.date ||
        existing.workerId !== normalized.workerId ||
        existing.denier !== normalized.denier ||
        existing.colorId !== normalized.colorId ||
        existing.deliveryPartyId !== normalized.deliveryPartyId ||
        existing.brokerId !== normalized.brokerId ||
        roundJobKg(existing.plannedKg) !== normalized.plannedKg ||
        existing.notes !== normalized.notes
      )
        throw new JobWorkError("job_work_conflict");
      const [found] = await loadColourProgramEntries(tx, input.companyId, {
        entryId: input.id,
      });
      if (!found) throw new JobWorkError("not_found");
      return found;
    }

    await validateEntryReferences(tx, normalized);

    const now = toIso(new Date());
    const entry = {
      id: input.id,
      companyId: input.companyId,
      date: normalized.date,
      sendId: null,
      sendRowId: null,
      workerId: normalized.workerId,
      denier: normalized.denier,
      colorId: normalized.colorId,
      deliveryPartyId: normalized.deliveryPartyId,
      brokerId: normalized.brokerId,
      plannedKg: normalized.plannedKg,
      notes: normalized.notes,
      revision: 1,
      createdBy: auth.userId,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    await tx.insert(colourProgramEntries).values(entry);

    await tagEntryParties(tx, normalized, auth.userId);

    await appendVersion(tx, {
      entity: "colour_program",
      recordId: entry.id,
      kind: "create",
      before: null,
      data: entrySnapshot(normalized),
      userId: auth.userId,
    });

    const [created] = await loadColourProgramEntries(tx, input.companyId, {
      entryId: entry.id,
    });
    if (!created) throw new JobWorkError("not_found");
    return created;
  });
}

/**
 * Corrects a standalone entry. The entry revision the page loaded is the
 * version check, so a save never overwrites a newer change. Recorded
 * deliveries stay and the pending figure is recomputed on read.
 */
export async function updateColourProgramEntry(
  db: Database,
  input: ColourProgramUpdateInput,
  auth: AuthContext,
): Promise<ColourProgramEntry> {
  return businessTransaction(db, auth, "job_work.manage", async (tx) => {
    await lockCompany(tx, input.companyId);

    const [entry] = await tx
      .select()
      .from(colourProgramEntries)
      .where(
        and(
          eq(colourProgramEntries.id, input.id),
          eq(colourProgramEntries.companyId, input.companyId),
          isNull(colourProgramEntries.deletedAt),
        ),
      )
      .for("update");
    if (!entry) throw new JobWorkError("not_found");
    // A send's planned color group is corrected on the send, never here.
    if (entry.sendId !== null) throw new JobWorkError("invalid_job_work");
    if (entry.revision !== input.revision)
      throw new JobWorkError("colour_program_revision_conflict");

    const normalized = normalizeEntry(input);
    await validateEntryReferences(tx, normalized);

    const now = toIso(new Date());
    await tx
      .update(colourProgramEntries)
      .set({
        ...normalized,
        revision: entry.revision + 1,
        updatedAt: now,
      })
      .where(eq(colourProgramEntries.id, entry.id));
    await tagEntryParties(tx, normalized, auth.userId);

    await appendVersion(tx, {
      entity: "colour_program",
      recordId: entry.id,
      kind: "edit",
      before: entrySnapshot(entry),
      data: entrySnapshot(normalized),
      userId: auth.userId,
    });

    const [updated] = await loadColourProgramEntries(tx, input.companyId, {
      entryId: entry.id,
    });
    if (!updated) throw new JobWorkError("not_found");
    return updated;
  });
}

export async function recordColourProgramDelivery(
  db: Database,
  input: ColourProgramDeliveryCreateInput,
  auth: AuthContext,
): Promise<ColourProgramEntry> {
  return businessTransaction(db, auth, "job_work.manage", async (tx) => {
    await lockCompany(tx, input.companyId);

    const [entry] = await tx
      .select()
      .from(colourProgramEntries)
      .where(
        and(
          eq(colourProgramEntries.id, input.entryId),
          eq(colourProgramEntries.companyId, input.companyId),
          isNull(colourProgramEntries.deletedAt),
        ),
      )
      .for("update");
    if (!entry) throw new JobWorkError("not_found");

    const [existingDelivery] = await tx
      .select()
      .from(colourProgramDeliveries)
      .where(eq(colourProgramDeliveries.id, input.id))
      .for("update");
    if (existingDelivery) {
      if (
        existingDelivery.companyId !== input.companyId ||
        existingDelivery.entryId !== input.entryId ||
        existingDelivery.deletedAt !== null ||
        existingDelivery.date !== input.date ||
        existingDelivery.challanNo !== (input.challanNo ?? null) ||
        existingDelivery.notes !== (input.notes ?? null) ||
        roundJobKg(existingDelivery.kg) !== roundJobKg(input.kg)
      )
        throw new JobWorkError("job_work_conflict");
      const [found] = await loadColourProgramEntries(tx, input.companyId, {
        entryId: entry.id,
      });
      if (!found) throw new JobWorkError("not_found");
      return found;
    }

    const now = toIso(new Date());
    await tx.insert(colourProgramDeliveries).values({
      id: input.id,
      companyId: input.companyId,
      entryId: entry.id,
      date: input.date,
      kg: roundJobKg(input.kg),
      challanNo: input.challanNo ?? null,
      notes: input.notes ?? null,
      userId: auth.userId,
      createdAt: now,
      deletedAt: null,
    });

    await tx
      .update(colourProgramEntries)
      .set({ revision: entry.revision + 1, updatedAt: now })
      .where(eq(colourProgramEntries.id, entry.id));

    const [updated] = await loadColourProgramEntries(tx, input.companyId, {
      entryId: entry.id,
    });
    if (!updated) throw new JobWorkError("not_found");
    return updated;
  });
}

export async function deleteColourProgramEntry(
  db: Database,
  companyId: string,
  entryId: string,
  auth: AuthContext,
): Promise<void> {
  await businessTransaction(db, auth, "job_work.manage", async (tx) => {
    await lockCompany(tx, companyId);

    const [entry] = await tx
      .select()
      .from(colourProgramEntries)
      .where(
        and(
          eq(colourProgramEntries.id, entryId),
          eq(colourProgramEntries.companyId, companyId),
          isNull(colourProgramEntries.deletedAt),
        ),
      )
      .for("update");
    if (!entry) throw new JobWorkError("not_found");
    // A send's planned color group is removed with that send, never here.
    if (entry.sendId !== null) throw new JobWorkError("invalid_job_work");

    const now = toIso(new Date());
    await tx
      .update(colourProgramDeliveries)
      .set({ deletedAt: now })
      .where(
        and(
          eq(colourProgramDeliveries.entryId, entry.id),
          isNull(colourProgramDeliveries.deletedAt),
        ),
      );
    await tx
      .update(colourProgramEntries)
      .set({
        deletedAt: now,
        revision: entry.revision + 1,
        updatedAt: now,
      })
      .where(eq(colourProgramEntries.id, entry.id));

    await appendVersion(tx, {
      entity: "colour_program",
      recordId: entry.id,
      kind: "delete",
      before: entrySnapshot(entry),
      data: entrySnapshot(entry),
      userId: auth.userId,
    });
  });
}

function historySnapshot(
  data: ColourProgramSnapshot,
  partyNames: Map<string, string>,
  colorNames: Map<string, string>,
): ColourProgramHistorySnapshot {
  const name = (names: Map<string, string>, id: string | null) =>
    id === null ? null : (names.get(id) ?? "Name unavailable");
  return {
    date: data.date,
    workerId: data.workerId,
    workerName: name(partyNames, data.workerId),
    denier: data.denier,
    colorId: data.colorId,
    colorName: name(colorNames, data.colorId),
    deliveryPartyId: data.deliveryPartyId,
    deliveryPartyName: name(partyNames, data.deliveryPartyId),
    brokerId: data.brokerId,
    brokerName: name(partyNames, data.brokerId),
    plannedKg: data.plannedKg,
    notes: data.notes,
  };
}

function parseHistoryBefore(
  beforeData: string | null,
): ColourProgramSnapshot | null {
  if (beforeData === null || beforeData === "null") return null;
  const parsed: unknown = JSON.parse(beforeData);
  return parsed === null ? null : colourProgramSnapshotSchema.parse(parsed);
}

/** Every saved version of one entry, newest first, with names resolved. */
export async function getColourProgramHistory(
  db: Database,
  entryId: string,
): Promise<ColourProgramHistoryPayload> {
  const [entry] = await db
    .select({ id: colourProgramEntries.id })
    .from(colourProgramEntries)
    .where(
      and(
        eq(colourProgramEntries.id, entryId),
        isNull(colourProgramEntries.deletedAt),
      ),
    )
    .limit(1);
  if (!entry) throw new JobWorkError("not_found");

  const versions = (await listVersions(db, "colour_program", entryId)).map(
    (row) => ({
      version: row.version,
      kind: row.kind === "create" || row.kind === "delete" ? row.kind : "edit",
      byName: row.byName ?? "Unknown",
      at: row.at,
      data: colourProgramSnapshotSchema.parse(JSON.parse(row.data)),
      before: parseHistoryBefore(row.beforeData),
    }),
  );

  const partyIds = new Set<string>();
  const colorIds = new Set<string>();
  for (const version of versions)
    for (const snapshot of [version.data, version.before])
      if (snapshot) {
        if (snapshot.workerId) partyIds.add(snapshot.workerId);
        if (snapshot.deliveryPartyId) partyIds.add(snapshot.deliveryPartyId);
        if (snapshot.brokerId) partyIds.add(snapshot.brokerId);
        if (snapshot.colorId) colorIds.add(snapshot.colorId);
      }
  // Names only: a color carries large recipe JSON that history never shows.
  const [partyRows, colorRows] = await Promise.all([
    partyIds.size
      ? db
          .select({ id: parties.id, name: parties.name })
          .from(parties)
          .where(inArray(parties.id, [...partyIds]))
      : [],
    colorIds.size
      ? db
          .select({ id: colors.id, name: colors.name })
          .from(colors)
          .where(inArray(colors.id, [...colorIds]))
      : [],
  ]);
  const partyNames = new Map<string, string>();
  const colorNames = new Map<string, string>();
  for (const row of partyRows) partyNames.set(row.id, row.name);
  for (const row of colorRows) colorNames.set(row.id, row.name);

  return colourProgramHistoryPayloadSchema.parse({
    versions: versions.map((version) => ({
      version: version.version,
      kind: version.kind,
      byName: version.byName,
      at: version.at,
      data: historySnapshot(version.data, partyNames, colorNames),
      before:
        version.before === null
          ? version.kind === "create"
            ? null
            : undefined
          : historySnapshot(version.before, partyNames, colorNames),
    })),
  });
}
