import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { recycleBinCriteriaSchema } from "@kataria-syntex/shared/recycle-bin";
import { jobWorkRecordSchema } from "@kataria-syntex/shared/job-work-flow";
import { RECYCLE_BIN_ENTITIES } from "@kataria-syntex/shared/recycle-bin";
import { testFirm } from "../db/firm-fixture";
import { changeOperationDeletion } from "./operation-records";
import { listRecycleBinPage } from "./recycle-bin";

type SqlRecord = Record<string, string | number | null>;

function splitSelectFields(query: string): string[] {
  const rawSelect = /^select (?:distinct )?(.+?) from /is.exec(query)?.[1];
  if (!rawSelect) return [];
  const fieldList: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < rawSelect.length; i++) {
    if (rawSelect[i] === "(") depth++;
    else if (rawSelect[i] === ")") depth--;
    else if (depth === 0 && rawSelect.startsWith(", ", i)) {
      fieldList.push(rawSelect.slice(start, i));
      start = i + 2;
    }
  }
  fieldList.push(rawSelect.slice(start));
  return fieldList.map(
    (field) => [...field.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ?? field.trim(),
  );
}

function makeMockDb(handler: (query: string) => SqlRecord[]) {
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
      )
        throw new Error("invalid_test_request");
      const queryText = body.query;
      queries.push(queryText);
      const rows = handler(queryText);
      const fields = splitSelectFields(queryText);
      return Response.json(
        {
          rows: rows.map((row) =>
            fields.map((field) => {
              const camel = field.replace(/_([a-z])/g, (_, ch: string) =>
                ch.toUpperCase(),
              );
              const value = row[field] ?? row[camel];
              return value === undefined || value === null
                ? null
                : String(value);
            }),
          ),
          types: fields.map((name) => {
            const camel = name.replace(/_([a-z])/g, (_, ch: string) =>
              ch.toUpperCase(),
            );
            const sample = rows[0]?.[name] ?? rows[0]?.[camel];
            return {
              name,
              type: typeof sample === "number" ? "DOUBLE" : "VARCHAR",
            };
          }),
          rowsAffected: 0,
        },
        { headers: { "TiDB-Session": "recycle-bin-test-session" } },
      );
    },
  });
  return { db: drizzle({ client }), queries };
}

function emptyMasterReply(query: string): SqlRecord[] | null {
  if (
    query.includes("from `operation_records`") ||
    query.includes("from `orders`") ||
    query.includes("from `color_recipes`")
  )
    return null;
  if (!/from `(companies|parties|qualities|colors|tare_items)`/.test(query))
    return null;
  return [{ total: 0, count: 0 }];
}

