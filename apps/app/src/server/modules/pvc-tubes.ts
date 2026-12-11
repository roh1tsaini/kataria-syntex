import { and, asc, desc, eq, isNull, lt, or, sql } from "drizzle-orm";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { fromGrams, toGrams } from "@kataria-syntex/shared/grams";
import {
  PVC_TUBE_ENTRY_OPERATION_SCOPE,
  PVC_TUBE_ITEM_OPERATION_SCOPE,
  pvcAllowanceKg,
  pvcLedgerRows,
  pvcTubeTotals,
} from "@kataria-syntex/shared/pvc-tubes-core";
import {
  pvcTubeEntryInputSchema,
  pvcTubeEntrySaveSchema,
  pvcTubeItemInputSchema,
  pvcTubeItemSaveSchema,
} from "@kataria-syntex/shared/pvc-tubes";
import type {
  PvcLedgerDirection,
  PvcTubeEntry,
  PvcTubeItem,
  PvcTubeLedger,
} from "@kataria-syntex/shared/pvc-tubes-core";
import type {
  PvcTubeEntryInput,
  PvcTubeEntrySave,
  PvcTubeItemInput,
  PvcTubeItemSave,
} from "@kataria-syntex/shared/pvc-tubes";
import { businessTransaction } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
import { parties, pvcTubeItems, pvcTubeLedger } from "../db/schema";
import {
  isDuplicateKey,
  type Database,
  type Db,
  type Transaction,
} from "../lib/db";
import { toIso } from "../lib/datetime";
import { executeStockOperation } from "../lib/stock-operation";
import { generateId } from "../lib/token";

export class PvcTubeError extends Error {
  constructor(public code: "not_found" | "invalid_request") {
    super(code);
  }
}

const itemFields = {
  id: pvcTubeItems.id,
  supplierId: pvcTubeItems.supplierId,
  size: pvcTubeItems.size,
  piecesPerBag: pvcTubeItems.piecesPerBag,
  lossPercent: pvcTubeItems.lossPercent,
  openingKg: pvcTubeItems.openingKg,
  openingYear: pvcTubeItems.openingYear,
  createdAt: pvcTubeItems.createdAt,
  updatedAt: pvcTubeItems.updatedAt,
};

type ItemRow = {
  id: string;
  supplierId: string;
  size: string;
  piecesPerBag: number;
  lossPercent: number;
  openingKg: number;
  openingYear: string;
  createdAt: string;
  updatedAt: string;
};

type EntryRow = {
  id: string;
  itemId: string;
  direction: string;
  date: string;
  challanNo: string | null;
  bags: number | null;
  pieces: number | null;
  kg: number;
  allowanceKg: number;
  lossPercent: number;
  createdAt: string;
  updatedAt: string;
};
type Movement = Parameters<typeof pvcTubeTotals>[1][number];

function readDirection(value: string): PvcLedgerDirection {
  if (value === "in" || value === "out" || value === "return") return value;
  throw new Error("pvc_tube_direction_invalid");
}

function toEntry(row: EntryRow): PvcTubeEntry {
  return { ...row, direction: readDirection(row.direction) };
}

function toItem(
  row: ItemRow,
  supplierName: string,
  entries: readonly Movement[],
): PvcTubeItem {
  return { ...row, supplierName, totals: pvcTubeTotals(row, entries) };
}

function itemsQuery(db: Db, itemId?: string) {
  const base = db
    .select({ ...itemFields, supplierName: parties.name })
    .from(pvcTubeItems)
    .innerJoin(parties, eq(parties.id, pvcTubeItems.supplierId));
  return itemId ? base.where(eq(pvcTubeItems.id, itemId)) : base;
}

function entriesQuery(db: Db, itemId?: string) {
  const base = db.select().from(pvcTubeLedger);
  return itemId ? base.where(eq(pvcTubeLedger.itemId, itemId)) : base;
}

