import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import {
  jobWorkReceiveRecordSchema,
  jobWorkReceiveSaveSchema,
  jobWorkSendRecordSchema,
  jobWorkSendSaveSchema,
} from "@kataria-syntex/shared/challan";
import type {
  JobWorkReceiveRecord,
  JobWorkSendRecord,
} from "@kataria-syntex/shared/challan";
import type { JobWorkSendRegisterCriteria } from "@kataria-syntex/shared/challan-core";
import { listOperationRecords } from "./operation-records";

const company = "company";
const at = "2026-11-26T09:00:00.000Z";

function makeSend(
  id: string,
  overrides: Partial<JobWorkSendRecord> = {},
): JobWorkSendRecord {
  const fields = jobWorkSendSaveSchema.parse({
    revision: null,
    reason: "",
    fields: {
      companyId: company,
      date: "2026-11-26",
      jobWorkerId: "worker-1",
      jobWorkerName: "Rainbow Dyeing",
      rows: [
        {
          key: "row-1",
          boxNo: "",
          lotNo: "LOT-1",
          denier: "150D/48",
          colorId: null,
          colorLabel: "",
          bags: "2",
          cones: "10",
          grossKg: "10",
          lessKg: "0",
        },
      ],
    },
  }).fields;
  return jobWorkSendRecordSchema.parse({
    ...fields,
    id,
    sendNo: `JW1-${id}`,
    financialYear: "FY 2026-27",
    reason: "",
    totalRows: 1,
    totalBags: 2,
    totalCones: 10,
    totalGrossKg: 10,
    totalLessKg: 0,
    totalNetKg: 10,
    revision: 1,
    updatedAt: at,
    ...overrides,
  });
}

function makeReceive(
  id: string,
  sendLinks: { sendId: string; sendNo: string }[],
  goodKg: number,
): JobWorkReceiveRecord {
  const fields = jobWorkReceiveSaveSchema.parse({
    revision: null,
    reason: "",
    fields: {
      companyId: company,
      date: "2026-11-26",
      jobWorkerId: "worker-1",
      jobWorkerName: "Rainbow Dyeing",
      rows: [
        {
          key: "row-1",
          boxNo: "",
          lotNo: "LOT-1",
          denier: "150D/48",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "5",
          grossKg: String(goodKg),
          baseTareKg: "",
          lessKg: null,
          isReject: false,
          rejectNote: "",
        },
      ],
    },
  }).fields;
  return jobWorkReceiveRecordSchema.parse({
    ...fields,
    id,
    receiveNo: `JWR-${id}`,
    financialYear: "FY 2026-27",
    reason: "",
    sendLinks,
    rows: fields.rows.map((row) => ({ ...row, boxNo: "BOX-1" })),
    totalRows: 1,
    totalBags: 1,
    totalCones: 5,
    totalGoodKg: goodKg,
    totalRejectKg: 0,
    totalGrossKg: goodKg,
    totalLessKg: 0,
    totalNetKg: goodKg,
    revision: 1,
    updatedAt: at,
  });
}

type Reply = { rows: (string | null)[][]; names: string[] };

/**
 * Handler-driven mock for the register read. The pass query and the page
 * query both read `operation_records`, so the handler tells them apart by
 * shape: the hydration scan carries json_contains, the aggregates carry
 * count(*), the page query carries the batch limit, a sibling-send fetch
 * carries an id in-list without the limit, and what remains is the pending
 * pass over the whole matching set.
 */