describe("listRecycleBinPage", () => {
  test("merges cross-table top batches for orders and operation records and emits bidirectional cursors", async () => {
    const scope = "s".repeat(43);
    const now = new Date("2026-11-26T12:00:00.000Z");
    const orderRows: SqlRecord[] = Array.from({ length: 30 }, (_, index) => ({
      id: `ord-${String(index + 1).padStart(3, "0")}`,
      title: `ORD-${100 + index} · Kataria Client`,
      text: "150/48",
      day: "2026-11-21",
      companyName: "Kataria Syntex",
      deletedAt: `2026-11-25T10:${String(59 - index).padStart(2, "0")}:00.000Z`,
    }));
    const operationRows: SqlRecord[] = Array.from(
      { length: 25 },
      (_, index) => {
        const record = jobWorkRecordSchema.parse({
          companyId: "company-1",
          date: "2026-11-20",
          jobWorkerId: "worker-1",
          jobWorkerName: `Worker ${index + 1}`,
          deliveryLocationId: null,
          deliveryLocationLabel: "",
          remarks: "",
          makeChallan: true,
          tareItems: [],
          typeId: "jw1",
          typeName: "Job Work Challan",
          lots: [
            {
              key: `lot-k-${index}`,
              id: `lot-${index}`,
              lotNo: `LOT-${index + 1}`,
              denier: "150D/48",
              colorId: null,
              colorLabel: "",
              allocations: [],
              redyeOf: [],
              isRedye: false,
              sentCones: 10,
              sentKg: 10,
              boxes: [
                {
                  key: `box-k-${index}`,
                  boxNo: "",
                  cones: "10",
                  grossKg: "10",
                  packingTareKg: "0",
                  skipTareIds: [],
                  packType: "box",
                },
              ],
            },
          ],
          id: `send-${String(index + 1).padStart(3, "0")}`,
          revision: 1,
          updatedAt: "2026-11-20T10:00:00.000Z",
          challanNo: `JW1-${index + 1}`,
          financialYear: "FY 2026-27",
          reason: "",
          totalLots: 1,
          totalBoxes: 1,
          totalCones: 10,
          totalGrossKg: 10,
          totalLessKg: 0,
          totalNetKg: 100 + index,
        });
        return {
          id: record.id,
          kind: "job_work",
          companyName: "Kataria Syntex",
          text: JSON.stringify(record),
          deletedAt: `2026-11-25T09:${String(59 - index).padStart(2, "0")}:00.000Z`,
        };
      },
    );

    const { db, queries } = makeMockDb((query) => {
      const masterReply = emptyMasterReply(query);
      if (masterReply) return masterReply;
      if (query.includes("from `orders`"))
        return orderRows.map((row) => ({ ...row, total: 40, count: 35 }));
      if (query.includes("from `operation_records`"))
        return operationRows.map((row) => ({ ...row, total: 30, count: 25 }));
      if (query.includes("from `color_recipes`"))
        return [{ total: 0, count: 0 }];
      throw new Error(`Unexpected query: ${query}`);
    });

    const page1 = await listRecycleBinPage(
      db,
      RECYCLE_BIN_ENTITIES,
      recycleBinCriteriaSchema.parse({
        company: "company-1",
        sort: "purgeAt",
        direction: "asc",
      }),
      scope,
      undefined,
      now,
    );

    expect(page1.items).toHaveLength(50);
    expect(page1.summary).toEqual({ count: 60, total: 70 });
    expect(page1.prevCursor).toBeNull();
    expect(page1.nextCursor).not.toBeNull();

    const orderBatch = queries.find(
      (q) => q.includes("from `orders`") && q.includes("limit 51"),
    );
    expect(orderBatch).toContain("left join `companies`");

    const back = await listRecycleBinPage(
      db,
      RECYCLE_BIN_ENTITIES,
      recycleBinCriteriaSchema.parse({
        company: "company-1",
        sort: "purgeAt",
        direction: "asc",
      }),
      scope,
      { ...page1.nextCursor!, edge: "prev" },
      now,
    );
    expect(back.items).toHaveLength(50);
    expect(back.prevCursor?.edge).toBe("prev");
  });
});

describe("recycle bin round trips", () => {
  test("combines rows and counts into one query per table", async () => {
    const scope = "s".repeat(43);
    const now = new Date("2026-11-26T12:00:00.000Z");
    const { db, queries } = makeMockDb((query) => {
      const masterReply = emptyMasterReply(query);
      if (masterReply) return masterReply;
      if (query.includes("from `orders`")) return [{ total: 0, count: 0 }];
      if (query.includes("from `operation_records`"))
        return [{ total: 0, count: 0 }];
      if (query.includes("from `color_recipes`"))
        return [{ total: 0, count: 0 }];
      throw new Error(`Unexpected query: ${query}`);
    });
    const page = await listRecycleBinPage(
      db,
      RECYCLE_BIN_ENTITIES,
      recycleBinCriteriaSchema.parse({ company: "company-1" }),
      scope,
      undefined,
      now,
    );
    expect(page.items).toEqual([]);
    expect(page.summary).toEqual({ count: 0, total: 0 });
    expect(queries).toHaveLength(8);
    for (const query of queries) {
      expect(query).toContain("count(*)");
      expect(query).toContain("limit 51");
    }
  });
});

