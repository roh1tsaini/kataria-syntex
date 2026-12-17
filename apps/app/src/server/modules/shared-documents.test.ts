import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { SHARED_LINK_CODE_PATTERN } from "@kataria-syntex/shared/shared-documents";
import { AuthorizationError } from "../auth/errors";
import {
  fixtureAuth,
  fixtureWorkRoleRow,
  writeAuthority,
} from "../db/auth-fixture";
import { changeOperationDeletion } from "./operation-records";
import {
  getOrCreateOperationChallanLink,
  readSharedChallan,
  revokeOperationChallanLink,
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

describe("challan share links", () => {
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

  test("unknown, revoked and missing challans answer not available", async () => {
    const unknown = database([noLink()]);
    expect(await readSharedChallan(unknown.db, "B".repeat(43))).toBeNull();
    unknown.done();

    const revokedOnly = database([noLink()]);
    expect(await readSharedChallan(revokedOnly.db, "C".repeat(43))).toBeNull();
    revokedOnly.done();
  });

  test("link changes need challan permission and never reach the link table", async () => {
    for (const run of [
      (db: ReturnType<typeof database>["db"]) =>
        getOrCreateOperationChallanLink(db, fixtureAuth("user"), "challan-1"),
      (db: ReturnType<typeof database>["db"]) =>
        revokeOperationChallanLink(db, fixtureAuth("user"), "challan-1"),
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

  test("operation challans issue links, expose only printed fields, and scrub hidden party names", async () => {
    const code = "F".repeat(43);
    const createdDb = database([
      begin,
      ...authority(),
      {
        query: /^select .* from `operation_records`.*for update$/,
        row: { id: "challan-1", company_id: "company" },
      },
      activeLink(),
      { query: /^insert into `shared_document_links`/ },
      commit,
    ]);
    const issuedCode = await getOrCreateOperationChallanLink(
      createdDb.db,
      fixtureAuth("user"),
      "challan-1",
    );
    createdDb.done();
    expect(SHARED_LINK_CODE_PATTERN.test(issuedCode)).toBe(true);

    const recordData = {
      id: "challan-1",
      companyId: "company",
      challanType: "delivery",
      seriesCode: "DC1",
      customHeading: "",
      date: "2026-11-26",
      financialYear: "FY 2026-27",
      partyId: "party-1",
      partyName: "Hidden Buyer",
      deliveryLocationId: null,
      deliveryLocationLabel: "",
      consigneePartyId: "party-2",
      consigneeName: "Surat Weaver",
      consigneeAddress: "Pandesara GIDC",
      throughPartyId: null,
      through: "Ratan Transport",
      ppRrMrNo: "PP-12",
      lrNo: "LR-34",
      vehicleNo: "GJ-05-AB-1234",
      driver: "Ramesh",
      ewayBillNo: "987654321000",
      brokerId: null,
      broker: "Mehta Agency",
      buyersOrderNo: "PO-88",
      invoiceNo: "G-105",
      hsnCode: "5402",
      remarks: "Gate 2",
      reason: "Internal edit note",
      challanNo: "DC1-9",
      totalRows: 1,
      totalBags: 0,
      totalCones: 24,
      totalGrossKg: 40,
      totalLessKg: 3.2,
      totalNetKg: 36.8,
      revision: 2,
      updatedAt: "2026-11-26T10:00:00.000Z",
      rows: [
        {
          key: "r-1",
          sourceBatchId: "b-1",
          boxNo: "BOX-5",
          lotNo: "KS-10",
          denier: "300 LICHI",
          colorId: null,
          colorLabel: "COFFEE",
          bags: "",
          cones: "24",
          grossKg: "40",
          lessKg: "3.2",
        },
      ],
    };

    const readDb = database([
      {
        query: /^select .* from `shared_document_links`/,
        row: {
          challan_id: "challan-1",
          company_id: "company",
        },
      },
      {
        query: /^select .* from `operation_records`/,
        row: { data: JSON.stringify(recordData) },
      },
      {
        query: /^select .* from `companies`/,
        row: {
          id: "company",
          name: "Kataria Syntex",
          address: "Ring Road, Surat",
          gstin: "24BBBBB0000B1Z6",
          pan: "BBBBB0000B",
          mobile: "+91 93758 30760",
          terms: "",
        },
      },
      {
        query: /^select .* from `parties`/,
        rows: [
          {
            id: "party-1",
            name: "Hidden Buyer",
            address: "Secret Road",
            gstin: "24AAAAA0000A1Z5",
            mobile: "+91 99999 00000",
            tags: '["customer"]',
            short_code: "",
            city: "",
            state: "",
            print_name_on_document: 0,
            default_broker_id: null,
            booking_station: "",
            godown_address: "",
            distance_km: null,
          },
          {
            id: "party-2",
            name: "Surat Weaver",
            address: "Pandesara GIDC",
            gstin: "",
            mobile: "",
            tags: '["customer"]',
            short_code: "",
            city: "",
            state: "",
            print_name_on_document: 1,
            default_broker_id: null,
            booking_station: "",
            godown_address: "",
            distance_km: null,
          },
        ],
      },
      { query: /^select .* from `locations`/ },
      { query: /^select .* from `job_workers`/ },
    ]);
    const shared = await readSharedChallan(readDb.db, code);
    readDb.done();
    expect(shared).not.toBeNull();
    expect(shared && "kind" in shared && shared.kind).toBe("challan");
    if (shared && "kind" in shared && shared.kind === "challan") {
      expect(shared.party).toEqual({
        name: "",
        address: "",
        mobile: "",
        gstin: "",
        printName: false,
      });
      expect(shared.deliveryAt).toEqual({
        name: "Surat Weaver",
        address: "Pandesara GIDC",
      });
      expect(shared.through).toBe("Ratan Transport");
      expect(shared.lrNo).toBe("LR-34");
      expect(shared.invoiceNo).toBe("G-105");
      expect("reason" in shared).toBe(false);
    }
  });

  test("binning a challan turns its link off for good, so a restore issues a fresh code", async () => {
    /** One appended history version: lock the counter, advance it, insert. */
    const historySteps = (version: number): Step[] => [
      {
        query: /^select .* from `history_version_counters`.*for update$/,
        row: { last_version: version, legacy_max: version },
      },
      { query: /^update `history_version_counters` set `last_version`/ },
      { query: /^insert into `history`/ },
    ];
    /** A saved custom challan: no source batches, so binning moves no stock. */
    const challan = {
      id: "challan-1",
      companyId: "company",
      challanType: "custom",
      seriesCode: "SMP",
      customHeading: "Sample Pass",
      date: "2026-11-26",
      partyId: "party-1",
      partyName: "Party",
      deliveryLocationId: null,
      deliveryLocationLabel: "",
      vehicleNo: "",
      driver: "",
      ewayBillNo: "",
      hsnCode: "",
      remarks: "",
      reason: "",
      challanNo: "SMP-1",
      totalRows: 1,
      totalBags: 0,
      totalCones: 10,
      totalGrossKg: 10,
      totalLessKg: 0,
      totalNetKg: 10,
      revision: 1,
      updatedAt: "2026-11-26T10:00:00.000Z",
      rows: [
        {
          key: "r-1",
          sourceBatchId: null,
          boxNo: "",
          lotNo: "KS-10",
          denier: "300 LICHI",
          colorId: null,
          colorLabel: "",
          bags: "0",
          cones: "10",
          grossKg: "10",
          lessKg: "",
        },
      ],
    };
    const record = (revision: number, deletedAt: string | null) => ({
      id: "challan-1",
      kind: "challan",
      company_id: "company",
      data: JSON.stringify({ ...challan, revision }),
      updated_at: challan.updatedAt,
      deleted_at: deletedAt,
    });
    const companyLock: Step = {
      query: /^select `id` from `companies`.*for update$/,
      row: { id: "company" },
    };
    const recordLock = (row: Row): Step => ({
      query: /^select .* from `operation_records`.*for update$/,
      row,
    });

    // Binning retires the printed code in the same transaction as the delete.
    const bin = database([
      begin,
      ...authority(),
      companyLock,
      recordLock(record(1, null)),
      { query: /^update `operation_records`/ },
      {
        query: /^update `shared_document_links` set `revoked_at`/,
        inspect: (query) => {
          expect(query).toContain("`revoked_by` = 'user'");
          expect(query).toContain("`challan_id` = 'challan-1'");
          expect(query).toContain("`revoked_at` is null");
        },
      },
      ...historySteps(1),
      commit,
    ]);
    await changeOperationDeletion(
      bin.db,
      fixtureAuth("user"),
      "challan",
      "challan-1",
      { revision: 1, company: "company" },
    );
    bin.done();

    // Restoring from the Recycle bin writes the record only: no link comes
    // back. It revalidates masters like a save first, so the challan's
    // party must still exist; its rows carry no color, so no color lock
    // runs before the party lock.
    const restore = database([
      begin,
      ...authority(),
      {
        query: /^select `company_id` from `operation_records`/,
        row: { company_id: "company" },
      },
      companyLock,
      recordLock(record(2, new Date().toISOString())),
      {
        query: /^select .* from `parties`.*for update$/,
        row: { id: "party-1", name: "Party", address: "" },
        inspect: (query) => {
          expect(query).toContain("'party-1'");
          expect(query).toContain("`deleted_at` is null");
        },
      },
      { query: /^update `operation_records`/ },
      ...historySteps(2),
      commit,
    ]);
    await changeOperationDeletion(
      restore.db,
      fixtureAuth("user"),
      "challan",
      "challan-1",
      null,
    );
    restore.done();

    // Sharing the restored challan therefore mints a new 256-bit code.
    let issued = "";
    const share = database([
      begin,
      ...authority(),
      recordLock({ id: "challan-1", company_id: "company" }),
      {
        query: /^select .* from `shared_document_links`.*`revoked_at` is null/,
        inspect: (query) => expect(query).toEndWith("for update"),
      },
      {
        query: /^insert into `shared_document_links`/,
        inspect: (query) => {
          expect(query).toContain("'challan-1'");
          issued = /'([A-Za-z0-9_-]{43})'/.exec(query)?.[1] ?? "";
        },
      },
      commit,
    ]);
    const code = await getOrCreateOperationChallanLink(
      share.db,
      fixtureAuth("user"),
      "challan-1",
    );
    share.done();
    expect(code).toMatch(SHARED_LINK_CODE_PATTERN);
    expect(code).toBe(issued);
  });
});
