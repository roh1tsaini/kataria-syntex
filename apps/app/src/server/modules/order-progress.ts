/**
 * An order's progress: worked out from its lots, returns and deliveries, and
 * kept on the order itself so that lists never work it out again. Call the
 * writers inside a transaction that holds the firm's lock.
 */
import {
  and,
  asc,
  eq,
  getColumns,
  inArray,
  isNull,
  ne,
  sql,
} from "drizzle-orm";
import {
  computeOrderRowProgress,
  orderRowNeeds,
  type OrderRowProgress,
} from "@kataria-syntex/shared/flow-core";
import { roundKg } from "@kataria-syntex/shared/weight";
import {
  deliveryLines,
  jobWorkLotOrders,
  jobWorkLots,
  jobWorkRedyes,
  jobWorkReturns,
  orders,
} from "../db/schema";
import { readTogether, type Db, type Transaction } from "../lib/db";
import type { HistoryRecord } from "./history";
import { orderHistory, orderStatusChanges } from "./order-history";
import { conesByLot } from "./job-work-rules";
import { RegisterError } from "./operation-register-rules";

/** Rows under the key each belongs to. */
export function groupBy<Row>(
  rows: readonly Row[],
  key: (row: Row) => string | null,
): Map<string, Row[]> {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const name = key(row);
    if (name === null) continue;
    const group = groups.get(name);
    if (group) group.push(row);
    else groups.set(name, [row]);
  }
  return groups;
}

/** What live re-dye lots took from each source lot. */
export const redyedFrom = (db: Db, sourceLotIds: readonly string[]) =>
  db
    .select({
      lotId: jobWorkRedyes.sourceLotId,
      targetLotId: jobWorkRedyes.targetLotId,
      cones: jobWorkRedyes.cones,
    })
    .from(jobWorkRedyes)
    .innerJoin(jobWorkLots, eq(jobWorkLots.id, jobWorkRedyes.targetLotId))
    .where(
      and(
        inArray(jobWorkRedyes.sourceLotId, [...sourceLotIds]),
        isNull(jobWorkLots.deletedAt),
      ),
    );

type OrderTarget = Pick<
  typeof orders.$inferSelect,
  "id" | "status" | "targetCones" | "targetKg"
>;

type ComputedProgress = {
  progress: OrderRowProgress;
  weighedSentKg: number | null;
  weighedReturnedKg: number | null;
};

async function computeProgress(
  db: Db,
  companyId: string,
  orderRows: readonly OrderTarget[],
): Promise<Map<string, ComputedProgress>> {
  const orderIds = orderRows.map((row) => row.id);
  const [links, deliveries] = await readTogether(db, [
    db
      .select()
      .from(jobWorkLotOrders)
      .where(inArray(jobWorkLotOrders.orderId, orderIds)),
    db
      .select({
        orderId: deliveryLines.orderId,
        cones: deliveryLines.cones,
        netKg: deliveryLines.netKg,
      })
      .from(deliveryLines)
      .where(
        and(
          eq(deliveryLines.companyId, companyId),
          isNull(deliveryLines.deletedAt),
          inArray(deliveryLines.orderId, orderIds),
        ),
      ),
  ]);
  const lotIds = [...new Set(links.map((row) => row.lotId))];
  const [lots, allocations, returns, redyes] = lotIds.length
    ? await readTogether(db, [
        db
          .select()
          .from(jobWorkLots)
          .where(
            and(
              inArray(jobWorkLots.id, lotIds),
              eq(jobWorkLots.companyId, companyId),
              isNull(jobWorkLots.deletedAt),
            ),
          ),
        db
          .select()
          .from(jobWorkLotOrders)
          .where(inArray(jobWorkLotOrders.lotId, lotIds))
          .orderBy(asc(jobWorkLotOrders.position)),
        db
          .select()
          .from(jobWorkReturns)
          .where(inArray(jobWorkReturns.lotId, lotIds)),
        redyedFrom(db, lotIds),
      ])
    : [[], [], [], []];

  const redyed = conesByLot(redyes);
  const allocationsByLot = groupBy(allocations, (row) => row.lotId);
  const returnsByLot = groupBy(returns, (row) => row.lotId);
  const deliveriesByOrder = groupBy(deliveries, (row) => row.orderId);
  const linksByOrder = groupBy(links, (row) => row.orderId);

  return new Map(
    orderRows.map((order): [string, ComputedProgress] => {
      const linked = new Set(
        linksByOrder.get(order.id)?.map((link) => link.lotId),
      );
      const orderLots = lots.filter((lot) => linked.has(lot.id));
      let sent = 0;
      let returned = 0;
      let weighed = false;
      for (const lot of orderLots) {
        const kgs = (returnsByLot.get(lot.id) ?? []).flatMap((row) =>
          row.kg === null ? [] : [row.kg],
        );
        if (lot.sentKg === null || !kgs.length) continue;
        weighed = true;
        sent += lot.sentKg;
        returned += kgs.reduce((sum, kg) => sum + kg, 0);
      }
      return [
        order.id,
        {
          weighedSentKg: weighed ? roundKg(sent) : null,
          weighedReturnedKg: weighed ? roundKg(returned) : null,
          progress: computeOrderRowProgress(order.id, {
            orderedCones: order.targetCones,
            orderedKg: order.targetKg,
            status: order.status,
            lots: orderLots.map((lot) => ({
              ...lot,
              isRedye: lot.isRedye !== 0,
              redyedFromCones: redyed.get(lot.id) ?? 0,
              returns: returnsByLot.get(lot.id) ?? [],
              allocations: allocationsByLot.get(lot.id) ?? [],
            })),
            deliveries: deliveriesByOrder.get(order.id) ?? [],
          }),
        },
      ];
    }),
  );
}