describe("job work recycle items", () => {
  test("lists binned job work records with the operation records query", async () => {
    const scope = "s".repeat(43);
    const now = new Date("2026-11-26T12:00:00.000Z");
    const jw = jobWorkRecordSchema.parse({
      companyId: "company-1",
      date: "2026-11-20",
      jobWorkerId: "worker-1",
      jobWorkerName: "Shree Dyers",
      deliveryLocationId: null,
      deliveryLocationLabel: "",
      remarks: "",
      makeChallan: true,
      tareItems: [],
      typeId: "jw1",
      typeName: "Job Work Challan",
      lots: [
        {
          key: "lot-k1",
          id: "lot-1",
          lotNo: "LOT-1",
          denier: "150D/48",
          colorId: null,
          colorLabel: "",
          allocations: [],
          redyeOf: [],
          isRedye: false,
          sentCones: 10,
          sentKg: 10,
          boxes: [
            {
              key: "box-k1",
              boxNo: "B-1",
              cones: "10",
              grossKg: "10",
              packingTareKg: "0",
              skipTareIds: [],
              packType: "box",
            },
          ],
        },
      ],
      id: "jw-1",
      revision: 1,
      updatedAt: "2026-11-20T10:00:00.000Z",
      challanNo: "JW1-1",
      financialYear: "FY 2026-27",
      reason: "",
      totalLots: 1,
      totalBoxes: 1,
      totalCones: 10,
      totalGrossKg: 10,
      totalLessKg: 0,
      totalNetKg: 10,
    });
    const { db, queries } = makeMockDb((query) => {
      const masterReply = emptyMasterReply(query);
      if (masterReply) return masterReply;
      if (query.includes("from `orders`")) return [{ total: 0, count: 0 }];
      if (query.includes("from `operation_records`"))
        return [
          {
            id: "jw-1",
            kind: "job_work",
            companyName: "Kataria Syntex",
            text: JSON.stringify(jw),
            deletedAt: "2026-11-25T08:00:00.000Z",
            total: 1,
            count: 1,
          },
        ];
      if (query.includes("from `color_recipes`"))
        return [{ total: 0, count: 0 }];
      throw new Error(`Unexpected query: ${query}`);
    });
    const page = await listRecycleBinPage(
      db,
      RECYCLE_BIN_ENTITIES,
      recycleBinCriteriaSchema.parse({ company: "company-1" }),
      scope,
      undefined,
      now,
    );
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      entity: "job_work",
      id: "jw-1",
      title: "JW1-1 · Shree Dyers",
    });
    const opQuery = queries.find((query) =>
      query.includes("from `operation_records`"),
    );
    expect(opQuery).toContain("'job_work'");
  });
});

