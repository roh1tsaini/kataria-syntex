import { and, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { formatOperationNumber } from "@kataria-syntex/shared/challan-core";
import { RECYCLE_RETENTION_MS } from "@kataria-syntex/shared/recycle-bin";
import { indiaToday } from "@kataria-syntex/shared/india-time";
import {
  DEFAULT_ORDER_PREFIX,
  ORDER_CREATE_OPERATION_SCOPE,
} from "@kataria-syntex/shared/orders-core";
import {
  orderSaveResultSchema,
  type OrderCreateInput,
  type OrderFields,
  type OrderNumbering,
  type OrderNumberingSave,
  type OrderRecord,
  type OrderSaveResult,
  type OrderStatusAction,
  type OrderUpdateInput,
} from "@kataria-syntex/shared/orders";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { businessTransaction } from "../auth/permissions";
import type { Actor } from "../auth/session";
import {
  colors,
  companies,
  locations,
  orderNumbering,
  orders,
  parties,
  qualities,
} from "../db/schema";
import type { Database, Transaction } from "../lib/db";
import { toIso } from "../lib/datetime";
import { executeStockOperation } from "../lib/stock-operation";
import { generateId } from "../lib/token";
import {
  MAX_SEQUENCE,
  ORDER_COUNTER,
  advanceSeriesCounters,
  counterYear,
  highestFormattedNumber,
  readSeriesCounter,
  setSeriesCounters,
} from "./flow-counters";
import { historyActor, recordHistory } from "./history";
import { recalculateOrderProgress } from "./job-work-flow";
import {
  orderChanges,
  orderHistory,
  orderNumberingHistory,
  orderStatusChanges,
} from "./order-history";
import { hydrateOrders, OrderError, type OrderRow } from "./orders";

async function lockCompany(tx: Transaction, companyId: string) {
  const [company] = await tx
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.id, companyId), isNull(companies.deletedAt)))
    .limit(1)
    .for("update");
  if (!company) throw new OrderError("invalid_request", 400, "companyId");
}

async function validateParties(
  tx: Transaction,
  partyIds: readonly string[],
  allowedDeleted: ReadonlySet<string> = new Set(),
  field: string,
) {
  const ids = [...new Set(partyIds)];
  if (!ids.length) return;
  const rows = await tx
    .select({ id: parties.id, deletedAt: parties.deletedAt })
    .from(parties)
    .where(inArray(parties.id, ids))
    .for("update");
  const deletedAtById = new Map(rows.map((row) => [row.id, row.deletedAt]));
  if (
    ids.some((id) => {
      if (!deletedAtById.has(id)) return true;
      const deletedAt = deletedAtById.get(id);
      return deletedAt != null && !allowedDeleted.has(id);
    })
  ) {
    throw new OrderError("invalid_request", 400, field);
  }
}

async function validateColors(
  tx: Transaction,
  colorIds: readonly (string | null)[],
  allowedDeleted: ReadonlySet<string> = new Set(),
  field = "orders",
) {
  const ids = [...new Set(colorIds.flatMap((id) => (id === null ? [] : [id])))];
  if (!ids.length) return;
  const rows = await tx
    .select({ id: colors.id, deletedAt: colors.deletedAt })
    .from(colors)
    .where(inArray(colors.id, ids));
  const deletedAtById = new Map(rows.map((row) => [row.id, row.deletedAt]));
  if (
    ids.some((id) => {
      if (!deletedAtById.has(id)) return true;
      const deletedAt = deletedAtById.get(id);
      return deletedAt != null && !allowedDeleted.has(id);
    })
  ) {
    throw new OrderError("invalid_request", 400, field);
  }
}

