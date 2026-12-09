import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import {
  WORK_ROLE_PERMISSION_CATALOG,
  type WorkPermission,
} from "@kataria-syntex/shared";
import { app } from "../../src/server/index";
import type { Env } from "../../src/server/env";
import { APP_VERSION } from "../../src/server/lib/app-version";
import {
  fixtureWorkRoleId,
  fixtureWorkRoleRow,
} from "../../src/server/db/auth-fixture";

// Every registered API route must be classified here. A new route fails this
// file until it is placed in a class whose access check the tests then prove.

afterEach(() => mock.restore());

const token = "A".repeat(43);
const headers = {
  Authorization: `Bearer ${token}`,
  "X-App-Version": APP_VERSION,
};
const databaseEnv = {
  DATABASE_URL: "mysql://test:test@database.example.invalid/test",
} as Env;

/** Anonymous entry points: each one has its own proof, secret or budget. */
const PUBLIC_ROUTES = new Set([
  "GET /api/health",
  "GET /api/health/ready",
  "GET /api/auth/config",
  "POST /api/auth/staff-login/start",
  "POST /api/auth/staff-login/claim",
  "POST /api/auth/owner/enrollment/start",
  "POST /api/auth/owner/enrollment/confirm",
  "POST /api/auth/owner/prove",
  "POST /api/auth/qr/start",
  "POST /api/auth/qr/status",
]);

/** Any signed-in account: own profile, own devices, sign-out and error reports. */
const SESSION_ROUTES = new Set([
  "GET /api/auth/me",
  "POST /api/auth/logout",
  "GET /api/auth/devices",
  "DELETE /api/auth/devices/:id",
  "POST /api/diagnostics",
  // Search runs only the categories the caller's work role can read.
  "GET /api/search",
  // Overview returns only lanes permitted by the caller's work role and denies unauthorized explicit lanes.
  "GET /api/overview",
]);

type BusinessRule = Readonly<{
  prefix: string;
  /** Removing every permission listed here must deny a write. */
  write: readonly WorkPermission[];
  /** Removing every permission listed here must deny a read; null means any assigned role can read. */
  read: readonly WorkPermission[] | null;
}>;

/** Longest prefix wins. Owner-only routes are everything else under /api/auth plus diagnostics reads. */
const BUSINESS_RULES: readonly BusinessRule[] = [
  { prefix: "/api/companies", write: ["masters.manage"], read: null },
  { prefix: "/api/parties", write: ["masters.manage"], read: null },
  { prefix: "/api/qualities", write: ["masters.manage"], read: null },
  { prefix: "/api/masters", write: ["masters.manage"], read: null },
  {
    prefix: "/api/masters/:kind/register",
    write: ["masters.manage"],
    read: ["stock.view", "masters.manage"],
  },
  {
    prefix: "/api/masters/:kind/:id/history",
    write: ["masters.manage"],
    read: ["stock.view", "masters.manage"],
  },
  {
    prefix: "/api/raw-material",
    write: ["receipts.manage"],
    read: ["stock.view", "receipts.manage"],
  },
  {
    prefix: "/api/job-work",
    write: ["job_work.manage"],
    read: ["stock.view", "job_work.manage", "job_work.settle"],
  },
  {
    prefix: "/api/job-work/reconciliation/settlements",
    write: ["job_work.settle"],
    read: ["stock.view", "job_work.manage", "job_work.settle"],
  },
  {
    prefix: "/api/job-work/reconciliation",
    write: ["job_work.manage", "job_work.settle"],
    read: ["stock.view", "job_work.manage", "job_work.settle"],
  },
  {
    prefix: "/api/job-work/responsibility",
    // The action in the body selects manage or settle; holding neither is always denied.
    write: ["job_work.manage", "job_work.settle"],
    read: ["stock.view", "job_work.manage", "job_work.settle"],
  },
  {
    prefix: "/api/orders",
    write: ["orders.manage"],
    read: ["orders.view", "orders.manage"],
  },
  {
    prefix: "/api/packing",
    write: ["packing.manage"],
    read: ["stock.view", "packing.manage"],
  },
  {
    prefix: "/api/packing/operations",
    write: ["packing.manage"],
    read: ["packing.manage"],
  },
  {
    prefix: "/api/challans",
    write: ["challans.manage"],
    read: ["stock.view", "challans.manage"],
  },
  {
    prefix: "/api/challans/operations",
    write: ["challans.manage"],
    read: ["challans.manage"],
  },
  {
    prefix: "/api/color-recipes",
    write: ["masters.manage"],
    read: ["masters.manage"],
  },
  {
    prefix: "/api/pvc-tubes",
    write: ["pvc.manage"],
    read: ["stock.view", "pvc.manage"],
  },
  {
    prefix: "/api/recycle-bin",
    write: ["history.restore"],
    read: ["history.restore"],
  },
];

