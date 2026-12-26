import { Hono } from "hono";
import {
  OVERVIEW_INITIAL_BATCH,
  OVERVIEW_LANE_BATCH,
  fmtDay,
  overviewCriteriaSchema,
  overviewCursorSchema,
  roundKg3,
  type ChallanRecord,
  type OverviewCursor,
  type OverviewLanePage,
  type OverviewResponse,
} from "@kataria-syntex/shared";
import type { OrderRowItem } from "@kataria-syntex/shared/job-work-flow";
import {
  readScopedCursor,
  registerScope,
  registerWords,
} from "../../src/server/lib/register-read.ts";
import type { createDemoRecords } from "./content/records.ts";
import type { createDemoJobWorkFlow } from "./job-work-flow.ts";
import type { demoOperationRegisters } from "./operation-registers.ts";

type Data = ReturnType<typeof createDemoRecords>;

function recentDateCutoff(days: number): string {
  const now = new Date(Date.now() + 330 * 60_000);
  now.setUTCDate(now.getUTCDate() - days);
  return now.toISOString().slice(0, 10);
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

function compareOrderRows(a: OrderRowItem, b: OrderRowItem) {
  return b.date.localeCompare(a.date) || b.id.localeCompare(a.id);
}

function rowMatchesWords(row: OrderRowItem, words: string[], extra = "") {
  return searchWords(
    [
      extra,
      row.orderNo,
      row.partyName,
      row.denier,
      row.colorName ?? "",
      row.jobWorkerName ?? "",
      row.date,
      fmtDay(row.date),
      row.dueDate ? `${row.dueDate} ${fmtDay(row.dueDate)}` : "",
    ].join(" "),
    words,
  );
}

export function demoOverviewApi({
  data,
  operations,
  flow,
}: {
  data: Data;
  operations: ReturnType<typeof demoOperationRegisters>;
  flow: Pick<ReturnType<typeof createDemoJobWorkFlow>, "buildOrderRowItems">;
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
      ready: true,
      challans: true,
    };
    const batchSize = criteria.lane
      ? OVERVIEW_LANE_BATCH
      : OVERVIEW_INITIAL_BATCH;
    const recentChallans = recentDateCutoff(30);

    const activeOrderRows = () =>
      flow
        .buildOrderRowItems(company)
        .filter(
          (row) => row.status !== "completed" && row.status !== "cancelled",
        );

    const matchingOrders = (rows: OrderRowItem[]) =>
      rows
        .filter((row) => row.needs.toSend)
        .filter((row) => rowMatchesWords(row, words, "orders to send"))
        .sort(compareOrderRows);

    const matchingJobWork = (rows: OrderRowItem[]) =>
      rows
        .filter((row) => row.needs.atWorker)
        .filter((row) => rowMatchesWords(row, words, "job work at worker"))
        .sort(compareOrderRows);

    const matchingReady = (rows: OrderRowItem[]) =>
      rows
        .filter((row) => row.needs.ready)
        .filter((row) => rowMatchesWords(row, words, "ready to deliver"))
        .sort(compareOrderRows);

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
      const all = matchingOrders(activeOrderRows());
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
      const all = matchingJobWork(activeOrderRows());
      const page = paginateLane(all, batchSize, cursor, (item, edge) => ({
        scope,
        lane: "job_work",
        date: item.date,
        id: item.id,
        ...(edge ? { edge } : {}),
      }));
      return c.json<OverviewLanePage>({
        lane: "job_work",
        count: all.length,
        job_work: page,
      });
    }

    if (criteria.lane === "ready") {
      const all = matchingReady(activeOrderRows());
      const page = paginateLane(all, batchSize, cursor, (item, edge) => ({
        scope,
        lane: "ready",
        date: item.date,
        id: item.id,
        ...(edge ? { edge } : {}),
      }));
      return c.json<OverviewLanePage>({
        lane: "ready",
        count: all.length,
        ready: page,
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

    const baseRows = activeOrderRows();
    const orderRows = allowed.orders ? matchingOrders(baseRows) : [];
    const jobWorkRows = allowed.job_work ? matchingJobWork(baseRows) : [];
    const readyRows = allowed.ready ? matchingReady(baseRows) : [];
    const challanRows = allowed.challans ? matchingChallans() : [];

    const orderPage = paginateLane(orderRows, batchSize, undefined, (item) => ({
      scope,
      lane: "orders",
      date: item.date,
      id: item.id,
    }));
    const jobWorkPage = paginateLane(
      jobWorkRows,
      batchSize,
      undefined,
      (item) => ({
        scope,
        lane: "job_work",
        date: item.date,
        id: item.id,
      }),
    );
    const readyPage = paginateLane(readyRows, batchSize, undefined, (item) => ({
      scope,
      lane: "ready",
      date: item.date,
      id: item.id,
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
        jobWorkCount: allowed.job_work ? jobWorkRows.length : null,
        jobWorkPendingKg: allowed.job_work
          ? roundKg3(
              jobWorkRows.reduce((sum, row) => sum + row.progress.pendingKg, 0),
            )
          : null,
        readyCount: allowed.ready ? readyRows.length : null,
        challansCount: allowed.challans ? challanRows.length : null,
        challansNetKg: allowed.challans
          ? roundKg3(challanRows.reduce((sum, row) => sum + row.totalNetKg, 0))
          : null,
      },
      orders: allowed.orders ? orderPage : null,
      job_work: allowed.job_work ? jobWorkPage : null,
      ready: allowed.ready ? readyPage : null,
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