async function validateDeniers(
  tx: Transaction,
  deniers: readonly string[],
  existingDenier?: string,
  field = "orders",
) {
  const old = existingDenier?.trim().toLowerCase() ?? null;
  const wanted = [
    ...new Set(
      deniers
        .map((name) => name.trim().toLowerCase())
        .filter((name) => name !== old),
    ),
  ];
  if (!wanted.length) return;
  const rows = await tx
    .select({ name: qualities.name })
    .from(qualities)
    .where(
      and(
        isNull(qualities.deletedAt),
        inArray(sql`lower(trim(${qualities.name}))`, wanted),
      ),
    );
  const active = new Set(rows.map((row) => row.name.trim().toLowerCase()));
  if (wanted.some((name) => !active.has(name)))
    throw new OrderError("invalid_request", 400, field);
}

async function resolveLocations(
  tx: Transaction,
  entries: readonly Pick<OrderFields, "partyId" | "deliveryLocationId">[],
  existingOrder?: {
    partyId: string;
    deliveryLocationId: string | null;
    deliveryLocationAddress: string | null;
  },
): Promise<(string | null)[]> {
  const locationIds = [
    ...new Set(
      entries.flatMap((entry) =>
        entry.deliveryLocationId ? [entry.deliveryLocationId] : [],
      ),
    ),
  ];
  const byId = new Map<string, { partyId: string; address: string }>();
  if (locationIds.length) {
    const rows = await tx
      .select({
        id: locations.id,
        partyId: locations.partyId,
        address: locations.address,
      })
      .from(locations)
      .where(inArray(locations.id, locationIds));
    for (const row of rows) {
      byId.set(row.id, { partyId: row.partyId, address: row.address });
    }
  }
  return entries.map((entry) => {
    if (entry.deliveryLocationId === null) return null;
    const found = byId.get(entry.deliveryLocationId);
    if (found && found.partyId === entry.partyId) return found.address;
    if (
      existingOrder &&
      existingOrder.partyId === entry.partyId &&
      existingOrder.deliveryLocationId === entry.deliveryLocationId
    ) {
      // Editing keeps the saved snapshot when the party removed that address later.
      return existingOrder.deliveryLocationAddress;
    }
    throw new OrderError("invalid_request", 400, "deliveryLocationId");
  });
}

async function lockedOrder(
  tx: Transaction,
  company: string,
  id: string,
  revision?: number,
): Promise<OrderRow> {
  const [row] = await tx
    .select()
    .from(orders)
    .where(
      and(
        eq(orders.id, id),
        eq(orders.companyId, company),
        isNull(orders.deletedAt),
      ),
    )
    .for("update");
  if (!row) throw new OrderError("not_found", 404);
  if (revision !== undefined && row.revision !== revision)
    throw new OrderError("order_revision_conflict", 409);
  return row;
}

async function hydratedOne(
  tx: Transaction,
  row: OrderRow,
): Promise<OrderRecord> {
  const [record] = await hydrateOrders(tx, [row]);
  if (!record) throw new Error("Failed to hydrate order");
  return record;
}

async function readCurrentOrder(
  tx: Transaction,
  company: string,
  id: string,
): Promise<OrderRecord> {
  const [row] = await tx
    .select()
    .from(orders)
    .where(and(eq(orders.id, id), eq(orders.companyId, company)));
  if (!row) throw new Error("Failed to load order");
  return hydratedOne(tx, row);
}

/**
 * Allocates `count` consecutive order numbers for `date`. Call inside a
 * transaction after locking the company row so concurrent saves never overlap.
 */
async function takeOrderNumbers(
  tx: Transaction,
  companyId: string,
  date: string,
  count: number,
): Promise<{ number: number; orderNo: string }[]> {
  const [settings] = await tx
    .select()
    .from(orderNumbering)
    .where(eq(orderNumbering.companyId, companyId))
    .limit(1)
    .for("update");
  const prefix = settings?.prefix ?? DEFAULT_ORDER_PREFIX;
  const suffix = settings?.suffix ?? "";
  const reset = Boolean(settings?.resetOnFinancialYear);
  const start = await readSeriesCounter(
    tx,
    companyId,
    ORDER_COUNTER,
    counterYear(reset, date),
    true,
  );
  if (start + count > MAX_SEQUENCE)
    throw new OrderError("operation_number_unavailable", 409);
  await advanceSeriesCounters(
    tx,
    companyId,
    ORDER_COUNTER,
    date,
    start + count,
  );
  return Array.from({ length: count }, (_, index) => {
    const number = start + index;
    return {
      number,
      orderNo: formatOperationNumber(prefix, number, suffix),
    };
  });
}

