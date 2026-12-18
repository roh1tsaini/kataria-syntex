import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { masterInputSchema } from "@kataria-syntex/shared/masters";
import { type Database } from "../lib/db";
import { fixtureAuth, writeAuthority } from "../db/auth-fixture";
import {
  listMasters,
  masterHistory,
  masterInputsEqual,
  saveMaster,
} from "./masters";
import { masterRegister } from "./master-register";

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

/** Records every statement so a test can assert the order it ran in. */
function recordingDatabase(
  reply: (query: string) => Omit<Step, "query"> | undefined,
): { db: Database; queries: string[] } {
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
      queries.push(body.query);
      const step = reply(body.query) ?? {};
      return Response.json(
        {
          rows: step.rows ?? [],
          types: step.types ?? [],
          rowsAffected: step.changed ?? 0,
        },
        { status: 200, headers: { "TiDB-Session": "test-session" } },
      );
    },
  });
  return { db: drizzle({ client }), queries };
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
      phones: null,
      email: null,
      website: null,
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
      phones: ["+919876543210"],
      email: "",
      website: "",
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
      shade_system: "customer_name",
      depth: null,
      default_quality_id: null,
      aliases: "[]",
      recipes: JSON.stringify(storedRecipes),
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
      deleted_at: null,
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

  test("editing an existing color master preserves locked database recipes", async () => {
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
      shade_system: "customer_name",
      depth: null,
      default_quality_id: null,
      aliases: "[]",
      recipes: JSON.stringify(storedRecipes),
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
      deleted_at: null,
    };
    const { db, queries } = recordingDatabase((query) => {
      const write = writeSteps().find((step) => step.query.test(query));
      if (write) return write;
      if (/^select .*`colors`.*for update$/.test(query))
        return rowStep(/./, { id: "color-1" });
      if (/^select .*`colors`/.test(query)) return rowStep(/./, colorRow);
      if (
        /^select `key`, `last_version` from `history_version_counters`/i.test(
          query,
        )
      )
        return rowStep(/./, {
          key: "color_recipe:7:color-1rec-1",
          last_version: 4,
        });
      if (/^select .*history_version_counters.*for update$/.test(query))
        return rowStep(/./, { last_version: 2, legacy_max: 0 });
      return undefined;
    });
    const submitted = masterInputSchema.parse({
      kind: "color",
      name: "Maroon",
      code: "8016",
      partyId: null,
      notes: "Updated note",
      isDark: true,
      recipes: [],
    });
    const result = await saveMaster(db, submitted, businessAuth, "color-1");
    expect(result.kind).toBe("color");
    if (result.kind === "color") {
      expect(result.notes).toBe("Updated note");
      expect(result.recipes).toHaveLength(1);
      expect(result.recipes[0]).toMatchObject({
        id: "rec-1",
        version: 4,
        yarnName: "150/48",
      });
    }
    const update = queries.find((query) => query.startsWith("update `colors`"));
    expect(update).toContain("Coralite Red R-HL");
    const historyInsert = queries.find((query) =>
      query.startsWith("insert into `history`"),
    );
    expect(historyInsert).toContain("Coralite Red R-HL");
  });

  test("commits a real company edit and appends a new history version", async () => {
    const companyRow = {
      id: "comp-1",
      name: "Kataria Syntex",
      address: "Surat",
      gstin: "",
      pan: "",
      mobile: "",
      phones: null,
      email: null,
      website: null,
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
        query: /^select .*history_version_counters.*for update$/,
        rows: [["1", "0"]],
        types: [
          { name: "last_version", type: "INT" },
          { name: "legacy_max", type: "INT" },
        ],
      },
      {
        query: /^update .history_version_counters.*last_version/,
        changed: 1,
      },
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

  test("masterRegister queries forward and backward cursors across keyset pages", async () => {
    const scope = "s".repeat(43);
    const forwardRows = Array.from({ length: 51 }, (_, index) => [
      `qual-${String(index).padStart(3, "0")}`,
      `150/${String(index).padStart(3, "0")}`,
    ]);
    const forwardIds = forwardRows.slice(0, 50).map(([id, name]) => [id, name]);
    const { db, done } = scriptedDatabase([
      {
        query:
          /^select .*from `qualities` where .*order by lower\(`qualities`\.`name`\) asc, `qualities`\.`id` asc limit/is,
        rows: forwardRows,
        types: [
          { name: "id", type: "VARCHAR" },
          { name: "register_name", type: "VARCHAR" },
        ],
      },
      {
        query: /^select count\(\*\), count\(\*\) from `qualities`/is,
        rows: [["60", "60"]],
        types: [
          { name: "total", type: "INT" },
          { name: "count", type: "INT" },
        ],
      },
      {
        query: /^select .*from `qualities` where .*in \(/is,
        rows: forwardIds,
        types: [
          { name: "id", type: "VARCHAR" },
          { name: "name", type: "VARCHAR" },
        ],
      },
      {
        query:
          /^select .*from `qualities` where .*order by lower\(`qualities`\.`name`\) desc, `qualities`\.`id` desc limit/is,
        rows: [
          ["qual-049", "150/049"],
          ["qual-048", "150/048"],
        ],
        types: [
          { name: "id", type: "VARCHAR" },
          { name: "register_name", type: "VARCHAR" },
        ],
      },
      {
        query: /^select count\(\*\), count\(\*\) from `qualities`/is,
        rows: [["60", "60"]],
        types: [
          { name: "total", type: "INT" },
          { name: "count", type: "INT" },
        ],
      },
      {
        query: /^select .*from `qualities` where .*in \(/is,
        rows: [
          ["qual-049", "150/049"],
          ["qual-048", "150/048"],
        ],
        types: [
          { name: "id", type: "VARCHAR" },
          { name: "name", type: "VARCHAR" },
        ],
      },
    ]);

    const first = await masterRegister(
      db,
      "quality",
      { direction: "asc" },
      scope,
    );
    expect(first.records).toHaveLength(50);
    expect(first.prevCursor).toBeNull();
    expect(first.nextCursor).toEqual({
      scope,
      id: "qual-049",
      name: "150/049",
    });

    const back = await masterRegister(
      db,
      "quality",
      { direction: "asc" },
      scope,
      {
        scope,
        id: "qual-050",
        name: "150/050",
        edge: "prev",
      },
    );
    expect(back.records.map((record) => record.id)).toEqual([
      "qual-048",
      "qual-049",
    ]);
    expect(back.prevCursor).toBeNull();
    expect(back.nextCursor).toEqual({ scope, id: "qual-049", name: "150/049" });
    done();
  });
});

describe("saveMaster quality names and links", () => {
  test("rejects a quality whose name differs only by spelling", async () => {
    const { db, done } = scriptedDatabase([
      begin,
      ...writeSteps(),
      // The quality write lock serializes the duplicate-name scan below.
      { query: /^insert into `app_settings`/ },
      { query: /^select `key` from `app_settings`.*for update$/ },
      {
        query: /^select `id`, `name` from `qualities`/,
        rows: [["q-1", "2/40 SPUN"]],
        types: [
          { name: "id", type: "VARCHAR" },
          { name: "name", type: "VARCHAR" },
        ],
      },
      { query: /^ROLLBACK$/ },
    ]);
    const submitted = masterInputSchema.parse({
      kind: "quality",
      name: " 2-40  spun ",
    });
    await expect(saveMaster(db, submitted, businessAuth)).rejects.toMatchObject(
      { code: "master_name_taken" },
    );
    done();
  });

  test("rejects a party chosen as its own default broker", async () => {
    const partyRow = {
      id: "party-1",
      name: "Navkar Agency",
      address: null,
      gstin: null,
      mobile: null,
      tags: '["broker"]',
      short_code: null,
      city: null,
      state: null,
      print_name_on_document: 1,
      default_broker_id: null,
      booking_station: null,
      godown_address: null,
      distance_km: null,
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
      deleted_at: null,
    };
    const { db, done } = scriptedDatabase([
      begin,
      ...writeSteps(),
      rowStep(/^select .*`parties`.*for update$/, { id: "party-1" }),
      rowStep(/^select .*`parties`/, partyRow),
      { query: /^select .*`locations`/ },
      { query: /^select .*`job_workers`/ },
      { query: /^ROLLBACK$/ },
    ]);
    const submitted = masterInputSchema.parse({
      kind: "party",
      name: "Navkar Agency",
      tags: ["broker"],
      defaultBrokerId: "party-1",
    });
    await expect(
      saveMaster(db, submitted, businessAuth, "party-1"),
    ).rejects.toMatchObject({ code: "invalid_request" });
    done();
  });

  test("rejects unknown defaultQualityId on color save", async () => {
    const { db, done } = scriptedDatabase([
      begin,
      ...writeSteps(),
      { query: /^select `id` from `qualities`/ },
      { query: /^ROLLBACK$/ },
    ]);
    const submitted = masterInputSchema.parse({
      kind: "color",
      name: "SKY",
      code: "60L",
      shadeSystem: "raj_card",
      depth: "L",
      defaultQualityId: "missing-quality",
      aliases: ["आसमानी"],
    });
    await expect(saveMaster(db, submitted, businessAuth)).rejects.toMatchObject(
      { code: "invalid_request" },
    );
    done();
  });
});

describe("WP-2 structured master equality, normalization and search", () => {
  test("compares quality, color, party and tare WP-2 fields accurately", () => {
    const qualityA = masterInputSchema.parse({
      kind: "quality",
      name: "300 LICHI",
      family: "filament_dty",
      denierOrCount: 300,
      ply: null,
      qualityName: "LICHI",
      hsnCode: "5402",
      tubeColor: "Red",
      aliases: ["LITCHI 300"],
    });
    const qualityB = masterInputSchema.parse({
      kind: "quality",
      name: "  300 LICHI ",
      family: "filament_dty",
      denierOrCount: 300,
      ply: null,
      qualityName: " LICHI ",
      hsnCode: " 5402 ",
      tubeColor: " Red ",
      aliases: [" LITCHI 300 "],
    });
    expect(masterInputsEqual(qualityA, qualityB)).toBe(true);
    expect(
      masterInputsEqual(
        qualityA,
        masterInputSchema.parse({ ...qualityA, tubeColor: "Green" }),
      ),
    ).toBe(false);

    const partyA = masterInputSchema.parse({
      kind: "party",
      name: "Surat Express",
      tags: ["customer"],
      shortCode: "SXP",
      city: "Surat",
      state: "Gujarat",
      printNameOnDocument: false,
    });
    expect(
      masterInputsEqual(
        partyA,
        masterInputSchema.parse({ ...partyA, printNameOnDocument: true }),
      ),
    ).toBe(false);

    const tubeA = masterInputSchema.parse({
      kind: "tare_item",
      name: "42g PVC tube",
      type: "tube",
      material: "pvc",
      grams: 42,
    });
    expect(
      masterInputsEqual(
        tubeA,
        masterInputSchema.parse({ ...tubeA, material: "paper" }),
      ),
    ).toBe(false);
  });

  test("strips removed transporter fields and tube-only fields before persisting", async () => {
    const partyCalls: string[] = [];
    const client = connect({
      host: "database.example.invalid",
      username: "test",
      password: "test",
      database: "test",
      fetch: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          query?: string;
        };
        const q = body.query ?? "";
        partyCalls.push(q);
        if (/history_version_counters.*for update/i.test(q)) {
          return Response.json(
            {
              rows: [["0", "0"]],
              types: [
                { name: "last_version", type: "INT" },
                { name: "legacy_max", type: "INT" },
              ],
              rowsAffected: 0,
            },
            { status: 200, headers: { "TiDB-Session": "test-session" } },
          );
        }
        if (/^select .*history.*order by/i.test(q)) {
          return Response.json(
            {
              rows: [],
              types: [{ name: "version", type: "INT" }],
              rowsAffected: 0,
            },
            { status: 200, headers: { "TiDB-Session": "test-session" } },
          );
        }
        if (/^select .*`parties`/.test(q)) {
          return Response.json(
            { rows: [], types: [], rowsAffected: 0 },
            { status: 200, headers: { "TiDB-Session": "test-session" } },
          );
        }
        if (/^BEGIN$|^COMMIT$|^insert into|^update /i.test(q)) {
          return Response.json(
            { rows: [], types: [], rowsAffected: 1 },
            { status: 200, headers: { "TiDB-Session": "test-session" } },
          );
        }
        const write = writeSteps().find((s) => s.query.test(q));
        return Response.json(
          {
            rows: write?.rows ?? [],
            types: write?.types ?? [],
            rowsAffected: 0,
          },
          { status: 200, headers: { "TiDB-Session": "test-session" } },
        );
      },
    });
    const db = drizzle({ client });
    // Old clients may still send the removed transporter fields; the schema
    // strips the unknown keys, so the save reads and writes cleanly without them.
    const input = masterInputSchema.parse({
      kind: "party",
      name: "Plain Customer",
      tags: ["customer"],
      shortCode: "plc",
      city: "Surat",
      state: "Gujarat",
      printNameOnDocument: false,
      bookingStation: "Should Clear",
      godownAddress: "Should Clear",
      distanceKm: 120,
    });
    expect("bookingStation" in input).toBe(false);
    expect("godownAddress" in input).toBe(false);
    expect("distanceKm" in input).toBe(false);
    const party = await saveMaster(db, input, businessAuth);
    expect(party.kind).toBe("party");
    if (party.kind === "party") {
      expect(party.printNameOnDocument).toBe(false);
    }

    const box = await saveMaster(
      db,
      masterInputSchema.parse({
        kind: "tare_item",
        name: "Standard Carton",
        type: "box",
        material: "pvc",
        grams: 900,
      }),
      businessAuth,
    );
    expect(box.kind).toBe("tare_item");
    if (box.kind === "tare_item") {
      expect(box.material).toBeNull();
    }
    expect(partyCalls.some((q) => q.startsWith("insert into `parties`"))).toBe(
      true,
    );
  });

  test("masterRegister expands quality spellings and searches color aliases and tare material", async () => {
    const scope = "s".repeat(43);
    const seen: string[] = [];
    const client = connect({
      host: "database.example.invalid",
      username: "test",
      password: "test",
      database: "test",
      fetch: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          query?: string;
        };
        const q = body.query ?? "";
        seen.push(q);
        if (/count\(\*\)/.test(q)) {
          return Response.json(
            {
              rows: [["0", "0"]],
              types: [
                { name: "total", type: "INT" },
                { name: "count", type: "INT" },
              ],
              rowsAffected: 0,
            },
            { status: 200, headers: { "TiDB-Session": "test-session" } },
          );
        }
        return Response.json(
          { rows: [], types: [], rowsAffected: 0 },
          { status: 200, headers: { "TiDB-Session": "test-session" } },
        );
      },
    });
    const db = drizzle({ client });

    await masterRegister(
      db,
      "quality",
      { direction: "asc", q: "40s 2-40 300D" },
      scope,
    );
    const qualitySql = seen.join("\n").toLowerCase();
    expect(qualitySql).toContain("'40/1'");
    expect(qualitySql).toContain("'2/40'");
    expect(qualitySql).toContain("'300'");

    seen.length = 0;
    await masterRegister(db, "color", { direction: "asc", q: "लाल" }, scope);
    const colorSql = seen.join("\n");
    expect(colorSql).toContain("'लाल'");
    expect(colorSql).toContain("`colors`.`aliases`");

    seen.length = 0;
    await masterRegister(
      db,
      "tare_item",
      { direction: "asc", q: "pvc" },
      scope,
    );
    const tareSql = seen.join("\n");
    expect(tareSql).toContain("'pvc'");
    expect(tareSql).toContain("`tare_items`.`material`");

    seen.length = 0;
    await masterRegister(
      db,
      "company",
      { direction: "asc", q: "9000000000" },
      scope,
    );
    const companySql = seen.join("\n");
    expect(companySql).toContain("`companies`.`phones`");
    expect(companySql).toContain("`companies`.`email`");
    expect(companySql).toContain("`companies`.`website`");
    expect(companySql).toContain("'9000000000'");
  });
});

