/**
 * Who may call each business endpoint. Every route outside sign-in has one row
 * here; a route without a row fails the first test.
 */
import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import {
  ACCESS_AREAS,
  ACCESS_LEVELS,
  NO_ACCESS,
  type AccessArea,
  type StaffAccess,
  type UserRole,
} from "@kataria-syntex/shared/access";
import { app } from "../../src/server/index";
import { writeAuthority } from "../../src/server/db/auth-fixture";
import { databaseEnv, headers, sessionReply } from "./session-fixture";

afterEach(() => mock.restore());

type Rule =
  | "signed_in"
  | "manager"
  | "delete_somewhere"
  | { view: readonly AccessArea[] }
  | { edit: readonly AccessArea[] }
  | { delete: readonly AccessArea[] };

const view = (...areas: AccessArea[]): Rule => ({ view: areas });
const edit = (...areas: AccessArea[]): Rule => ({ edit: areas });
const remove = (...areas: AccessArea[]): Rule => ({ delete: areas });

const id = "00000000-0000-4000-8000-000000000001";
const anyMaster: AccessArea[] = [
  "orders",
  "job_work",
  "challans",
  "color_recipes",
  "masters",
];

/** `METHOD pattern`, the address to call, and who may. */
const ENDPOINTS: [route: string, path: string, rule: Rule][] = [
  ["GET /api/companies", "/api/companies", "signed_in"],
  [
    "GET /api/parties",
    "/api/parties",
    view("orders", "job_work", "challans", "masters"),
  ],
  ["GET /api/qualities", "/api/qualities", view(...anyMaster)],

  [
    "GET /api/masters/:kind",
    "/api/masters/company",
    view("challans", "job_work", "masters"),
  ],
  [
    "GET /api/masters/:kind",
    "/api/masters/party",
    view("orders", "job_work", "challans", "masters"),
  ],
  ["GET /api/masters/:kind", "/api/masters/quality", view(...anyMaster)],
  ["GET /api/masters/:kind", "/api/masters/color", view(...anyMaster)],
  [
    "GET /api/masters/:kind",
    "/api/masters/tare_item",
    view("job_work", "challans", "masters"),
  ],
  [
    "GET /api/masters/:kind/register",
    "/api/masters/party/register",
    view("masters"),
  ],
  ["GET /api/masters/:kind/:id", `/api/masters/party/${id}`, view("masters")],
  ["POST /api/masters/:kind", "/api/masters/color", edit("masters")],
  ["POST /api/masters/:kind", "/api/masters/company", "manager"],
  ["PUT /api/masters/:kind/:id", `/api/masters/color/${id}`, edit("masters")],
  ["PUT /api/masters/:kind/:id", `/api/masters/company/${id}`, "manager"],
  [
    "DELETE /api/masters/:kind/:id",
    `/api/masters/color/${id}`,
    remove("masters"),
  ],
  ["DELETE /api/masters/:kind/:id", `/api/masters/company/${id}`, "manager"],

  ["GET /api/orders", "/api/orders?company=firm", view("orders")],
  [
    "GET /api/orders/numbering",
    "/api/orders/numbering?company=firm",
    view("orders"),
  ],
  ["PUT /api/orders/numbering", "/api/orders/numbering", edit("orders")],
  [
    "GET /api/orders/rows",
    "/api/orders/rows?company=firm",
    view("orders", "job_work", "challans"),
  ],
  [
    "GET /api/orders/duplicate-check",
    "/api/orders/duplicate-check",
    view("orders"),
  ],
  [
    "GET /api/orders/operations/:id",
    `/api/orders/operations/${id}`,
    view("orders"),
  ],
  ["GET /api/orders/:id", `/api/orders/${id}?company=firm`, view("orders")],
  ["POST /api/orders", "/api/orders", edit("orders")],
  ["PUT /api/orders/:id", `/api/orders/${id}`, edit("orders")],
  ["POST /api/orders/:id/status", `/api/orders/${id}/status`, edit("orders")],
  ["DELETE /api/orders/:id", `/api/orders/${id}`, remove("orders")],

  [
    "GET /api/job-work/next-numbers",
    "/api/job-work/next-numbers?company=firm",
    view("job_work", "challans"),
  ],
  [
    "GET /api/job-work/past-cones",
    "/api/job-work/past-cones?company=firm",
    view("job_work"),
  ],
  [
    "GET /api/job-work/workers",
    "/api/job-work/workers?company=firm",
    view("job_work"),
  ],
  [
    "GET /api/job-work/rejects",
    "/api/job-work/rejects?company=firm",
    view("job_work"),
  ],
  [
    "GET /api/job-work/lots",
    "/api/job-work/lots?company=firm",
    view("orders", "job_work", "challans"),
  ],
  [
    "POST /api/job-work/lots/:id/returns",
    `/api/job-work/lots/${id}/returns`,
    edit("job_work"),
  ],
  [
    "POST /api/job-work/lots/:id/reopen",
    `/api/job-work/lots/${id}/reopen?company=firm`,
    edit("job_work"),
  ],
  [
    "POST /api/job-work/lots/:id/assign",
    `/api/job-work/lots/${id}/assign`,
    edit("job_work"),
  ],
  [
    "POST /api/job-work/lots/:id/rejects/remove",
    `/api/job-work/lots/${id}/rejects/remove`,
    edit("job_work"),
  ],
  ["POST /api/job-work/returns", "/api/job-work/returns", edit("job_work")],
  [
    "PUT /api/job-work/returns/:id",
    `/api/job-work/returns/${id}`,
    edit("job_work"),
  ],
  [
    "DELETE /api/job-work/returns/:id",
    `/api/job-work/returns/${id}?company=firm`,
    remove("job_work"),
  ],
  [
    "GET /api/job-work/records/operations/:id",
    `/api/job-work/records/operations/${id}`,
    view("job_work"),
  ],
  [
    "GET /api/job-work/records/:id",
    `/api/job-work/records/${id}?company=firm`,
    view("job_work"),
  ],
  ["POST /api/job-work/records", "/api/job-work/records", edit("job_work")],
  ["PUT /api/job-work/records", "/api/job-work/records", edit("job_work")],
  [
    "POST /api/job-work/records/:id",
    `/api/job-work/records/${id}`,
    edit("job_work"),
  ],
  [
    "PUT /api/job-work/records/:id",
    `/api/job-work/records/${id}`,
    edit("job_work"),
  ],
  [
    "DELETE /api/job-work/records/:id",
    `/api/job-work/records/${id}?company=firm`,
    remove("job_work"),
  ],

  [
    "GET /api/challans/operations/:id",
    `/api/challans/operations/${id}`,
    view("challans"),
  ],
  [
    "GET /api/challans",
    "/api/challans?company=firm",
    view("challans", "job_work"),
  ],
  [
    "GET /api/challans/types",
    "/api/challans/types?company=firm",
    view("challans", "job_work"),
  ],
  [
    "GET /api/challans/types/:id/number",
    "/api/challans/types/delivery/number?company=firm&date=2026-12-17&number=5",
    edit("challans", "job_work"),
  ],
  ["POST /api/challans/types", "/api/challans/types", edit("challans")],
  ["PUT /api/challans/types", "/api/challans/types", edit("challans")],
  [
    "POST /api/challans/types/:id",
    "/api/challans/types/delivery",
    edit("challans"),
  ],
  // Whoever may send job work sets its challan up the first time.
  [
    "POST /api/challans/types/:id",
    "/api/challans/types/job_work",
    edit("challans", "job_work"),
  ],
  [
    "PUT /api/challans/types/:id",
    "/api/challans/types/delivery",
    edit("challans"),
  ],
  [
    "DELETE /api/challans/types/:id",
    "/api/challans/types/delivery?company=firm",
    remove("challans"),
  ],
  [
    "GET /api/challans/drafts",
    "/api/challans/drafts?company=firm",
    view("challans", "job_work"),
  ],
  [
    "GET /api/challans/drafts/:id",
    `/api/challans/drafts/${id}?company=firm`,
    view("challans", "job_work"),
  ],
  [
    "POST /api/challans/drafts",
    "/api/challans/drafts?company=firm",
    edit("challans", "job_work"),
  ],
  [
    "PUT /api/challans/drafts/:id",
    `/api/challans/drafts/${id}?company=firm`,
    edit("challans", "job_work"),
  ],
  [
    "DELETE /api/challans/drafts/:id",
    `/api/challans/drafts/${id}?company=firm`,
    edit("challans", "job_work"),
  ],
  [
    "GET /api/challans/:id",
    `/api/challans/${id}?company=firm`,
    view("challans"),
  ],
  ["POST /api/challans", "/api/challans", edit("challans")],
  ["PUT /api/challans", "/api/challans", edit("challans")],
  ["POST /api/challans/:id", `/api/challans/${id}`, edit("challans")],
  ["PUT /api/challans/:id", `/api/challans/${id}`, edit("challans")],
  [
    "DELETE /api/challans/:id",
    `/api/challans/${id}?company=firm`,
    remove("challans"),
  ],

  ["GET /api/color-recipes", "/api/color-recipes", view("color_recipes")],
  ["POST /api/color-recipes", "/api/color-recipes", edit("color_recipes")],
  [
    "PUT /api/color-recipes/:id",
    `/api/color-recipes/${id}`,
    edit("color_recipes"),
  ],
  [
    "DELETE /api/color-recipes/:id",
    `/api/color-recipes/${id}`,
    remove("color_recipes"),
  ],

  ["GET /api/search", "/api/search?q=a&company=firm", "signed_in"],
  ["GET /api/recycle-bin", "/api/recycle-bin?company=firm", "delete_somewhere"],
  ...(
    [
      ["order", remove("orders")],
      ["challan", remove("challans")],
      ["job_work", remove("job_work")],
      ["color_recipe", remove("color_recipes")],
      ["party", remove("masters")],
      ["quality", remove("masters")],
      ["color", remove("masters")],
      ["tare_item", remove("masters")],
      ["company", "manager"],
    ] satisfies [string, Rule][]
  ).map(([entity, rule]): [string, string, Rule] => [
    "POST /api/recycle-bin/:entity/:id/restore",
    `/api/recycle-bin/${entity}/${id}/restore?company=firm`,
    rule,
  ]),

  ["POST /api/diagnostics", "/api/diagnostics", "signed_in"],
  ["GET /api/diagnostics", "/api/diagnostics", "manager"],
  [
    "GET /api/print/stations",
    "/api/print/stations",
    view("challans", "job_work"),
  ],
  ["POST /api/print/jobs", "/api/print/jobs", view("challans", "job_work")],
  [
    "GET /api/print/jobs/:id",
    `/api/print/jobs/${id}`,
    view("challans", "job_work"),
  ],
  [
    "DELETE /api/print/jobs/:id",
    `/api/print/jobs/${id}`,
    view("challans", "job_work"),
  ],
  ["GET /api/ai", "/api/ai", "manager"],
  ["PUT /api/ai", "/api/ai", "manager"],
  ["POST /api/ai/connections", "/api/ai/connections", "manager"],
  [
    "POST /api/ai/connections/:id/code",
    `/api/ai/connections/${id}/code`,
    "manager",
  ],
  ["PUT /api/ai/connections/:id", `/api/ai/connections/${id}`, "manager"],
  ["DELETE /api/ai/connections/:id", `/api/ai/connections/${id}`, "manager"],
  ["GET /api/history", "/api/history", "manager"],
  ["GET /api/users", "/api/users", "manager"],
  ["POST /api/users", "/api/users", "manager"],
  ["PUT /api/users/me", "/api/users/me", "manager"],
  ["PUT /api/users/:id", `/api/users/${id}`, "manager"],
  ["POST /api/users/:id/block", `/api/users/${id}/block`, "manager"],
  ["POST /api/users/:id/unblock", `/api/users/${id}/unblock`, "manager"],
  ["POST /api/users/:id/reset", `/api/users/${id}/reset`, "manager"],
  ["POST /api/users/:id/code", `/api/users/${id}/code`, "manager"],
  ["GET /api/users/:id/devices", `/api/users/${id}/devices`, "manager"],
  [
    "DELETE /api/users/:id/devices/:deviceId",
    `/api/users/${id}/devices/${id}`,
    "manager",
  ],
];