export async function saveOrderNumbering(
  db: Database,
  auth: Actor,
  input: OrderNumberingSave,
): Promise<OrderNumbering> {
  return businessTransaction(db, auth, async (tx) => {
    const company = input.companyId;
    await lockCompany(tx, company);
    const [existing] = await tx
      .select()
      .from(orderNumbering)
      .where(eq(orderNumbering.companyId, company))
      .limit(1)
      .for("update");
    const previous = existing
      ? {
          prefix: existing.prefix,
          suffix: existing.suffix,
          resetOnFinancialYear: Boolean(existing.resetOnFinancialYear),
        }
      : {
          prefix: DEFAULT_ORDER_PREFIX,
          suffix: "",
          resetOnFinancialYear: false,
        };
    const today = indiaToday();
    const year = counterYear(true, today);
    const previousNext =
      input.nextNumber !== undefined
        ? await readSeriesCounter(
            tx,
            company,
            ORDER_COUNTER,
            counterYear(previous.resetOnFinancialYear, today),
            true,
          )
        : undefined;
    const renumbered =
      input.nextNumber !== undefined ||
      previous.prefix !== input.prefix ||
      previous.suffix !== input.suffix ||
      previous.resetOnFinancialYear !== input.resetOnFinancialYear;
    const nextNumber =
      input.nextNumber ??
      (await readSeriesCounter(
        tx,
        company,
        ORDER_COUNTER,
        counterYear(input.resetOnFinancialYear, today),
        true,
      ));
    if (renumbered) {
      const existingRows = await tx
        .select({ number: orders.orderNo, date: orders.date })
        .from(orders)
        .where(eq(orders.companyId, company));
      if (highestFormattedNumber(existingRows, input, year) >= nextNumber)
        throw new OrderError("order_number_used", 409);
    }
    const now = new Date().toISOString();
    const values = {
      prefix: input.prefix,
      suffix: input.suffix,
      resetOnFinancialYear: input.resetOnFinancialYear ? 1 : 0,
      updatedAt: now,
    };
    if (existing) {
      await tx
        .update(orderNumbering)
        .set(values)
        .where(eq(orderNumbering.companyId, company));
    } else {
      await tx.insert(orderNumbering).values({ companyId: company, ...values });
    }
    if (input.nextNumber !== undefined) {
      await setSeriesCounters(tx, company, ORDER_COUNTER, year, nextNumber);
    }
    await recordHistory(tx, historyActor(auth), [
      orderNumberingHistory(
        existing ? "edited" : "added",
        company,
        {
          prefix: input.prefix,
          suffix: input.suffix,
          resetOnFinancialYear: input.resetOnFinancialYear,
          ...(input.nextNumber !== undefined ? { nextNumber } : {}),
        },
        existing
          ? {
              ...previous,
              ...(previousNext !== undefined
                ? { nextNumber: previousNext }
                : {}),
            }
          : undefined,
      ),
    ]);
    return {
      prefix: input.prefix,
      suffix: input.suffix,
      resetOnFinancialYear: input.resetOnFinancialYear,
      nextNumber,
      nextOrderNo: formatOperationNumber(
        input.prefix,
        nextNumber,
        input.suffix,
      ),
    };
  });
}

