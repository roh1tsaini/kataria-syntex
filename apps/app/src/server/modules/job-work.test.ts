import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import {
  challanRecordSchema,
  challanSaveSchema,
  jobWorkReceiveRecordSchema,
  jobWorkReceiveSaveSchema,
  jobWorkSendRecordSchema,
  jobWorkSendSaveSchema,
  packingRecordSchema,
  packingSaveSchema,
} from "@kataria-syntex/shared/packing-challan";
import type {
  ChallanRecord,
  JobWorkReceiveRecord,
  JobWorkSendRecord,
  PackingRecord,
} from "@kataria-syntex/shared/packing-challan";
import {
  applyOperationStock,
  operationStock,
  packingBoxStatuses,
} from "./operation-stock";
import {
  buildChallanRecord,
  buildJobWorkReceiveRecord,
  buildJobWorkSendRecord,
  buildPackingRecord,
  stockNeeds,
} from "./operation-register-rules";
import {
  allocateReceiveCredits,
  assertPackingFitsReceive,
  assertSendEditSafe,
  closeJobWorkSend,
  closeSends,
  hydrateJobWorkReceives,
  hydrateJobWorkSends,
  jobWorkSendProgress,
  listReceiveStock,
  validateSendLinks,
} from "./job-work";
import {
  changeOperationDeletion,
  listChallanSeriesSettings,
  previewNextJobWorkSendNumber,
  restoreOperationVersion,
  saveOperationRecord,
} from "./operation-records";
import { fixtureAuth } from "../db/auth-fixture";

type Row = Record<string, string | number | null>;

const company = "company";
const at = "2026-11-26T09:00:00.000Z";

/**
 * Answers reads from table fixtures by SQL shape. Joined columns are read from
 * the same fixture row, so a test names the joined fields it expects to see.
 */
function selectedFields(query: string): string[] {
  const start = /^select /i.exec(query)?.[0].length ?? 0;
  const fields: string[] = [];
  let depth = 0;
  let field = "";
  for (let index = start; index < query.length; index++) {
    const character = query[index] ?? "";
    if (depth === 0 && query.slice(index, index + 6).toLowerCase() === " from ")
      break;
    if (character === "(") depth++;
    if (character === ")") depth--;
    if (depth === 0 && character === ",") {
      fields.push(field.trim());
      field = "";
      continue;
    }
    field += character;
  }
  fields.push(field.trim());
  return fields.map(
    (text) =>
      / as `([^`]+)`$/i.exec(text)?.[1] ??
      [...text.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ??
      text,
  );
}

function database(tables: Record<string, Row[]>) {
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
        throw new Error("bad_request");
      const query = body.query;
      queries.push(query);
      const table = /\bfrom `([^`]+)`/i.exec(query)?.[1];
      const fields = selectedFields(query);
      const selected = tables[table ?? ""] ?? [];
      return Response.json(
        {
          rows: selected.map((row) =>
            fields.map((field) =>
              row[field] == null ? null : String(row[field]),
            ),
          ),
          types: fields.map((name) => ({
            name,
            type:
              typeof selected[0]?.[name] === "number" ? "DOUBLE" : "VARCHAR",
          })),
          rowsAffected: 1,
        },
        { headers: { "TiDB-Session": "job-work-test-session" } },
      );
    },
  });
  return { db: drizzle({ client }), queries };
}

/**
 * Answers reads from table fixtures like `database`, but applies the
 * active-only deleted_at predicate and single-row id equality filters so a
 * binned or unknown master can be told apart from a live one.
 */
function referenceDatabase(tables: Record<string, Row[]>) {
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
        throw new Error("bad_request");
      const query = body.query;
      queries.push(query);
      const table = /\bfrom `([^`]+)`/i.exec(query)?.[1] ?? "";
      const fields = selectedFields(query);
      let selected = tables[table] ?? [];
      if (table && query.includes(`\`${table}\`.\`deleted_at\` is null`)) {
        selected = selected.filter((row) => row.deleted_at == null);
      }
      if (table) {
        const idMatch = new RegExp(
          `\`${table}\`\\.\`id\` = '((?:[^']|'')*)'`,
        ).exec(query);
        if (idMatch) {
          const id = (idMatch[1] ?? "").replace(/''/g, "'");
          selected = selected.filter((row) => row.id === id);
        }
      }
      return Response.json(
        {
          rows: selected.map((row) =>
            fields.map((field) => {
              const value = row[field];
              return value == null ? null : String(value);
            }),
          ),
          types: fields.map((name) => ({
            name,
            type:
              typeof selected[0]?.[name] === "number" ? "DOUBLE" : "VARCHAR",
          })),
          rowsAffected: 1,
        },
        { headers: { "TiDB-Session": "job-work-test-session" } },
      );
    },
  });
  return { db: drizzle({ client }), queries };
}

const box = (overrides: Row = {}): Row => ({
  id: "b1",
  company_id: company,
  owner_id: company,
  owner_type: "company",
  holder_id: company,
  holder_type: "factory",
  stage: "packed",
  lot_no: "LOT-1",
  color_id: null,
  denier: "150D/48",
  kg: 10,
  allocated_kg: 0,
  cones: 10,
  quantity_review_required: 0,
  all_material_moved: 0,
  stock_revision: 1,
  created_at: at,
  updated_at: at,
  deleted_at: null,
  ...overrides,
});

function send(overrides: Partial<JobWorkSendRecord> = {}): JobWorkSendRecord {
  const fields = jobWorkSendSaveSchema.parse({
    revision: null,
    reason: "",
    fields: {
      companyId: company,
      date: "2026-11-26",
      jobWorkerId: "worker-1",
      jobWorkerName: "Rainbow Dyeing",
      rows: [
        {
          key: "row-1",
          sourceBatchId: null,
          boxNo: "",
          lotNo: "LOT-1",
          denier: "150D/48",
          colorId: null,
          colorLabel: "",
          bags: "2",
          cones: "10",
          grossKg: "10",
          lessKg: "0",
        },
      ],
    },
  }).fields;
  return jobWorkSendRecordSchema.parse({
    ...fields,
    id: "send-1",
    sendNo: "JW1-1",
    financialYear: "FY 2026-27",
    reason: "",
    totalRows: 1,
    totalBags: 2,
    totalCones: 10,
    totalGrossKg: 10,
    totalLessKg: 0,
    totalNetKg: 10,
    revision: 1,
    updatedAt: at,
    ...overrides,
  });
}

function receive(
  overrides: Partial<JobWorkReceiveRecord> = {},
): JobWorkReceiveRecord {
  const fields = jobWorkReceiveSaveSchema.parse({
    revision: null,
    reason: "",
    fields: {
      companyId: company,
      date: "2026-11-26",
      jobWorkerId: "worker-1",
      jobWorkerName: "Rainbow Dyeing",
      rows: [
        {
          key: "row-1",
          boxNo: "",
          lotNo: "LOT-1",
          denier: "150D/48",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "5",
          grossKg: "8",
          baseTareKg: "",
          lessKg: null,
          isReject: false,
          rejectNote: "",
        },
        {
          key: "row-2",
          boxNo: "",
          lotNo: "LOT-1",
          denier: "150D/48",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "2",
          grossKg: "2",
          baseTareKg: "",
          lessKg: null,
          isReject: true,
          rejectNote: "Shade off",
        },
      ],
    },
  }).fields;
  return jobWorkReceiveRecordSchema.parse({
    ...fields,
    id: "receive-1",
    receiveNo: "JWR-1",
    financialYear: "FY 2026-27",
    reason: "",
    rows: fields.rows.map((row, index) => ({
      ...row,
      batchId: null,
      boxNo: `BOX-${index + 1}`,
    })),
    totalRows: 2,
    totalBags: 2,
    totalCones: 7,
    totalGoodKg: 8,
    totalRejectKg: 2,
    totalGrossKg: 10,
    totalLessKg: 0,
    totalNetKg: 10,
    revision: 1,
    updatedAt: at,
    ...overrides,
  });
}

