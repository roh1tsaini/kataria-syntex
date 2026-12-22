import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { recycleBinCriteriaSchema } from "@kataria-syntex/shared/recycle-bin";
import {
  jobWorkSendRecordSchema,
  packingRecordSchema,
} from "@kataria-syntex/shared/packing-challan";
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
      const isCount =
        queryText.includes("count(*)") && !queryText.includes("`order_lines`");
      return Response.json(
        {
          rows: rows.map((row) =>
            isCount
              ? [row.total, row.count].map((v) =>
                  v === undefined || v === null ? null : String(v),
                )
              : fields.map((field, colIdx) => {
                  const camel = field.replace(/_([a-z])/g, (_, ch: string) =>
                    ch.toUpperCase(),
                  );
                  let value =
                    row[field] ??
                    row[camel] ??
                    (fields.length === 1 ? Object.values(row)[0] : undefined);
                  if (
                    value === undefined &&
                    queryText.includes("from `orders`") &&
                    colIdx === 5
                  ) {
                    value = row.lineCount;
                  }
                  return value === undefined || value === null
                    ? null
                    : String(value);
                }),
          ),
          types: (isCount ? ["total", "count"] : fields).map((name, colIdx) => {
            const camel = name.replace(/_([a-z])/g, (_, ch: string) =>
              ch.toUpperCase(),
            );
            const sample =
              rows[0]?.[name] ??
              rows[0]?.[camel] ??
              (queryText.includes("from `orders`") && colIdx === 5
                ? rows[0]?.lineCount
                : undefined);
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
  if (!/from `(companies|parties|qualities|colors|tare_items)`/.test(query))
    return null;
  return query.includes("count(*)") ? [{ total: 0, count: 0 }] : [];
}

describe("listRecycleBinPage", () => {
  test("merges cross-table top batches for orders and operation records and emits bidirectional cursors", async () => {
    const scope = "s".repeat(43);
    const now = new Date("2026-11-26T12:00:00.000Z");
    const orderRows: SqlRecord[] = Array.from({ length: 30 }, (_, index) => ({
      id: `ord-${String(index + 1).padStart(3, "0")}`,
      number: 100 + index,
      partyName: "Kataria Client",
      companyName: "Kataria Syntex",
      date: "2026-11-21",
      deletedAt: `2026-11-25T10:${String(59 - index).padStart(2, "0")}:00.000Z`,
      lineCount: 2,
    }));
    const operationRows: SqlRecord[] = Array.from(
      { length: 25 },
      (_, index) => ({
        id: `pack-${String(index + 1).padStart(3, "0")}`,
        kind: "packing",
        companyName: "Kataria Syntex",
        date: "2026-11-20",
        data: JSON.stringify(
          packingRecordSchema.parse({
            companyId: "company-1",
            date: "2026-11-20",
            lotNo: `LOT-${index + 1}`,
            colorId: null,
            colorLabel: "",
            denier: "150D/48",
            tareItems: [],
            remarks: "",
            boxes: [
              {
                key: "box-1",
                boxNo: `BOX-${index + 1}`,
                grossKg: "10",
                cones: "10",
                baseTareKg: "",
                lessKg: null,
                isReject: false,
                rejectNote: "",
                batchId: `batch-${index + 1}`,
              },
            ],
            id: `pack-${String(index + 1).padStart(3, "0")}`,
            revision: 1,
            updatedAt: "2026-11-20T10:00:00.000Z",
            totalBoxes: 1,
            rejectBoxes: 0,
            totalCones: 10,
            totalGrossKg: 10,
            totalLessKg: 0,
            totalNetKg: 100 + index,
          }),
        ),
        deletedAt: `2026-11-25T09:${String(59 - index).padStart(2, "0")}:00.000Z`,
      }),
    );

    const { db, queries } = makeMockDb((query) => {
      const masterReply = emptyMasterReply(query);
      if (masterReply) return masterReply;
      if (query.includes("limit 51") && query.includes("from `orders`"))
        return orderRows;
      if (query.includes("count(*)") && query.includes("from `orders`"))
        return [{ total: 40, count: 35 }];
      if (
        query.includes("limit 51") &&
        query.includes("from `operation_records`")
      )
        return operationRows;
      if (
        query.includes("count(*)") &&
        query.includes("from `operation_records`")
      )
        return [{ total: 30, count: 25 }];
      if (query.includes("count(*)") && query.includes("from `color_recipes`"))
        return [{ total: 0, count: 0 }];
      if (query.includes("from `color_recipes`")) return [];
      throw new Error(`Unexpected query: ${query}`);
    });

    const page1 = await listRecycleBinPage(
      db,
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
    expect(page1.items[0]?.purgeAt).not.toBeNull();

    const orderBatch = queries.find(
      (q) => q.includes("from `orders`") && q.includes("limit 51"),
    );
    expect(orderBatch).toContain("left join `companies`");

    const back = await listRecycleBinPage(
      db,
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

describe("job work recycle items", () => {
  test("lists binned job work sends with the operation records query", async () => {
    const scope = "s".repeat(43);
    const now = new Date("2026-11-26T12:00:00.000Z");
    const send = jobWorkSendRecordSchema.parse({
      companyId: "company-1",
      date: "2026-11-20",
      jobWorkerId: "worker-1",
      jobWorkerName: "Shree Dyers",
      rows: [
        {
          key: "row-1",
          sourceBatchId: null,
          boxNo: "B-1",
          lotNo: "LOT-1",
          denier: "150D/48",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "10",
          grossKg: "10",
          lessKg: "0",
        },
      ],
      id: "send-1",
      revision: 1,
      updatedAt: "2026-11-20T10:00:00.000Z",
      sendNo: "JW1-1",
      reason: "",
      totalRows: 1,
      totalBags: 1,
      totalCones: 10,
      totalGrossKg: 10,
      totalLessKg: 0,
      totalNetKg: 10,
    });
    const { db, queries } = makeMockDb((query) => {
      const masterReply = emptyMasterReply(query);
      if (masterReply) return masterReply;
      if (query.includes("from `orders`") && query.includes("count(*)"))
        return [{ total: 0, count: 0 }];
      if (query.includes("from `orders`")) return [];
      if (
        query.includes("from `operation_records`") &&
        query.includes("count(*)")
      )
        return [{ total: 1, count: 1 }];
      if (query.includes("from `operation_records`"))
        return [
          {
            id: "send-1",
            kind: "job_work_send",
            companyName: "Kataria Syntex",
            data: JSON.stringify(send),
            deletedAt: "2026-11-25T08:00:00.000Z",
          },
        ];
      if (query.includes("from `color_recipes`") && query.includes("count(*)"))
        return [{ total: 0, count: 0 }];
      if (query.includes("from `color_recipes`")) return [];
      throw new Error(`Unexpected query: ${query}`);
    });
    const page = await listRecycleBinPage(
      db,
      recycleBinCriteriaSchema.parse({ company: "company-1" }),
      scope,
      undefined,
      now,
    );
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      entity: "job_work_send",
      id: "send-1",
      title: "JW1-1 · Shree Dyers",
    });
    const opQuery = queries.find(
      (query) =>
        query.includes("from `operation_records`") &&
        !query.includes("count(*)"),
    );
    expect(opQuery).toContain("'job_work_send'");
    expect(opQuery).toContain("'job_work_receive'");
  });
});

describe("color recipe recycle items", () => {
  test("lists binned recipes with live color names, search, title sort, cursors and counts", async () => {
    const scope = "s".repeat(43);
    const now = new Date("2026-11-26T12:00:00.000Z");
    const recipeRows: SqlRecord[] = [
      {
        id: "rec-1",
        denier: "150/48",
        colorName: "Maroon",
        note: "",
        swatchHex: "#7a1e2e",
        deletedAt: "2026-11-25T10:00:00.000Z",
      },
      {
        id: "rec-2",
        denier: "300/96",
        colorName: "SKY",
        note: "Light sky shade",
        swatchHex: "#2f89c5",
        deletedAt: "2026-11-24T10:00:00.000Z",
      },
    ];
    const { db, queries } = makeMockDb((query) => {
      const masterReply = emptyMasterReply(query);
      if (masterReply) return masterReply;
      if (query.includes("from `color_recipes`") && query.includes("count(*)"))
        return [{ total: 2, count: 1 }];
      if (query.includes("from `color_recipes`")) return recipeRows;
      if (query.includes("count(*)")) return [{ total: 0, count: 0 }];
      if (query.includes("from `orders`")) return [];
      if (query.includes("from `operation_records`")) return [];
      throw new Error(`Unexpected query: ${query}`);
    });

    const page = await listRecycleBinPage(
      db,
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

    const recipeQuery = queries.find(
      (query) =>
        query.includes("from `color_recipes`") && !query.includes("count(*)"),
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
      .find(
        (query) =>
          query.includes("from `color_recipes`") && !query.includes("count(*)"),
      );
    expect(cursorRecipeQuery).toContain("150/48 · maroon");
  });
});

describe("firm scoping in the recycle bin", () => {
  test("filters orders and operation records by company while keeping color recipes shared", async () => {
    const scope = "s".repeat(43);
    const now = new Date("2026-11-26T12:00:00.000Z");
    const packing = packingRecordSchema.parse({
      companyId: "firm-a",
      date: "2026-11-20",
      lotNo: "FIRM-A-LOT",
      colorId: null,
      colorLabel: "",
      denier: "150D/48",
      tareItems: [],
      remarks: "",
      boxes: [
        {
          key: "box-1",
          boxNo: "BOX-1",
          grossKg: "10",
          cones: "10",
          baseTareKg: "",
          lessKg: null,
          isReject: false,
          rejectNote: "",
          batchId: "batch-1",
        },
      ],
      id: "pack-a",
      revision: 1,
      updatedAt: "2026-11-20T10:00:00.000Z",
      totalBoxes: 1,
      rejectBoxes: 0,
      totalCones: 10,
      totalGrossKg: 10,
      totalLessKg: 0,
      totalNetKg: 10,
    });
    const orderRow: SqlRecord = {
      id: "order-a",
      number: 7,
      partyName: "Firm A Party",
      companyName: "Firm A",
      date: "2026-11-21",
      deletedAt: "2026-11-25T10:00:00.000Z",
      lineCount: 1,
    };
    const operationRow: SqlRecord = {
      id: "pack-a",
      kind: "packing",
      companyName: "Firm A",
      data: JSON.stringify(packing),
      deletedAt: "2026-11-25T09:00:00.000Z",
    };
    const recipeRow: SqlRecord = {
      id: "rec-shared",
      denier: "150/48",
      colorName: "Maroon",
      note: "Shared recipe",
      swatchHex: "#7a1e2e",
      deletedAt: "2026-11-25T08:00:00.000Z",
    };
    const { db, queries } = makeMockDb((query) => {
      const masterReply = emptyMasterReply(query);
      if (masterReply) return masterReply;
      const firmA = query.includes("'firm-a'");
      if (query.includes("from `orders`")) {
        if (query.includes("limit 51")) return firmA ? [orderRow] : [];
        return [firmA ? { total: 1, count: 1 } : { total: 0, count: 0 }];
      }
      if (query.includes("from `operation_records`")) {
        if (query.includes("limit 51")) return firmA ? [operationRow] : [];
        return [firmA ? { total: 1, count: 1 } : { total: 0, count: 0 }];
      }
      if (query.includes("from `color_recipes`")) {
        if (query.includes("limit 51")) return [recipeRow];
        return [{ total: 1, count: 1 }];
      }
      throw new Error(`Unexpected query: ${query}`);
    });

    const firmA = await listRecycleBinPage(
      db,
      recycleBinCriteriaSchema.parse({ company: "firm-a" }),
      scope,
      undefined,
      now,
    );
    expect(firmA.items.map((item) => item.id).sort()).toEqual([
      "order-a",
      "pack-a",
      "rec-shared",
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
      recycleBinCriteriaSchema.parse({ company: "firm-b" }),
      scope,
      undefined,
      now,
    );
    expect(firmB.items.map((item) => item.id)).toEqual(["rec-shared"]);
    expect(firmB.summary).toEqual({ count: 1, total: 1 });
  });
});

describe("legacy packing recycle descriptions", () => {
  test("uses good-only box totals instead of stale stored totals", async () => {
    const scope = "s".repeat(43);
    const now = new Date("2026-11-26T12:00:00.000Z");
    const legacyPacking = packingRecordSchema.parse({
      companyId: "company-1",
      date: "2026-11-20",
      lotNo: "LEGACY-LOT",
      colorId: null,
      colorLabel: "",
      denier: "150D/48",
      tareItems: [],
      remarks: "",
      boxes: [
        {
          key: "box-1",
          boxNo: "BOX-1",
          grossKg: "10",
          cones: "10",
          baseTareKg: "",
          lessKg: null,
          isReject: false,
          rejectNote: "",
          batchId: "batch-1",
        },
        {
          key: "box-2",
          boxNo: "BOX-2",
          grossKg: "5",
          cones: "5",
          baseTareKg: "",
          lessKg: null,
          isReject: true,
          rejectNote: "Stained",
          batchId: "batch-2",
        },
      ],
      id: "pack-legacy",
      revision: 1,
      updatedAt: "2026-11-20T10:00:00.000Z",
      totalBoxes: 2,
      rejectBoxes: 1,
      totalCones: 15,
      totalGrossKg: 15,
      totalLessKg: 0,
      totalNetKg: 15,
    });
    const { db, queries } = makeMockDb((query) => {
      const masterReply = emptyMasterReply(query);
      if (masterReply) return masterReply;
      if (query.includes("from `orders`")) {
        return query.includes("count(*)") ? [{ total: 0, count: 0 }] : [];
      }
      if (query.includes("from `color_recipes`")) {
        return query.includes("count(*)") ? [{ total: 0, count: 0 }] : [];
      }
      if (query.includes("from `operation_records`")) {
        if (query.includes("count(*)")) return [{ total: 1, count: 1 }];
        return [
          {
            id: "pack-legacy",
            kind: "packing",
            companyName: "Kataria Syntex",
            data: JSON.stringify(legacyPacking),
            deletedAt: "2026-11-25T09:00:00.000Z",
          },
        ];
      }
      throw new Error(`Unexpected query: ${query}`);
    });
    const page = await listRecycleBinPage(
      db,
      recycleBinCriteriaSchema.parse({
        company: "company-1",
        q: "10",
      }),
      scope,
      undefined,
      now,
    );
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.description).toContain(" · 10 kg");
    const opQuery = queries.find(
      (query) =>
        query.includes("from `operation_records`") &&
        !query.includes("count(*)"),
    );
    expect(opQuery).toContain("$.boxes[");
    expect(opQuery).toContain("isReject");
    expect(opQuery).toContain("case when");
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
          name: "Deleted Co",
          description: "Surat",
          deletedAt: "2026-11-25T10:00:00.000Z",
        },
      ],
      parties: [
        {
          id: "party-1",
          name: "Deleted Party",
          description: "Surat, Gujarat",
          deletedAt: "2026-11-25T09:00:00.000Z",
        },
      ],
      qualities: [
        {
          id: "quality-1",
          name: "150/48",
          description: "Master record",
          deletedAt: "2026-11-25T08:00:00.000Z",
        },
      ],
      colors: [
        {
          id: "color-1",
          name: "Maroon",
          description: "Master record",
          deletedAt: "2026-11-25T07:00:00.000Z",
        },
      ],
      tare_items: [
        {
          id: "tare-1",
          name: "Paper tube",
          description: "0.025 kg · Per cone",
          deletedAt: "2026-11-25T06:00:00.000Z",
        },
      ],
    };
    const { db, queries } = makeMockDb((query) => {
      if (query.includes("from `color_recipes`")) {
        return query.includes("count(*)") ? [{ total: 0, count: 0 }] : [];
      }
      if (query.includes("from `orders`")) {
        return query.includes("count(*)") ? [{ total: 0, count: 0 }] : [];
      }
      if (query.includes("from `operation_records`")) {
        return query.includes("count(*)") ? [{ total: 0, count: 0 }] : [];
      }
      for (const [table, rows] of Object.entries(rowsByTable)) {
        if (query.includes(`from \`${table}\``)) {
          return query.includes("count(*)") ? [{ total: 1, count: 1 }] : rows;
        }
      }
      throw new Error(`Unexpected query: ${query}`);
    });
    const page = await listRecycleBinPage(
      db,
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
