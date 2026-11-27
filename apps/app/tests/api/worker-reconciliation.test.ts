import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { WorkPermission } from "@kataria-syntex/shared";
import { app } from "../../src/server/index";
import { APP_VERSION } from "../../src/server/lib/app-version";
import type { Env } from "../../src/server/env";
import { fixtureWorkRoleId } from "../../src/server/db/auth-fixture";

type Row = Record<string, string | number | null>;

const headers = {
  Authorization: `Bearer ${"A".repeat(43)}`,
  "X-App-Version": APP_VERSION,
};
const env = {
  DATABASE_URL: "mysql://test:test@database.example.invalid/test",
} as Env;

function installPermissionDb(permissions: readonly WorkPermission[]) {
  const now = new Date();
  const tableRows: Record<string, Row[]> = {
    users: [
      {
        id: "staff",
        name: "Staff",
        username: "staff",
        phone: "+919987654321",
        email: null,
        role: "staff",
        status: "active",
        permission_version: 1,
        work_role_id: fixtureWorkRoleId,
      },
    ],
    devices: [
      {
        id: "device",
        label: "Browser",
        platform: "web",
        revoked_at: null,
        last_seen_at: now.toISOString(),
      },
    ],
    sessions: [
      {
        id: "session",
        revoked_at: null,
        expires_at: new Date(now.getTime() + 86400000).toISOString(),
      },
    ],
    work_roles: [
      {
        id: fixtureWorkRoleId,
        name: "Role",
        name_key: "role",
        permissions: JSON.stringify(permissions),
        all_work_permissions: 0,
        version: 1,
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
        created_by: "00000000-0000-4000-8000-000000000001",
        updated_by: "00000000-0000-4000-8000-000000000001",
      },
    ],
    companies: [{ id: "company-1" }],
    parties: [
      {
        id: "worker-1",
        name: "Surat Dye Works",
        short_code: "SDW",
        city: "Surat",
        gstin: null,
        tags: JSON.stringify(["job worker"]),
      },
    ],
  };

  spyOn(globalThis, "fetch").mockImplementation((async (
    _url: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { query?: string };
    const query = body.query ?? "";
    const from = /from `([^`]+)`/i.exec(query)?.[1] ?? "";
    const fields = (/^select (.+?) from /i.exec(query)?.[1] ?? "")
      .split(", ")
      .map((field) => {
        const parts = [...field.matchAll(/`([^`]+)`/g)].map(
          (match) => match[1],
        );
        return {
          table: parts.length > 1 ? (parts[0] ?? from) : from,
          column: parts.at(-1) ?? field,
        };
      });
    const base = tableRows[from] ?? [];
    const outputRows = base.map((baseRow, idx) =>
      fields.map(({ table, column }) => {
        const record =
          table === from
            ? baseRow
            : (tableRows[table]?.[idx] ?? tableRows[table]?.[0]);
        const value = record?.[column];
        return value == null ? null : String(value);
      }),
    );
    return Response.json(
      {
        rows: outputRows,
        types: fields.map(({ column }) => ({
          name: column,
          type:
            column === "permission_version" ||
            column === "all_work_permissions" ||
            column === "version"
              ? "INT"
              : "VARCHAR",
        })),
        rowsAffected: 1,
      },
      { headers: { "TiDB-Session": "statement-perm-session" } },
    );
  }) as unknown as typeof fetch);
}

afterEach(() => mock.restore());

describe("job work reconciliation route permissions", () => {
  test("job_work.manage without job_work.settle can read statement and save comparison, but is forbidden from settling", async () => {
    installPermissionDb(["job_work.manage"]);

    const getRes = await app.request(
      "/api/job-work/reconciliation?company=company-1&month=2026-11",
      { headers },
      env,
    );
    expect(getRes.status).toBe(200);

    const putRes = await app.request(
      "/api/job-work/reconciliation/statement",
      {
        method: "PUT",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId: "company-1",
          workerId: "worker-1",
          month: "2026-11",
          dyerReportNo: null,
          dyerInvoiceNos: null,
          dyerOpeningKg: null,
          dyerOutKg: 100,
          dyerReturnedKg: null,
          dyerOilKg: null,
          dyerGainKg: null,
          dyerShortageKg: null,
          dyerClosingKg: null,
          notes: null,
          qualityFigures: [],
        }),
      },
      env,
    );
    expect(putRes.status).toBe(200);

    const settleRes = await app.request(
      "/api/job-work/reconciliation/settlements",
      {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "application/json",
          "X-Operation-Id": crypto.randomUUID(),
          "X-Operation-Created-At": new Date().toISOString(),
        },
        body: JSON.stringify({
          kind: "settle",
          id: crypto.randomUUID(),
          companyId: "company-1",
          workerId: "worker-1",
          month: "2026-11",
          quality: "150/48",
          colorId: null,
          settlementKind: "shortage",
          kg: 5,
          notes: null,
        }),
      },
      env,
    );
    expect(settleRes.status).toBe(403);
  });

  test("stock.view can read reconciliation, and is denied writing comparison or settling", async () => {
    installPermissionDb(["stock.view"]);

    const getRes = await app.request(
      "/api/job-work/reconciliation?company=company-1&month=2026-11",
      { headers },
      env,
    );
    expect(getRes.status).toBe(200);

    const putRes = await app.request(
      "/api/job-work/reconciliation/statement",
      {
        method: "PUT",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId: "company-1",
          workerId: "worker-1",
          month: "2026-11",
          dyerReportNo: null,
          dyerInvoiceNos: null,
          dyerOpeningKg: null,
          dyerOutKg: 100,
          dyerReturnedKg: null,
          dyerOilKg: null,
          dyerGainKg: null,
          dyerShortageKg: null,
          dyerClosingKg: null,
          notes: null,
          qualityFigures: [],
        }),
      },
      env,
    );
    expect(putRes.status).toBe(403);

    const settleRes = await app.request(
      "/api/job-work/reconciliation/settlements",
      {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "application/json",
          "X-Operation-Id": crypto.randomUUID(),
          "X-Operation-Created-At": new Date().toISOString(),
        },
        body: JSON.stringify({
          kind: "settle",
          id: crypto.randomUUID(),
          companyId: "company-1",
          workerId: "worker-1",
          month: "2026-11",
          quality: "150/48",
          colorId: null,
          settlementKind: "shortage",
          kg: 5,
          notes: null,
        }),
      },
      env,
    );
    expect(settleRes.status).toBe(403);
  });
});
