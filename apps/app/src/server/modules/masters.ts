import { RECYCLE_RETENTION_MS } from "@kataria-syntex/shared/recycle-bin";
import {
  and,
  asc,
  eq,
  inArray,
  isNotNull,
  isNull,
  sql,
  type SQLWrapper,
} from "drizzle-orm";
import { businessTransaction } from "../auth/permissions";
import type { Writer } from "../auth/session";
import type { MasterKind } from "@kataria-syntex/shared/master-kinds";
import {
  masterInputSchema,
  normalizeMasterNameKey,
  TARE_APPLIES_TO_LABELS,
} from "@kataria-syntex/shared/masters";
import type {
  MasterInput,
  MasterRecord,
  RecordActivity,
} from "@kataria-syntex/shared/masters";
import { formatPhone } from "@kataria-syntex/shared/phone";
import {
  appSettings,
  colors,
  companies,
  locations,
  parties,
  qualities,
  tareItems,
} from "../db/schema";
import { type Database, type Db, type Transaction } from "../lib/db";
import { masterInputsEqual, normalizedMasterInput } from "./master-equality";
import { parseTags } from "../lib/tags";
import { generateId } from "../lib/token";
import { toIso } from "../lib/datetime";
import {
  historyActor,
  historyChanges,
  historyRowChanges,
  recordHistory,
  showKg,
  type HistoryFields,
  type HistoryRecord,
} from "./history";

export { masterInputsEqual };

const MASTER_TITLES: Record<MasterKind, string> = {
  company: "Company",
  party: "Party",
  color: "Color",
  quality: "Denier",
  tare_item: "Tare item",
};

function masterHistory(
  action: HistoryRecord["action"],
  kind: MasterKind,
  record: { id: string; name: string },
  changes?: HistoryRecord["changes"],
): HistoryRecord {
  return {
    area: "masters",
    action,
    entityId: record.id,
    // A firm's own record belongs to that firm; other masters are shared.
    companyId: kind === "company" ? record.id : null,
    title: `${MASTER_TITLES[kind]} ${record.name}`,
    changes,
  };
}

function masterFields(record: MasterInput): HistoryFields {
  switch (record.kind) {
    case "company":
      return {
        Name: record.name,
        Address: record.address,
        "GST number": record.gstin,
        PAN: record.pan,
        Phones: record.phones.map(formatPhone).join(", "),
        Email: record.email,
        Website: record.website,
      };
    case "party":
      return {
        Name: record.name,
        "GST number": record.gstin,
        Phone: record.mobile ? formatPhone(record.mobile) : "",
      };
    case "quality":
    case "color":
      return { Name: record.name };
    case "tare_item":
      return {
        Name: record.name,
        Weight: showKg(record.weightKg),
        "Applies to": TARE_APPLIES_TO_LABELS[record.appliesTo],
      };
  }
}

type PartyLocation = Extract<
  MasterInput,
  { kind: "party" }
>["locations"][number];

function masterChanges(before: MasterInput, after: MasterInput) {
  const changes = historyChanges(masterFields(before), masterFields(after));
  if (before.kind !== "party" || after.kind !== "party") return changes;
  return [
    ...changes,
    ...historyRowChanges<PartyLocation>(before.locations, after.locations, {
      id: (location) => location.id,
      name: (_location, index) => `Address ${index + 1}`,
      fields: (location) => ({ "": location.address }),
      summary: (location) => location.address,
      order: "Address order",
    }),
  ];
}

export class MasterError extends Error {
  constructor(
    public code:
      | "not_found"
      | "invalid_request"
      | "master_name_taken"
      | "last_company_delete",
  ) {
    super(code);
  }

  get status(): 400 | 404 | 409 {
    if (this.code === "not_found") return 404;
    if (
      this.code === "master_name_taken" ||
      this.code === "last_company_delete"
    )
      return 409;
    return 400;
  }
}

const tableFor = (kind: MasterKind) =>
  ({
    company: companies,
    party: parties,
    quality: qualities,
    color: colors,
    tare_item: tareItems,
  })[kind];

/** The record moved on since the writer read it. */
export class MasterChangedError extends Error {}

function parsedRecord(row: RecordRow, value: unknown): MasterRecord {
  const { createdBy, createdAt, updatedBy, updatedAt } = row;
  return {
    id: row.id,
    ...masterInputSchema.parse(value),
    activity: { createdBy, createdAt, updatedBy, updatedAt },
  };
}
type RecordRow = RecordActivity & { id: string };

type PartyRow = typeof parties.$inferSelect;
type LocationRow = typeof locations.$inferSelect;