describe("company master details persistence and history", () => {
  const storedCompanyRow = (overrides: Record<string, string | null>) => ({
    id: "comp-1",
    name: "Kataria Syntex",
    address: "Surat",
    gstin: "",
    pan: "",
    mobile: "+91 90000 00000",
    phones: JSON.stringify(["+91 98765 43210", "+91 90000 00000"]),
    email: "office@kataria.example",
    website: "https://kataria.example",
    terms: "Check yarn",
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    deleted_at: null,
    ...overrides,
  });

  test("reads company phones, email and website with legacy mobile fallback", async () => {
    const rows = [
      storedCompanyRow({}),
      storedCompanyRow({
        id: "comp-2",
        name: "Legacy firm",
        mobile: "9876543210",
        phones: null,
        email: null,
        website: null,
      }),
    ];
    const { db, done } = scriptedDatabase([
      {
        query: /^select .*`companies`/s,
        rows: rows.map((row) =>
          Object.values(row).map((value) =>
            value === null ? null : String(value),
          ),
        ),
        types: Object.keys(rows[0] ?? {}).map((name) => ({
          name,
          type: "VARCHAR",
        })),
      },
    ]);
    const records = await listMasters(db, "company");
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({
      id: "comp-1",
      kind: "company",
      phones: ["+91 98765 43210", "+91 90000 00000"],
      mobile: "+91 98765 43210",
      email: "office@kataria.example",
      website: "https://kataria.example",
    });
    expect(records[1]).toMatchObject({
      id: "comp-2",
      kind: "company",
      phones: ["9876543210"],
      mobile: "9876543210",
      email: "",
      website: "",
    });
    done();
  });

  test("saves company phones, email, website and keeps mobile synced", async () => {
    const { db, queries } = recordingDatabase((query) => {
      const write = writeSteps().find((step) => step.query.test(query));
      if (write) return write;
      if (/^select .*history_version_counters.*for update$/.test(query))
        return rowStep(/./, { last_version: 0, legacy_max: 0 });
      return undefined;
    });
    const saved = await saveMaster(
      db,
      masterInputSchema.parse({
        kind: "company",
        name: "Kataria Syntex",
        address: "Surat",
        phones: [" +91 98765 43210 ", "", "+91 98765 43210", "+91 90000 00000"],
        mobile: "+91 11111 11111",
        email: " office@kataria.example ",
        website: " https://kataria.example ",
        terms: "Check yarn",
      }),
      businessAuth,
    );
    expect(saved).toMatchObject({
      kind: "company",
      phones: ["+91 98765 43210", "+91 90000 00000"],
      mobile: "+91 98765 43210",
      email: "office@kataria.example",
      website: "https://kataria.example",
    });
    const insert = queries.find((query) =>
      query.startsWith("insert into `companies`"),
    );
    expect(insert).toContain("`phones`");
    const storedPhones = JSON.stringify([
      "+91 98765 43210",
      "+91 90000 00000",
    ]).replaceAll('"', '\\"');
    expect(insert).toContain(storedPhones);
    expect(insert).toContain("office@kataria.example");
    expect(insert).toContain("https://kataria.example");
    expect(
      queries.find((query) => query.startsWith("insert into `history`")),
    ).toContain("office@kataria.example");
  });

  test("history reads legacy company snapshots with mobile as phones", async () => {
    const legacyData = JSON.stringify({
      kind: "company",
      name: "Kataria Syntex",
      address: "Surat",
      gstin: "",
      pan: "",
      mobile: "9876543210",
      terms: "",
    });
    const { db, done } = scriptedDatabase([
      {
        query: /^select .*from `history`.*left join `users`/s,
        rows: [
          ["2", "edit", "Owner", "2026-01-02T00:00:00.000Z", legacyData, null],
        ],
        types: [
          { name: "version", type: "INT" },
          { name: "kind", type: "VARCHAR" },
          { name: "by_name", type: "VARCHAR" },
          { name: "at", type: "VARCHAR" },
          { name: "data", type: "VARCHAR" },
          { name: "before_data", type: "VARCHAR" },
        ],
      },
    ]);
    const versions = await masterHistory(db, "company", "comp-1");
    expect(versions).toHaveLength(1);
    expect(versions[0]?.data).toMatchObject({
      kind: "company",
      phones: ["9876543210"],
      mobile: "9876543210",
      email: "",
      website: "",
    });
    done();
  });

  test("restore writes legacy company history back with phones, email and website", async () => {
    const legacyData = JSON.stringify({
      kind: "company",
      name: "Kataria Syntex",
      address: "Old address",
      gstin: "",
      pan: "",
      mobile: "9876543210",
      terms: "",
    });
    const { db, queries } = recordingDatabase((query) => {
      const write = writeSteps().find((step) => step.query.test(query));
      if (write) return write;
      if (/^select .*`companies`.*for update$/.test(query))
        return rowStep(/./, { id: "comp-1" });
      if (/^select .*`companies`/s.test(query))
        return rowStep(
          /./,
          storedCompanyRow({
            phones: null,
            mobile: "9876543210",
            email: null,
            website: null,
          }),
        );
      if (/^select .*history_version_counters.*for update$/.test(query))
        return rowStep(/./, { last_version: 3, legacy_max: 0 });
      if (/^select .*from `history`.*for update$/s.test(query))
        return rowStep(/./, {
          data: legacyData,
          before_data: null,
          at: "2026-01-02T00:00:00.000Z",
        });
      return undefined;
    });
    const restored = await saveMaster(
      db,
      masterInputSchema.parse({
        kind: "company",
        name: "Kataria Syntex",
      }),
      businessAuth,
      "comp-1",
      2,
    );
    expect(restored).toMatchObject({
      id: "comp-1",
      kind: "company",
      address: "Old address",
      phones: ["9876543210"],
      mobile: "9876543210",
      email: "",
      website: "",
    });
    const update = queries.find((query) =>
      query.startsWith("update `companies`"),
    );
    expect(update).toContain("`phones`");
    expect(update).toContain(
      JSON.stringify(["9876543210"]).replaceAll('"', '\\"'),
    );
    expect(update).toContain("`email`");
    expect(update).toContain("`website`");
  });
});