/** Sign-in, a person's own devices, the bot's webhook, AI apps and a PC's print
 *  line (print-line.test.ts) gate themselves. */
const NOT_BUSINESS =
  /^\S+ (?:\/api\/(auth|telegram|health|ai\/connect|print\/line)(\/|$)|\/(mcp$|oauth\/|\.well-known\/))/;

function mayPass(access: StaffAccess, rule: Rule): boolean {
  if (rule === "signed_in") return true;
  if (rule === "manager") return false;
  const deletes = (area: AccessArea) =>
    access[area] === "edit" && access.delete;
  if (rule === "delete_somewhere") return ACCESS_AREAS.some(deletes);
  if ("view" in rule)
    return rule.view.some((area) => access[area] !== "hidden");
  if ("edit" in rule) return rule.edit.some((area) => access[area] === "edit");
  return rule.delete.some(deletes);
}

const topLevel = (): StaffAccess[AccessArea] => "edit";

/**
 * Staff with each of the rule's areas at hidden, view, edit and edit plus
 * delete, and one with every right except in those areas.
 */
function staffFor(rule: Rule): [string, StaffAccess][] {
  const named =
    typeof rule === "string" ? ACCESS_AREAS : Object.values(rule)[0]!;
  const profiles: [string, StaffAccess][] = [["nothing", NO_ACCESS]];
  for (const area of named) {
    for (const level of ACCESS_LEVELS) {
      if (level === "hidden") continue;
      profiles.push([`${area} ${level}`, { ...NO_ACCESS, [area]: level }]);
      if (level === "edit")
        profiles.push([
          `${area} edit and delete`,
          { ...NO_ACCESS, [area]: level, delete: true },
        ]);
    }
  }
  const others = { ...NO_ACCESS, delete: true };
  for (const area of ACCESS_AREAS)
    if (!named.includes(area)) others[area] = topLevel() as never;
  profiles.push(["everything else", others]);
  return profiles;
}

