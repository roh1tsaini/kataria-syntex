import {
  and,
  asc,
  eq,
  inArray,
  isNull,
  sql,
  type SQLWrapper,
} from "drizzle-orm";
import { businessTransaction } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
import type { MasterKind } from "@kataria-syntex/shared/master-kinds";
import { qualityNameKey } from "@kataria-syntex/shared/master-normalize";
import {
  IN_HOUSE_PARTY_ID,
  IN_HOUSE_PARTY_NAME,
} from "@kataria-syntex/shared/master-kinds";
import {
  colorMasterInputSchema,
  masterInputSchema,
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
import { versionColorRecipes } from "../lib/history-counters";
import { masterInputsEqual, normalizedMasterInput } from "./master-equality";
import { parseTags } from "../lib/tags";
import { generateId } from "../lib/token";
import { toIso } from "../lib/datetime";

export { masterInputsEqual };

export class MasterError extends Error {
  constructor(
    public code: "not_found" | "invalid_request" | "master_name_taken",
  ) {
    super(code);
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

export function colorMasterRecord(row: typeof colors.$inferSelect) {
  return {
    id: row.id,
    ...colorMasterInputSchema.parse({
      ...row,
      kind: "color",
      code: row.code ?? "",
      notes: row.notes ?? "",
      isDark: Boolean(row.isDark),
      shadeSystem: row.shadeSystem ?? undefined,
      aliases: parseTags(row.aliases ?? "[]"),
      recipes: JSON.parse(row.recipes) as unknown,
    }),
  };
}

function partyRecords(
  rows: PartyRow[],
  delivery: LocationRow[],
  workers: JobWorkerRow[],
): MasterRecord[] {
  return rows.map((row) =>
    parsedRecord(row.id, {
      ...row,
      kind: "party",
      tags: parseTags(row.tags),
      address: row.address ?? "",
      gstin: row.gstin ?? "",
      mobile: row.mobile ?? "",
      shortCode: row.shortCode ?? "",
      city: row.city ?? "",
      state: row.state ?? "",
      printNameOnDocument: row.printNameOnDocument !== 0,
      bookingStation: row.bookingStation ?? "",
      godownAddress: row.godownAddress ?? "",
      locations: delivery
        .filter((location) => location.partyId === row.id)
        .map((location) => ({
          ...location,
          isDefault: Boolean(location.isDefault),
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
 * Color pickers that never read recipes pass `includeRecipes: false` so the
 * large recipe JSON stays out of the read; the default keeps full records
 * for the color-recipes page and detail reads.
 */
export async function listMasters(
  db: Db,
  kind: MasterKind,
  id?: string | readonly string[],
  options?: { includeRecipes?: boolean },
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
          mobile: row.mobile ?? "",
          phones: parseTags(row.phones ?? "[]"),
          email: row.email ?? "",
          website: row.website ?? "",
          terms: row.terms ?? "",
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
      return rows.map((row) =>
        parsedRecord(row.id, {
          ...row,
          kind,
          qualityName: row.qualityName ?? "",
          hsnCode: row.hsnCode ?? "",
          tubeColor: row.tubeColor ?? "",
          aliases: parseTags(row.aliases ?? "[]"),
        }),
      );
    }
    case "color": {
      if (options?.includeRecipes === false) {
        const rows = await db
          .select({
            id: colors.id,
            name: colors.name,
            code: colors.code,
            partyId: colors.partyId,
            notes: colors.notes,
            isDark: colors.isDark,
            shadeSystem: colors.shadeSystem,
            depth: colors.depth,
            defaultQualityId: colors.defaultQualityId,
            aliases: colors.aliases,
            recipes: sql<string>`'[]'`,
            createdAt: colors.createdAt,
            updatedAt: colors.updatedAt,
            deletedAt: colors.deletedAt,
          })
          .from(colors)
          .where(and(isNull(colors.deletedAt), idsFilter(colors.id, id)))
          .orderBy(asc(colors.name));
        return rows.map(colorMasterRecord);
      }
      const rows = await db
        .select()
        .from(colors)
        .where(and(isNull(colors.deletedAt), idsFilter(colors.id, id)))
        .orderBy(asc(colors.name));
      return rows.map(colorMasterRecord);
    }
    case "tare_item": {
      const rows = await db
        .select()
        .from(tareItems)
        .where(and(isNull(tareItems.deletedAt), idsFilter(tareItems.id, id)))
        .orderBy(asc(tareItems.name));
      return rows.map((row) =>
        parsedRecord(row.id, { ...row, kind, active: Boolean(row.active) }),
      );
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
    // Earlier inline-created records have only name (and possibly tags).
    data: historyMasterInput(kind, row.data),
    before:
      row.beforeData === null
        ? undefined
        : nullableHistoryMasterInput(kind, row.beforeData),
  }));
}

type PartyUse =
  | ReadonlyMap<string, readonly string[]>
  | ReadonlyArray<readonly [string, string]>;

function isPartyTagMap(
  uses: PartyUse,
): uses is ReadonlyMap<string, readonly string[]> {
  return uses instanceof Map;
}

/**
 * Tags several parties in one locked pass. Ids are deduplicated and locked in
 * ascending order, so concurrent saves that touch overlapping parties queue in
 * the same order instead of deadlocking. A party that already carries every
 * requested tag causes no write and no history version, and one that gains a
 * tag gets one batched read of its locations and job-worker settings for the
 * before/after snapshots. Runs inside the caller's transaction: every query is
 * awaited before the next one starts.
 */
export async function tagPartiesByUse(
  tx: Transaction,
  uses: PartyUse,
  userId: string,
): Promise<void> {
  const wanted = new Map<string, string[]>();
  const add = (id: string, tag: string) => {
    const tags = wanted.get(id) ?? [];
    if (!tags.includes(tag)) tags.push(tag);
    wanted.set(id, tags);
  };
  if (isPartyTagMap(uses)) {
    for (const [id, tags] of uses) for (const tag of tags) add(id, tag);
  } else {
    for (const [id, tag] of uses) add(id, tag);
  }
  const ids = [...wanted.keys()].sort();
  if (!ids.length) return;

  const locked = await tx
    .select()
    .from(parties)
    .where(and(inArray(parties.id, ids), isNull(parties.deletedAt)))
    .orderBy(asc(parties.id))
    .for("update");
  const changed = locked.flatMap((row) => {
    const current = parseTags(row.tags);
    const added = (wanted.get(row.id) ?? []).filter(
      (tag) => !current.includes(tag),
    );
    return added.length ? [{ row, tags: [...current, ...added] }] : [];
  });
  if (!changed.length) return;

  const changedIds = changed.map(({ row }) => row.id);
  const delivery = await tx
    .select()
    .from(locations)
    .where(inArray(locations.partyId, changedIds));
  const workers = await tx
    .select()
    .from(jobWorkers)
    .where(inArray(jobWorkers.partyId, changedIds));
  const before = new Map(
    partyRecords(
      changed.map(({ row }) => row),
      delivery,
      workers,
    ).map((record) => [record.id, record]),
  );
  for (const { row, tags } of changed) {
    const record = before.get(row.id);
    if (record?.kind !== "party") continue;
    const data = { ...record, tags };
    await tx
      .update(parties)
      .set({ tags: JSON.stringify(tags), updatedAt: toIso(new Date()) })
      .where(eq(parties.id, row.id));
    await appendVersion(tx, {
      entity: "party",
      recordId: row.id,
      kind: "edit",
      data: masterInputSchema.parse(data),
      before: masterInputSchema.parse(record),
      userId,
    });
  }
}

/** One party, one tag: the single-use shape of the batched tagger. */
export async function tagPartyByUse(
  tx: Transaction,
  id: string,
  tag: string,
  userId: string,
): Promise<void> {
  await tagPartiesByUse(tx, [[id, tag]], userId);
}

/** One settings row serializes every quality write; nothing else locks it. */
const QUALITY_SAVE_LOCK_KEY = "lock:master:quality";

/**
 * Quality names are unique by the trade's spelling, which the database cannot
 * index, so two staff saving the same name at the same moment both pass the
 * scan and one of them inserts a duplicate. The settings row with the
 * insert-then-`for update` pattern from owner enrollment gives one deterministic
 * queue without locking a master row and without a second lock table.
 */
async function lockQualitySave(tx: Transaction, now: string): Promise<void> {
  await tx
    .insert(appSettings)
    .values({ key: QUALITY_SAVE_LOCK_KEY, value: "1", updatedAt: now })
    .onDuplicateKeyUpdate({ set: { key: sql`${appSettings.key}` } });
  await tx
    .select({ key: appSettings.key })
    .from(appSettings)
    .where(eq(appSettings.key, QUALITY_SAVE_LOCK_KEY))
    .for("update");
}

/**
 * Links a master points at must be live records: a color's default quality,
 * a party's default broker (never itself). Quality names are unique once
 * trimmed, case-folded and spelled the trade's way ("2-40" is "2/40").
 */
async function checkMasterLinks(
  tx: Transaction,
  input: MasterInput,
  recordId: string,
): Promise<void> {
  if (input.kind === "color" && input.defaultQualityId) {
    const quality = await tx
      .select({ id: qualities.id })
      .from(qualities)
      .where(
        and(
          eq(qualities.id, input.defaultQualityId),
          isNull(qualities.deletedAt),
        ),
      );
    if (!quality[0]) throw new MasterError("invalid_request");
  }
  if (input.kind === "party" && input.defaultBrokerId) {
    if (input.defaultBrokerId === recordId)
      throw new MasterError("invalid_request");
    const broker = await tx
      .select({ id: parties.id })
      .from(parties)
      .where(
        and(eq(parties.id, input.defaultBrokerId), isNull(parties.deletedAt)),
      );
    if (!broker[0]) throw new MasterError("invalid_request");
  }
  if (input.kind === "quality") {
    const key = qualityNameKey(input.name);
    // The list is a few dozen names; compare in code so the trade's
    // spellings count as the same name.
    const rows = await tx
      .select({ id: qualities.id, name: qualities.name })
      .from(qualities)
      .where(isNull(qualities.deletedAt));
    if (
      rows.some(
        (row) => row.id !== recordId && qualityNameKey(row.name) === key,
      )
    )
      throw new MasterError("master_name_taken");
  }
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
  return businessTransaction(
    db,
    auth,
    restoreVersion === undefined
      ? "masters.manage"
      : ["masters.manage", "history.restore"],
    async (tx) => {
      // Serialize detail writes before reading the old state or changing children.
      if (id) {
        const locked = await tx
          .select({ id: table.id })
          .from(table)
          .where(and(eq(table.id, id), isNull(table.deletedAt)))
          .for("update");
        if (!locked[0]) throw new MasterError("not_found");
      }
      const current = id
        ? (await listMasters(tx, input.kind, id))[0]
        : undefined;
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
        if (current?.kind === "color" && input.kind === "color") {
          // Recipes are managed by /color-recipes; master edits preserve the
          // locked database recipes so concurrent recipe edits are never lost.
          input = { ...input, recipes: current.recipes };
        }
        if (current && masterInputsEqual(input, current)) {
          return current;
        }
      }
      input = await versionColorRecipes(tx, input, current, recordId);
      if (input.kind === "color" && input.partyId) {
        const party = await tx
          .select({ id: parties.id })
          .from(parties)
          .where(and(eq(parties.id, input.partyId), isNull(parties.deletedAt)));
        if (!party[0]) throw new MasterError("invalid_request");
      }
      const now = toIso(new Date());
      // Held before the duplicate-name scan and the write, so a concurrent save
      // of the same spelling waits here instead of inserting a second row.
      if (input.kind === "quality") await lockQualitySave(tx, now);
      await checkMasterLinks(tx, input, recordId);
      if (
        input.kind === "party" &&
        recordId === IN_HOUSE_PARTY_ID &&
        (input.name !== IN_HOUSE_PARTY_NAME ||
          !input.tags.includes("job worker") ||
          !input.jobWorker)
      )
        throw new MasterError("invalid_request");
      const common = { name: input.name, updatedAt: now };
      switch (input.kind) {
        case "company": {
          const values = {
            name: input.name,
            address: input.address,
            gstin: input.gstin,
            pan: input.pan,
            mobile: input.mobile,
            phones: JSON.stringify(input.phones),
            email: input.email,
            website: input.website,
            terms: input.terms,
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
            shortCode: input.shortCode,
            city: input.city,
            state: input.state,
            printNameOnDocument: Number(input.printNameOnDocument),
            defaultBrokerId: input.defaultBrokerId,
            bookingStation: input.bookingStation,
            godownAddress: input.godownAddress,
            distanceKm: input.distanceKm,
            tags: JSON.stringify(
              input.jobWorker
                ? [...new Set([...input.tags, "job worker"])]
                : input.tags,
            ),
          };
          input = { ...input, tags: parseTags(values.tags) };
          if (id)
            await tx
              .update(parties)
              .set(values)
              .where(eq(parties.id, recordId));
          else
            await tx
              .insert(parties)
              .values({ ...values, id: recordId, createdAt: now });
          await tx.delete(locations).where(eq(locations.partyId, recordId));
          const locationRows = input.locations.map((location) => ({
            ...location,
            partyId: recordId,
            isDefault: Number(location.isDefault),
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
          const values = {
            ...common,
            family: input.family,
            denierOrCount: input.denierOrCount,
            ply: input.ply,
            qualityName: input.qualityName,
            hsnCode: input.hsnCode,
            tubeColor: input.tubeColor,
            aliases: JSON.stringify(input.aliases),
          };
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
          const values = {
            ...common,
            code: input.code,
            partyId: input.partyId,
            notes: input.notes,
            isDark: Number(input.isDark),
            shadeSystem: input.shadeSystem,
            depth: input.depth,
            defaultQualityId: input.defaultQualityId,
            aliases: JSON.stringify(input.aliases),
            recipes: JSON.stringify(input.recipes),
          };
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
            type: input.type,
            material: input.material,
            grams: input.grams,
            active: Number(input.active),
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
    },
  );
}