function registerDb(options: {
  sends: JobWorkSendRecord[];
  receives: JobWorkReceiveRecord[];
  page: JobWorkSendRecord[];
  total: number;
  matched: [number, number, number];
  /** Every live send of the company, answered to sibling-send fetches. */
  allSends?: JobWorkSendRecord[];
}) {
  const allSends = options.allSends ?? options.sends;
  const queries: string[] = [];
  const client = connect({
    host: "database.example.invalid",
    username: "test",
    password: "test",
    database: "test",
    fetch: async (_url, init) => {
      const body: unknown = JSON.parse(String(init?.body ?? "{}"));
      if (
        !body ||
        typeof body !== "object" ||
        !("query" in body) ||
        typeof body.query !== "string"
      ) {
        throw new Error("bad_request");
      }
      const query = body.query;
      queries.push(query);
      let reply: Reply;
      if (query.includes("json_contains")) {
        const listed = [
          ...query.matchAll(/json_quote\('((?:[^']|'')*)'\)/g),
        ].map((match) => (match[1] ?? "").replace(/''/g, "'"));
        reply = {
          rows: options.receives
            .filter((receive) =>
              receive.sendLinks.some((link) => listed.includes(link.sendId)),
            )
            .map((receive) => [receive.id, JSON.stringify(receive)]),
          names: ["id", "data"],
        };
      } else if (query.includes("count(*)")) {
        reply = query.includes("sum(")
          ? {
              rows: [
                [
                  String(options.matched[0]),
                  String(options.matched[1]),
                  String(options.matched[2]),
                ],
              ],
              names: ["count", "totalRows", "totalNetKg"],
            }
          : { rows: [[String(options.total)]], names: ["total"] };
      } else if (query.includes("limit 51")) {
        reply = {
          rows: options.page.map((send) => [
            send.id,
            "job_work_send",
            company,
            send.date,
            JSON.stringify(send),
            at,
            null,
            send.date,
          ]),
          names: [
            "id",
            "kind",
            "company_id",
            "date",
            "data",
            "updated_at",
            "deleted_at",
            "date",
          ],
        };
      } else if (query.includes("`operation_records`.`id` in (")) {
        // A hydration pass fetches the sibling sends a shared receive names
        // but the register filter excluded.
        const listed =
          /`operation_records`\.`id` in \(([^)]*)\)/.exec(query)?.[1] ?? "";
        const ids = [...listed.matchAll(/'((?:[^']|'')*)'/g)].map((match) =>
          (match[1] ?? "").replace(/''/g, "'"),
        );
        const byId = new Map(allSends.map((send) => [send.id, send]));
        reply = {
          rows: ids.flatMap((id) => {
            const send = byId.get(id);
            return send ? [[send.id, JSON.stringify(send)]] : [];
          }),
          names: ["id", "data"],
        };
      } else {
        reply = {
          rows: options.sends.map((send) => [
            send.id,
            String(send.totalNetKg),
            String(send.totalCones),
            send.closedManually ? "1" : "0",
          ]),
          names: ["id", "totalNetKg", "totalCones", "closedManually"],
        };
      }
      return Response.json(
        {
          rows: reply.rows,
          types: reply.names.map((name) => ({ name, type: "VARCHAR" })),
          rowsAffected: 0,
        },
        { headers: { "TiDB-Session": "operation-records-session" } },
      );
    },
  });
  return { db: drizzle({ client }), queries };
}

const criteria: JobWorkSendRegisterCriteria = {
  company,
  q: "",
  pendingOnly: true,
  sort: "date",
  direction: "desc",
};

const hydrationQueries = (queries: string[]) =>
  queries.filter((query) => query.includes("json_contains"));

