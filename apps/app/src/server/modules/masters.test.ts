import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { masterInputSchema } from "@kataria-syntex/shared/masters";
import { type Database } from "../lib/db";
import { fixtureAuth, writeAuthority } from "../db/auth-fixture";
import {
  deleteMaster,
  listMasters,
  masterInputsEqual,
  restoreMaster,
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

/** The activity of a stored row nobody touched since it was made. */
const untouched = {
  createdBy: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedBy: null,
  updatedAt: "2026-01-01T00:00:00.000Z",
};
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

  test("compares party delivery locations", () => {
    const saved = masterInputSchema.parse({
      kind: "party",
      name: "Surat Dyeing",
      locations: [{ id: "loc-1", title: "Office", address: "Ring road" }],
    });
    const submitted = masterInputSchema.parse({
      kind: "party",
      name: "  Surat Dyeing ",
      locations: [{ id: "loc-1", title: " Office ", address: " Ring road " }],
    });
    expect(masterInputsEqual(saved, submitted)).toBe(true);
    expect(
      masterInputsEqual(
        saved,
        masterInputSchema.parse({
          ...saved,
          locations: [
            { id: "loc-1", title: "Office", address: "Ring road, Surat" },
          ],
        }),
      ),
    ).toBe(false);
  });

  test("compares colors by their trimmed name only", () => {
    const saved = masterInputSchema.parse({ kind: "color", name: "Maroon" });
    const submitted = masterInputSchema.parse({
      kind: "color",
      name: "  Maroon  ",
    });
    expect(masterInputsEqual(saved, submitted)).toBe(true);
    expect(
      masterInputsEqual(
        saved,
        masterInputSchema.parse({ kind: "color", name: "Maroon 2" }),
      ),
    ).toBe(false);
  });
});