function emptyReply() {
  return Response.json(
    { rows: [], types: [], rowsAffected: 0 },
    { headers: { "TiDB-Session": "test-session" } },
  );
}

function rowReply(row: Record<string, string | number | null>) {
  return rowsReply([row]);
}

function rowsReply(rows: Record<string, string | number | null>[]) {
  return Response.json(
    {
      rows: rows.map((row) =>
        Object.values(row).map((value) =>
          value === null ? null : String(value),
        ),
      ),
      types: Object.entries(rows[0] ?? {}).map(([name, value]) => ({
        name,
        type: typeof value === "number" ? "INT" : "VARCHAR",
      })),
      rowsAffected: 1,
    },
    { headers: { "TiDB-Session": "test-session" } },
  );
}

type Person = { role?: UserRole; access?: StaffAccess };

let devices = 0;

/** A signed-in person and a database that answers `handler`, else nothing. */
function signedIn(
  person: Person,
  handler: (query: string) => Response | null = () => null,
) {
  const queries: string[] = [];
  // One device per person, or the request burst limit would answer instead.
  const deviceId = `device-${++devices}`;
  spyOn(globalThis, "fetch").mockImplementation((async (
    _url: string | URL | Request,
    init?: RequestInit,
  ) => {
    const { query = "" } = JSON.parse(String(init?.body ?? "{}")) as {
      query?: string;
    };
    queries.push(query);
    if (query.includes("from `sessions`") && !query.includes("for update"))
      return sessionReply({ ...person, deviceId });
    // User management rereads the manager's role under lock.
    if (/`role`.* from `users`.*for update$/.test(query))
      return rowReply({
        id: "staff",
        name: "Staff member",
        phone: null,
        email: null,
        role: person.role ?? "admin",
        access: "",
        status: "active",
        auth_version: 1,
        created_at: "2026-01-01T00:00:00.000Z",
      });
    if (/`user_id`.* from `devices`.*for update$/.test(query))
      return rowReply({
        id: "test-device",
        user_id: "staff",
        revoked_at: null,
        last_seen_at: "2026-01-01T00:00:00.000Z",
      });
    if (/`expires_at`, `revoked_at` from `sessions`.*for update$/.test(query))
      return rowReply({
        id: "test-session",
        expires_at: "2099-01-01T00:00:00.000Z",
        revoked_at: null,
      });
    const locked = writeAuthority("staff").find((entry) =>
      entry.query.test(query),
    );
    if (locked) return rowReply(locked.row);
    return handler(query) ?? emptyReply();
  }) as unknown as typeof fetch);
  return queries;
}