describe("color recipe recycle items", () => {
  test("lists binned recipes with live color names, search, title sort, cursors and counts", async () => {
    const scope = "s".repeat(43);
    const now = new Date("2026-11-26T12:00:00.000Z");
    const recipeRows: SqlRecord[] = [
      {
        id: "rec-1",
        title: "150/48 · Maroon",
        text: "",
        swatchHex: "#7a1e2e",
        deletedAt: "2026-11-25T10:00:00.000Z",
      },
      {
        id: "rec-2",
        title: "300/96 · SKY",
        text: "Light sky shade",
        swatchHex: "#2f89c5",
        deletedAt: "2026-11-24T10:00:00.000Z",
      },
    ];
    const { db, queries } = makeMockDb((query) => {
      const masterReply = emptyMasterReply(query);
      if (masterReply) return masterReply;
      if (query.includes("from `color_recipes`"))
        return recipeRows.map((row) => ({ ...row, total: 2, count: 1 }));
      if (query.includes("from `orders`")) return [{ total: 0, count: 0 }];
      if (query.includes("from `operation_records`"))
        return [{ total: 0, count: 0 }];
      throw new Error(`Unexpected query: ${query}`);
    });

    const page = await listRecycleBinPage(
      db,
      RECYCLE_BIN_ENTITIES,
      recycleBinCriteriaSchema.parse({
        company: "company-1",
        q: "maroon",
        sort: "title",
        direction: "asc",
      }),
      scope,
      undefined,
      now,
    );
    expect(page.items).toEqual([
      {
        entity: "color_recipe",
        id: "rec-1",
        title: "150/48 · Maroon",
        description: "No note",
        companyName: null,
        deletedAt: "2026-11-25T10:00:00.000Z",
        purgeAt: "2026-12-25T10:00:00.000Z",
        swatchHex: "#7a1e2e",
      },
      {
        entity: "color_recipe",
        id: "rec-2",
        title: "300/96 · SKY",
        description: "Light sky shade",
        companyName: null,
        deletedAt: "2026-11-24T10:00:00.000Z",
        purgeAt: "2026-12-24T10:00:00.000Z",
        swatchHex: "#2f89c5",
      },
    ]);
    expect(page.summary).toEqual({ count: 1, total: 2 });

    const recipeQuery = queries.find((query) =>
      query.includes("from `color_recipes`"),
    );
    expect(recipeQuery).toContain("left join `qualities`");
    expect(recipeQuery).toContain("left join `colors`");
    expect(recipeQuery).toContain("`color_recipes`.`deleted_at` is not null");
    expect(recipeQuery).toContain("maroon");
    expect(recipeQuery).toContain("order by lower(concat(");
    const recipeCount = queries.find(
      (query) =>
        query.includes("from `color_recipes`") && query.includes("count(*)"),
    );
    expect(recipeCount).toContain("left join `qualities`");
    expect(recipeCount).toContain("left join `colors`");
    expect(recipeCount).toContain("maroon");

    const beforeCursorCount = queries.length;
    await listRecycleBinPage(
      db,
      RECYCLE_BIN_ENTITIES,
      recycleBinCriteriaSchema.parse({
        company: "company-1",
        q: "maroon",
        sort: "title",
        direction: "asc",
      }),
      scope,
      {
        scope,
        entity: "color_recipe",
        id: "rec-1",
        deletedAt: "2026-11-25T10:00:00.000Z",
        value: "150/48 · maroon",
      },
      now,
    );
    const cursorRecipeQuery = queries
      .slice(beforeCursorCount)
      .find((query) => query.includes("from `color_recipes`"));
    expect(cursorRecipeQuery).toContain("150/48 · maroon");
  });
});

