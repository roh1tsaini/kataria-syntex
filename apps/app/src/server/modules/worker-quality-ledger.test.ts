import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import type { Database } from "../lib/db";
import { readWorkerQualityLedger } from "./worker-quality-ledger";

type Row = Record<string, string | number | null>;

/** Reads the select list in order, so two `id` or `net_kg` fields stay apart. */
function selectedFields(query: string) {
  const list = /^select (.+?) from /i.exec(query)?.[1] ?? "";
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < list.length; index++) {
    if (list[index] === "(") depth++;
    else if (list[index] === ")") depth--;
    else if (depth === 0 && list.startsWith(", ", index)) {
      parts.push(list.slice(start, index));
      start = index + 2;
      index++;
    }
  }
  parts.push(list.slice(start));
  return parts.map((field) => {
    // JSON-extracted scalars answer by their document path. A field is
    // guarded when it carries the json_type check that keeps a stored JSON
    // null as SQL null instead of the text 'null' (see `answer`).
    const path = /'\$\.[^']+'/.exec(field)?.[0].slice(1, -1);
    if (path) return { keys: [path], guarded: field.includes("json_type") };
    const names = [...field.matchAll(/`([^`]+)`/g)].map(
      (match) => match[1] ?? "",
    );
    const column = names.at(-1) ?? field;
    return names.length > 1
      ? { keys: [`${names[0]}.${column}`, column], guarded: false }
      : { keys: [column], guarded: false };
  });
}

function answer(query: string, rows: Row[]) {
  const fields = selectedFields(query);
  const valueOf = (field: { keys: string[] }, row: Row) =>
    field.keys.map((key) => row[key]).find((value) => value !== undefined);
  return {
    rows: rows.map((row) =>
      fields.map((field) => {
        const value = valueOf(field, row);
        // A fixture null at a JSON path is a stored JSON null. Unguarded
        // json_unquote turns it into the text 'null'; the guarded form
        // keeps SQL null. A missing path is SQL null either way.
        if (field.keys[0]?.startsWith("$.") && value === null)
          return field.guarded ? null : "null";
        return value === undefined || value === null ? null : String(value);
      }),
    ),
    types: fields.map((field) => ({
      name: field.keys[0] ?? "value",
      type:
        typeof valueOf(field, rows[0] ?? {}) === "number"
          ? "DOUBLE"
          : "VARCHAR",
    })),
  };
}

/**
 * Answers the ledger's independent reads. Rows use the qualified select name
 * (`worker_arrivals.net_kg`) where a column repeats across the join.
 */
function ledgerDatabase(
  fixtures: {
    sends?: Row[];
    portions?: Row[];
    links?: Row[];
    companyRows?: Row[];
  } = {},
) {
  const queries: string[] = [];
  const client = connect({
    host: "database.example.invalid",
    username: "test",
    password: "test",
    database: "test",
    fetch: async (_url, init) => {
      const body: unknown = JSON.parse(init?.body ?? "{}");
      if (
        !body ||
        typeof body !== "object" ||
        !("query" in body) ||
        typeof body.query !== "string"
      )
        throw new Error("invalid_test_request");
      const query = body.query;
      queries.push(query);

      const rows = (): Row[] => {
        if (/from `companies`/i.test(query))
          return fixtures.companyRows ?? [{ id: "company-1" }];
        if (/from `worker_return_sources`/i.test(query))
          return fixtures.links ?? [];
        if (/from `parties`/i.test(query))
          return [{ id: "worker-1", name: "Surat Dye Works" }];
        if (/from `worker_quality_openings`/i.test(query))
          return [{ quality: "150/48", opening_kg: 50 }];
        if (/from `job_sends`/i.test(query))
          return (
            fixtures.sends ?? [
              {
                id: "send-1",
                "$.denier": "150/48",
                "$.netKg": 100,
                denier: null,
              },
              {
                id: "send-2",
                "$.denier": "300 LICHI",
                "$.netKg": 120,
                denier: null,
              },
            ]
          );
        if (/from `worker_arrivals`/i.test(query))
          // arr-1 holds two portions, so its 40 kg arrival weight cannot stand
          // in for the unweighed second output.
          return (
            fixtures.portions ?? [
              {
                "worker_arrivals.id": "arr-1",
                "worker_arrivals.net_kg": 40,
                "worker_return_outputs.id": "out-1",
                "worker_return_outputs.denier": "150/48",
                "worker_return_outputs.net_kg": 40,
              },
              {
                "worker_arrivals.id": "arr-1",
                "worker_arrivals.net_kg": 40,
                "worker_return_outputs.id": "out-2",
                "worker_return_outputs.denier": "150/48",
                "worker_return_outputs.net_kg": null,
              },
              {
                "worker_arrivals.id": "arr-2",
                "worker_arrivals.net_kg": 95,
                "worker_return_outputs.id": "out-3",
                "worker_return_outputs.denier": "300 LICHI",
                "worker_return_outputs.net_kg": 95,
              },
            ]
          );
        return [];
      };

      return Response.json(
        { ...answer(query, rows()), rowsAffected: 0 },
        { headers: { "TiDB-Session": "worker-quality-ledger-test-session" } },
      );
    },
  });
  return { db: drizzle({ client }) as Database, queries };
}

describe("worker quality ledger returns", () => {
  test("counts an unweighed return portion and leaves closing unknown", async () => {
    const { db } = ledgerDatabase();

    const ledger = await readWorkerQualityLedger(db, "company-1", "worker-1");

    expect(ledger.rows).toEqual([
      {
        quality: "150/48",
        openingKg: 50,
        outKg: 100,
        returnedKg: 40,
        // 50 + 100 - 40 would read 110 kg, but one portion has no weight.
        closingKg: null,
        sendCount: 1,
        returnCount: 2,
        unweighedReturnCount: 1,
        overReturned: false,
      },
      {
        quality: "300 LICHI",
        openingKg: 0,
        outKg: 120,
        returnedKg: 95,
        closingKg: 25,
        sendCount: 1,
        returnCount: 1,
        unweighedReturnCount: 0,
        overReturned: false,
      },
    ]);
    // Known totals stay exact and the unknown one is named, never netted off.
    expect(ledger.totals).toEqual({
      openingKg: 50,
      outKg: 220,
      returnedKg: 135,
      closingKg: null,
      unweighedReturnCount: 1,
    });
  });
  test("credits known link weights and leaves an unweighed link unknown", async () => {
    const { db } = ledgerDatabase({
      portions: [
        {
          "worker_arrivals.id": "arr-1",
          "worker_arrivals.net_kg": 100,
          "worker_return_outputs.id": "out-1",
          "worker_return_outputs.denier": null,
          "worker_return_outputs.net_kg": 100,
        },
      ],
      links: [
        { output_id: "out-1", send_id: "send-1", net_kg: 30, denier: null },
        { output_id: "out-1", send_id: "send-2", net_kg: null, denier: null },
      ],
    });

    const ledger = await readWorkerQualityLedger(db, "company-1", "worker-1");

    expect(ledger.rows).toEqual([
      {
        quality: "150/48",
        openingKg: 50,
        outKg: 100,
        returnedKg: 30,
        closingKg: 120,
        sendCount: 1,
        returnCount: 1,
        unweighedReturnCount: 0,
        overReturned: false,
      },
      {
        quality: "300 LICHI",
        openingKg: 0,
        outKg: 120,
        returnedKg: 0,
        closingKg: null,
        sendCount: 1,
        returnCount: 1,
        unweighedReturnCount: 1,
        overReturned: false,
      },
    ]);
    expect(ledger.totals).toEqual({
      openingKg: 50,
      outKg: 220,
      returnedKg: 30,
      closingKg: null,
      unweighedReturnCount: 1,
    });
  });

  test("a send with a JSON null denier falls back to the batch denier, then to Unspecified", async () => {
    const { db } = ledgerDatabase({
      sends: [
        // Stored JSON nulls: the mock returns the text 'null' unless the
        // query guards with json_type, mirroring MySQL JSON_UNQUOTE.
        {
          id: "send-1",
          "$.denier": null,
          "$.netKg": 100,
          denier: "150/48",
        },
        {
          id: "send-2",
          "$.denier": null,
          "$.netKg": 40,
          denier: null,
        },
      ],
      portions: [],
    });

    const ledger = await readWorkerQualityLedger(db, "company-1", "worker-1");

    expect(ledger.rows.map((row) => row.quality)).not.toContain("null");
    expect(ledger.rows).toEqual([
      {
        quality: "150/48",
        openingKg: 50,
        outKg: 100,
        returnedKg: 0,
        closingKg: 150,
        sendCount: 1,
        returnCount: 0,
        unweighedReturnCount: 0,
        overReturned: false,
      },
      {
        quality: "Unspecified",
        openingKg: 0,
        outKg: 40,
        returnedKg: 0,
        closingKg: 40,
        sendCount: 1,
        returnCount: 0,
        unweighedReturnCount: 0,
        overReturned: false,
      },
    ]);
  });

  test("a missing company is not found without reading sends or arrivals", async () => {
    const { db, queries } = ledgerDatabase({ companyRows: [] });
    await expect(
      readWorkerQualityLedger(db, "company-1", "worker-1"),
    ).rejects.toMatchObject({ code: "not_found" });
    expect(queries.some((query) => query.includes("from `job_sends`"))).toBe(
      false,
    );
    expect(
      queries.some((query) => query.includes("from `worker_arrivals`")),
    ).toBe(false);
  });

  test("counts a lone portion by its arrival weight when the portion has none", async () => {
    const { db } = ledgerDatabase({
      sends: [
        {
          id: "send-1",
          "$.denier": "150/48",
          "$.netKg": 100,
          denier: null,
        },
      ],
      // arr-9 holds a single portion, so its recorded 25 kg arrival weight is
      // that portion's weight rather than an unknown split.
      portions: [
        {
          "worker_arrivals.id": "arr-9",
          "worker_arrivals.net_kg": 25,
          "worker_return_outputs.id": "out-9",
          "worker_return_outputs.denier": "150/48",
          "worker_return_outputs.net_kg": null,
        },
      ],
    });

    const ledger = await readWorkerQualityLedger(db, "company-1", "worker-1");

    expect(ledger.rows).toEqual([
      {
        quality: "150/48",
        openingKg: 50,
        outKg: 100,
        returnedKg: 25,
        closingKg: 125,
        sendCount: 1,
        returnCount: 1,
        unweighedReturnCount: 0,
        overReturned: false,
      },
    ]);
    expect(ledger.totals).toEqual({
      openingKg: 50,
      outKg: 100,
      returnedKg: 25,
      closingKg: 125,
      unweighedReturnCount: 0,
    });
  });
});
