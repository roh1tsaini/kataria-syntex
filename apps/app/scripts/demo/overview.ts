import { Hono } from "hono";
import {
  OVERVIEW_INITIAL_BATCH,
  OVERVIEW_LANE_BATCH,
  fmtDay,
  formatOrderNumber,
  overviewCriteriaSchema,
  overviewCursorSchema,
  workerArrivalDisplayNetKg,
  type OverviewCursor,
  type OverviewResponse,
  type WorkerArrivalListItem,
  type WorkerSendBalanceRecord,
} from "@kataria-syntex/shared";
import { summarizeReceiptWeights } from "@kataria-syntex/app-core";
import {
  readScopedCursor,
  registerScope,
  registerWords,
} from "../../src/server/lib/register-read.ts";
import type { createDemoRecords } from "./content/records.ts";
import type { demoJobWorkApi } from "./job-work.ts";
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
  jobWork,
}: {
  data: Data;
  orders: ReturnType<typeof demoOrdersApi>;
  jobWork: ReturnType<typeof demoJobWorkApi>;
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
    const partyNames = new Map(
      data.parties.map((party) => [party.id, party.name]),
    );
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
              line.colorPartyName ?? "",
            ]),
          ]
            .join(" ")
            .toLowerCase();
          return words.every((word) => haystack.includes(word));
        })
        .sort(
          (a, b) =>
            b.date.localeCompare(a.date) ||
            (b.id < a.id ? -1 : b.id > a.id ? 1 : 0),
        );

    const companyRawEntries = () =>
      data.entries.filter(
        (entry) => entry.companyId === company && !entry.deletedAt,
      );

    const matchingRaw = (entries: ReturnType<typeof companyRawEntries>) =>
      entries
        .filter((entry) => {
          const summary = jobWork.stockSummary(entry.id);
          return (
            summary.requiresCheck ||
            (!summary.allMaterialMoved &&
              (summary.availableKg === null || summary.availableKg > 0))
          );
        })
        .filter((entry) => {
          if (!words.length) return true;
          const summary = jobWork.stockSummary(entry.id);
          const haystack = [
            "factory stock",
            entry.entryKind === "opening_stock" ? "opening stock" : "",
            entry.creditNoteWithStock ? "credit note" : "",
            entry.supplierName ?? "",
            entry.ownerName,
            entry.lotNo ?? "",
            entry.denier ?? "",
            entry.doNo ?? "",
            entry.challanNo ?? "",
            entry.invoiceNo ?? "",
            entry.notes ?? "",
            entry.date,
            fmtDay(entry.date),
            summary.requiresCheck
              ? "check stock before moving held"
              : "available",
          ]
            .join(" ")
            .toLowerCase();
          return words.every((word) => haystack.includes(word));
        })
        .sort(
          (a, b) =>
            b.date.localeCompare(a.date) ||
            b.createdAt.localeCompare(a.createdAt) ||
            (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
        );

    const matchingJobs = () =>
      jobWork
        .listSends(company)
        .filter((send) => {
          const balance = jobWork.balanceOf(send.id);
          return !balance || !balance.quantities.closed;
        })
        .filter((send) => {
          if (!words.length) return true;
          const balance = jobWork.balanceOf(send.id);
          const haystack = [
            "job work",
            send.workerName,
            send.number,
            send.lotNo ?? "",
            send.ownerName,
            send.denier ?? "",
            send.remarks ?? "",
            send.date,
            fmtDay(send.date),
            balance
              ? "worker responsibility open with worker"
              : "worker balance unavailable balance unknown pending weight unavailable",
            ...send.rows.map((row) => row.colorName ?? ""),
          ]
            .join(" ")
            .toLowerCase();
          return words.every((word) => haystack.includes(word));
        })
        .sort(
          (a, b) =>
            b.date.localeCompare(a.date) ||
            b.createdAt.localeCompare(a.createdAt) ||
            (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
        );

    const matchingReturns = (): WorkerArrivalListItem[] =>
      jobWork
        .listArrivals(company)
        .filter((record) => record.matchingStatus !== "matched")
        .map((record) => {
          const outputs = record.arrival.outputs;
          return {
            id: record.arrival.id,
            companyId: record.arrival.companyId,
            workerId: record.arrival.workerId,
            workerName:
              partyNames.get(record.arrival.workerId) ?? "Worker unavailable",
            date: record.arrival.date,
            challanNo: record.arrival.challanNo,
            notes: record.arrival.notes,
            netKg: workerArrivalDisplayNetKg(
              record.arrival.measurements.netKg,
              outputs.map((output) => output.measurements.netKg),
            ),
            revision: record.revision,
            matchingStatus: record.matchingStatus,
            portionCount: outputs.length,
            pendingRecoveryPortionCount: outputs.filter((o) => o.recovered)
              .length,
            uncheckedPortionCount: outputs.filter(
              (o) => o.qcStatus === "unchecked",
            ).length,
            failedPortionCount: outputs.filter((o) => o.qcStatus === "failed")
              .length,
          } satisfies WorkerArrivalListItem;
        })
        .filter((arrival) => {
          if (!words.length) return true;
          const haystack = [
            "returns",
            arrival.workerName ?? "",
            arrival.challanNo ?? "",
            arrival.notes ?? "",
            arrival.id,
            arrival.date,
            fmtDay(arrival.date),
            arrival.matchingStatus === "partially_matched"
              ? "partly matched"
              : "needs matching",
            arrival.uncheckedPortionCount > 0 ? "awaiting qc" : "",
            arrival.failedPortionCount > 0 ? "failed portion" : "",
          ]
            .join(" ")
            .toLowerCase();
          return words.every((word) => haystack.includes(word));
        })
        .sort(
          (a, b) =>
            b.date.localeCompare(a.date) ||
            (b.id < a.id ? -1 : b.id > a.id ? 1 : 0),
        );

    if (criteria.lane === "orders") {
      const list = matchingOrders();
      const page = paginateLane(list, batchSize, cursor, (item, edge) => ({
        scope,
        lane: "orders",
        date: item.date,
        id: item.id,
        ...(edge ? { edge } : {}),
      }));
      return c.json({
        lane: "orders" as const,
        count: list.length,
        orders: page,
      });
    }

    if (criteria.lane === "stock") {
      const list = matchingRaw(companyRawEntries());
      const page = paginateLane(list, batchSize, cursor, (item, edge) => ({
        scope,
        lane: "stock",
        date: item.date,
        createdAt: item.createdAt,
        id: item.id,
        ...(edge ? { edge } : {}),
      }));
      return c.json({
        lane: "stock" as const,
        count: list.length,
        raw: {
          entries: page.items,
          stock: Object.fromEntries(
            page.items.map((item) => [item.id, jobWork.stockSummary(item.id)]),
          ),
          nextCursor: page.nextCursor,
          prevCursor: page.prevCursor,
        },
      });
    }

    if (criteria.lane === "job") {
      const list = matchingJobs();
      const page = paginateLane(list, batchSize, cursor, (item, edge) => ({
        scope,
        lane: "job",
        date: item.date,
        createdAt: item.createdAt,
        id: item.id,
        ...(edge ? { edge } : {}),
      }));
      const balances: Record<string, WorkerSendBalanceRecord> = {};
      for (const send of page.items) {
        const record = jobWork.balanceOf(send.id);
        if (record) balances[send.id] = record;
      }
      return c.json({
        lane: "job" as const,
        count: list.length,
        job: {
          sends: page.items,
          balances,
          nextCursor: page.nextCursor,
          prevCursor: page.prevCursor,
        },
      });
    }

    if (criteria.lane === "returns") {
      const list = matchingReturns();
      const page = paginateLane(list, batchSize, cursor, (item, edge) => ({
        scope,
        lane: "returns",
        date: item.date,
        id: item.id,
        ...(edge ? { edge } : {}),
      }));
      const workerNames: Record<string, string> = {};
      for (const arrival of page.items) {
        workerNames[arrival.workerId] =
          partyNames.get(arrival.workerId) ?? "Worker unavailable";
      }
      return c.json({
        lane: "returns" as const,
        count: list.length,
        returns: {
          arrivals: page.items,
          workerNames,
          nextCursor: page.nextCursor,
          prevCursor: page.prevCursor,
        },
      });
    }

    const orderList = matchingOrders();
    const orderPage = paginateLane(orderList, batchSize, undefined, (item) => ({
      scope,
      lane: "orders",
      date: item.date,
      id: item.id,
    }));

    const allRaw = companyRawEntries();
    const rawList = matchingRaw(allRaw);
    const rawPage = paginateLane(rawList, batchSize, undefined, (item) => ({
      scope,
      lane: "stock",
      date: item.date,
      createdAt: item.createdAt,
      id: item.id,
    }));
    const rawWeights = summarizeReceiptWeights(allRaw);

    const jobList = matchingJobs();
    const jobPage = paginateLane(jobList, batchSize, undefined, (item) => ({
      scope,
      lane: "job",
      date: item.date,
      createdAt: item.createdAt,
      id: item.id,
    }));
    const jobBalances: Record<string, WorkerSendBalanceRecord> = {};
    for (const send of jobPage.items) {
      const record = jobWork.balanceOf(send.id);
      if (record) jobBalances[send.id] = record;
    }

    const returnList = matchingReturns();
    const returnPage = paginateLane(
      returnList,
      batchSize,
      undefined,
      (item) => ({
        scope,
        lane: "returns",
        date: item.date,
        id: item.id,
      }),
    );
    const workerNames: Record<string, string> = {};
    for (const arrival of returnPage.items) {
      workerNames[arrival.workerId] =
        partyNames.get(arrival.workerId) ?? "Worker unavailable";
    }

    const response: OverviewResponse = {
      allowed: { orders: true, raw: true, job: true },
      summary: {
        raw: {
          total: allRaw.length,
          actionable: rawList.length,
          knownKg: rawWeights.knownKg,
          unweighedCount: rawWeights.unweighedCount,
          supplierCount: new Set(
            allRaw.flatMap((entry) =>
              entry.supplierId ? [entry.supplierId] : [],
            ),
          ).size,
        },
        ordersCount: orderList.length,
        jobCount: jobList.length,
        returnsCount: returnList.length,
        missingBalances: jobWork.missingBalanceCount(company),
      },
      orders: orderPage,
      raw: {
        entries: rawPage.items,
        stock: Object.fromEntries(
          rawPage.items.map((item) => [item.id, jobWork.stockSummary(item.id)]),
        ),
        nextCursor: rawPage.nextCursor,
        prevCursor: rawPage.prevCursor,
      },
      job: {
        sends: jobPage.items,
        balances: jobBalances,
        nextCursor: jobPage.nextCursor,
        prevCursor: jobPage.prevCursor,
      },
      returns: {
        arrivals: returnPage.items,
        workerNames,
        nextCursor: returnPage.nextCursor,
        prevCursor: returnPage.prevCursor,
      },
    };
    return c.json(response);
  });

  return app;
}