export async function createOrder(
  db: Database,
  auth: Actor,
  input: OrderCreateInput,
  operation: StockOperationReference,
): Promise<OrderSaveResult> {
  return businessTransaction(db, auth, async (tx) => {
    const writeOrders = async () => {
      await lockCompany(tx, input.companyId);
      await validateDeniers(
        tx,
        input.orders.map((entry) => entry.denier),
      );
      await validateParties(
        tx,
        input.orders.map((entry) => entry.partyId),
        new Set(),
        "partyId",
      );
      await validateParties(
        tx,
        input.orders.flatMap((entry) =>
          entry.jobWorkerId ? [entry.jobWorkerId] : [],
        ),
        new Set(),
        "orders",
      );
      await validateColors(
        tx,
        input.orders.map((entry) => entry.colorId),
      );
      const addresses = await resolveLocations(tx, input.orders);
      const assigned = await takeOrderNumbers(
        tx,
        input.companyId,
        input.date,
        input.orders.length,
      );
      const now = new Date().toISOString();
      const rows: OrderRow[] = input.orders.map((entry, index) => {
        const numbered = assigned[index];
        if (!numbered) {
          throw new Error("Order number allocation did not cover all orders");
        }
        return {
          id: generateId(),
          companyId: input.companyId,
          orderNo: numbered.orderNo,
          number: numbered.number,
          date: input.date,
          dueDate: entry.dueDate,
          partyId: entry.partyId,
          deliveryLocationId: entry.deliveryLocationId,
          deliveryLocationAddress: addresses[index] ?? null,
          denier: entry.denier,
          colorId: entry.colorId,
          jobWorkerId: entry.jobWorkerId,
          targetKg: entry.targetKg,
          targetCones: entry.targetCones,
          notes: entry.notes,
          status: "open",
          statusReason: null,
          statusChangedAt: null,
          finishedBy: null,
          revision: 1,
          sentCones: 0,
          sentKg: 0,
          toSendCones:
            entry.targetCones !== null && entry.targetCones > 0
              ? entry.targetCones
              : null,
          toSendKg:
            entry.targetKg !== null && entry.targetKg > 0
              ? entry.targetKg
              : null,
          pendingCones: 0,
          pendingKg: 0,
          goodCones: 0,
          goodKg: 0,
          readyCones: 0,
          readyKg: 0,
          rejectedCones: 0,
          rejectedOpenCones: 0,
          lostCones: 0,
          lostKg: 0,
          deliveredCones: 0,
          deliveredKg: 0,
          weighedSentKg: null,
          weighedReturnedKg: null,
          counted: 1,
          hasReturn: 0,
          hasOpenLot: 0,
          needToSend: 1,
          needAtWorker: 0,
          needReady: 0,
          stage: "not_sent",
          createdBy: auth.userId,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        };
      });
      await tx.insert(orders).values(rows);
      const saved = await hydrateOrders(tx, rows);
      await recordHistory(
        tx,
        historyActor(auth),
        rows.map((row) => orderHistory("added", row)),
      );
      return { orders: saved };
    };
    return executeStockOperation(
      tx,
      {
        userId: auth.userId,
        id: operation.id,
        createdAt: operation.createdAt,
        scope: ORDER_CREATE_OPERATION_SCOPE,
        payload: input,
      },
      orderSaveResultSchema,
      writeOrders,
    );
  });
}