/** The columns of `orders` that hold progress. */
export function progressColumns(
  status: string,
  { progress, weighedSentKg, weighedReturnedKg }: ComputedProgress,
) {
  const needs = orderRowNeeds(status, progress);
  const { orderedCones: _cones, orderedKg: _kg, ...amounts } = progress;
  return {
    ...amounts,
    weighedSentKg,
    weighedReturnedKg,
    counted: progress.counted ? 1 : 0,
    hasReturn: progress.hasReturn ? 1 : 0,
    hasOpenLot: progress.hasOpenLot ? 1 : 0,
    needToSend: needs.toSend ? 1 : 0,
    needAtWorker: needs.atWorker ? 1 : 0,
    needReady: needs.ready ? 1 : 0,
  };
}

/** Works out the progress of these orders again and saves it. */
export async function recalculateOrderProgress(
  tx: Transaction,
  companyId: string,
  orderIds: readonly (string | null)[],
  now: string,
): Promise<void> {
  const ids = [...new Set(orderIds.flatMap((id) => (id ? [id] : [])))];
  if (!ids.length) return;
  const rows = await tx
    .select()
    .from(orders)
    .where(
      and(
        inArray(orders.id, ids),
        eq(orders.companyId, companyId),
        isNull(orders.deletedAt),
      ),
    );
  if (!rows.length) return;
  const computed = await computeProgress(tx, companyId, rows);
  const changes = rows.flatMap((row) => {
    const result = computed.get(row.id);
    return result
      ? [{ id: row.id, ...progressColumns(row.status, result), updatedAt: now }]
      : [];
  });
  const { id: _id, ...changed } = changes[0];
  const columns = getColumns(orders);
  // One statement for every order. The rows all exist, so it only updates.
  await tx
    .insert(orders)
    .values(rows.map((row, index) => ({ ...row, ...changes[index] })))
    .onDuplicateKeyUpdate({
      set: Object.fromEntries(
        (Object.keys(changed) as (keyof typeof changed)[]).map((key) => [
          key,
          sql`values(${sql.identifier(columns[key].name)})`,
        ]),
      ),
    });
}

/** The same, for every order these lots are for and any others named. */
export async function recalculateOrdersOfLots(
  tx: Transaction,
  companyId: string,
  lotIds: readonly string[],
  now: string,
  orderIds: readonly string[] = [],
): Promise<void> {
  const links = await tx
    .select({ orderId: jobWorkLotOrders.orderId })
    .from(jobWorkLotOrders)
    .where(inArray(jobWorkLotOrders.lotId, [...new Set(lotIds)]));
  await recalculateOrderProgress(
    tx,
    companyId,
    [...orderIds, ...links.map((row) => row.orderId)],
    now,
  );
}

