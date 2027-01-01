import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { NO_ACCESS } from "@kataria-syntex/shared/access";
import { app } from "../../src/server/index";
import type { Env } from "../../src/server/env";
import { APP_VERSION } from "../../src/server/lib/app-version";
import { registerScope } from "../../src/server/lib/register-read";

type Row = Record<string, string | number | null>;
type Field = { table: string | null; column: string; name: string };

const token = "A".repeat(43);
const operationId = "b146e1e0-d7cb-4ee4-bd2c-139d5826a7b4";
const companyId = "company-id";
const nowIso = new Date().toISOString();
const futureIso = new Date(Date.now() + 30 * 86_400_000).toISOString();
const databaseEnv = {
  DATABASE_URL: "mysql://test:test@database.example.invalid/test",
} as Env;

const baseHeaders = {
  Authorization: `Bearer ${token}`,
  "X-App-Version": APP_VERSION,
  "Content-Type": "application/json",
};

const opHeaders = {
  ...baseHeaders,
  "X-Operation-Id": operationId,
  "X-Operation-Created-At": nowIso,
};

function selectedFields(query: string): Field[] {
  const list = /^select (.+?) from /i.exec(query)?.[1];
  if (!list) return [];
  const fromTable = /from `([^`]+)`/i.exec(query)?.[1] ?? null;
  return list.split(", ").map((field) => {
    const matches = [...field.matchAll(/`([^`]+)`\.`([^`]+)`/g)];
    const last = matches.at(-1);
    const plain = /^`([^`]+)`$/.exec(field)?.[1];
    const alias = / as `([^`]+)`$/i.exec(field)?.[1];
    const column = last?.[2] ?? plain ?? field;
    return {
      table: last?.[1] ?? fromTable,
      column,
      name: alias ?? column,
    };
  });
}

const sampleChallanRecord = {
  id: "ch-1",
  companyId,
  challanType: "custom" as const,
  typeId: "smp",
  typeName: "Sample Pass",
  date: "2026-11-26",
  partyId: "party-1",
  partyName: "Party",
  deliveryLocationId: null,
  deliveryLocationLabel: "",
  tareItems: [],
  remarks: "",
  rows: [
    {
      key: "r1",
      boxNo: "",
      lotNo: "KS-101",
      denier: "150D/48",
      colorId: null,
      colorLabel: "",
      bags: "1",
      cones: "10",
      grossKg: "10",
      packingTareKg: "0",
      skipTareIds: [],
      packType: "box",
      orderId: null,
      lotId: null,
    },
  ],
  updatedAt: nowIso,
  revision: 1,
  reason: "",
  challanNo: "SMP-1",
  financialYear: "FY 2026-27",
  finishOrderIds: [],
  totalRows: 1,
  totalBags: 1,
  totalCones: 10,
  totalGrossKg: 10,
  totalLessKg: 0,
  totalNetKg: 10,
};

function mockSql(
  options: {
    operationScope?: string;
  } = {},
) {
  const tables: Record<string, Row> = {
    users: {
      id: "staff-1",
      name: "Staff",
      phone: "+919987654321",
      email: null,
      role: "staff",
      access: JSON.stringify({
        ...NO_ACCESS,
        challans: "edit",
        job_work: "view",
        delete: true,
      }),
      status: "active",
      auth_version: 1,
      created_at: nowIso,
    },
    challan_types: {
      id: "smp",
      company_id: companyId,
      name: "Sample Pass",
      prefix: "SMP",
      suffix: "",
      terms: null,
      reset_on_financial_year: 0,
      created_at: nowIso,
      updated_at: nowIso,
    },
    devices: {
      id: "device",
      label: "Browser",
      platform: "web",
      revoked_at: null,
      last_seen_at: nowIso,
    },
    sessions: {
      id: "session",
      revoked_at: null,
      expires_at: futureIso,
    },
    companies: { id: companyId, name: "Company", deleted_at: null },
    parties: {
      id: "party-1",
      name: "Party",
      deleted_at: null,
    },
    colors: {
      id: "color-1",
      name: "Blue",
      created_at: nowIso,
      updated_at: nowIso,
      deleted_at: null,
    },
    operation_sequences: {
      scope: companyId,
      series: "DC1",
      financial_year: "",
      next_number: 1,
    },
    challan_numbers: {
      record_id: "ch-1",
      company_id: companyId,
      type_id: "smp",
      financial_year: "2026-27",
      challan_no: "SMP-1",
      number: 1,
    },
    operation_series_settings: {
      company_id: companyId,
      series: "DC1",
      reset_on_financial_year: 0,
      updated_at: nowIso,
    },
    operation_records: {
      id: "ch-1",
      kind: "challan",
      company_id: companyId,
      date: "2026-11-26",
      data: JSON.stringify(sampleChallanRecord),
      updated_at: nowIso,
      deleted_at: null,
    },
    ...(options.operationScope && {
      stock_operations: {
        user_id: "staff-1",
        id: operationId,
        scope: options.operationScope,
        created_at: nowIso,
        state: "committed",
        result_version: 1,
        result: JSON.stringify({ id: "saved-1" }),
      },
    }),
  };

  const queries: string[] = [];

  spyOn(globalThis, "fetch").mockImplementation((async (
    _url: string | URL | Request,
    init?: RequestInit,
  ) => {
    const parsed = JSON.parse(String(init?.body ?? "{}")) as { query: string };
    const query = parsed.query;
    queries.push(query);
    const fields = selectedFields(query);
    if (/^(begin|commit|rollback)$/i.test(query)) {
      return Response.json(
        { rows: [], types: [], rowsAffected: 0 },
        { headers: { "TiDB-Session": "api-test-session" } },
      );
    }
    if (/^select/i.test(query)) {
      const fromTable = /from `([^`]+)`/i.exec(query)?.[1] ?? "";
      // Who has a number, read out of that challan's own saved text.
      if (/from `challan_numbers` inner join/.test(query))
        return Response.json(
          {
            rows: [["SMP-1", "Party", null, "2026-11-26", null]],
            types: ["challan_no", "party", "worker", "date", "deleted_at"].map(
              (name) => ({ name, type: "VARCHAR" }),
            ),
            rowsAffected: 1,
          },
          { headers: { "TiDB-Session": "api-test-session" } },
        );
      if (/sum\(/i.test(query) || /count\(\*\)/i.test(query)) {
        return Response.json(
          {
            rows: [
              fields.map((field) =>
                field.name === "total" || field.name === "count" ? "0" : "0",
              ),
            ],
            types: fields.map((field) => ({ name: field.name, type: "INT" })),
            rowsAffected: 0,
          },
          { headers: { "TiDB-Session": "api-test-session" } },
        );
      }
      if (fromTable === "operation_records" && query.includes("order by")) {
        return Response.json(
          {
            rows: [],
            types: fields.map((f) => ({ name: f.name, type: "VARCHAR" })),
            rowsAffected: 0,
          },
          { headers: { "TiDB-Session": "api-test-session" } },
        );
      }
      const sourceTable = tables[fromTable];
      const row = fields.map((f) => {
        const tbl = (f.table && tables[f.table]) || sourceTable;
        const val = tbl?.[f.column];
        return val == null ? null : String(val);
      });
      return Response.json(
        {
          rows: sourceTable ? [row] : [],
          types: fields.map((f) => ({
            name: f.name,
            type:
              typeof ((f.table && tables[f.table]) || sourceTable)?.[
                f.column
              ] === "number"
                ? "INT"
                : "VARCHAR",
          })),
          rowsAffected: 1,
        },
        { headers: { "TiDB-Session": "api-test-session" } },
      );
    }
    return Response.json(
      { rows: [], types: [], rowsAffected: 1 },
      { headers: { "TiDB-Session": "api-test-session" } },
    );
  }) as unknown as typeof fetch);

  return queries;
}

