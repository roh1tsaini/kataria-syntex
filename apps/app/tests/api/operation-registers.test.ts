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
  seriesCode: "SMP",
  customHeading: "Sample Pass",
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
      baseTareKg: "",
      lessKg: "0",
      orderId: null,
      orderLineId: null,
      lotId: null,
    },
  ],
  updatedAt: nowIso,
  revision: 1,
  reason: "",
  challanNo: "SMP-1",
  financialYear: "FY 2026-27",
  finishLineIds: [],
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
    seriesCode: "SMP",
    customHeading: "Sample Pass",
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
        lessKg: "0",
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

  test("challan update rejects blank edit reason with 400", async () => {
    mockSql();

    const res = await app.request(
      "/api/challans/ch-1",
      {
        method: "PUT",
        headers: opHeaders,
        body: JSON.stringify({
          ...validChallanBody,
          revision: 1,
          reason: "   ",
        }),
      },
      databaseEnv,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      error: "operation_challan_reason_required",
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
      (await attempt({ challanType: "return", seriesCode: "RT1" })).status,
    ).toBe(400);
    const reservedCustom = await attempt({
      challanType: "custom",
      seriesCode: "LOT",
      customHeading: "Gate pass",
    });
    expect(reservedCustom.status).toBe(400);
    expect(await reservedCustom.json()).toMatchObject({
      error: "invalid_request",
    });
    expect(
      (
        await attempt({
          challanType: "custom",
          seriesCode: "CH1",
          customHeading: "Gate pass",
          rows: [{ ...validChallanBody.fields.rows[0], orderId: "order-1" }],
        })
      ).status,
    ).toBe(400);
  });

  test("challan staff read and save series settings", async () => {
    const queries = mockSql();

    const getSettings = await app.request(
      `/api/challans/series-settings?company=${companyId}&date=2026-11-26`,
      { headers: baseHeaders },
      databaseEnv,
    );
    expect(getSettings.status).toBe(200);
    const settingsBody = (await getSettings.json()) as {
      settings: Array<{
        series: string;
        prefix: string;
        suffix: string;
        resetOnFinancialYear: boolean;
        nextNumber: string;
        financialYear: string;
      }>;
    };
    expect(settingsBody.settings[0]).toMatchObject({
      series: "DC1",
      prefix: "DC1",
      suffix: "",
      nextNumber: "DC1-1",
      financialYear: "FY 2026-27",
    });

    const putSettings = await app.request(
      "/api/challans/series-settings",
      {
        method: "PUT",
        headers: baseHeaders,
        body: JSON.stringify({
          companyId,
          settings: [
            {
              series: "DC1",
              resetOnFinancialYear: true,
              prefix: "KS/",
              suffix: "/26",
            },
          ],
        }),
      },
      databaseEnv,
    );
    expect(putSettings.status).toBe(200);
    const insert = queries.find((q) =>
      /insert into `operation_series_settings`/.test(q),
    );
    expect(insert).toBeDefined();
    expect(insert).toContain("`prefix`");
    expect(insert).toContain("`suffix`");
    expect(insert).toContain("KS/");
    expect(insert).toContain("/26");
    expect(insert).toContain("case when values(`prefix`) is null");

    const putRt1 = await app.request(
      "/api/challans/series-settings",
      {
        method: "PUT",
        headers: baseHeaders,
        body: JSON.stringify({
          companyId,
          settings: [{ series: "LOT", resetOnFinancialYear: false }],
        }),
      },
      databaseEnv,
    );
    expect(putRt1.status).toBe(400);
    expect(await putRt1.json()).toMatchObject({ error: "invalid_request" });
  });
});
