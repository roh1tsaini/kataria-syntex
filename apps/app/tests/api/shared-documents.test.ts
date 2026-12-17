import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { app } from "../../src/server/index";
import { APP_VERSION } from "../../src/server/lib/app-version";
import type { Env } from "../../src/server/env";
import {
  fixtureWorkRoleId,
  fixtureWorkRoleRow,
} from "../../src/server/db/auth-fixture";
import { SHARED_DOCS_ORIGIN } from "@kataria-syntex/shared";

type Row = Record<string, string | number | null>;

const challanId = "11111111-1111-4111-8111-111111111111";
const headers = {
  Authorization: `Bearer ${"A".repeat(43)}`,
  "X-App-Version": APP_VERSION,
};
const env = {
  DATABASE_URL: "mysql://test:test@database.example.invalid/test",
} as Env;

/** Stateless TiDB stub: authority, the challan, and one optional active link. */
function installDb(options: { challan: boolean; activeCode?: string }) {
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
      expires_at: new Date(now.getTime() + 86_400_000).toISOString(),
    },
    work_roles: fixtureWorkRoleRow,
    operation_records: { id: challanId, company_id: "company" },
    shared_document_links: { code: options.activeCode ?? null },
  };
  const queries: string[] = [];
  const handler = async (_url: RequestInfo | URL, init?: RequestInit) => {
    const query = (JSON.parse(String(init?.body)) as { query: string }).query;
    queries.push(query);
    if (["BEGIN", "COMMIT", "ROLLBACK"].includes(query))
      return Response.json(
        { rows: [], types: [], rowsAffected: 0 },
        { headers: { "TiDB-Session": "test-session" } },
      );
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
      from === "operation_records"
        ? options.challan
        : from === "shared_document_links"
          ? options.activeCode !== undefined
          : true;
    return Response.json(
      {
        rows:
          visible && from && fields.length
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
        rowsAffected: 1,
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

test("share-link routes require a session", async () => {
  const transport = spyOn(globalThis, "fetch");
  const result = await app.request(
    `/api/challans/${challanId}/share-link`,
    { method: "POST", headers: { "X-App-Version": APP_VERSION } },
    env,
  );
  expect(result.status).toBe(401);
  expect(await result.json()).toEqual({ error: "unauthorized" });
  expect(transport).not.toHaveBeenCalled();
});

test("a malformed challan id is refused before any business SQL", async () => {
  const queries = installDb({ challan: true });
  const result = await app.request(
    `/api/challans/${"x".repeat(37)}/share-link`,
    { method: "POST", headers },
    env,
  );
  expect(result.status).toBe(400);
  expect(await result.json()).toEqual({ error: "invalid_request" });
  // Authentication only.
  expect(queries.filter((query) => /^BEGIN$/.test(query))).toEqual([]);
});

test("an unknown challan answers not_found and makes no link", async () => {
  const queries = installDb({ challan: false });
  const result = await app.request(
    `/api/challans/${challanId}/share-link`,
    { method: "POST", headers },
    env,
  );
  expect(result.status).toBe(404);
  expect(await result.json()).toEqual({ error: "not_found" });
  expect(queries.some((query) => /^insert into/.test(query))).toBe(false);
});

test("a new link comes back as the document URL and is stored once", async () => {
  const queries = installDb({ challan: true });
  const result = await app.request(
    `/api/challans/${challanId}/share-link`,
    { method: "POST", headers },
    env,
  );
  expect(result.status).toBe(200);
  expect(result.headers.get("Cache-Control")).toBe("no-store");
  const body = (await result.json()) as { url: string };
  const code = body.url.slice(`${SHARED_DOCS_ORIGIN}/#`.length);
  expect(body.url.startsWith(`${SHARED_DOCS_ORIGIN}/#`)).toBe(true);
  expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const inserted = queries.filter((query) =>
    /^insert into `shared_document_links`/.test(query),
  );
  expect(inserted).toHaveLength(1);
  expect(inserted[0]).toContain(`'${code}'`);
  expect(inserted[0]).toContain(`'${challanId}'`);
  expect(inserted[0]).toContain("'company'");
  expect(inserted[0]).toContain("'staff'");
});

test("the existing active link is reused instead of stored again", async () => {
  const code = "Z".repeat(43);
  const queries = installDb({ challan: true, activeCode: code });
  const result = await app.request(
    `/api/challans/${challanId}/share-link`,
    { method: "POST", headers },
    env,
  );
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({
    url: `${SHARED_DOCS_ORIGIN}/#${code}`,
  });
  expect(queries.some((query) => /^insert into/.test(query))).toBe(false);
});

test("turning the link off revokes the active row", async () => {
  const queries = installDb({ challan: true, activeCode: "Y".repeat(43) });
  const result = await app.request(
    `/api/challans/${challanId}/share-link`,
    { method: "DELETE", headers },
    env,
  );
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ ok: true });
  const updates = queries.filter((query) =>
    /^update `shared_document_links`/.test(query),
  );
  expect(updates).toHaveLength(1);
  expect(updates[0]).toContain("`revoked_at` is null");
  expect(updates[0]).toContain("`revoked_by`");
});

test("turning off the link of an unknown challan answers not_found", async () => {
  const queries = installDb({ challan: false });
  const result = await app.request(
    `/api/challans/${challanId}/share-link`,
    { method: "DELETE", headers },
    env,
  );
  expect(result.status).toBe(404);
  expect(await result.json()).toEqual({ error: "not_found" });
  expect(
    queries.some((query) => /^update `shared_document_links`/.test(query)),
  ).toBe(false);
});
