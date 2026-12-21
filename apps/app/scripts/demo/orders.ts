import { Hono } from "hono";
import { z } from "zod";
import {
  deriveOrderStatus,
  fmtDay,
  formatOrderNumber,
  orderDeleteInputSchema,
  ORDER_CREATE_OPERATION_SCOPE,
  orderCreateInputSchema,
  orderUpdateInputSchema,
  orderStatusActionSchema,
  orderRegisterCursorValue,
  orderRegisterQuerySchema,
  orderRecordSchema,
  packingTotals,
  roundKg3,
  type ChallanRecord,
  type JobWorkReceiveRecord,
  type JobWorkSendRecord,
  type OrderLinkedRecord,
  type OrderProgress,
  type OrderRecord,
  type OrderHistoryVersion,
  type OrderInput,
  type PackingRecord,
  type RecycleItem,
} from "@kataria-syntex/shared";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import type { createDemoRecords } from "./content/records.ts";
import {
  allocateReceiveCredits,
  type demoOperationRegisters,
} from "./operation-registers.ts";

type DemoOrder = {
  order: OrderRecord;
  deletedAt: string | null;
  versions: OrderHistoryVersion[];
};
type Data = ReturnType<typeof createDemoRecords>;
type Operations = ReturnType<typeof demoOperationRegisters>;
type MasterLookup = {
  findMaster: (id: string) => MasterRecord | null;
  allMasters: () => MasterRecord[];
};
const day = 86_400_000;

