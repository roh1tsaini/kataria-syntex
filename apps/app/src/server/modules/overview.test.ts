import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { overviewCriteriaSchema } from "@kataria-syntex/shared/overview";
import {
  jobWorkReceiveRecordSchema,
  jobWorkSendRecordSchema,
  packingRecordSchema,
} from "@kataria-syntex/shared/packing-challan";
import { readOverview } from "./overview";

type SqlRecord = Record<string, string | number | null>;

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
      const rawSelect =
        /^select (?:distinct )?(.+?) from /is.exec(queryText)?.[1] ?? "";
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
      const isPackingSummary = queryText.includes("WITH RECURSIVE box_indexes");
      const isOpSummary =
        !isPackingSummary &&
        queryText.includes("from `operation_records`") &&
        queryText.includes("count(*)");
      const isAvailableSummary =
        isOpSummary && queryText.includes("inner join `packing_box_links`");
      const isSimpleCount =
        queryText.includes("count(*)") && !isOpSummary && !isPackingSummary;
      const fields = isPackingSummary
        ? [
            "record_count",
            "total_boxes",
            "total_gross_kg",
            "total_less_kg",
            "total_net_kg",
            "total_cones",
            "reject_boxes",
            "reject_net_kg",
          ]
        : isAvailableSummary
          ? ["available_boxes", "available_kg"]
          : isOpSummary
            ? ["count", "boxesCount", "netKg"]
            : isSimpleCount
              ? ["count"]
              : fieldList.map(
                  (field) =>
                    [...field.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ??
                    field.trim(),
                );
      return Response.json(
        {
          rows: rows.map((row) =>
            fields.map((field) => {
              const camel = field.replace(/_([a-z])/g, (_, ch: string) =>
                ch.toUpperCase(),
              );
              const value =
                row[field] ??
                row[camel] ??
                (fields.length === 1 ? Object.values(row)[0] : undefined);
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
        { headers: { "TiDB-Session": "overview-test-session" } },
      );
    },
  });
  return { db: drizzle({ client }), queries };
}

const timestamp = "2026-12-01T00:00:00.000Z";

function sendFixture(
  id: string,
  overrides: Record<string, unknown> = {},
): SqlRecord {
  const record = jobWorkSendRecordSchema.parse({
    companyId: "c1",
    date: "2026-12-01",
    jobWorkerId: "worker-1",
    jobWorkerName: "Shree Dyers",
    rows: [
      {
        key: "row-1",
        sourceBatchId: null,
        boxNo: "B-1",
        lotNo: "L1",
        denier: "100D",
        colorId: null,
        colorLabel: "",
        bags: "1",
        cones: "10",
        grossKg: "20",
        lessKg: "0",
      },
    ],
    id,
    revision: 1,
    updatedAt: timestamp,
    sendNo: `JW-${id}`,
    reason: "",
    totalRows: 1,
    totalBags: 1,
    totalCones: 10,
    totalGrossKg: 20,
    totalLessKg: 0,
    totalNetKg: 20,
    ...overrides,
  });
  return {
    id: record.id,
    kind: "job_work_send",
    company_id: "c1",
    date: record.date,
    data: JSON.stringify(record),
    updated_at: timestamp,
    deleted_at: null,
  };
}

function receiveFixture(
  id: string,
  sendIds: string[],
  overrides: Record<string, unknown> = {},
): SqlRecord {
  const record = jobWorkReceiveRecordSchema.parse({
    companyId: "c1",
    date: "2026-12-02",
    jobWorkerId: "worker-1",
    jobWorkerName: "Shree Dyers",
    sendLinks: sendIds.map((sendId) => ({ sendId })),
    rows: [
      {
        key: "row-1",
        unit: "kg",
        boxNo: "B-2",
        lotNo: "L1",
        denier: "100D",
        colorId: null,
        colorLabel: "",
        bags: "1",
        cones: "10",
        gross: "20",
        manualLess: false,
        less: "",
        isReject: false,
        rejectNote: "",
      },
    ],
    id,
    revision: 1,
    updatedAt: timestamp,
    receiveNo: `JWR-${id}`,
    reason: "",
    totalRows: 1,
    totalBags: 1,
    totalCones: 10,
    totalGoodKg: 20,
    totalRejectKg: 0,
    totalGrossKg: 20,
    totalLessKg: 0,
    totalNetKg: 20,
    ...overrides,
  });
  return {
    id: record.id,
    kind: "job_work_receive",
    company_id: "c1",
    date: record.date,
    data: JSON.stringify(record),
    updated_at: timestamp,
    deleted_at: null,
  };
}

/** Distinguishes the job-work lane reads from the packing and challan lanes. */
function jobWorkLaneHandler(
  sends: SqlRecord[],
  receives: SqlRecord[],
  extra?: (query: string) => SqlRecord[] | undefined,
) {
  return (query: string): SqlRecord[] => {
    // Full-row send read: the select lists every operation_records column.
    if (
      query.includes("`operation_records`.`kind` = 'job_work_send'") &&
      query.startsWith("select `id`") &&
      !query.includes("count(*)")
    )
      return sends;
    // Receive read for the split: selects only the data payload.
    if (
      query.includes("`operation_records`.`kind` = 'job_work_receive'") &&
      query.startsWith("select `data`") &&
      !query.includes("count(*)") &&
      !query.includes("packing_box_links")
    )
      return receives.map((r) => ({ data: r.data }));
    if (query.includes("from `job_workers`"))
      return [{ party_id: "worker-1", alert_days: 7 }];
    if (extra) {
      const rows = extra(query);
      if (rows) return rows;
    }
    throw new Error(`Unexpected query: ${query}`);
  };
}

describe("readOverview", () => {
  test("reads every lane for any signed-in user", async () => {
    const scope = "s".repeat(43);
    const { db, queries } = makeMockDb((query) => {
      if (query.includes("from `orders`")) return [];
      if (query.includes("from `job_workers`")) return [];
      if (query.includes("WITH RECURSIVE box_indexes"))
        return [
          {
            record_count: 0,
            total_boxes: 0,
            total_gross_kg: 0,
            total_less_kg: 0,
            total_net_kg: 0,
            total_cones: 0,
            reject_boxes: 0,
            reject_net_kg: 0,
          },
        ];
      if (
        query.includes("from `operation_records`") &&
        query.includes("count(*)")
      )
        return [{ count: 0, boxesCount: 0, netKg: 0 }];
      if (query.includes("from `operation_records`")) return [];
      throw new Error(`Unexpected query: ${query}`);
    });

    const result = await readOverview(
      db,
      overviewCriteriaSchema.parse({ company: "c1", q: "surat" }),
      scope,
    );
    expect("allowed" in result && result.allowed).toEqual({
      orders: true,
      job_work: true,
      packing: true,
      challans: true,
    });
    expect("orders" in result && result.orders).not.toBeNull();
    expect("challans" in result && result.challans).not.toBeNull();
    expect(queries.some((q) => q.includes("from `orders`"))).toBe(true);
    const challanQueries = queries.filter((q) =>
      q.includes("`operation_records`.`kind` = 'challan'"),
    );
    expect(challanQueries.length).toBeGreaterThan(0);
    expect(challanQueries.every((q) => q.includes("= 'delivery'"))).toBe(true);
    expect(queries.some((q) => q.includes("limit 21"))).toBe(true);

    const lane = await readOverview(
      db,
      overviewCriteriaSchema.parse({ company: "c1", lane: "orders" }),
      scope,
    );
    expect(lane).toMatchObject({ lane: "orders", count: 0 });
  });

  test("the job work lane counts only sends still pending after the exact receive split", async () => {
    const scope = "s".repeat(43);
    // Two sends share one receive of 20 kg. The split credits the first send
    // whole and leaves the second pending, so only one send counts.
    const sends = [
      sendFixture("send-1", { date: "2099-12-01" }),
      sendFixture("send-2", { date: "2099-12-03" }),
    ];
    const receives = [receiveFixture("recv-1", ["send-1", "send-2"])];
    const { db } = makeMockDb(jobWorkLaneHandler(sends, receives));

    const result = await readOverview(
      db,
      overviewCriteriaSchema.parse({ company: "c1", lane: "job_work" }),
      scope,
    );
    expect(result).toMatchObject({
      lane: "job_work",
      count: 1,
      job_work: {
        records: [
          expect.objectContaining({
            id: "send-2",
            pendingStatus: "open",
            pendingKg: 20,
          }),
        ],
        nextCursor: null,
        prevCursor: null,
      },
    });
  });

  test("a receive shared by two sends is never credited whole to both", async () => {
    const scope = "s".repeat(43);
    // One receive of 20 kg links two sends of 20 kg each. The split gives the
    // first send 20 kg (completed) and the second 0 kg (still open).
    const sends = [
      sendFixture("send-a", { date: "2099-12-01" }),
      sendFixture("send-b", { date: "2099-12-02" }),
    ];
    const receives = [receiveFixture("recv-shared", ["send-a", "send-b"])];
    const { db } = makeMockDb(jobWorkLaneHandler(sends, receives));

    const result = await readOverview(
      db,
      overviewCriteriaSchema.parse({ company: "c1", lane: "job_work" }),
      scope,
    );
    // Only send-b is still pending; send-a absorbed the whole receive.
    expect(result).toMatchObject({
      lane: "job_work",
      count: 1,
      job_work: {
        records: [expect.objectContaining({ id: "send-b" })],
      },
    });
  });

  test("the home response fills the job work summary beside stock lanes", async () => {
    const scope = "s".repeat(43);
    const sends = [
      sendFixture("send-1", { date: "2026-12-01" }),
      sendFixture("send-2", { date: "2099-12-03" }),
    ];
    // Receive fully covers send-1 only; send-2 stays pending at 20 kg.
    const receives = [receiveFixture("recv-1", ["send-1"])];
    const { db } = makeMockDb(
      jobWorkLaneHandler(sends, receives, (query) => {
        if (query.includes("from `orders`")) return [];
        if (query.includes("WITH RECURSIVE box_indexes"))
          return [
            {
              record_count: 2,
              total_boxes: 5,
              total_gross_kg: 42.5,
              total_less_kg: 0,
              total_net_kg: 42.5,
              total_cones: 0,
              reject_boxes: 0,
              reject_net_kg: 0,
            },
          ];
        if (query.includes("count(*)")) {
          if (query.includes("inner join `packing_box_links`"))
            return [{ availableBoxes: 4, availableKg: 30.5 }];
          if (query.includes("`operation_records`.`kind` = 'challan'"))
            return [{ count: 1, boxesCount: 0, netKg: 18.25 }];
        }
        if (
          query.includes("from `operation_records`") &&
          !query.includes("`operation_records`.`kind` = 'job_work_send'") &&
          !query.includes("`operation_records`.`kind` = 'job_work_receive'")
        )
          return [];
        return undefined;
      }),
    );

    const result = await readOverview(
      db,
      overviewCriteriaSchema.parse({ company: "c1" }),
      scope,
    );
    expect(result).toMatchObject({
      allowed: {
        orders: true,
        job_work: true,
        packing: true,
        challans: true,
      },
      summary: {
        ordersCount: 0,
        jobWorkCount: 1,
        jobWorkPendingKg: 20,
        jobWorkOverdueCount: 0,
        packingCount: 2,
        packingBoxesCount: 5,
        packingNetKg: 42.5,
        packingAvailableBoxesCount: 4,
        packingAvailableNetKg: 30.5,
        challansCount: 1,
        challansNetKg: 18.25,
      },
    });
  });

  test("packing availability excludes custom challans and reads box rows for totals", async () => {
    const scope = "s".repeat(43);
    const { db, queries } = makeMockDb((query) => {
      if (query.includes("WITH RECURSIVE box_indexes"))
        return [
          {
            record_count: 0,
            total_boxes: 0,
            total_gross_kg: 0,
            total_less_kg: 0,
            total_net_kg: 0,
            total_cones: 0,
            reject_boxes: 0,
            reject_net_kg: 0,
          },
        ];
      if (
        query.includes("inner join `packing_box_links`") &&
        query.includes("count(*)")
      )
        return [{ availableBoxes: 0, availableKg: 0 }];
      if (query.includes("from `operation_records`")) return [];
      throw new Error(`Unexpected query: ${query}`);
    });
    const result = await readOverview(
      db,
      overviewCriteriaSchema.parse({ company: "c1", lane: "packing" }),
      scope,
    );
    expect(result).toMatchObject({ lane: "packing", count: 0 });
    const summaryQuery = queries.find((query) =>
      query.includes("WITH RECURSIVE box_indexes"),
    );
    expect(summaryQuery).toBeDefined();
    expect(summaryQuery).toContain("$.boxes[");
    expect(summaryQuery).toContain("isReject");
    expect(summaryQuery).not.toContain("$.totalBoxes");
    expect(summaryQuery).not.toContain("$.totalNetKg");
    const boxQueries = queries.filter((query) =>
      query.includes("alloc_record"),
    );
    expect(boxQueries.length).toBeGreaterThan(0);
    expect(boxQueries.every((query) => query.includes("<> 'custom'"))).toBe(
      true,
    );
  });

  test("packing lane returns good-only totals from box rows over stale stored totals", async () => {
    const scope = "s".repeat(43);
    const stored = packingRecordSchema.parse({
      companyId: "c1",
      date: "2026-12-01",
      lotNo: "L1",
      colorId: null,
      colorLabel: "",
      denier: "100D",
      tubeTareId: null,
      tubeTareLabel: "None (0 g)",
      tubeGrams: 0,
      boxTareId: null,
      boxTareLabel: "None (0 g)",
      boxGrams: 0,
      remarks: "",
      boxes: [
        {
          key: "box-1",
          boxNo: "B-1",
          unit: "kg",
          gross: "20",
          cones: "10",
          manualLess: false,
          less: "",
          isReject: false,
          rejectNote: "",
          batchId: "batch-1",
        },
        {
          key: "box-2",
          boxNo: "B-2",
          unit: "kg",
          gross: "5",
          cones: "2",
          manualLess: false,
          less: "",
          isReject: true,
          rejectNote: "Off shade",
          batchId: "batch-2",
        },
      ],
      id: "pack-1",
      revision: 1,
      updatedAt: timestamp,
      totalBoxes: 2,
      rejectBoxes: 1,
      totalCones: 12,
      totalGrossKg: 25,
      totalLessKg: 0,
      totalNetKg: 25,
    });
    const summary = {
      record_count: 1,
      total_boxes: 1,
      total_gross_kg: 20,
      total_less_kg: 0,
      total_net_kg: 20,
      total_cones: 10,
      reject_boxes: 1,
      reject_net_kg: 5,
    };
    const { db } = makeMockDb((query) => {
      if (query.includes("WITH RECURSIVE box_indexes")) return [summary];
      if (
        query.includes("inner join `packing_box_links`") &&
        query.includes("count(*)")
      )
        return [{ availableBoxes: 0, availableKg: 0 }];
      if (query.includes("from `operation_records`"))
        return [
          {
            id: stored.id,
            kind: "packing",
            company_id: "c1",
            date: stored.date,
            data: JSON.stringify(stored),
            updated_at: timestamp,
            deleted_at: null,
          },
        ];
      throw new Error(`Unexpected query: ${query}`);
    });
    const result = await readOverview(
      db,
      overviewCriteriaSchema.parse({ company: "c1", lane: "packing" }),
      scope,
    );
    expect(result).toMatchObject({
      lane: "packing",
      count: 1,
      packing: {
        records: [
          expect.objectContaining({
            id: "pack-1",
            totalBoxes: 1,
            rejectBoxes: 1,
            rejectNetKg: 5,
            totalCones: 10,
            totalGrossKg: 20,
            totalLessKg: 0,
            totalNetKg: 20,
          }),
        ],
      },
    });
  });

  test("orders lane carries live progress with dispatched weight", async () => {
    const scope = "s".repeat(43);
    const orderRow = {
      id: "order-1",
      companyId: "c1",
      number: 1,
      date: "2026-12-01",
      dueDate: null,
      partyId: "party-1",
      partyName: "Customer",
      deliveryLocationId: null,
      deliveryLocationName: null,
      deliveryLocationAddress: null,
      notes: null,
      status: "open",
      statusReason: null,
      statusChangedAt: null,
      revision: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    const lineRow = {
      id: "line-1",
      orderId: "order-1",
      position: 0,
      denier: "100D",
      colorId: null,
      colorName: null,
      targetKg: 100,
      targetCones: 10,
      notes: null,
      status: "open",
      statusReason: null,
      statusChangedAt: null,
    };
    const challan = {
      companyId: "c1",
      challanType: "delivery",
      seriesCode: "DC1",
      customHeading: "",
      date: "2026-12-02",
      partyId: "party-1",
      partyName: "Customer",
      orderId: "order-1",
      orderNo: "ORD-1",
      deliveryLocationId: null,
      deliveryLocationLabel: "",
      remarks: "",
      rows: [
        {
          key: "row-1",
          sourceBatchId: null,
          boxNo: "",
          lotNo: "L1",
          denier: "100D",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "5",
          grossKg: "30",
          lessKg: "0",
        },
      ],
      id: "challan-1",
      revision: 1,
      updatedAt: timestamp,
      challanNo: "DC1-1",
      financialYear: "FY 2026-27",
      reason: "",
      totalRows: 1,
      totalBags: 1,
      totalCones: 5,
      totalGrossKg: 30,
      totalLessKg: 0,
      totalNetKg: 30,
    };
    const { db } = makeMockDb((query) => {
      if (query.includes("from `orders`")) {
        if (query.includes("count(*)")) return [{ count: 1 }];
        return [orderRow];
      }
      if (query.includes("from `order_lines`")) return [lineRow];
      if (query.includes("from `operation_records`")) {
        return [
          {
            id: "challan-1",
            kind: "challan",
            orderId: "order-1",
            data: JSON.stringify(challan),
          },
        ];
      }
      throw new Error(`Unexpected query: ${query}`);
    });
    const result = await readOverview(
      db,
      overviewCriteriaSchema.parse({ company: "c1", lane: "orders" }),
      scope,
    );
    expect(result).toMatchObject({
      lane: "orders",
      count: 1,
      orders: {
        items: [
          expect.objectContaining({
            id: "order-1",
            progress: expect.objectContaining({
              orderedKg: 100,
              orderedCones: 10,
              dispatchedKg: 30,
              dispatchedCones: 5,
            }),
          }),
        ],
      },
    });
  });
});