const OWNER_ROUTE = (key: string) =>
  key.startsWith("GET /api/diagnostics") ||
  (/^[A-Z]+ \/api\/auth\//.test(key) &&
    !PUBLIC_ROUTES.has(key) &&
    !SESSION_ROUTES.has(key));

function businessRule(path: string): BusinessRule | undefined {
  return BUSINESS_RULES.filter(
    (rule) => path === rule.prefix || path.startsWith(`${rule.prefix}/`),
  ).sort((a, b) => b.prefix.length - a.prefix.length)[0];
}

const SAMPLE_PARAMS: Record<string, string> = {
  kind: "quality",
  entity: "raw_entry",
  version: "1",
};

function concretePath(path: string): string {
  return path.replace(
    /:([A-Za-z]+)/g,
    (_, name: string) =>
      SAMPLE_PARAMS[name] ?? "00000000-0000-4000-8000-000000000001",
  );
}

/** Concrete method and path pairs, ignoring middleware-only registrations. */
const ROUTES = [
  ...new Set(
    app.routes
      .filter((route) => route.method !== "ALL" && !route.path.endsWith("*"))
      .map((route) => `${route.method} ${route.path}`),
  ),
].map((key) => {
  const [method = "", path = ""] = key.split(" ");
  return { key, method, path, url: concretePath(path) };
});

function sessionReply(
  role: "staff" | "super_admin",
  permissions: readonly WorkPermission[] | null,
  allWorkPermissions = false,
) {
  const now = new Date();
  const workRole =
    permissions === null
      ? Object.fromEntries(
          Object.keys(fixtureWorkRoleRow).map((key) => [key, null]),
        )
      : {
          ...fixtureWorkRoleRow,
          permissions: JSON.stringify(permissions),
          all_work_permissions: allWorkPermissions ? 1 : 0,
        };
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
          permissions === null ? null : fixtureWorkRoleId,
          null,
          null,
          new Date(now.getTime() + 30 * 86_400_000).toISOString(),
          now.toISOString(),
          ...Object.values(workRole).map((value) =>
            value === null ? null : String(value),
          ),
        ],
      ],
      types: [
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
      ].map((name) => ({
        name,
        type:
          name === "permission_version" ||
          name === "version" ||
          name === "all_work_permissions"
            ? "INT"
            : "VARCHAR",
      })),
      rowsAffected: 0,
    },
    { headers: { "TiDB-Session": "test-session" } },
  );
}

async function send(
  route: (typeof ROUTES)[number],
  init: { headers: Record<string, string> },
) {
  const body = route.method === "GET" || route.method === "DELETE";
  return app.request(
    route.url,
    {
      method: route.method,
      headers: body
        ? init.headers
        : { ...init.headers, "Content-Type": "application/json" },
      ...(body ? {} : { body: "{}" }),
    },
    databaseEnv,
  );
}

const read = (method: string) => method === "GET" || method === "HEAD";
const allExcept = (removed: readonly WorkPermission[]) =>
  WORK_ROLE_PERMISSION_CATALOG.filter(
    (permission) => !removed.includes(permission),
  );

