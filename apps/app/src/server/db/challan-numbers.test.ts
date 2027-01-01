import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import {
  checkChallanNumber,
  claimChallanNumber,
  renumberType,
  skipUsedNumbers,
} from "../modules/challan-numbers";
import { ChallanNumberTakenError } from "../modules/operation-register-rules";
import type { challanTypes } from "./schema";

type Row = Record<string, string | number | null>;
type Answer = [RegExp, Row[]];

const nowIso = "2026-12-01T00:00:00.000Z";
const typeRow = (over: Row = {}): Row => ({
  id: "delivery",
  company_id: "firm",
  name: "Delivery Challan",
  prefix: "JE",
  suffix: "",
  terms: null,
  reset_on_financial_year: 0,
  created_at: nowIso,
  updated_at: nowIso,
  ...over,
});
/** The type as the query builder hands it back. */
const type: typeof challanTypes.$inferSelect = {
  id: "delivery",
  companyId: "firm",
  name: "Delivery Challan",
  prefix: "JE",
  suffix: "",
  terms: null,
  resetOnFinancialYear: 0,
  createdAt: nowIso,
  updatedAt: nowIso,
};
const holderRow = (over: Row = {}): Row => ({
  challan_no: "JE-2",
  party: "Shah Textiles",
  worker: null,
  date: "2026-12-28",
  deleted_at: null,
  ...over,
});