function partyRecords(
  rows: PartyRow[],
  delivery: LocationRow[],
): MasterRecord[] {
  return rows.map((row) =>
    parsedRecord(row, {
      id: row.id,
      name: row.name,
      kind: "party",
      gstin: row.gstin ?? "",
      mobile: row.mobile ?? "",
      locations: delivery
        .filter((location) => location.partyId === row.id)
        .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
        .map((location) => ({
          id: location.id,
          address: location.address,
        })),
    }),
  );
}

function idsFilter(column: SQLWrapper, ids?: string | readonly string[]) {
  return typeof ids === "string"
    ? eq(column, ids)
    : ids
      ? inArray(column, ids)
      : undefined;
}

function partyQueries(db: Db, id?: string | readonly string[]) {
  return {
    rows: db
      .select()
      .from(parties)
      .where(and(isNull(parties.deletedAt), idsFilter(parties.id, id)))
      .orderBy(asc(parties.name)),
    delivery: db
      .select()
      .from(locations)
      .where(idsFilter(locations.partyId, id))
      .orderBy(asc(locations.position), asc(locations.id)),
  };
}

/** Party masters on a top-level request: the two reads are independent. */
export async function listPartyMasters(
  db: Database,
  id?: string | readonly string[],
): Promise<MasterRecord[]> {
  const queries = partyQueries(db, id);
  const [rows, delivery] = await Promise.all([queries.rows, queries.delivery]);
  return partyRecords(rows, delivery);
}

/**
 * Related reads are sequential so this also works inside the HTTP transaction.
 */
export async function listMasters(
  db: Db,
  kind: MasterKind,
  id?: string | readonly string[],
): Promise<MasterRecord[]> {
  switch (kind) {
    case "company": {
      const rows = await db
        .select()
        .from(companies)
        .where(and(isNull(companies.deletedAt), idsFilter(companies.id, id)))
        .orderBy(asc(companies.name));
      return rows.map((row) =>
        parsedRecord(row, {
          ...row,
          kind,
          address: row.address ?? "",
          gstin: row.gstin ?? "",
          pan: row.pan ?? "",
          phones: parseTags(row.phones ?? "[]"),
          email: row.email ?? "",
          website: row.website ?? "",
        }),
      );
    }
    case "party": {
      const queries = partyQueries(db, id);
      const rows = await queries.rows;
      const delivery = await queries.delivery;
      return partyRecords(rows, delivery);
    }
    case "quality": {
      const rows = await db
        .select()
        .from(qualities)
        .where(and(isNull(qualities.deletedAt), idsFilter(qualities.id, id)))
        .orderBy(asc(qualities.name));
      return rows.map((row) => parsedRecord(row, { ...row, kind }));
    }
    case "color": {
      const rows = await db
        .select()
        .from(colors)
        .where(and(isNull(colors.deletedAt), idsFilter(colors.id, id)))
        .orderBy(asc(colors.name));
      return rows.map((row) => parsedRecord(row, { ...row, kind }));
    }
    case "tare_item": {
      const rows = await db
        .select()
        .from(tareItems)
        .where(and(isNull(tareItems.deletedAt), idsFilter(tareItems.id, id)))
        .orderBy(asc(tareItems.name));
      return rows.map((row) => parsedRecord(row, { ...row, kind }));
    }
  }
}

/**
 * One settings row per master kind serializes saves, deletes and restores, so
 * two staff writing the same normalized name at the same moment cannot both
 * pass the active-name scan. The insert-then-`for update` pattern gives one
 * deterministic queue without locking every master row or adding a lock table.
 */
async function lockMasterSave(
  tx: Transaction,
  kind: MasterKind,
  now: string,
): Promise<void> {
  const key = `lock:master:${kind}`;
  await tx
    .insert(appSettings)
    .values({ key, value: "1", updatedAt: now })
    .onDuplicateKeyUpdate({ set: { key: sql`${appSettings.key}` } });
  await tx
    .select({ key: appSettings.key })
    .from(appSettings)
    .where(eq(appSettings.key, key))
    .for("update");
}

/**
 * Every master list rejects an active duplicate name after trimming, ignoring
 * case and collapsing repeated spaces, which the database cannot index.
 */
async function assertMasterNameAvailable(
  tx: Transaction,
  kind: MasterKind,
  name: string,
  excludeId?: string,
): Promise<void> {
  const table = tableFor(kind);
  const key = normalizeMasterNameKey(name);
  const rows = await tx
    .select({ id: table.id, name: table.name })
    .from(table)
    .where(isNull(table.deletedAt))
    .for("update");
  if (
    rows.some(
      (row) => row.id !== excludeId && normalizeMasterNameKey(row.name) === key,
    )
  )
    throw new MasterError("master_name_taken");
}

