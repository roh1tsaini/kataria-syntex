import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { masterInputSchema } from "@kataria-syntex/shared";
import { type Database } from "../lib/db";
import { fixtureAuth, writeAuthority } from "../db/auth-fixture";
import { masterInputsEqual, saveMaster } from "./masters";

type Step = {
  query: RegExp;
  rows?: (string | null)[][];
  types?: { name: string; type: string }[];
  changed?: number;
};

function scriptedDatabase(steps: Step[]): { db: Database; done: () => void } {
  let index = 0;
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
      const step = steps[index++];
      if (!step) throw new Error(`unexpected_test_query: ${body.query}`);
      expect(body.query).toMatch(step.query);
      return Response.json(
        {
          rows: step.rows ?? [],
          types: step.types ?? [],
          rowsAffected: step.changed ?? 0,
        },
        {
          status: 200,
          headers: { "TiDB-Session": "test-session" },
        },
      );
    },
  });
  return {
    db: drizzle({ client }),
    done: () => expect(index).toBe(steps.length),
  };
}

const businessAuth = fixtureAuth("test-user");
const begin: Step = { query: /^BEGIN$/ };
const commit: Step = { query: /^COMMIT$/ };

function writeSteps(): Step[] {
  return writeAuthority(businessAuth.userId).map(({ query, row }) => ({
    query,
    rows: [
      Object.values(row).map((value) =>
        value === null ? null : String(value),
      ),
    ],
    types: Object.entries(row).map(([name, value]) => ({
      name,
      type: typeof value === "number" ? "INT" : "VARCHAR",
    })),
  }));
}

function rowStep(
  query: RegExp,
  record: Record<string, string | number | null>,
): Step {
  return {
    query,
    rows: [
      Object.values(record).map((value) =>
        value === null ? null : String(value),
      ),
    ],
    types: Object.entries(record).map(([name, value]) => ({
      name,
      type: typeof value === "number" ? "INT" : "VARCHAR",
    })),
  };
}

describe("masterInputsEqual", () => {
  test("treats normalized equivalents as equal across master kinds", () => {
    const companyA = masterInputSchema.parse({
      kind: "company",
      name: "Kataria Syntex",
      gstin: "24ABCDE1234F1Z5",
      pan: "ABCDE1234F",
      address: "Surat",
    });
    const companyB = masterInputSchema.parse({
      kind: "company",
      name: "  Kataria Syntex  ",
      gstin: "24abcde1234f1z5",
      pan: "abcde1234f",
      address: "Surat ",
    });
    expect(masterInputsEqual(companyA, companyB)).toBe(true);
    expect(
      masterInputsEqual(
        companyA,
        masterInputSchema.parse({ ...companyA, address: "Ring road" }),
      ),
    ).toBe(false);
  });

  test("normalizes implied job-worker tag and tag ordering for parties", () => {
    const saved = masterInputSchema.parse({
      kind: "party",
      name: "Surat Dyeing",
      tags: ["supplier", "job worker"],
      jobWorker: { capacityCones: 80, alertDays: 5 },
    });
    const submitted = masterInputSchema.parse({
      kind: "party",
      name: "Surat Dyeing",
      tags: ["supplier"],
      jobWorker: { capacityCones: 80, alertDays: 5 },
    });
    expect(masterInputsEqual(saved, submitted)).toBe(true);
    expect(
      masterInputsEqual(
        saved,
        masterInputSchema.parse({
          ...saved,
          tags: ["job worker", "supplier"],
        }),
      ),
    ).toBe(true);
    expect(
      masterInputsEqual(
        saved,
        masterInputSchema.parse({
          ...saved,
          jobWorker: { capacityCones: 90, alertDays: 5 },
        }),
      ),
    ).toBe(false);
  });

  test("ignores server-assigned recipe versions when comparing colors", () => {
    const saved = masterInputSchema.parse({
      kind: "color",
      name: "Maroon",
      recipes: [
        {
          id: "recipe-1",
          version: 3,
          yarnName: "Polyester",
          items: [{ name: "Red", gramsPerKg: 15 }],
        },
      ],
    });
    const submitted = masterInputSchema.parse({
      kind: "color",
      name: "Maroon",
      recipes: [
        {
          id: "recipe-1",
          version: 1,
          yarnName: "Polyester",
          items: [{ name: "Red", gramsPerKg: 15 }],
        },
      ],
    });
    expect(masterInputsEqual(saved, submitted)).toBe(true);
    expect(
      masterInputsEqual(
        saved,
        masterInputSchema.parse({
          kind: "color",
          name: "Maroon",
          recipes: [
            {
              id: "recipe-1",
              version: 3,
              yarnName: "Polyester",
              items: [{ name: "Red", gramsPerKg: 20 }],
            },
          ],
        }),
      ),
    ).toBe(false);
  });
});