// ── Orders a Delivery Challan finishes ──────────────────────────────────────

const finishingColumns = {
  id: orders.id,
  orderNo: orders.orderNo,
  status: orders.status,
  statusReason: orders.statusReason,
  finishedBy: orders.finishedBy,
};
type FinishingRow = Pick<
  typeof orders.$inferSelect,
  keyof typeof finishingColumns
>;

async function setFinished(
  tx: Transaction,
  companyId: string,
  rows: readonly FinishingRow[],
  challanId: string | null,
  now: string,
): Promise<HistoryRecord[]> {
  const status = challanId ? "completed" : "open";
  const update = (changed: readonly FinishingRow[], set: object) =>
    changed.length
      ? tx
          .update(orders)
          .set({
            ...set,
            finishedBy: challanId,
            revision: sql`${orders.revision} + 1`,
            updatedAt: now,
          })
          .where(
            inArray(
              orders.id,
              changed.map((row) => row.id),
            ),
          )
      : undefined;
  const moved = rows.filter((row) => row.status !== status);
  await update(moved, { status, statusReason: null, statusChangedAt: now });
  // An order already completed keeps the day and the reason someone gave it.
  await update(
    rows.filter((row) => row.status === status && row.finishedBy !== challanId),
    {},
  );
  return moved.map((row) =>
    orderHistory(
      "edited",
      { id: row.id, orderNo: row.orderNo, companyId },
      orderStatusChanges(row, { status, statusReason: null }),
    ),
  );
}

/**
 * Finishes exactly the orders a saved Delivery Challan names, and reopens the
 * ones it finished before. A deleted challan names none. Works out the progress
 * of every order touched, those its lines are for included, and answers the
 * History records of the orders it changed.
 */
export async function syncChallanFinishedOrders(
  tx: Transaction,
  companyId: string,
  challanId: string,
  finishOrderIds: readonly string[],
  /** What the challan finished before its edit. Of those, one that was deleted
   *  or cancelled since is left as it is. */
  finishedBefore: readonly string[],
  lineOrderIds: readonly (string | null)[],
  now: string,
): Promise<HistoryRecord[]> {
  const finishing = new Set(finishOrderIds);
  const previous = await tx
    .select(finishingColumns)
    .from(orders)
    .where(
      and(eq(orders.companyId, companyId), eq(orders.finishedBy, challanId)),
    )
    .for("update");
  const reopened = previous.filter((row) => !finishing.has(row.id));
  const history = await setFinished(tx, companyId, reopened, null, now);
  if (finishing.size) {
    const targets = await tx
      .select(finishingColumns)
      .from(orders)
      .where(
        and(
          inArray(orders.id, [...finishing]),
          eq(orders.companyId, companyId),
          isNull(orders.deletedAt),
          ne(orders.status, "cancelled"),
        ),
      )
      .for("update");
    const found = new Set([...finishedBefore, ...targets.map((row) => row.id)]);
    if ([...finishing].some((id) => !found.has(id)))
      throw new RegisterError("invalid_request", 400);
    history.push(
      ...(await setFinished(tx, companyId, targets, challanId, now)),
    );
  }
  await recalculateOrderProgress(
    tx,
    companyId,
    [...reopened.map((row) => row.id), ...finishing, ...lineOrderIds],
    now,
  );
  return history;
}

/**
 * Hides or brings back a challan's delivery lines with the challan. Deleting it
 * also reopens the orders it finished.
 */
export async function syncDeliveryLinesDeletion(
  tx: Transaction,
  recordId: string,
  companyId: string,
  deletedAt: string | null,
  now: string,
): Promise<HistoryRecord[]> {
  const own = and(
    eq(deliveryLines.recordId, recordId),
    eq(deliveryLines.companyId, companyId),
  );
  const lines = await tx
    .select({ orderId: deliveryLines.orderId })
    .from(deliveryLines)
    .where(own);
  await tx.update(deliveryLines).set({ deletedAt }).where(own);
  return syncChallanFinishedOrders(
    tx,
    companyId,
    recordId,
    [],
    [],
    lines.map((row) => row.orderId),
    now,
  );
}
