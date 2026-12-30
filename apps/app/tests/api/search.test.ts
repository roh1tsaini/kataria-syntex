import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { SearchResponse } from "@kataria-syntex/shared";
import { jobWorkRecordSchema } from "@kataria-syntex/shared/job-work-flow";
import { app } from "../../src/server/index";
import type { Env } from "../../src/server/env";
import { APP_VERSION } from "../../src/server/lib/app-version";

import { databaseEnv, headers, sessionReply } from "./session-fixture";

afterEach(() => mock.restore());
function session() {
  return sessionReply();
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
  if (!/^select /i.test(query)) return [];
  let depth = 0;
  let inQuote = false;
  let end = query.length;
  for (let index = 7; index < query.length; index++) {
    const character = query[index] ?? "";
    if (inQuote) {
      if (character === "'") inQuote = false;
      continue;
    }
    if (character === "'") inQuote = true;
    else if (character === "(") depth++;
    else if (character === ")") depth--;
    else if (
      depth === 0 &&
      query.slice(index, index + 6).toLowerCase() === " from "
    ) {
      end = index;
      break;
    }
  }
  const list = query.slice(7, end);
  const parts: string[] = [];
  depth = 0;
  inQuote = false;
  let start = 0;
  for (let index = 0; index < list.length; index++) {
    const character = list[index] ?? "";
    if (inQuote) {
      if (character === "'") inQuote = false;
      continue;
    }
    if (character === "'") inQuote = true;
    else if (character === "(") depth++;
    else if (character === ")") depth--;
    else if (depth === 0 && list.startsWith(", ", index)) {
      parts.push(list.slice(start, index));
      start = index + 2;
      index++;
    }
  }
  parts.push(list.slice(start));
  return parts.map((part) => {
    const alias = / as `([^`]+)`$/i.exec(part)?.[1];
    if (alias) return alias;
    // JSON-extracted scalars answer by their document path.
    const path = /'\$\.[^']+'/.exec(part)?.[0].slice(1, -1);
    if (path) return path;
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

/** Serves one challan and job work row to the search queries. */
function mockRegisterRows() {
  const timestamp = "2026-11-26T00:00:00.000Z";
  const record = jobWorkRecordSchema.parse({
    companyId: "company",
    date: "2026-11-26",
    jobWorkerId: "worker-1",
    jobWorkerName: "Shree Dyers",
    deliveryLocationId: null,
    deliveryLocationLabel: "",
    remarks: "",
    makeChallan: true,
    tareItems: [],
    typeId: "jw1",
    typeName: "Job Work Challan",
    lots: [
      {
        key: "lot-1",
        id: "lot-1",
        lotNo: "L1",
        denier: "150D/48",
        colorId: null,
        colorLabel: "",
        allocations: [],
        redyeOf: [],
        isRedye: false,
        sentCones: 10,
        sentKg: 20,
        boxes: [
          {
            key: "box-1",
            boxNo: "B-1",
            cones: "10",
            grossKg: "20",
            packingTareKg: "0",
            skipTareIds: [],
            packType: "box",
          },
        ],
      },
    ],
    id: "jw-1",
    revision: 1,
    updatedAt: timestamp,
    challanNo: "JW1-3",
    financialYear: "FY 2026-27",
    reason: "",
    totalLots: 1,
    totalBoxes: 1,
    totalCones: 10,
    totalGrossKg: 20,
    totalLessKg: 0,
    totalNetKg: 20,
  });
  return spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(session())
    .mockImplementation((async (
      _url: string | URL | Request,
      init?: RequestInit,
    ) => {
      const query = (
        JSON.parse(String(init?.body ?? "{}")) as { query?: string }
      ).query;
      if (!query || !/^select/i.test(query)) return databaseReply();
      if (query.includes("from `operation_records`")) {
        if (query.includes("'job_work'"))
          return rowReply(query, {
            id: "jw-1",
            kind: "job_work",
            date: "2026-11-26",
            data: JSON.stringify(record),
            "$.challanNo": "JW1-3",
            "$.makeChallan": 1,
            "$.jobWorkerName": "Shree Dyers",
          });
        if (query.includes("$.challanNo"))
          return rowReply(query, {
            id: "ch-1",
            date: "2026-11-26",
            "$.challanNo": "DC1-7",
            "$.partyName": "Yellow Traders",
            "$.challanType": "custom",
            "$.typeName": "Sample Pass",
          });
        return databaseReply();
      }
      return databaseReply();
    }) as unknown as typeof fetch);
}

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
  test("reads every search category for any signed-in user", async () => {
    const transport = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(session())
      .mockImplementation((async () =>
        databaseReply()) as unknown as typeof fetch);
    const response = await app.request(
      "/api/search?q=test&company=company",
      { headers },
      databaseEnv,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      orders: [],
      job_work: [],
      challans: [],
      masters: [],
    });
    const sql = transport.mock.calls
      .slice(1)
      .map((call) => call[1]?.body?.toString() ?? "");
    expect(sql.filter((query) => query.includes("from `orders`"))).toHaveLength(
      1,
    );
    expect(
      sql.filter((query) => query.includes("from `operation_records`")),
    ).toHaveLength(2);
    expect(
      sql.filter((query) =>
        /from `(companies|parties|colors|qualities|tare_items)`/.test(query),
      ),
    ).toHaveLength(5);
    const tareQuery = sql.find((query) => query.includes("from `tare_items`"));
    expect(tareQuery).toContain("`tare_items`.`weight_kg`");
    expect(tareQuery).toContain("`tare_items`.`applies_to`");
    expect(tareQuery).toContain("' kg'");
    expect(tareQuery).toContain("'Per cone'");
    expect(tareQuery).toContain("'Per row'");
  });
  test("finds tare items by weight and applies-to label", async () => {
    const queries: string[] = [];
    spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(session())
      .mockImplementation((async (
        _url: string | URL | Request,
        init?: RequestInit,
      ) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          query?: string;
        };
        const query = body.query ?? "";
        queries.push(query);
        if (query.includes("from `tare_items`"))
          return rowReply(query, { id: "tare-1", name: "Carton" });
        return databaseReply();
      }) as unknown as typeof fetch);
    const response = await app.request(
      "/api/search?q=per%20row&company=company",
      { headers },
      databaseEnv,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as SearchResponse;
    expect(body.masters).toContainEqual(
      expect.objectContaining({
        id: "tare-1",
        category: "masters",
        title: "Carton",
        badge: "Tare",
        href: "/masters?list=tare_item&task=form:tare-1",
      }),
    );
    const tareQuery = queries.find((query) =>
      query.includes("from `tare_items`"),
    );
    expect(tareQuery).toContain("weight_kg");
    expect(tareQuery).toContain("applies_to");
    expect(tareQuery).toContain("Per row");
    expect(tareQuery).toContain("Per cone");
  });
  test("maps challan and job work hits to their detail links", async () => {
    mockRegisterRows();
    const response = await app.request(
      "/api/search?q=yellow&company=company",
      { headers },
      databaseEnv,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as SearchResponse;
    expect(body.job_work).toEqual([
      expect.objectContaining({
        id: "jw-1",
        category: "job_work",
        title: "JW1-3",
        href: "/job-work?task=view:jw-1",
        badge: "Job work",
      }),
    ]);
    expect(body.job_work[0]?.subtitle).toContain("Shree Dyers");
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
  });
  test("returns every register hit for any signed-in user", async () => {
    mockRegisterRows();
    const body = (await (
      await app.request(
        "/api/search?q=yellow&company=company",
        { headers },
        databaseEnv,
      )
    ).json()) as SearchResponse;
    expect(body.job_work).toHaveLength(1);
    expect(body.challans).toHaveLength(1);
    expect(body.masters).toEqual([]);
  });
  test("ascii searches use ILIKE without LOWER wrappers", async () => {
    const queries: string[] = [];
    spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(session())
      .mockImplementation((async (
        _url: string | URL | Request,
        init?: RequestInit,
      ) => {
        const query = (
          JSON.parse(String(init?.body ?? "{}")) as { query?: string }
        ).query;
        if (query) queries.push(query);
        return databaseReply();
      }) as unknown as typeof fetch);
    const response = await app.request(
      "/api/search?q=yellow&company=company",
      { headers },
      databaseEnv,
    );
    expect(response.status).toBe(200);
    expect(queries.length).toBeGreaterThan(0);
    for (const query of queries) {
      expect(query).toContain("ILIKE");
      expect(query).not.toContain("LOWER(");
    }
  });
  test("non-ascii searches fall back to LOWER LIKE", async () => {
    const queries: string[] = [];
    spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(session())
      .mockImplementation((async (
        _url: string | URL | Request,
        init?: RequestInit,
      ) => {
        const query = (
          JSON.parse(String(init?.body ?? "{}")) as { query?: string }
        ).query;
        if (query) queries.push(query);
        return databaseReply();
      }) as unknown as typeof fetch);
    const response = await app.request(
      `/api/search?q=${encodeURIComponent("café")}&company=company`,
      { headers },
      databaseEnv,
    );
    expect(response.status).toBe(200);
    expect(queries.length).toBeGreaterThan(0);
    for (const query of queries) {
      expect(query).toContain("LOWER(");
      expect(query).toContain("LIKE");
      expect(query).not.toContain("ILIKE");
    }
  });
  test("compact number matching replaces spacing and dashes once per field", async () => {
    const queries: string[] = [];
    spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(session())
      .mockImplementation((async (
        _url: string | URL | Request,
        init?: RequestInit,
      ) => {
        const query = (
          JSON.parse(String(init?.body ?? "{}")) as { query?: string }
        ).query;
        if (query) queries.push(query);
        return databaseReply();
      }) as unknown as typeof fetch);
    const response = await app.request(
      "/api/search?q=jw1%203&company=company",
      { headers },
      databaseEnv,
    );
    expect(response.status).toBe(200);
    const jobWorkQuery = queries.find(
      (query) =>
        query.includes("from `operation_records`") &&
        query.includes("'job_work'"),
    );
    expect(jobWorkQuery).toContain("REPLACE(REPLACE(");
    expect(jobWorkQuery).toContain("ILIKE");
    expect(jobWorkQuery).not.toContain("LOWER(");
    expect(jobWorkQuery?.split("'$.challanNo'").length).toBe(3);
    const challanQuery = queries.find(
      (query) =>
        query.includes("from `operation_records`") &&
        query.includes("'challan'") &&
        query.includes("'$.challanNo'"),
    );
    expect(challanQuery).toContain("REPLACE(REPLACE(");
    expect(challanQuery).toContain("ILIKE");
    expect(challanQuery).not.toContain("LOWER(");
    expect(challanQuery?.split("'$.challanNo'").length).toBe(3);
    expect(challanQuery?.split("'$.rows[*].boxNo'").length).toBe(2);
  });
  test("normalizes phone queries when searching companies and parties", async () => {
    for (const [input, expected] of [
      ["98765", "98765"],
      ["9876543210", "9876543210"],
      ["+91 98765 43210", "9876543210"],
      ["09876543210", "9876543210"],
    ] as const) {
      const queries: string[] = [];
      spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(session())
        .mockImplementation((async (
          _url: string | URL | Request,
          init?: RequestInit,
        ) => {
          const query = (
            JSON.parse(String(init?.body ?? "{}")) as { query?: string }
          ).query;
          if (query) queries.push(query);
          return databaseReply();
        }) as unknown as typeof fetch);
      const response = await app.request(
        `/api/search?q=${encodeURIComponent(input)}&company=company`,
        { headers },
        databaseEnv,
      );
      expect(response.status).toBe(200);
      const companySql = queries.find((query) =>
        query.includes("from `companies`"),
      );
      const partySql = queries.find((query) =>
        query.includes("from `parties`"),
      );
      expect(companySql, input).toContain("`companies`.`phones`");
      expect(companySql, input).toContain(`%${expected}%`);
      expect(partySql, input).toContain("`parties`.`mobile`");
      expect(partySql, input).toContain(`%${expected}%`);
      mock.restore();
    }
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
