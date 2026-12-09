import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { app } from "../../src/server/index";
import { APP_VERSION } from "../../src/server/lib/app-version";
import type { Env } from "../../src/server/env";
import {
  fixtureWorkRoleId,
  fixtureWorkRoleRow,
} from "../../src/server/db/auth-fixture";
import { createDemoApi } from "../../scripts/demo/api";
import { jobSendRecordSchema } from "@kataria-syntex/shared";

type Row = Record<string, string | number | null>;
const id = "11111111-1111-4111-8111-111111111111";
const hash = "a".repeat(64);
const headers = {
  Authorization: `Bearer ${"A".repeat(43)}`,
  "X-App-Version": APP_VERSION,
};
const env = {
  DATABASE_URL: "mysql://test:test@database.example.invalid/test",
} as Env;

function installDb(send: Row | null) {
  const now = new Date();
  const rows: Record<string, Row> = {
    users: {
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
    devices: {
      id: "device",
      label: "Browser",
      platform: "web",
      revoked_at: null,
      last_seen_at: now.toISOString(),
    },
    sessions: {
      id: "session",
      revoked_at: null,
      expires_at: new Date(now.getTime() + 86400000).toISOString(),
    },
    work_roles: fixtureWorkRoleRow,
    job_sends: send ?? {},
  };
  const queries: string[] = [];
  const handler = async (_url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { query: string };
    const query = body.query;
    queries.push(query);
    const from = /from `([^`]+)`/i.exec(query)?.[1] ?? "";
    const fields = (/^select (.+?) from /i.exec(query)?.[1] ?? "")
      .split(", ")
      .map((field) => {
        const parts = [...field.matchAll(/`([^`]+)`/g)].map(
          (match) => match[1],
        );
        return {
          table: parts.length > 1 ? parts[0] : from,
          column: parts.at(-1) ?? field,
        };
      });
    const visible =
      from !== "job_sends" ||
      (send &&
        query.includes("'company'") &&
        query.includes("'staff'") &&
        query.includes(`'${id}'`));
    return Response.json(
      {
        rows: visible
          ? [
              fields.map(({ table, column }) =>
                rows[table]?.[column] == null
                  ? null
                  : String(rows[table][column]),
              ),
            ]
          : [],
        types: fields.map(({ table, column }) => ({
          name: column,
          type: typeof rows[table]?.[column] === "number" ? "INT" : "VARCHAR",
        })),
        rowsAffected: 0,
      },
      { headers: { "TiDB-Session": "test-session" } },
    );
  };
  spyOn(globalThis, "fetch").mockImplementation(
    handler as unknown as typeof fetch,
  );
  return queries;
}
afterEach(() => mock.restore());

test("create lookup validates query and returns only scoped immutable proof", async () => {
  const demo = createDemoApi();
  const result = (await (
    await demo.request("/api/job-work/sends?company=demo-company")
  ).json()) as { sends: unknown[] };
  const saved = {
    ...jobSendRecordSchema.parse(result.sends[0]),
    id,
    companyId: "company",
  };
  const queries = installDb({
    id,
    company_id: "company",
    user_id: "staff",
    request_hash: hash,
    data: JSON.stringify(saved),
  });
  const request = (company: string, digest: string) =>
    app.request(
      `/api/job-work/send/${id}/create?company=${company}&hash=${digest}`,
      { headers },
      env,
    );
  const proof = await request("company", hash);
  expect(proof.status).toBe(200);
  expect(await proof.json()).toMatchObject({
    status: "committed",
    scope: "job-work.send.create",
    userId: "staff",
    companyId: "company",
    requestHash: hash,
    send: { id },
  });
  expect(await (await request("company", "b".repeat(64))).json()).toEqual({
    status: "conflict",
  });
  expect(await (await request("other", hash)).json()).toEqual({
    status: "unknown",
  });
  expect((await request("company", "invalid")).status).toBe(400);
  expect(
    (
      await app.request(
        `/api/job-work/send/${id}/create?company=company&hash=${hash}`,
        { headers: { "X-App-Version": APP_VERSION } },
        env,
      )
    ).status,
  ).toBe(401);
  const lookupQueries = queries.filter((query) =>
    query.includes("from `job_sends`"),
  );
  expect(lookupQueries).toHaveLength(3);
  expect(lookupQueries[0]).toContain("`user_id` = 'staff'");
  expect(lookupQueries[0]).toContain("`company_id` = 'company'");
});
