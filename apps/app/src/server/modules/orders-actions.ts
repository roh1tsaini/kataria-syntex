import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import {
  ORDER_CREATE_OPERATION_SCOPE,
  deriveOrderStatus,
} from "@kataria-syntex/shared/orders-core";
import {
  orderHistoryPayloadSchema,
  orderSaveResultSchema,
  orderSnapshotSchema,
  orderStatusSchema,
} from "@kataria-syntex/shared/orders";
import type {
  OrderCreateInput,
  OrderHistoryPayload,
  OrderRecord,
  OrderSaveResult,
  OrderStatusAction,
  OrderUpdateInput,
} from "@kataria-syntex/shared/orders";
import { businessTransaction } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
import {
  qualities,
  companies,
  parties,
  locations,
  colors,
  orders,
  orderLines,
  orderSequences,
} from "../db/schema";
import type { Database, Transaction } from "../lib/db";
import { appendVersion, listVersions, retainedVersion } from "../lib/history";
import { executeStockOperation } from "../lib/stock-operation";
import { generateId } from "../lib/token";
import { getOrder, hydrateOrders, OrderError } from "./orders";

type Input = OrderCreateInput | OrderUpdateInput;
async function validateColors(
  tx: Transaction,
  lines: readonly { colorId: string | null }[],
  allowedDeleted: ReadonlySet<string> = new Set(),
) {
  const ids = [
    ...new Set(
      lines.flatMap((line) => (line.colorId === null ? [] : [line.colorId])),
    ),
  ];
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
    throw new OrderError("invalid_request", 400, "lines");
  }
}
async function validateJobWorkers(
  tx: Transaction,
  lines: readonly { jobWorkerId: string | null }[],
  allowedDeleted: ReadonlySet<string> = new Set(),
) {
  const ids = [
    ...new Set(
      lines.flatMap((line) =>
        line.jobWorkerId === null ? [] : [line.jobWorkerId],
      ),
    ),
  ];
  if (!ids.length) return;
  const rows = await tx
    .select({ id: parties.id, deletedAt: parties.deletedAt })
    .from(parties)
    .where(inArray(parties.id, ids));
  const deletedAtById = new Map(rows.map((row) => [row.id, row.deletedAt]));
  if (
    ids.some((id) => {
      if (!deletedAtById.has(id)) return true;
      const deletedAt = deletedAtById.get(id);
      return deletedAt != null && !allowedDeleted.has(id);
    })
  ) {
    throw new OrderError("invalid_request", 400, "lines");
  }
}
async function validateParty(
  tx: Transaction,
  partyId: string,
  allowDeleted: boolean,
) {
  const [party] = await tx
    .select({ id: parties.id })
    .from(parties)
    .where(
      allowDeleted
        ? eq(parties.id, partyId)
        : and(eq(parties.id, partyId), isNull(parties.deletedAt)),
    )
    .for("update");
  if (!party) throw new OrderError("invalid_request", 400, "partyId");
}
async function validateDeniers(
  tx: Transaction,
  lines: readonly { denier: string }[],
  existing: readonly { denier: string }[] = [],
) {
  const old = new Set(existing.map((line) => line.denier.trim().toLowerCase()));
  const wanted = new Set(
    lines
      .map((line) => line.denier.trim().toLowerCase())
      .filter((name) => !old.has(name)),
  );
  if (!wanted.size) return;
  const rows = await tx
    .select({ name: qualities.name })
    .from(qualities)
    .where(isNull(qualities.deletedAt));
  const active = new Set(rows.map((row) => row.name.trim().toLowerCase()));
  if ([...wanted].some((name) => !active.has(name)))
    throw new OrderError("invalid_request", 400, "lines");
}
async function validateInput(
  tx: Transaction,
  input: Input,
  options: {
    allowedPartyId?: string;
    allowedDeletedColorIds?: ReadonlySet<string>;
    allowedDeletedJobWorkerIds?: ReadonlySet<string>;
  } = {},
) {
  await validateParty(
    tx,
    input.partyId,
    options.allowedPartyId === input.partyId,
  );
  let deliveryLocationAddress: string | null = null;
  if (input.deliveryLocationId !== null) {
    const [location] = await tx
      .select({ address: locations.address })
      .from(locations)
      .where(
        and(
          eq(locations.id, input.deliveryLocationId),
          eq(locations.partyId, input.partyId),
        ),
      );
    if (!location)
      throw new OrderError("invalid_request", 400, "deliveryLocationId");
    deliveryLocationAddress = location.address;
  }
  await validateColors(tx, input.lines, options.allowedDeletedColorIds);
  await validateJobWorkers(tx, input.lines, options.allowedDeletedJobWorkerIds);
  return {
    date: input.date,
    dueDate: input.dueDate,
    partyId: input.partyId,
    deliveryLocationId: input.deliveryLocationId,
    deliveryLocationName: null,
    deliveryLocationAddress,
    notes: input.notes,
  };
}
async function lockedOrder(
  tx: Transaction,
  company: string,
  id: string,
  revision?: number,
) {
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
async function hydrated(
  tx: Transaction,
  row: typeof orders.$inferSelect,
): Promise<OrderRecord> {
  const [record] = await hydrateOrders(tx, [row]);
  if (!record) throw new Error("Failed to hydrate order");
  return record;
}
async function current(
  tx: Transaction,
  company: string,
  id: string,
): Promise<OrderRecord> {
  const [row] = await tx
    .select()
    .from(orders)
    .where(and(eq(orders.id, id), eq(orders.companyId, company)));
  if (!row) throw new Error("Failed to load order");
  return hydrated(tx, row);
}
export async function createOrder(
  db: Database,
  auth: AuthContext,
  input: OrderCreateInput,
  operation: StockOperationReference,
): Promise<OrderSaveResult> {
  return businessTransaction(db, auth, async (tx) => {
    const writeOrder = async () => {
      const [company] = await tx
        .select()
        .from(companies)
        .where(
          and(eq(companies.id, input.companyId), isNull(companies.deletedAt)),
        )
        .for("update");
      if (!company) throw new OrderError("invalid_request", 400, "companyId");
      await validateDeniers(tx, input.lines);
      const fields = await validateInput(tx, input);
      const [seq] = await tx
        .select()
        .from(orderSequences)
        .where(eq(orderSequences.companyId, input.companyId))
        .for("update");
      const number = seq?.nextNumber ?? 1;
      if (seq)
        await tx
          .update(orderSequences)
          .set({ nextNumber: number + 1 })
          .where(eq(orderSequences.companyId, input.companyId));
      else
        await tx
          .insert(orderSequences)
          .values({ companyId: input.companyId, nextNumber: 2 });
      const now = new Date().toISOString();
      const row = {
        ...fields,
        id: generateId(),
        companyId: input.companyId,
        number,
        status: "open",
        statusReason: null,
        statusChangedAt: null,
        revision: 1,
        createdBy: auth.userId,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      };
      await tx.insert(orders).values(row);
      await tx.insert(orderLines).values(
        input.lines.map((line, position) => ({
          ...line,
          id: generateId(),
          orderId: row.id,
          position,
          status: "open",
          statusReason: null,
          statusChangedAt: null,
          createdAt: now,
          updatedAt: now,
        })),
      );
      const saved = await hydrated(tx, row);
      await appendVersion(tx, {
        entity: "order",
        recordId: saved.id,
        kind: "create",
        before: null,
        data: saved,
        userId: auth.userId,
      });
      return { order: saved };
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
      writeOrder,
    );
  });
}
export async function updateOrder(
  db: Database,
  auth: AuthContext,
  company: string,
  id: string,
  input: OrderUpdateInput,
): Promise<{ order: OrderRecord }> {
  return businessTransaction(db, auth, async (tx) => {
    const row = await lockedOrder(tx, company, id, input.revision);
    const before = await hydrated(tx, row);
    const existing = await tx
      .select()
      .from(orderLines)
      .where(eq(orderLines.orderId, id));
    // A closed line records work already promised or refused. Dropping it would
    // move a completed order back to open with no status change and no reason,
    // so only a status action may reopen a line.
    const kept = new Set(
      input.lines.flatMap((line) => (line.id ? [line.id] : [])),
    );
    if (
      existing.some(
        (line) =>
          (line.status === "completed" || line.status === "cancelled") &&
          !kept.has(line.id),
      )
    )
      throw new OrderError("invalid_order_transition", 409);
    await validateDeniers(tx, input.lines, existing);
    const byId = new Map(existing.map((line) => [line.id, line]));
    // A line that keeps its id and color may still point at a color binned
    // after the order was placed; any new or recolored line needs a live one.
    const allowedDeletedColorIds = new Set(
      input.lines.flatMap((line) => {
        if (!line.id || !line.colorId) return [];
        const old = byId.get(line.id);
        return old && old.colorId === line.colorId ? [line.colorId] : [];
      }),
    );
    const allowedDeletedJobWorkerIds = new Set(
      input.lines.flatMap((line) => {
        if (!line.id || !line.jobWorkerId) return [];
        const old = byId.get(line.id);
        return old && old.jobWorkerId === line.jobWorkerId
          ? [line.jobWorkerId]
          : [];
      }),
    );
    const fields = await validateInput(tx, input, {
      allowedPartyId: row.partyId,
      allowedDeletedColorIds,
      allowedDeletedJobWorkerIds,
    });
    const now = new Date().toISOString();
    const nextLines = input.lines.map((line, position) => {
      const old = line.id ? byId.get(line.id) : undefined;
      if (line.id && !old)
        throw new OrderError("invalid_request", 400, "lines");
      return {
        ...line,
        id: old?.id ?? generateId(),
        orderId: id,
        position,
        status: orderStatusSchema.parse(old?.status ?? "open"),
        statusReason: old?.statusReason ?? null,
        statusChangedAt: old?.statusChangedAt ?? null,
        createdAt: old?.createdAt ?? now,
        updatedAt: now,
      };
    });
    const status = deriveOrderStatus(nextLines);
    await tx
      .update(orders)
      .set({
        ...fields,
        status,
        statusReason:
          status === "open" || status === "in_progress"
            ? null
            : row.statusReason,
        statusChangedAt: status !== row.status ? now : row.statusChangedAt,
        revision: row.revision + 1,
        updatedAt: now,
      })
      .where(eq(orders.id, id));
    await tx.delete(orderLines).where(eq(orderLines.orderId, id));
    await tx.insert(orderLines).values(nextLines);
    const after = await current(tx, company, id);
    await appendVersion(tx, {
      entity: "order",
      recordId: id,
      kind: "edit",
      before,
      data: after,
      userId: auth.userId,
    });
    return { order: after };
  });
}
export async function changeOrderStatus(
  db: Database,
  auth: AuthContext,
  company: string,
  id: string,
  action: OrderStatusAction,
): Promise<{ order: OrderRecord }> {
  return businessTransaction(db, auth, async (tx) => {
    const row = await lockedOrder(tx, company, id, action.revision);
    const before = await hydrated(tx, row);
    const existing = await tx
      .select()
      .from(orderLines)
      .where(eq(orderLines.orderId, id))
      .orderBy(asc(orderLines.position));
    if (
      action.target === "order" &&
      action.status === "cancelled" &&
      existing.some((line) => line.status === "completed") &&
      !action.cancelScope
    )
      throw new OrderError("invalid_order_transition", 409);
    const now = new Date().toISOString();
    const lines = existing.map((line) => ({
      ...line,
      status: orderStatusSchema.parse(line.status),
    }));
    const changed = new Set<string>();
    if (
      action.target === "line" &&
      !lines.some((line) => line.id === action.lineId)
    )
      throw new OrderError("not_found", 404);
    // A line action carries no cancel scope, so cancelling a completed
    // line must go through the order-level cancel choice.
    if (
      action.target === "line" &&
      action.status === "cancelled" &&
      lines.some(
        (line) => line.id === action.lineId && line.status === "completed",
      )
    )
      throw new OrderError("invalid_order_transition", 409);
    for (const line of lines) {
      let change = false;
      if (action.target === "line") {
        if (line.id === action.lineId) {
          if (line.status === action.status)
            throw new OrderError("invalid_order_transition", 409);
          change = true;
        }
      } else if (action.status === "in_progress")
        change = line.status === "open";
      else if (action.status === "completed")
        change = line.status === "open" || line.status === "in_progress";
      else if (action.status === "cancelled")
        change =
          action.cancelScope === "all" ||
          !existing.some((item) => item.status === "completed")
            ? line.status !== "cancelled"
            : line.status === "open" || line.status === "in_progress";
      else change = line.status === "completed" || line.status === "cancelled";
      if (change) {
        line.status = action.status;
        line.statusReason =
          action.status === "completed" || action.status === "cancelled"
            ? action.reason
            : null;
        line.statusChangedAt = now;
        line.updatedAt = now;
        changed.add(line.id);
      }
    }
    if (!changed.size) throw new OrderError("invalid_order_transition", 409);
    const status = deriveOrderStatus(lines);
    const statusReason =
      action.target === "order" &&
      (action.status === "completed" || action.status === "cancelled")
        ? action.reason
        : status === "open" || status === "in_progress"
          ? null
          : row.statusReason;
    await tx
      .update(orders)
      .set({
        status,
        statusReason,
        // A line change that leaves the order status alone is not an order
        // status change, so its timestamp stays where it was.
        statusChangedAt: status !== row.status ? now : row.statusChangedAt,
        revision: row.revision + 1,
        updatedAt: now,
      })
      .where(eq(orders.id, id));
    await tx
      .update(orderLines)
      .set({
        status: action.status,
        statusReason:
          action.status === "completed" || action.status === "cancelled"
            ? action.reason
            : null,
        statusChangedAt: now,
        updatedAt: now,
      })
      .where(
        and(eq(orderLines.orderId, id), inArray(orderLines.id, [...changed])),
      );
    const after = await current(tx, company, id);
    await appendVersion(tx, {
      entity: "order",
      recordId: id,
      kind: "edit",
      before,
      data: after,
      userId: auth.userId,
    });
    return { order: after };
  });
}
export async function deleteOrder(
  db: Database,
  auth: AuthContext,
  company: string,
  id: string,
  revision: number,
): Promise<void> {
  await businessTransaction(db, auth, async (tx) => {
    const row = await lockedOrder(tx, company, id, revision);
    const before = await hydrated(tx, row);
    const now = new Date().toISOString();
    await tx
      .update(orders)
      .set({ deletedAt: now, updatedAt: now, revision: row.revision + 1 })
      .where(eq(orders.id, id));
    await appendVersion(tx, {
      entity: "order",
      recordId: id,
      kind: "delete",
      before,
      data: before,
      userId: auth.userId,
    });
  });
}
export async function getOrderHistory(
  db: Database,
  company: string,
  id: string,
): Promise<OrderHistoryPayload> {
  await getOrder(db, id, company);
  const rows = await listVersions(db, "order", id);
  const versions = rows.map((row) => ({
    version: row.version,
    kind: row.kind,
    byName: row.byName ?? "Unknown",
    at: row.at,
    data: orderSnapshotSchema.parse(JSON.parse(row.data)),
    before:
      row.beforeData === null
        ? row.kind === "create"
          ? null
          : undefined
        : row.beforeData === "null"
          ? null
          : orderSnapshotSchema.parse(JSON.parse(row.beforeData)),
  }));
  const partyNames: Record<string, string> = {};
  const colorNames: Record<string, string> = {};
  const locationNames: Record<string, string> = {};
  for (const version of versions)
    for (const snapshot of [version.data, version.before])
      if (snapshot) {
        partyNames[snapshot.partyId] = snapshot.partyName;
        if (snapshot.deliveryLocationId && snapshot.deliveryLocationAddress)
          locationNames[snapshot.deliveryLocationId] =
            snapshot.deliveryLocationAddress;
        for (const line of snapshot.lines) {
          if (line.colorId && line.colorName)
            colorNames[line.colorId] = line.colorName;
        }
      }
  const partyIds = Object.keys(partyNames),
    colorIds = Object.keys(colorNames),
    locationIds = Object.keys(locationNames);
  // Names only: a color carries large recipe JSON that history never shows.
  const [partyRows, colorRows, locationRows] = await Promise.all([
    partyIds.length
      ? db
          .select({ id: parties.id, name: parties.name })
          .from(parties)
          .where(inArray(parties.id, partyIds))
      : [],
    colorIds.length
      ? db
          .select({ id: colors.id, name: colors.name })
          .from(colors)
          .where(inArray(colors.id, colorIds))
      : [],
    locationIds.length
      ? db
          .select({ id: locations.id, address: locations.address })
          .from(locations)
          .where(inArray(locations.id, locationIds))
      : [],
  ]);
  for (const row of partyRows) partyNames[row.id] = row.name;
  for (const row of colorRows) colorNames[row.id] = row.name;
  for (const row of locationRows) locationNames[row.id] = row.address;
  return orderHistoryPayloadSchema.parse({
    versions,
    partyNames,
    colorNames,
    locationNames,
  });
}
export async function restoreOrderVersion(
  db: Database,
  auth: AuthContext,
  company: string,
  id: string,
  version: number,
): Promise<{ order: OrderRecord }> {
  return businessTransaction(db, auth, async (tx) => {
    const row = await lockedOrder(tx, company, id);
    const stored = await retainedVersion(tx, "order", id, version);
    if (!stored) throw new OrderError("not_found", 404);
    const snapshot = orderSnapshotSchema.parse(JSON.parse(stored.data));
    // A version restore keeps the masters the order already referenced, even
    // when one was binned since that version was saved.
    const [party] = await tx
      .select({ id: parties.id })
      .from(parties)
      .where(eq(parties.id, snapshot.partyId));
    if (!party) throw new OrderError("invalid_request", 400, "partyId");
    await validateColors(
      tx,
      snapshot.lines,
      new Set(
        snapshot.lines.flatMap((line) => (line.colorId ? [line.colorId] : [])),
      ),
    );
    await validateJobWorkers(
      tx,
      snapshot.lines,
      new Set(
        snapshot.lines.flatMap((line) =>
          line.jobWorkerId ? [line.jobWorkerId] : [],
        ),
      ),
    );
    const before = await hydrated(tx, row);
    await validateDeniers(tx, snapshot.lines, before.lines);
    const [location] =
      snapshot.deliveryLocationId === null
        ? []
        : await tx
            .select({ id: locations.id, address: locations.address })
            .from(locations)
            .where(
              and(
                eq(locations.id, snapshot.deliveryLocationId),
                eq(locations.partyId, snapshot.partyId),
              ),
            );
    const now = new Date().toISOString();
    await tx
      .update(orders)
      .set({
        date: snapshot.date,
        dueDate: snapshot.dueDate,
        partyId: snapshot.partyId,
        deliveryLocationId: location?.id ?? null,
        deliveryLocationName: null,
        deliveryLocationAddress:
          location?.address ?? snapshot.deliveryLocationAddress,
        notes: snapshot.notes,
        status: deriveOrderStatus(snapshot.lines),
        statusReason: snapshot.statusReason,
        statusChangedAt: snapshot.statusChangedAt,
        revision: row.revision + 1,
        updatedAt: now,
      })
      .where(eq(orders.id, id));
    await tx.delete(orderLines).where(eq(orderLines.orderId, id));
    if (snapshot.lines.length)
      await tx.insert(orderLines).values(
        snapshot.lines.map((line) => ({
          id: line.id,
          orderId: id,
          position: line.position,
          denier: line.denier,
          colorId: line.colorId,
          jobWorkerId: line.jobWorkerId,
          targetKg: line.targetKg,
          targetCones: line.targetCones,
          notes: line.notes,
          status: line.status,
          statusReason: line.statusReason,
          statusChangedAt: line.statusChangedAt,
          createdAt: now,
          updatedAt: now,
        })),
      );
    const after = await current(tx, company, id);
    await appendVersion(tx, {
      entity: "order",
      recordId: id,
      kind: "restore",
      before,
      data: after,
      userId: auth.userId,
    });
    return { order: after };
  });
}
