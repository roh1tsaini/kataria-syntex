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
import type { AuthContext } from "../auth/session";
import type { MasterKind } from "@kataria-syntex/shared/master-kinds";
import {
  masterInputSchema,
  normalizeMasterNameKey,
} from "@kataria-syntex/shared/masters";
import type {
  MasterInput,
  MasterRecord,
  MasterVersion,
} from "@kataria-syntex/shared/masters";
import {
  appSettings,
  colors,
  companies,
  jobWorkers,
  locations,
  parties,
  qualities,
  tareItems,
} from "../db/schema";
import { type Database, type Db, type Transaction } from "../lib/db";
import { appendVersion, listVersions, retainedVersion } from "../lib/history";
import { masterInputsEqual, normalizedMasterInput } from "./master-equality";
import { parseTags } from "../lib/tags";
import { generateId } from "../lib/token";
import { toIso } from "../lib/datetime";

export { masterInputsEqual };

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

function parsedRecord(id: string, value: unknown): MasterRecord {
  return { id, ...masterInputSchema.parse(value) };
}

type PartyRow = typeof parties.$inferSelect;
type LocationRow = typeof locations.$inferSelect;
type JobWorkerRow = typeof jobWorkers.$inferSelect;

function partyRecords(
  rows: PartyRow[],
  delivery: LocationRow[],
  workers: JobWorkerRow[],
): MasterRecord[] {
  return rows.map((row) =>
    parsedRecord(row.id, {
      ...row,
      kind: "party",
      address: row.address ?? "",
      gstin: row.gstin ?? "",
      mobile: row.mobile ?? "",
      city: row.city ?? "",
      state: row.state ?? "",
      locations: delivery
        .filter((location) => location.partyId === row.id)
        .map((location) => ({
          id: location.id,
          address: location.address,
        })),
      jobWorker: workers.find((worker) => worker.partyId === row.id) ?? null,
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
      .where(idsFilter(locations.partyId, id)),
    workers: db
      .select()
      .from(jobWorkers)
      .where(idsFilter(jobWorkers.partyId, id)),
  };
}

/** Party masters on a top-level request: the three reads are independent. */
export async function listPartyMasters(
  db: Database,
  id?: string | readonly string[],
): Promise<MasterRecord[]> {
  const queries = partyQueries(db, id);
  const [rows, delivery, workers] = await Promise.all([
    queries.rows,
    queries.delivery,
    queries.workers,
  ]);
  return partyRecords(rows, delivery, workers);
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
        parsedRecord(row.id, {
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
      const workers = await queries.workers;
      return partyRecords(rows, delivery, workers);
    }
    case "quality": {
      const rows = await db
        .select()
        .from(qualities)
        .where(and(isNull(qualities.deletedAt), idsFilter(qualities.id, id)))
        .orderBy(asc(qualities.name));
      return rows.map((row) => parsedRecord(row.id, { ...row, kind }));
    }
    case "color": {
      const rows = await db
        .select()
        .from(colors)
        .where(and(isNull(colors.deletedAt), idsFilter(colors.id, id)))
        .orderBy(asc(colors.name));
      return rows.map((row) => parsedRecord(row.id, { ...row, kind }));
    }
    case "tare_item": {
      const rows = await db
        .select()
        .from(tareItems)
        .where(and(isNull(tareItems.deletedAt), idsFilter(tareItems.id, id)))
        .orderBy(asc(tareItems.name));
      return rows.map((row) => parsedRecord(row.id, { ...row, kind }));
    }
  }
}

function historyMasterInput(kind: MasterKind, text: string): MasterInput {
  const raw: unknown = JSON.parse(text);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new MasterError("invalid_request");
  }
  const parsed = masterInputSchema.safeParse({ ...raw, kind });
  if (!parsed.success) throw new MasterError("invalid_request");
  return parsed.data;
}

function nullableHistoryMasterInput(
  kind: MasterKind,
  text: string,
): MasterInput | null {
  return text === "null" ? null : historyMasterInput(kind, text);
}

export async function masterHistory(
  db: Db,
  kind: MasterKind,
  id: string,
): Promise<MasterVersion[]> {
  const rows = await listVersions(db, kind, id);
  return rows.map((row) => ({
    version: row.version,
    kind:
      row.kind === "create" || row.kind === "restore" || row.kind === "delete"
        ? row.kind
        : "edit",
    at: row.at,
    byName: row.byName ?? "System",
    // Earlier inline-created records have only name.
    data: historyMasterInput(kind, row.data),
    before:
      row.beforeData === null
        ? undefined
        : nullableHistoryMasterInput(kind, row.beforeData),
  }));
}

const MASTER_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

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
  auth: AuthContext,
  id?: string,
  restoreVersion?: number,
): Promise<MasterRecord> {
  const userId = auth.userId;
  const recordId = id ?? generateId();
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
    if (restoreVersion !== undefined) {
      const version = await retainedVersion(
        tx,
        input.kind,
        recordId,
        restoreVersion,
      );
      if (!version) throw new MasterError("not_found");
      input = historyMasterInput(input.kind, version.data);
    } else {
      input = normalizedMasterInput(input);
      if (current && masterInputsEqual(input, current)) {
        return current;
      }
    }
    await assertMasterNameAvailable(tx, input.kind, input.name, id);
    const common = { name: input.name, updatedAt: now };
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
            .set({ ...values, updatedAt: now })
            .where(eq(companies.id, recordId));
        else
          await tx.insert(companies).values({
            ...values,
            id: recordId,
            createdAt: now,
            updatedAt: now,
          });
        break;
      }
      case "party": {
        const values = {
          ...common,
          address: input.address,
          gstin: input.gstin,
          mobile: input.mobile,
          city: input.city,
          state: input.state,
        };
        if (id)
          await tx.update(parties).set(values).where(eq(parties.id, recordId));
        else
          await tx
            .insert(parties)
            .values({ ...values, id: recordId, createdAt: now });
        await tx.delete(locations).where(eq(locations.partyId, recordId));
        const locationRows = input.locations.map((location) => ({
          id: location.id,
          address: location.address,
          partyId: recordId,
        }));
        if (locationRows.length)
          await tx.insert(locations).values(locationRows);
        await tx.delete(jobWorkers).where(eq(jobWorkers.partyId, recordId));
        if (input.jobWorker)
          await tx
            .insert(jobWorkers)
            .values({ ...input.jobWorker, partyId: recordId });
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
            .values({ ...values, id: recordId, createdAt: now });
        break;
      }
      case "color": {
        const values = { ...common };
        if (id)
          await tx.update(colors).set(values).where(eq(colors.id, recordId));
        else
          await tx
            .insert(colors)
            .values({ ...values, id: recordId, createdAt: now });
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
            .values({ ...values, id: recordId, createdAt: now });
        break;
      }
    }
    await appendVersion(tx, {
      entity: input.kind,
      recordId,
      kind: restoreVersion !== undefined ? "restore" : id ? "edit" : "create",
      data: input,
      before: current ? masterInputSchema.parse(current) : null,
      userId,
    });
    return { ...input, id: recordId };
  });
}

