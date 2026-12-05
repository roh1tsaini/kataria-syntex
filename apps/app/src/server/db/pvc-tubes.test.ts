import { describe, expect, test } from "bun:test";
import { getTableConfig } from "drizzle-orm/mysql-core";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import {
  PVC_TUBE_ENTRY_OPERATION_SCOPE,
  PVC_TUBE_ITEM_OPERATION_SCOPE,
} from "@kataria-syntex/shared/pvc-tubes-core";
import {
  listPvcTubeItems,
  saveNewPvcTubeEntry,
  saveNewPvcTubeItem,
  savePvcTubeEntry,
} from "../modules/pvc-tubes";
import { fixtureAuth, writeAuthority } from "./auth-fixture";
import { pvcTubeItems, pvcTubeLedger } from "./pvc-tubes";

type PvcTable = Parameters<typeof getTableConfig>[0];

function columnNames(table: PvcTable): string[] {
  return getTableConfig(table).columns.map((column) => column.name);
}

function column(table: PvcTable, name: string) {
  const found = getTableConfig(table).columns.find(
    (candidate) => candidate.name === name,
  );
  if (!found) throw new Error(`Missing ${getTableConfig(table).name}.${name}`);
  return found;
}

function indexes(table: PvcTable) {
  return getTableConfig(table).indexes.map(({ config }) => ({
    name: config.name,
    columns: config.columns.map((entry) => {
      if (!("name" in entry) || typeof entry.name !== "string")
        throw new Error(`Unexpected SQL expression in ${config.name}`);
      return entry.name;
    }),
    unique: config.unique ?? false,
  }));
}

describe("PVC-tube database schema", () => {
  test("keeps one stocked tube item per supplier and size", () => {
    expect(getTableConfig(pvcTubeItems).name).toBe("pvc_tube_items");
    expect(columnNames(pvcTubeItems)).toEqual([
      "id",
      "supplier_id",
      "size",
      "pieces_per_bag",
      "loss_percent",
      "opening_kg",
      "opening_year",
      "created_at",
      "updated_at",
    ]);
    expect(indexes(pvcTubeItems)).toEqual([
      {
        name: "uq_pvc_tube_items_supplier_size",
        columns: ["supplier_id", "size"],
        unique: true,
      },
    ]);
    expect(column(pvcTubeItems, "supplier_id").notNull).toBe(true);
    expect(column(pvcTubeItems, "size").notNull).toBe(true);
    expect(column(pvcTubeItems, "pieces_per_bag").notNull).toBe(true);
    expect(column(pvcTubeItems, "loss_percent").notNull).toBe(true);
    expect(column(pvcTubeItems, "opening_year").notNull).toBe(true);
  });

  test("stores each movement with its own allowance copy", () => {
    expect(getTableConfig(pvcTubeLedger).name).toBe("pvc_tube_ledger");
    expect(columnNames(pvcTubeLedger)).toEqual([
      "id",
      "item_id",
      "direction",
      "date",
      "challan_no",
      "bags",
      "pieces",
      "kg",
      "allowance_kg",
      "loss_percent",
      "created_at",
      "updated_at",
    ]);
    expect(indexes(pvcTubeLedger)).toEqual([
      {
        name: "idx_pvc_tube_ledger_item_date",
        columns: ["item_id", "date", "id"],
        unique: false,
      },
    ]);
    expect(column(pvcTubeLedger, "allowance_kg").notNull).toBe(true);
    expect(column(pvcTubeLedger, "loss_percent").notNull).toBe(true);
    expect(column(pvcTubeLedger, "kg").notNull).toBe(true);
    expect(column(pvcTubeLedger, "date").notNull).toBe(true);
    // Reference rows stay optional: counts and challans are not always printed.
    expect(column(pvcTubeLedger, "bags").notNull).toBe(false);
    expect(column(pvcTubeLedger, "pieces").notNull).toBe(false);
    expect(column(pvcTubeLedger, "challan_no").notNull).toBe(false);
  });
});

type Row = Record<string, string | number | null>;
type Step = {
  query: RegExp;
  row?: Row;
  rows?: Row[];
  inspect?: (query: string, params: unknown[]) => void;
};