export async function saveMaster(
  db: Database,
  input: MasterInput,
  auth: Writer,
  id?: string,
  /** The `updatedAt` the writer read; a newer record refuses the save. */
  readAt?: string,
): Promise<MasterRecord> {
  const recordId = id ?? generateId();
  const by = historyActor(auth).name.slice(0, 120);
  const table = tableFor(input.kind);
  return businessTransaction(db, auth, async (tx) => {
    const now = toIso(new Date());
    // Take the per-kind save lock before locking any master row, so every
    // save, delete and restore acquires locks in the same order.
    await lockMasterSave(tx, input.kind, now);
    // Serialize detail writes before reading the old state or changing children.
    if (id) {
      const locked = await tx
        .select({ id: table.id })
        .from(table)
        .where(and(eq(table.id, id), isNull(table.deletedAt)))
        .for("update");
      if (!locked[0]) throw new MasterError("not_found");
    }
    const current = id ? (await listMasters(tx, input.kind, id))[0] : undefined;
    if (readAt !== undefined && current?.activity?.updatedAt !== readAt)
      throw new MasterChangedError();
    input = normalizedMasterInput(input);
    if (current && masterInputsEqual(input, current)) {
      return current;
    }
    await assertMasterNameAvailable(tx, input.kind, input.name, id);
    const common = { name: input.name, updatedAt: now, updatedBy: by };
    switch (input.kind) {
      case "company": {
        const values = {
          name: input.name,
          address: input.address,
          gstin: input.gstin,
          pan: input.pan,
          phones: JSON.stringify(input.phones),
          email: input.email,
          website: input.website,
        };
        if (id)
          await tx
            .update(companies)
            .set({ ...values, updatedAt: now, updatedBy: by })
            .where(eq(companies.id, recordId));
        else
          await tx.insert(companies).values({
            ...values,
            id: recordId,
            createdAt: now,
            createdBy: by,
            updatedAt: now,
            updatedBy: by,
          });
        break;
      }
      case "party": {
        const values = {
          ...common,
          gstin: input.gstin,
          mobile: input.mobile,
        };
        if (id)
          await tx.update(parties).set(values).where(eq(parties.id, recordId));
        else
          await tx
            .insert(parties)
            .values({ ...values, id: recordId, createdAt: now, createdBy: by });
        const existingLocations =
          current?.kind === "party" ? current.locations : [];
        const existingById = new Map(
          existingLocations.map((location, position) => [
            location.id,
            { address: location.address, position },
          ]),
        );
        const submittedIds = new Set(
          input.locations.map((location) => location.id),
        );
        const removedIds = existingLocations
          .filter((location) => !submittedIds.has(location.id))
          .map((location) => location.id);
        if (removedIds.length)
          await tx
            .delete(locations)
            .where(
              and(
                eq(locations.partyId, recordId),
                inArray(locations.id, removedIds),
              ),
            );
        const added = input.locations.flatMap((location, position) =>
          existingById.has(location.id) ? [] : [{ location, position }],
        );
        if (added.length)
          await tx.insert(locations).values(
            added.map(({ location, position }) => ({
              id: location.id,
              address: location.address,
              position,
              partyId: recordId,
            })),
          );
        for (const [position, location] of input.locations.entries()) {
          const previous = existingById.get(location.id);
          if (
            previous !== undefined &&
            (previous.address !== location.address ||
              previous.position !== position)
          )
            await tx
              .update(locations)
              .set({
                address: location.address,
                position,
              })
              .where(
                and(
                  eq(locations.id, location.id),
                  eq(locations.partyId, recordId),
                ),
              );
        }
        break;
      }
      case "quality": {
        const values = { ...common };
        if (id)
          await tx
            .update(qualities)
            .set(values)
            .where(eq(qualities.id, recordId));
        else
          await tx
            .insert(qualities)
            .values({ ...values, id: recordId, createdAt: now, createdBy: by });
        break;
      }
      case "color": {
        const values = { ...common };
        if (id)
          await tx.update(colors).set(values).where(eq(colors.id, recordId));
        else
          await tx
            .insert(colors)
            .values({ ...values, id: recordId, createdAt: now, createdBy: by });
        break;
      }
      case "tare_item": {
        const values = {
          ...common,
          weightKg: input.weightKg,
          appliesTo: input.appliesTo,
        };
        if (id)
          await tx
            .update(tareItems)
            .set(values)
            .where(eq(tareItems.id, recordId));
        else
          await tx
            .insert(tareItems)
            .values({ ...values, id: recordId, createdAt: now, createdBy: by });
        break;
      }
    }
    await recordHistory(tx, historyActor(auth), [
      masterHistory(
        current ? "edited" : "added",
        input.kind,
        { id: recordId, name: input.name },
        current ? masterChanges(current, input) : undefined,
      ),
    ]);
    return {
      ...input,
      id: recordId,
      activity: {
        createdBy: current?.activity ? current.activity.createdBy : by,
        createdAt: current?.activity?.createdAt ?? now,
        updatedBy: by,
        updatedAt: now,
      },
    };
  });
}