async function call(
  person: Person,
  method: string,
  path: string,
  body?: unknown,
  handler?: (query: string) => Response | null,
) {
  mock.restore();
  const queries = signedIn(person, handler);
  const response = await app.request(
    path,
    {
      method,
      headers: body
        ? {
            ...headers,
            "Content-Type": "application/json",
            "X-Operation-Id": crypto.randomUUID(),
            "X-Operation-Created-At": new Date().toISOString(),
          }
        : headers,
      body: body ? JSON.stringify(body) : undefined,
    },
    databaseEnv,
  );
  return { response, queries };
}

describe("every business endpoint has an access rule", () => {
  const registered = new Set(
    app.routes
      .filter((route) => route.method !== "ALL")
      .map((route) => `${route.method} ${route.path}`),
  );
  const listed = new Set(ENDPOINTS.map(([route]) => route));

  test("no business route is missing, and no row is stale", () => {
    expect(
      [...registered].filter(
        (route) => !NOT_BUSINESS.test(route) && !listed.has(route),
      ),
    ).toEqual([]);
    expect([...listed].filter((route) => !registered.has(route))).toEqual([]);
  });

  test.each(ENDPOINTS)("%s as %s", async (route, path, rule) => {
    spyOn(console, "error").mockImplementation(() => {});
    const method = route.split(" ")[0] ?? "";
    const people: [string, Person, boolean][] = [
      ...staffFor(rule).map(([label, access]): [string, Person, boolean] => [
        label,
        { role: "staff", access },
        mayPass(access, rule),
      ]),
      ["admin", { role: "admin" }, true],
      ["developer", { role: "developer" }, true],
    ];
    const results: string[] = [];
    for (const [label, person, allowed] of people) {
      const { response } = await call(person, method, path);
      const refused = response.status === 403;
      // Past the gate the empty database answers as it likes, never 401 or 403.
      const passed = !refused && response.status !== 401;
      if (allowed ? !passed : !refused)
        results.push(`${label}: ${response.status}`);
    }
    expect(results).toEqual([]);
  });
});