function challan(
  type: "delivery" | "custom",
  overrides: Partial<ChallanRecord> = {},
): ChallanRecord {
  return challanRecordSchema.parse({
    id: `challan-${type}`,
    companyId: company,
    challanType: type,
    seriesCode: type === "delivery" ? "DC1" : "CH1",
    customHeading: type === "custom" ? "Job work finish" : "",
    date: "2026-11-26",
    partyId: "party-1",
    partyName: "Mehta Textiles",
    deliveryLocationId: null,
    deliveryLocationLabel: "",
    remarks: "",
    orderId: null,
    orderNo: "",
    rows: [
      {
        key: "row-1",
        sourceBatchId: "b1",
        boxNo: "BOX-1",
        lotNo: "LOT-1",
        denier: "150D/48",
        colorId: null,
        colorLabel: "",
        bags: "",
        cones: "10",
        grossKg: "10",
        lessKg: "0",
      },
    ],
    challanNo: `${type === "delivery" ? "DC1" : "CH1"}-1`,
    financialYear: "FY 2026-27",
    reason: "",
    totalRows: 1,
    totalBags: 0,
    totalCones: 10,
    totalGrossKg: 10,
    totalLessKg: 0,
    totalNetKg: 10,
    revision: 1,
    updatedAt: at,
    ...overrides,
  });
}

function packing(overrides: Partial<PackingRecord> = {}): PackingRecord {
  return packingRecordSchema.parse({
    companyId: company,
    date: "2026-11-26",
    lotNo: "LOT-1",
    colorId: null,
    colorLabel: "",
    denier: "150D/48",
    customerId: null,
    customerName: "",
    orderId: "order-1",
    orderNo: "ORD-1",
    sourceReceiveId: "receive-1",
    sourceReceiveNo: "JWR-1",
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
        batchId: "b1",
      },
    ],
    id: "pack-1",
    updatedAt: at,
    revision: 1,
    totalBoxes: 1,
    rejectBoxes: 0,
    totalCones: 10,
    totalGrossKg: 10,
    totalLessKg: 0,
    totalNetKg: 10,
    ...overrides,
  });
}

function link(overrides: Row = {}): Row {
  return {
    batch_id: "b1",
    packing_id: "pack-1",
    box_no: "BOX-1",
    gross_kg: 10,
    less_kg: 0,
    cones: 10,
    ...overrides,
  };
}

describe("unified packing pool", () => {
  test("offers Packing and already-packed receive boxes, minus boxes held elsewhere", async () => {
    const data = database({
      batches: [
        box({
          id: "b1",
          allocated_kg: 10,
          source_record_id: "pack-1",
          kind: "packing",
          order_id: "order-1",
          order_no: "ORD-1",
          customer_id: "customer-1",
        }),
        box({
          id: "b2",
          allocated_kg: 10,
          source_record_id: "receive-1",
          kind: "job_work_receive",
          order_id: "order-2",
          order_no: "ORD-2",
          customer_id: null,
        }),
      ],
      packing_box_links: [
        link(),
        link({ batch_id: "b2", packing_id: "receive-1", box_no: "BOX-2" }),
      ],
      operation_batch_allocations: [
        {
          batch_id: "b1",
          id: "challan-1",
          kind: "challan",
          data: JSON.stringify({ challanNo: "DC1-1" }),
        },
        {
          batch_id: "b2",
          id: "send-1",
          kind: "job_work_send",
          data: JSON.stringify({ sendNo: "JW1-1" }),
        },
      ],
    });

    const kept = await operationStock(data.db, company, "challan-1");
    expect(kept.map((row) => row.id)).toEqual(["b1"]);
    expect(kept[0]).toMatchObject({
      sourceKind: "packing",
      sourceRecordId: "pack-1",
      orderNo: "ORD-1",
      customerId: "customer-1",
      availableKg: 10,
    });

    expect(await operationStock(data.db, company)).toEqual([]);
  });

  test("box statuses name the holding send and keep rejects separate", async () => {
    const record = packing({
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
          batchId: "b1",
        },
        {
          key: "box-2",
          boxNo: "BOX-2",
          grossKg: "2",
          cones: "2",
          baseTareKg: "",
          lessKg: null,
          isReject: true,
          rejectNote: "Off shade",
          batchId: "b2",
        },
      ],
      totalBoxes: 2,
      rejectBoxes: 1,
      totalCones: 12,
      totalGrossKg: 12,
      totalNetKg: 12,
    });
    const data = database({
      batches: [box({ id: "b1", allocated_kg: 10 })],
      operation_batch_allocations: [
        {
          batch_id: "b1",
          id: "send-1",
          kind: "job_work_send",
          data: JSON.stringify({ sendNo: "JW1-1" }),
        },
      ],
    });
    const statuses = await packingBoxStatuses(data.db, [record]);
    expect(statuses.get(record.id)?.get("b1")).toEqual({
      status: "sent_to_jw",
      refId: "send-1",
      refNo: "JW1-1",
      refKind: "job_work_send",
    });
    expect(statuses.get(record.id)?.get("b2")?.status).toBe("reject");
  });
});