export function demoOrdersApi(
  data: Data,
  registers: Operations,
  masters?: MasterLookup,
) {
  const findMaster =
    masters?.findMaster ??
    ((id: string) => data.masters.find((master) => master.id === id) ?? null);
  const allMasters = masters?.allMasters ?? (() => data.masters);
  const app = new Hono();
  const orders: DemoOrder[] = [];
  const counters = new Map<string, number>();
  const operations = new Map<
    string,
    {
      createdAt: string;
      payload: string;
      result: { order: OrderRecord };
      expiresAt: number;
    }
  >();
  const snapshot = (value: OrderRecord) => structuredClone(value);
  function version(
    row: DemoOrder,
    kind: OrderHistoryVersion["kind"],
    before: OrderRecord | null,
  ) {
    row.versions.unshift({
      version: (row.versions[0]?.version ?? 0) + 1,
      kind,
      byName: data.user.name,
      at: new Date().toISOString(),
      data: snapshot(row.order),
      before,
    });
  }
  function resolve(
    input: OrderInput,
    old?: OrderRecord,
  ): Pick<
    OrderRecord,
    "partyName" | "deliveryLocationName" | "deliveryLocationAddress" | "lines"
  > | null {
    const activeParty = data.parties.find((p) => p.id === input.partyId);
    const activeMaster = data.masters.find(
      (p) => p.kind === "party" && p.id === input.partyId,
    );
    const unchangedParty = old !== undefined && input.partyId === old.partyId;
    const storedParty =
      activeMaster?.kind === "party"
        ? activeMaster
        : unchangedParty
          ? (() => {
              const found = findMaster(input.partyId);
              return found?.kind === "party" ? found : null;
            })()
          : null;
    if (!unchangedParty && (!activeParty || !activeMaster)) return null;
    const partyName =
      activeParty?.name ??
      storedParty?.name ??
      (unchangedParty ? old?.partyName : null);
    if (!partyName) return null;
    const location = input.deliveryLocationId
      ? (storedParty?.locations.find(
          (l) => l.id === input.deliveryLocationId,
        ) ?? null)
      : null;
    const sameLocation =
      old !== undefined &&
      input.deliveryLocationId !== null &&
      input.deliveryLocationId === old.deliveryLocationId;
    if (input.deliveryLocationId && !location && !sameLocation) return null;
    const lines: OrderRecord["lines"] = [];
    for (const [position, line] of input.lines.entries()) {
      const previous = line.id
        ? old?.lines.find((l) => l.id === line.id)
        : undefined;
      if (line.id && !previous) return null;
      const denierUnchanged =
        previous !== undefined &&
        previous.denier.trim().toLowerCase() ===
          line.denier.trim().toLowerCase();
      if (
        !denierUnchanged &&
        !data.qualities.some(
          (q) => q.name.toLowerCase() === line.denier.toLowerCase(),
        )
      )
        return null;
      let colorName: string | null = null;
      if (line.colorId) {
        const activeColor = data.masters.find(
          (c) => c.kind === "color" && c.id === line.colorId,
        );
        if (activeColor?.kind === "color") colorName = activeColor.name;
        else if (previous && previous.colorId === line.colorId) {
          const stored = findMaster(line.colorId);
          colorName =
            stored?.kind === "color" ? stored.name : previous.colorName;
        } else return null;
      }
      lines.push({
        ...line,
        id: previous?.id ?? crypto.randomUUID(),
        position,
        colorName,
        status: previous?.status ?? "open",
        statusReason: previous?.statusReason ?? null,
        statusChangedAt: previous?.statusChangedAt ?? null,
      });
    }
    return {
      partyName,
      deliveryLocationName: null,
      deliveryLocationAddress:
        location?.address ??
        (sameLocation ? (old?.deliveryLocationAddress ?? null) : null),
      lines,
    };
  }
  function create(
    input: OrderInput & { companyId: string },
    id: string = crypto.randomUUID(),
  ): DemoOrder | null {
    const names = resolve(input);
    if (
      !names ||
      !data.companies.some((c) => c.id === input.companyId) ||
      input.lines.some((l) => l.id)
    )
      return null;
    const number = (counters.get(input.companyId) ?? 0) + 1;
    counters.set(input.companyId, number);
    const now = new Date().toISOString();
    const order = orderRecordSchema.parse({
      ...input,
      ...names,
      id,
      number,
      status: "open",
      statusReason: null,
      statusChangedAt: null,
      revision: 1,
      createdAt: now,
      updatedAt: now,
    });
    const row = { order, deletedAt: null, versions: [] } satisfies DemoOrder;
    version(row, "create", null);
    orders.push(row);
    return row;
  }
  for (const [i, seed] of data.orderSeeds.entries()) {
    const row = create(seed, seed.id);
    if (!row) throw new Error("Invalid order sample");
    const firstLine = row.order.lines[0];
    if (i === 1 && firstLine)
      row.order.lines[0] = {
        ...firstLine,
        status: "completed",
        statusChangedAt: row.order.updatedAt,
      };
    if (i === 2 || i === 3)
      row.order.lines = row.order.lines.map((l) => ({
        ...l,
        status: i === 2 ? "completed" : "cancelled",
        statusReason: i === 2 ? "Delivered 97 kg, party closed" : null,
        statusChangedAt: row.order.updatedAt,
      }));
    row.order.status = deriveOrderStatus(row.order.lines);
    const initialVersion = row.versions[0];
    if (initialVersion)
      row.versions[0] = { ...initialVersion, data: snapshot(row.order) };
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

  /**
   * One index per company resolves an order from a record's own link, its
   * imported boxes and the sends or receive it came through.
   */
  function orderIndex(company: string) {
    const packings = registers.listActiveRecords("packing", company);
    const sends = registers.listActiveRecords("job_work_send", company);
    const receives = registers.listActiveRecords("job_work_receive", company);
    // Only delivery challans dispatch stock; custom challans are standalone.
    const challans = registers
      .listActiveRecords("challan", company)
      .filter((row) => row.challanType === "delivery");
    const sendById = new Map(sends.map((row) => [row.id, row]));
    const receiveById = new Map(receives.map((row) => [row.id, row]));
    const batchOrders = new Map<string, Set<string>>();
    const add = (batchId: string, ids: Iterable<string | null>) => {
      const set = batchOrders.get(batchId) ?? new Set<string>();
      for (const id of ids) if (id) set.add(id);
      batchOrders.set(batchId, set);
    };
    const receiveOrderIds = (receiveId: string | null) => {
      const receive = receiveId ? receiveById.get(receiveId) : undefined;
      if (!receive) return [];
      return [
        receive.orderId,
        ...receive.sendLinks.map(
          (link) => sendById.get(link.sendId)?.orderId ?? null,
        ),
      ];
    };
    for (const packing of packings) {
      const ids = [
        packing.orderId,
        ...receiveOrderIds(packing.sourceReceiveId),
      ];
      for (const box of packing.boxes) {
        if (box.isReject) continue;
        add(box.batchId, ids);
      }
    }
    for (const receive of receives) {
      const ids = [
        receive.orderId,
        ...receive.sendLinks.map(
          (link) => sendById.get(link.sendId)?.orderId ?? null,
        ),
      ];
      for (const row of receive.rows) if (row.batchId) add(row.batchId, ids);
    }
    return {
      packings,
      sends,
      receives,
      challans,
      sendById,
      receiveById,
      batchOrders,
    };
  }
  type OrderIndex = ReturnType<typeof orderIndex>;
  function orderIdsFor(
    record:
      PackingRecord | ChallanRecord | JobWorkSendRecord | JobWorkReceiveRecord,
    index: OrderIndex,
  ) {
    const ids = new Set<string>();
    if (record.orderId) ids.add(record.orderId);
    if ("sourceReceiveId" in record && record.sourceReceiveId) {
      const receive = index.receiveById.get(record.sourceReceiveId);
      if (receive?.orderId) ids.add(receive.orderId);
    }
    if ("sendLinks" in record) {
      for (const link of record.sendLinks) {
        const send = index.sendById.get(link.sendId);
        if (send?.orderId) ids.add(send.orderId);
      }
    }
    for (const row of "rows" in record ? record.rows : []) {
      if ("sourceBatchId" in row && row.sourceBatchId) {
        for (const id of index.batchOrders.get(row.sourceBatchId) ?? [])
          ids.add(id);
      }
      if ("batchId" in row && row.batchId) {
        for (const id of index.batchOrders.get(row.batchId) ?? []) ids.add(id);
      }
    }
    return ids;
  }
  function orderProgress(order: OrderRecord): OrderProgress {
    const index = orderIndex(order.companyId);
    const linked = <T extends { orderId: string | null }>(rows: T[]) =>
      rows.filter((row) => {
        const ids = orderIdsFor(
          row as unknown as
            | PackingRecord
            | ChallanRecord
            | JobWorkSendRecord
            | JobWorkReceiveRecord,
          index,
        );
        return ids.has(order.id);
      });
    const sends = linked(index.sends);
    const receives = linked(index.receives);
    const packings = linked(index.packings);
    const challans = linked(index.challans);
    // The same FIFO split the registers use, so a receive shared by sends of
    // two orders is never counted whole by both.
    const credits = allocateReceiveCredits(index.sends, index.receives);
    let sentKg = 0;
    let sentCones = 0;
    let receivedKg = 0;
    let receivedCones = 0;
    let packedKg = 0;
    let packedCones = 0;
    let dispatchedKg = 0;
    let dispatchedCones = 0;
    for (const send of sends) {
      sentKg += send.totalNetKg;
      sentCones += send.totalCones;
      // The send's credited share of its receives, not the full receive.
      const credit = credits.get(send.id);
      if (credit) {
        receivedKg += credit.receivedGoodKg;
        receivedCones += credit.receivedCones;
      }
    }
    for (const receive of receives) {
      // Only a receive with no send links counts here in full; one linked to
      // sends is already counted through each send's credit above.
      if (receive.sendLinks.length) continue;
      receivedKg += receive.totalGoodKg ?? receive.totalNetKg;
      receivedCones += receive.totalCones;
    }
    for (const packing of packings) {
      const packed = packingTotals(
        packing.boxes,
        packing.tubeGrams,
        packing.boxGrams,
      );
      packedKg += packed.totalNetKg;
      packedCones += packed.totalCones;
    }
    for (const challan of challans) {
      // Custom challans are standalone and never count as dispatched.
      if (challan.challanType !== "delivery") continue;
      dispatchedKg += challan.totalNetKg;
      dispatchedCones += challan.totalCones;
    }
    return {
      orderedKg: roundKg3(
        order.lines.reduce((sum, line) => sum + (line.targetKg ?? 0), 0),
      ),
      orderedCones: order.lines.reduce(
        (sum, line) => sum + (line.targetCones ?? 0),
        0,
      ),
      sentKg: roundKg3(sentKg),
      sentCones: Math.round(sentCones),
      receivedKg: roundKg3(receivedKg),
      receivedCones: Math.round(receivedCones),
      packedKg: roundKg3(packedKg),
      packedCones: Math.round(packedCones),
      dispatchedKg: roundKg3(dispatchedKg),
      dispatchedCones: Math.round(dispatchedCones),
    };
  }
  function orderLinkedRecords(order: OrderRecord): OrderLinkedRecord[] {
    const index = orderIndex(order.companyId);
    const linked = <T extends { orderId: string | null }>(rows: T[]) =>
      rows.filter((row) =>
        orderIdsFor(
          row as unknown as
            | PackingRecord
            | ChallanRecord
            | JobWorkSendRecord
            | JobWorkReceiveRecord,
          index,
        ).has(order.id),
      );
    const out: OrderLinkedRecord[] = [
      ...linked(index.packings).map((row) => {
        const packed = packingTotals(row.boxes, row.tubeGrams, row.boxGrams);
        return {
          kind: "packing" as const,
          id: row.id,
          number: row.lotNo || "Packing entry",
          date: row.date,
          partyName: row.customerName,
          netKg: packed.totalNetKg,
          cones: packed.totalCones,
          status: null,
        };
      }),
      ...linked(index.sends).map((row) => ({
        kind: "job_work_send" as const,
        id: row.id,
        number: row.sendNo,
        date: row.date,
        partyName: row.jobWorkerName,
        netKg: row.totalNetKg,
        cones: row.totalCones,
        status: row.pendingStatus ?? null,
      })),
      ...linked(index.receives).map((row) => ({
        kind: "job_work_receive" as const,
        id: row.id,
        number: row.receiveNo,
        date: row.date,
        partyName: row.jobWorkerName,
        netKg: row.totalGoodKg,
        cones: row.totalCones,
        status: row.alreadyPacked ? "Already packed" : "Received",
      })),
      ...linked(index.challans).map((row) => ({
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
  const orderView = (order: OrderRecord): OrderRecord => ({
    ...order,
    progress: orderProgress(order),
  });
  const envelope = (order: OrderRecord) => ({
    order: orderView(order),
    linkedRecords: orderLinkedRecords(order),
  });
  const orderOption = (order: OrderRecord) => {
    const firstLine = order.lines[0];
    return {
      id: order.id,
      number: order.number,
      partyId: order.partyId,
      partyName: order.partyName,
      firstLine: firstLine
        ? { denier: firstLine.denier, colorId: firstLine.colorId }
        : null,
    };
  };
  const readOrders = (rawQuery: Record<string, string>, slim = false) => {
    const query = orderRegisterQuerySchema.safeParse(rawQuery);
    if (!query.success) return null;
    const {
      company,
      status,
      party,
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
      in_progress: "in progress",
      completed: "completed",
      cancelled: "cancelled",
    };
    // The same words the API matches: status, order date and due date.
    const searchableText = (o: OrderRecord) => [
      o.partyName,
      formatOrderNumber(o.number),
      o.notes ?? "",
      statusWords[o.status] ?? "",
      `${o.date} ${fmtDay(o.date)}`,
      o.dueDate ? `${o.dueDate} ${fmtDay(o.dueDate)}` : "",
      ...o.lines.flatMap((l) => [l.denier, l.colorName ?? "", l.notes ?? ""]),
    ];
    let matching = orders
      .filter((r) => !r.deletedAt && r.order.companyId === company)
      .map((r) => r.order)
      .filter(
        (o) =>
          (!party || o.partyId === party) &&
          (!denier || o.lines.some((l) => l.denier.toLowerCase() === denier)) &&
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
      inProgressCount: matching.filter((o) => o.status === "in_progress")
        .length,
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
        case "due":
          return order.dueDate;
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
    const first = page[0],
      last = page.at(-1);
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
  app.get("/options", (c) => {
    const result = readOrders(c.req.query(), true);
    if (!result) return c.json({ error: "invalid_request" }, 400);
    return c.json(result);
  });
  app.get("/duplicate-check", (c) => {
    const company = c.req.query("company"),
      party = c.req.query("partyId"),
      date = c.req.query("date"),
      exclude = c.req.query("exclude");
    if (!company || !party || !date || !z.iso.date().safeParse(date).success)
      return c.json({ error: "invalid_request" }, 400);
    const matches = orders
      .filter(
        (r) =>
          !r.deletedAt &&
          r.order.companyId === company &&
          r.order.partyId === party &&
          (r.order.status === "open" || r.order.status === "in_progress") &&
          r.order.date === date &&
          r.order.id !== exclude,
      )
      .flatMap(({ order }) =>
        order.lines.map((l) => ({
          orderId: order.id,
          orderNumber: order.number,
          date: order.date,
          denier: l.denier,
          colorId: l.colorId,
          colorName: l.colorName,
          status: l.status,
        })),
      );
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
  app.get("/:id/history", (c) => {
    const company = companyQuery(c);
    if (!company.success) return c.json({ error: "invalid_request" }, 400);
    const row = findInCompany(c.req.param("id"), company.data);
    if (!row) return c.json({ error: "not_found" }, 404);
    const all = allMasters();
    const partyNames: Record<string, string> = Object.fromEntries(
      data.parties.map((p) => [p.id, p.name]),
    );
    const colorNames: Record<string, string> = {};
    const locationNames: Record<string, string> = {};
    for (const master of all) {
      if (master.kind === "party") {
        partyNames[master.id] = master.name;
        for (const location of master.locations)
          locationNames[location.id] = location.address;
      } else if (master.kind === "color") {
        colorNames[master.id] = master.name;
      }
    }
    return c.json({
      versions: row.versions,
      partyNames,
      colorNames,
      locationNames,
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
    const id = c.req.header("x-operation-id"),
      createdAt = c.req.header("x-operation-created-at");
    if (
      !id ||
      !createdAt ||
      !z.uuid().safeParse(id).success ||
      id !== id.toLowerCase() ||
      !Number.isFinite(Date.parse(createdAt)) ||
      new Date(createdAt).toISOString() !== createdAt
    )
      return c.json({ error: "invalid_request" }, 400);
    const time = Date.parse(createdAt),
      now = Date.now();
    if (time < now - day || time > now + 60_000)
      return c.json({ error: "operation_expired" }, 409);
    const input = orderCreateInputSchema.safeParse(await c.req.json());
    if (!input.success) return c.json({ error: "invalid_request" }, 400);
    const payload = JSON.stringify(input.data),
      existing = operations.get(id);
    if (existing && existing.expiresAt > now) {
      if (existing.createdAt !== createdAt || existing.payload !== payload)
        return c.json({ error: "operation_conflict" }, 409);
      return c.json(existing.result, 201);
    }
    const row = create(input.data);
    if (!row) return c.json({ error: "invalid_request" }, 400);
    const result = envelope(row.order);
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
    const names = resolve(parsed.data, row.order);
    if (!names) return c.json({ error: "invalid_request" }, 400);
    const before = snapshot(row.order),
      { revision: _revision, ...input } = parsed.data;
    row.order = {
      ...row.order,
      ...input,
      ...names,
      status: deriveOrderStatus(names.lines),
      revision: row.order.revision + 1,
      updatedAt: new Date().toISOString(),
    };
    version(row, "edit", before);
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
    if (
      action.target === "line" &&
      !row.order.lines.some((l) => l.id === action.lineId)
    )
      return c.json({ error: "not_found" }, 404);
    const hasCompleted = row.order.lines.some((l) => l.status === "completed");
    if (
      action.target === "order" &&
      action.status === "cancelled" &&
      hasCompleted &&
      !action.cancelScope
    )
      return c.json({ error: "invalid_order_transition" }, 409);
    const before = snapshot(row.order),
      now = new Date().toISOString();
    let changed = 0;
    const lines = row.order.lines.map((l) => {
      const change =
        action.target === "line"
          ? l.id === action.lineId && l.status !== action.status
          : action.status === "in_progress"
            ? l.status === "open"
            : action.status === "completed"
              ? l.status === "open" || l.status === "in_progress"
              : action.status === "cancelled"
                ? action.cancelScope === "all" || !hasCompleted
                  ? l.status !== "cancelled"
                  : l.status === "open" || l.status === "in_progress"
                : l.status === "completed" || l.status === "cancelled";
      if (!change) return l;
      changed++;
      return {
        ...l,
        status: action.status,
        statusReason:
          action.status === "completed" || action.status === "cancelled"
            ? action.reason
            : null,
        statusChangedAt: now,
      };
    });
    if (!changed) return c.json({ error: "invalid_order_transition" }, 409);
    row.order.lines = lines;
    row.order.status = deriveOrderStatus(lines);
    row.order.statusReason =
      action.target === "order" &&
      (action.status === "completed" || action.status === "cancelled")
        ? action.reason
        : row.order.status === "open" || row.order.status === "in_progress"
          ? null
          : row.order.statusReason;
    row.order.statusChangedAt = now;
    row.order.updatedAt = now;
    row.order.revision++;
    version(row, "edit", before);
    return c.json(envelope(row.order));
  });
  app.delete("/:id", async (c) => {
    const company = companyQuery(c);
    if (!company.success) return c.json({ error: "invalid_request" }, 400);
    const row = findInCompany(c.req.param("id"), company.data);
    if (!row) return c.json({ error: "not_found" }, 404);
    const queryRevision = c.req.query("revision");
    const body =
      queryRevision === undefined
        ? orderDeleteInputSchema.safeParse(await c.req.json().catch(() => null))
        : null;
    const revision =
      queryRevision === undefined
        ? body?.success
          ? body.data.revision
          : NaN
        : Number(queryRevision);
    if (!Number.isSafeInteger(revision) || revision < 1)
      return c.json({ error: "invalid_request" }, 400);
    if (revision !== row.order.revision)
      return c.json({ error: "order_revision_conflict" }, 409);
    const before = snapshot(row.order);
    row.deletedAt = new Date().toISOString();
    row.order.revision++;
    row.order.updatedAt = row.deletedAt;
    version(row, "delete", before);
    return c.body(null, 204);
  });
  app.post("/:id/versions/:version/restore", (c) => {
    const company = companyQuery(c);
    if (!company.success) return c.json({ error: "invalid_request" }, 400);
    const row = findInCompany(c.req.param("id"), company.data);
    const old = row?.versions.find(
      (v) => String(v.version) === c.req.param("version"),
    );
    if (!row || !old) return c.json({ error: "not_found" }, 404);
    const before = snapshot(row.order);
    row.order = {
      ...snapshot(old.data),
      revision: row.order.revision + 1,
      updatedAt: new Date().toISOString(),
    };
    version(row, "restore", before);
    return c.json(envelope(row.order));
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
              title: `${formatOrderNumber(order.number)} · ${order.partyName}`,
              description: `${order.lines.length} ${order.lines.length === 1 ? "line" : "lines"} · ordered ${fmtDay(order.date)}`,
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
    const before = snapshot(row.order);
    row.deletedAt = null;
    row.order.revision++;
    row.order.updatedAt = new Date().toISOString();
    version(row, "restore", before);
    return true;
  }
  return {
    app,
    recycleItems,
    restore,
    orderProgress,
    orderLinkedRecords,
    findOrder: (id: string) => find(id)?.order ?? null,
    listActiveOrders: (companyId: string) =>
      orders
        .filter((row) => !row.deletedAt && row.order.companyId === companyId)
        .map((row) => orderView(structuredClone(row.order))),
  };
}