const staff = (rights: Partial<StaffAccess>): Person => ({
  role: "staff",
  access: { ...NO_ACCESS, ...rights },
});
const challanStaff = staff({ challans: "edit", delete: true });
const jobWorkStaff = staff({ job_work: "edit", delete: true });

const draft = (challanType: "delivery" | "job_work") => ({
  companyId: "firm",
  challanType,
  id: id,
  revision: 1,
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
});

/** The stored draft of one kind, with the firm it belongs to. */
function draftStore(challanType: "delivery" | "job_work") {
  return (query: string) => {
    if (/from `companies`/.test(query)) return rowReply({ id: "firm" });
    if (/^select `challan_type` from `challan_drafts`/.test(query))
      return rowReply({ challan_type: challanType });
    if (/from `challan_drafts`/.test(query))
      return rowReply({
        id,
        company_id: "firm",
        challan_type: challanType,
        data: JSON.stringify(draft(challanType)),
        revision: 1,
        created_at: "2026-11-01T00:00:00.000Z",
        updated_at: "2026-11-01T00:00:00.000Z",
      });
    return null;
  };
}

const saveDraft = (challanType: "delivery" | "job_work") => ({
  fields: { companyId: "firm", challanType, remarks: "Half filled" },
});

test.each(["POST", "PUT"] as const)(
  "an empty challan is refused as a draft (%s)",
  async (method) => {
    const refused = await call(
      challanStaff,
      method,
      `/api/challans/drafts${method === "PUT" ? `/${id}` : ""}?company=firm`,
      {
        fields: {
          companyId: "firm",
          challanType: "delivery",
          date: "2026-12-26",
          rows: [{ packType: "bag" }],
        },
      },
      draftStore("delivery"),
    );
    expect(refused.response.status).toBe(400);
    expect(await refused.response.json()).toEqual({
      error: "challan_draft_empty",
    });
    expect(
      refused.queries.some((query) =>
        /^(insert into|update) `challan_drafts`/.test(query),
      ),
    ).toBe(false);
  },
);