/** Roll up in TiDB so this list transfers summaries even after years of movements. */
export async function listPvcTubeItems(db: Database) {
  const movements = db
    .select({
      itemId: pvcTubeLedger.itemId,
      direction: pvcTubeLedger.direction,
      kg: sql<number>`sum(round(${pvcTubeLedger.kg} * 1000)) / 1000`
        .mapWith(Number)
        .as("movement_kg"),
      allowanceKg:
        sql<number>`sum(round(${pvcTubeLedger.allowanceKg} * 1000)) / 1000`
          .mapWith(Number)
          .as("movement_allowance_kg"),
      bags: sql<number>`coalesce(sum(${pvcTubeLedger.bags}), 0)`
        .mapWith(Number)
        .as("movement_bags"),
      pieces: sql<number>`coalesce(sum(${pvcTubeLedger.pieces}), 0)`
        .mapWith(Number)
        .as("movement_pieces"),
    })
    .from(pvcTubeLedger)
    .groupBy(pvcTubeLedger.itemId, pvcTubeLedger.direction)
    .as("movements");
  const rows = await db
    .select({
      item: itemFields,
      supplierName: parties.name,
      direction: movements.direction,
      kg: movements.kg,
      allowanceKg: movements.allowanceKg,
      bags: movements.bags,
      pieces: movements.pieces,
    })
    .from(pvcTubeItems)
    .innerJoin(parties, eq(parties.id, pvcTubeItems.supplierId))
    .leftJoin(movements, eq(pvcTubeItems.id, movements.itemId))
    .orderBy(asc(parties.name), asc(pvcTubeItems.size));
  const byItem = new Map<
    string,
    { item: ItemRow; supplierName: string; entries: Movement[] }
  >();
  for (const {
    item,
    supplierName,
    direction,
    kg,
    allowanceKg,
    bags,
    pieces,
  } of rows) {
    let found = byItem.get(item.id);
    if (!found) {
      found = { item, supplierName, entries: [] };
      byItem.set(item.id, found);
    }
    if (direction !== null) {
      found.entries.push({
        direction: readDirection(direction),
        kg: kg ?? 0,
        allowanceKg: allowanceKg ?? 0,
        bags,
        pieces,
      });
    }
  }
  return {
    items: [...byItem.values()].map(({ item, supplierName, entries }) =>
      toItem(item, supplierName, entries),
    ),
  };
}

/** Keyset position in ledger order (date, createdAt, id), newest first. */
export type PvcTubeLedgerCursor = {
  beforeDate: string;
  beforeCreatedAt: string;
  beforeId: string;
};

type PvcTubeLedgerPageRequest = {
  limit?: number;
  cursor?: PvcTubeLedgerCursor;
};

export type PvcTubeLedgerPage = PvcTubeLedger & {
  hasMore: boolean;
  nextCursor: PvcTubeLedgerCursor | null;
};

const signedMovementGrams = sql<number>`case when ${pvcTubeLedger.direction} = 'out' then -(round(${pvcTubeLedger.kg} * 1000) - round(${pvcTubeLedger.allowanceKg} * 1000)) else round(${pvcTubeLedger.kg} * 1000) end`;

/** The cursor names the whole keyset position, so a page never skips a row. */
function cursorPredicate(cursor: PvcTubeLedgerCursor) {
  return or(
    lt(pvcTubeLedger.date, cursor.beforeDate),
    and(
      eq(pvcTubeLedger.date, cursor.beforeDate),
      lt(pvcTubeLedger.createdAt, cursor.beforeCreatedAt),
    ),
    and(
      eq(pvcTubeLedger.date, cursor.beforeDate),
      eq(pvcTubeLedger.createdAt, cursor.beforeCreatedAt),
      lt(pvcTubeLedger.id, cursor.beforeId),
    ),
  );
}

/** The same keyset step, anchored on a loaded row instead of a cursor. */
function olderThanPredicate(row: PvcTubeEntry) {
  return or(
    lt(pvcTubeLedger.date, row.date),
    and(
      eq(pvcTubeLedger.date, row.date),
      lt(pvcTubeLedger.createdAt, row.createdAt),
    ),
    and(
      eq(pvcTubeLedger.date, row.date),
      eq(pvcTubeLedger.createdAt, row.createdAt),
      lt(pvcTubeLedger.id, row.id),
    ),
  );
}