afterEach(() => {
  (globalThis.fetch as { mockRestore?: () => void }).mockRestore?.();
});

const validChallanBody = {
  revision: null,
  reason: "",
  fields: {
    companyId,
    challanType: "custom",
    typeId: "smp",
    typeName: "Sample Pass",
    date: "2026-11-26",
    partyId: "party-1",
    partyName: "Party",
    deliveryLocationId: null,
    deliveryLocationLabel: "",
    remarks: "",
    rows: [
      {
        key: "r1",
        boxNo: "",
        lotNo: "KS-101",
        denier: "150D/48",
        colorId: null,
        colorLabel: "",
        bags: "1",
        cones: "10",
        grossKg: "10",
        packingTareKg: "0",
        skipTareIds: [],
        packType: "box",
      },
    ],
  },
};

describe("operation register HTTP routes", () => {
  test("a matching save operation confirms the write only for its workflow and timestamp", async () => {
    mockSql({ operationScope: "challan.save" });
    for (const [path, createdAt, expected] of [
      ["challans", nowIso, { status: "committed", result: { id: "saved-1" } }],
      ["challans", futureIso, { status: "unknown" }],
      ["job-work/records", nowIso, { status: "unknown" }],
    ] as const) {
      const query = new URLSearchParams({ createdAt });
      const response = await app.request(
        `/api/${path}/operations/${operationId}?${query}`,
        { headers: baseHeaders },
        databaseEnv,
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(expected);
    }
  });

  test("challan staff read and write challan registers", async () => {
    mockSql();

    const readChallanList = await app.request(
      `/api/challans?company=${companyId}`,
      { headers: baseHeaders },
      databaseEnv,
    );
    expect(readChallanList.status).toBe(200);

    const createChallan = await app.request(
      "/api/challans",
      {
        method: "POST",
        headers: opHeaders,
        body: JSON.stringify(validChallanBody),
      },
      databaseEnv,
    );
    expect(createChallan.status).toBe(201);
  });

  test("challan detail and routes validate request headers and cursor scope", async () => {
    mockSql();

    const detailRes = await app.request(
      `/api/challans/ch-1?company=${companyId}`,
      { headers: baseHeaders },
      databaseEnv,
    );
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as {
      record: typeof sampleChallanRecord;
    };
    expect(detail.record.id).toBe("ch-1");

    const missingOp = await app.request(
      "/api/challans",
      {
        method: "POST",
        headers: baseHeaders,
        body: JSON.stringify(validChallanBody),
      },
      databaseEnv,
    );
    expect(missingOp.status).toBe(400);

    const wrongScope = await registerScope(
      { userId: "staff-1", authVersion: 1 } as never,
      "operation:job_work",
      { company: companyId, sort: "date", direction: "desc" },
    );
    const badCursor = encodeURIComponent(
      JSON.stringify({ scope: wrongScope, id: "ch-1", date: "2026-11-26" }),
    );
    const cursorRes = await app.request(
      `/api/challans?company=${companyId}&cursor=${badCursor}`,
      { headers: baseHeaders },
      databaseEnv,
    );
    expect(cursorRes.status).toBe(400);
  });

  test("a saved challan keeps its type", async () => {
    mockSql();

    const res = await app.request(
      "/api/challans/ch-1",
      {
        method: "PUT",
        headers: opHeaders,
        body: JSON.stringify({
          ...validChallanBody,
          revision: 1,
          reason: "",
          fields: { ...validChallanBody.fields, typeId: "another-type" },
        }),
      },
      databaseEnv,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      error: "challan_type_fixed",
    });
  });

  test("return challans and custom order links are rejected", async () => {
    mockSql();
    const attempt = (fields: object) =>
      app.request(
        "/api/challans",
        {
          method: "POST",
          headers: opHeaders,
          body: JSON.stringify({
            revision: null,
            reason: "",
            fields: { ...validChallanBody.fields, ...fields },
          }),
        },
        databaseEnv,
      );
    expect(
      (await attempt({ challanType: "return", typeId: "rt1" })).status,
    ).toBe(400);
    // The type says what it does, so a challan cannot claim otherwise.
    const mismatched = await attempt({ challanType: "delivery" });
    expect(mismatched.status).toBe(400);
    expect(await mismatched.json()).toMatchObject({
      error: "invalid_request",
    });
    expect(
      (
        await attempt({
          challanType: "custom",
          typeId: "ch1",
          typeName: "Gate pass",
          rows: [{ ...validChallanBody.fields.rows[0], orderId: "order-1" }],
        })
      ).status,
    ).toBe(400);
  });

  test("a typed number is checked before the save and again inside it", async () => {
    const queries = mockSql();
    const ask = (query: string, type = "smp") =>
      app.request(
        `/api/challans/types/${type}/number?company=${companyId}&${query}`,
        { headers: baseHeaders },
        databaseEnv,
      );
    const holder = {
      challanNo: "SMP-1",
      name: "Party",
      date: "2026-11-26",
      deleted: false,
    };
    const checked = await ask("date=2026-11-26&number=1");
    expect(checked.status).toBe(200);
    expect(await checked.json()).toMatchObject({ holder, next: 2, after: 2 });
    for (const bad of [
      "date=2026-11-26&number=0",
      "date=2026-11-26&number=1.5",
      "date=2026-11-26&number=1000000000",
      "date=2026-11-26",
      "number=4",
    ])
      expect((await ask(bad)).status).toBe(400);

    const save = (typedNumber: object, more: object = {}) =>
      app.request(
        "/api/challans",
        {
          method: "POST",
          headers: { ...opHeaders, "X-Operation-Id": crypto.randomUUID() },
          body: JSON.stringify({
            revision: null,
            reason: "",
            typedNumber,
            ...more,
            fields: {
              ...validChallanBody.fields,
              challanType: "custom",
              typeId: "smp",
            },
          }),
        },
        databaseEnv,
      );
    const refused = await save({ number: 1 });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({
      error: "challan_number_taken",
      holder,
    });
    expect(
      queries.some((query) => /insert into `operation_records`/.test(query)),
    ).toBe(false);
    for (const bad of [{ number: 0 }, { number: "JE-4" }, {}])
      expect((await save(bad)).status).toBe(400);
    // A draft has no number of its own.
    expect((await save({ number: 4 }, { draftId: "draft-1" })).status).toBe(
      400,
    );
  });

  test("challan staff read, add, set up and delete challans in settings", async () => {
    const queries = mockSql();
    const read = await app.request(
      `/api/challans/types?company=${companyId}&date=2026-11-26`,
      { headers: baseHeaders },
      databaseEnv,
    );
    expect(read.status).toBe(200);
    expect(await read.json()).toEqual({
      types: [
        expect.objectContaining({ id: "delivery", ready: false }),
        expect.objectContaining({ id: "job_work", ready: false }),
        {
          id: "smp",
          name: "Sample Pass",
          challanType: "custom",
          prefix: "SMP",
          suffix: "",
          terms: "",
          resetOnFinancialYear: false,
          // The count steps over SMP-1, which a challan already has.
          nextNumber: 2,
          nextChallanNo: "SMP-2",
          ready: true,
        },
      ],
    });

    const type = {
      companyId,
      name: "Outward",
      prefix: "KS/",
      suffix: "/26",
      nextNumber: 41,
    };
    const send = (method: string, path: string, body: object) =>
      app.request(
        `/api/challans/types${path}`,
        { method, headers: baseHeaders, body: JSON.stringify(body) },
        databaseEnv,
      );
    expect((await send("POST", "", type)).status).toBe(201);
    const insert = queries.find((q) => /insert into `challan_types`/.test(q));
    expect(insert).toContain("KS/");
    expect(insert).toContain("/26");
    // The chosen first number starts both counters.
    expect(
      queries.find((q) => /insert into `operation_sequences`/.test(q)),
    ).toContain("41");

    expect((await send("POST", "", { ...type, name: " " })).status).toBe(400);
    expect((await send("POST", "", { ...type, nextNumber: 0 })).status).toBe(
      400,
    );
    // A custom one never takes a fixed name, whatever its case and spaces.
    for (const name of ["delivery challan", "Job Work  DeliveryChallan"])
      expect((await send("POST", "", { ...type, name })).status).toBe(409);
    // A fixed one is set up under its own id and keeps its name.
    const fixed = { ...type, name: "Job Work Delivery Challan" };
    expect((await send("PUT", "/job_work", fixed)).status).toBe(404);
    expect((await send("POST", "/job_work", type)).status).toBe(400);
    expect((await send("POST", "/job_work", fixed)).status).toBe(201);
    expect((await send("POST", "/smp", type)).status).toBe(400);
    expect(
      (
        await app.request(
          `/api/challans/types/smp?company=${companyId}`,
          { method: "DELETE", headers: baseHeaders },
          databaseEnv,
        )
      ).status,
    ).toBe(204);
    expect(
      (
        await app.request(
          `/api/challans/types/delivery?company=${companyId}`,
          { method: "DELETE", headers: baseHeaders },
          databaseEnv,
        )
      ).status,
    ).toBe(400);
  });
});