describe("one area's rights never reach the other area's records", () => {
  test.each([
    ["job_work", challanStaff, jobWorkStaff],
    ["delivery", jobWorkStaff, challanStaff],
  ] as const)("a %s draft", async (kind, outsider, owner) => {
    const address = `/api/challans/drafts/${id}?company=firm`;
    for (const [method, path, body] of [
      ["GET", address, undefined],
      ["DELETE", address, undefined],
      ["POST", "/api/challans/drafts?company=firm", saveDraft(kind)],
      ["PUT", `/api/challans/drafts/${id}?company=firm`, saveDraft(kind)],
    ] as const) {
      const refused = await call(
        outsider,
        method,
        path,
        body,
        draftStore(kind),
      );
      expect(refused.response.status).toBe(403);
      expect(
        refused.queries.some((query) =>
          /^(insert into|update|delete from) `challan_drafts`/.test(query),
        ),
      ).toBe(false);
      const allowed = await call(owner, method, path, body, draftStore(kind));
      expect(allowed.response.status).toBeLessThan(300);
    }
  });

  test("changing a draft's type needs both areas", async () => {
    const { response } = await call(
      challanStaff,
      "PUT",
      `/api/challans/drafts/${id}?company=firm`,
      saveDraft("job_work"),
      draftStore("delivery"),
    );
    expect(response.status).toBe(403);
  });

  test("the draft list holds only the kinds the person can view", async () => {
    const list = "/api/challans/drafts?company=firm";
    const jobWork = await call(jobWorkStaff, "GET", list);
    expect(jobWork.queries.at(-1)).toContain("`challan_type` = 'job_work'");
    const challans = await call(challanStaff, "GET", list);
    expect(challans.queries.at(-1)).toContain("`challan_type` <> 'job_work'");
    const other = await call(challanStaff, "GET", `${list}&kind=job_work`);
    expect(other.response.status).toBe(403);
  });

  test.each([
    ["/api/challans", "challan", challanStaff],
    ["/api/job-work/records", "job_work", jobWorkStaff],
  ] as const)(
    "%s looks an id up only among its own records",
    async (base, kind, owner) => {
      const read = await call(owner, "GET", `${base}/${id}?company=firm`);
      expect(read.response.status).toBe(404);
      const records = (queries: string[]) =>
        queries.find((query) => query.includes("from `operation_records`"));
      expect(records(read.queries)).toContain(`\`kind\` = '${kind}'`);
      const deleted = await call(
        owner,
        "DELETE",
        `${base}/${id}?company=firm`,
        { revision: 1 },
        (query) =>
          /from `companies`/.test(query) ? rowReply({ id: "firm" }) : null,
      );
      expect(deleted.response.status).toBe(404);
      expect(records(deleted.queries)).toContain(`\`kind\` = '${kind}'`);
    },
  );

  test.each([
    ["job_work", challanStaff],
    ["challan", jobWorkStaff],
    ["order", jobWorkStaff],
    ["challan", staff({ challans: "edit" })],
    ["job_work", staff({ job_work: "edit" })],
    ["order", staff({ orders: "edit" })],
    ["color_recipe", staff({ color_recipes: "edit" })],
    ["party", staff({ masters: "edit" })],
    ["company", staff({ masters: "edit", delete: true })],
  ] as const)(
    "restoring a %s is refused without its right",
    async (entity, person) => {
      const { response, queries } = await call(
        person,
        "POST",
        `/api/recycle-bin/${entity}/${id}/restore?company=firm`,
      );
      expect(response.status).toBe(403);
      expect(queries).toHaveLength(1);
    },
  );
});

