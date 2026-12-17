import { Hono } from "hono";
import {
  OVERVIEW_INITIAL_BATCH,
  OVERVIEW_LANE_BATCH,
  canWork,
  fmtDay,
  formatOrderNumber,
  overviewCriteriaSchema,
  overviewCursorSchema,
  roundKg3,
  type ChallanRecord,
  type JobWorkSendRecord,
  type OverviewCursor,
  type OverviewLanePage,
  type OverviewResponse,
  type PackingRecord,
} from "@kataria-syntex/shared";
import {
  readScopedCursor,
  registerScope,
  registerWords,
} from "../../src/server/lib/register-read.ts";
import type { createDemoRecords } from "./content/records.ts";
import {
  allocateReceiveCredits,
  jobWorkSendProgress,
  type DemoSendProgress,
  type demoOperationRegisters,
} from "./operation-registers.ts";
import type { demoOrdersApi } from "./orders.ts";

type Data = ReturnType<typeof createDemoRecords>;
type HydratedSend = JobWorkSendRecord & DemoSendProgress;

/** Company-day ISO date, so "today" and "recent" follow the Indian business day. */
function todayIst(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

function recentDateCutoff(days: number): string {
  const now = new Date(Date.now() + 330 * 60_000);
  now.setUTCDate(now.getUTCDate() - days);
  return now.toISOString().slice(0, 10);
}

/** A send is past its due date when due date plus alert days has passed. */
function isSendOverdue(
  send: { dueDate: string | null; date: string },
  alertDays: number,
  today: string,
): boolean {
  const base = send.dueDate ?? send.date;
  const due = new Date(`${base}T00:00:00Z`);
  if (!Number.isFinite(due.getTime())) return false;
  due.setUTCDate(due.getUTCDate() + alertDays);
  return due.toISOString().slice(0, 10) < today;
}

function paginateLane<T extends { id: string }>(
  items: T[],
  limit: number,
  cursor: OverviewCursor | undefined,
  makeCursor: (item: T, edge?: "prev") => OverviewCursor,
) {
  const reverse = Boolean(cursor && cursor.edge === "prev");
  const foundIndex = cursor
    ? items.findIndex((item) => item.id === cursor.id)
    : -1;
  const end = reverse
    ? Math.max(0, foundIndex)
    : Math.min(items.length, (foundIndex === -1 ? 0 : foundIndex + 1) + limit);
  const start = reverse
    ? Math.max(0, end - limit)
    : foundIndex === -1
      ? 0
      : foundIndex + 1;
  const sliced = items.slice(start, end);
  const hasMore = reverse ? start > 0 : end < items.length;
  const first = sliced[0];
  const last = sliced.at(-1);
  return {
    items: sliced,
    nextCursor:
      (reverse
        ? end < items.length && Boolean(last)
        : hasMore && Boolean(last)) && last
        ? makeCursor(last)
        : null,
    prevCursor:
      (reverse
        ? hasMore && Boolean(first)
        : Boolean(cursor) && Boolean(first)) && first
        ? makeCursor(first, "prev")
        : null,
  };
}

function searchWords(text: string, words: string[]) {
  if (!words.length) return true;
  const haystack = text.toLowerCase();
  return words.every((word) => haystack.includes(word));
}

export function demoOverviewApi({
  data,
  orders,
  operations,
}: {
  data: Data;
  orders: ReturnType<typeof demoOrdersApi>;
  operations: ReturnType<typeof demoOperationRegisters>;
}) {
  const app = new Hono();

  app.get("/", async (c) => {
    const parsed = overviewCriteriaSchema.safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const criteria = parsed.data;
    const scope = await registerScope(
      { userId: data.user.id, permissionVersion: data.user.permissionVersion },
      "overview",
      { company: criteria.company, q: criteria.q },
    );
    const cursor = readScopedCursor(
      c.req.query("cursor"),
      scope,
      overviewCursorSchema,
    );
    if (cursor === null || (cursor && cursor.lane !== criteria.lane)) {
      return c.json({ error: "invalid_request" }, 400);
    }

    const company = criteria.company;
    const words = registerWords(criteria.q);
    const allowed = {
      orders:
        canWork(data.user, "orders.view") ||
        canWork(data.user, "orders.manage"),
      job_work:
        canWork(data.user, "job_work.manage") ||
        canWork(data.user, "stock.view"),
      packing:
        canWork(data.user, "stock.view") ||
        canWork(data.user, "packing.manage"),
      challans:
        canWork(data.user, "stock.view") ||
        canWork(data.user, "challans.manage"),
    };
    const batchSize = criteria.lane
      ? OVERVIEW_LANE_BATCH
      : OVERVIEW_INITIAL_BATCH;
    const today = todayIst();
    const recentChallans = recentDateCutoff(30);
    const alertDays = new Map<string, number>();
    for (const master of data.masters) {
      if (master.kind === "party" && master.jobWorker?.alertDays != null) {
        alertDays.set(master.id, master.jobWorker.alertDays);
      }
    }

    const matchingOrders = () =>
      orders
        .listActiveOrders(company)
        .filter(
          (order) => order.status === "open" || order.status === "in_progress",
        )
        .filter((order) =>
          searchWords(
            [
              "orders",
              formatOrderNumber(order.number),
              order.partyName,
              order.notes ?? "",
              order.date,
              fmtDay(order.date),
              order.dueDate ? `${order.dueDate} ${fmtDay(order.dueDate)}` : "",
              order.status === "in_progress" ? "in progress" : "open",
              ...order.lines.flatMap((line) => [
                line.denier,
                line.notes ?? "",
                line.colorName ?? "",
                line.colorCode ?? "",
              ]),
            ].join(" "),
            words,
          ),
        )
        .sort(
          (a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id),
        );

    const matchingSends = (): HydratedSend[] => {
      // Only the stored closed flag and the words narrow first; pending
      // weight needs the exact receive split, so hydrate the matched sends
      // against every live receive like the server does.
      const matched = operations
        .listActiveRecords("job_work_send", company)
        .filter((record) => !record.closedManually)
        .filter((record) =>
          searchWords(
            [
              "job work",
              record.sendNo,
              record.date,
              fmtDay(record.date),
              record.jobWorkerName,
              record.orderNo,
              record.vehicleNo,
              record.remarks,
              record.dueDate
                ? `${record.dueDate} ${fmtDay(record.dueDate)}`
                : "",
              record.pendingStatus ?? "",
              ...record.rows.flatMap((row) => [
                row.lotNo,
                row.boxNo,
                row.denier,
                row.colorLabel,
              ]),
            ].join(" "),
            words,
          ),
        );
      const receives = operations.listActiveRecords(
        "job_work_receive",
        company,
      );
      const credits = allocateReceiveCredits(matched, receives);
      const hydrated: HydratedSend[] = matched.map((send) => ({
        ...send,
        ...jobWorkSendProgress(send, credits.get(send.id)),
      }));
      return hydrated
        .filter(
          (send) => send.pendingStatus !== "completed" && send.pendingKg > 0,
        )
        .sort(
          (a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id),
        );
    };

    const matchingPacking = (): PackingRecord[] =>
      operations
        .listActiveRecords("packing", company)
        .filter((record) => (record.availableBoxes ?? 0) > 0)
        .filter((record) =>
          searchWords(
            [
              record.date,
              record.lotNo,
              record.colorLabel ?? "",
              record.denier,
              record.customerName ?? "",
              record.financialYear,
              record.remarks ?? "",
              ...record.boxes.map((box) => box.boxNo),
            ].join(" "),
            words,
          ),
        )
        .sort(
          (a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id),
        );

    const matchingChallans = (): ChallanRecord[] =>
      operations
        .listActiveRecords("challan", company)
        .filter((record) => record.date >= recentChallans)
        .filter((record) =>
          searchWords(
            [
              record.date,
              record.challanNo,
              record.financialYear,
              record.partyName,
              record.deliveryLocationLabel ?? "",
              record.consigneeName ?? "",
              record.through ?? "",
              record.ppRrMrNo ?? "",
              record.lrNo ?? "",
              record.vehicleNo ?? "",
              record.driver ?? "",
              record.ewayBillNo ?? "",
              record.broker ?? "",
              record.buyersOrderNo ?? "",
              record.invoiceNo ?? "",
              record.customHeading ?? "",
              record.remarks ?? "",
              ...record.rows.flatMap((row) => [
                row.lotNo,
                row.boxNo,
                row.denier,
                row.colorLabel ?? "",
              ]),
            ].join(" "),
            words,
          ),
        )
        .sort(
          (a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id),
        );

    /**
     * Free cartons that arrived already packed through a receive. The server
     * counts them with the packing lane's available boxes; the words narrow
     * them by the receive's own fields.
     */
    const availableReceiveBoxes = (): { boxes: number; kg: number } => {
      const receiveById = new Map(
        operations
          .listActiveRecords("job_work_receive", company)
          .map((receive) => [receive.id, receive]),
      );
      let boxes = 0;
      let kg = 0;
      for (const stock of operations.availableStock(company)) {
        if (stock.sourceKind !== "job_work_receive") continue;
        const receive = receiveById.get(stock.sourceRecordId);
        if (!receive?.alreadyPacked) continue;
        if (
          !searchWords(
            [
              receive.date,
              receive.receiveNo,
              receive.jobWorkerName,
              receive.orderNo,
              receive.workerChallanNo,
              receive.remarks,
              ...receive.rows.flatMap((row) => [
                row.lotNo,
                row.boxNo,
                row.denier,
                row.colorLabel,
              ]),
            ].join(" "),
            words,
          )
        )
          continue;
        boxes++;
        kg += stock.kg ?? 0;
      }
      return { boxes, kg: roundKg3(kg) };
    };

    if (criteria.lane === "orders") {
      if (!allowed.orders) return c.json({ error: "forbidden" }, 403);
      const all = matchingOrders();
      const page = paginateLane(all, batchSize, cursor, (item, edge) => ({
        scope,
        lane: "orders",
        date: item.date,
        id: item.id,
        ...(edge ? { edge } : {}),
      }));
      return c.json<OverviewLanePage>({
        lane: "orders",
        count: all.length,
        orders: page,
      });
    }

    if (criteria.lane === "job_work") {
      if (!allowed.job_work) return c.json({ error: "forbidden" }, 403);
      const all = matchingSends();
      const page = paginateLane(all, batchSize, cursor, (record, edge) => ({
        scope,
        lane: "job_work",
        date: record.date,
        id: record.id,
        ...(edge ? { edge } : {}),
      }));
      return c.json<OverviewLanePage>({
        lane: "job_work",
        count: all.length,
        job_work: {
          records: page.items,
          nextCursor: page.nextCursor,
          prevCursor: page.prevCursor,
        },
      });
    }

    if (criteria.lane === "packing") {
      if (!allowed.packing) return c.json({ error: "forbidden" }, 403);
      const all = matchingPacking();
      const page = paginateLane(all, batchSize, cursor, (record, edge) => ({
        scope,
        lane: "packing",
        date: record.date,
        id: record.id,
        ...(edge ? { edge } : {}),
      }));
      return c.json<OverviewLanePage>({
        lane: "packing",
        count: all.length,
        packing: {
          records: page.items,
          nextCursor: page.nextCursor,
          prevCursor: page.prevCursor,
        },
      });
    }

    if (criteria.lane === "challans") {
      if (!allowed.challans) return c.json({ error: "forbidden" }, 403);
      const all = matchingChallans();
      const page = paginateLane(all, batchSize, cursor, (record, edge) => ({
        scope,
        lane: "challans",
        date: record.date,
        id: record.id,
        ...(edge ? { edge } : {}),
      }));
      return c.json<OverviewLanePage>({
        lane: "challans",
        count: all.length,
        challans: {
          records: page.items,
          nextCursor: page.nextCursor,
          prevCursor: page.prevCursor,
        },
      });
    }

    const orderRows = allowed.orders ? matchingOrders() : [];
    const sendRows = allowed.job_work ? matchingSends() : [];
    const packingRows = allowed.packing ? matchingPacking() : [];
    const challanRows = allowed.challans ? matchingChallans() : [];
    const receiveBoxes = allowed.packing
      ? availableReceiveBoxes()
      : { boxes: 0, kg: 0 };

    const orderPage = paginateLane(orderRows, batchSize, undefined, (item) => ({
      scope,
      lane: "orders",
      date: item.date,
      id: item.id,
    }));
    const sendPage = paginateLane(sendRows, batchSize, undefined, (record) => ({
      scope,
      lane: "job_work",
      date: record.date,
      id: record.id,
    }));
    const packingPage = paginateLane(
      packingRows,
      batchSize,
      undefined,
      (record) => ({
        scope,
        lane: "packing",
        date: record.date,
        id: record.id,
      }),
    );
    const challanPage = paginateLane(
      challanRows,
      batchSize,
      undefined,
      (record) => ({
        scope,
        lane: "challans",
        date: record.date,
        id: record.id,
      }),
    );

    const response: OverviewResponse = {
      allowed,
      summary: {
        ordersCount: allowed.orders ? orderRows.length : null,
        jobWorkCount: allowed.job_work ? sendRows.length : null,
        jobWorkPendingKg: allowed.job_work
          ? roundKg3(sendRows.reduce((sum, row) => sum + row.pendingKg, 0))
          : null,
        jobWorkOverdueCount: allowed.job_work
          ? sendRows.filter((row) =>
              isSendOverdue(row, alertDays.get(row.jobWorkerId) ?? 7, today),
            ).length
          : null,
        packingCount: allowed.packing ? packingRows.length : null,
        packingBoxesCount: allowed.packing
          ? packingRows.reduce((sum, row) => sum + row.totalBoxes, 0)
          : null,
        packingNetKg: allowed.packing
          ? roundKg3(packingRows.reduce((sum, row) => sum + row.totalNetKg, 0))
          : null,
        packingAvailableBoxesCount: allowed.packing
          ? packingRows.reduce(
              (sum, row) => sum + (row.availableBoxes ?? 0),
              0,
            ) + receiveBoxes.boxes
          : null,
        packingAvailableNetKg: allowed.packing
          ? roundKg3(
              packingRows.reduce(
                (sum, row) => sum + (row.availableNetKg ?? 0),
                0,
              ) + receiveBoxes.kg,
            )
          : null,
        challansCount: allowed.challans ? challanRows.length : null,
        challansNetKg: allowed.challans
          ? roundKg3(challanRows.reduce((sum, row) => sum + row.totalNetKg, 0))
          : null,
      },
      orders: allowed.orders ? orderPage : null,
      job_work: allowed.job_work
        ? {
            records: sendPage.items,
            nextCursor: sendPage.nextCursor,
            prevCursor: sendPage.prevCursor,
          }
        : null,
      packing: allowed.packing
        ? {
            records: packingPage.items,
            nextCursor: packingPage.nextCursor,
            prevCursor: packingPage.prevCursor,
          }
        : null,
      challans: allowed.challans
        ? {
            records: challanPage.items,
            nextCursor: challanPage.nextCursor,
            prevCursor: challanPage.prevCursor,
          }
        : null,
    };
    return c.json(response);
  });

  return app;
}