describe("pending job work register hydration", () => {
  test("one shared pass feeds the pending ids, the summary kg and the page rows", async () => {
    const sendA = makeSend("send-a");
    const sendB = makeSend("send-b");
    const sendC = makeSend("send-c", { closedManually: true });
    // One receive shared by two sends, linked send-b first: the shared split
    // fills send-b (10 kg) and leaves send-a 2 kg, so send-a stays pending
    // with 8 kg. Hydrated alone on a page, send-a would wrongly swallow the
    // whole 12 kg and read completed.
    const shared = makeReceive(
      "recv-shared",
      [
        { sendId: "send-b", sendNo: "JW1-send-b" },
        { sendId: "send-a", sendNo: "JW1-send-a" },
      ],
      12,
    );
    const { db, queries } = registerDb({
      sends: [sendA, sendB, sendC],
      receives: [shared],
      page: [sendA],
      total: 3,
      matched: [3, 3, 30],
    });

    const result = await listOperationRecords(
      db,
      "job_work_send",
      criteria,
      "scope-1",
    );

    // The whole register read runs five statements, and exactly one of them
    // hydrates receives; the pending ids, the summary and the page all reuse
    // that single pass instead of hydrating overlapping sets separately.
    expect(queries).toHaveLength(5);
    expect(hydrationQueries(queries)).toHaveLength(1);

    // Only send-a is pending: send-b finished through the shared receive and
    // send-c was closed by hand.
    const pageQuery = queries.find((query) => query.includes("limit 51"));
    expect(pageQuery).toContain("`operation_records`.`id` in ('send-a')");
    expect(pageQuery).not.toContain("send-b");
    expect(pageQuery).not.toContain("send-c");

    expect(result.summary).toEqual({
      total: 3,
      count: 3,
      totalRows: 3,
      totalNetKg: 30,
      pendingKg: 8,
    });

    // The page row carries the same shared-pass credit the filter used.
    expect(result.records).toHaveLength(1);
    expect(result.records[0]).toMatchObject({
      id: "send-a",
      receivedGoodKg: 2,
      receivedRejectKg: 0,
      pendingKg: 8,
      pendingStatus: "partial",
    });
    expect(result.next).toBeNull();
  });

  test("matches the standalone readers when no receive spans the sets", async () => {
    const sendA = makeSend("send-a");
    const sendB = makeSend("send-b");
    const receiveA = makeReceive(
      "recv-a",
      [{ sendId: "send-a", sendNo: "JW1-send-a" }],
      4,
    );
    const { db, queries } = registerDb({
      sends: [sendA, sendB],
      receives: [receiveA],
      page: [sendA, sendB],
      total: 2,
      matched: [2, 2, 20],
    });

    const result = await listOperationRecords(
      db,
      "job_work_send",
      criteria,
      "scope-1",
    );

    expect(queries).toHaveLength(5);
    expect(hydrationQueries(queries)).toHaveLength(1);
    // send-a took 4 kg and stays pending with 6 kg; send-b never received
    // anything and stays open with its full 10 kg.
    expect(result.summary).toEqual({
      total: 2,
      count: 2,
      totalRows: 2,
      totalNetKg: 20,
      pendingKg: 16,
    });
    expect(result.records).toHaveLength(2);
    expect(result.records[0]).toMatchObject({
      id: "send-a",
      receivedGoodKg: 4,
      pendingKg: 6,
      pendingStatus: "partial",
    });
    expect(result.records[1]).toMatchObject({
      id: "send-b",
      receivedGoodKg: 0,
      pendingKg: 10,
      pendingStatus: "open",
    });
  });

  test("a filtered-out sibling send still takes its share of a shared receive", async () => {
    const sendA = makeSend("send-a");
    const sendB = makeSend("send-b");
    // One 12 kg receive shared by the two 10 kg sends, linked send-b first:
    // send-b fills first and only 2 kg of credit is left for send-a. The
    // register filter matches send-a alone, so the hydration pass must fetch
    // send-b as a sibling or send-a would wrongly swallow the whole 12 kg.
    const shared = makeReceive(
      "recv-shared",
      [
        { sendId: "send-b", sendNo: "JW1-send-b" },
        { sendId: "send-a", sendNo: "JW1-send-a" },
      ],
      12,
    );
    const { db, queries } = registerDb({
      sends: [sendA],
      allSends: [sendA, sendB],
      receives: [shared],
      page: [sendA],
      total: 2,
      matched: [1, 1, 10],
    });

    const result = await listOperationRecords(
      db,
      "job_work_send",
      criteria,
      "scope-1",
    );

    // The closure fetches the sibling send the filter excluded and then scans
    // the receives naming that sibling, so its own earlier receive counts.
    expect(queries).toHaveLength(7);
    expect(hydrationQueries(queries)).toHaveLength(2);
    const siblingFetch = queries.find(
      (query) =>
        query.includes("`operation_records`.`id` in (") &&
        !query.includes("limit 51"),
    );
    expect(siblingFetch).toContain("'send-b'");
    expect(
      hydrationQueries(queries).some((query) => query.includes("'send-b'")),
    ).toBe(true);

    // Only send-a is returned and it keeps just the 2 kg the shared receive
    // left it, so it stays pending with 8 kg.
    expect(result.summary).toEqual({
      total: 2,
      count: 1,
      totalRows: 1,
      totalNetKg: 10,
      pendingKg: 8,
    });
    expect(result.records).toHaveLength(1);
    expect(result.records[0]).toMatchObject({
      id: "send-a",
      receivedGoodKg: 2,
      receivedRejectKg: 0,
      pendingKg: 8,
      pendingStatus: "partial",
    });
    expect(result.next).toBeNull();
  });

  test("a filtered pending register credits a shared receive after the excluded sibling's earlier receive", async () => {
    const sendA = makeSend("send-a", {
      sendNo: "JW1-1",
      totalNetKg: 20,
      totalCones: 5,
      totalGrossKg: 20,
    });
    const sendB = makeSend("send-b", {
      sendNo: "JW1-2",
      totalNetKg: 20,
      totalCones: 5,
      totalGrossKg: 20,
    });
    const recvB = makeReceive(
      "recv-b",
      [{ sendId: "send-b", sendNo: "JW1-2" }],
      15,
    );
    const recvShared = makeReceive(
      "recv-shared",
      [
        { sendId: "send-b", sendNo: "JW1-2" },
        { sendId: "send-a", sendNo: "JW1-1" },
      ],
      12,
    );
    const { db, queries } = registerDb({
      sends: [sendA],
      allSends: [sendA, sendB],
      receives: [recvB, recvShared],
      page: [sendA],
      total: 2,
      matched: [1, 1, 20],
    });

    const result = await listOperationRecords(
      db,
      "job_work_send",
      { ...criteria, q: "JW1-1" },
      "scope-1",
    );

    expect(queries).toHaveLength(7);
    expect(hydrationQueries(queries)).toHaveLength(2);
    const siblingFetch = queries.find(
      (query) =>
        query.includes("`operation_records`.`id` in (") &&
        !query.includes("limit 51"),
    );
    expect(siblingFetch).toContain("'send-b'");
    expect(
      hydrationQueries(queries).some((query) => query.includes("'send-b'")),
    ).toBe(true);
    expect(result.summary).toEqual({
      total: 2,
      count: 1,
      totalRows: 1,
      totalNetKg: 20,
      pendingKg: 13,
    });
    expect(result.records).toHaveLength(1);
    expect(result.records[0]).toMatchObject({
      id: "send-a",
      receivedGoodKg: 7,
      receivedCones: 5,
      pendingKg: 13,
      pendingStatus: "partial",
    });
  });

  test("a plain send register page credits a shared receive after the excluded sibling's earlier receive", async () => {
    const sendA = makeSend("send-a", {
      sendNo: "JW1-1",
      totalNetKg: 20,
      totalCones: 5,
      totalGrossKg: 20,
    });
    const sendB = makeSend("send-b", {
      sendNo: "JW1-2",
      totalNetKg: 20,
      totalCones: 5,
      totalGrossKg: 20,
    });
    const recvB = makeReceive(
      "recv-b",
      [{ sendId: "send-b", sendNo: "JW1-2" }],
      15,
    );
    const recvShared = makeReceive(
      "recv-shared",
      [
        { sendId: "send-b", sendNo: "JW1-2" },
        { sendId: "send-a", sendNo: "JW1-1" },
      ],
      12,
    );
    const { db } = registerDb({
      sends: [sendA],
      allSends: [sendA, sendB],
      receives: [recvB, recvShared],
      page: [sendA],
      total: 2,
      matched: [1, 1, 20],
    });

    const result = await listOperationRecords(
      db,
      "job_work_send",
      { ...criteria, q: "JW1-1", pendingOnly: false },
      "scope-1",
    );

    expect(result.records).toHaveLength(1);
    expect(result.records[0]).toMatchObject({
      id: "send-a",
      receivedGoodKg: 7,
      receivedCones: 5,
      pendingKg: 13,
      pendingStatus: "partial",
    });
  });

  test("a plain send register page reuses the pending pass instead of scanning receives twice", async () => {
    const sendA = makeSend("send-a");
    const sendB = makeSend("send-b");
    const sendC = makeSend("send-c", { closedManually: true });
    const shared = makeReceive(
      "recv-shared",
      [
        { sendId: "send-b", sendNo: "JW1-send-b" },
        { sendId: "send-a", sendNo: "JW1-send-a" },
      ],
      12,
    );
    const { db, queries } = registerDb({
      sends: [sendA, sendB, sendC],
      receives: [shared],
      page: [sendA],
      total: 3,
      matched: [3, 3, 30],
    });

    const result = await listOperationRecords(
      db,
      "job_work_send",
      { ...criteria, pendingOnly: false },
      "scope-1",
    );

    // The whole page runs five statements and hydrates receives once: the
    // pending pass feeds the summary and the page split, with no second scan.
    expect(queries).toHaveLength(5);
    expect(hydrationQueries(queries)).toHaveLength(1);
    const pendingQuery = queries.find(
      (query) =>
        !query.includes("json_contains") &&
        !query.includes("count(*)") &&
        !query.includes("limit 51") &&
        !query.includes("`operation_records`.`id` in ("),
    );
    expect(pendingQuery).toContain("$.totalNetKg");
    expect(pendingQuery).toContain("$.totalCones");
    expect(pendingQuery).toContain("json_valid");
    expect(pendingQuery).not.toMatch(/^select `id`, `data`/);

    expect(result.summary).toEqual({
      total: 3,
      count: 3,
      totalRows: 3,
      totalNetKg: 30,
      pendingKg: 8,
    });
    expect(result.records).toHaveLength(1);
    expect(result.records[0]).toMatchObject({
      id: "send-a",
      receivedGoodKg: 2,
      receivedRejectKg: 0,
      pendingKg: 8,
      pendingStatus: "partial",
    });
    expect(result.next).toBeNull();
  });

  test("the pending pass guards every field the record schema requires", async () => {
    const sendA = makeSend("send-a");
    const { db, queries } = registerDb({
      sends: [sendA],
      receives: [],
      page: [sendA],
      total: 1,
      matched: [1, 1, 10],
    });

    await listOperationRecords(db, "job_work_send", criteria, "scope-1");

    const pendingQuery = queries.find(
      (query) =>
        !query.includes("json_contains") &&
        !query.includes("count(*)") &&
        !query.includes("limit 51") &&
        !query.includes("`operation_records`.`id` in ("),
    );
    expect(pendingQuery).toContain("$.date");
    expect(pendingQuery).toContain("$.sendNo");
    expect(pendingQuery).toContain("$.rows");
    expect(pendingQuery).toContain("$.revision");
    expect(pendingQuery).toContain("$.jobWorkerId");
    expect(pendingQuery).toContain("$.jobWorkerName");
    expect(pendingQuery).toContain("$.updatedAt");
    expect(pendingQuery).toContain("$.reason");
    expect(pendingQuery).toContain("$.totalRows");
    expect(pendingQuery).toContain("$.totalBags");
    expect(pendingQuery).toContain("$.totalGrossKg");
    expect(pendingQuery).toContain("$.totalLessKg");
    expect(pendingQuery).toContain("json_length");
    expect(pendingQuery).toContain("'BOOLEAN'");
    expect(pendingQuery).toContain("'UNSIGNED INTEGER'");
  });

  test("a corrupt page row is skipped instead of failing the register", async () => {
    const sendA = makeSend("send-a");
    const corrupt = {
      ...makeSend("send-b"),
      revision: undefined,
    } as unknown as JobWorkSendRecord;
    const { db } = registerDb({
      sends: [sendA],
      allSends: [sendA, corrupt],
      receives: [],
      page: [sendA, corrupt],
      total: 2,
      matched: [2, 2, 20],
    });

    const result = await listOperationRecords(
      db,
      "job_work_send",
      { ...criteria, pendingOnly: false },
      "scope-1",
    );

    expect(result.records).toHaveLength(1);
    expect(result.records[0]).toMatchObject({ id: "send-a" });
  });
});