describe("firm scoping in the recycle bin", () => {
  test("filters orders and operation records by company while keeping color recipes shared", async () => {
    const scope = "s".repeat(43);
    const now = new Date("2026-11-26T12:00:00.000Z");
    const send = jobWorkRecordSchema.parse({
      companyId: "firm-a",
      date: "2026-11-20",
      jobWorkerId: "worker-1",
      jobWorkerName: "Firm A Worker",
      deliveryLocationId: null,
      deliveryLocationLabel: "",
      remarks: "",
      makeChallan: true,
      tareItems: [],
      typeId: "jw1",
      typeName: "Job Work Challan",
      lots: [
        {
          key: "lot-a1",
          id: "lot-a1",
          lotNo: "FIRM-A-LOT",
          denier: "150D/48",
          colorId: null,
          colorLabel: "",
          allocations: [],
          redyeOf: [],
          isRedye: false,
          sentCones: 10,
          sentKg: 10,
          boxes: [
            {
              key: "box-a1",
              boxNo: "",
              cones: "10",
              grossKg: "10",
              packingTareKg: "0",
              skipTareIds: [],
              packType: "box",
            },
          ],
        },
      ],
      id: "send-a",
      revision: 1,
      updatedAt: "2026-11-20T10:00:00.000Z",
      challanNo: "JW1-1",
      financialYear: "FY 2026-27",
      reason: "",
      totalLots: 1,
      totalBoxes: 1,
      totalCones: 10,
      totalGrossKg: 10,
      totalLessKg: 0,
      totalNetKg: 10,
    });
    const orderRow: SqlRecord = {
      id: "order-a",
      title: "ORD-7 · Firm A Party",
      text: "150/48",
      day: "2026-11-21",
      companyName: "Firm A",
      deletedAt: "2026-11-25T10:00:00.000Z",
    };
    const operationRow: SqlRecord = {
      id: "send-a",
      kind: "job_work",
      companyName: "Firm A",
      text: JSON.stringify(send),
      deletedAt: "2026-11-25T09:00:00.000Z",
    };
    const recipeRow: SqlRecord = {
      id: "rec-shared",
      title: "150/48 · Maroon",
      text: "Shared recipe",
      swatchHex: "#7a1e2e",
      deletedAt: "2026-11-25T08:00:00.000Z",
    };
    const { db, queries } = makeMockDb((query) => {
      const masterReply = emptyMasterReply(query);
      if (masterReply) return masterReply;
      const firmA = query.includes("'firm-a'");
      if (query.includes("from `orders`")) {
        return firmA
          ? [{ ...orderRow, total: 1, count: 1 }]
          : [{ total: 0, count: 0 }];
      }
      if (query.includes("from `operation_records`")) {
        return firmA
          ? [{ ...operationRow, total: 1, count: 1 }]
          : [{ total: 0, count: 0 }];
      }
      if (query.includes("from `color_recipes`")) {
        return [{ ...recipeRow, total: 1, count: 1 }];
      }
      throw new Error(`Unexpected query: ${query}`);
    });

    const firmA = await listRecycleBinPage(
      db,
      RECYCLE_BIN_ENTITIES,
      recycleBinCriteriaSchema.parse({ company: "firm-a" }),
      scope,
      undefined,
      now,
    );
    expect(firmA.items.map((item) => item.id).sort()).toEqual([
      "order-a",
      "rec-shared",
      "send-a",
    ]);
    expect(firmA.summary).toEqual({ count: 3, total: 3 });
    const orderQuery = queries.find(
      (q) => q.includes("from `orders`") && q.includes("limit 51"),
    );
    expect(orderQuery).toContain("`orders`.`company_id` = 'firm-a'");
    const opQuery = queries.find(
      (q) => q.includes("from `operation_records`") && q.includes("limit 51"),
    );
    expect(opQuery).toContain("`operation_records`.`company_id` = 'firm-a'");
    const recipeQuery = queries.find(
      (q) => q.includes("from `color_recipes`") && q.includes("limit 51"),
    );
    expect(recipeQuery).not.toContain("company_id");

    const firmB = await listRecycleBinPage(
      db,
      RECYCLE_BIN_ENTITIES,
      recycleBinCriteriaSchema.parse({ company: "firm-b" }),
      scope,
      undefined,
      now,
    );
    expect(firmB.items.map((item) => item.id)).toEqual(["rec-shared"]);
    expect(firmB.summary).toEqual({ count: 1, total: 1 });
  });
});

