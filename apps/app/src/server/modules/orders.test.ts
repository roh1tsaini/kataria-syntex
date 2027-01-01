import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { challanRecordSchema } from "@kataria-syntex/shared/challan";
import { jobWorkRecordSchema } from "@kataria-syntex/shared/job-work-flow";
import { checkDuplicateOrders, getOrder, listOrders } from "./orders";

type Row = Record<string, string | number | null>;
type Step = { query: RegExp; rows?: Row[]; inspect?: (query: string) => void };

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
      )
        throw new Error("invalid_test_request");
      const query = body.query;
      queries.push(query);
      const step = steps[cursor++];
      if (!step) throw new Error(`Unexpected query #${cursor}: ${query}`);
      expect(query).toMatch(step.query);
      step.inspect?.(query);
      const rows = step.rows ?? [];
      const rawSelect = /^select (.+?) from /i.exec(query)?.[1] ?? "";
      const parts: string[] = [];
      let depth = 0;
      let start = 0;
      for (let i = 0; i < rawSelect.length; i++) {
        const character = rawSelect[i];
        if (character === "(") depth++;
        else if (character === ")") depth--;
        else if (depth === 0 && rawSelect.startsWith(", ", i)) {
          parts.push(rawSelect.slice(start, i));
          start = i + 2;
        }
      }
      parts.push(rawSelect.slice(start));
      const fields = parts.map((field) => {
        const trimmed = field.trim();
        const alias = /\bas\s+`([^`]+)`$/i.exec(trimmed)?.[1];
        if (alias) return alias;
        if (trimmed === "`colors`.`name`") return "color_name";
        return [...trimmed.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ?? trimmed;
      });
      return Response.json(
        {
          rows: rows.map((row) =>
            fields.map((field) =>
              row[field] == null ? null : String(row[field]),
            ),
          ),
          types: fields.map((name) => ({
            name,
            type: typeof rows[0]?.[name] === "number" ? "DOUBLE" : "VARCHAR",
          })),
          rowsAffected: 1,
        },
        { headers: { "TiDB-Session": "orders-test-session" } },
      );
    },
  });
  return {
    db: drizzle({ client }),
    queries,
    done: () => expect(cursor).toBe(steps.length),
  };
}

const timestamp = "2026-11-01T00:00:00.000Z";

function orderRow(
  id: string,
  number: number,
  status = "open",
  overrides: Partial<Row> = {},
): Row {
  return {
    id,
    company_id: "company",
    order_no: `ORD-${number}`,
    number,
    date: "2026-11-01",
    party_id: "party",
    delivery_location_id: null,
    delivery_location_address: null,
    denier: "75D",
    color_id: null,
    job_worker_id: null,
    target_kg: null,
    target_cones: null,
    notes: null,
    status,
    status_reason: null,
    status_changed_at: null,
    finished_by: null,
    revision: 1,
    sent_cones: 0,
    sent_kg: 0,
    to_send_cones: null,
    to_send_kg: null,
    pending_cones: 0,
    pending_kg: 0,
    good_cones: 0,
    good_kg: 0,
    ready_cones: 0,
    ready_kg: 0,
    rejected_cones: 0,
    rejected_open_cones: 0,
    lost_cones: 0,
    lost_kg: 0,
    delivered_cones: 0,
    delivered_kg: 0,
    weighed_sent_kg: null,
    weighed_returned_kg: null,
    counted: 1,
    has_return: 0,
    has_open_lot: 0,
    need_to_send: 1,
    need_at_worker: 0,
    need_ready: 0,
    created_by: "user",
    created_at: timestamp,
    updated_at: timestamp,
    deleted_at: null,
    ...overrides,
  };
}

describe("order lists", () => {
  test("list counts join parties only when searching words", async () => {
    const fixture = database([
      {
        query: /^select .* from `orders`/,
        rows: [{ status: "open", "count(*)": 1 }],
        inspect: (query) => {
          expect(query).toContain("left join `parties`");
          expect(query).toContain("'shree'");
        },
      },
      {
        query: /^select .* from `orders`/,
        inspect: (query) => {
          expect(query).toContain("left join `parties`");
          expect(query).toContain("'shree'");
        },
      },
    ]);
    const result = await listOrders(fixture.db, {
      companyId: "company",
      q: "shree",
    });
    expect(result.summary.totalMatching).toBe(1);
    expect(result.orders).toEqual([]);
    fixture.done();
  });

  test("list counts all statuses while applying status to rows", async () => {
    const fixture = database([
      {
        query: /^select .* from `orders`/,
        rows: [
          { status: "open", "count(*)": 2 },
          { status: "completed", "count(*)": 1 },
        ],
        inspect: (query) => {
          expect(query).not.toContain("`orders`.`status` = 'open'");
          expect(query).not.toContain("left join `parties`");
        },
      },
      {
        query: /^select .* from `orders`/,
        inspect: (query) => {
          expect(query).toContain("`orders`.`status` = 'open'");
          expect(query).toContain("left join `parties`");
        },
      },
    ]);
    const result = await listOrders(fixture.db, {
      companyId: "company",
      status: "open",
    });
    expect(result.summary).toEqual({
      openCount: 2,
      completedCount: 1,
      cancelledCount: 0,
      totalMatching: 2,
    });
    expect(result.orders).toEqual([]);
    fixture.done();
  });
});

describe("order date range", () => {
  const range = { first: "2026-04-01", last: "2026-04-30" };
  const bounded = (query: string) => {
    expect(query).toContain("`orders`.`date` >= '2026-04-01'");
    expect(query).toContain("`orders`.`date` <= '2026-04-30'");
  };
  const step: Step = { query: /^select .* from `orders`/, inspect: bounded };

  test("bounds the counts, the rows and the cursor pages", async () => {
    const fixture = database([step, step, step, step]);
    await listOrders(fixture.db, { companyId: "company", ...range });
    await listOrders(fixture.db, {
      companyId: "company",
      ...range,
      beforeDate: "2026-04-15",
      beforeId: "order",
    });
    fixture.done();
  });
});

describe("order reads", () => {
  test.each([50, 51])(
    "paginates %i rows at the fiftieth order without extra hydration reads",
    async (count) => {
      const rows = Array.from({ length: count }, (_, index) =>
        orderRow(`order-${String(index).padStart(2, "0")}`, index + 1),
      );
      const fixture = database([
        {
          query: /^select .* from `orders`/,
          rows: [{ status: "open", "count(*)": count }],
        },
        {
          query: /^select .* from `orders`/,
          rows,
          inspect: (query) => expect(query).toMatch(/limit 51$/),
        },
      ]);
      const result = await listOrders(fixture.db, { companyId: "company" });
      expect(result.orders).toHaveLength(50);
      expect(result.nextCursor).toEqual(
        count === 51 ? { date: "2026-11-01", id: "order-49" } : null,
      );
      fixture.done();
    },
  );

  test("duplicate check includes open orders only and excludes the requested order", async () => {
    const fixture = database([
      {
        query: /^select .* from `orders`/,
        rows: [
          {
            id: "open-1",
            order_no: "ORD-1",
            date: "2026-11-01",
            denier: "75D",
            color_id: null,
            name: null,
            status: "open",
          },
          {
            id: "excluded",
            order_no: "ORD-3",
            date: "2026-11-01",
            denier: "75D",
            color_id: null,
            name: null,
            status: "open",
          },
        ],
        inspect: (query) =>
          expect(query).toContain("`orders`.`status` = 'open'"),
      },
    ]);
    const result = await checkDuplicateOrders(fixture.db, {
      companyId: "company",
      partyId: "party",
      date: "2026-11-01",
      exclude: "excluded",
    });
    expect(result).toEqual([
      {
        orderId: "open-1",
        orderNo: "ORD-1",
        date: "2026-11-01",
        denier: "75D",
        colorId: null,
        colorName: null,
        status: "open",
      },
    ]);
    fixture.done();
  });

  test("paginates backward through a party sort", async () => {
    const prevFixture = database([
      {
        query: /^select .* from `orders`/,
        rows: [{ status: "open", "count(*)": 3 }],
      },
      {
        query: /^select .* from `orders`/,
        rows: [
          { ...orderRow("ord-b", 2), name: "Beta" },
          { ...orderRow("ord-a", 1), name: "Alpha" },
        ],
        inspect: (query) => {
          expect(query).toContain(
            "lower(coalesce(`parties`.`name`, 'Unknown party')) < 'gamma'",
          );
          expect(query).toContain(
            "order by lower(coalesce(`parties`.`name`, 'Unknown party')) desc",
          );
        },
      },
    ]);
    const prevPage = await listOrders(prevFixture.db, {
      companyId: "company",
      sort: "party",
      direction: "asc",
      beforeDate: "2026-11-01",
      beforeId: "ord-c",
      beforeValue: "gamma",
      edge: "prev",
    });
    expect(prevPage.orders.map((item) => item.id)).toEqual(["ord-a", "ord-b"]);
    expect(prevPage.prevCursor).toBeNull();
    expect(prevPage.nextCursor).toEqual({
      date: "2026-11-01",
      id: "ord-b",
      value: "beta",
    });
    prevFixture.done();
  });

  test("order detail links job_work and delivery challans once each and reads stored progress", async () => {
    const jwTimestamp = "2026-12-20T09:00:00.000Z";
    const jw = jobWorkRecordSchema.parse({
      companyId: "company",
      date: "2026-12-18",
      jobWorkerId: "worker-1",
      jobWorkerName: "Surat Dye Works",
      deliveryLocationId: null,
      deliveryLocationLabel: "",
      remarks: "",
      makeChallan: true,
      tareItems: [],
      typeId: "job_work",
      typeName: "Job Work Challan",
      lots: [
        {
          key: "lot-k1",
          id: "lot-1",
          lotNo: "101",
          denier: "150/48",
          colorId: null,
          colorLabel: "",
          allocations: [
            {
              orderId: "order",
              orderNo: "ORD-1",
              partyName: "Party",
              cones: 60,
            },
          ],
          redyeOf: [],
          isRedye: false,
          sentCones: 60,
          sentKg: 60,
          boxes: [
            {
              key: "b1",
              boxNo: "1",
              cones: "30",
              grossKg: "32",
              packingTareKg: "2",
              skipTareIds: [],
              packType: "box",
            },
          ],
        },
      ],
      id: "jw-1",
      revision: 1,
      updatedAt: jwTimestamp,
      challanNo: "JW1-1",
      financialYear: "FY 2026-27",
      reason: "",
      totalLots: 1,
      totalBoxes: 1,
      totalCones: 30,
      totalGrossKg: 32,
      totalLessKg: 2,
      totalNetKg: 30,
    });
    const challan = challanRecordSchema.parse({
      companyId: "company",
      challanType: "delivery",
      typeId: "delivery",
      typeName: "Delivery Challan",
      date: "2026-12-20",
      partyId: "party",
      partyName: "Party",
      deliveryLocationId: null,
      deliveryLocationLabel: "",
      tareItems: [],
      remarks: "",
      rows: [
        {
          key: "r1",
          boxNo: "1",
          lotNo: "101",
          denier: "150/48",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "30",
          grossKg: "31",
          packingTareKg: "1",
          skipTareIds: [],
          packType: "box",
          orderId: "order",
          lotId: "lot-1",
        },
      ],
      id: "ch-1",
      revision: 1,
      updatedAt: jwTimestamp,
      challanNo: "DC1-1",
      financialYear: "FY 2026-27",
      reason: "",
      finishOrderIds: [],
      totalRows: 1,
      totalBags: 1,
      totalCones: 30,
      totalGrossKg: 31,
      totalLessKg: 1,
      totalNetKg: 30,
    });
    const db = database([
      {
        query: /^select .* from `orders`/,
        rows: [
          orderRow("order", 1, "open", {
            denier: "150/48",
            target_kg: 100,
            target_cones: 100,
            sent_cones: 60,
            sent_kg: 60,
            to_send_cones: 40,
            to_send_kg: 40,
            good_cones: 60,
            good_kg: 59,
            delivered_cones: 30,
            delivered_kg: 30,
            ready_cones: 30,
            ready_kg: 29,
            has_return: 1,
            name: "Party",
          }),
        ],
      },
      {
        query:
          /^select .* from `job_work_lot_orders` inner join `job_work_lots`/,
        rows: [{ record_id: "jw-1" }, { record_id: "jw-1" }],
      },
      {
        query: /^select .* from `delivery_lines`/,
        rows: [{ record_id: "ch-1" }, { record_id: "ch-1" }],
      },
      {
        query: /^select .* from `operation_records`/,
        rows: [
          { id: "jw-1", kind: "job_work", data: JSON.stringify(jw) },
          { id: "ch-1", kind: "challan", data: JSON.stringify(challan) },
        ],
      },
    ]);
    const result = await getOrder(db.db, "order", "company");
    expect(result.linkedRecords?.map((item) => [item.kind, item.id])).toEqual([
      ["challan", "ch-1"],
      ["job_work", "jw-1"],
    ]);
    expect(result.order.progress).toMatchObject({
      orderedKg: 100,
      orderedCones: 100,
      sentKg: 60,
      sentCones: 60,
      goodKg: 59,
      goodCones: 60,
      deliveredKg: 30,
      deliveredCones: 30,
    });
    db.done();
  });
});
