import { Hono } from "hono";
import { z } from "zod";
import {
  pvcAllowanceKg,
  pvcLedgerRows,
  pvcTubeEntryInputSchema,
  pvcTubeItemInputSchema,
  pvcTubeItemsSchema,
  pvcTubeLedgerPageSchema,
  type PvcTubeEntry,
  type PvcTubeItem,
  type PvcTubeTotals,
  pvcTubeTotals,
} from "@kataria-syntex/shared";
import type { createDemoRecords } from "./content/records.ts";

/**
 * PVC-tube supplier ledger for the sample-data demo. Mirrors the API module:
 * tube items per supplier and size, movements in, out and returned, and the
 * same totals the server returns so the screens render real figures.
 */

type DemoItem = {
  id: string;
  supplierId: string;
  size: string;
  piecesPerBag: number;
  lossPercent: number;
  openingKg: number;
  openingYear: string;
  createdAt: string;
  updatedAt: string;
};

type DemoEntry = PvcTubeEntry;

const DAY = 86_400_000;
const operationSchema = z.uuid();

function day(offset: number): string {
  return new Date(Date.now() - offset * DAY).toISOString().slice(0, 10);
}

export function demoPvcTubesApi(data: ReturnType<typeof createDemoRecords>) {
  const app = new Hono();
  const createdAt = new Date(Date.now() - 40 * DAY).toISOString();
  const items: DemoItem[] = [
    {
      id: "demo-pvc-tube-1",
      supplierId: "demo-supplier-1",
      size: "57x170",
      piecesPerBag: 350,
      lossPercent: 2,
      openingKg: 120.5,
      openingYear: "2026-27",
      createdAt,
      updatedAt: createdAt,
    },
    {
      id: "demo-pvc-tube-2",
      supplierId: "demo-supplier-3",
      size: "60x180",
      piecesPerBag: 300,
      lossPercent: 3,
      openingKg: 0,
      openingYear: "2026-27",
      createdAt,
      updatedAt: createdAt,
    },
  ];
  const entry = (
    id: string,
    itemId: string,
    direction: DemoEntry["direction"],
    offset: number,
    challanNo: string,
    bags: number | null,
    pieces: number | null,
    kg: number,
    lossPercent: number,
  ): DemoEntry => ({
    id,
    itemId,
    direction,
    date: day(offset),
    challanNo,
    bags,
    pieces,
    kg,
    allowanceKg: direction === "out" ? pvcAllowanceKg(kg, lossPercent) : 0,
    lossPercent: direction === "out" ? lossPercent : 0,
    createdAt: new Date(Date.now() - offset * DAY).toISOString(),
    updatedAt: new Date(Date.now() - offset * DAY).toISOString(),
  });
  const entries: DemoEntry[] = [
    entry(
      "demo-pvc-in-1",
      "demo-pvc-tube-1",
      "in",
      24,
      "P-114",
      20,
      7000,
      566.3,
      2,
    ),
    entry(
      "demo-pvc-out-1",
      "demo-pvc-tube-1",
      "out",
      18,
      "JW-88",
      null,
      3000,
      240,
      2,
    ),
    entry(
      "demo-pvc-out-2",
      "demo-pvc-tube-1",
      "out",
      12,
      "JW-91",
      null,
      3600,
      296.4,
      2,
    ),
    entry(
      "demo-pvc-return-1",
      "demo-pvc-tube-1",
      "return",
      6,
      "RT-24",
      null,
      3400,
      272.8,
      2,
    ),
    entry(
      "demo-pvc-in-2",
      "demo-pvc-tube-2",
      "in",
      20,
      "M-208",
      10,
      3000,
      240.6,
      3,
    ),
    entry(
      "demo-pvc-out-3",
      "demo-pvc-tube-2",
      "out",
      9,
      "JW-93",
      null,
      1500,
      121.5,
      3,
    ),
  ];
  const operationResults = new Map<string, unknown>();
  const supplierName = (supplierId: string) =>
    data.parties.find((party) => party.id === supplierId)?.name ??
    "Demo tube supplier";

  const itemView = (item: DemoItem): PvcTubeItem => {
    const rows = entries.filter((row) => row.itemId === item.id);
    const totals: PvcTubeTotals = pvcTubeTotals(item, rows);
    return { ...item, supplierName: supplierName(item.supplierId), totals };
  };

  const readOperation = (headers: Headers): string | null => {
    const id = headers.get("x-operation-id");
    const at = headers.get("x-operation-created-at");
    if (id === null && at === null) return null;
    if (id === null || at === null) return "invalid";
    const parsed = operationSchema.safeParse(id);
    const time = at === null ? Number.NaN : Date.parse(at);
    if (!parsed.success || !Number.isFinite(time)) return "invalid";
    return id;
  };

  app.get("/items", (c) => {
    return c.json(
      pvcTubeItemsSchema.parse({ items: items.map((item) => itemView(item)) }),
    );
  });

  app.get("/items/:id", (c) => {
    const item = items.find((row) => row.id === c.req.param("id"));
    if (!item) return c.json({ error: "not_found" }, 404);
    const view = itemView(item);
    // One page, exactly the shape the real API answers. The sample ledger is
    // short, so a single page always holds all of it.
    return c.json(
      pvcTubeLedgerPageSchema.parse({
        item: view,
        rows: pvcLedgerRows(
          item,
          entries.filter((row) => row.itemId === item.id),
        ).reverse(),
        hasMore: false,
        nextCursor: null,
      }),
    );
  });

  app.post("/items", async (c) => {
    const operation = readOperation(c.req.raw.headers);
    if (operation === "invalid")
      return c.json({ error: "invalid_request" }, 400);
    if (operation) {
      const saved = operationResults.get(operation);
      if (saved) return c.json(saved, 201);
    }
    const parsed = pvcTubeItemInputSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const taken = items.some(
      (row) =>
        row.supplierId === parsed.data.supplierId &&
        row.size === parsed.data.size,
    );
    if (taken) return c.json({ error: "invalid_request" }, 400);
    const now = new Date().toISOString();
    const item: DemoItem = {
      ...parsed.data,
      id: `demo-pvc-tube-${items.length + 1}`,
      createdAt: now,
      updatedAt: now,
    };
    items.push(item);
    const result = { item: itemView(item) };
    if (operation) operationResults.set(operation, result);
    return c.json(result, 201);
  });

  app.put("/items/:id", async (c) => {
    const item = items.find((row) => row.id === c.req.param("id"));
    if (!item) return c.json({ error: "not_found" }, 404);
    const parsed = pvcTubeItemInputSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const taken = items.some(
      (row) =>
        row.id !== item.id &&
        row.supplierId === parsed.data.supplierId &&
        row.size === parsed.data.size,
    );
    if (taken) return c.json({ error: "invalid_request" }, 400);
    Object.assign(item, parsed.data, { updatedAt: new Date().toISOString() });
    return c.json({ item: itemView(item) });
  });

  app.post("/items/:id/entries", async (c) => {
    const item = items.find((row) => row.id === c.req.param("id"));
    if (!item) return c.json({ error: "not_found" }, 404);
    const operation = readOperation(c.req.raw.headers);
    if (operation === "invalid")
      return c.json({ error: "invalid_request" }, 400);
    if (operation) {
      const saved = operationResults.get(operation);
      if (saved) return c.json(saved, 201);
    }
    const parsed = pvcTubeEntryInputSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success || parsed.data.itemId !== item.id)
      return c.json({ error: "invalid_request" }, 400);
    const now = new Date().toISOString();
    const outward = parsed.data.direction === "out";
    const saved: DemoEntry = {
      ...parsed.data,
      id: `demo-pvc-entry-${entries.length + 1}`,
      allowanceKg: outward
        ? pvcAllowanceKg(parsed.data.kg, item.lossPercent)
        : 0,
      lossPercent: outward ? item.lossPercent : 0,
      createdAt: now,
      updatedAt: now,
    };
    entries.push(saved);
    const result = { item: itemView(item), entry: saved };
    if (operation) operationResults.set(operation, result);
    return c.json(result, 201);
  });

  app.put("/entries/:id", async (c) => {
    const entryIndex = entries.findIndex((row) => row.id === c.req.param("id"));
    const existing = entries[entryIndex];
    if (!existing) return c.json({ error: "not_found" }, 404);
    const item = items.find((row) => row.id === existing.itemId);
    if (!item) return c.json({ error: "not_found" }, 404);
    const parsed = pvcTubeEntryInputSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success || parsed.data.itemId !== item.id)
      return c.json({ error: "invalid_request" }, 400);
    const outward = parsed.data.direction === "out";
    const lossPercent = outward
      ? existing.direction === "out"
        ? existing.lossPercent
        : item.lossPercent
      : 0;
    const saved: DemoEntry = {
      ...existing,
      ...parsed.data,
      allowanceKg: outward ? pvcAllowanceKg(parsed.data.kg, lossPercent) : 0,
      lossPercent,
      updatedAt: new Date().toISOString(),
    };
    entries[entryIndex] = saved;
    return c.json({ item: itemView(item), entry: saved });
  });

  return app;
}
