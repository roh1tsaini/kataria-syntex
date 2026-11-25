import { and, asc, eq, isNull } from "drizzle-orm";
import { businessTransaction } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
import {
  IN_HOUSE_PARTY_ID,
  masterInputSchema,
  type MasterInput,
  type MasterKind,
  type MasterRecord,
  type MasterVersion,
} from "@kataria-syntex/shared";
import {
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
import { masterInputsEqual } from "./master-equality";
import { parseTags } from "../lib/tags";
import { generateId } from "../lib/token";
import { toIso } from "../lib/datetime";

export { masterInputsEqual };

export class MasterError extends Error {
  constructor(public code: "not_found" | "invalid_request") {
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

function partyQueries(db: Db, id?: string) {
  return {
    rows: db
      .select()
      .from(parties)
      .where(
        and(isNull(parties.deletedAt), id ? eq(parties.id, id) : undefined),
      )
      .orderBy(asc(parties.name)),
    delivery: db
      .select()
      .from(locations)
      .where(id ? eq(locations.partyId, id) : undefined),
    workers: db
      .select()
      .from(jobWorkers)
      .where(id ? eq(jobWorkers.partyId, id) : undefined),
  };
}

/** Party masters on a top-level request: the three reads are independent. */
export async function listPartyMasters(
  db: Database,
  id?: string,
): Promise<MasterRecord[]> {
  const queries = partyQueries(db, id);
  const [rows, delivery, workers] = await Promise.all([
    queries.rows,
    queries.delivery,
    queries.workers,
  ]);
  return partyRecords(rows, delivery, workers);
}

/** Related reads are sequential so this also works inside the HTTP transaction. */
export async function listMasters(
  db: Db,
  kind: MasterKind,
  id?: string,
): Promise<MasterRecord[]> {
  switch (kind) {
    case "company": {
      const rows = await db
        .select()
        .from(companies)
        .where(
          and(
            isNull(companies.deletedAt),
            id ? eq(companies.id, id) : undefined,
          ),
        )
        .orderBy(asc(companies.name));
      return rows.map((row) =>
        parsedRecord(row.id, {
          ...row,
          kind,
          address: row.address ?? "",
          gstin: row.gstin ?? "",
          pan: row.pan ?? "",
          mobile: row.mobile ?? "",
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
        .where(
          and(
            isNull(qualities.deletedAt),
            id ? eq(qualities.id, id) : undefined,
          ),
        )
        .orderBy(asc(qualities.name));
      return rows.map((row) => parsedRecord(row.id, { ...row, kind }));
    }
    case "color": {
      const rows = await db
        .select()
        .from(colors)
        .where(
          and(isNull(colors.deletedAt), id ? eq(colors.id, id) : undefined),
        )
        .orderBy(asc(colors.name));
      return rows.map((row) =>
        parsedRecord(row.id, {
          ...row,
          kind,
          code: row.code ?? "",
          notes: row.notes ?? "",
          isDark: Boolean(row.isDark),
          recipes: JSON.parse(row.recipes) as unknown,
        }),
      );
    }
    case "tare_item": {
      const rows = await db
        .select()
        .from(tareItems)
        .where(
          and(
            isNull(tareItems.deletedAt),
            id ? eq(tareItems.id, id) : undefined,
          ),
        )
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

export async function tagPartyByUse(
  tx: Transaction,
  id: string,
  tag: string,
  userId: string,
): Promise<void> {
  const locked = await tx
    .select({ tags: parties.tags })
    .from(parties)
    .where(eq(parties.id, id))
    .for("update");
  if (!locked[0] || parseTags(locked[0].tags).includes(tag)) return;
  const record = (await listMasters(tx, "party", id))[0];
  if (record?.kind !== "party") return;
  const data = { ...record, tags: [...record.tags, tag] };
  await tx
    .update(parties)
    .set({ tags: JSON.stringify(data.tags), updatedAt: toIso(new Date()) })
    .where(eq(parties.id, id));
  await appendVersion(tx, {
    entity: "party",
    recordId: id,
    kind: "edit",
    data: masterInputSchema.parse(data),
    before: masterInputSchema.parse(record),
    userId,
  });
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
        input = masterInputSchema.parse(input);
        if (input.kind === "party" && input.jobWorker) {
          input = {
            ...input,
            tags: [...new Set([...input.tags, "job worker"])],
          };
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
      if (
        input.kind === "party" &&
        recordId === IN_HOUSE_PARTY_ID &&
        (input.name !== "in-house" ||
          !input.tags.includes("job worker") ||
          !input.jobWorker)
      )
        throw new MasterError("invalid_request");
      const now = toIso(new Date());
      const common = { name: input.name, updatedAt: now };
      switch (input.kind) {
        case "company": {
          const { kind, ...values } = input;
          void kind;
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
          if (id)
            await tx
              .update(qualities)
              .set(common)
              .where(eq(qualities.id, recordId));
          else
            await tx
              .insert(qualities)
              .values({ ...common, id: recordId, createdAt: now });
          break;
        }
        case "color": {
          const values = {
            ...common,
            code: input.code,
            partyId: input.partyId,
            notes: input.notes,
            isDark: Number(input.isDark),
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