describe("stock needs by document type", () => {
  test("delivery challans and job-work sends allocate imported boxes while custom challans stay standalone", () => {
    expect(stockNeeds(challan("delivery")).get("b1")).toBe(10);
    expect(stockNeeds(challan("custom"))).toEqual(new Map());
    expect(
      stockNeeds(
        send({
          rows: [
            {
              key: "row-1",
              sourceBatchId: "b1",
              boxNo: "BOX-1",
              lotNo: "LOT-1",
              denier: "150D/48",
              colorId: null,
              colorLabel: "",
              bags: "",
              cones: "10",
              grossKg: "10",
              lessKg: "0",
            },
          ],
        }),
      ).get("b1"),
    ).toBe(10);
    expect(stockNeeds(packing())).toEqual(new Map());
  });

  test("return and RT1 are rejected and custom challans reject order or packed box links", () => {
    const baseFields = {
      companyId: company,
      challanType: "delivery",
      seriesCode: "DC1",
      customHeading: "",
      date: "2026-11-26",
      partyId: "party-1",
      partyName: "Mehta Textiles",
      deliveryLocationId: null,
      deliveryLocationLabel: "",
      remarks: "",
      rows: [
        {
          key: "row-1",
          sourceBatchId: null,
          boxNo: "",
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
    };
    const parse = (fields: Record<string, unknown>) =>
      challanSaveSchema.safeParse({
        revision: null,
        reason: "",
        fields: { ...baseFields, ...fields },
      }).success;
    expect(parse({ challanType: "return", seriesCode: "RT1" })).toBe(false);
    const custom = {
      challanType: "custom",
      seriesCode: "CH1",
      customHeading: "Gate pass",
    };
    expect(parse(custom)).toBe(true);
    expect(parse({ ...custom, orderId: "order-1" })).toBe(false);
    expect(parse({ ...custom, orderNo: "ORD-1" })).toBe(false);
    expect(
      parse({
        ...custom,
        rows: [
          {
            ...baseFields.rows[0],
            sourceBatchId: "b1",
            boxNo: "BOX-1",
          },
        ],
      }),
    ).toBe(false);
  });
});

describe("job work builders", () => {
  test("a send records its number and totals", () => {
    const record = buildJobWorkSendRecord(
      jobWorkSendSaveSchema.parse({
        revision: null,
        reason: "",
        fields: {
          companyId: company,
          date: "2026-11-26",
          jobWorkerId: "worker-1",
          jobWorkerName: "Rainbow Dyeing",
          rows: [
            {
              key: "row-1",
              sourceBatchId: null,
              boxNo: "",
              lotNo: "LOT-1",
              denier: "150D/48",
              colorId: null,
              colorLabel: "",
              bags: "2",
              cones: "10",
              grossKg: "10",
              lessKg: "0.5",
            },
          ],
        },
      }),
      null,
      "send-1",
      at,
      "JW1-4",
    );
    expect(record).toMatchObject({
      sendNo: "JW1-4",
      financialYear: "FY 2026-27",
      totalRows: 1,
      totalBags: 2,
      totalCones: 10,
      totalNetKg: 9.5,
      revision: 1,
    });
  });

  test("an already-packed receive assigns batch ids and BOX numbers", async () => {
    const record = await buildJobWorkReceiveRecord(
      jobWorkReceiveSaveSchema.parse({
        revision: null,
        reason: "",
        fields: {
          companyId: company,
          date: "2026-11-26",
          jobWorkerId: "worker-1",
          jobWorkerName: "Rainbow Dyeing",
          alreadyPacked: true,
          rows: [
            {
              key: "row-1",
              boxNo: "",
              lotNo: "LOT-1",
              denier: "150D/48",
              colorId: null,
              colorLabel: "",
              bags: "1",
              cones: "5",
              grossKg: "8",
              baseTareKg: "",
              lessKg: null,
              isReject: false,
              rejectNote: "",
            },
            {
              key: "row-2",
              boxNo: "BOX-99",
              lotNo: "LOT-1",
              denier: "150D/48",
              colorId: null,
              colorLabel: "",
              bags: "1",
              cones: "2",
              grossKg: "2",
              baseTareKg: "",
              lessKg: null,
              isReject: true,
              rejectNote: "Shade off",
            },
          ],
        },
      }),
      null,
      "receive-1",
      at,
      "JWR-2",
      async (count) => {
        expect(count).toBe(1);
        return 7;
      },
    );
    expect(record.rows[0]?.boxNo).toBe("BOX-7");
    expect(record.rows[0]?.batchId?.length).toBeGreaterThan(10);
    expect(record.rows[1]?.boxNo).toBe("BOX-99");
    expect(record).toMatchObject({
      receiveNo: "JWR-2",
      totalGoodKg: 8,
      totalRejectKg: 2,
      totalCones: 7,
      totalNetKg: 10,
    });
  });

  test("receive tare combines per-cone and per-row items with base tare and direct overrides", async () => {
    const tareItems = [
      {
        id: "tube-1",
        label: "Paper tube",
        weightKg: 0.1,
        appliesTo: "cone" as const,
      },
      {
        id: "carton-1",
        label: "Carton",
        weightKg: 0.3,
        appliesTo: "row" as const,
      },
    ];
    const record = await buildJobWorkReceiveRecord(
      jobWorkReceiveSaveSchema.parse({
        revision: null,
        reason: "",
        fields: {
          companyId: company,
          date: "2026-11-26",
          jobWorkerId: "worker-1",
          jobWorkerName: "Rainbow Dyeing",
          tareItems,
          rows: [
            {
              key: "formula",
              boxNo: "",
              lotNo: "LOT-1",
              denier: "150D/48",
              colorId: null,
              colorLabel: "",
              bags: "1",
              cones: "5",
              grossKg: "10",
              baseTareKg: "0.2",
              lessKg: null,
              isReject: false,
              rejectNote: "",
            },
            {
              key: "blank-cones",
              boxNo: "",
              lotNo: "LOT-1",
              denier: "150D/48",
              colorId: null,
              colorLabel: "",
              bags: "1",
              cones: "",
              grossKg: "4",
              baseTareKg: "",
              lessKg: null,
              isReject: false,
              rejectNote: "",
            },
            {
              key: "zero-cones",
              boxNo: "",
              lotNo: "LOT-1",
              denier: "150D/48",
              colorId: null,
              colorLabel: "",
              bags: "1",
              cones: "0",
              grossKg: "4",
              baseTareKg: "",
              lessKg: null,
              isReject: false,
              rejectNote: "",
            },
            {
              key: "zero-override",
              boxNo: "",
              lotNo: "LOT-1",
              denier: "150D/48",
              colorId: null,
              colorLabel: "",
              bags: "1",
              cones: "5",
              grossKg: "6",
              baseTareKg: "1",
              lessKg: "0",
              isReject: false,
              rejectNote: "",
            },
            {
              key: "blank-override",
              boxNo: "",
              lotNo: "LOT-1",
              denier: "150D/48",
              colorId: null,
              colorLabel: "",
              bags: "1",
              cones: "5",
              grossKg: "6",
              baseTareKg: "1",
              lessKg: "",
              isReject: false,
              rejectNote: "",
            },
          ],
        },
      }),
      null,
      "receive-1",
      at,
      "JWR-3",
      async () => 1,
    );
    // Formula row: 5 * 0.1 + 0.3 + 0.2 = 1 kg. Blank and zero cones still
    // apply the per-row carton (0.3 kg). A typed zero or blank less is a
    // direct override of zero, ignoring the 1.8 kg formula.
    expect(record).toMatchObject({
      totalGoodKg: 28.4,
      totalRejectKg: 0,
      totalCones: 15,
      totalGrossKg: 30,
      totalLessKg: 1.6,
      totalNetKg: 28.4,
    });
  });
});

describe("packing totals", () => {
  test("packing totals count good boxes only and keep reject info separate", async () => {
    const input = packingSaveSchema.parse({
      revision: null,
      reason: "",
      fields: {
        companyId: company,
        date: "2026-11-26",
        lotNo: "LOT-1",
        colorId: null,
        colorLabel: "",
        denier: "150D/48",
        tareItems: [],
        remarks: "",
        boxes: [
          {
            key: "good",
            boxNo: "",
            grossKg: "10",
            cones: "5",
            baseTareKg: "",
            lessKg: null,
            isReject: false,
            rejectNote: "",
          },
          {
            key: "reject",
            boxNo: "",
            grossKg: "4",
            cones: "2",
            baseTareKg: "",
            lessKg: "1",
            isReject: true,
            rejectNote: "Off shade",
          },
        ],
      },
    });
    const record = await buildPackingRecord(
      input,
      null,
      "pack-1",
      at,
      async (count) => {
        expect(count).toBe(2);
        return 1;
      },
    );
    expect(record).toMatchObject({
      totalBoxes: 1,
      rejectBoxes: 1,
      rejectNetKg: 3,
      totalCones: 5,
      totalGrossKg: 10,
      totalLessKg: 0,
      totalNetKg: 10,
    });
  });

  test("packing tare combines per-cone and per-row items with base tare and overrides", async () => {
    const tareItems = [
      {
        id: "tube-1",
        label: "Paper tube",
        weightKg: 0.025,
        appliesTo: "cone" as const,
      },
      {
        id: "carton-1",
        label: "Carton",
        weightKg: 1.86,
        appliesTo: "row" as const,
      },
    ];
    const input = packingSaveSchema.parse({
      revision: null,
      reason: "",
      fields: {
        companyId: company,
        date: "2026-11-26",
        lotNo: "LOT-1",
        colorId: null,
        colorLabel: "",
        denier: "150D/48",
        tareItems,
        remarks: "",
        boxes: [
          {
            key: "formula",
            boxNo: "",
            grossKg: "12.5",
            cones: "12",
            baseTareKg: "0.1",
            lessKg: null,
            isReject: false,
            rejectNote: "",
          },
          {
            key: "override",
            boxNo: "",
            grossKg: "8",
            cones: "4",
            baseTareKg: "1",
            lessKg: "0",
            isReject: false,
            rejectNote: "",
          },
        ],
      },
    });
    const record = await buildPackingRecord(
      input,
      null,
      "pack-2",
      at,
      async () => 1,
    );
    // Formula: 12 * 0.025 + 1.86 + 0.1 = 2.26; net 10.24. The override box
    // keeps net 8 despite its 2 kg formula.
    expect(record).toMatchObject({
      totalBoxes: 2,
      totalCones: 16,
      totalGrossKg: 20.5,
      totalLessKg: 2.26,
      totalNetKg: 18.24,
    });
  });

  test("a picked packed box on a delivery challan ignores header tare and row base tare", () => {
    const tareItems = [
      {
        id: "tube-1",
        label: "Paper tube",
        weightKg: 0.1,
        appliesTo: "cone" as const,
      },
      {
        id: "carton-1",
        label: "Carton",
        weightKg: 0.3,
        appliesTo: "row" as const,
      },
    ];
    const record = buildChallanRecord(
      challanSaveSchema.parse({
        revision: null,
        reason: "",
        fields: {
          companyId: company,
          challanType: "delivery",
          seriesCode: "DC1",
          customHeading: "",
          date: "2026-11-26",
          partyId: "party-1",
          partyName: "Mehta Textiles",
          deliveryLocationId: null,
          deliveryLocationLabel: "",
          tareItems,
          remarks: "",
          rows: [
            {
              key: "packed",
              sourceBatchId: "batch-1",
              boxNo: "BOX-1",
              lotNo: "LOT-1",
              denier: "150D/48",
              colorId: null,
              colorLabel: "",
              bags: "1",
              cones: "5",
              grossKg: "10",
              baseTareKg: "5",
              lessKg: "0.6",
            },
            {
              key: "loose",
              sourceBatchId: null,
              boxNo: "",
              lotNo: "LOT-2",
              denier: "150D/48",
              colorId: null,
              colorLabel: "",
              bags: "1",
              cones: "5",
              grossKg: "10",
              baseTareKg: "0.2",
              lessKg: null,
            },
          ],
        },
      }),
      null,
      "challan-1",
      at,
      "DC1-9",
    );
    // Packed row keeps its saved 0.6 kg less. Loose row uses 5 * 0.1 + 0.3 +
    // 0.2 = 1 kg.
    expect(record).toMatchObject({
      totalRows: 2,
      totalGrossKg: 20,
      totalLessKg: 1.6,
      totalNetKg: 18.4,
    });
  });
});

describe("job work stock effects", () => {
  test("a send importing a packed box allocates the batch to the send", async () => {
    const data = database({
      batches: [box()],
      packing_box_links: [link()],
    });
    const record = send({
      rows: [
        {
          key: "row-1",
          sourceBatchId: "b1",
          boxNo: "BOX-1",
          lotNo: "LOT-1",
          denier: "150D/48",
          colorId: null,
          colorLabel: "",
          bags: "",
          cones: "10",
          grossKg: "10",
          lessKg: "0",
        },
      ],
    });
    await data.db.transaction((tx) =>
      applyOperationStock(tx, null, record, at),
    );
    expect(
      data.queries.some((query) => query.startsWith("update `batches`")),
    ).toBe(true);
    const allocation = data.queries.find((query) =>
      query.startsWith("insert into `operation_batch_allocations`"),
    );
    expect(allocation).toContain("send-1");
    expect(allocation).toContain("b1");
  });

  test("a delivery challan may import a box and rejects changed weights while custom challans touch no stock", async () => {
    const data = database({
      batches: [box()],
      packing_box_links: [link()],
    });
    await data.db.transaction((tx) =>
      applyOperationStock(tx, null, challan("delivery"), at),
    );
    const allocation = data.queries.find((query) =>
      query.startsWith("insert into `operation_batch_allocations`"),
    );
    expect(allocation).toContain("challan-delivery");

    const custom = database({
      batches: [box()],
      packing_box_links: [],
    });
    await custom.db.transaction((tx) =>
      applyOperationStock(tx, null, challan("custom"), at),
    );
    expect(
      custom.queries.filter(
        (query) =>
          query !== "BEGIN" &&
          query !== "COMMIT" &&
          !query.startsWith("select "),
      ),
    ).toEqual([]);

    const changed = database({
      batches: [box()],
      packing_box_links: [link({ gross_kg: 9 })],
    });
    await expect(
      changed.db.transaction((tx) =>
        applyOperationStock(tx, null, challan("delivery"), at),
      ),
    ).rejects.toMatchObject({ code: "operation_stock_changed" });
  });

  test("editing or deleting a legacy custom challan releases stale allocations and links", async () => {
    const legacy = challan("custom", {
      rows: [
        {
          ...challan("custom").rows[0]!,
          sourceBatchId: "b1",
          grossKg: "10",
          lessKg: "0",
        },
      ],
    });
    const data = database({
      batches: [box({ allocated_kg: 10, stock_revision: 2 })],
      operation_batch_allocations: [
        { record_id: "challan-custom", batch_id: "b1" },
      ],
      packing_box_links: [{ batch_id: "b1", packing_id: "challan-custom" }],
    });
    await data.db.transaction((tx) =>
      applyOperationStock(tx, legacy, null, at),
    );
    expect(
      data.queries.some((query) => query.startsWith("update `batches`")),
    ).toBe(true);
    const update = data.queries.find((query) =>
      query.startsWith("update `batches`"),
    );
    expect(update).toContain("0");
    expect(
      data.queries.some((query) =>
        query.startsWith("delete from `operation_batch_allocations`"),
      ),
    ).toBe(true);
    expect(
      data.queries.some((query) =>
        query.startsWith("delete from `packing_box_links`"),
      ),
    ).toBe(true);
  });

  test("a custom challan with stale DB rows but no legacy source rows still releases them", async () => {
    const record = challan("custom", {
      rows: [
        {
          ...challan("custom").rows[0]!,
          sourceBatchId: null,
          boxNo: "",
          lotNo: "LOT-1",
          denier: "150D/48",
        },
      ],
    });
    const data = database({
      batches: [box({ allocated_kg: 10 })],
      operation_batch_allocations: [
        { record_id: "challan-custom", batch_id: "b1" },
      ],
      packing_box_links: [{ batch_id: "b1", packing_id: "challan-custom" }],
    });
    await data.db.transaction((tx) =>
      applyOperationStock(tx, record, record, at),
    );
    const update = data.queries.find((query) =>
      query.startsWith("update `batches`"),
    );
    expect(update).toBeDefined();
    expect(update).toContain("allocated_kg");
    expect(
      data.queries.some((query) =>
        query.startsWith("delete from `operation_batch_allocations`"),
      ),
    ).toBe(true);
    expect(
      data.queries.some((query) =>
        query.startsWith("delete from `packing_box_links`"),
      ),
    ).toBe(true);
  });

  test("an already-packed receive creates packed batch rows and box links", async () => {
    const data = database({ batches: [] });
    const record = receive({
      alreadyPacked: true,
      rows: [
        {
          key: "row-1",
          boxNo: "BOX-9",
          lotNo: "LOT-1",
          denier: "150D/48",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "5",
          grossKg: "8",
          baseTareKg: "",
          lessKg: null,
          isReject: false,
          rejectNote: "",
          batchId: "rb1",
        },
      ],
    });
    await data.db.transaction((tx) =>
      applyOperationStock(tx, null, record, at),
    );
    const batchInsert = data.queries.find((query) =>
      query.startsWith("insert into `batches`"),
    );
    expect(batchInsert).toContain("rb1");
    const linkInsert = data.queries.find((query) =>
      query.startsWith("insert into `packing_box_links`"),
    );
    expect(linkInsert).toContain("BOX-9");
    expect(linkInsert).toContain("receive-1");
  });

  test("deleting a receive whose box sits on a challan is unavailable", async () => {
    const data = database({
      batches: [box({ id: "rb1", allocated_kg: 8 })],
      operation_batch_allocations: [
        { record_id: "challan-1", batch_id: "rb1" },
      ],
    });
    const record = receive({
      alreadyPacked: true,
      rows: [
        {
          key: "row-1",
          boxNo: "BOX-9",
          lotNo: "LOT-1",
          denier: "150D/48",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "5",
          grossKg: "8",
          baseTareKg: "",
          lessKg: null,
          isReject: false,
          rejectNote: "",
          batchId: "rb1",
        },
      ],
    });
    await expect(
      data.db.transaction((tx) => applyOperationStock(tx, record, null, at)),
    ).rejects.toMatchObject({ code: "operation_job_work_unavailable" });
  });
});

describe("job work progress", () => {
  test("a receive shared by two sends is split, not credited to both", () => {
    const first = send({ id: "send-1", sendNo: "JW1-1" });
    const second = send({ id: "send-2", sendNo: "JW1-2" });
    const shared = receive({
      id: "receive-1",
      sendLinks: [
        { sendId: "send-1", sendNo: "JW1-1" },
        { sendId: "send-2", sendNo: "JW1-2" },
      ],
      totalGoodKg: 15,
      totalRejectKg: 0,
      totalCones: 12,
    });
    const credits = allocateReceiveCredits([first, second], [shared]);
    expect(credits.get("send-1")).toEqual({
      receivedGoodKg: 10,
      receivedRejectKg: 0,
      receivedCones: 10,
    });
    expect(credits.get("send-2")).toEqual({
      receivedGoodKg: 5,
      receivedRejectKg: 0,
      receivedCones: 2,
    });
  });

  test("a receive beyond the linked sends' capacity never over-credits the last send", () => {
    const first = send({ id: "send-1", sendNo: "JW1-1" });
    const second = send({ id: "send-2", sendNo: "JW1-2" });
    const shared = receive({
      id: "receive-1",
      sendLinks: [
        { sendId: "send-1", sendNo: "JW1-1" },
        { sendId: "send-2", sendNo: "JW1-2" },
      ],
      totalGoodKg: 30,
      totalRejectKg: 0,
      totalCones: 30,
    });
    const credits = allocateReceiveCredits([first, second], [shared]);
    expect(credits.get("send-1")).toEqual({
      receivedGoodKg: 10,
      receivedRejectKg: 0,
      receivedCones: 10,
    });
    expect(credits.get("send-2")).toEqual({
      receivedGoodKg: 10,
      receivedRejectKg: 0,
      receivedCones: 10,
    });
  });

  test("send progress rejects a missing or over-filling credit", () => {
    const target = send();
    expect(() => jobWorkSendProgress(target, undefined)).toThrow(
      "operation_job_work_unavailable",
    );
    expect(() =>
      jobWorkSendProgress(target, {
        receivedGoodKg: 11,
        receivedRejectKg: 0,
        receivedCones: 0,
      }),
    ).toThrow("operation_job_work_unavailable");
    expect(
      jobWorkSendProgress(target, {
        receivedGoodKg: 4,
        receivedRejectKg: 0,
        receivedCones: 2,
      }),
    ).toMatchObject({ pendingKg: 6, pendingStatus: "partial" });
  });

  test("send progress comes from linked receives", async () => {
    const target = send();
    const linked = receive({
      sendLinks: [{ sendId: target.id, sendNo: target.sendNo }],
    });
    const data = database({
      operation_records: [
        {
          id: linked.id,
          data: JSON.stringify(linked),
        },
      ],
    });
    const [hydrated] = await hydrateJobWorkSends(data.db, [target]);
    expect(hydrated).toMatchObject({
      receivedGoodKg: 8,
      receivedRejectKg: 2,
      receivedCones: 7,
      pendingKg: 0,
      pendingStatus: "completed",
    });
    const [closed] = await hydrateJobWorkSends(
      database({ operation_records: [] }).db,
      [{ ...target, closedManually: true }],
    );
    expect(closed?.pendingStatus).toBe("completed");
  });

  test("receive packing progress counts only non-reject boxes", async () => {
    const record = receive();
    const packed = packing({
      sourceReceiveId: record.id,
      boxes: [
        {
          key: "box-1",
          boxNo: "BOX-1",
          grossKg: "4",
          cones: "10",
          baseTareKg: "",
          lessKg: null,
          isReject: false,
          rejectNote: "",
          batchId: "b1",
        },
        {
          key: "box-2",
          boxNo: "BOX-2",
          grossKg: "2",
          cones: "2",
          baseTareKg: "",
          lessKg: null,
          isReject: true,
          rejectNote: "Off shade",
          batchId: "b2",
        },
      ],
      totalBoxes: 2,
      rejectBoxes: 1,
      totalNetKg: 6,
    });
    const data = database({
      operation_records: [{ data: JSON.stringify(packed) }],
    });
    const [hydrated] = await hydrateJobWorkReceives(data.db, [record]);
    expect(hydrated).toMatchObject({ packedKg: 4, remainingToPackKg: 4 });
  });

  test("the Packing receive picker offers only receives with weight left", async () => {
    const open = receive({ id: "open-1", receiveNo: "JWR-1" });
    const packed = packing({
      sourceReceiveId: "open-1",
      boxes: [
        {
          key: "box-1",
          boxNo: "BOX-1",
          grossKg: "4",
          cones: "10",
          baseTareKg: "",
          lessKg: null,
          isReject: false,
          rejectNote: "",
          batchId: "b1",
        },
      ],
      totalNetKg: 4,
    });
    const finished = receive({
      id: "done-1",
      receiveNo: "JWR-2",
      alreadyPacked: true,
    });
    const data = database({
      operation_records: [
        { id: open.id, data: JSON.stringify(open) },
        { id: finished.id, data: JSON.stringify(finished) },
        { data: JSON.stringify(packed) },
      ],
    });
    const choices = await listReceiveStock(
      data.db,
      fixtureAuth("user-1"),
      company,
    );
    expect(choices).toHaveLength(1);
    expect(choices[0]).toMatchObject({
      id: "open-1",
      receiveNo: "JWR-1",
      goodKg: 8,
      packedKg: 4,
      remainingKg: 4,
    });
  });
});

describe("packing against a receive", () => {
  const goodBox = (key: string, grossKg: string, batchId: string) => ({
    key,
    boxNo: `BOX-${key}`,
    grossKg,
    cones: "10",
    baseTareKg: "",
    lessKg: null,
    isReject: false,
    rejectNote: "",
    batchId,
  });

  test("packing within the receive's good weight saves", async () => {
    const record = receive();
    const incoming = packing({
      sourceReceiveId: record.id,
      boxes: [goodBox("b1", "4", "batch-1")],
      totalNetKg: 4,
    });
    const data = database({ operation_records: [] });
    await expect(
      data.db.transaction((tx) =>
        assertPackingFitsReceive(tx, company, record, incoming, null),
      ),
    ).resolves.toBeUndefined();
  });

  test("packing past the receive's good weight is unavailable", async () => {
    const record = receive();
    const stored = packing({
      id: "pack-1",
      sourceReceiveId: record.id,
      boxes: [goodBox("b1", "6", "batch-1")],
      totalNetKg: 6,
    });
    const incoming = packing({
      sourceReceiveId: record.id,
      boxes: [goodBox("b2", "4", "batch-2")],
      totalNetKg: 4,
    });
    const data = database({
      operation_records: [{ id: "pack-1", data: JSON.stringify(stored) }],
    });
    await expect(
      data.db.transaction((tx) =>
        assertPackingFitsReceive(tx, company, record, incoming, null),
      ),
    ).rejects.toMatchObject({ code: "operation_job_work_unavailable" });
  });

  test("reject boxes never count toward the packed total", async () => {
    const record = receive();
    const stored = packing({
      id: "pack-1",
      sourceReceiveId: record.id,
      boxes: [
        {
          ...goodBox("b1", "5", "batch-1"),
          isReject: true,
          rejectNote: "Off shade",
        },
      ],
      rejectBoxes: 1,
      totalNetKg: 5,
    });
    const incoming = packing({
      sourceReceiveId: record.id,
      boxes: [goodBox("b2", "8", "batch-2")],
      totalNetKg: 8,
    });
    const data = database({
      operation_records: [{ id: "pack-1", data: JSON.stringify(stored) }],
    });
    // The stored carton is all reject, so the incoming 8 good kg exactly
    // fill the receive; counting its gross weight would overfill it.
    await expect(
      data.db.transaction((tx) =>
        assertPackingFitsReceive(tx, company, record, incoming, null),
      ),
    ).resolves.toBeUndefined();
  });

  test("the record being edited is excluded from the packed total", async () => {
    const record = receive();
    const incoming = packing({
      id: "pack-1",
      sourceReceiveId: record.id,
      boxes: [goodBox("b3", "8", "batch-3")],
      totalNetKg: 8,
    });
    const data = database({ operation_records: [] });
    await expect(
      data.db.transaction((tx) =>
        assertPackingFitsReceive(tx, company, record, incoming, "pack-1"),
      ),
    ).resolves.toBeUndefined();
    const scan = data.queries.find((query) =>
      query.includes("from `operation_records`"),
    );
    expect(scan).toContain("pack-1");
  });
});

describe("send link rules", () => {
  test("a receive cannot link a send that is already closed", async () => {
    const target = send({ closedManually: true });
    const data = database({
      operation_records: [{ id: target.id, data: JSON.stringify(target) }],
    });
    await expect(
      data.db.transaction((tx) =>
        validateSendLinks(tx, company, "worker-1", [{ sendId: target.id }]),
      ),
    ).rejects.toMatchObject({ code: "operation_job_work_unavailable" });
    await expect(
      data.db.transaction((tx) =>
        validateSendLinks(
          tx,
          company,
          "worker-1",
          [{ sendId: target.id }],
          [{ sendId: target.id }],
        ),
      ),
    ).resolves.toHaveLength(1);
  });

  test("a send with a live receive keeps its rows under an edit", async () => {
    const target = send();
    const linked = receive({
      sendLinks: [{ sendId: target.id, sendNo: target.sendNo }],
    });
    const data = database({
      operation_records: [
        { id: target.id, data: JSON.stringify(target) },
        { id: linked.id, data: JSON.stringify(linked) },
      ],
    });
    await expect(
      data.db.transaction((tx) =>
        assertSendEditSafe(tx, company, target, send({ remarks: "note" })),
      ),
    ).resolves.toBeUndefined();
    await expect(
      data.db.transaction((tx) =>
        assertSendEditSafe(
          tx,
          company,
          target,
          send({
            rows: [
              {
                key: "row-1",
                sourceBatchId: null,
                boxNo: "",
                lotNo: "LOT-1",
                denier: "150D/48",
                colorId: null,
                colorLabel: "",
                bags: "2",
                cones: "10",
                grossKg: "8",
                lessKg: "0",
              },
            ],
          }),
        ),
      ),
    ).rejects.toMatchObject({ code: "operation_job_work_unavailable" });
  });
});

describe("job work numbering", () => {
  test("series settings list the job work send series", async () => {
    const data = database({
      operation_records: [
        {
          data: "SMP",
          challan_type: "custom",
          custom_heading: "Gate pass",
        },
      ],
      operation_sequences: [
        { series: "JW1", financial_year: "", next_number: 7 },
      ],
    });
    const settings = await listChallanSeriesSettings(
      data.db,
      company,
      "2026-11-26",
    );
    expect(settings.find((setting) => setting.series === "JW1")).toMatchObject({
      prefix: "JW1",
      suffix: "",
      nextNumber: "JW1-7",
      resetOnFinancialYear: false,
      financialYear: "FY 2026-27",
    });
    expect(settings.find((setting) => setting.series === "JWR")).toMatchObject({
      prefix: "JWR",
      suffix: "",
      nextNumber: "JWR-1",
      resetOnFinancialYear: false,
      financialYear: "FY 2026-27",
    });
  });

  test("series prefix and suffix format previews including a blank prefix", async () => {
    const formatted = database({
      operation_series_settings: [
        {
          company_id: company,
          series: "JW1",
          reset_on_financial_year: 0,
          prefix: "KS/",
          suffix: "/26",
        },
      ],
      operation_sequences: [
        { series: "JW1", financial_year: "", next_number: 7 },
      ],
    });
    expect(
      await previewNextJobWorkSendNumber(formatted.db, company, "2026-11-26"),
    ).toBe("KS/7/26");
    const settings = await listChallanSeriesSettings(
      formatted.db,
      company,
      "2026-11-26",
    );
    expect(settings.find((setting) => setting.series === "JW1")).toMatchObject({
      prefix: "KS/",
      suffix: "/26",
      nextNumber: "KS/7/26",
    });

    const blank = database({
      operation_series_settings: [
        {
          company_id: company,
          series: "JW1",
          reset_on_financial_year: 0,
          prefix: "",
          suffix: "/26",
        },
      ],
      operation_sequences: [
        { series: "JW1", financial_year: "", next_number: 3 },
      ],
    });
    expect(
      await previewNextJobWorkSendNumber(blank.db, company, "2026-11-26"),
    ).toBe("3/26");
  });

  test("series settings hide RT1 from stored settings, sequences and issued records", async () => {
    const data = database({
      operation_series_settings: [
        {
          company_id: company,
          series: "RT1",
          reset_on_financial_year: 0,
          label: "Return",
        },
      ],
      operation_sequences: [
        { series: "RT1", financial_year: "", next_number: 5 },
      ],
      operation_records: [
        { data: JSON.stringify({ seriesCode: "RT1", challanNo: "RT1-4" }) },
      ],
    });
    const settings = await listChallanSeriesSettings(
      data.db,
      company,
      "2026-11-26",
    );
    expect(settings.some((setting) => setting.series === "RT1")).toBe(false);
  });

  test("the JW1 preview scans issued sends when no counter row exists", async () => {
    const data = database({
      operation_records: [
        { data: JSON.stringify(send({ sendNo: "JW1-4" })) },
        { data: JSON.stringify(challan("delivery", { challanNo: "DC1-9" })) },
      ],
    });
    expect(
      await previewNextJobWorkSendNumber(data.db, company, "2026-11-26"),
    ).toBe("JW1-5");
    expect(data.queries.at(-1)).toContain("'job_work_send'");
  });
});

describe("job work saves", () => {
  const auth = fixtureAuth("staff-1");
  const opRef = {
    id: "11111111-1111-4111-8111-111111111111",
    createdAt: new Date().toISOString(),
  };
  const authority: Record<string, Row[]> = {
    users: [
      {
        id: "staff-1",
        status: "active",
        auth_version: 1,
      },
    ],
    devices: [
      {
        id: "test-device",
        revoked_at: null,
        last_seen_at: "2026-01-01T00:00:00.000Z",
      },
    ],
    sessions: [
      {
        id: "test-session",
        revoked_at: null,
        expires_at: "2099-01-01T00:00:00.000Z",
      },
    ],
    companies: [{ id: company }],
    parties: [{ id: "worker-1", name: "Rainbow Dyeing" }],
    operation_sequences: [{ next_number: 1 }],
    history_version_counters: [{ last_version: 0, legacy_max: 0 }],
    history: [{ last_version: 0, legacy_max: 0 }],
  };

  test("a send saves with a JW1 number and its history", async () => {
    const data = database(authority);
    const input = jobWorkSendSaveSchema.parse({
      revision: null,
      reason: "",
      fields: {
        companyId: company,
        date: "2026-11-26",
        jobWorkerId: "worker-1",
        jobWorkerName: "Forged",
        rows: [
          {
            key: "row-1",
            sourceBatchId: null,
            boxNo: "",
            lotNo: "LOT-1",
            denier: "150D/48",
            colorId: null,
            colorLabel: "",
            bags: "1",
            cones: "5",
            grossKg: "8",
            lessKg: "0",
          },
        ],
      },
    });
    await expect(
      saveOperationRecord(
        data.db,
        auth,
        { kind: "job_work_send", input },
        null,
        opRef,
      ),
    ).resolves.toMatchObject({ id: expect.any(String) });
    const insert = data.queries.find((query) =>
      query.startsWith("insert into `operation_records`"),
    );
    expect(insert).toContain("JW1-1");
    expect(insert).toContain("job_work_send");
    expect(insert).toContain("Rainbow Dyeing");
    expect(
      data.queries.some((query) => query.startsWith("insert into `history`")),
    ).toBe(true);
  });

  test("closing a send bumps its revision and writes history", async () => {
    const target = send();
    const data = database({
      ...authority,
      operation_records: [
        {
          id: target.id,
          kind: "job_work_send",
          company_id: company,
          date: target.date,
          data: JSON.stringify(target),
          updated_at: at,
          deleted_at: null,
        },
      ],
    });
    await expect(
      closeJobWorkSend(data.db, auth, company, target.id, {
        revision: 1,
        closed: true,
      }),
    ).resolves.toEqual({ id: target.id });
    const update = data.queries.find((query) =>
      query.startsWith("update `operation_records`"),
    );
    expect(update).toContain("closedManually");
    expect(
      data.queries.some((query) => query.startsWith("insert into `history`")),
    ).toBe(true);
  });

  test("an already-packed receive saves batches, BOX numbers and its JWR number", async () => {
    const data = database(authority);
    const input = jobWorkReceiveSaveSchema.parse({
      revision: null,
      reason: "",
      fields: {
        companyId: company,
        date: "2026-11-26",
        jobWorkerId: "worker-1",
        jobWorkerName: "Forged",
        alreadyPacked: true,
        rows: [
          {
            key: "row-1",
            boxNo: "",
            lotNo: "LOT-1",
            denier: "150D/48",
            colorId: null,
            colorLabel: "",
            bags: "1",
            cones: "5",
            grossKg: "8",
            baseTareKg: "",
            lessKg: null,
            isReject: false,
            rejectNote: "",
          },
        ],
      },
    });
    await expect(
      saveOperationRecord(
        data.db,
        auth,
        { kind: "job_work_receive", input },
        null,
        opRef,
      ),
    ).resolves.toMatchObject({ id: expect.any(String) });
    const insert = data.queries.find((query) =>
      query.startsWith("insert into `operation_records`"),
    );
    expect(insert).toContain("JWR-1");
    expect(insert).toContain("job_work_receive");
    const batchInsert = data.queries.find((query) =>
      query.startsWith("insert into `batches`"),
    );
    expect(batchInsert).toBeDefined();
    const linkInsert = data.queries.find((query) =>
      query.startsWith("insert into `packing_box_links`"),
    );
    expect(linkInsert).toContain("BOX-1");
  });

  test("BOX numbers draw on a separate counter for each firm", async () => {
    const data = database(authority);
    const packingInput = (companyId: string) =>
      packingSaveSchema.parse({
        revision: null,
        reason: "",
        fields: {
          companyId,
          date: "2026-11-26",
          lotNo: "LOT-1",
          colorId: null,
          colorLabel: "",
          denier: "150D/48",
          tareItems: [],
          remarks: "",
          boxes: [
            {
              key: "box-1",
              boxNo: "",
              grossKg: "10",
              cones: "10",
              baseTareKg: "",
              lessKg: null,
              isReject: false,
              rejectNote: "",
            },
          ],
        },
      });
    for (const firm of ["firm-a", "firm-b"]) {
      await expect(
        saveOperationRecord(
          data.db,
          auth,
          { kind: "packing", input: packingInput(firm) },
          null,
          opRef,
        ),
      ).resolves.toMatchObject({ id: expect.any(String) });
    }
    const boxCounterQueries = data.queries.filter(
      (query) =>
        query.includes("from `operation_sequences`") && query.includes("'BOX'"),
    );
    expect(
      boxCounterQueries.some(
        (query) =>
          query.includes("`operation_sequences`.`scope` = 'firm-a'") &&
          query.includes("`operation_sequences`.`series` = 'BOX'"),
      ),
    ).toBe(true);
    expect(
      boxCounterQueries.some(
        (query) =>
          query.includes("`operation_sequences`.`scope` = 'firm-b'") &&
          query.includes("`operation_sequences`.`series` = 'BOX'"),
      ),
    ).toBe(true);
    expect(
      boxCounterQueries.some((query) =>
        query.includes("`operation_sequences`.`scope` = 'packing'"),
      ),
    ).toBe(false);
    const linkInserts = data.queries.filter((query) =>
      query.startsWith("insert into `packing_box_links`"),
    );
    expect(linkInserts).toHaveLength(2);
    for (const insert of linkInserts) expect(insert).toContain("BOX-1");
  });

  test("editing a send keeps an unchanged binned job worker but rejects switching to another binned one", async () => {
    const existing = send();
    const recent = new Date(Date.now() - 86_400_000).toISOString();
    const input = jobWorkSendSaveSchema.parse({
      revision: 1,
      reason: "",
      fields: {
        companyId: company,
        date: existing.date,
        jobWorkerId: existing.jobWorkerId,
        jobWorkerName: existing.jobWorkerName,
        rows: existing.rows.map((row) => ({
          key: row.key,
          sourceBatchId: row.sourceBatchId,
          boxNo: row.boxNo,
          lotNo: row.lotNo,
          denier: row.denier,
          colorId: row.colorId,
          colorLabel: row.colorLabel,
          bags: row.bags,
          cones: row.cones,
          grossKg: row.grossKg,
          lessKg: row.lessKg,
        })),
      },
    });
    const existingRow = {
      id: existing.id,
      kind: "job_work_send",
      company_id: company,
      date: existing.date,
      data: JSON.stringify(existing),
      updated_at: at,
      deleted_at: null,
    };
    const unchanged = referenceDatabase({
      ...authority,
      parties: [{ id: "worker-1", name: "Rainbow Dyeing", deleted_at: recent }],
      operation_records: [existingRow],
    });
    await expect(
      saveOperationRecord(
        unchanged.db,
        auth,
        { kind: "job_work_send", input },
        existing.id,
        opRef,
      ),
    ).resolves.toEqual({ id: existing.id });
    const unchangedParty =
      unchanged.queries.find((query) => query.includes("from `parties`")) ?? "";
    expect(unchangedParty).toContain("for update");
    expect(unchangedParty).not.toContain("deleted_at");
    expect(
      unchanged.queries.some((query) =>
        query.startsWith("update `operation_records`"),
      ),
    ).toBe(true);

    const changedInput = jobWorkSendSaveSchema.parse({
      revision: 1,
      reason: "",
      fields: {
        ...input.fields,
        jobWorkerId: "worker-2",
        jobWorkerName: "Other Dyer",
      },
    });
    const changed = referenceDatabase({
      ...authority,
      parties: [
        { id: "worker-1", name: "Rainbow Dyeing", deleted_at: recent },
        { id: "worker-2", name: "Other Dyer", deleted_at: recent },
      ],
      operation_records: [existingRow],
    });
    await expect(
      saveOperationRecord(
        changed.db,
        auth,
        { kind: "job_work_send", input: changedInput },
        existing.id,
        opRef,
      ),
    ).rejects.toMatchObject({ code: "invalid_request", status: 400 });
    expect(
      changed.queries.some((query) =>
        query.startsWith("update `operation_records`"),
      ),
    ).toBe(false);
  });

  test("recycle bin restore keeps a send whose job worker is binned", async () => {
    const existing = send();
    const recent = new Date(Date.now() - 86_400_000).toISOString();
    const data = referenceDatabase({
      ...authority,
      parties: [{ id: "worker-1", name: "Rainbow Dyeing", deleted_at: recent }],
      operation_records: [
        {
          id: existing.id,
          kind: "job_work_send",
          company_id: company,
          date: existing.date,
          data: JSON.stringify(existing),
          updated_at: at,
          deleted_at: recent,
        },
      ],
    });
    await expect(
      changeOperationDeletion(
        data.db,
        auth,
        "job_work_send",
        existing.id,
        null,
        company,
      ),
    ).resolves.toBeUndefined();
    const partyQuery =
      data.queries.find((query) => query.includes("from `parties`")) ?? "";
    expect(partyQuery).toContain("for update");
    expect(partyQuery).not.toContain("deleted_at");
    expect(
      data.queries.some(
        (query) =>
          query.startsWith("update `operation_records`") &&
          query.includes("`deleted_at` = null"),
      ),
    ).toBe(true);
  });

  test("version restore keeps a send whose job worker is binned", async () => {
    const live = send({ revision: 2, remarks: "Current" });
    const snapshotSend = send({ remarks: "Old" });
    const recent = new Date(Date.now() - 86_400_000).toISOString();
    const data = referenceDatabase({
      ...authority,
      parties: [{ id: "worker-1", name: "Rainbow Dyeing", deleted_at: recent }],
      operation_records: [
        {
          id: live.id,
          kind: "job_work_send",
          company_id: company,
          date: live.date,
          data: JSON.stringify(live),
          updated_at: at,
          deleted_at: null,
        },
      ],
      history: [{ data: JSON.stringify(snapshotSend), before_data: null, at }],
    });
    await expect(
      restoreOperationVersion(
        data.db,
        auth,
        "job_work_send",
        company,
        live.id,
        1,
      ),
    ).resolves.toEqual({ id: live.id });
    const partyQuery =
      data.queries.find((query) => query.includes("from `parties`")) ?? "";
    expect(partyQuery).toContain("for update");
    expect(partyQuery).not.toContain("deleted_at");
    const update = data.queries.find((query) =>
      query.startsWith("update `operation_records`"),
    );
    expect(update).toContain("Restored version 1");
  });
});

type CounterSeed = {
  counters: Record<string, number>;
  legacyMax: Record<string, number>;
};

/**
 * Answers the bulk close statements from in-memory counter and history state,
 * the way TiDB would: a locked read returns only the counter rows that exist,
 * the seed creates the missing ones, and the bump moves each counter to the
 * greatest version it was offered.
 */
function bulkCloseDb(seed: CounterSeed) {
  const counters = new Map(Object.entries(seed.counters));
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
        throw new Error("bad_request");
      }
      const query = body.query;
      queries.push(query);
      const respond = (
        rows: (string | null)[][],
        names: string[],
        rowsAffected = 1,
      ) =>
        Response.json(
          {
            rows,
            types: names.map((name) => ({ name, type: "VARCHAR" })),
            rowsAffected,
          },
          { headers: { "TiDB-Session": "job-work-test-session" } },
        );
      const literals = (text: string) =>
        [...text.matchAll(/'((?:[^']|'')*)'/g)].map((match) =>
          (match[1] ?? "").replace(/''/g, "'"),
        );
      if (
        /^select\b/i.test(query) &&
        query.includes("from `history_version_counters`")
      ) {
        const keys = literals(/ in \(([^)]*)\)/.exec(query)?.[1] ?? "");
        return respond(
          keys
            .filter((key) => counters.has(key))
            .map((key) => [key, String(counters.get(key))]),
          ["key", "last_version"],
        );
      }
      if (/^insert into `history_version_counters`/i.test(query)) {
        const values = /values (.*?) on duplicate key/i.exec(query)?.[1] ?? "";
        for (const match of values.matchAll(/\('((?:[^']|'')*)',\s*0\)/g)) {
          const key = (match[1] ?? "").replace(/''/g, "'");
          if (!counters.has(key)) counters.set(key, 0);
        }
        return respond([], []);
      }
      if (/^update `history_version_counters`/i.test(query)) {
        for (const match of query.matchAll(
          /when '((?:[^']|'')*)' then GREATEST\([^,]+, (\d+)\)/g,
        )) {
          const key = (match[1] ?? "").replace(/''/g, "'");
          counters.set(key, Math.max(counters.get(key) ?? 0, Number(match[2])));
        }
        return respond([], []);
      }
      if (/^select\b/i.test(query) && /from `history`/.test(query)) {
        const ids = literals(
          /`record_id` in \(([^)]*)\)/.exec(query)?.[1] ?? "",
        );
        return respond(
          ids
            .filter((id) => id in seed.legacyMax)
            .map((id) => [id, String(seed.legacyMax[id])]),
          ["record_id", "max_version"],
        );
      }
      return respond([], []);
    },
  });
  return { db: drizzle({ client }), queries, counters };
}

