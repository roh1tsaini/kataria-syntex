import { and, eq, isNull } from "drizzle-orm";
import type { OwnerType, RawEntry, RawSnapshot } from "@kataria-syntex/shared";
import { batches, companies, parties, rawEntries } from "../db/schema";
import type { Db, Transaction } from "../lib/db";
import { HistoryError } from "../lib/history";

export async function lockRawSnapshot(tx: Transaction, id: string) {
  const [row] = await tx
    .select({
      batchId: rawEntries.batchId,
      companyId: batches.companyId,
      allocatedKg: batches.allocatedKg,
      stockRevision: batches.stockRevision,
      quantityReviewRequired: batches.quantityReviewRequired,
      allMaterialMoved: batches.allMaterialMoved,
      date: rawEntries.date,
      supplierId: rawEntries.supplierId,
      ownerId: batches.ownerId,
      lotNo: batches.lotNo,
      netKg: batches.kg,
      grossKg: rawEntries.grossKg,
      tareKg: rawEntries.tareKg,
      bags: rawEntries.bags,
      cones: rawEntries.cones,
      notes: rawEntries.notes,
      denier: batches.denier,
      challanNo: rawEntries.supplierChallanNo,
    })
    .from(rawEntries)
    .innerJoin(batches, eq(batches.id, rawEntries.batchId))
    .where(and(eq(rawEntries.id, id), isNull(rawEntries.deletedAt)))
    .limit(1)
    .for("update");
  if (!row) throw new HistoryError("not_found", 404);
  const snapshot: RawSnapshot = {
    date: row.date,
    supplierId: row.supplierId,
    ownerId: row.ownerId,
    lotNo: row.lotNo,
    netKg: row.netKg,
    grossKg: row.grossKg,
    tareKg: row.tareKg,
    bags: row.bags,
    cones: row.cones,
    notes: row.notes,
    denier: row.denier,
    challanNo: row.challanNo,
  };
  return {
    batchId: row.batchId,
    companyId: row.companyId,
    stock: {
      kg: row.netKg,
      allocatedKg: row.allocatedKg,
      stockRevision: row.stockRevision,
      quantityReviewRequired: row.quantityReviewRequired,
      allMaterialMoved: row.allMaterialMoved,
    },
    snapshot,
  };
}

export const joined = {
  id: rawEntries.id,
  date: rawEntries.date,
  supplierId: rawEntries.supplierId,
  supplierName: parties.name,
  grossKg: rawEntries.grossKg,
  tareKg: rawEntries.tareKg,
  bags: rawEntries.bags,
  cones: rawEntries.cones,
  notes: rawEntries.notes,
  challanNo: rawEntries.supplierChallanNo,
  batchId: rawEntries.batchId,
  lotNo: batches.lotNo,
  netKg: batches.kg,
  denier: batches.denier,
  ownerId: batches.ownerId,
  createdAt: rawEntries.createdAt,
  stockRevision: batches.stockRevision,
  allocatedKg: batches.allocatedKg,
  allMaterialMoved: batches.allMaterialMoved,
  quantityReviewRequired: batches.quantityReviewRequired,
};

export type JoinedRawEntry = {
  id: string;
  date: string;
  supplierId: string | null;
  supplierName: string | null;
  grossKg: number | null;
  tareKg: number | null;
  notes: string | null;
  challanNo: string | null;
  batchId: string;
  lotNo: string | null;
  netKg: number | null;
  bags: number | null;
  cones: number | null;
  denier: string | null;
  ownerId: string;
  createdAt: string;
  stockRevision: number;
  allocatedKg: number;
  allMaterialMoved: number;
  quantityReviewRequired: number;
};

/** Owner ids resolve against companies first, parties second. */
export async function resolveOwner(
  db: Db,
  ownerId: string,
): Promise<{ type: OwnerType; name: string } | null> {
  const companyRows = await db
    .select({ name: companies.name })
    .from(companies)
    .where(eq(companies.id, ownerId));
  const company = companyRows[0];
  if (company) return { type: "company", name: company.name };
  const partyRows = await db
    .select({ name: parties.name })
    .from(parties)
    .where(eq(parties.id, ownerId));
  const party = partyRows[0];
  if (party) return { type: "party", name: party.name };
  return null;
}

export function toEntry(
  row: JoinedRawEntry,
  owner: { type: OwnerType; name: string },
): RawEntry {
  return {
    id: row.id,
    date: row.date,
    supplierId: row.supplierId,
    supplierName: row.supplierName,
    ownerId: row.ownerId,
    ownerType: owner.type,
    ownerName: owner.name,
    lotNo: row.lotNo,
    netKg: row.netKg,
    grossKg: row.grossKg,
    tareKg: row.tareKg,
    bags: row.bags,
    cones: row.cones,
    notes: row.notes,
    denier: row.denier,
    challanNo: row.challanNo,
    createdAt: row.createdAt,
  };
}

/** One live entry, shaped for the client — null when it is missing or binned. */
export async function readEntry(db: Db, id: string): Promise<RawEntry | null> {
  const rows = await db
    .select(joined)
    .from(rawEntries)
    .innerJoin(batches, eq(batches.id, rawEntries.batchId))
    .leftJoin(parties, eq(parties.id, rawEntries.supplierId))
    .where(and(eq(rawEntries.id, id), isNull(rawEntries.deletedAt)));
  const row = rows[0];
  if (!row) return null;
  const owner = await resolveOwner(db, row.ownerId);
  return owner ? toEntry(row, owner) : null;
}