describe("lists carry only what the person may see", () => {
  const counted = (query: string) =>
    /count\(/.test(query) ? rowReply({ total: 3, openTotal: 3 }) : null;

  test("order rows offered to a form carry no order counts", async () => {
    const path = "/api/orders/rows?company=firm";
    const jobWork = await call(jobWorkStaff, "GET", path, undefined, counted);
    expect(await jobWork.response.json()).toMatchObject({
      summary: null,
    });
    const orders = await call(
      staff({ orders: "view" }),
      "GET",
      path,
      undefined,
      counted,
    );
    expect(await orders.response.json()).toMatchObject({
      summary: { total: 3, openTotal: 3 },
    });
    for (const needs of ["finished", "cancelled"]) {
      const closed = await call(jobWorkStaff, "GET", `${path}&needs=${needs}`);
      expect(closed.response.status).toBe(403);
    }
  });

  test("lots offered to the challan form carry no job work counts", async () => {
    const path = "/api/job-work/lots?company=firm";
    const challans = await call(challanStaff, "GET", path, undefined, counted);
    expect(await challans.response.json()).toMatchObject({
      summary: null,
    });
    const jobWork = await call(jobWorkStaff, "GET", path, undefined, counted);
    expect(await jobWork.response.json()).toMatchObject({
      summary: { total: 3, openTotal: 3 },
    });
  });

  test("the Challans list reads only the kinds the person may see", async () => {
    const path = "/api/challans?company=firm";
    const kinds = async (staff: typeof jobWorkStaff) =>
      (await call(staff, "GET", path)).queries.at(-1);
    expect(await kinds(jobWorkStaff)).toContain("in ('job_work')");
    expect(await kinds(challanStaff)).toContain("in ('challan')");
  });

  test("search reads only the areas the person can view", async () => {
    const path = "/api/search?q=ab&company=firm";
    const jobWork = await call(jobWorkStaff, "GET", path);
    expect(jobWork.queries.slice(1)).toEqual([
      expect.stringContaining("'job_work'"),
    ]);
    const nothing = await call(staff({}), "GET", `${path}&category=masters`);
    expect(await nothing.response.json()).toEqual({
      orders: [],
      job_work: [],
      challans: [],
      masters: [],
    });
    expect(nothing.queries).toHaveLength(1);
  });

  const bin = async (person: Person) => {
    const { response, queries } = await call(
      person,
      "GET",
      "/api/recycle-bin?company=firm",
    );
    expect(response.status).toBe(200);
    return queries.slice(1).join("\n");
  };

  test("the Recycle bin reads only kinds the person can delete", async () => {
    const masters = await bin(staff({ masters: "edit", delete: true }));
    for (const table of ["parties", "qualities", "colors", "tare_items"])
      expect(masters).toContain(`from \`${table}\``);
    for (const table of [
      "companies",
      "orders",
      "operation_records",
      "color_recipes",
    ])
      expect(masters).not.toContain(`from \`${table}\``);

    const jobWork = await bin(jobWorkStaff);
    expect(jobWork).toContain("`kind` in ('job_work')");
    expect(jobWork).not.toContain("from `parties`");

    const admin = await bin({ role: "admin" });
    expect(admin).toContain("from `companies`");
    expect(admin).toContain("`kind` in ('challan', 'job_work')");
  });

  test("a Recycle bin cursor made with other rights is refused", async () => {
    const path = "/api/recycle-bin?company=firm";
    const deleted = new Date().toISOString();
    const rows = (query: string) =>
      /from `parties`/.test(query)
        ? rowsReply(
            Array.from({ length: 51 }, (_, index) => ({
              total: 51,
              count: 51,
              id: `p${index}`,
              name: `Party ${index}`,
              description: "",
              deleted_at: deleted,
            })),
          )
        : null;
    const first = await call(
      staff({ masters: "edit", delete: true }),
      "GET",
      path,
      undefined,
      rows,
    );
    const { nextCursor } = (await first.response.json()) as {
      nextCursor: object;
    };
    expect(nextCursor).not.toBeNull();
    const widened = await call(
      { role: "admin" },
      "GET",
      `${path}&cursor=${encodeURIComponent(JSON.stringify(nextCursor))}`,
    );
    expect(widened.response.status).toBe(400);
  });
});