const businessStatements = (queries: string[]) =>
  queries.filter((query) => query !== "BEGIN" && query !== "COMMIT");

const countStatements = (queries: string[], pattern: RegExp) =>
  queries.filter((query) => pattern.test(query)).length;

const occurrences = (text: string, pattern: RegExp) =>
  [...text.matchAll(pattern)].length;

function sentVersions(insert: string): Map<string, number> {
  const versions = new Map<string, number>();
  for (const match of insert.matchAll(
    /\('([^']+)', 'job_work_send', '([^']+)', (\d+), 'edit'/g,
  )) {
    versions.set(match[2] ?? "", Number(match[3]));
  }
  return versions;
}

describe("closeSends bulk statement budget", () => {
  test("closing 50 linked sends with mixed live and missing counters stays in single digits", async () => {
    const sends = Array.from({ length: 50 }, (_, index) =>
      send({ id: `send-${String(index + 1).padStart(2, "0")}` }),
    );
    // One send is already closed and must be skipped entirely.
    sends[49] = send({ id: "send-50", closedManually: true });
    const closing = sends.slice(0, 49);
    const data = bulkCloseDb({
      // Odd-numbered sends have a live counter at version 2.
      counters: Object.fromEntries(
        closing
          .filter((item) => Number(item.id.slice(5)) % 2 === 1)
          .map((item) => [`job_work_send:${item.id}`, 2]),
      ),
      // send-02 has no counter but retains history up to version 5, and
      // send-03 has both a live counter and newer retained history.
      legacyMax: { "send-02": 5, "send-03": 7 },
    });

    await data.db.transaction((tx) => closeSends(tx, "user-1", sends, at));

    const statements = businessStatements(data.queries);
    // One record update, one counter lock read, one seed, one re-read, one
    // legacy-max read, one counter bump, one history insert.
    expect(statements).toHaveLength(7);
    expect(countStatements(statements, /^update `operation_records`/)).toBe(1);
    expect(countStatements(statements, /^insert into `history` \(/)).toBe(1);
    expect(
      countStatements(statements, /^select .* from `history_version_counters`/),
    ).toBe(2);
    expect(
      countStatements(statements, /^insert into `history_version_counters`/),
    ).toBe(1);
    expect(
      countStatements(statements, /^update `history_version_counters`/),
    ).toBe(1);
    expect(countStatements(statements, /^select .* from `history` /)).toBe(1);

    // The single record update carries every closing send exactly once.
    const recordUpdate = statements.find((query) =>
      query.startsWith("update `operation_records`"),
    );
    expect(recordUpdate).toBeDefined();
    expect(occurrences(recordUpdate ?? "", /when 'send-/g)).toBe(49);
    expect(occurrences(recordUpdate ?? "", /closedManually/g)).toBe(49);

    // The counter lock read lists every key once, in sorted order.
    const lockRead = statements.find(
      (query) =>
        query.startsWith("select `key`") && query.includes("for update"),
    );
    expect(lockRead).toBeDefined();
    const lockedKeys = [
      ...((lockRead ?? "").matchAll(/'(job_work_send:[^']+)'/g) ?? []),
    ].map((match) => match[1] ?? "");
    expect(lockedKeys).toHaveLength(49);
    expect([...lockedKeys].sort()).toEqual(lockedKeys);

    // The seed covers exactly the missing counters, no more.
    const seed = statements.find((query) =>
      query.startsWith("insert into `history_version_counters`"),
    );
    const seededKeys = [
      ...((seed ?? "").matchAll(/'(job_work_send:[^']+)'/g) ?? []),
    ].map((match) => match[1] ?? "");
    expect(seededKeys).toHaveLength(24);
    expect(
      seededKeys.every((key) => Number(/send-(\d+)$/.exec(key)?.[1]) % 2 === 0),
    ).toBe(true);

    // Every closing send gets one history row at its own next version: past
    // the larger of its live counter and its retained history.
    const insert = statements.find((query) =>
      query.startsWith("insert into `history` "),
    );
    expect(insert).toBeDefined();
    expect(occurrences(insert ?? "", /, 'job_work_send', /g)).toBe(49);
    const versions = sentVersions(insert ?? "");
    expect(versions.size).toBe(49);
    for (const item of closing) {
      const number = Number(item.id.slice(5));
      const live = number % 2 === 1;
      const legacy = item.id === "send-02" ? 5 : item.id === "send-03" ? 7 : 0;
      const expected = Math.max(live ? 2 : 0, legacy) + 1;
      expect(versions.get(item.id)).toBe(expected);
      expect(data.counters.get(`job_work_send:${item.id}`)).toBe(expected);
    }
    expect(data.counters.has("job_work_send:send-50")).toBe(false);
  });

  test("live counters everywhere skip the seed and its re-read", async () => {
    const sends = Array.from({ length: 50 }, (_, index) =>
      send({ id: `send-${String(index + 1).padStart(2, "0")}` }),
    );
    const data = bulkCloseDb({
      counters: Object.fromEntries(
        sends.map((item) => [`job_work_send:${item.id}`, 2]),
      ),
      legacyMax: {},
    });

    await data.db.transaction((tx) => closeSends(tx, "user-1", sends, at));

    const statements = businessStatements(data.queries);
    expect(statements).toHaveLength(5);
    expect(
      countStatements(statements, /^insert into `history_version_counters`/),
    ).toBe(0);
    expect(
      countStatements(statements, /^select .* from `history_version_counters`/),
    ).toBe(1);
    const insert = statements.find((query) =>
      query.startsWith("insert into `history` "),
    );
    const versions = sentVersions(insert ?? "");
    expect(versions.size).toBe(50);
    expect(versions.get("send-01")).toBe(3);
    expect(versions.get("send-50")).toBe(3);
  });

  test("sends that are already closed write nothing at all", async () => {
    const sends = Array.from({ length: 50 }, (_, index) =>
      send({
        id: `send-${String(index + 1).padStart(2, "0")}`,
        closedManually: true,
      }),
    );
    const data = bulkCloseDb({ counters: {}, legacyMax: {} });

    await data.db.transaction((tx) => closeSends(tx, "user-1", sends, at));

    expect(businessStatements(data.queries)).toHaveLength(0);
  });

  test("oversized records split into byte-bounded chunks", async () => {
    // Each record carries about 200 KB, so against the doubled worst-case
    // escaping estimate the 1,000,000-byte statement bound fits two record
    // updates per chunk but only one history row (data plus its before
    // snapshot) per chunk. The override applies after validation so the
    // test can exceed the remarks field limit.
    const sends = Array.from({ length: 6 }, (_, index) => ({
      ...send({ id: `send-${index + 1}` }),
      remarks: "x".repeat(200_000),
    }));
    const data = bulkCloseDb({
      counters: Object.fromEntries(
        sends.map((item) => [`job_work_send:${item.id}`, 0]),
      ),
      legacyMax: {},
    });

    await data.db.transaction((tx) => closeSends(tx, "user-1", sends, at));

    const statements = businessStatements(data.queries);
    const recordUpdates = statements.filter((query) =>
      query.startsWith("update `operation_records`"),
    );
    expect(recordUpdates).toHaveLength(3);
    for (const update of recordUpdates) {
      expect(occurrences(update, /when 'send-/g)).toBe(2);
    }
    const historyInserts = statements.filter((query) =>
      query.startsWith("insert into `history` "),
    );
    expect(historyInserts).toHaveLength(6);
    for (const insert of historyInserts) {
      expect(occurrences(insert, /, 'job_work_send', /g)).toBe(1);
    }
    // Counter statements stay flat regardless of record size.
    expect(
      countStatements(statements, /^select .* from `history_version_counters`/),
    ).toBe(1);
    expect(
      countStatements(statements, /^update `history_version_counters`/),
    ).toBe(1);
    const versions = sentVersions(historyInserts.join("\n"));
    expect(versions.size).toBe(6);
    expect(versions.get("send-1")).toBe(1);
  });
});
