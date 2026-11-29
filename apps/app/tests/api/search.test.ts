import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { SearchResponse } from "@kataria-syntex/shared";
import { app } from "../../src/server/index";
import type { Env } from "../../src/server/env";
import { APP_VERSION } from "../../src/server/lib/app-version";

import {
  fixtureWorkRoleId,
  fixtureWorkRoleRow,
} from "../../src/server/db/auth-fixture";

afterEach(() => mock.restore());
function session(
  role = "staff",
  assigned = false,
  permissions = fixtureWorkRoleRow.permissions,
) {
  const now = new Date();
  return Response.json(
    {
      rows: [
        [
          "staff",
          "Staff member",
          "staff.member",
          "+919987654321",
          null,
          "session",
          "device",
          "Browser",
          "web",
          role,
          "active",
          "1",
          assigned ? fixtureWorkRoleId : null,
          null,
          null,
          new Date(now.getTime() + 30 * 86_400_000).toISOString(),
          now.toISOString(),
          ...Object.values(
            assigned
              ? { ...fixtureWorkRoleRow, permissions, all_work_permissions: 0 }
              : Object.fromEntries(
                  Object.keys(fixtureWorkRoleRow).map((key) => [key, null]),
                ),
          ).map((value) => (value === null ? null : String(value))),
        ],
      ],
      types: [
        { name: "user_id", type: "VARCHAR" },
        { name: "name", type: "VARCHAR" },
        { name: "username", type: "VARCHAR" },
        { name: "phone", type: "VARCHAR" },
        { name: "email", type: "VARCHAR" },
        { name: "session_id", type: "VARCHAR" },
        { name: "device_id", type: "VARCHAR" },
        { name: "device_label", type: "VARCHAR" },
        { name: "device_platform", type: "VARCHAR" },
        { name: "role", type: "VARCHAR" },
        { name: "status", type: "VARCHAR" },
        { name: "permission_version", type: "INT" },
        { name: "work_role_id", type: "VARCHAR" },
        { name: "session_revoked_at", type: "VARCHAR" },
        { name: "device_revoked_at", type: "VARCHAR" },
        { name: "expires_at", type: "VARCHAR" },
        { name: "last_seen_at", type: "VARCHAR" },
        ...Object.entries(fixtureWorkRoleRow).map(([name, value]) => ({
          name,
          type: typeof value === "number" ? "INT" : "VARCHAR",
        })),
      ],
      rowsAffected: 0,
    },
    { headers: { "TiDB-Session": "test-session" } },
  );
}

function databaseReply() {
  return Response.json(
    { rows: [], types: [], rowsAffected: 0 },
    { headers: { "TiDB-Session": "test-session" } },
  );
}

type RegisterValues = Record<string, string | number | null>;