/** One supplier's two-sided ledger, newest movement first. */
export function readPvcTubeLedger(
  db: Database,
  itemId: string,
): Promise<PvcTubeLedger>;
export function readPvcTubeLedger(
  db: Database,
  itemId: string,
  page: PvcTubeLedgerPageRequest,
): Promise<PvcTubeLedgerPage>;
export async function readPvcTubeLedger(
  db: Database,
  itemId: string,
  page?: PvcTubeLedgerPageRequest,
): Promise<PvcTubeLedger | PvcTubeLedgerPage> {
  if (!page) {
    const [items, entryRows] = await Promise.all([
      itemsQuery(db, itemId).limit(1),
      entriesQuery(db, itemId),
    ]);
    const [row] = items;
    if (!row) throw new PvcTubeError("not_found");
    const { supplierName, ...item } = row;
    const entries = entryRows.map(toEntry);
    return {
      item: toItem(item, supplierName, entries),
      rows: pvcLedgerRows(item, entries).reverse(),
    };
  }
  const limit = Math.min(100, Math.max(1, Math.trunc(page.limit ?? 50) || 50));
  const [items, movementRows, entryRows] = await Promise.all([
    itemsQuery(db, itemId).limit(1),
    db
      .select({
        direction: pvcTubeLedger.direction,
        kg: sql<number>`sum(round(${pvcTubeLedger.kg} * 1000)) / 1000`
          .mapWith(Number)
          .as("movement_kg"),
        allowanceKg:
          sql<number>`sum(round(${pvcTubeLedger.allowanceKg} * 1000)) / 1000`
            .mapWith(Number)
            .as("movement_allowance_kg"),
        bags: sql<number>`coalesce(sum(${pvcTubeLedger.bags}), 0)`
          .mapWith(Number)
          .as("movement_bags"),
        pieces: sql<number>`coalesce(sum(${pvcTubeLedger.pieces}), 0)`
          .mapWith(Number)
          .as("movement_pieces"),
      })
      .from(pvcTubeLedger)
      .where(eq(pvcTubeLedger.itemId, itemId))
      .groupBy(pvcTubeLedger.direction),
    db
      .select()
      .from(pvcTubeLedger)
      .where(
        and(
          eq(pvcTubeLedger.itemId, itemId),
          page.cursor ? cursorPredicate(page.cursor) : undefined,
        ),
      )
      .orderBy(
        desc(pvcTubeLedger.date),
        desc(pvcTubeLedger.createdAt),
        desc(pvcTubeLedger.id),
      )
      .limit(limit + 1),
  ]);
  const [row] = items;
  if (!row) throw new PvcTubeError("not_found");
  const { supplierName, ...item } = row;
  const movements: Movement[] = movementRows.map((movement) => ({
    direction: readDirection(movement.direction),
    kg: movement.kg ?? 0,
    allowanceKg: movement.allowanceKg ?? 0,
    bags: movement.bags,
    pieces: movement.pieces,
  }));
  const totalsItem = toItem(item, supplierName, movements);
  const entries = entryRows.slice(0, limit).map(toEntry);
  const oldest = entries.at(-1);
  const hasMore = entryRows.length > limit;
  let olderGrams = 0;
  // A single page already holds every movement, so it needs no older-row sum.
  if (oldest && hasMore) {
    const [sumRow] = await db
      .select({
        grams: sql<number>`coalesce(sum(${signedMovementGrams}), 0)`
          .mapWith(Number)
          .as("older_grams"),
      })
      .from(pvcTubeLedger)
      .where(and(eq(pvcTubeLedger.itemId, itemId), olderThanPredicate(oldest)));
    olderGrams = sumRow?.grams ?? 0;
  }
  let balanceGrams = toGrams(item.openingKg) + olderGrams;
  const rows = [...entries]
    .reverse()
    .map((entry) => {
      const grams = toGrams(entry.kg);
      balanceGrams +=
        entry.direction === "out"
          ? -(grams - toGrams(entry.allowanceKg))
          : grams;
      return { ...entry, balanceKg: fromGrams(balanceGrams) };
    })
    .reverse();
  return {
    item: totalsItem,
    rows,
    hasMore,
    nextCursor:
      hasMore && oldest
        ? {
            beforeDate: oldest.date,
            beforeCreatedAt: oldest.createdAt,
            beforeId: oldest.id,
          }
        : null,
  };
}

