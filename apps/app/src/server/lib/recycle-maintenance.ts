/**
 * Empties the Recycle bin of what can no longer be restored, once a day. A
 * record something else still names stays hidden until that is gone too, so an
 * old challan never loses its party or color.
 */
import { and, eq, inArray, lte, notExists, or, sql } from "drizzle-orm";
import type { MySqlColumn } from "drizzle-orm/mysql-core";
import { RECYCLE_RETENTION_MS } from "@kataria-syntex/shared/recycle-bin";
import {
  challanDrafts,
  challanTypes,
  colorRecipes,
  colors,
  companies,
  deliveryLines,
  jobWorkLotOrders,
  jobWorkLots,
  jobWorkRedyes,
  jobWorkReturns,
  locations,
  operationRecords,
  operationSequences,
  orderNumbering,
  orders,
  parties,
  qualities,
  tareItems,
} from "../db/schema";
import { releaseChallanNumbers } from "../modules/challan-numbers";
import { purgeInBatches, type Database } from "./db";

/** Challans, or shared records, removed in one run. The rest wait a day. */
const BATCH = 200;

/** Challans and drafts keep their party and colors inside their saved text. */
function unusedInChallans(db: Database, id: MySqlColumn) {
  return and(
    notExists(
      db
        .select({ one: sql`1` })
        .from(operationRecords)
        .where(sql`instr(${operationRecords.data}, ${id}) > 0`),
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(challanDrafts)
        .where(sql`instr(${challanDrafts.data}, ${id}) > 0`),
    ),
  );
}

/** Challans of every type, with the lots and lines that belong to them. */
async function purgeChallans(db: Database, cutoff: string): Promise<number> {
  const records = await db
    .select({ id: operationRecords.id })
    .from(operationRecords)
    .where(lte(operationRecords.deletedAt, cutoff))
    .limit(BATCH);
  if (!records.length) return 0;
  const ids = records.map((row) => row.id);
  const lots = await db
    .select({ id: jobWorkLots.id })
    .from(jobWorkLots)
    .where(inArray(jobWorkLots.recordId, ids));
  const lotIds = lots.map((row) => row.id);
  // The challan itself goes last: a run that stops halfway finds it again.
  if (lotIds.length) {
    await Promise.all([
      db.delete(jobWorkReturns).where(inArray(jobWorkReturns.lotId, lotIds)),
      db
        .delete(jobWorkLotOrders)
        .where(inArray(jobWorkLotOrders.lotId, lotIds)),
      db
        .delete(jobWorkRedyes)
        .where(
          or(
            inArray(jobWorkRedyes.sourceLotId, lotIds),
            inArray(jobWorkRedyes.targetLotId, lotIds),
          ),
        ),
    ]);
    await db.delete(jobWorkLots).where(inArray(jobWorkLots.id, lotIds));
  }
  await db.delete(deliveryLines).where(inArray(deliveryLines.recordId, ids));
  // Only now is a deleted challan's number free again.
  await releaseChallanNumbers(db, ids);
  await db.delete(operationRecords).where(inArray(operationRecords.id, ids));
  return ids.length;
}

function purgeOrders(db: Database, cutoff: string): Promise<number> {
  return purgeInBatches((size) =>
    db
      .delete(orders)
      .where(
        and(
          lte(orders.deletedAt, cutoff),
          notExists(
            db
              .select({ one: sql`1` })
              .from(jobWorkLotOrders)
              .where(eq(jobWorkLotOrders.orderId, orders.id)),
          ),
          notExists(
            db
              .select({ one: sql`1` })
              .from(deliveryLines)
              .where(eq(deliveryLines.orderId, orders.id)),
          ),
        ),
      )
      .limit(size),
  );
}

