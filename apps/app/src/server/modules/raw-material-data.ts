import { and, eq, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/mysql-core";
import type {
  OwnerType,
  RawEntry,
  RawEntryKind,
  RawSnapshot,
} from "@kataria-syntex/shared/business";
import { batches, companies, parties, rawEntries } from "../db/schema";
import type { Database, Db, Transaction } from "../lib/db";
import { HistoryError } from "../lib/history";

function normalizeEntryKind(value: string | null | undefined): RawEntryKind {
  return value === "opening_stock" ? "opening_stock" : "receipt";
}

export async function lockRawSnapshot(tx: Transaction, id: string) {
  const [row] = await tx
    .select({
      batchId: rawEntries.batchId,
      companyId: batches.companyId,
      allocatedKg: batches.allocatedKg,
      stockRevision: batches.stockRevision,
      quantityReviewRequired: batches.quantityReviewRequired,
      allMaterialMoved: batches.allMaterialMoved,
      entryKind: rawEntries.entryKind,
      date: rawEntries.date,
      supplierId: rawEntries.supplierId,
      ownerId: batches.ownerId,
      lotNo: batches.lotNo,
      netKg: batches.kg,
      grossKg: rawEntries.grossKg,
      tareKg: rawEntries.tareKg,
      bags: rawEntries.bags,
      eachBagKg: rawEntries.eachBagKg,
      cones: rawEntries.cones,
      boxes: rawEntries.boxes,
      notes: rawEntries.notes,
      denier: batches.denier,
      doNo: rawEntries.doNo,
      challanNo: rawEntries.supplierChallanNo,
      invoiceNo: rawEntries.invoiceNo,
      creditNoteWithStock: rawEntries.creditNoteWithStock,
    })
    .from(rawEntries)
    .innerJoin(batches, eq(batches.id, rawEntries.batchId))
    .where(and(eq(rawEntries.id, id), isNull(rawEntries.deletedAt)))
    .limit(1)
    .for("update");
  if (!row) throw new HistoryError("not_found", 404);
  const snapshot: RawSnapshot = {
    entryKind: normalizeEntryKind(row.entryKind),
    date: row.date,
    supplierId: row.supplierId,
    ownerId: row.ownerId,
    lotNo: row.lotNo,
    netKg: row.netKg,
    grossKg: row.grossKg,
    tareKg: row.tareKg,
    bags: row.bags,
    eachBagKg: row.eachBagKg,
    cones: row.cones,
    boxes: row.boxes,
    notes: row.notes,
    denier: row.denier,
    doNo: row.doNo,
    challanNo: row.challanNo,
    invoiceNo: row.invoiceNo,
    creditNoteWithStock: Boolean(row.creditNoteWithStock),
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
  entryKind: rawEntries.entryKind,
  date: rawEntries.date,
  supplierId: rawEntries.supplierId,
  supplierName: parties.name,
  grossKg: rawEntries.grossKg,
  tareKg: rawEntries.tareKg,
  bags: rawEntries.bags,
  eachBagKg: rawEntries.eachBagKg,
  cones: rawEntries.cones,
  boxes: rawEntries.boxes,
  notes: rawEntries.notes,
  doNo: rawEntries.doNo,
  challanNo: rawEntries.supplierChallanNo,
  invoiceNo: rawEntries.invoiceNo,
  creditNoteWithStock: rawEntries.creditNoteWithStock,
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
  entryKind: string;
  date: string;
  supplierId: string | null;
  supplierName: string | null;
  grossKg: number | null;
  tareKg: number | null;
  notes: string | null;
  doNo: string | null;
  challanNo: string | null;
  invoiceNo: string | null;
  creditNoteWithStock: number;
  batchId: string;
  lotNo: string | null;
  netKg: number | null;
  bags: number | null;
  eachBagKg: number | null;
  cones: number | null;
  boxes: number | null;
  denier: string | null;
  ownerId: string;
  createdAt: string;
  stockRevision: number;
  allocatedKg: number;
  allMaterialMoved: number;
  quantityReviewRequired: number;
};

export const ownerCompany = alias(companies, "owner_company");
export const ownerParty = alias(parties, "owner_party");

/** Owner columns joined inline: the same register rows also carry their owner name. */
export const joinedWithOwner = {
  ...joined,
  ownerCompanyId: ownerCompany.id,
  ownerCompanyName: ownerCompany.name,
  ownerPartyId: ownerParty.id,
  ownerPartyName: ownerParty.name,
};

/** Owner ids resolve against companies first, parties second. */
export function entryOwner(row: {
  ownerCompanyId: string | null;
  ownerCompanyName: string | null;
  ownerPartyId: string | null;
  ownerPartyName: string | null;
}): { type: OwnerType; name: string } | null {
  if (row.ownerCompanyId !== null && row.ownerCompanyName !== null)
    return { type: "company", name: row.ownerCompanyName };
  if (row.ownerPartyId !== null && row.ownerPartyName !== null)
    return { type: "party", name: row.ownerPartyName };
  return null;
}

/**
 * Owner names for one row inserted inside a transaction that already holds its
 * lock. Write resolution only accepts a live owner: a binned company or party
 * no longer resolves, while historical display joins keep showing the name a
 * saved receipt recorded.
 */
export async function resolveOwner(
  db: Db,
  ownerId: string,
): Promise<{ type: OwnerType; name: string } | null> {
  const companyRows = await db
    .select({ name: companies.name })
    .from(companies)
    .where(and(eq(companies.id, ownerId), isNull(companies.deletedAt)));
  const company = companyRows[0];
  if (company) return { type: "company", name: company.name };
  const partyRows = await db
    .select({ name: parties.name })
    .from(parties)
    .where(and(eq(parties.id, ownerId), isNull(parties.deletedAt)));
  const party = partyRows[0];
  if (party) return { type: "party", name: party.name };
  return null;
}

/**
 * Same precedence outside a transaction: both lookups start together and the
 * company still wins, so a caller reading a receipt pays one round trip. The
 * typed `Database` keeps a transaction, which cannot run two HTTP statements at
 * once, out of this helper at compile time.
 */
export async function resolveOwnerConcurrently(
  db: Database,
  ownerId: string,
): Promise<{ type: OwnerType; name: string } | null> {
  const [companyRows, partyRows] = await Promise.all([
    db
      .select({ name: companies.name })
      .from(companies)
      .where(and(eq(companies.id, ownerId), isNull(companies.deletedAt))),
    db
      .select({ name: parties.name })
      .from(parties)
      .where(and(eq(parties.id, ownerId), isNull(parties.deletedAt))),
  ]);
  const company = companyRows[0];
  if (company) return { type: "company", name: company.name };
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
    entryKind: normalizeEntryKind(row.entryKind),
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
    eachBagKg: row.eachBagKg,
    cones: row.cones,
    boxes: row.boxes,
    notes: row.notes,
    denier: row.denier,
    doNo: row.doNo,
    challanNo: row.challanNo,
    invoiceNo: row.invoiceNo,
    creditNoteWithStock: Boolean(row.creditNoteWithStock),
    createdAt: row.createdAt,
  };
}

/** One live entry, shaped for the client — null when it is missing or binned. */
export async function readEntry(db: Db, id: string): Promise<RawEntry | null> {
  const rows = await db
    .select(joinedWithOwner)
    .from(rawEntries)
    .innerJoin(batches, eq(batches.id, rawEntries.batchId))
    .leftJoin(parties, eq(parties.id, rawEntries.supplierId))
    .leftJoin(ownerCompany, eq(ownerCompany.id, batches.ownerId))
    .leftJoin(ownerParty, eq(ownerParty.id, batches.ownerId))
    .where(and(eq(rawEntries.id, id), isNull(rawEntries.deletedAt)));
  const row = rows[0];
  if (!row) return null;
  const owner = entryOwner(row);
  return owner ? toEntry(row, owner) : null;
}