async function lockItem(db: Transaction, itemId: string): Promise<ItemRow> {
  const [locked] = await db
    .select(itemFields)
    .from(pvcTubeItems)
    .where(eq(pvcTubeItems.id, itemId))
    .limit(1)
    .for("update");
  if (!locked) throw new PvcTubeError("not_found");
  return locked;
}

async function currentMovements(
  tx: Transaction,
  itemId: string,
): Promise<Movement[]> {
  const rows = await tx
    .select({
      direction: pvcTubeLedger.direction,
      kg: pvcTubeLedger.kg,
      allowanceKg: pvcTubeLedger.allowanceKg,
      bags: pvcTubeLedger.bags,
      pieces: pvcTubeLedger.pieces,
    })
    .from(pvcTubeLedger)
    .where(eq(pvcTubeLedger.itemId, itemId))
    .for("update");
  return rows.map((row) => ({
    ...row,
    direction: readDirection(row.direction),
  }));
}

async function supplierName(
  db: Db,
  supplierId: string,
  requireActive = false,
): Promise<string> {
  const [supplier] = await db
    .select({ name: parties.name })
    .from(parties)
    .where(
      requireActive
        ? and(eq(parties.id, supplierId), isNull(parties.deletedAt))
        : eq(parties.id, supplierId),
    )
    .limit(1);
  if (!supplier) throw new PvcTubeError("invalid_request");
  return supplier.name;
}

/** One tube per supplier and size: a second row would split its own balance. */
async function assertSizeFree(
  db: Db,
  input: PvcTubeItemInput,
  itemId?: string,
): Promise<void> {
  const [taken] = await db
    .select({ id: pvcTubeItems.id })
    .from(pvcTubeItems)
    .where(
      and(
        eq(pvcTubeItems.supplierId, input.supplierId),
        eq(pvcTubeItems.size, input.size),
      ),
    )
    .limit(1);
  if (taken && taken.id !== itemId) throw new PvcTubeError("invalid_request");
}

function itemWrite(input: PvcTubeItemInput, now: string) {
  return {
    supplierId: input.supplierId,
    size: input.size,
    piecesPerBag: input.piecesPerBag,
    lossPercent: input.lossPercent,
    openingKg: input.openingKg,
    openingYear: input.openingYear,
    updatedAt: now,
  };
}

/**
 * Adding a tube: the caller's operation reference makes a retried save return
 * the same item instead of a second row for the same supplier and size.
 */
export function saveNewPvcTubeItem(
  db: Database,
  input: PvcTubeItemInput,
  auth: AuthContext,
  operation: StockOperationReference,
): Promise<PvcTubeItemSave> {
  return businessTransaction(db, auth, "pvc.manage", async (tx) => {
    const body = pvcTubeItemInputSchema.parse(input);
    return executeStockOperation(
      tx,
      {
        userId: auth.userId,
        ...operation,
        scope: PVC_TUBE_ITEM_OPERATION_SCOPE,
        payload: body,
      },
      pvcTubeItemSaveSchema,
      async () => {
        const supplier = await supplierName(tx, body.supplierId, true);
        await assertSizeFree(tx, body);
        const now = toIso(new Date());
        const id = generateId();
        try {
          await tx
            .insert(pvcTubeItems)
            .values({ ...itemWrite(body, now), id, createdAt: now });
        } catch (error) {
          if (isDuplicateKey(error)) throw new PvcTubeError("invalid_request");
          throw error;
        }
        return {
          item: toItem(
            { ...body, id, createdAt: now, updatedAt: now },
            supplier,
            [],
          ),
        };
      },
    );
  });
}