/** The column names a select asked for, in order, so rows can be built by name. */
function selectedNames(query: string): string[] {
  const list = /^select (.+?) from /i.exec(query)?.[1];
  if (!list) return [];
  return list.split(", ").map((part) => {
    const alias = / as `([^`]+)`$/i.exec(part)?.[1];
    if (alias) return alias;
    return [...part.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ?? part;
  });
}

function rowReply(query: string, values: RegisterValues) {
  const names = selectedNames(query);
  return Response.json(
    {
      rows: [names.map((name) => values[name] ?? null)],
      types: names.map((name) => ({ name, type: "VARCHAR" })),
      rowsAffected: 0,
    },
    { headers: { "TiDB-Session": "test-session" } },
  );
}

const packingData = JSON.stringify({
  id: "pack-1",
  companyId: "company",
  sourceBatchId: "raw-1",
  date: "2026-11-26",
  lotNo: "YELLOW-LOT",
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
  boxes: ["KS-BOX-1", "KS-BOX-2"].map((boxNo) => ({
    key: boxNo,
    boxNo,
    batchId: `batch-${boxNo}`,
    unit: "kg",
    gross: "10",
    cones: "10",
    manualLess: false,
    less: "",
    isReject: false,
    rejectNote: "",
  })),
  updatedAt: new Date().toISOString(),
  revision: 1,
  totalBoxes: 2,
  rejectBoxes: 0,
  totalCones: 20,
  totalGrossKg: 20,
  totalLessKg: 0,
  totalNetKg: 20,
});

const challanData = JSON.stringify({
  id: "ch-1",
  companyId: "company",
  challanType: "custom",
  seriesCode: "SMP",
  customHeading: "Sample Pass",
  date: "2026-11-26",
  partyId: "party-1",
  partyName: "Yellow Traders",
  deliveryLocationId: null,
  deliveryLocationLabel: "",
  vehicleNo: "",
  driver: "",
  ewayBillNo: "",
  hsnCode: "",
  remarks: "",
  rows: [
    {
      key: "row-1",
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
  updatedAt: new Date().toISOString(),
  revision: 1,
  reason: "",
  challanNo: "DC1-7",
  totalRows: 1,
  totalBags: 1,
  totalCones: 10,
  totalGrossKg: 10,
  totalLessKg: 0,
  totalNetKg: 10,
});

const recipeData = JSON.stringify([
  {
    id: "recipe-1",
    version: 1,
    yarnName: "Poly Cotton",
    yarnType: "Grey",
    steps: "Add salt first",
    items: [{ name: "Coralene Yellow", gramsPerKg: 12 }],
  },
]);

/** Serves one packing, challan and color recipe row to the search queries. */
function mockRegisterRows(permissions: string[] = ["stock.view"]) {
  spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(session("staff", true, JSON.stringify(permissions)))
    .mockImplementation((async (
      _url: string | URL | Request,
      init?: RequestInit,
    ) => {
      const query = (
        JSON.parse(String(init?.body ?? "{}")) as { query?: string }
      ).query;
      if (!query || !/^select/i.test(query)) return databaseReply();
      if (query.includes("from `operation_records`")) {
        if (query.includes("$.boxes[*].boxNo"))
          return rowReply(query, {
            id: "pack-1",
            date: "2026-11-26",
            data: packingData,
          });
        if (query.includes("$.challanNo"))
          return rowReply(query, {
            id: "ch-1",
            date: "2026-11-26",
            data: challanData,
          });
        return databaseReply();
      }
      if (query.includes("from `colors`") && query.includes("`recipes`"))
        return rowReply(query, {
          id: "color-1",
          name: "Sunrise Yellow",
          code: "SY-1",
          recipes: recipeData,
          partyName: null,
        });
      return databaseReply();
    }) as unknown as typeof fetch);
}

const headers = {
  Authorization: `Bearer ${"A".repeat(43)}`,
  "X-App-Version": APP_VERSION,
};
const databaseEnv = {
  DATABASE_URL: "mysql://test:test@database.example.invalid/test",
} as Env;

describe("workspace search", () => {
  test.each(["", "?q=", `?q=${"x".repeat(101)}`, "?q=test&category=invalid"])(
    "rejects invalid query %s",
    async (query) => {
      spyOn(globalThis, "fetch").mockResolvedValueOnce(session());
      const response = await app.request(
        `/api/search${query}`,
        { headers },
        databaseEnv,
      );
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid_request" });
    },
  );
  test("staff without a work role cannot search any category", async () => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      session(),
    );
    const response = await app.request(
      "/api/search?q=test&company=company",
      { headers },
      databaseEnv,
    );
    expect(await response.json()).toEqual({
      orders: [],
      receipts: [],
      sends: [],
      arrivals: [],
      packing: [],
      challans: [],
      color_recipes: [],
      masters: [],
    });
    expect(transport).toHaveBeenCalledTimes(1);
  });
  test.each([
    { permissions: ["orders.view"], registers: 0, recipes: 0 },
    { permissions: ["challans.manage"], registers: 1, recipes: 0 },
    { permissions: ["packing.manage"], registers: 1, recipes: 0 },
    { permissions: ["masters.manage"], registers: 0, recipes: 1 },
    { permissions: ["stock.view"], registers: 2, recipes: 1 },
  ])(
    "reads only the records $permissions may open",
    async ({ permissions, registers, recipes }) => {
      const transport = spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(
          session("staff", true, JSON.stringify(permissions)),
        )
        .mockImplementation((async () =>
          databaseReply()) as unknown as typeof fetch);
      const response = await app.request(
        "/api/search?q=test&company=company",
        { headers },
        databaseEnv,
      );
      expect(response.status).toBe(200);
      const body = (await response.json()) as Record<string, unknown>;
      expect(body.packing).toEqual([]);
      expect(body.challans).toEqual([]);
      expect(body.color_recipes).toEqual([]);
      const sql = transport.mock.calls
        .slice(1)
        .map((call) => call[1]?.body?.toString() ?? "");
      expect(
        sql.filter((query) => query.includes("operation_records")),
      ).toHaveLength(registers);
      expect(sql.filter((query) => query.includes("`recipes`"))).toHaveLength(
        recipes,
      );
    },
  );
  test("maps packing, challan and color recipe hits to their detail links", async () => {
    mockRegisterRows();
    const response = await app.request(
      "/api/search?q=yellow&company=company",
      { headers },
      databaseEnv,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as SearchResponse;
    expect(body.packing).toEqual([
      expect.objectContaining({
        id: "pack-1",
        category: "packing",
        title: "YELLOW-LOT",
        href: "/packing?task=view:pack-1",
        badge: "2 boxes",
      }),
    ]);
    expect(body.packing[0]?.subtitle).toContain("KS-BOX-1");
    expect(body.challans).toEqual([
      expect.objectContaining({
        id: "ch-1",
        category: "challans",
        title: "DC1-7",
        href: "/challans?task=view:ch-1",
        badge: "Sample Pass",
      }),
    ]);
    expect(body.challans[0]?.subtitle).toContain("Yellow Traders");
    expect(body.color_recipes).toEqual([
      expect.objectContaining({
        id: "recipe-1",
        category: "color_recipes",
        title: "Sunrise Yellow · Poly Cotton",
        href: "/color-recipes?task=color:color-1:recipe-1",
        badge: "1 ingredient",
      }),
    ]);
  });
  test("keeps register hits behind their own work permissions", async () => {
    mockRegisterRows(["packing.manage"]);
    const body = (await (
      await app.request(
        "/api/search?q=yellow&company=company",
        { headers },
        databaseEnv,
      )
    ).json()) as SearchResponse;
    expect(body.packing).toHaveLength(1);
    expect(body.challans).toEqual([]);
    expect(body.color_recipes).toEqual([]);
  });
  test("requires authentication", async () => {
    const response = await app.request(
      "/api/search?q=test",
      { headers: { "X-App-Version": APP_VERSION } },
      {} as Env,
    );
    expect(response.status).toBe(401);
  });
});