/** Soft delete moves any master to the shared 30-day Recycle bin. */
export async function deleteMaster(
  db: Database,
  auth: AuthContext,
  kind: MasterKind,
  id: string,
): Promise<void> {
  const table = tableFor(kind);
  return businessTransaction(db, auth, async (tx) => {
    const now = toIso(new Date());
    // Take the per-kind save lock before locking the target row, matching
    // saveMaster and restoreMaster.
    await lockMasterSave(tx, kind, now);
    const locked = await tx
      .select({ id: table.id })
      .from(table)
      .where(and(eq(table.id, id), isNull(table.deletedAt)))
      .limit(1)
      .for("update");
    if (!locked[0]) throw new MasterError("not_found");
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
    const current = (await listMasters(tx, kind, id))[0];
    if (!current) throw new MasterError("not_found");
    switch (kind) {
      case "company":
        await tx
          .update(companies)
          .set({ deletedAt: now, updatedAt: now })
          .where(eq(companies.id, id));
        break;
      case "party":
        await tx
          .update(parties)
          .set({ deletedAt: now, updatedAt: now })
          .where(eq(parties.id, id));
        break;
      case "quality":
        await tx
          .update(qualities)
          .set({ deletedAt: now, updatedAt: now })
          .where(eq(qualities.id, id));
        break;
      case "color":
        await tx
          .update(colors)
          .set({ deletedAt: now, updatedAt: now })
          .where(eq(colors.id, id));
        break;
      case "tare_item":
        await tx
          .update(tareItems)
          .set({ deletedAt: now, updatedAt: now })
          .where(eq(tareItems.id, id));
        break;
    }
    await appendVersion(tx, {
      entity: kind,
      recordId: id,
      kind: "delete",
      data: masterInputSchema.parse(current),
      before: masterInputSchema.parse(current),
      userId: auth.userId,
    });
  });
}

/** Restore a master deleted within the last 30 days when its name is free. */
export async function restoreMaster(
  db: Database,
  auth: AuthContext,
  kind: MasterKind,
  id: string,
): Promise<MasterRecord> {
  const table = tableFor(kind);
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
      Date.parse(locked.deletedAt) + MASTER_RETENTION_MS <= Date.now()
    )
      throw new MasterError("not_found");
    await assertMasterNameAvailable(tx, kind, locked.name, id);
    switch (kind) {
      case "company":
        await tx
          .update(companies)
          .set({ deletedAt: null, updatedAt: now })
          .where(eq(companies.id, id));
        break;
      case "party":
        await tx
          .update(parties)
          .set({ deletedAt: null, updatedAt: now })
          .where(eq(parties.id, id));
        break;
      case "quality":
        await tx
          .update(qualities)
          .set({ deletedAt: null, updatedAt: now })
          .where(eq(qualities.id, id));
        break;
      case "color":
        await tx
          .update(colors)
          .set({ deletedAt: null, updatedAt: now })
          .where(eq(colors.id, id));
        break;
      case "tare_item":
        await tx
          .update(tareItems)
          .set({ deletedAt: null, updatedAt: now })
          .where(eq(tareItems.id, id));
        break;
    }
    const restored = (await listMasters(tx, kind, id))[0];
    if (!restored) throw new MasterError("not_found");
    await appendVersion(tx, {
      entity: kind,
      recordId: id,
      kind: "restore",
      data: masterInputSchema.parse(restored),
      before: null,
      userId: auth.userId,
    });
    return restored;
  });
}