/** Editing a tube keeps its ledger untouched; totals come from the rows. */
export function savePvcTubeItem(
  db: Database,
  itemId: string,
  input: PvcTubeItemInput,
  auth: AuthContext,
): Promise<PvcTubeItemSave> {
  return businessTransaction(db, auth, "pvc.manage", async (tx) => {
    const body = pvcTubeItemInputSchema.parse(input);
    const current = await lockItem(tx, itemId);
    const supplier = await supplierName(tx, body.supplierId, true);
    await assertSizeFree(tx, body, itemId);
    const now = toIso(new Date());
    const write = itemWrite(body, now);
    try {
      await tx
        .update(pvcTubeItems)
        .set(write)
        .where(eq(pvcTubeItems.id, itemId));
    } catch (error) {
      if (isDuplicateKey(error)) throw new PvcTubeError("invalid_request");
      throw error;
    }
    return {
      item: toItem(
        { ...current, ...write },
        supplier,
        await currentMovements(tx, itemId),
      ),
    };
  });
}

/** An outward row keeps the allowance percentage it was saved with. */
function entryWrite(
  input: PvcTubeEntryInput,
  lossPercent: number,
  now: string,
) {
  const outward = input.direction === "out";
  return {
    direction: input.direction,
    date: input.date,
    challanNo: input.challanNo,
    bags: input.bags,
    pieces: input.pieces,
    kg: input.kg,
    allowanceKg: outward ? pvcAllowanceKg(input.kg, lossPercent) : 0,
    lossPercent: outward ? lossPercent : 0,
    updatedAt: now,
  };
}

/**
 * Adding a movement: the caller's operation reference makes a retried save
 * return the row it already wrote instead of counting the balance twice.
 */
export function saveNewPvcTubeEntry(
  db: Database,
  input: PvcTubeEntryInput,
  auth: AuthContext,
  operation: StockOperationReference,
): Promise<PvcTubeEntrySave> {
  return businessTransaction(db, auth, "pvc.manage", async (tx) => {
    const body = pvcTubeEntryInputSchema.parse(input);
    return executeStockOperation(
      tx,
      {
        userId: auth.userId,
        ...operation,
        scope: PVC_TUBE_ENTRY_OPERATION_SCOPE,
        payload: body,
      },
      pvcTubeEntrySaveSchema,
      async () => {
        const item = await lockItem(tx, body.itemId);
        const now = toIso(new Date());
        const id = generateId();
        const write = entryWrite(body, item.lossPercent, now);
        await tx
          .insert(pvcTubeLedger)
          .values({ ...write, id, itemId: item.id, createdAt: now });
        const entry = toEntry({
          ...write,
          id,
          itemId: item.id,
          createdAt: now,
        });
        return {
          item: toItem(
            item,
            await supplierName(tx, item.supplierId),
            await currentMovements(tx, item.id),
          ),
          entry,
        };
      },
    );
  });
}

/** Correcting a saved movement re-reads it under lock before writing. */
export function savePvcTubeEntry(
  db: Database,
  entryId: string,
  input: PvcTubeEntryInput,
  auth: AuthContext,
): Promise<PvcTubeEntrySave> {
  return businessTransaction(db, auth, "pvc.manage", async (tx) => {
    const body = pvcTubeEntryInputSchema.parse(input);
    const item = await lockItem(tx, body.itemId);
    const [saved] = await tx
      .select({
        id: pvcTubeLedger.id,
        itemId: pvcTubeLedger.itemId,
        direction: pvcTubeLedger.direction,
        lossPercent: pvcTubeLedger.lossPercent,
        createdAt: pvcTubeLedger.createdAt,
      })
      .from(pvcTubeLedger)
      .where(eq(pvcTubeLedger.id, entryId))
      .limit(1)
      .for("update");
    if (!saved || saved.itemId !== body.itemId)
      throw new PvcTubeError("not_found");
    const now = toIso(new Date());
    const lossPercent =
      saved.direction === "out" && body.direction === "out"
        ? saved.lossPercent
        : item.lossPercent;
    const write = entryWrite(body, lossPercent, now);
    await tx
      .update(pvcTubeLedger)
      .set(write)
      .where(eq(pvcTubeLedger.id, entryId));
    const entries = await currentMovements(tx, saved.itemId);
    return {
      item: toItem(item, await supplierName(tx, item.supplierId), entries),
      entry: toEntry({
        ...write,
        id: entryId,
        itemId: saved.itemId,
        createdAt: saved.createdAt,
      }),
    };
  });
}