/** Soft delete moves any master to the shared 30-day Recycle bin. */
export async function deleteMaster(
  db: Database,
  auth: Writer,
  kind: MasterKind,
  id: string,
  /** The `updatedAt` the writer read; a newer record refuses the delete. */
  readAt?: string,
): Promise<void> {
  const table = tableFor(kind);
  const by = historyActor(auth).name.slice(0, 120);
  return businessTransaction(db, auth, async (tx) => {
    const now = toIso(new Date());
    // Take the per-kind save lock before locking the target row, matching
    // saveMaster and restoreMaster.
    await lockMasterSave(tx, kind, now);
    const locked = await tx
      .select({
        id: table.id,
        name: table.name,
        updatedAt: table.updatedAt,
      })
      .from(table)
      .where(and(eq(table.id, id), isNull(table.deletedAt)))
      .limit(1)
      .for("update");
    if (!locked[0]) throw new MasterError("not_found");
    if (readAt !== undefined && locked[0].updatedAt !== readAt)
      throw new MasterChangedError();
    if (kind === "company") {
      // Lock every active company row so two deletes cannot both see two
      // active companies and leave none behind.
      const active = await tx
        .select({ id: companies.id })
        .from(companies)
        .where(isNull(companies.deletedAt))
        .for("update");
      if (active.length <= 1) throw new MasterError("last_company_delete");
    }
    switch (kind) {
      case "company":
        await tx
          .update(companies)
          .set({ deletedAt: now, updatedAt: now, updatedBy: by })
          .where(eq(companies.id, id));
        break;
      case "party":
        await tx
          .update(parties)
          .set({ deletedAt: now, updatedAt: now, updatedBy: by })
          .where(eq(parties.id, id));
        break;
      case "quality":
        await tx
          .update(qualities)
          .set({ deletedAt: now, updatedAt: now, updatedBy: by })
          .where(eq(qualities.id, id));
        break;
      case "color":
        await tx
          .update(colors)
          .set({ deletedAt: now, updatedAt: now, updatedBy: by })
          .where(eq(colors.id, id));
        break;
      case "tare_item":
        await tx
          .update(tareItems)
          .set({ deletedAt: now, updatedAt: now, updatedBy: by })
          .where(eq(tareItems.id, id));
        break;
    }
    await recordHistory(tx, historyActor(auth), [
      masterHistory("deleted", kind, locked[0]),
    ]);
  });
}

/** Restore a master deleted within the last 30 days when its name is free. */
export async function restoreMaster(
  db: Database,
  auth: Writer,
  kind: MasterKind,
  id: string,
): Promise<MasterRecord> {
  const table = tableFor(kind);
  const by = historyActor(auth).name.slice(0, 120);
  return businessTransaction(db, auth, async (tx) => {
    const now = toIso(new Date());
    // Take the per-kind save lock before locking the target row, matching
    // saveMaster and deleteMaster.
    await lockMasterSave(tx, kind, now);
    const [locked] = await tx
      .select({ id: table.id, name: table.name, deletedAt: table.deletedAt })
      .from(table)
      .where(and(eq(table.id, id), isNotNull(table.deletedAt)))
      .limit(1)
      .for("update");
    if (
      !locked?.deletedAt ||
      Date.parse(locked.deletedAt) + RECYCLE_RETENTION_MS <= Date.now()
    )
      throw new MasterError("not_found");
    await assertMasterNameAvailable(tx, kind, locked.name, id);
    switch (kind) {
      case "company":
        await tx
          .update(companies)
          .set({ deletedAt: null, updatedAt: now, updatedBy: by })
          .where(eq(companies.id, id));
        break;
      case "party":
        await tx
          .update(parties)
          .set({ deletedAt: null, updatedAt: now, updatedBy: by })
          .where(eq(parties.id, id));
        break;
      case "quality":
        await tx
          .update(qualities)
          .set({ deletedAt: null, updatedAt: now, updatedBy: by })
          .where(eq(qualities.id, id));
        break;
      case "color":
        await tx
          .update(colors)
          .set({ deletedAt: null, updatedAt: now, updatedBy: by })
          .where(eq(colors.id, id));
        break;
      case "tare_item":
        await tx
          .update(tareItems)
          .set({ deletedAt: null, updatedAt: now, updatedBy: by })
          .where(eq(tareItems.id, id));
        break;
    }
    const restored = (await listMasters(tx, kind, id))[0];
    if (!restored) throw new MasterError("not_found");
    await recordHistory(tx, historyActor(auth), [
      masterHistory("restored", kind, locked),
    ]);
    return restored;
  });
}
