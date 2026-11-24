import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import {
  SHARED_LINK_CODE_PATTERN,
  jobSendRecordSchema,
  type SharedChallan,
} from "@kataria-syntex/shared";
import { AuthorizationError } from "../auth/errors";
import {
  fixtureAuth,
  fixtureWorkRoleRow,
  writeAuthority,
} from "../db/auth-fixture";
import {
  getOrCreateChallanLink,
  readSharedChallan,
  revokeChallanLink,
  SharedDocumentReadError,
} from "./shared-documents";

type Row = Record<string, string | number | null>;
type Step = {
  query: RegExp;
  row?: Row;
  rows?: Row[];
  inspect?: (query: string) => void;
};

function database(steps: Step[]) {
  let cursor = 0;
  const client = connect({
    host: "shared-documents.example.invalid",
    username: "test",
    password: "test",
    database: "test",
    fetch: async (_url, init) => {
      const raw: unknown = JSON.parse(init?.body ?? "{}");
      if (
        typeof raw !== "object" ||
        raw === null ||
        !("query" in raw) ||
        typeof raw.query !== "string"
      )
        throw new Error("invalid_test_request");
      const query = raw.query;
      const step = steps[cursor++];
      if (!step) throw new Error(`Unexpected query: ${query}`);
      expect(query).toMatch(step.query);
      step.inspect?.(query);
      const rows = step.rows ?? (step.row ? [step.row] : []);
      const fields =
        /select (.+?) from /i
          .exec(query)?.[1]
          ?.split(", ")
          .map(
            (field) => [...field.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ?? field,
          ) ?? [];
      return Response.json(
        {
          rows: rows.map((row) =>
            fields.map((field) =>
              row[field] === undefined || row[field] === null
                ? null
                : String(row[field]),
            ),
          ),
          types: fields.map((name) => ({
            name,
            type: typeof rows[0]?.[name] === "number" ? "INT" : "VARCHAR",
          })),
          rowsAffected: 1,
        },
        { headers: { "TiDB-Session": "shared-documents-session" } },
      );
    },
  });
  return {
    db: drizzle({ client }),
    done: () => expect(cursor).toBe(steps.length),
  };
}

const begin: Step = { query: /^BEGIN$/ };
const commit: Step = { query: /^COMMIT$/ };
const rollback: Step = { query: /^ROLLBACK$/ };
const authority = (): Step[] =>
  writeAuthority("user").map((step) => ({
    query: step.query,
    row: step.row,
  }));
const send = jobSendRecordSchema.parse({
  id: "send",
  companyId: "company",
  number: "JW1-7",
  date: "2026-11-01",
  workerId: "worker",
  workerName: "Ravi Patel",
  workerAddress: "Plot 4, Sachin",
  workerGstin: "24AAAAA0000A1Z5",
  companyName: "Kataria Syntex",
  companyAddress: "Ring Road, Surat",
  companyGstin: "24BBBBB0000B1Z6",
  companyPan: "BBBBB0000B",
  companyMobile: "+91 93758 30760",
  companyTerms: "Yarn is dyed at the worker's risk.",
  ownerId: "company",
  ownerType: "company",
  ownerName: "Kataria Syntex",
  sourceBatchId: "source",
  lotNo: "LOT-9",
  denier: "75D",
  material: "raw",
  grossKg: 100.5,
  lessKg: 8.5,
  netKg: 92,
  allMaterialMoved: false,
  bags: 6,
  cones: 48,
  capacityCones: null,
  alertDays: null,
  tubeTare: { name: "Tube A", grams: 40 },
  bagTare: { name: "Bag B", grams: 25 },
  manualLess: true,
  remarks: "Handle with care",
  byName: "Rohit",
  createdAt: "2026-11-01T04:00:00.000Z",
  rows: [
    { id: "group-a", colorId: "blue", colorName: "Black", cones: 24 },
    { id: "group-b", colorId: null, colorName: null, cones: null },
  ],
});

const lock: Step = {
  query: /^select .* from `job_sends`.*for update$/,
  row: { id: send.id, company_id: send.companyId },
};
/** Staff link work locks the row it reads; the document read never locks. */
const activeLink = (code?: string): Step => ({
  query: /^select .* from `shared_document_links`.*`revoked_at` is null/,
  ...(code ? { row: { code } } : {}),
  inspect: (query) => expect(query).toEndWith("for update"),
});
/** The document read answers not available without a row. */
const noLink = (): Step => ({
  query: /^select .* from `shared_document_links`.*`revoked_at` is null/,
  inspect: (query) => expect(query).not.toContain("for update"),
});
/** The document read selects the send it points at, not the code it came from. */
const linkTarget = (): Step => ({
  query: /^select .* from `shared_document_links`.*`revoked_at` is null/,
  row: { job_send_id: send.id, company_id: send.companyId },
  inspect: (query) => expect(query).not.toContain("for update"),
});
const insertLink: Step = {
  query: /^insert into `shared_document_links`/,
  inspect: (query) => {
    expect(query).toContain(`'${send.id}'`);
    expect(query).toContain("'user'");
  },
};

describe("challan share links", () => {
  test("the first request makes a 43-character code and later requests reuse it", async () => {
    let created = "";
    const first = database([
      begin,
      ...authority(),
      lock,
      activeLink(),
      {
        ...insertLink,
        inspect: (query) => {
          insertLink.inspect?.(query);
          created =
            /'([A-Za-z0-9_-]{43})'/.exec(query)?.[1] ?? "no-code-in-insert";
        },
      },
      commit,
    ]);
    const code = await getOrCreateChallanLink(
      first.db,
      fixtureAuth("user"),
      send.id,
    );
    first.done();
    expect(code).toMatch(SHARED_LINK_CODE_PATTERN);
    expect(code).toBe(created);

    const reused = database([
      begin,
      ...authority(),
      lock,
      activeLink(code),
      commit,
    ]);
    expect(
      await getOrCreateChallanLink(reused.db, fixtureAuth("user"), send.id),
    ).toBe(code);
    reused.done();
  });

  test("turning the link off retires it and the next request makes a new code", async () => {
    const oldCode = "A".repeat(43);
    const revoked = database([
      begin,
      ...authority(),
      lock,
      {
        query:
          /^update `shared_document_links` set `revoked_at` = '.*', `revoked_by` = 'user'/,
        inspect: (query) => {
          expect(query).toContain(`\`revoked_at\` = '`);
          expect(query).toContain("`revoked_at` is null");
        },
      },
      commit,
    ]);
    await revokeChallanLink(revoked.db, fixtureAuth("user"), send.id);
    revoked.done();

    let created = "";
    const replacement = database([
      begin,
      ...authority(),
      lock,
      activeLink(),
      {
        ...insertLink,
        inspect: (query) => {
          created = /'([A-Za-z0-9_-]{43})'/.exec(query)?.[0].slice(1, -1) ?? "";
        },
      },
      commit,
    ]);
    const code = await getOrCreateChallanLink(
      replacement.db,
      fixtureAuth("user"),
      send.id,
    );
    replacement.done();
    expect(code).toMatch(SHARED_LINK_CODE_PATTERN);
    expect(code).toBe(created);
    expect(code).not.toBe(oldCode);
  });

  test("a malformed code is refused without reading the database", async () => {
    const none = database([]);
    expect(await readSharedChallan(none.db, "short")).toBeNull();
    expect(await readSharedChallan(none.db, `${"A".repeat(42)}!`)).toBeNull();
    expect(await readSharedChallan(none.db, "")).toBeNull();
    none.done();
  });

  test("a database failure never carries the link code", async () => {
    const code = "F".repeat(43);
    // The stub rejects the unexpected query with a message that quotes it,
    // as driver errors do; the code is inside that SQL text.
    const failing = database([]);
    const error = await readSharedChallan(failing.db, code).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(SharedDocumentReadError);
    if (!(error instanceof Error)) return;
    expect(error.message).toBe("shared_document_read_failed");
    expect(error.cause).toBeUndefined();
    expect(String(error.stack)).not.toContain(code);
    expect(JSON.stringify(error)).not.toContain(code);
  });

  test("unknown, revoked and missing sends all answer not available", async () => {
    const unknown = database([noLink()]);
    expect(await readSharedChallan(unknown.db, "B".repeat(43))).toBeNull();
    unknown.done();

    const revokedOnly = database([noLink()]);
    expect(await readSharedChallan(revokedOnly.db, "C".repeat(43))).toBeNull();
    revokedOnly.done();

    const missingSend = database([
      linkTarget(),
      { query: /^select .* from `job_sends`/ },
    ]);
    expect(await readSharedChallan(missingSend.db, "D".repeat(43))).toBeNull();
    missingSend.done();
  });

  test("the live challan exposes exactly the printed fields", async () => {
    const code = "E".repeat(43);
    const found = database([
      linkTarget(),
      {
        query: /^select .* from `job_sends`/,
        inspect: (query) => {
          expect(query).toContain(`\`job_sends\`.\`company_id\` = 'company'`);
        },
        row: { data: JSON.stringify(send) },
      },
    ]);
    const challan = await readSharedChallan(found.db, code);
    found.done();
    const expected: SharedChallan = {
      number: "JW1-7",
      date: "2026-11-01",
      companyName: "Kataria Syntex",
      companyAddress: "Ring Road, Surat",
      companyGstin: "24BBBBB0000B1Z6",
      companyPan: "BBBBB0000B",
      companyMobile: "+91 93758 30760",
      companyTerms: "Yarn is dyed at the worker's risk.",
      workerName: "Ravi Patel",
      workerAddress: "Plot 4, Sachin",
      workerGstin: "24AAAAA0000A1Z5",
      ownerName: "Kataria Syntex",
      bags: 6,
      cones: 48,
      grossKg: 100.5,
      lessKg: 8.5,
      netKg: 92,
      denier: "75D",
      lotNo: "LOT-9",
      tubeTare: { name: "Tube A", grams: 40 },
      bagTare: { name: "Bag B", grams: 25 },
      manualLess: true,
      remarks: "Handle with care",
      byName: "Rohit",
      rows: [
        { cones: 24, colorName: "Black" },
        { cones: null, colorName: null },
      ],
    };
    expect(challan).toEqual(expected);
    const keys = challan ? Object.keys(challan) : [];
    expect(keys.sort()).toEqual(Object.keys(expected).sort());
    for (const internal of [
      "id",
      "companyId",
      "workerId",
      "sourceBatchId",
      "ownerId",
      "ownerType",
      "material",
      "allMaterialMoved",
      "capacityCones",
      "alertDays",
      "createdAt",
    ])
      expect(keys).not.toContain(internal);
    const rowKeys = challan?.rows[0] ? Object.keys(challan.rows[0]) : [];
    expect(rowKeys.sort()).toEqual(["colorName", "cones"]);
  });

  test("link changes need the job-work permission and never reach the link table", async () => {
    for (const run of [
      (db: ReturnType<typeof database>["db"]) =>
        getOrCreateChallanLink(db, fixtureAuth("user"), send.id),
      (db: ReturnType<typeof database>["db"]) =>
        revokeChallanLink(db, fixtureAuth("user"), send.id),
    ]) {
      const denied = database([
        begin,
        ...authority().map((step) =>
          step.query.source.includes("work_roles")
            ? {
                ...step,
                row: {
                  ...fixtureWorkRoleRow,
                  permissions: JSON.stringify(["stock.view"]),
                  all_work_permissions: 0,
                },
              }
            : step,
        ),
        rollback,
      ]);
      await expect(run(denied.db)).rejects.toBeInstanceOf(AuthorizationError);
      denied.done();
    }
  });
});
