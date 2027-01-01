import { Hono } from "hono";
import { z } from "zod";
import {
  DEFAULT_ORDER_PREFIX,
  ORDER_CREATE_OPERATION_SCOPE,
  challanRowWeights,
  fmtDay,
  typedDay,
  formatOperationNumber,
  orderCreateInputSchema,
  orderNumberingSaveSchema,
  orderRecordSchema,
  orderRegisterCursorValue,
  orderRegisterQuerySchema,
  orderStatusActionSchema,
  orderUpdateInputSchema,
  readOperationNumber,
  roundKg,
  type OrderFields,
  type OrderLinkedRecord,
  type OrderNumbering,
  type OrderRecord,
  type RecycleItem,
} from "@kataria-syntex/shared";
import { indiaToday } from "@kataria-syntex/shared/india-time";
import {
  computeOrderRowStage,
  type OrderRowProgress,
} from "@kataria-syntex/shared/flow-core";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import { financialYearKey } from "@kataria-syntex/shared/print-format";
import type { DevOrderNumbering } from "./state-store.ts";
import type { DevRecords } from "./records.ts";
import type { devOperationRegisters } from "./operation-registers.ts";

type DevOrder = {
  order: OrderRecord;
  deletedAt: string | null;
};
type Data = DevRecords;
type Operations = ReturnType<typeof devOperationRegisters>;
type MasterLookup = {
  findMaster: (id: string) => MasterRecord | null;
};
const day = 86_400_000;
const MAX_SEQUENCE = 2_147_483_647;
const yearKey = (reset: boolean, date: string) =>
  reset ? financialYearKey(date) : "";

const defaultNumbering = (): DevOrderNumbering => ({
  prefix: DEFAULT_ORDER_PREFIX,
  suffix: "",
  resetOnFinancialYear: false,
});

const emptyOrderProgress = (
  orderedCones: number | null,
  orderedKg: number | null,
): OrderRowProgress => ({
  orderedCones,
  orderedKg,
  sentCones: 0,
  sentKg: 0,
  toSendCones: orderedCones !== null && orderedCones > 0 ? orderedCones : null,
  toSendKg: orderedKg !== null && orderedKg > 0 ? orderedKg : null,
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
  counted: true,
  hasReturn: false,
  hasOpenLot: false,
});