describe("saveMaster no-change guard", () => {
  test("ignores an unchanged company edit with no update", async () => {
    const companyRow = {
      id: "comp-1",
      name: "Kataria Syntex",
      address: "Surat",
      gstin: "24ABCDE1234F1Z5",
      pan: "ABCDE1234F",
      phones: JSON.stringify(["+919876543210"]),
      email: null,
      website: null,
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
      created_by: null,
      updated_by: null,
      deleted_at: null,
    };
    const { db, done } = scriptedDatabase([
      begin,
      ...writeSteps(),
      { query: /^insert into `app_settings`/ },
      { query: /^select `key` from `app_settings`.*for update$/ },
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
      phones: ["+919876543210"],
    });
    const result = await saveMaster(db, submitted, businessAuth, "comp-1");
    expect(result).toEqual({
      id: "comp-1",
      kind: "company",
      name: "Kataria Syntex",
      address: "Surat",
      gstin: "24ABCDE1234F1Z5",
      pan: "ABCDE1234F",
      phones: ["+919876543210"],
      email: "",
      website: "",
      activity: untouched,
    });
    done();
  });

  test("ignores an unchanged color edit with no update", async () => {
    const colorRow = {
      id: "color-1",
      name: "Maroon",
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
      created_by: null,
      updated_by: null,
      deleted_at: null,
    };
    const { db, done } = scriptedDatabase([
      begin,
      ...writeSteps(),
      { query: /^insert into `app_settings`/ },
      { query: /^select `key` from `app_settings`.*for update$/ },
      rowStep(/^select .*`colors`.*for update$/, { id: "color-1" }),
      rowStep(/^select .*`colors`/, colorRow),
      commit,
    ]);
    const submitted = masterInputSchema.parse({
      kind: "color",
      name: "  Maroon ",
    });
    const result = await saveMaster(db, submitted, businessAuth, "color-1");
    expect(result).toEqual({
      id: "color-1",
      kind: "color",
      name: "Maroon",
      activity: untouched,
    });
    done();
  });

  test("commits a real color rename", async () => {
    const colorRow = {
      id: "color-1",
      name: "Maroon",
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
      created_by: null,
      updated_by: null,
      deleted_at: null,
    };
    const { db, queries } = recordingDatabase((query) => {
      const write = writeSteps().find((step) => step.query.test(query));
      if (write) return write;
      if (/^select .*`colors`.*for update$/.test(query))
        return rowStep(/./, { id: "color-1" });
      if (/^select .*`colors`/.test(query)) return rowStep(/./, colorRow);
      return undefined;
    });
    const submitted = masterInputSchema.parse({
      kind: "color",
      name: "Maroon 2",
    });
    const result = await saveMaster(db, submitted, businessAuth, "color-1");
    expect(result).toMatchObject({
      id: "color-1",
      kind: "color",
      name: "Maroon 2",
    });
    const update = queries.find((query) => query.startsWith("update `colors`"));
    expect(update).toContain("Maroon 2");
  });

  test("commits a real company edit", async () => {
    const companyRow = {
      id: "comp-1",
      name: "Kataria Syntex",
      address: "Surat",
      gstin: "",
      pan: "",
      phones: null,
      email: null,
      website: null,
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
      created_by: null,
      updated_by: null,
      deleted_at: null,
    };
    const { db, done } = scriptedDatabase([
      begin,
      ...writeSteps(),
      { query: /^insert into `app_settings`/ },
      { query: /^select `key` from `app_settings`.*for update$/ },
      rowStep(/^select .*`companies`.*for update$/, { id: "comp-1" }),
      rowStep(/^select .*`companies`/, companyRow),
      rowStep(/^select `id`, `name` from `companies`.*for update$/, {
        id: "comp-1",
        name: "Kataria Syntex",
      }),
      { query: /^update `companies`/, changed: 1 },
      { query: /^insert into `change_history`/ },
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
  test("rejects a quality whose name differs only by spacing and case", async () => {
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
      name: " 2/40  spun ",
    });
    await expect(saveMaster(db, submitted, businessAuth)).rejects.toMatchObject(
      { code: "master_name_taken" },
    );
    done();
  });
});

describe("master equality, normalization and register search", () => {
  test("compares quality, party and tare fields accurately", () => {
    const qualityA = masterInputSchema.parse({
      kind: "quality",
      name: "300 LICHI",
    });
    const qualityB = masterInputSchema.parse({
      kind: "quality",
      name: "  300 LICHI ",
    });
    expect(masterInputsEqual(qualityA, qualityB)).toBe(true);
    expect(
      masterInputsEqual(
        qualityA,
        masterInputSchema.parse({ kind: "quality", name: "300 LICHI SLUB" }),
      ),
    ).toBe(false);

    const partyA = masterInputSchema.parse({
      kind: "party",
      name: "Surat Express",
      mobile: "9876543210",
      locations: [{ id: "loc-1", title: "Office", address: "Ring road" }],
    });
    expect(
      masterInputsEqual(
        partyA,
        masterInputSchema.parse({ ...partyA, mobile: "9876543211" }),
      ),
    ).toBe(false);
    expect(
      masterInputsEqual(
        partyA,
        masterInputSchema.parse({
          ...partyA,
          locations: [
            { id: "loc-1", title: "Office", address: "Ring road, Surat" },
          ],
        }),
      ),
    ).toBe(false);

    const tubeA = masterInputSchema.parse({
      kind: "tare_item",
      name: "PVC tube",
      weightKg: 0.042,
      appliesTo: "cone",
    });
    expect(
      masterInputsEqual(
        tubeA,
        masterInputSchema.parse({ ...tubeA, weightKg: 0.043 }),
      ),
    ).toBe(false);
    expect(
      masterInputsEqual(
        tubeA,
        masterInputSchema.parse({ ...tubeA, appliesTo: "row" }),
      ),
    ).toBe(false);
    expect(
      masterInputsEqual(
        tubeA,
        masterInputSchema.parse({
          kind: "tare_item",
          name: " PVC tube ",
          weightKg: 0.042,
          appliesTo: "cone",
        }),
      ),
    ).toBe(true);
  });

  test("strips removed party and tare-type fields before persisting", async () => {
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
    // Old clients may still send the removed party and transporter fields; the
    // schema strips the unknown keys, so the save reads and writes cleanly
    // without them.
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
      jobWorker: { alertDays: 7 },
    });
    expect("tags" in input).toBe(false);
    expect("jobWorker" in input).toBe(false);
    expect("shortCode" in input).toBe(false);
    expect("printNameOnDocument" in input).toBe(false);
    expect("bookingStation" in input).toBe(false);
    expect("godownAddress" in input).toBe(false);
    expect("distanceKm" in input).toBe(false);
    const party = await saveMaster(db, input, businessAuth);
    expect(party.kind).toBe("party");
    if (party.kind === "party") {
      expect("tags" in party).toBe(false);
      expect("shortCode" in party).toBe(false);
      expect("printNameOnDocument" in party).toBe(false);
    }

    const box = await saveMaster(
      db,
      masterInputSchema.parse({
        kind: "tare_item",
        name: "Standard Carton",
        type: "box",
        material: "pvc",
        weightKg: 0.9,
        appliesTo: "row",
      }),
      businessAuth,
    );
    expect(box.kind).toBe("tare_item");
    if (box.kind === "tare_item") {
      expect(box.weightKg).toBe(0.9);
      expect(box.appliesTo).toBe("row");
    }
    expect("type" in box).toBe(false);
    expect("material" in box).toBe(false);
    expect(partyCalls.some((q) => q.startsWith("insert into `parties`"))).toBe(
      true,
    );
    expect(
      partyCalls.some((q) => q.startsWith("insert into `tare_items`")),
    ).toBe(true);
  });

  test("diffs party delivery locations instead of deleting and reinserting them", async () => {
    const row = (record: Record<string, string | number | null>) => ({
      rows: [
        Object.values(record).map((value) =>
          value === null ? null : String(value),
        ),
      ],
      types: Object.entries(record).map(([name, value]) => ({
        name,
        type: typeof value === "number" ? "INT" : "VARCHAR",
      })),
    });
    const partyRow = {
      id: "party-1",
      name: "Shah Textiles",
      gstin: "",
      mobile: "",
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
      created_by: null,
      updated_by: null,
      deleted_at: null,
    };
    const locationRows = {
      rows: [
        ["loc-1", "party-1", "Ring road", 0],
        ["loc-2", "party-1", "Old address", 1],
      ],
      types: [
        { name: "id", type: "VARCHAR" },
        { name: "party_id", type: "VARCHAR" },
        { name: "address", type: "VARCHAR" },
        { name: "position", type: "INT" },
      ],
    };
    const reply = (query: string) => {
      const write = writeSteps().find((step) => step.query.test(query));
      if (write) return write;
      if (query.startsWith("insert into `app_settings`")) return {};
      if (query.startsWith("select `key` from `app_settings`"))
        return row({ key: "lock:master:party" });
      if (/^select `id` from `parties`.*for update$/.test(query))
        return row({ id: "party-1" });
      if (/^select `id`, `name` from `parties`/.test(query)) return {};
      if (/^select .* from `parties`/.test(query)) return row(partyRow);
      if (/^select .* from `locations`/.test(query)) return locationRows;
      return {};
    };

    const changed = recordingDatabase(reply);
    const saved = await saveMaster(
      changed.db,
      masterInputSchema.parse({
        kind: "party",
        name: "Shah Textiles",
        locations: [
          { id: "loc-1", address: "New ring road" },
          { id: "loc-3", address: "Warehouse 5" },
        ],
      }),
      businessAuth,
      "party-1",
    );
    expect(saved).toMatchObject({
      id: "party-1",
      kind: "party",
      locations: [
        { id: "loc-1", address: "New ring road" },
        { id: "loc-3", address: "Warehouse 5" },
      ],
    });
    const locationWrites = changed.queries.filter((query) =>
      /^(delete from|insert into|update) `locations`/.test(query),
    );
    expect(locationWrites).toHaveLength(3);
    const deleteQuery = locationWrites.find((query) =>
      query.startsWith("delete from `locations`"),
    );
    expect(deleteQuery).toContain("loc-2");
    expect(deleteQuery).not.toContain("loc-1");
    const insertQuery = locationWrites.find((query) =>
      query.startsWith("insert into `locations`"),
    );
    expect(insertQuery).toContain("loc-3");
    expect(insertQuery).not.toContain("loc-1");
    expect(insertQuery).not.toContain("loc-2");
    const updateQuery = locationWrites.find((query) =>
      query.startsWith("update `locations`"),
    );
    expect(updateQuery).toContain("loc-1");
    expect(updateQuery).toContain("New ring road");

    const unchanged = recordingDatabase(reply);
    await saveMaster(
      unchanged.db,
      masterInputSchema.parse({
        kind: "party",
        name: "Shah Textiles 2",
        locations: [
          { id: "loc-1", title: "Office", address: "Ring road" },
          { id: "loc-2", title: "Godown", address: "Old address" },
        ],
      }),
      businessAuth,
      "party-1",
    );
    expect(
      unchanged.queries.some((query) =>
        /^(delete from|insert into|update) `locations`/.test(query),
      ),
    ).toBe(false);
  });

  test("creates and edits a tare item with kilogram weight and applies-to", async () => {
    const tareRow = (weightKg: number | null, appliesTo: string) => ({
      id: "tare-1",
      name: "Paper tube",
      weight_kg: weightKg,
      applies_to: appliesTo,
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
      created_by: null,
      updated_by: null,
      deleted_at: null,
    });
    const { db, queries } = recordingDatabase((query) => {
      const write = writeSteps().find((step) => step.query.test(query));
      if (write) return write;
      if (/^select `id`, `name` from `tare_items`/.test(query))
        return undefined;
      if (/^select `id` from `tare_items`.*for update$/.test(query))
        return rowStep(/./, { id: "tare-1" });
      if (/^select .*from `tare_items`/.test(query))
        return rowStep(/./, tareRow(0.025, "cone"));
      return undefined;
    });
    const created = await saveMaster(
      db,
      masterInputSchema.parse({
        kind: "tare_item",
        name: "Paper tube",
        weightKg: 0.025,
        appliesTo: "cone",
      }),
      businessAuth,
    );
    expect(created).toMatchObject({
      kind: "tare_item",
      weightKg: 0.025,
      appliesTo: "cone",
    });
    const insert = queries.find((query) =>
      query.startsWith("insert into `tare_items`"),
    );
    expect(insert).toContain("`weight_kg`");
    expect(insert).toContain("`applies_to`");
    expect(insert).toContain("0.025");
    expect(insert).toContain("'cone'");

    const edited = await saveMaster(
      db,
      masterInputSchema.parse({
        kind: "tare_item",
        name: "Paper tube",
        weightKg: 0.03,
        appliesTo: "row",
      }),
      businessAuth,
      "tare-1",
    );
    expect(edited).toMatchObject({
      id: "tare-1",
      kind: "tare_item",
      weightKg: 0.03,
      appliesTo: "row",
    });
    const update = queries.find((query) =>
      query.startsWith("update `tare_items`"),
    );
    expect(update).toContain("`weight_kg`");
    expect(update).toContain("`applies_to`");
    expect(update).toContain("0.03");
    expect(update).toContain("'row'");
  });

  test("masterRegister searches the simplified master columns", async () => {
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

    // Quality words match the name column as typed, with no spelling expansion.
    await masterRegister(
      db,
      "quality",
      { direction: "asc", q: "40s 2-40 300D" },
      scope,
    );
    const qualitySql = seen.join("\n").toLowerCase();
    expect(qualitySql).toContain("instr(lower(`qualities`.`name`), '40s')");
    expect(qualitySql).toContain("instr(lower(`qualities`.`name`), '2-40')");
    expect(qualitySql).toContain("instr(lower(`qualities`.`name`), '300d')");
    expect(qualitySql).not.toContain("'40/1'");
    expect(qualitySql).not.toContain("aliases");

    seen.length = 0;
    await masterRegister(db, "color", { direction: "asc", q: "लाल" }, scope);
    const colorSql = seen.join("\n");
    expect(colorSql).toContain("'लाल'");
    expect(colorSql).toContain("`colors`.`name`");
    expect(colorSql).not.toContain("`colors`.`aliases`");

    seen.length = 0;
    await masterRegister(
      db,
      "tare_item",
      { direction: "asc", q: "pvc" },
      scope,
    );
    const tareSql = seen.join("\n");
    expect(tareSql).toContain("'pvc'");
    expect(tareSql).toContain("`tare_items`.`name`");
    expect(tareSql).toContain("coalesce(`tare_items`.`weight_kg`, 0)");
    expect(tareSql).toContain("' kg'");
    expect(tareSql).toContain("'Per cone'");
    expect(tareSql).toContain("'Per row'");
    expect(tareSql).not.toContain("`tare_items`.`material`");

    seen.length = 0;
    await masterRegister(db, "party", { direction: "asc", q: "surat" }, scope);
    const partySql = seen.join("\n");
    expect(partySql).toContain("`parties`.`name`");
    expect(partySql).toContain("`parties`.`mobile`");
    expect(partySql).toContain("`parties`.`gstin`");
    expect(partySql).not.toContain("`parties`.`address`");
    expect(partySql).not.toContain("`parties`.`city`");
    expect(partySql).not.toContain("`parties`.`state`");
    expect(partySql).not.toContain("`parties`.`short_code`");
    expect(partySql).not.toContain("`parties`.`tags`");
    expect(partySql).not.toContain("print_name_on_document");
    expect(partySql).toContain("from `locations`");
    expect(partySql).toContain("`locations`.`address`");
    expect(partySql).not.toContain("`locations`.`title`");
    expect(partySql).not.toContain("from `job_workers`");
    expect(partySql).not.toContain("capacity_cones");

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
    expect(companySql).not.toContain("`companies`.`mobile`");
    expect(companySql).toContain("'9000000000'");
  });
});

