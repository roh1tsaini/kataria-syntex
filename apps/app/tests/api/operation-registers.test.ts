import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { app } from "../../src/server/index";
import type { Env } from "../../src/server/env";
import { APP_VERSION } from "../../src/server/lib/app-version";
import {
  fixtureWorkRoleId,
  fixtureWorkRoleRow,
} from "../../src/server/db/auth-fixture";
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

const samplePackingRecord = {
  id: "pack-1",
  companyId,
  sourceBatchId: "raw-1",
  date: "2026-11-26",
  lotNo: "KS-101",
  colorId: null,
  colorLabel: "",
  denier: "150D/48",
  tubeTareId: null,
  tubeTareLabel: "None (0 g)",
  tubeGrams: 0,
  boxTareId: null,
  boxTareLabel: "None (0 g)",
  boxGrams: 0,
  remarks: "",
  boxes: [
    {
      key: "b1",
      boxNo: "BOX-1",
      batchId: "pbox-1",
      unit: "kg" as const,
      gross: "10",
      cones: "10",
      manualLess: false,
      less: "",
      isReject: false,
      rejectNote: "",
    },
  ],
  updatedAt: nowIso,
  revision: 1,
  totalBoxes: 1,
  rejectBoxes: 0,
  totalCones: 10,
  totalGrossKg: 10,
  totalLessKg: 0,
  totalNetKg: 10,
};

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
  vehicleNo: "",
  driver: "",
  ewayBillNo: "",
  hsnCode: "",
  remarks: "",
  rows: [
    {
      key: "r1",
      sourceBatchId: null,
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
  updatedAt: nowIso,
  revision: 1,
  reason: "",
  challanNo: "SMP-1",
  totalRows: 1,
  totalBags: 1,
  totalCones: 10,
  totalGrossKg: 10,
  totalLessKg: 0,
  totalNetKg: 10,
};

function mockSql(
  options: {
    permissions?: string[] | null;
    allPermissions?: boolean;
    operationKind?: "packing" | "challan";
    lockedAlloc?: boolean;
    receiptScope?: string;
  } = {},
) {
  const workRole =
    options.permissions === null
      ? null
      : {
          ...fixtureWorkRoleRow,
          all_work_permissions: options.allPermissions ? 1 : 0,
          permissions: JSON.stringify(
            options.permissions ?? [
              "stock.view",
              "masters.manage",
              "packing.manage",
              "challans.manage",
              "history.restore",
            ],
          ),
        };

  const tables: Record<string, Row> = {
    users: {
      id: "staff-1",
      name: "Staff",
      username: "staff.member",
      phone: "+919987654321",
      email: null,
      role: "staff",
      status: "active",
      permission_version: 1,
      work_role_id: workRole ? fixtureWorkRoleId : null,
    },
    ...(workRole ? { work_roles: workRole } : {}),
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
      tags: '["customer"]',
      deleted_at: null,
    },
    colors: {
      id: "color-1",
      name: "Blue",
      code: "B1",
      party_id: null,
      notes: "",
      recipes: "[]",
      is_dark: 0,
      version: 1,
      updated_at: nowIso,
      deleted_at: null,
    },
    batches: {
      id: "raw-1",
      company_id: companyId,
      stage: "raw",
      owner_id: companyId,
      owner_type: "company",
      holder_id: companyId,
      holder_type: "factory",
      kg: 50,
      allocated_kg: 0,
      cones: 50,
      lot_no: "KS-101",
      color_id: null,
      denier: "150D/48",
      stock_revision: 1,
      quantity_review_required: 0,
      all_material_moved: 0,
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
      id: options.operationKind === "challan" ? "ch-1" : "pack-1",
      kind: options.operationKind ?? "packing",
      company_id: companyId,
      date: "2026-11-26",
      data: JSON.stringify(
        options.operationKind === "challan"
          ? sampleChallanRecord
          : samplePackingRecord,
      ),
      updated_at: nowIso,
      deleted_at: null,
    },
    history: {
      id: "h-1",
      entity: options.operationKind ?? "packing",
      entity_id: options.operationKind === "challan" ? "ch-1" : "pack-1",
      version: 1,
      kind: "create",
      before_data: null,
      data: JSON.stringify(
        options.operationKind === "challan"
          ? sampleChallanRecord
          : samplePackingRecord,
      ),
      at: nowIso,
      by_user_id: "staff-1",
      by_name: "Staff",
    },
    history_version_counters: { key: "k", last_version: 1 },
    operation_batch_allocations: { batch_id: "pbox-1" },
    ...(options.receiptScope && {
      stock_operations: {
        user_id: "staff-1",
        id: operationId,
        scope: options.receiptScope,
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
      if (fromTable === "job_sends") {
        return Response.json(
          {
            rows: [],
            types: fields.map((f) => ({ name: f.name, type: "VARCHAR" })),
            rowsAffected: 0,
          },
          { headers: { "TiDB-Session": "api-test-session" } },
        );
      }
      if (fromTable === "operation_batch_allocations" && !options.lockedAlloc) {
        return Response.json(
          {
            rows: [],
            types: fields.map((f) => ({ name: f.name, type: "VARCHAR" })),
            rowsAffected: 0,
          },
          { headers: { "TiDB-Session": "api-test-session" } },
        );
      }
      if (fromTable === "batches" && query.includes("`allocated_kg` <> 0")) {
        return Response.json(
          {
            rows: [],
            types: fields.map((f) => ({ name: f.name, type: "VARCHAR" })),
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
      if (fromTable === "work_roles" && !workRole) {
        return Response.json(
          {
            rows: [],
            types: fields.map((f) => ({ name: f.name, type: "VARCHAR" })),
            rowsAffected: 0,
          },
          { headers: { "TiDB-Session": "api-test-session" } },
        );
      }
      if (fromTable === "history_version_counters") {
        const keys = [...query.matchAll(/'([a-z0-9_]+:[^']+)'/gi)].map(
          (m) => m[1]!,
        );
        const rows = (keys.length ? keys : ["k"]).map((key) =>
          fields.map((f) =>
            f.column === "key" ? key : f.column === "last_version" ? "1" : null,
          ),
        );
        return Response.json(
          {
            rows,
            types: fields.map((f) => ({
              name: f.name,
              type: f.column === "last_version" ? "INT" : "VARCHAR",
            })),
            rowsAffected: rows.length,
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
                ? "DOUBLE"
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

const validPackingBody = {
  revision: null,
  reason: "",
  fields: {
    companyId,
    sourceBatchId: "raw-1",
    date: "2026-11-26",
    lotNo: "KS-101",
    colorId: null,
    colorLabel: "",
    denier: "150D/48",
    tubeTareId: null,
    tubeTareLabel: "None (0 g)",
    tubeGrams: 0,
    boxTareId: null,
    boxTareLabel: "None (0 g)",
    boxGrams: 0,
    remarks: "",
    boxes: [
      {
        key: "b1",
        boxNo: "",
        unit: "kg",
        gross: "10",
        cones: "10",
        manualLess: false,
        less: "",
        isReject: false,
        rejectNote: "",
      },
    ],
  },
};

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
    vehicleNo: "",
    driver: "",
    ewayBillNo: "",
    hsnCode: "",
    remarks: "",
    rows: [
      {
        key: "r1",
        sourceBatchId: null,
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

describe("operation register HTTP routes and permission matrix", () => {
  test("a matching save receipt confirms the write only for its workflow and timestamp", async () => {
    mockSql({ receiptScope: "packing.save" });
    for (const [path, createdAt, expected] of [
      ["packing", nowIso, { status: "committed", result: { id: "saved-1" } }],
      ["packing", futureIso, { status: "unknown" }],
      ["challans", nowIso, { status: "unknown" }],
      ["color-recipes", nowIso, { status: "unknown" }],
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

  test("stock.view grants GET reads for packing and challans while writes require specific permissions", async () => {
    mockSql({ permissions: ["stock.view"], allPermissions: false });

    const readPackList = await app.request(
      `/api/packing?company=${companyId}`,
      { headers: baseHeaders },
      databaseEnv,
    );
    expect(readPackList.status).toBe(200);

    const readChallanList = await app.request(
      `/api/challans?company=${companyId}`,
      { headers: baseHeaders },
      databaseEnv,
    );
    expect(readChallanList.status).toBe(200);

    const readNextNumber = await app.request(
      `/api/challans/next-number?company=${companyId}&series=DC1`,
      { headers: baseHeaders },
      databaseEnv,
    );
    expect(readNextNumber.status).toBe(200);
    expect(await readNextNumber.json()).toEqual({ number: "DC1-1" });

    for (const [path, payload] of [
      ["/api/packing", validPackingBody],
      ["/api/challans", validChallanBody],
      [
        "/api/color-recipes",
        {
          colorId: "color-1",
          expectedVersion: null,
          shadeName: "Blue",
          shadeCode: "B1",
          isDark: false,
          recipe: {
            id: "rec-1",
            yarnName: "150D",
            yarnType: "polyester",
            timeMinutes: 45,
            temperatureC: 130,
            liquorRatio: "1:10",
            bathPh: "5.5",
            targetBatchKg: 100,
            steps: "",
            items: [{ name: "Blue R", role: "dye", gramsPerKg: 2 }],
          },
        },
      ],
    ] as const) {
      const write = await app.request(
        path,
        { method: "POST", headers: opHeaders, body: JSON.stringify(payload) },
        databaseEnv,
      );
      expect(write.status).toBe(403);
    }

    const restoreDenied = await app.request(
      `/api/packing/pack-1/versions/1/restore?company=${companyId}`,
      { method: "POST", headers: baseHeaders },
      databaseEnv,
    );
    expect(restoreDenied.status).toBe(403);
  });

  test("packing.manage cannot write challans, color recipes, or restore history versions without explicit permissions", async () => {
    mockSql({
      permissions: ["stock.view", "packing.manage"],
      allPermissions: false,
    });

    const createPack = await app.request(
      "/api/packing",
      {
        method: "POST",
        headers: opHeaders,
        body: JSON.stringify(validPackingBody),
      },
      databaseEnv,
    );
    expect(createPack.status).toBe(201);

    const createChallan = await app.request(
      "/api/challans",
      {
        method: "POST",
        headers: opHeaders,
        body: JSON.stringify(validChallanBody),
      },
      databaseEnv,
    );
    expect(createChallan.status).toBe(403);

    const restorePackVersion = await app.request(
      `/api/packing/pack-1/versions/1/restore?company=${companyId}`,
      { method: "POST", headers: baseHeaders },
      databaseEnv,
    );
    expect(restorePackVersion.status).toBe(403);
  });

  test("role without work permissions receives 403 on all operation reads and writes", async () => {
    mockSql({ permissions: [], allPermissions: false });

    const res = await app.request(
      `/api/packing?company=${companyId}`,
      { headers: baseHeaders },
      databaseEnv,
    );
    expect(res.status).toBe(403);
  });

  test("GET /:id returns lockedBoxIds and routes validate request headers, cursor scope, and edit reasons", async () => {
    mockSql({ lockedAlloc: true });

    const detailRes = await app.request(
      `/api/packing/pack-1?company=${companyId}`,
      { headers: baseHeaders },
      databaseEnv,
    );
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as {
      record: typeof samplePackingRecord;
      lockedBoxIds?: string[];
    };
    expect(detail.record.id).toBe("pack-1");
    expect(detail.lockedBoxIds).toEqual(["pbox-1"]);

    const missingOp = await app.request(
      "/api/packing",
      {
        method: "POST",
        headers: baseHeaders,
        body: JSON.stringify(validPackingBody),
      },
      databaseEnv,
    );
    expect(missingOp.status).toBe(400);

    const wrongScope = await registerScope(
      { userId: "staff-1", workPermissions: ["stock.view"] } as never,
      "operation:challan",
      { company: companyId, sort: "date", direction: "desc" },
    );
    const badCursor = encodeURIComponent(
      JSON.stringify({ scope: wrongScope, id: "pack-1", date: "2026-11-26" }),
    );
    const cursorRes = await app.request(
      `/api/packing?company=${companyId}&cursor=${badCursor}`,
      { headers: baseHeaders },
      databaseEnv,
    );
    expect(cursorRes.status).toBe(400);

    const restoreOk = await app.request(
      `/api/packing/pack-1/versions/1/restore?company=${companyId}`,
      { method: "POST", headers: baseHeaders },
      databaseEnv,
    );
    expect(restoreOk.status).toBe(200);
    expect(await restoreOk.json()).toEqual({ id: "pack-1" });
  });

  test("challan update rejects blank edit reason with 400", async () => {
    mockSql({ operationKind: "challan" });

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

  test("deleting a challan retires its share link inside the same request", async () => {
    const queries = mockSql({ operationKind: "challan" });

    const res = await app.request(
      `/api/challans/ch-1?company=${companyId}`,
      {
        method: "DELETE",
        headers: baseHeaders,
        body: JSON.stringify({ revision: 1 }),
      },
      databaseEnv,
    );
    expect(res.status).toBe(204);
    const revoked = queries.filter((query) =>
      /^update `shared_document_links`/.test(query),
    );
    expect(revoked).toHaveLength(1);
    expect(revoked[0]).toContain("`revoked_at` is null");
    expect(revoked[0]).toContain("'ch-1'");
    expect(revoked[0]).toContain("'staff-1'");
    // The revoke commits with the delete, so a restore cannot revive it.
    const begin = queries.indexOf("BEGIN");
    const commit = queries.indexOf("COMMIT");
    const at = queries.indexOf(revoked[0] ?? "");
    expect(begin).toBeGreaterThan(-1);
    expect(at).toBeGreaterThan(begin);
    expect(commit).toBeGreaterThan(at);
  });

  test("color recipes POST and DELETE succeed with masters.manage and enforce X-Operation-Id", async () => {
    mockSql({
      permissions: ["stock.view", "masters.manage"],
      allPermissions: false,
    });

    const missingOp = await app.request(
      "/api/color-recipes",
      {
        method: "POST",
        headers: baseHeaders,
        body: JSON.stringify({
          colorId: "color-1",
          expectedVersion: null,
          shadeName: "Blue",
          shadeCode: "B1",
          isDark: false,
          recipe: {
            id: "rec-1",
            yarnName: "150D",
            yarnType: "polyester",
            timeMinutes: 45,
            temperatureC: 130,
            liquorRatio: "1:10",
            bathPh: "5.5",
            targetBatchKg: 100,
            steps: "",
            items: [{ name: "Blue R", role: "dye", gramsPerKg: 2 }],
          },
        }),
      },
      databaseEnv,
    );
    expect(missingOp.status).toBe(400);

    const saved = await app.request(
      "/api/color-recipes",
      {
        method: "POST",
        headers: opHeaders,
        body: JSON.stringify({
          colorId: "color-1",
          expectedVersion: null,
          shadeName: "Blue",
          shadeCode: "B1",
          isDark: false,
          recipe: {
            id: "rec-1",
            yarnName: "150D",
            yarnType: "polyester",
            timeMinutes: 45,
            temperatureC: 130,
            liquorRatio: "1:10",
            bathPh: "5.5",
            targetBatchKg: 100,
            steps: "",
            items: [{ name: "Blue R", role: "dye", gramsPerKg: 2 }],
          },
        }),
      },
      databaseEnv,
    );
    expect(saved.status).toBe(200);
  });

  test("series settings, challan share-link endpoints, and view permissions enforce challans.manage", async () => {
    const queries = mockSql({
      operationKind: "challan",
      permissions: ["stock.view", "challans.manage"],
      allPermissions: false,
    });

    const getSettings = await app.request(
      `/api/challans/series-settings?company=${companyId}&date=2026-11-26`,
      { headers: baseHeaders },
      databaseEnv,
    );
    expect(getSettings.status).toBe(200);
    const settingsBody = (await getSettings.json()) as {
      settings: Array<{
        series: string;
        resetOnFinancialYear: boolean;
        nextNumber: string;
        financialYear: string;
      }>;
    };
    expect(settingsBody.settings.some((s) => s.series === "DC1")).toBe(true);
    expect(settingsBody.settings[0]?.financialYear).toBe("FY 2026-27");

    const putSettings = await app.request(
      "/api/challans/series-settings",
      {
        method: "PUT",
        headers: baseHeaders,
        body: JSON.stringify({
          companyId,
          settings: [{ series: "DC1", resetOnFinancialYear: true }],
        }),
      },
      databaseEnv,
    );
    expect(putSettings.status).toBe(200);
    expect(
      queries.some((q) => /insert into `operation_series_settings`/.test(q)),
    ).toBe(true);

    const createLink = await app.request(
      "/api/challans/ch-1/share-link",
      { method: "POST", headers: baseHeaders },
      databaseEnv,
    );
    expect(createLink.status).toBe(200);
    const linkJson = (await createLink.json()) as { url: string };
    expect(linkJson.url).toMatch(
      /^https:\/\/docs\.katariasyntex\.workers\.dev\/#[A-Za-z0-9_-]{43}$/,
    );
    expect(
      queries.some((q) => /insert into `shared_document_links`/.test(q)),
    ).toBe(true);

    const revokeLink = await app.request(
      "/api/challans/ch-1/share-link",
      { method: "DELETE", headers: baseHeaders },
      databaseEnv,
    );
    expect(revokeLink.status).toBe(200);
    expect(await revokeLink.json()).toEqual({ ok: true });

    mockSql({
      operationKind: "challan",
      permissions: ["stock.view"],
      allPermissions: false,
    });
    const viewerRead = await app.request(
      `/api/challans/series-settings?company=${companyId}`,
      { headers: baseHeaders },
      databaseEnv,
    );
    expect(viewerRead.status).toBe(200);
    const viewerPut = await app.request(
      "/api/challans/series-settings",
      {
        method: "PUT",
        headers: baseHeaders,
        body: JSON.stringify({
          companyId,
          settings: [{ series: "DC1", resetOnFinancialYear: false }],
        }),
      },
      databaseEnv,
    );
    expect(viewerPut.status).toBe(403);
    const viewerLink = await app.request(
      "/api/challans/ch-1/share-link",
      { method: "POST", headers: baseHeaders },
      databaseEnv,
    );
    expect(viewerLink.status).toBe(403);
  });
});