function database(steps: Step[]) {
  let cursor = 0;
  const queries: string[] = [];
  const client = connect({
    host: "database.example.invalid",
    username: "test",
    password: "test",
    database: "test",
    fetch: async (_url, init) => {
      const body: unknown = JSON.parse(String(init?.body ?? "{}"));
      if (
        !body ||
        typeof body !== "object" ||
        !("query" in body) ||
        typeof body.query !== "string"
      ) {
        throw new Error("invalid_test_request");
      }
      const params =
        "params" in body && Array.isArray(body.params) ? body.params : [];
      queries.push(body.query);
      const step = steps[cursor++];
      if (!step) {
        throw new Error(`Unexpected query #${cursor}: ${body.query}`);
      }
      expect(body.query).toMatch(step.query);
      if (steps[0]?.query.test("BEGIN") && cursor > 1) {
        expect(init?.headers?.["TiDB-Session"]).toBe("pvc-test-session");
      }
      step.inspect?.(body.query, params);
      const resultRows = step.rows ?? (step.row ? [step.row] : []);
      const fields =
        /select (.+?) from /i
          .exec(body.query)?.[1]
          ?.split(", ")
          .map((field) => {
            const alias = / as `([^`]+)`$/i.exec(field)?.[1];
            if (alias) return alias;
            return [...field.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ?? field;
          }) ?? [];
      return Response.json(
        {
          rows: resultRows.map((row) =>
            fields.map((field) =>
              row[field] === undefined || row[field] === null
                ? null
                : String(row[field]),
            ),
          ),
          types: fields.map((name) => ({
            name,
            type:
              typeof resultRows[0]?.[name] === "number" ? "DOUBLE" : "VARCHAR",
          })),
          rowsAffected: 1,
        },
        {
          status: 200,
          headers: { "TiDB-Session": "pvc-test-session" },
        },
      );
    },
  });
  return {
    db: drizzle({ client }),
    queries,
    done: () => expect(cursor).toBe(steps.length),
  };
}

function authLockSteps(): Step[] {
  return [{ query: /^BEGIN$/i }, ...writeAuthority("staff-1")];
}

describe("PVC-tube database transactions and duplicate-safe saves", () => {
  test("the item list reads grouped movement totals in one query", async () => {
    const at = new Date().toISOString();
    const item = {
      id: "tube-1",
      supplier_id: "party-1",
      name: "Tube supplier",
      size: "57x170",
      pieces_per_bag: 350,
      loss_percent: 2,
      opening_kg: 100,
      opening_year: "2026-27",
      created_at: at,
      updated_at: at,
    };
    const { db, done } = database([
      {
        query:
          /^select .* from `pvc_tube_items`.*left join .*group by.*`item_id`.*`direction`/i,
        rows: [
          {
            ...item,
            item_id: "tube-1",
            direction: "in",
            movement_kg: 80,
            movement_allowance_kg: 0,
            movement_bags: 3,
            movement_pieces: 1000,
          },
          {
            ...item,
            item_id: "tube-1",
            direction: "out",
            movement_kg: 50,
            movement_allowance_kg: 1,
            movement_bags: 0,
            movement_pieces: 0,
          },
          { ...item, id: "tube-2", size: "60x170" },
        ],
      },
    ]);
    const result = await listPvcTubeItems(db);
    expect(result.items.map((row) => row.totals.balanceKg)).toEqual([131, 100]);
    expect(result.items[0]?.totals.weightPerPieceKg).toBe(0.08);
    done();
  });

  test("saveNewPvcTubeItem locks auth, enforces idempotent stock_operations, and writes only pvc_tube_items", async () => {
    const operationId = "b146e1e0-d7cb-4ee4-bd2c-139d5826a7b4";
    const createdAt = new Date().toISOString();
    const { db, queries, done } = database([
      ...authLockSteps(),
      {
        query: /^select .* from `stock_operations` .*for update$/i,
      },
      {
        query: /^insert into `stock_operations`/i,
        inspect: (query) => {
          expect(query).toContain(PVC_TUBE_ITEM_OPERATION_SCOPE);
        },
      },
      {
        query: /^select `name` from `parties` where .*`deleted_at` is null/i,
        row: { name: "Shree Plastic Tubes" },
      },
      { query: /^select `id` from `pvc_tube_items`/i },
      { query: /^insert into `pvc_tube_items`/i },
      { query: /^update `stock_operations` set `state` =/i },
      { query: /^COMMIT$/i },
    ]);

    const saved = await saveNewPvcTubeItem(
      db,
      {
        supplierId: "party-1",
        size: "57x170",
        piecesPerBag: 350,
        lossPercent: 2,
        openingKg: 100,
        openingYear: "2026-27",
      },
      fixtureAuth("staff-1"),
      { id: operationId, createdAt },
    );

    done();
    expect(saved.item.supplierName).toBe("Shree Plastic Tubes");
    expect(saved.item.size).toBe("57x170");
    expect(saved.item.totals.balanceKg).toBe(100);
    expect(queries.some((query) => /\bbatches\b/i.test(query))).toBe(false);
  });

  test("saveNewPvcTubeEntry locks the item, stores outward allowance, and touches no yarn tables", async () => {
    const operationId = "c146e1e0-d7cb-4ee4-bd2c-139d5826a7b4";
    const createdAt = new Date().toISOString();
    const { db, queries, done } = database([
      ...authLockSteps(),
      { query: /^select .* from `stock_operations` .*for update$/i },
      {
        query: /^insert into `stock_operations`/i,
        inspect: (query) => {
          expect(query).toContain(PVC_TUBE_ENTRY_OPERATION_SCOPE);
        },
      },
      {
        query: /^select .* from `pvc_tube_items` .*for update$/i,
        row: {
          id: "tube-1",
          supplier_id: "party-1",
          size: "57x170",
          pieces_per_bag: 350,
          loss_percent: 3,
          opening_kg: 100,
          opening_year: "2026-27",
          created_at: createdAt,
          updated_at: createdAt,
        },
      },
      { query: /^insert into `pvc_tube_ledger`/i },
      {
        query: /^select `name` from `parties`/i,
        row: { name: "Shree Plastic Tubes" },
      },
      {
        query: /^select .* from `pvc_tube_ledger`.*for update$/i,
        row: {
          id: "entry-1",
          item_id: "tube-1",
          direction: "out",
          date: "2026-11-26",
          challan_no: "JW-10",
          bags: null,
          pieces: null,
          kg: 100,
          allowance_kg: 3,
          loss_percent: 3,
          created_at: createdAt,
          updated_at: createdAt,
        },
      },
      { query: /^update `stock_operations` set `state` =/i },
      { query: /^COMMIT$/i },
    ]);

    const saved = await saveNewPvcTubeEntry(
      db,
      {
        itemId: "tube-1",
        direction: "out",
        date: "2026-11-26",
        challanNo: "JW-10",
        bags: null,
        pieces: null,
        kg: 100,
      },
      fixtureAuth("staff-1"),
      { id: operationId, createdAt },
    );

    done();
    expect(saved.entry.allowanceKg).toBe(3);
    expect(saved.entry.lossPercent).toBe(3);
    expect(saved.item.totals.balanceKg).toBe(3);
    expect(queries.some((query) => /\bbatches\b/i.test(query))).toBe(false);
  });

  test("savePvcTubeEntry keeps a saved outward row's original lossPercent when corrected", async () => {
    const createdAt = new Date().toISOString();
    const { db, done } = database([
      ...authLockSteps(),
      {
        query: /^select .* from `pvc_tube_items` .*for update$/i,
        row: {
          id: "tube-1",
          supplier_id: "party-1",
          size: "57x170",
          pieces_per_bag: 350,
          loss_percent: 3,
          opening_kg: 100,
          opening_year: "2026-27",
          created_at: createdAt,
          updated_at: createdAt,
        },
      },
      {
        query: /^select .* from `pvc_tube_ledger` .*for update$/i,
        row: {
          id: "entry-1",
          item_id: "tube-1",
          direction: "out",
          loss_percent: 2,
          created_at: createdAt,
        },
      },
      { query: /^update `pvc_tube_ledger` set/i },
      {
        query: /^select .* from `pvc_tube_ledger` where.*for update$/i,
        row: {
          id: "entry-1",
          item_id: "tube-1",
          direction: "out",
          date: "2026-11-26",
          challan_no: "JW-10",
          bags: null,
          pieces: null,
          kg: 50,
          allowance_kg: 1,
          loss_percent: 2,
          created_at: createdAt,
          updated_at: createdAt,
        },
      },
      {
        query: /^select `name` from `parties`/i,
        row: { name: "Shree Plastic Tubes" },
      },
      { query: /^COMMIT$/i },
    ]);

    const saved = await savePvcTubeEntry(
      db,
      "entry-1",
      {
        itemId: "tube-1",
        direction: "out",
        date: "2026-11-26",
        challanNo: "JW-10",
        bags: null,
        pieces: null,
        kg: 50,
      },
      fixtureAuth("staff-1"),
    );

    done();
    expect(saved.entry.lossPercent).toBe(2);
    expect(saved.entry.allowanceKg).toBe(1);
    expect(saved.item.totals.balanceKg).toBe(51);
  });
});