describe("company master details persistence", () => {
  const storedCompanyRow = (overrides: Record<string, string | null>) => ({
    id: "comp-1",
    name: "Kataria Syntex",
    address: "Surat",
    gstin: "",
    pan: "",
    phones: JSON.stringify(["+91 98765 43210", "+91 90000 00000"]),
    email: "office@kataria.example",
    website: "https://kataria.example",
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    created_by: null,
    updated_by: null,
    deleted_at: null,
    ...overrides,
  });

  test("reads company phones, email and website", async () => {
    const rows = [
      storedCompanyRow({}),
      storedCompanyRow({
        id: "comp-2",
        name: "Second firm",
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
      phones: ["+919876543210", "+919000000000"],
      email: "office@kataria.example",
      website: "https://kataria.example",
    });
    expect(records[1]).toMatchObject({
      id: "comp-2",
      kind: "company",
      phones: [],
      email: "",
      website: "",
    });
    expect("mobile" in (records[0] ?? {})).toBe(false);
    done();
  });

  test("saves company phones, email and website without a mobile column", async () => {
    const { db, queries } = recordingDatabase((query) => {
      const write = writeSteps().find((step) => step.query.test(query));
      if (write) return write;
      return undefined;
    });
    const saved = await saveMaster(
      db,
      masterInputSchema.parse({
        kind: "company",
        name: "Kataria Syntex",
        address: "Surat",
        phones: [" +91 98765 43210 ", "", "+91 98765 43210", "+91 90000 00000"],
        email: " office@kataria.example ",
        website: " https://kataria.example ",
      }),
      businessAuth,
    );
    expect(saved).toMatchObject({
      kind: "company",
      phones: ["+919876543210", "+919000000000"],
      email: "office@kataria.example",
      website: "https://kataria.example",
    });
    expect("mobile" in saved).toBe(false);
    const insert = queries.find((query) =>
      query.startsWith("insert into `companies`"),
    );
    expect(insert).toContain("`phones`");
    expect(insert).not.toContain("`terms`");
    expect(insert).not.toContain("`mobile`");
    const storedPhones = JSON.stringify([
      "+919876543210",
      "+919000000000",
    ]).replaceAll('"', '\\"');
    expect(insert).toContain(storedPhones);
    expect(insert).toContain("office@kataria.example");
    expect(insert).toContain("https://kataria.example");
  });
});

describe("saveMaster quality concurrency lock", () => {
  const storedQualityRow = (name: string): Record<string, string | null> => ({
    id: "qual-1",
    name,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    created_by: null,
    updated_by: null,
    deleted_at: null,
  });

  /** Answers the one quality save in flight; `existingName` serves a rename. */
  function qualityReplies(existingName: string | null) {
    return (query: string): Omit<Step, "query"> | undefined => {
      const write = writeSteps().find((step) => step.query.test(query));
      if (write) return write;
      // The duplicate-name scan is the read the lock has to queue behind.
      if (/^select `id`, `name` from `qualities`/.test(query)) return undefined;
      if (/^select `id` from `qualities`.*for update$/.test(query))
        return rowStep(/./, { id: "qual-1" });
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
    expect(queries[scan]).toContain("for update");
    const targetLock = queries.findIndex((query) =>
      /^select `id` from `qualities`.*for update$/.test(query),
    );
    expect(targetLock).toBeGreaterThan(lock);
    expect(scan).toBeGreaterThan(targetLock);
    expect(
      queries.findIndex((query) => /^update `qualities`/.test(query)),
    ).toBeGreaterThan(scan);
    expect(queries.includes("COMMIT")).toBe(true);
  });
});

describe("master duplicate names, delete and restore", () => {
  const tables = {
    company: "companies",
    party: "parties",
    quality: "qualities",
    color: "colors",
    tare_item: "tare_items",
  } as const;

  test.each([
    ["company", "Kataria Syntex", "  kataria   syntex "],
    ["party", "Shah Textiles", "shah   textiles"],
    ["quality", "2/40 SPUN", " 2/40   spun "],
    ["color", "Maroon", "  MAROON "],
    ["tare_item", "Paper tube", " paper   TUBE "],
  ] as const)(
    "%s rejects an active duplicate name after case and space folding",
    async (kind, existingName, submittedName) => {
      const table = tables[kind];
      const { db, queries } = recordingDatabase((query) => {
        const write = writeSteps().find((step) => step.query.test(query));
        if (write) return write;
        if (query.startsWith(`select \`id\`, \`name\` from \`${table}\``))
          return rowStep(/./, { id: "other-id", name: existingName });
        return undefined;
      });
      const input = masterInputSchema.parse({ kind, name: submittedName });
      await expect(saveMaster(db, input, businessAuth)).rejects.toMatchObject({
        code: "master_name_taken",
        status: 409,
      });
      const lock = queries.findIndex((query) =>
        query.includes(`lock:master:${kind}`),
      );
      const scan = queries.findIndex((query) =>
        query.startsWith(`select \`id\`, \`name\` from \`${table}\``),
      );
      expect(lock).toBeGreaterThan(-1);
      expect(scan).toBeGreaterThan(lock);
      expect(
        queries.some((query) => query.startsWith(`insert into \`${table}\``)),
      ).toBe(false);
    },
  );

  test("blocks deleting the last active company", async () => {
    const { db, queries } = recordingDatabase((query) => {
      const write = writeSteps().find((step) => step.query.test(query));
      if (write) return write;
      if (
        /^select `id`, `name`, `updated_at` from `companies`.*`id` = 'comp-1'.*for update$/.test(
          query,
        )
      )
        return rowStep(/./, {
          id: "comp-1",
          name: "Kataria Syntex",
          updated_at: "2026-01-01T00:00:00.000Z",
        });
      if (/^select `id` from `companies`.*for update$/.test(query))
        return rowStep(/./, { id: "comp-1" });
      return undefined;
    });
    await expect(
      deleteMaster(db, businessAuth, "company", "comp-1"),
    ).rejects.toMatchObject({ code: "last_company_delete", status: 409 });
    expect(
      queries.some((query) => query.startsWith("update `companies`")),
    ).toBe(false);
    const lock = queries.findIndex((query) =>
      /^select `key` from `app_settings`.*for update$/.test(query),
    );
    const target = queries.findIndex((query) =>
      /^select `id`, `name`, `updated_at` from `companies`.*`id` = 'comp-1'.*for update$/.test(
        query,
      ),
    );
    const scan = queries.findIndex(
      (query) =>
        /^select `id` from `companies`.*`deleted_at` is null.*for update$/.test(
          query,
        ) && !query.includes("`id` ="),
    );
    expect(lock).toBeGreaterThan(-1);
    expect(target).toBeGreaterThan(lock);
    expect(scan).toBeGreaterThan(target);
  });

  test("soft deletes an active master and frees its name", async () => {
    const row = {
      id: "qual-1",
      name: "300 LICHI",
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
      created_by: null,
      updated_by: null,
      deleted_at: null,
    };
    const { db, queries } = recordingDatabase((query) => {
      const write = writeSteps().find((step) => step.query.test(query));
      if (write) return write;
      if (/^select .*`qualities`.*for update$/.test(query))
        return rowStep(/./, { id: "qual-1" });
      if (/^select .*from `qualities`/.test(query)) return rowStep(/./, row);
      return undefined;
    });
    await expect(
      deleteMaster(db, businessAuth, "quality", "qual-1"),
    ).resolves.toBeUndefined();
    const update = queries.find((query) =>
      query.startsWith("update `qualities`"),
    );
    expect(update).toContain("`deleted_at`");
    expect(update).toContain("`updated_at`");
  });

  test("restore rejects expired, duplicate and missing deleted masters", async () => {
    const recent = new Date(Date.now() - 86_400_000).toISOString();
    const expired = new Date(Date.now() - 31 * 86_400_000).toISOString();
    const restoreDb = (options: {
      deletedAt?: string;
      activeName?: string;
      missing?: boolean;
    }) =>
      recordingDatabase((query) => {
        const write = writeSteps().find((step) => step.query.test(query));
        if (write) return write;
        if (
          /^select `id`, `name`, `deleted_at` from `qualities`.*for update$/.test(
            query,
          )
        ) {
          if (options.missing) return undefined;
          return rowStep(/./, {
            id: "qual-1",
            name: "300 LICHI",
            deleted_at: options.deletedAt ?? recent,
          });
        }
        if (/^select `id`, `name` from `qualities`/.test(query))
          return options.activeName
            ? rowStep(/./, { id: "qual-2", name: options.activeName })
            : undefined;
        if (/^select .*from `qualities`/.test(query))
          return rowStep(/./, {
            id: "qual-1",
            name: "300 LICHI",
            created_at: "2026-01-01T00:00:00.000Z",
            updated_at: recent,
            deleted_at: null,
          });
        return undefined;
      });

    const expiredDb = restoreDb({ deletedAt: expired });
    await expect(
      restoreMaster(expiredDb.db, businessAuth, "quality", "qual-1"),
    ).rejects.toMatchObject({ code: "not_found", status: 404 });

    const duplicateDb = restoreDb({ activeName: " 300  lichi " });
    await expect(
      restoreMaster(duplicateDb.db, businessAuth, "quality", "qual-1"),
    ).rejects.toMatchObject({ code: "master_name_taken", status: 409 });
    expect(
      duplicateDb.queries.some((query) =>
        query.startsWith("update `qualities`"),
      ),
    ).toBe(false);
    const duplicateScan = duplicateDb.queries.find((query) =>
      /^select `id`, `name` from `qualities`/.test(query),
    );
    expect(duplicateScan).toContain("for update");

    const missingDb = restoreDb({ missing: true });
    await expect(
      restoreMaster(missingDb.db, businessAuth, "quality", "qual-1"),
    ).rejects.toMatchObject({ code: "not_found", status: 404 });

    const restoredDb = restoreDb({});
    await expect(
      restoreMaster(restoredDb.db, businessAuth, "quality", "qual-1"),
    ).resolves.toMatchObject({ id: "qual-1", name: "300 LICHI" });
    const restoreUpdate = restoredDb.queries.find((query) =>
      query.startsWith("update `qualities`"),
    );
    expect(restoreUpdate).toContain("`deleted_at` = null");
    const restoreLock = restoredDb.queries.findIndex((query) =>
      /^select `key` from `app_settings`.*for update$/.test(query),
    );
    const restoreTarget = restoredDb.queries.findIndex((query) =>
      /^select `id`, `name`, `deleted_at` from `qualities`.*for update$/.test(
        query,
      ),
    );
    const restoreScan = restoredDb.queries.findIndex((query) =>
      /^select `id`, `name` from `qualities`.*for update$/.test(query),
    );
    expect(restoreLock).toBeGreaterThan(-1);
    expect(restoreTarget).toBeGreaterThan(restoreLock);
    expect(restoreScan).toBeGreaterThan(restoreTarget);
  });
});
