import { afterEach, describe, expect, spyOn, test, mock } from "bun:test";
import {
  overviewLanePageSchema,
  overviewResponseSchema,
  type WorkPermission,
} from "@kataria-syntex/shared";
import { app } from "../../src/server/index";
import type { Env } from "../../src/server/env";
import { APP_VERSION } from "../../src/server/lib/app-version";
import {
  fixtureWorkRoleId,
  fixtureWorkRoleRow,
} from "../../src/server/db/auth-fixture";

afterEach(() => mock.restore());

const token = "A".repeat(43);
const headers = {
  Authorization: `Bearer ${token}`,
  "X-App-Version": APP_VERSION,
};
const databaseEnv = {
  DATABASE_URL: "mysql://test:test@database.example.invalid/test",
} as Env;
const company = "00000000-0000-4000-8000-000000000001";

function tidbResponse(fields: string[], rows: unknown[][]) {
  return Response.json(
    {
      rows: rows.map((row) =>
        row.map((val) => (val === null ? null : String(val))),
      ),
      types: fields.map((name, index) => {
        const sample = rows
          .map((row) => row[index])
          .find((value) => value !== null && value !== undefined);
        return {
          name,
          type:
            typeof sample === "number"
              ? Number.isInteger(sample)
                ? "INT"
                : "DOUBLE"
              : "VARCHAR",
        };
      }),
      rowsAffected: 0,
    },
    { headers: { "TiDB-Session": "overview-api-test-session" } },
  );
}

function sessionReply(permissions: readonly WorkPermission[]) {
  const now = new Date();
  const workRole = {
    ...fixtureWorkRoleRow,
    permissions: JSON.stringify(permissions),
    all_work_permissions: 0,
  };
  return tidbResponse(
    [
      "user_id",
      "name",
      "username",
      "phone",
      "email",
      "session_id",
      "device_id",
      "device_label",
      "device_platform",
      "role",
      "status",
      "permission_version",
      "work_role_id",
      "session_revoked_at",
      "device_revoked_at",
      "expires_at",
      "last_seen_at",
      ...Object.keys(fixtureWorkRoleRow),
    ],
    [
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
        "staff",
        "active",
        1,
        fixtureWorkRoleId,
        null,
        null,
        new Date(now.getTime() + 30 * 86_400_000).toISOString(),
        now.toISOString(),
        ...Object.values(workRole),
      ],
    ],
  );
}

describe("overview HTTP route", () => {
  test("rejects unknown legacy lanes like stock and job", async () => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      sessionReply(["stock.view"]),
    );
    const res = await app.request(
      `/api/overview?company=${company}&lane=stock`,
      { headers },
      databaseEnv,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_request" });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  test("returns summary aggregates and empty slices for permitted lanes without querying disallowed lanes", async () => {
    const queries: string[] = [];
    spyOn(globalThis, "fetch").mockImplementation((async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { query: string };
      const q = body.query;
      queries.push(q);
      if (q.includes("from `sessions`")) {
        return sessionReply(["packing.manage", "challans.manage"]);
      }
      if (q.includes("from `orders`")) {
        throw new Error(`Orders should not be queried: ${q}`);
      }
      if (
        q.includes("from `operation_records`") &&
        q.includes("inner join `packing_box_links`") &&
        q.includes("count(*)")
      ) {
        return tidbResponse(["boxes", "kg"], [[4, 30.5]]);
      }
      if (q.includes("from `operation_records`") && q.includes("count(*)")) {
        return tidbResponse(
          ["count", "boxesCount", "netKg"],
          [q.includes("'packing'") ? [2, 5, 42.5] : [1, 0, 18.25]],
        );
      }
      if (q.includes("from `operation_records`")) {
        return tidbResponse(["id"], []);
      }
      throw new Error(`Unexpected query: ${q}`);
    }) as typeof fetch);

    const res = await app.request(
      `/api/overview?company=${company}`,
      { headers },
      databaseEnv,
    );
    expect(res.status).toBe(200);
    const parsed = overviewResponseSchema.parse(await res.json());
    expect(parsed.allowed).toEqual({
      orders: false,
      job_work: false,
      packing: true,
      challans: true,
    });
    expect(parsed.summary).toEqual({
      ordersCount: null,
      jobWorkCount: null,
      jobWorkPendingKg: null,
      jobWorkOverdueCount: null,
      packingCount: 2,
      packingBoxesCount: 5,
      packingNetKg: 42.5,
      packingAvailableBoxesCount: 4,
      packingAvailableNetKg: 30.5,
      challansCount: 1,
      challansNetKg: 18.25,
    });
    expect(parsed.orders).toBeNull();
    expect(parsed.job_work).toBeNull();
    expect(parsed.packing?.records).toEqual([]);
    expect(parsed.challans?.records).toEqual([]);
    expect(queries.some((q) => q.includes("from `orders`"))).toBe(false);
  });

  test("permits packing lane queries when packing.manage is granted and denies orders lane", async () => {
    spyOn(globalThis, "fetch").mockImplementation((async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { query: string };
      const q = body.query;
      if (q.includes("from `sessions`")) {
        return sessionReply(["packing.manage"]);
      }
      if (q.includes("from `operation_records`") && q.includes("count(*)")) {
        return tidbResponse(["count", "boxesCount", "netKg"], [[3, 6, 60]]);
      }
      if (q.includes("from `operation_records`")) {
        return tidbResponse(["id"], []);
      }
      throw new Error(`Unexpected query: ${q}`);
    }) as typeof fetch);

    const ok = await app.request(
      `/api/overview?company=${company}&lane=packing`,
      { headers },
      databaseEnv,
    );
    expect(ok.status).toBe(200);
    expect(overviewLanePageSchema.parse(await ok.json())).toEqual({
      lane: "packing",
      count: 3,
      packing: {
        records: [],
        nextCursor: null,
        prevCursor: null,
      },
    });

    const denied = await app.request(
      `/api/overview?company=${company}&lane=orders`,
      { headers },
      databaseEnv,
    );
    expect(denied.status).toBe(403);
    expect(await denied.json()).toEqual({ error: "forbidden" });
  });
});
