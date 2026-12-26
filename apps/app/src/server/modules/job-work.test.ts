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
} from "@kataria-syntex/shared/challan";
import type {
  ChallanRecord,
  JobWorkReceiveRecord,
  JobWorkSendRecord,
} from "@kataria-syntex/shared/challan";
import {
  buildChallanRecord,
  buildJobWorkReceiveRecord,
  buildJobWorkSendRecord,
} from "./operation-register-rules";
import {
  allocateReceiveCredits,
  assertSendEditSafe,
  closeJobWorkSend,
  closeSends,
  hydrateJobWorkSends,
  jobWorkSendProgress,
  receivesForSends,
  validateSendLinks,
} from "./job-work";
import {
  changeOperationDeletion,
  listChallanSeriesSettings,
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
 * Answers operation-record reads by SQL shape: send lookups by id in-list,
 * receive lookups by the json_quote send ids they name, and transaction
 * control statements with empty rows.
 */
function creditDatabase(options: {
  sends: JobWorkSendRecord[];
  receives: JobWorkReceiveRecord[];
}) {
  const queries: string[] = [];
  const sendRows = options.sends.map((send) => ({
    id: send.id,
    kind: "job_work_send",
    company_id: send.companyId,
    date: send.date,
    data: JSON.stringify(send),
    updated_at: send.updatedAt,
    deleted_at: null,
  }));
  const receiveRows = options.receives.map((receive) => ({
    id: receive.id,
    kind: "job_work_receive",
    company_id: receive.companyId,
    date: receive.date,
    data: JSON.stringify(receive),
    updated_at: receive.updatedAt,
    deleted_at: null,
  }));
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
      let selected: Row[] = [];
      if (query.includes("json_contains")) {
        const listed = [
          ...query.matchAll(/json_quote\('((?:[^']|'')*)'\)/g),
        ].map((match) => (match[1] ?? "").replace(/''/g, "'"));
        selected = receiveRows.filter((row) => {
          const receive = options.receives.find((item) => item.id === row.id);
          return receive?.sendLinks.some((link) =>
            listed.includes(link.sendId),
          );
        });
      } else if (query.includes("`operation_records`.`id` in (")) {
        const listed = [...query.matchAll(/'((?:[^']|'')*)'/g)].map((match) =>
          (match[1] ?? "").replace(/''/g, "'"),
        );
        selected = sendRows.filter((row) => listed.includes(String(row.id)));
      } else if (query.includes("from `operation_records`")) {
        selected = [...sendRows, ...receiveRows];
      }
      const fields = selectedFields(query);
      return Response.json(
        {
          rows: selected.map((row) =>
            fields.map((field) =>
              row[field] == null ? null : String(row[field]),
            ),
          ),
          types: fields.map((name) => ({ name, type: "VARCHAR" })),
          rowsAffected: 0,
        },
        { headers: { "TiDB-Session": "job-work-credit-session" } },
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
        const partyMatch = new RegExp(
          `\`${table}\`\\.\`party_id\` = '((?:[^']|'')*)'`,
        ).exec(query);
        if (partyMatch) {
          const partyId = (partyMatch[1] ?? "").replace(/''/g, "'");
          selected = selected.filter((row) => row.party_id === partyId);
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

describe("challan validation", () => {
  test("return and RT1 are rejected and custom challans reject order links", () => {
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
        seriesCode: "BOX",
        rows: [{ ...baseFields.rows[0], boxNo: "BOX-1" }],
      }),
    ).toBe(true);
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

  test("a receive saves direct rows without assigning box numbers or batches", () => {
    const record = buildJobWorkReceiveRecord(
      jobWorkReceiveSaveSchema.parse({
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
    );
    expect(record.rows[0]?.boxNo).toBe("");
    expect(record.rows[0] && "batchId" in record.rows[0]).toBe(false);
    expect(record.rows[1]?.boxNo).toBe("BOX-99");
    expect(record).toMatchObject({
      receiveNo: "JWR-2",
      totalGoodKg: 8,
      totalRejectKg: 2,
      totalCones: 7,
      totalNetKg: 10,
    });
  });

  test("receive tare combines per-cone and per-row items with base tare and direct overrides", () => {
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
    const record = buildJobWorkReceiveRecord(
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

describe("challan tare", () => {
  test("a direct row with typed tare ignores header tare and row base tare", () => {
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
              key: "direct",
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
              key: "formula",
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
    // Direct row keeps its typed 0.6 kg less. Formula row uses 5 * 0.1 +
    // 0.3 + 0.2 = 1 kg.
    expect(record).toMatchObject({
      totalRows: 2,
      totalGrossKg: 20,
      totalLessKg: 1.6,
      totalNetKg: 18.4,
    });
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

  test("a receive whose links span send lookup batches is returned and credited once", async () => {
    const sends = Array.from({ length: 201 }, (_, index) =>
      send({
        id: `send-${index + 1}`,
        sendNo: `JW1-${index + 1}`,
        totalNetKg: 20,
        totalCones: 10,
      }),
    );
    const shared = receive({
      id: "receive-shared",
      sendLinks: [
        { sendId: "send-1", sendNo: "JW1-1" },
        { sendId: "send-201", sendNo: "JW1-201" },
      ],
      totalGoodKg: 12,
      totalRejectKg: 0,
      totalCones: 5,
      totalGrossKg: 12,
      totalLessKg: 0,
      totalNetKg: 12,
    });
    const data = database({
      operation_records: [{ id: shared.id, data: JSON.stringify(shared) }],
    });
    const receives = await receivesForSends(
      data.db,
      company,
      sends.map((item) => item.id),
    );
    expect(receives).toHaveLength(1);
    expect(receives[0]?.id).toBe("receive-shared");
    const credits = allocateReceiveCredits(sends, receives);
    expect(credits.get("send-1")).toEqual({
      receivedGoodKg: 12,
      receivedRejectKg: 0,
      receivedCones: 5,
    });
    expect(credits.get("send-201")).toEqual({
      receivedGoodKg: 0,
      receivedRejectKg: 0,
      receivedCones: 0,
    });
    expect(
      data.queries.filter((query) => query.includes("json_contains")),
    ).toHaveLength(2);
  });

  test("a sibling's earlier receive takes its share of a shared receive", async () => {
    const sendA = send({
      id: "send-a",
      sendNo: "JW1-1",
      totalNetKg: 20,
      totalCones: 5,
      totalGrossKg: 20,
    });
    const sendB = send({
      id: "send-b",
      sendNo: "JW1-2",
      totalNetKg: 20,
      totalCones: 5,
      totalGrossKg: 20,
    });
    const recvB = receive({
      id: "recv-b",
      date: "2026-11-03",
      sendLinks: [{ sendId: "send-b", sendNo: "JW1-2" }],
      totalGoodKg: 15,
      totalRejectKg: 0,
      totalCones: 5,
      totalGrossKg: 15,
      totalLessKg: 0,
      totalNetKg: 15,
    });
    const recvShared = receive({
      id: "recv-shared",
      date: "2026-11-04",
      sendLinks: [
        { sendId: "send-b", sendNo: "JW1-2" },
        { sendId: "send-a", sendNo: "JW1-1" },
      ],
      totalGoodKg: 12,
      totalRejectKg: 0,
      totalCones: 5,
      totalGrossKg: 12,
      totalLessKg: 0,
      totalNetKg: 12,
    });
    const data = creditDatabase({
      sends: [sendA, sendB],
      receives: [recvB, recvShared],
    });
    const [hydrated] = await hydrateJobWorkSends(data.db, [sendA]);
    expect(hydrated).toMatchObject({
      id: "send-a",
      receivedGoodKg: 7,
      receivedCones: 5,
      pendingKg: 13,
      pendingStatus: "partial",
    });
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

  test("validateSendLinks credits a shared receive with its sibling sends", async () => {
    const sendA = send({
      id: "send-a",
      sendNo: "JW1-1",
      totalNetKg: 20,
      totalCones: 5,
      totalGrossKg: 20,
    });
    const sendB = send({
      id: "send-b",
      sendNo: "JW1-2",
      totalNetKg: 20,
      totalCones: 5,
      totalGrossKg: 20,
    });
    const recvShared = receive({
      id: "recv-shared",
      date: "2026-11-04",
      sendLinks: [
        { sendId: "send-b", sendNo: "JW1-2" },
        { sendId: "send-a", sendNo: "JW1-1" },
      ],
      totalGoodKg: 20,
      totalRejectKg: 0,
      totalCones: 5,
      totalGrossKg: 20,
      totalLessKg: 0,
      totalNetKg: 20,
    });
    const data = creditDatabase({
      sends: [sendA, sendB],
      receives: [recvShared],
    });
    const result = await data.db.transaction((tx) =>
      validateSendLinks(tx, company, "worker-1", [{ sendId: "send-a" }]),
    );
    expect(result.map((item) => item.id)).toEqual(["send-a"]);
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
    const blankSettings = await listChallanSeriesSettings(
      blank.db,
      company,
      "2026-11-26",
    );
    expect(
      blankSettings.find((setting) => setting.series === "JW1"),
    ).toMatchObject({
      prefix: "",
      suffix: "/26",
      nextNumber: "3/26",
    });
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

  test("series settings scan issued sends when no counter row exists", async () => {
    const data = database({
      operation_records: [
        { data: JSON.stringify(send({ sendNo: "JW1-4" })) },
        { data: JSON.stringify(challan("delivery", { challanNo: "DC1-9" })) },
      ],
    });
    const settings = await listChallanSeriesSettings(
      data.db,
      company,
      "2026-11-26",
    );
    expect(settings.find((setting) => setting.series === "JW1")).toMatchObject({
      nextNumber: "JW1-5",
    });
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
  };

  test("a send saves with a JW1 number", async () => {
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
  });

  test("closing a send bumps its revision", async () => {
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
  });

  test("a receive saves direct rows and its JWR number without stock writes", async () => {
    const data = database(authority);
    const input = jobWorkReceiveSaveSchema.parse({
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
            boxNo: "BOX-1",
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
    expect(insert).toContain("BOX-1");
    expect(
      data.queries.some((query) =>
        /^(insert into|update|delete from) `(batches|operation_box_links|operation_batch_allocations)`/.test(
          query,
        ),
      ),
    ).toBe(false);
  });

  test("a send and a receive save the job worker's delivery address from the saved location", async () => {
    const locations = [
      {
        id: "loc-1",
        party_id: "worker-1",
        title: "Unit 1",
        address: "Unit 1, GIDC",
      },
    ];
    const sendInput = jobWorkSendSaveSchema.parse({
      revision: null,
      reason: "",
      fields: {
        companyId: company,
        date: "2026-11-26",
        jobWorkerId: "worker-1",
        jobWorkerName: "Forged",
        deliveryLocationId: "loc-1",
        deliveryLocationLabel: "Forged address",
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
            lessKg: "0",
          },
        ],
      },
    });
    const sendData = referenceDatabase({ ...authority, locations });
    await expect(
      saveOperationRecord(
        sendData.db,
        auth,
        { kind: "job_work_send", input: sendInput },
        null,
        opRef,
      ),
    ).resolves.toMatchObject({ id: expect.any(String) });
    const sendInsert = sendData.queries.find((query) =>
      query.startsWith("insert into `operation_records`"),
    );
    expect(sendInsert).toContain("Unit 1, GIDC");
    expect(sendInsert).not.toContain("Forged address");
    expect(
      sendData.queries.find((query) => query.includes("from `locations`")),
    ).toContain("for update");

    const receiveInput = jobWorkReceiveSaveSchema.parse({
      revision: null,
      reason: "",
      fields: {
        companyId: company,
        date: "2026-11-26",
        jobWorkerId: "worker-1",
        jobWorkerName: "Forged",
        deliveryLocationId: "loc-1",
        deliveryLocationLabel: "Forged address",
        rows: [
          {
            key: "row-1",
            boxNo: "BOX-1",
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
    const receiveData = referenceDatabase({ ...authority, locations });
    await expect(
      saveOperationRecord(
        receiveData.db,
        auth,
        { kind: "job_work_receive", input: receiveInput },
        null,
        opRef,
      ),
    ).resolves.toMatchObject({ id: expect.any(String) });
    const receiveInsert = receiveData.queries.find((query) =>
      query.startsWith("insert into `operation_records`"),
    );
    expect(receiveInsert).toContain("Unit 1, GIDC");
    expect(receiveInsert).not.toContain("Forged address");
  });

  test("a job work save rejects a delivery address that belongs to another party", async () => {
    const locations = [
      { id: "loc-other", party_id: "worker-2", address: "Other address" },
    ];
    const input = jobWorkSendSaveSchema.parse({
      revision: null,
      reason: "",
      fields: {
        companyId: company,
        date: "2026-11-26",
        jobWorkerId: "worker-1",
        jobWorkerName: "Rainbow Dyeing",
        deliveryLocationId: "loc-other",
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
            lessKg: "0",
          },
        ],
      },
    });
    const data = referenceDatabase({ ...authority, locations });
    await expect(
      saveOperationRecord(
        data.db,
        auth,
        { kind: "job_work_send", input },
        null,
        opRef,
      ),
    ).rejects.toMatchObject({ code: "invalid_request", status: 400 });
    expect(
      data.queries.some((query) =>
        query.startsWith("insert into `operation_records`"),
      ),
    ).toBe(false);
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
});

function closeDb() {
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
      queries.push(body.query);
      return Response.json(
        { rows: [], types: [], rowsAffected: 1 },
        { headers: { "TiDB-Session": "job-work-test-session" } },
      );
    },
  });
  return { db: drizzle({ client }), queries };
}

const businessStatements = (queries: string[]) =>
  queries.filter((query) => query !== "BEGIN" && query !== "COMMIT");

const occurrences = (text: string, pattern: RegExp) =>
  [...text.matchAll(pattern)].length;

describe("closeSends bulk statement budget", () => {
  test("closing 50 linked sends writes one record update and skips closed sends", async () => {
    const sends = Array.from({ length: 50 }, (_, index) =>
      send({ id: `send-${String(index + 1).padStart(2, "0")}` }),
    );
    // One send is already closed and must be skipped entirely.
    sends[49] = send({ id: "send-50", closedManually: true });
    const data = closeDb();

    await data.db.transaction((tx) => closeSends(tx, sends, at));

    const statements = businessStatements(data.queries);
    expect(statements).toHaveLength(1);
    const recordUpdate = statements[0] ?? "";
    expect(recordUpdate.startsWith("update `operation_records`")).toBe(true);
    expect(occurrences(recordUpdate, /when 'send-/g)).toBe(49);
    expect(occurrences(recordUpdate, /closedManually/g)).toBe(49);
    expect(recordUpdate).not.toContain("send-50");
  });

  test("sends that are already closed write nothing at all", async () => {
    const sends = Array.from({ length: 50 }, (_, index) =>
      send({
        id: `send-${String(index + 1).padStart(2, "0")}`,
        closedManually: true,
      }),
    );
    const data = closeDb();

    await data.db.transaction((tx) => closeSends(tx, sends, at));

    expect(businessStatements(data.queries)).toHaveLength(0);
  });

  test("oversized records split into byte-bounded chunks", async () => {
    // Each record carries about 200 KB, so against the doubled worst-case
    // escaping estimate the 1,000,000-byte statement bound fits two record
    // updates per chunk. The override applies after validation so the test can
    // exceed the remarks field limit.
    const sends = Array.from({ length: 6 }, (_, index) => ({
      ...send({ id: `send-${index + 1}` }),
      remarks: "x".repeat(200_000),
    }));
    const data = closeDb();

    await data.db.transaction((tx) => closeSends(tx, sends, at));

    const statements = businessStatements(data.queries);
    const recordUpdates = statements.filter((query) =>
      query.startsWith("update `operation_records`"),
    );
    expect(recordUpdates).toHaveLength(3);
    for (const update of recordUpdates) {
      expect(occurrences(update, /when 'send-/g)).toBe(2);
    }
  });
});