describe("every API route has an access class", () => {
  test("the route table is not empty and every route is classified", () => {
    expect(ROUTES.length).toBeGreaterThan(50);
    const unclassified = ROUTES.filter(
      ({ key, path }) =>
        !PUBLIC_ROUTES.has(key) &&
        !SESSION_ROUTES.has(key) &&
        !OWNER_ROUTE(key) &&
        !businessRule(path) &&
        key !== "POST /api/telegram/webhook",
    ).map(({ key }) => key);
    expect(unclassified).toEqual([]);
  });

  test("every listed public or session route still exists", () => {
    const keys = new Set(ROUTES.map(({ key }) => key));
    for (const key of [...PUBLIC_ROUTES, ...SESSION_ROUTES])
      expect(keys.has(key)).toBe(true);
  });

  const protectedRoutes = ROUTES.filter(({ key }) => !PUBLIC_ROUTES.has(key));
  test.each(protectedRoutes.map((route) => [route.key, route] as const))(
    "%s rejects a request without credentials before any database work",
    async (_, route) => {
      const transport = spyOn(globalThis, "fetch");
      const response = await send(route, {
        headers: { "X-App-Version": APP_VERSION },
      });
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "unauthorized" });
      expect(transport).not.toHaveBeenCalled();
    },
  );
});

describe("owner-only routes", () => {
  const ownerRoutes = ROUTES.filter(({ key }) => OWNER_ROUTE(key));
  test.each(ownerRoutes.map((route) => [route.key, route] as const))(
    "%s denies staff holding every work permission",
    async (_, route) => {
      const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
        sessionReply("staff", WORK_ROLE_PERMISSION_CATALOG, true),
      );
      const response = await send(route, { headers });
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "forbidden" });
      expect(transport).toHaveBeenCalledTimes(1);
    },
  );
});

describe("business routes", () => {
  const businessRoutes = ROUTES.filter(
    ({ key, path }) =>
      !PUBLIC_ROUTES.has(key) &&
      !SESSION_ROUTES.has(key) &&
      !OWNER_ROUTE(key) &&
      businessRule(path),
  );

  test.each(
    businessRoutes.flatMap((route) => [
      [route.key, "no work role", null, route] as const,
      [route.key, "an empty work role", [], route] as const,
    ]),
  )("%s denies %s before business SQL", async (_, __, permissions, route) => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      sessionReply("staff", permissions),
    );
    const response = await send(route, { headers });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "forbidden" });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  test.each(
    businessRoutes.flatMap((route) => {
      const rule = businessRule(route.path);
      const required = read(route.method) ? rule?.read : rule?.write;
      return required ? [[route.key, required, route] as const] : [];
    }),
  )(
    "%s denies a role holding everything except %p",
    async (_, required, route) => {
      const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
        sessionReply("staff", allExcept(required)),
      );
      const response = await send(route, { headers });
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "forbidden" });
      expect(transport).toHaveBeenCalledTimes(1);
    },
  );

  test.each(
    businessRoutes
      .filter(({ path, method }) => !read(method) && path.endsWith("/restore"))
      .map((route) => [route.key, route] as const),
  )("%s also requires Restore history", async (_, route) => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      sessionReply("staff", allExcept(["history.restore"])),
    );
    const response = await send(route, { headers });
    expect(response.status).toBe(403);
    expect(transport).toHaveBeenCalledTimes(1);
  });
});

describe("session-only routes", () => {
  test("search with an empty work role runs no business SQL", async () => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      sessionReply("staff", []),
    );
    const response = await app.request(
      "/api/search?q=blue",
      { headers },
      databaseEnv,
    );
    expect(response.status).toBe(200);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  test("overview with an empty work role runs no business SQL and rejects explicit lanes", async () => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      sessionReply("staff", []),
    );
    const overview = await app.request(
      "/api/overview?company=00000000-0000-4000-8000-000000000001",
      { headers },
      databaseEnv,
    );
    expect(overview.status).toBe(200);
    expect(transport).toHaveBeenCalledTimes(1);

    for (const lane of ["orders", "stock", "job", "returns"] as const) {
      transport.mockClear();
      transport.mockResolvedValueOnce(sessionReply("staff", []));
      const denied = await app.request(
        `/api/overview?company=00000000-0000-4000-8000-000000000001&lane=${lane}`,
        { headers },
        databaseEnv,
      );
      expect(denied.status).toBe(403);
      expect(await denied.json()).toEqual({ error: "forbidden" });
      expect(transport).toHaveBeenCalledTimes(1);
    }
  });
});
