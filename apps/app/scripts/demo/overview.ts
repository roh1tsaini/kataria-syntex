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
import type { demoOperationRegisters } from "./operation-registers.ts";
import type { demoOrdersApi } from "./orders.ts";

type Data = ReturnType<typeof createDemoRecords>;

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

    const matchingOrders = () =>
      orders
        .listActiveOrders(company)
        .filter(
          (order) => order.status === "open" || order.status === "in_progress",
        )
        .filter((order) => {
          if (!words.length) return true;
          const haystack = [
            "orders",
            formatOrderNumber(order.number),
            order.partyName,
            order.partyReference ?? "",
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
          ]
            .join(" ")
            .toLowerCase();
          return words.every((word) => haystack.includes(word));
        })
        .sort(
          (a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id),
        );

    const matchingPacking = (): PackingRecord[] =>
      operations
        .listActiveRecords("packing", company)
        .filter((record) => {
          if (!words.length) return true;
          const haystack = [
            record.date,
            record.lotNo,
            record.colorLabel ?? "",
            record.denier,
            record.customerName ?? "",
            record.financialYear,
            record.remarks ?? "",
            ...record.boxes.map((box) => box.boxNo),
          ]
            .join(" ")
            .toLowerCase();
          return words.every((word) => haystack.includes(word));
        })
        .sort(
          (a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id),
        );

    const matchingChallans = (): ChallanRecord[] =>
      operations
        .listActiveRecords("challan", company)
        .filter((record) => {
          if (!words.length) return true;
          const haystack = [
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
          ]
            .join(" ")
            .toLowerCase();
          return words.every((word) => haystack.includes(word));
        })
        .sort(
          (a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id),
        );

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
    const packingRows = allowed.packing ? matchingPacking() : [];
    const challanRows = allowed.challans ? matchingChallans() : [];

    const orderPage = paginateLane(orderRows, batchSize, undefined, (item) => ({
      scope,
      lane: "orders",
      date: item.date,
      id: item.id,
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
        packingCount: allowed.packing ? packingRows.length : null,
        packingBoxesCount: allowed.packing
          ? packingRows.reduce((sum, row) => sum + row.totalBoxes, 0)
          : null,
        packingNetKg: allowed.packing
          ? roundKg3(packingRows.reduce((sum, row) => sum + row.totalNetKg, 0))
          : null,
        challansCount: allowed.challans ? challanRows.length : null,
        challansNetKg: allowed.challans
          ? roundKg3(challanRows.reduce((sum, row) => sum + row.totalNetKg, 0))
          : null,
      },
      orders: allowed.orders ? orderPage : null,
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