describe("saveMaster quality concurrency lock", () => {
  const storedQualityRow = (name: string): Record<string, string | null> => ({
    id: "qual-1",
    name,
    family: null,
    denier_or_count: null,
    ply: null,
    quality_name: "",
    hsn_code: "",
    tube_color: "",
    aliases: "[]",
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    deleted_at: null,
  });

  /** Answers the one quality save in flight; `existingName` serves a rename. */
  function qualityReplies(existingName: string | null) {
    return (query: string): Omit<Step, "query"> | undefined => {
      const write = writeSteps().find((step) => step.query.test(query));
      if (write) return write;
      if (/^select .*`history_version_counters`.*for update$/.test(query))
        return rowStep(/./, { last_version: 1, legacy_max: 0 });
      if (/^select .*`qualities`.*for update$/.test(query))
        return rowStep(/./, { id: "qual-1" });
      // The duplicate-name scan is the read the lock has to queue behind.
      if (/^select `id`, `name` from `qualities`/.test(query)) return undefined;
      if (/^select .*from `qualities`/.test(query))
        return existingName === null
          ? undefined
          : rowStep(/./, storedQualityRow(existingName));
      return undefined;
    };
  }

  function qualityLockSteps(queries: string[]) {
    return {
      insert: queries.findIndex((query) =>
        /^insert into `app_settings`/.test(query),
      ),
      lock: queries.findIndex((query) =>
        /^select `key` from `app_settings`.*for update$/.test(query),
      ),
      scan: queries.findIndex((query) =>
        /^select `id`, `name` from `qualities`/.test(query),
      ),
    };
  }

  test("a new quality takes the lock before scanning names and inserting", async () => {
    const { db, queries } = recordingDatabase(qualityReplies(null));

    const saved = await saveMaster(
      db,
      masterInputSchema.parse({ kind: "quality", name: "300 LICHI" }),
      businessAuth,
    );
    expect(saved.kind).toBe("quality");

    const { insert, lock, scan } = qualityLockSteps(queries);
    // The bootstrap singleton: the insert never rewrites the held value.
    expect(queries[insert]).toMatch(
      /on duplicate key update `key` = `app_settings`.`key`$/,
    );
    expect(lock).toBe(insert + 1);
    expect(scan).toBeGreaterThan(lock);
    expect(
      queries.findIndex((query) => /^insert into `qualities`/.test(query)),
    ).toBeGreaterThan(scan);
    expect(queries.includes("COMMIT")).toBe(true);
  });

  test("a renamed quality takes the same lock before scanning names and updating", async () => {
    const { db, queries } = recordingDatabase(qualityReplies("300 LICHI"));

    const saved = await saveMaster(
      db,
      masterInputSchema.parse({ kind: "quality", name: "300 LICHI SLUB" }),
      businessAuth,
      "qual-1",
    );
    expect(saved).toMatchObject({ id: "qual-1", name: "300 LICHI SLUB" });

    const { insert, lock, scan } = qualityLockSteps(queries);
    expect(queries[insert]).toMatch(
      /on duplicate key update `key` = `app_settings`.`key`$/,
    );
    expect(lock).toBe(insert + 1);
    expect(scan).toBeGreaterThan(lock);
    expect(
      queries.findIndex((query) => /^update `qualities`/.test(query)),
    ).toBeGreaterThan(scan);
    expect(queries.includes("COMMIT")).toBe(true);
  });
});
