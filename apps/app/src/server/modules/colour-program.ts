import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/mysql-core";
import {
  colourProgramEntrySchema,
  colourProgramListResponseSchema,
  colourProgramStatus,
  computeColourProgramPendingKg,
  IN_HOUSE_PARTY_ID,
  roundJobKg,
  type ColourProgramCreateInput,
  type ColourProgramDeliveryCreateInput,
  type ColourProgramEntry,
  type ColourProgramListResponse,
  type ColourProgramQuery,
} from "@kataria-syntex/shared";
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
import { type Database, type Db } from "../lib/db";
import { appendVersion } from "../lib/history";
import { registerWords } from "../lib/register-read";
import { generateId } from "../lib/token";
import { JobWorkError } from "./job-work-calculations";
import { tagPartyByUse } from "./masters";

async function loadColourProgramEntries(
  db: Db,
  companyId: string,
  filters: {
    entryId?: string;
    workerId?: string;
    deliveryPartyId?: string;
    brokerId?: string;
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
      createdAt: row.entry.createdAt,
      updatedAt: row.entry.updatedAt,
    });
  });
}

export async function listColourProgram(
  db: Database,
  query: ColourProgramQuery,
): Promise<ColourProgramListResponse> {
  const entries = await loadColourProgramEntries(db, query.company, {
    workerId: query.workerId,
    deliveryPartyId: query.deliveryPartyId,
    brokerId: query.brokerId,
  });

  const words = registerWords(query.q);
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
    summary: {
      plannedKg: roundJobKg(plannedGrams / 1000),
      deliveredKg: roundJobKg(deliveredGrams / 1000),
      pendingKg: roundJobKg(pendingGrams / 1000),
      pendingCount,
      deliveredCount,
    },
  });
}

export async function createColourProgramEntry(
  db: Database,
  input: ColourProgramCreateInput,
  auth: AuthContext,
): Promise<ColourProgramEntry> {
  return businessTransaction(db, auth, "job_work.manage", async (tx) => {
    const [company] = await tx
      .select({ id: companies.id })
      .from(companies)
      .where(
        and(eq(companies.id, input.companyId), isNull(companies.deletedAt)),
      )
      .for("update");
    if (!company) throw new JobWorkError("not_found");

    const normalized = {
      date: input.date,
      workerId: input.workerId ?? null,
      denier: input.denier?.trim() || null,
      colorId: input.colorId ?? null,
      deliveryPartyId: input.deliveryPartyId ?? null,
      brokerId: input.brokerId ?? null,
      plannedKg: roundJobKg(input.plannedKg),
      notes: input.notes?.trim() || null,
    };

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

    if (normalized.workerId === IN_HOUSE_PARTY_ID)
      throw new JobWorkError("invalid_job_work");

    const partyIds = [
      ...new Set(
        [
          normalized.workerId,
          normalized.deliveryPartyId,
          normalized.brokerId,
        ].filter((value): value is string => Boolean(value)),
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

    if (normalized.colorId) {
      const [foundColor] = await tx
        .select({ id: colors.id })
        .from(colors)
        .where(
          and(eq(colors.id, normalized.colorId), isNull(colors.deletedAt)),
        );
      if (!foundColor) throw new JobWorkError("invalid_job_work");
    }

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
      createdBy: auth.userId,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    await tx.insert(colourProgramEntries).values(entry);

    if (normalized.workerId)
      await tagPartyByUse(tx, normalized.workerId, "job worker", auth.userId);
    if (normalized.deliveryPartyId)
      await tagPartyByUse(
        tx,
        normalized.deliveryPartyId,
        "customer",
        auth.userId,
      );
    if (normalized.brokerId)
      await tagPartyByUse(tx, normalized.brokerId, "broker", auth.userId);

    await appendVersion(tx, {
      entity: "colour_program",
      recordId: entry.id,
      kind: "create",
      before: null,
      data: entry,
      userId: auth.userId,
    });

    const [created] = await loadColourProgramEntries(tx, input.companyId, {
      entryId: entry.id,
    });
    if (!created) throw new JobWorkError("not_found");
    return created;
  });
}

export async function recordColourProgramDelivery(
  db: Database,
  input: ColourProgramDeliveryCreateInput,
  auth: AuthContext,
): Promise<ColourProgramEntry> {
  return businessTransaction(db, auth, "job_work.manage", async (tx) => {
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
      .set({ updatedAt: now })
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
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(colourProgramEntries.id, entry.id));

    await appendVersion(tx, {
      entity: "colour_program",
      recordId: entry.id,
      kind: "delete",
      before: entry,
      data: { ...entry, deletedAt: now },
      userId: auth.userId,
    });
  });
}