async function purgeParties(db: Database, cutoff: string): Promise<number> {
  const rows = await db
    .select({ id: parties.id })
    .from(parties)
    .where(
      and(
        lte(parties.deletedAt, cutoff),
        notExists(
          db
            .select({ one: sql`1` })
            .from(orders)
            .where(
              or(
                eq(orders.partyId, parties.id),
                eq(orders.jobWorkerId, parties.id),
              ),
            ),
        ),
        unusedInChallans(db, parties.id),
      ),
    )
    .limit(BATCH);
  if (!rows.length) return 0;
  const ids = rows.map((row) => row.id);
  await db.delete(locations).where(inArray(locations.partyId, ids));
  await db.delete(parties).where(inArray(parties.id, ids));
  return ids.length;
}

function purgeColors(db: Database, cutoff: string): Promise<number> {
  return purgeInBatches((size) =>
    db
      .delete(colors)
      .where(
        and(
          lte(colors.deletedAt, cutoff),
          notExists(
            db
              .select({ one: sql`1` })
              .from(orders)
              .where(eq(orders.colorId, colors.id)),
          ),
          notExists(
            db
              .select({ one: sql`1` })
              .from(colorRecipes)
              .where(eq(colorRecipes.colorId, colors.id)),
          ),
          // A lot can be given its color after its challan was saved.
          notExists(
            db
              .select({ one: sql`1` })
              .from(jobWorkLots)
              .where(eq(jobWorkLots.colorId, colors.id)),
          ),
          unusedInChallans(db, colors.id),
        ),
      )
      .limit(size),
  );
}

function purgeQualities(db: Database, cutoff: string): Promise<number> {
  return purgeInBatches((size) =>
    db
      .delete(qualities)
      .where(
        and(
          lte(qualities.deletedAt, cutoff),
          notExists(
            db
              .select({ one: sql`1` })
              .from(colorRecipes)
              .where(eq(colorRecipes.qualityId, qualities.id)),
          ),
        ),
      )
      .limit(size),
  );
}

/** A firm goes only once it holds no order, challan or draft at all. */
async function purgeCompanies(db: Database, cutoff: string): Promise<number> {
  const rows = await db
    .select({ id: companies.id })
    .from(companies)
    .where(
      and(
        lte(companies.deletedAt, cutoff),
        ...[orders, operationRecords, challanDrafts].map((table) =>
          notExists(
            db
              .select({ one: sql`1` })
              .from(table)
              .where(eq(table.companyId, companies.id)),
          ),
        ),
      ),
    )
    .limit(BATCH);
  if (!rows.length) return 0;
  const ids = rows.map((row) => row.id);
  await Promise.all([
    db.delete(challanTypes).where(inArray(challanTypes.companyId, ids)),
    db.delete(orderNumbering).where(inArray(orderNumbering.companyId, ids)),
    db.delete(operationSequences).where(inArray(operationSequences.scope, ids)),
  ]);
  await db.delete(companies).where(inArray(companies.id, ids));
  return ids.length;
}

/** What names other records goes first, so one run can clear a whole chain. */
export async function purgeRecycleBin(db: Database, now = new Date()) {
  const cutoff = new Date(now.getTime() - RECYCLE_RETENTION_MS).toISOString();
  const challans = await purgeChallans(db, cutoff);
  const [deletedOrders, recipes, tares] = await Promise.all([
    purgeOrders(db, cutoff),
    purgeInBatches((size) =>
      db
        .delete(colorRecipes)
        .where(lte(colorRecipes.deletedAt, cutoff))
        .limit(size),
    ),
    // A challan keeps its own copy of the tare items it used.
    purgeInBatches((size) =>
      db.delete(tareItems).where(lte(tareItems.deletedAt, cutoff)).limit(size),
    ),
  ]);
  const [deletedParties, deletedColors, deletedQualities, firms] =
    await Promise.all([
      purgeParties(db, cutoff),
      purgeColors(db, cutoff),
      purgeQualities(db, cutoff),
      purgeCompanies(db, cutoff),
    ]);
  return {
    challans,
    orders: deletedOrders,
    recipes,
    tares,
    parties: deletedParties,
    colors: deletedColors,
    qualities: deletedQualities,
    companies: firms,
  };
}
