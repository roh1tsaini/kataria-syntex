import { Hono } from "hono";
import {
  OVERVIEW_INITIAL_BATCH,
  OVERVIEW_LANE_BATCH,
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
      { userId: data.user.id, authVersion: data.user.authVersion },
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
      orders: true,
      job_work: true,
      challans: true,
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

    const matchingChallans = (): ChallanRecord[] =>
      operations
        .listActiveRecords("challan", company)
        .filter((record) => record.challanType === "delivery")
        .filter((record) => record.date >= recentChallans)
        .filter((record) =>
          searchWords(
            [
              record.date,
              record.challanNo,
              record.financialYear,
              record.partyName,
              record.deliveryLocationLabel ?? "",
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

    if (criteria.lane === "orders") {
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

    if (criteria.lane === "challans") {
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
    const challanRows = allowed.challans ? matchingChallans() : [];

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