describe("saveMaster no-change guard", () => {
  test("ignores an unchanged company edit with no update and no history write", async () => {
    const companyRow = {
      id: "comp-1",
      name: "Kataria Syntex",
      address: "Surat",
      gstin: "24ABCDE1234F1Z5",
      pan: "ABCDE1234F",
      mobile: "+919876543210",
      terms: "Check yarn",
      deleted_at: null,
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
    };
    const { db, done } = scriptedDatabase([
      begin,
      ...writeSteps(),
      rowStep(/^select .*`companies`.*for update$/, { id: "comp-1" }),
      rowStep(/^select .*`companies`/, companyRow),
      commit,
    ]);
    const submitted = masterInputSchema.parse({
      kind: "company",
      name: "  Kataria Syntex ",
      address: "Surat",
      gstin: "24abcde1234f1z5",
      pan: "abcde1234f",
      mobile: "+919876543210",
      terms: "Check yarn",
    });
    const result = await saveMaster(db, submitted, businessAuth, "comp-1");
    expect(result).toEqual({
      id: "comp-1",
      kind: "company",
      name: "Kataria Syntex",
      address: "Surat",
      gstin: "24ABCDE1234F1Z5",
      pan: "ABCDE1234F",
      mobile: "+919876543210",
      terms: "Check yarn",
    });
    done();
  });

  test("ignores an unchanged color edit without touching recipe counters or history", async () => {
    const storedRecipes = [
      {
        id: "rec-1",
        version: 4,
        yarnName: "150/48",
        yarnType: "Polyester",
        timeMinutes: 45,
        temperatureC: 130,
        steps: "",
        items: [{ name: "Coralite Red R-HL", gramsPerKg: 12 }],
      },
    ];
    const colorRow = {
      id: "color-1",
      name: "Maroon",
      code: "8016",
      party_id: null,
      notes: "",
      is_dark: 1,
      recipes: JSON.stringify(storedRecipes),
      deleted_at: null,
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
    };
    const { db, done } = scriptedDatabase([
      begin,
      ...writeSteps(),
      rowStep(/^select .*`colors`.*for update$/, { id: "color-1" }),
      rowStep(/^select .*`colors`/, colorRow),
      commit,
    ]);
    const submitted = masterInputSchema.parse({
      kind: "color",
      name: "Maroon",
      code: "8016",
      partyId: null,
      notes: "",
      isDark: true,
      recipes: [
        {
          id: "rec-1",
          version: 1,
          yarnName: "150/48",
          yarnType: "Polyester",
          timeMinutes: 45,
          temperatureC: 130,
          steps: "",
          items: [{ name: "Coralite Red R-HL", gramsPerKg: 12 }],
        },
      ],
    });
    const result = await saveMaster(db, submitted, businessAuth, "color-1");
    expect(result.kind).toBe("color");
    if (result.kind === "color") {
      expect(result.recipes[0]?.version).toBe(4);
    }
    done();
  });

  test("commits a real company edit and appends a new history version", async () => {
    const companyRow = {
      id: "comp-1",
      name: "Kataria Syntex",
      address: "Surat",
      gstin: "",
      pan: "",
      mobile: "",
      terms: "",
      deleted_at: null,
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
    };
    const { db, done } = scriptedDatabase([
      begin,
      ...writeSteps(),
      rowStep(/^select .*`companies`.*for update$/, { id: "comp-1" }),
      rowStep(/^select .*`companies`/, companyRow),
      { query: /^update `companies`/, changed: 1 },
      {
        query: /^select .*history.*order by.*limit/,
        rows: [["1"]],
        types: [{ name: "version", type: "INT" }],
      },
      { query: /^insert into .history_version_counters/, changed: 1 },
      {
        query: /^select .*history_version_counters.*for update$/,
        rows: [["1"]],
        types: [{ name: "last_version", type: "INT" }],
      },
      { query: /^insert into .history_version_counters/, changed: 1 },
      { query: /^insert into `history`/, changed: 1 },
      commit,
    ]);
    const submitted = masterInputSchema.parse({
      kind: "company",
      name: "Kataria Syntex",
      address: "Ring road, Surat",
    });
    const result = await saveMaster(db, submitted, businessAuth, "comp-1");
    expect(result).toMatchObject({ id: "comp-1", address: "Ring road, Surat" });
    done();
  });
});