export function devOrdersApi(
  data: Data,
  registers: Operations,
  masters?: MasterLookup,
  getOrderProgress?: (
    companyId: string,
    orderId: string,
    status: string,
    targetCones: number | null,
    targetKg: number | null,
  ) => OrderRowProgress,
  getOrderWeightDiffKg?: (companyId: string, orderId: string) => number | null,
  getFlowAccess?: () => {
    orderLinkedJobWork: (
      companyId: string,
      orderId: string,
    ) => OrderLinkedRecord[];
  } | null,
) {
  const findMaster =
    masters?.findMaster ??
    ((id: string) => data.masters.find((master) => master.id === id) ?? null);
  const app = new Hono();
  const orders: DevOrder[] = [];
  const numbering = new Map<string, DevOrderNumbering>();
  const counters = new Map<string, number>();
  const operations = new Map<
    string,
    {
      createdAt: string;
      payload: string;
      result: { orders: OrderRecord[] };
      expiresAt: number;
    }
  >();

  const counterKey = (companyId: string, year: string) =>
    `${companyId}|${year}`;
  const getNumbering = (companyId: string): DevOrderNumbering =>
    numbering.get(companyId) ?? defaultNumbering();
  const readCounter = (companyId: string, reset: boolean, date: string) =>
    counters.get(counterKey(companyId, yearKey(reset, date))) ?? 1;
  const setCounters = (companyId: string, year: string, next: number) => {
    counters.set(counterKey(companyId, ""), next);
    counters.set(counterKey(companyId, year), next);
  };
  const advanceCounters = (companyId: string, date: string, next: number) => {
    for (const year of ["", financialYearKey(date)]) {
      const held = counterKey(companyId, year);
      counters.set(held, Math.max(counters.get(held) ?? 1, next));
    }
  };

  function resolveEntry(
    entry: OrderFields,
    old?: OrderRecord,
  ): Pick<
    OrderRecord,
    "partyName" | "deliveryLocationAddress" | "colorName" | "jobWorkerName"
  > | null {
    const activeParty = data.parties.find((p) => p.id === entry.partyId);
    const activeMaster = data.masters.find(
      (p) => p.kind === "party" && p.id === entry.partyId,
    );
    const unchangedParty = old !== undefined && entry.partyId === old.partyId;
    const storedParty =
      activeMaster?.kind === "party"
        ? activeMaster
        : unchangedParty
          ? (() => {
              const found = findMaster(entry.partyId);
              return found?.kind === "party" ? found : null;
            })()
          : null;
    if (!unchangedParty && (!activeParty || !activeMaster)) return null;
    const partyName =
      activeParty?.name ??
      storedParty?.name ??
      (unchangedParty ? old?.partyName : null);
    if (!partyName) return null;
    const location = entry.deliveryLocationId
      ? (storedParty?.locations.find(
          (l) => l.id === entry.deliveryLocationId,
        ) ?? null)
      : null;
    const sameLocation =
      old !== undefined &&
      entry.deliveryLocationId !== null &&
      entry.deliveryLocationId === old.deliveryLocationId;
    if (entry.deliveryLocationId && !location && !sameLocation) return null;

    const denierUnchanged =
      old !== undefined &&
      old.denier.trim().toLowerCase() === entry.denier.trim().toLowerCase();
    if (
      !denierUnchanged &&
      !data.qualities.some(
        (q) => q.name.toLowerCase() === entry.denier.toLowerCase(),
      )
    )
      return null;

    let colorName: string | null = null;
    if (entry.colorId) {
      const activeColor = data.masters.find(
        (c) => c.kind === "color" && c.id === entry.colorId,
      );
      if (activeColor?.kind === "color") colorName = activeColor.name;
      else if (old && old.colorId === entry.colorId) {
        const stored = findMaster(entry.colorId);
        colorName = stored?.kind === "color" ? stored.name : old.colorName;
      } else return null;
    }

    let jobWorkerName: string | null = null;
    if (entry.jobWorkerId) {
      const activeWorker = data.masters.find(
        (worker) => worker.kind === "party" && worker.id === entry.jobWorkerId,
      );
      if (activeWorker?.kind === "party") jobWorkerName = activeWorker.name;
      else if (old && old.jobWorkerId === entry.jobWorkerId) {
        const stored = findMaster(entry.jobWorkerId);
        jobWorkerName =
          stored?.kind === "party" ? stored.name : old.jobWorkerName;
      } else return null;
    }

    return {
      partyName,
      deliveryLocationAddress:
        location?.address ??
        (sameLocation ? (old?.deliveryLocationAddress ?? null) : null),
      colorName,
      jobWorkerName,
    };
  }

  function createBatch(
    companyId: string,
    date: string,
    entries: readonly (OrderFields & {
      id?: string;
      status?: "open" | "completed" | "cancelled";
      statusReason?: string | null;
    })[],
  ): DevOrder[] | null {
    if (!data.companies.some((c) => c.id === companyId) || !entries.length)
      return null;
    // Validate every entry before advancing the counter so a bad entry leaves numbers untouched.
    const resolved: NonNullable<ReturnType<typeof resolveEntry>>[] = [];
    for (const entry of entries) {
      const names = resolveEntry(entry);
      if (!names) return null;
      resolved.push(names);
    }
    const settings = getNumbering(companyId);
    const start = readCounter(companyId, settings.resetOnFinancialYear, date);
    if (start + entries.length > MAX_SEQUENCE) return null;
    advanceCounters(companyId, date, start + entries.length);
    const now = new Date().toISOString();
    const created = entries.map((entry, index) => {
      const number = start + index;
      const status = entry.status ?? "open";
      const names = resolved[index];
      if (!names) {
        throw new Error("Order validation did not produce names");
      }
      const order = orderRecordSchema.parse({
        id: entry.id ?? crypto.randomUUID(),
        companyId,
        orderNo: formatOperationNumber(
          settings.prefix,
          number,
          settings.suffix,
        ),
        number,
        date,
        partyId: entry.partyId,
        partyName: names.partyName,
        deliveryLocationId: entry.deliveryLocationId,
        deliveryLocationAddress: names.deliveryLocationAddress,
        denier: entry.denier,
        colorId: entry.colorId,
        colorName: names.colorName,
        jobWorkerId: entry.jobWorkerId,
        jobWorkerName: names.jobWorkerName,
        targetKg: entry.targetKg,
        targetCones: entry.targetCones,
        notes: entry.notes,
        status,
        statusReason: entry.statusReason ?? null,
        statusChangedAt: status === "open" ? null : now,
        finishedBy: null,
        revision: 1,
        createdAt: now,
        updatedAt: now,
      });
      return { order, deletedAt: null } satisfies DevOrder;
    });
    orders.push(...created);
    return created;
  }

  for (const seed of data.orderSeeds) {
    const rows = createBatch(seed.companyId, seed.date, [seed]);
    if (!rows) throw new Error("Invalid order sample");
  }

  const find = (id: string) =>
    orders.find((r) => r.order.id === id && !r.deletedAt);
  const companyQuery = (c: {
    req: { query: (key: string) => string | undefined };
  }) => z.string().trim().min(1).max(36).safeParse(c.req.query("company"));
  const findInCompany = (id: string, company: string) =>
    orders.find(
      (r) => r.order.id === id && r.order.companyId === company && !r.deletedAt,
    );

  function orderProgress(order: OrderRecord): OrderRowProgress {
    if (getOrderProgress) {
      return getOrderProgress(
        order.companyId,
        order.id,
        order.status,
        order.targetCones,
        order.targetKg,
      );
    }
    const challans = registers
      .listActiveRecords("challan", order.companyId)
      .filter((row) => row.challanType === "delivery");
    let deliveredKg = 0;
    let deliveredCones = 0;
    for (const challan of challans) {
      for (const row of challan.rows) {
        if (row.orderId !== order.id) continue;
        deliveredKg += challanRowWeights(row, challan.tareItems).netKg;
        deliveredCones += Number(row.cones) || 0;
      }
    }
    const base = emptyOrderProgress(order.targetCones, order.targetKg);
    const deliveredKgRounded = roundKg(deliveredKg);
    const deliveredConesRounded = Math.round(deliveredCones);
    return {
      ...base,
      toSendCones:
        order.targetCones !== null && order.targetCones > 0
          ? Math.max(0, order.targetCones - deliveredConesRounded)
          : null,
      toSendKg:
        order.targetKg !== null && order.targetKg > 0
          ? roundKg(Math.max(0, order.targetKg - deliveredKgRounded))
          : null,
      deliveredCones: deliveredConesRounded,
      deliveredKg: deliveredKgRounded,
    };
  }

  function orderLinkedRecords(order: OrderRecord): OrderLinkedRecord[] {
    const flow = getFlowAccess?.() ?? null;
    const jobWork = flow
      ? flow.orderLinkedJobWork(order.companyId, order.id)
      : [];
    const challans = registers
      .listActiveRecords("challan", order.companyId)
      .filter(
        (row) =>
          row.challanType === "delivery" &&
          row.rows.some((line) => line.orderId === order.id),
      );
    const out: OrderLinkedRecord[] = [
      ...jobWork,
      ...challans.map((row) => ({
        kind: "challan" as const,
        id: row.id,
        number: row.challanNo,
        date: row.date,
        partyName: row.partyName,
        netKg: row.totalNetKg,
        cones: row.totalCones,
        status: row.challanType,
      })),
    ];
    return out.sort(
      (a, b) =>
        b.date.localeCompare(a.date) || b.number.localeCompare(a.number),
    );
  }

  const orderView = (order: OrderRecord): OrderRecord => {
    const progress = orderProgress(order);
    return {
      ...order,
      progress,
      stage: computeOrderRowStage(order.status, progress),
      weightDiffKg: getOrderWeightDiffKg
        ? getOrderWeightDiffKg(order.companyId, order.id)
        : null,
    };
  };

  const envelope = (order: OrderRecord) => ({
    order: orderView(order),
    linkedRecords: orderLinkedRecords(order),
  });

  const orderOption = (order: OrderRecord) => ({
    id: order.id,
    orderNo: order.orderNo,
    partyId: order.partyId,
    partyName: order.partyName,
    denier: order.denier,
    colorId: order.colorId,
    colorName: order.colorName,
  });

  const presentNumbering = (
    companyId: string,
    date = indiaToday(),
  ): OrderNumbering => {
    const settings = getNumbering(companyId);
    const nextNumber = readCounter(
      companyId,
      settings.resetOnFinancialYear,
      date,
    );
    return {
      prefix: settings.prefix,
      suffix: settings.suffix,
      resetOnFinancialYear: settings.resetOnFinancialYear,
      nextNumber,
      nextOrderNo: formatOperationNumber(
        settings.prefix,
        nextNumber,
        settings.suffix,
      ),
    };
  };

  const readOrders = (rawQuery: Record<string, string>, slim = false) => {
    const query = orderRegisterQuerySchema.safeParse(rawQuery);
    if (!query.success) return null;
    const {
      company,
      status,
      party,
      first: firstDay,
      last: lastDay,
      beforeDate,
      beforeId,
      beforeValue,
      edge,
      sort,
      direction,
    } = query.data;
    const denier = query.data.denier?.toLowerCase();
    const q = query.data.q?.toLowerCase();
    const parsedValue = orderRegisterCursorValue(sort, beforeValue);
    const words = (q ?? "").trim().split(/\s+/).filter(Boolean);
    const statusWords: Record<string, string> = {
      open: "open",
      completed: "completed",
      cancelled: "cancelled",
    };
    const searchableText = (o: OrderRecord) => [
      o.orderNo,
      o.partyName,
      o.denier,
      o.colorName ?? "",
      o.notes ?? "",
      statusWords[o.status] ?? "",
      `${o.date} ${typedDay(o.date)} ${fmtDay(o.date)}`,
    ];
    let matching = orders
      .filter((r) => !r.deletedAt && r.order.companyId === company)
      .map((r) => r.order)
      .filter(
        (o) =>
          (!party || o.partyId === party) &&
          (!firstDay || o.date >= firstDay) &&
          (!lastDay || o.date <= lastDay) &&
          (!denier || o.denier.toLowerCase() === denier) &&
          words.every((word) =>
            searchableText(o).some((field) =>
              field.toLowerCase().includes(word),
            ),
          ),
      );
    const summary = {
      totalMatching: matching.filter((o) => !status || o.status === status)
        .length,
      openCount: matching.filter((o) => o.status === "open").length,
      completedCount: matching.filter((o) => o.status === "completed").length,
      cancelledCount: matching.filter((o) => o.status === "cancelled").length,
    };
    matching = matching.filter((o) => !status || o.status === status);
    const value = (order: OrderRecord) => {
      switch (sort) {
        case "number":
          return order.number;
        case "party":
          return order.partyName.toLowerCase();
        case "date":
          return order.date;
      }
    };
    const compare = (a: string | number | null, b: string | number | null) => {
      if (a === null || b === null)
        return Number(a === null) - Number(b === null);
      const order =
        typeof a === "number" && typeof b === "number"
          ? a - b
          : String(a).localeCompare(String(b));
      return direction === "asc" ? order : -order;
    };
    const tie = (
      a: Pick<OrderRecord, "date" | "id">,
      b: Pick<OrderRecord, "date" | "id">,
    ) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id);
    const reverse = Boolean(beforeDate && beforeId && edge === "prev");
    const forwardCompare = (a: OrderRecord, b: OrderRecord) =>
      compare(value(a), value(b)) || tie(a, b);
    matching.sort(reverse ? (a, b) => -forwardCompare(a, b) : forwardCompare);
    if (beforeDate && beforeId) {
      const cursorValue =
        sort === "date" ? beforeDate : (parsedValue?.value ?? null);
      matching = matching.filter((o) => {
        const diff =
          compare(value(o), cursorValue) ||
          tie(o, { date: beforeDate, id: beforeId });
        return reverse ? diff < 0 : diff > 0;
      });
    }
    const page = reverse
      ? matching.slice(0, 50).reverse()
      : matching.slice(0, 50);
    const makeCursor = (item: OrderRecord, cursorEdge?: "prev") => ({
      date: item.date,
      id: item.id,
      ...(sort === "date" ? {} : { value: value(item) }),
      ...(cursorEdge ? { edge: cursorEdge } : {}),
    });
    const first = page[0];
    const last = page.at(-1);
    return {
      orders: page.map((order) =>
        slim ? orderOption(order) : orderView(order),
      ),
      nextCursor:
        (reverse ? Boolean(last) : matching.length > 50 && Boolean(last)) &&
        last
          ? makeCursor(last)
          : null,
      prevCursor:
        (reverse
          ? matching.length > 50 && Boolean(first)
          : Boolean(beforeId && first)) && first
          ? makeCursor(first, "prev")
          : null,
      ...(slim ? {} : { summary }),
    };
  };

  app.get("/", (c) => {
    const result = readOrders(c.req.query());
    if (!result) return c.json({ error: "invalid_request" }, 400);
    return c.json(result);
  });

  app.get("/numbering", (c) => {
    const company = companyQuery(c);
    const date = z.iso.date().optional().safeParse(c.req.query("date"));
    if (!company.success || !date.success)
      return c.json({ error: "invalid_request" }, 400);
    return c.json(presentNumbering(company.data, date.data));
  });

  app.put("/numbering", async (c) => {
    const parsed = orderNumberingSaveSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const input = parsed.data;
    const company = input.companyId;
    if (!data.companies.some((row) => row.id === company))
      return c.json({ error: "invalid_request" }, 400);
    const previous = getNumbering(company);
    const today = indiaToday();
    const year = financialYearKey(today);
    const renumbered =
      input.nextNumber !== undefined ||
      previous.prefix !== input.prefix ||
      previous.suffix !== input.suffix ||
      previous.resetOnFinancialYear !== input.resetOnFinancialYear;
    const nextNumber =
      input.nextNumber ??
      readCounter(company, input.resetOnFinancialYear, today);
    if (renumbered) {
      const used = orders.some(
        ({ order }) =>
          order.companyId === company &&
          (!input.resetOnFinancialYear ||
            financialYearKey(order.date) === year) &&
          (readOperationNumber(order.orderNo, input.prefix, input.suffix) ??
            0) >= nextNumber,
      );
      if (used) return c.json({ error: "order_number_used" }, 409);
    }
    numbering.set(company, {
      prefix: input.prefix,
      suffix: input.suffix,
      resetOnFinancialYear: input.resetOnFinancialYear,
    });
    if (input.nextNumber !== undefined) {
      setCounters(company, year, nextNumber);
    }
    return c.json(presentNumbering(company, today));
  });

  app.get("/options", (c) => {
    const result = readOrders(c.req.query(), true);
    if (!result) return c.json({ error: "invalid_request" }, 400);
    return c.json(result);
  });

  app.get("/duplicate-check", (c) => {
    const company = c.req.query("company");
    const party = c.req.query("partyId");
    const date = c.req.query("date");
    const exclude = c.req.query("exclude");
    if (!company || !party || !date || !z.iso.date().safeParse(date).success)
      return c.json({ error: "invalid_request" }, 400);
    const matches = orders
      .filter(
        (r) =>
          !r.deletedAt &&
          r.order.companyId === company &&
          r.order.partyId === party &&
          r.order.status === "open" &&
          r.order.date === date &&
          r.order.id !== exclude,
      )
      .map(({ order }) => ({
        orderId: order.id,
        orderNo: order.orderNo,
        date: order.date,
        denier: order.denier,
        colorId: order.colorId,
        colorName: order.colorName,
        status: order.status,
      }));
    return c.json({ matches });
  });

  app.get("/operations/:id", (c) => {
    const id = c.req.param("id");
    if (!z.uuid().safeParse(id).success || id !== id.toLowerCase())
      return c.json({ error: "invalid_request" }, 400);
    const op = operations.get(id);
    if (!op || op.expiresAt <= Date.now()) return c.json({ status: "unknown" });
    return c.json({
      status: "committed",
      scope: ORDER_CREATE_OPERATION_SCOPE,
      createdAt: op.createdAt,
      result: op.result,
    });
  });

  app.get("/:id", (c) => {
    const row = find(c.req.param("id"));
    if (
      !row ||
      (c.req.query("company") !== undefined &&
        row.order.companyId !== c.req.query("company"))
    )
      return c.json({ error: "not_found" }, 404);
    return c.json(envelope(row.order));
  });

  app.post("/", async (c) => {
    const id = c.req.header("x-operation-id");
    const createdAt = c.req.header("x-operation-created-at");
    if (
      !id ||
      !createdAt ||
      !z.uuid().safeParse(id).success ||
      id !== id.toLowerCase() ||
      !Number.isFinite(Date.parse(createdAt)) ||
      new Date(createdAt).toISOString() !== createdAt
    )
      return c.json({ error: "invalid_request" }, 400);
    const time = Date.parse(createdAt);
    const now = Date.now();
    if (time < now - day || time > now + 60_000)
      return c.json({ error: "operation_expired" }, 409);
    const input = orderCreateInputSchema.safeParse(await c.req.json());
    if (!input.success) return c.json({ error: "invalid_request" }, 400);
    const payload = JSON.stringify(input.data);
    const existing = operations.get(id);
    if (existing && existing.expiresAt > now) {
      if (existing.createdAt !== createdAt || existing.payload !== payload)
        return c.json({ error: "operation_conflict" }, 409);
      return c.json(existing.result, 201);
    }
    const created = createBatch(
      input.data.companyId,
      input.data.date,
      input.data.orders,
    );
    if (!created) return c.json({ error: "invalid_request" }, 400);
    const result = { orders: created.map((row) => orderView(row.order)) };
    operations.set(id, {
      createdAt,
      payload,
      result,
      expiresAt: Math.max(time, now) + 30 * day,
    });
    return c.json(result, 201);
  });

  app.put("/:id", async (c) => {
    const company = companyQuery(c);
    if (!company.success) return c.json({ error: "invalid_request" }, 400);
    const row = findInCompany(c.req.param("id"), company.data);
    if (!row) return c.json({ error: "not_found" }, 404);
    const parsed = orderUpdateInputSchema.safeParse(await c.req.json());
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    if (parsed.data.revision !== row.order.revision)
      return c.json({ error: "order_revision_conflict" }, 409);
    const names = resolveEntry(parsed.data, row.order);
    if (!names) return c.json({ error: "invalid_request" }, 400);
    const { revision: _revision, ...input } = parsed.data;
    row.order = {
      ...row.order,
      ...input,
      ...names,
      revision: row.order.revision + 1,
      updatedAt: new Date().toISOString(),
    };
    return c.json(envelope(row.order));
  });

  app.post("/:id/status", async (c) => {
    const company = companyQuery(c);
    if (!company.success) return c.json({ error: "invalid_request" }, 400);
    const row = findInCompany(c.req.param("id"), company.data);
    if (!row) return c.json({ error: "not_found" }, 404);
    const parsed = orderStatusActionSchema.safeParse(await c.req.json());
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const action = parsed.data;
    if (action.revision !== row.order.revision)
      return c.json({ error: "order_revision_conflict" }, 409);
    if (row.order.status === action.status)
      return c.json({ error: "invalid_order_transition" }, 409);
    const now = new Date().toISOString();
    row.order.status = action.status;
    row.order.statusReason =
      action.status === "completed" || action.status === "cancelled"
        ? action.reason
        : null;
    row.order.finishedBy = null;
    row.order.statusChangedAt = now;
    row.order.updatedAt = now;
    row.order.revision++;
    return c.json(envelope(row.order));
  });

  app.delete("/:id", (c) => {
    const company = companyQuery(c);
    if (!company.success) return c.json({ error: "invalid_request" }, 400);
    const row = findInCompany(c.req.param("id"), company.data);
    if (!row) return c.json({ error: "not_found" }, 404);
    const revision = Number(c.req.query("revision"));
    if (!Number.isSafeInteger(revision) || revision < 1)
      return c.json({ error: "invalid_request" }, 400);
    if (revision !== row.order.revision)
      return c.json({ error: "order_revision_conflict" }, 409);
    row.deletedAt = new Date().toISOString();
    row.order.revision++;
    row.order.updatedAt = row.deletedAt;
    return c.body(null, 204);
  });

  function recycleItems(company?: string): RecycleItem[] {
    const cutoff = Date.now() - 30 * day;
    return orders.flatMap(({ order, deletedAt }) =>
      deletedAt &&
      Date.parse(deletedAt) > cutoff &&
      (company === undefined || order.companyId === company)
        ? [
            {
              entity: "order" as const,
              id: order.id,
              title: `${order.orderNo} · ${order.partyName}`,
              description: `${[order.denier, order.colorName].filter(Boolean).join(" ")} · ordered ${fmtDay(order.date)}`,
              companyName:
                data.companies.find((company) => company.id === order.companyId)
                  ?.name ?? null,
              deletedAt,
              purgeAt: new Date(Date.parse(deletedAt) + 30 * day).toISOString(),
            },
          ]
        : [],
    );
  }

  function restore(id: string, company?: string): boolean {
    const cutoff = Date.now() - 30 * day;
    const row = orders.find(
      (r) =>
        r.order.id === id &&
        r.deletedAt &&
        Date.parse(r.deletedAt) > cutoff &&
        (company === undefined || r.order.companyId === company),
    );
    if (!row) return false;
    row.deletedAt = null;
    row.order.revision++;
    row.order.updatedAt = new Date().toISOString();
    return true;
  }

  function exportState() {
    return {
      orders: orders.map((row) => ({
        order: structuredClone(row.order),
        deletedAt: row.deletedAt,
      })),
      orderNumbering: Object.fromEntries(
        [...numbering.entries()].map(([key, value]) => [key, { ...value }]),
      ),
      counters: Object.fromEntries(counters.entries()),
    };
  }

  function replaceState(state: {
    orders: readonly { order: OrderRecord; deletedAt: string | null }[];
    orderNumbering: Record<string, DevOrderNumbering>;
    counters: Record<string, number>;
  }) {
    orders.length = 0;
    for (const entry of state.orders) {
      orders.push({
        order: structuredClone(entry.order),
        deletedAt: entry.deletedAt,
      });
    }
    numbering.clear();
    for (const [key, value] of Object.entries(state.orderNumbering)) {
      numbering.set(key, { ...value });
    }
    counters.clear();
    for (const [key, value] of Object.entries(state.counters)) {
      if (Number.isSafeInteger(value) && value >= 1) counters.set(key, value);
    }
  }

  return {
    app,
    recycleItems,
    restore,
    orderProgress,
    orderLinkedRecords,
    exportState,
    replaceState,
    findOrder: (id: string) => find(id)?.order ?? null,
    allActiveOrders: (companyId: string) =>
      orders
        .filter((row) => !row.deletedAt && row.order.companyId === companyId)
        .map((row) => row.order),
    listActiveOrders: (companyId: string) =>
      orders
        .filter((row) => !row.deletedAt && row.order.companyId === companyId)
        .map((row) => orderView(structuredClone(row.order))),
  };
}