describe("master recycle items", () => {
  test("lists all five binned master kinds as shared across firms", async () => {
    const scope = "s".repeat(43);
    const now = new Date("2026-11-26T12:00:00.000Z");
    const rowsByTable: Record<string, SqlRecord[]> = {
      companies: [
        {
          id: "comp-1",
          title: "Deleted Co",
          text: "Surat",
          deletedAt: "2026-11-25T10:00:00.000Z",
        },
      ],
      parties: [
        {
          id: "party-1",
          title: "Deleted Party",
          text: "Surat, Gujarat",
          deletedAt: "2026-11-25T09:00:00.000Z",
        },
      ],
      qualities: [
        {
          id: "quality-1",
          title: "150/48",
          text: "Master record",
          deletedAt: "2026-11-25T08:00:00.000Z",
        },
      ],
      colors: [
        {
          id: "color-1",
          title: "Maroon",
          text: "Master record",
          deletedAt: "2026-11-25T07:00:00.000Z",
        },
      ],
      tare_items: [
        {
          id: "tare-1",
          title: "Paper tube",
          text: "0.025 kg · Per cone",
          deletedAt: "2026-11-25T06:00:00.000Z",
        },
      ],
    };
    const { db, queries } = makeMockDb((query) => {
      if (query.includes("from `color_recipes`")) {
        return [{ total: 0, count: 0 }];
      }
      if (query.includes("from `orders`")) {
        return [{ total: 0, count: 0 }];
      }
      if (query.includes("from `operation_records`")) {
        return [{ total: 0, count: 0 }];
      }
      for (const [table, rows] of Object.entries(rowsByTable)) {
        if (query.includes(`from \`${table}\``)) {
          return rows.map((row) => ({ ...row, total: 1, count: 1 }));
        }
      }
      throw new Error(`Unexpected query: ${query}`);
    });
    const page = await listRecycleBinPage(
      db,
      RECYCLE_BIN_ENTITIES,
      recycleBinCriteriaSchema.parse({ company: "firm-a" }),
      scope,
      undefined,
      now,
    );
    expect(page.summary).toEqual({ count: 5, total: 5 });
    expect(page.items.map((item) => item.entity).sort()).toEqual([
      "color",
      "company",
      "party",
      "quality",
      "tare_item",
    ]);
    for (const item of page.items) {
      expect(item.companyName).toBeNull();
      expect(item.purgeAt).toBeTruthy();
    }
    for (const table of Object.keys(rowsByTable)) {
      const batch = queries.find(
        (query) =>
          query.includes(`from \`${table}\``) && query.includes("limit 51"),
      );
      expect(batch).toBeDefined();
      expect(batch).not.toContain("company_id");
      expect(batch).not.toContain("firm-a");
    }
    const tareQuery = queries.find(
      (query) =>
        query.includes("from `tare_items`") && query.includes("limit 51"),
    );
    expect(tareQuery).toContain("`tare_items`.`weight_kg`");
    expect(tareQuery).toContain("`tare_items`.`applies_to`");
    expect(tareQuery).toContain("' kg · '");
    expect(tareQuery).toContain("'Per row'");
    expect(tareQuery).toContain("'Per cone'");
    const tareItem = page.items.find((item) => item.entity === "tare_item");
    expect(tareItem?.description).toBe("0.025 kg · Per cone");
  });
});

describe("the bin in a real database", () => {
  test("pages forward and back through several tables without a gap", async () => {
    const { db, auth, all, insert, order, lot, send } = testFirm();
    const sent = await send(lot(10));
    await changeOperationDeletion(db, auth, "job_work", "firm", sent.id, 1);
    await order({});
    const at = new Date().toISOString();
    all("update orders set deleted_at = ?", at);
    const stamps = { created_at: at, updated_at: at, deleted_at: at };
    insert(
      "colors",
      // Equal titles fall back to their ids.
      ...Array.from({ length: 68 }, (_, index) => ({
        id: `c${String(index).padStart(2, "0")}`,
        name: `Shade ${Math.floor(index / 2)}`,
        ...stamps,
      })),
    );
    for (const sort of ["title", "deletedAt", "purgeAt"] as const)
      for (const direction of ["asc", "desc"] as const) {
        const read = (cursor?: Parameters<typeof listRecycleBinPage>[4]) =>
          listRecycleBinPage(
            db,
            ["order", "job_work", "color"],
            recycleBinCriteriaSchema.parse({
              company: "firm",
              sort,
              direction,
            }),
            "s".repeat(43),
            cursor,
          );
        const first = await read();
        const second = await read(first.nextCursor ?? undefined);
        expect(first.summary).toEqual({ count: 70, total: 70 });
        expect([first.items.length, second.items.length]).toEqual([50, 20]);
        expect(
          new Set([...first.items, ...second.items].map((item) => item.id))
            .size,
        ).toBe(70);
        expect(second.nextCursor).toBeNull();
        const back = await read(second.prevCursor ?? undefined);
        expect(back.items).toEqual(first.items);
        expect(back.prevCursor).toBeNull();
      }
  });
});