/** Names a selected column as the driver does: its alias, or its own name. */
function columns(query: string): string[] {
  const list = /^select (.+?) from `/i.exec(query)?.[1] ?? "";
  return list
    .split(/, (?=`|json_unquote)/)
    .map(
      (field) =>
        / as `([^`]+)`$/.exec(field)?.[1] ??
        [...field.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ??
        field,
    );
}

function database(answers: Answer[]) {
  const queries: string[] = [];
  const client = connect({
    host: "database.example.invalid",
    username: "test",
    password: "test",
    database: "test",
    fetch: async (_url, init) => {
      const { query } = JSON.parse(String(init?.body)) as { query: string };
      queries.push(query);
      const rows = answers.find(([match]) => match.test(query))?.[1] ?? [];
      const names = /^select /i.test(query) ? columns(query) : [];
      return Response.json(
        {
          rows: rows.map((row) =>
            names.map((name) =>
              row[name] === undefined || row[name] === null
                ? null
                : String(row[name]),
            ),
          ),
          types: names.map((name) => ({
            name,
            type: typeof rows[0]?.[name] === "number" ? "INT" : "VARCHAR",
          })),
          rowsAffected: 1,
        },
        { headers: { "TiDB-Session": "numbers-session" } },
      );
    },
  });
  return { db: drizzle({ client }), queries };
}

const TYPE = /from `challan_types`/;
const COUNTER = /from `operation_sequences`/;
const HOLDER = /from `challan_numbers` inner join/;
const AHEAD = /^select `number` from `challan_numbers`/;

const base = {
  company: "firm",
  recordId: "new-record",
  typeId: "delivery",
  challanType: "delivery" as const,
  date: "2026-12-29",
  previous: null,
};
const claim = (
  answers: Answer[],
  over: Partial<Parameters<typeof claimChallanNumber>[1]> = {},
) => {
  const { db, queries } = database(answers);
  return {
    queries,
    result: db.transaction((tx) =>
      claimChallanNumber(tx, { ...base, ...over }),
    ),
  };
};

describe("challan numbers in the database", () => {
  test("a used number is refused with the challan that has it", async () => {
    for (const [row, deleted] of [
      [holderRow(), false],
      [holderRow({ deleted_at: nowIso }), true],
    ] as const) {
      const { queries, result } = claim(
        [
          [TYPE, [typeRow()]],
          [HOLDER, [row]],
        ],
        { typed: { number: 2, continues: false } },
      );
      const error = await result.then(
        () => null,
        (reason: unknown) => reason,
      );
      expect(error).toBeInstanceOf(ChallanNumberTakenError);
      expect(error).toMatchObject({
        code: "challan_number_taken",
        detail: {
          holder: {
            challanNo: "JE-2",
            name: "Shah Textiles",
            date: "2026-12-28",
            deleted,
          },
        },
      });
      expect(queries.at(-1)).toBe("ROLLBACK");
      expect(queries.some((query) => /^(insert|update)/.test(query))).toBe(
        false,
      );
      // One indexed read, locked, and never a scan of the challans.
      const read = queries.find((query) => HOLDER.test(query)) ?? "";
      expect(read).toContain("`number` = 2");
      expect(read).toContain("for update");
    }
  });

  test("a restarting type compares one financial year, another type every year", async () => {
    for (const reset of [0, 1]) {
      const { queries, result } = claim(
        [[TYPE, [typeRow({ reset_on_financial_year: reset })]]],
        { typed: { number: 2, continues: false } },
      );
      await expect(result).resolves.toEqual({
        typeName: "Delivery Challan",
        challanNo: "JE-2",
      });
      expect(
        queries
          .find((query) => HOLDER.test(query))
          ?.includes("`financial_year` = '2026-27'"),
      ).toBe(reset === 1);
    }
  });

  test("a higher number moves the count only when asked", async () => {
    const moved = claim([[TYPE, [typeRow()]]], {
      typed: { number: 50, continues: true },
    });
    await moved.result;
    expect(
      moved.queries.find((query) =>
        /^insert into `operation_sequences`/.test(query),
      ),
    ).toMatch(/51.*greatest/);

    const alone = claim([[TYPE, [typeRow()]]], {
      typed: { number: 50, continues: false },
    });
    await alone.result;
    expect(
      alone.queries.some((query) =>
        /^insert into `operation_sequences`/.test(query),
      ),
    ).toBe(false);
    // Only a count standing on this very number steps past it.
    expect(
      alone.queries.find((query) =>
        /^update `operation_sequences`/.test(query),
      ),
    ).toMatch(/`next_number` = 51 where .*`next_number` = 50/);
  });

  test("an automatic number steps over used ones in one read", async () => {
    const { queries, result } = claim([
      [TYPE, [typeRow()]],
      [COUNTER, [{ next_number: 49 }]],
      [AHEAD, [{ number: 49 }, { number: 50 }, { number: 52 }]],
    ]);
    await expect(result).resolves.toMatchObject({ challanNo: "JE-51" });
    expect(queries.filter((query) => AHEAD.test(query))).toHaveLength(1);
    expect(
      queries.find((query) => /^insert into `challan_numbers`/.test(query)),
    ).toContain("'JE-51', 51");
  });

  test("an edit that keeps its number and year asks the database nothing", async () => {
    const previous = {
      challanNo: "JE-2",
      typeName: "Delivery Challan",
      typeId: "delivery",
      date: "2026-12-01",
    };
    const { queries, result } = claim([], { previous });
    await expect(result).resolves.toMatchObject({ challanNo: "JE-2" });
    expect(queries).toEqual(["BEGIN", "COMMIT"]);

    // A new number leaves the challan's own row out of the check.
    const edit = claim([[TYPE, [typeRow({ name: "Renamed" })]]], {
      recordId: "own",
      previous,
      typed: { number: 5, continues: false },
    });
    await expect(edit.result).resolves.toEqual({
      challanNo: "JE-5",
      typeName: "Delivery Challan",
    });
    expect(edit.queries.find((query) => HOLDER.test(query))).toContain(
      "`record_id` <> 'own'",
    );
  });

  test("moving a saved challan into another year checks its number there", async () => {
    const previous = {
      challanNo: "JE-2",
      typeName: "Delivery Challan",
      typeId: "delivery",
      date: "2026-04-01",
    };
    await expect(
      claim(
        [
          [TYPE, [typeRow({ reset_on_financial_year: 1 })]],
          [HOLDER, [holderRow({ date: "2026-03-30" })]],
        ],
        { previous, date: "2026-03-31" },
      ).result,
    ).rejects.toBeInstanceOf(ChallanNumberTakenError);
  });

  test("the types of a firm are read ahead together", async () => {
    const { db, queries } = database([
      [
        /^select `type_id`, `number` from `challan_numbers`/,
        [
          { type_id: "delivery", number: 3 },
          { type_id: "delivery", number: 4 },
        ],
      ],
    ]);
    const next = await skipUsedNumbers(
      db,
      [type, { ...type, id: "t2", resetOnFinancialYear: 1 }],
      "2026-12-29",
      new Map([["delivery", 3]]),
    );
    expect([...next]).toEqual([
      ["delivery", 5],
      ["t2", 1],
    ]);
    expect(queries).toHaveLength(1);
  });

  test("the early check hides a type the person cannot make challans of", async () => {
    const answers: Answer[] = [
      [TYPE, [typeRow()]],
      [COUNTER, [{ financial_year: "", next_number: 2 }]],
    ];
    const ask = (allowed: boolean) =>
      checkChallanNumber(
        database(answers).db,
        "firm",
        "delivery",
        { date: "2026-12-29", number: 50, record: null },
        () => allowed,
      );
    await expect(ask(true)).resolves.toEqual({
      holder: null,
      next: 2,
      after: 51,
    });
    await expect(ask(false)).rejects.toMatchObject({ code: "not_found" });
  });

  test("a new prefix reads every printed number of the type again", async () => {
    const { db, queries } = database([]);
    await db.transaction((tx) =>
      renumberType(tx, "firm", "delivery", { prefix: "KS", suffix: "/26" }),
    );
    const update = queries.find((query) =>
      query.startsWith("update `challan_numbers`"),
    );
    expect(update).toContain("= 'KS-'");
    expect(update).toContain("= '/26'");
    expect(update).toContain("else 0 end");
  });

  test("the migration fills the table from every numbered challan", () => {
    const folder = new URL("../../../drizzle/", import.meta.url);
    const name = readdirSync(folder).find((entry) =>
      entry.endsWith("_challan_numbers"),
    );
    const sql = readFileSync(new URL(`${name}/migration.sql`, folder), "utf8");
    expect(sql).toContain("INSERT INTO `challan_numbers`");
    expect(sql).toContain("FROM `operation_records`");
    // Challans in the Recycle bin hold their numbers too.
    expect(sql).not.toContain("deleted_at");
  });
});