export async function updateOrder(
  db: Database,
  auth: Actor,
  company: string,
  id: string,
  input: OrderUpdateInput,
): Promise<{ order: OrderRecord }> {
  return businessTransaction(db, auth, async (tx) => {
    const row = await lockedOrder(tx, company, id, input.revision);
    const before = await hydratedOne(tx, row);
    await validateDeniers(tx, [input.denier], row.denier, "denier");
    await validateParties(
      tx,
      [input.partyId],
      new Set([row.partyId]),
      "partyId",
    );
    await validateParties(
      tx,
      input.jobWorkerId ? [input.jobWorkerId] : [],
      row.jobWorkerId ? new Set([row.jobWorkerId]) : new Set(),
      "jobWorkerId",
    );
    await validateColors(
      tx,
      [input.colorId],
      row.colorId ? new Set([row.colorId]) : new Set(),
      "colorId",
    );
    const [deliveryLocationAddress] = await resolveLocations(tx, [input], row);
    const now = new Date().toISOString();
    await tx
      .update(orders)
      .set({
        date: input.date,
        dueDate: input.dueDate,
        partyId: input.partyId,
        deliveryLocationId: input.deliveryLocationId,
        deliveryLocationAddress: deliveryLocationAddress ?? null,
        denier: input.denier,
        colorId: input.colorId,
        jobWorkerId: input.jobWorkerId,
        targetKg: input.targetKg,
        targetCones: input.targetCones,
        notes: input.notes,
        revision: row.revision + 1,
        updatedAt: now,
      })
      .where(eq(orders.id, id));
    await recalculateOrderProgress(tx, company, [id], now);
    const after = await readCurrentOrder(tx, company, id);
    await recordHistory(tx, historyActor(auth), [
      orderHistory("edited", row, orderChanges(before, after)),
    ]);
    return { order: after };
  });
}

export async function changeOrderStatus(
  db: Database,
  auth: Actor,
  company: string,
  id: string,
  action: OrderStatusAction,
): Promise<{ order: OrderRecord }> {
  return businessTransaction(db, auth, async (tx) => {
    const row = await lockedOrder(tx, company, id, action.revision);
    if (row.status === action.status)
      throw new OrderError("invalid_order_transition", 409);
    const now = new Date().toISOString();
    const statusReason =
      action.status === "completed" || action.status === "cancelled"
        ? action.reason
        : null;
    await tx
      .update(orders)
      .set({
        status: action.status,
        statusReason,
        statusChangedAt: now,
        // Manual status changes clear any challan finish ownership.
        finishedBy: null,
        revision: row.revision + 1,
        updatedAt: now,
      })
      .where(eq(orders.id, id));
    await recalculateOrderProgress(tx, company, [id], now);
    const after = await readCurrentOrder(tx, company, id);
    await recordHistory(tx, historyActor(auth), [
      orderHistory("edited", row, orderStatusChanges(row, after)),
    ]);
    return { order: after };
  });
}

export async function deleteOrder(
  db: Database,
  auth: Actor,
  company: string,
  id: string,
  revision: number,
): Promise<void> {
  await businessTransaction(db, auth, async (tx) => {
    const row = await lockedOrder(tx, company, id, revision);
    const now = new Date().toISOString();
    await tx
      .update(orders)
      .set({ deletedAt: now, updatedAt: now, revision: row.revision + 1 })
      .where(eq(orders.id, id));
    await recordHistory(tx, historyActor(auth), [orderHistory("deleted", row)]);
  });
}

/** Restores an order deleted within the Recycle bin window. */
export async function restoreOrder(
  db: Database,
  auth: Actor,
  company: string,
  id: string,
): Promise<void> {
  await businessTransaction(db, auth, async (tx) => {
    const [row] = await tx
      .select()
      .from(orders)
      .where(
        and(
          eq(orders.id, id),
          eq(orders.companyId, company),
          isNotNull(orders.deletedAt),
          gt(
            orders.deletedAt,
            toIso(new Date(Date.now() - RECYCLE_RETENTION_MS)),
          ),
        ),
      )
      .limit(1)
      .for("update");
    if (
      !row?.deletedAt ||
      new Date(row.deletedAt).getTime() + RECYCLE_RETENTION_MS <= Date.now()
    )
      throw new OrderError("not_found", 404);
    const now = toIso(new Date());
    await tx
      .update(orders)
      .set({ deletedAt: null, updatedAt: now, revision: row.revision + 1 })
      .where(eq(orders.id, id));
    await recordHistory(tx, historyActor(auth), [
      orderHistory("restored", row),
    ]);
  });
}
