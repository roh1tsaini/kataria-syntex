import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import {
  jobWorkReceiveRecordSchema,
  jobWorkSendRecordSchema,
} from "@kataria-syntex/shared/challan";
import { readAnalysis } from "./analysis";

type Row = Record<string, string | number | null>;
type Step = {
  query: RegExp;
  rows?: Row[];
  inspect?: (query: string) => void;
};

function database(steps: Step[]) {
  let cursor = 0;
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
      const step = steps[cursor++];
      if (!step) throw new Error(`Unexpected query: ${query}`);
      expect(query).toMatch(step.query);
      step.inspect?.(query);
      const rows = step.rows ?? [];
      const rawSelect =
        /^select (?:distinct )?(.+?) from /is.exec(query)?.[1] ?? "";
      const parts: string[] = [];
      let depth = 0;
      let start = 0;
      for (let index = 0; index < rawSelect.length; index++) {
        const character = rawSelect[index];
        if (character === "(") depth++;
        else if (character === ")") depth--;
        else if (depth === 0 && rawSelect.startsWith(", ", index)) {
          parts.push(rawSelect.slice(start, index));
          start = index + 2;
        }
      }
      parts.push(rawSelect.slice(start));
      const fields = parts.map((part) => {
        const alias = / as `([^`]+)`$/i.exec(part)?.[1];
        if (alias) return alias;
        return [...part.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ?? part.trim();
      });
      return Response.json(
        {
          rows: rows.map((row) =>
            fields.map((field) => {
              const camel = field.replace(/_([a-z])/g, (_, ch: string) =>
                ch.toUpperCase(),
              );
              const value = row[field] ?? row[camel];
              return value === undefined || value === null
                ? null
                : String(value);
            }),
          ),
          types: fields.map((name) => {
            const camel = name.replace(/_([a-z])/g, (_, ch: string) =>
              ch.toUpperCase(),
            );
            const sample = rows[0]?.[name] ?? rows[0]?.[camel];
            return {
              name,
              type: typeof sample === "number" ? "DOUBLE" : "VARCHAR",
            };
          }),
          rowsAffected: 0,
        },
        { headers: { "TiDB-Session": "analysis-test-session" } },
      );
    },
  });
  return {
    db: drizzle({ client }),
    done: () => expect(cursor).toBe(steps.length),
  };
}

const timestamp = "2026-12-01T00:00:00.000Z";

/** Company-day date `days` before today, so age assertions never flake. */
function istDaysAgo(days: number): string {
  const date = new Date(Date.now() + 330 * 60_000);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

function sendRow(overrides: Record<string, unknown> = {}) {
  return jobWorkSendRecordSchema.parse({
    companyId: "company",
    date: "2026-12-15",
    jobWorkerId: "worker-1",
    jobWorkerName: "Shree Dyers",
    rows: [
      {
        key: "row-1",
        boxNo: "B-1",
        lotNo: "L1",
        denier: "100D",
        colorId: null,
        colorLabel: "",
        bags: "1",
        cones: "10",
        grossKg: "20",
        lessKg: "0",
      },
    ],
    id: "send-1",
    revision: 1,
    updatedAt: timestamp,
    sendNo: "JW1-1",
    reason: "",
    totalRows: 1,
    totalBags: 1,
    totalCones: 10,
    totalGrossKg: 20,
    totalLessKg: 0,
    totalNetKg: 20,
    ...overrides,
  });
}

function receiveRow(overrides: Record<string, unknown> = {}) {
  return jobWorkReceiveRecordSchema.parse({
    companyId: "company",
    date: "2026-12-16",
    jobWorkerId: "worker-1",
    jobWorkerName: "Shree Dyers",
    sendLinks: [{ sendId: "send-1" }],
    rows: [
      {
        key: "row-1",
        boxNo: "B-2",
        lotNo: "L1",
        denier: "100D",
        colorId: null,
        colorLabel: "",
        bags: "1",
        cones: "9",
        grossKg: "19",
        baseTareKg: "",
        lessKg: null,
        isReject: false,
        rejectNote: "",
      },
    ],
    id: "receive-1",
    revision: 1,
    updatedAt: timestamp,
    receiveNo: "JWR-1",
    reason: "",
    totalRows: 1,
    totalBags: 1,
    totalCones: 9,
    totalGoodKg: 19,
    totalRejectKg: 0,
    totalGrossKg: 19,
    totalLessKg: 0,
    totalNetKg: 19,
    ...overrides,
  });
}

function operationRecord(id: string, kind: string, data: unknown): Row {
  return { id, kind, date: "2026-12-10", data: JSON.stringify(data) };
}

/** The challan aggregate and unmatched-challan reads that follow the main rows. */
function challanSummarySteps(dispatchedKg = 0, unmatched: Row[] = []): Step[] {
  return [
    {
      query: /^select .* from `operation_records`/,
      rows: [{ dispatched_kg: dispatchedKg }],
    },
    {
      query: /^select .* from `operation_records`/,
      rows: unmatched,
    },
  ];
}

/** The receive scan that loads the full credit component for decoded sends. */
function receiveLookupStep(receives: Row[] = []): Step {
  return {
    query: /^select .* from `operation_records`.*json_contains/,
    rows: receives,
  };
}

describe("readAnalysis", () => {
  test("balances sent versus received per worker, lot, denier and shade", async () => {
    const receive = receiveRow({ date: istDaysAgo(1) });
    const fixture = database([
      ...challanSummarySteps(),
      {
        query: /^select .* from `operation_records`/,
        rows: [
          operationRecord(
            "send-1",
            "job_work_send",
            sendRow({ date: istDaysAgo(2) }),
          ),
          operationRecord("receive-1", "job_work_receive", receive),
        ],
      },
      receiveLookupStep([{ id: "receive-1", data: JSON.stringify(receive) }]),
    ]);
    const result = await readAnalysis(fixture.db, "company", {
      tab: "job_worker",
    });
    expect(result.jobWorkerRows).toEqual([
      {
        jobWorkerId: "worker-1",
        jobWorkerName: "Shree Dyers",
        lotNo: "L1",
        denier: "100D",
        colorId: null,
        colorLabel: "",
        sentCones: 10,
        receivedCones: 9,
        pendingCones: 1,
        sentKg: 20,
        receivedKg: 19,
        pendingKg: 1,
        daysPending: 2,
        lossGainKg: -1,
        lossGainPercent: -5,
        rejectKg: 0,
        rejectCones: 0,
      },
    ]);
    expect(result.alerts).toEqual([]);
    expect(result.totals).toEqual({
      sentKg: 20,
      receivedKg: 19,
      pendingKg: 1,
      dispatchedKg: 0,
    });
    fixture.done();
  });

  test.each([
    {
      name: "good-only over-receipt",
      goodKg: 21,
      rejectKg: 0,
      signedPendingKg: -1,
      pendingKg: 0,
    },
    {
      name: "good and reject over-receipt",
      goodKg: 20,
      rejectKg: 1,
      signedPendingKg: -1,
      pendingKg: 0,
    },
    {
      name: "exact zero",
      goodKg: 20,
      rejectKg: 0,
      signedPendingKg: 0,
      pendingKg: 0,
    },
    {
      name: "positive 0.001 kg",
      goodKg: 19.999,
      rejectKg: 0,
      signedPendingKg: 0.001,
      pendingKg: 0.001,
    },
    {
      name: "negative 0.001 kg",
      goodKg: 20.001,
      rejectKg: 0,
      signedPendingKg: -0.001,
      pendingKg: 0,
    },
  ])(
    "uses signed rounded balances for $name without changing displayed pending kg",
    async ({ goodKg, rejectKg, signedPendingKg, pendingKg }) => {
      const goodRow = {
        key: "row-1",
        boxNo: "B-2",
        lotNo: "L1",
        denier: "100D",
        colorId: null,
        colorLabel: "",
        bags: "1",
        cones: "9",
        grossKg: String(goodKg),
        baseTareKg: "",
        lessKg: null,
        isReject: false,
        rejectNote: "",
      };
      const rows = [
        goodRow,
        ...(rejectKg > 0
          ? [
              {
                ...goodRow,
                key: "row-2",
                boxNo: "B-3",
                grossKg: String(rejectKg),
                isReject: true,
                rejectNote: "Damaged",
              },
            ]
          : []),
      ];
      const receive = receiveRow({
        date: istDaysAgo(1),
        rows,
        totalGoodKg: goodKg,
        totalRejectKg: rejectKg,
        totalNetKg: goodKg + rejectKg,
        totalGrossKg: goodKg + rejectKg,
        totalCones: rejectKg > 0 ? 18 : 9,
      });
      const fixture = database([
        ...challanSummarySteps(),
        {
          query: /^select .* from `operation_records`/,
          rows: [
            operationRecord(
              "send-1",
              "job_work_send",
              sendRow({ date: istDaysAgo(2) }),
            ),
            operationRecord("receive-1", "job_work_receive", receive),
          ],
        },
        receiveLookupStep([{ id: "receive-1", data: JSON.stringify(receive) }]),
      ]);
      const result = await readAnalysis(fixture.db, "company", {
        tab: "job_worker",
      });
      expect(result.jobWorkerRows[0]?.pendingKg).toBe(pendingKg);
      const overReceiptAlerts = result.alerts.filter(
        (alert) => alert.kind === "pending_job_work",
      );
      if (signedPendingKg < 0) {
        expect(overReceiptAlerts).toEqual([
          expect.objectContaining({
            message: `Received more than sent for L1 (${signedPendingKg} kg).`,
            netKg: Math.abs(signedPendingKg),
          }),
        ]);
      } else {
        expect(overReceiptAlerts).toEqual([]);
      }
      fixture.done();
    },
  );

  test("rounds the process loss alert percent to one decimal", async () => {
    const receive = receiveRow({
      rows: [
        {
          key: "row-1",
          boxNo: "B-2",
          lotNo: "L1",
          denier: "100D",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "5",
          grossKg: "40.851",
          baseTareKg: "",
          lessKg: null,
          isReject: false,
          rejectNote: "",
        },
      ],
      totalGoodKg: 40.851,
      totalRejectKg: 0,
      totalNetKg: 40.851,
      totalGrossKg: 40.851,
      totalCones: 5,
    });
    const fixture = database([
      ...challanSummarySteps(),
      {
        query: /^select .* from `operation_records`/,
        rows: [
          operationRecord(
            "send-1",
            "job_work_send",
            sendRow({
              rows: [
                {
                  key: "row-1",
                  boxNo: "B-1",
                  lotNo: "L1",
                  denier: "100D",
                  colorId: null,
                  colorLabel: "",
                  bags: "1",
                  cones: "10",
                  grossKg: "100",
                  lessKg: "0",
                },
              ],
              totalGrossKg: 100,
              totalNetKg: 100,
            }),
          ),
          operationRecord("receive-1", "job_work_receive", receive),
        ],
      },
      receiveLookupStep([{ id: "receive-1", data: JSON.stringify(receive) }]),
    ]);
    const result = await readAnalysis(fixture.db, "company", {
      tab: "job_worker",
    });
    expect(result.jobWorkerRows[0]?.lossGainPercent).toBe(-59.149);
    expect(
      result.alerts.find((alert) => alert.kind === "pending_job_work")?.message,
    ).toBe("Process loss 59.1% for L1.");
    fixture.done();
  });

  test("skips corrupt rows in analysis totals and guards challan summary fields", async () => {
    const receive = receiveRow({ date: istDaysAgo(1) });
    const fixture = database([
      {
        query: /^select .* from `operation_records`/,
        rows: [{ dispatched_kg: 30.5 }],
        inspect: (query) => {
          expect(query).toContain("$.date");
          expect(query).toContain("$.rows");
          expect(query).toContain("'UNSIGNED INTEGER'");
          expect(query).toContain("= 'delivery'");
        },
      },
      {
        query: /^select .* from `operation_records`/,
        rows: [],
        inspect: (query) => {
          expect(query).toContain("$.rows");
          expect(query).toContain("'UNSIGNED INTEGER'");
        },
      },
      {
        query: /^select .* from `operation_records`/,
        rows: [
          operationRecord(
            "send-1",
            "job_work_send",
            sendRow({ date: istDaysAgo(2) }),
          ),
          operationRecord("send-corrupt", "job_work_send", {
            id: "send-corrupt",
            date: "2026-12-10",
            totalNetKg: 50,
          }),
          operationRecord("receive-1", "job_work_receive", receive),
          operationRecord("receive-corrupt", "job_work_receive", {
            id: "receive-corrupt",
            date: "2026-12-10",
            totalNetKg: 50,
          }),
        ],
      },
      receiveLookupStep([{ id: "receive-1", data: JSON.stringify(receive) }]),
    ]);
    const result = await readAnalysis(fixture.db, "company", {
      tab: "job_worker",
    });
    expect(result.totals).toEqual({
      sentKg: 20,
      receivedKg: 19,
      pendingKg: 1,
      dispatchedKg: 30.5,
    });
    fixture.done();
  });

  test("raises both over-receipt and process-loss alerts", async () => {
    const receive = receiveRow({
      rows: [
        {
          key: "row-1",
          boxNo: "B-2",
          lotNo: "L1",
          denier: "100D",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "8",
          grossKg: "80",
          baseTareKg: "",
          lessKg: null,
          isReject: false,
          rejectNote: "",
        },
        {
          key: "row-2",
          boxNo: "B-3",
          lotNo: "L1",
          denier: "100D",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "2",
          grossKg: "25",
          baseTareKg: "",
          lessKg: null,
          isReject: true,
          rejectNote: "Damaged",
        },
      ],
      totalGoodKg: 80,
      totalRejectKg: 25,
      totalNetKg: 105,
      totalGrossKg: 105,
      totalCones: 10,
    });
    const fixture = database([
      ...challanSummarySteps(),
      {
        query: /^select .* from `operation_records`/,
        rows: [
          operationRecord(
            "send-1",
            "job_work_send",
            sendRow({
              rows: [
                {
                  key: "row-1",
                  boxNo: "B-1",
                  lotNo: "L1",
                  denier: "100D",
                  colorId: null,
                  colorLabel: "",
                  bags: "1",
                  cones: "10",
                  grossKg: "100",
                  lessKg: "0",
                },
              ],
              totalGrossKg: 100,
              totalNetKg: 100,
            }),
          ),
          operationRecord("receive-1", "job_work_receive", receive),
        ],
      },
      receiveLookupStep([{ id: "receive-1", data: JSON.stringify(receive) }]),
    ]);
    const result = await readAnalysis(fixture.db, "company", {
      tab: "job_worker",
    });
    const balanceAlerts = result.alerts.filter(
      (alert) => alert.kind === "pending_job_work",
    );
    expect(balanceAlerts).toEqual([
      expect.objectContaining({
        message: "Received more than sent for L1 (-5 kg).",
        netKg: 5,
      }),
      expect.objectContaining({
        message: "Process loss 20% for L1.",
        netKg: 20,
      }),
    ]);
    fixture.done();
  });

  test("raises unmatched, reject and loss alerts", async () => {
    const receive = receiveRow({
      sendLinks: [],
      rows: [
        {
          key: "row-1",
          boxNo: "B-2",
          lotNo: "L1",
          denier: "100D",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "5",
          grossKg: "5",
          baseTareKg: "",
          lessKg: null,
          isReject: false,
          rejectNote: "",
        },
      ],
      totalGoodKg: 5,
      totalRejectKg: 2,
      totalNetKg: 7,
      totalGrossKg: 7,
      totalCones: 5,
    });
    const fixture = database([
      ...challanSummarySteps(),
      {
        query: /^select .* from `operation_records`/,
        rows: [
          operationRecord(
            "send-1",
            "job_work_send",
            sendRow({ date: istDaysAgo(30) }),
          ),
          operationRecord("receive-1", "job_work_receive", receive),
        ],
      },
      receiveLookupStep(),
    ]);
    const result = await readAnalysis(fixture.db, "company", {
      tab: "job_worker",
    });
    const kinds = result.alerts.map((alert) => alert.kind);
    expect(kinds).toContain("unmatched_receive");
    expect(kinds).toContain("reject");
    expect(kinds).toContain("pending_job_work");
    expect(
      result.alerts.find((alert) => alert.kind === "pending_job_work")?.message,
    ).toContain("Process loss");
    fixture.done();
  });

  test("reads challan totals and unmatched challans from SQL without loading every challan", async () => {
    const receive = receiveRow({ date: istDaysAgo(1) });
    const fixture = database([
      {
        query: /^select .* from `operation_records`/,
        rows: [{ dispatched_kg: 30.5 }],
        inspect: (query) => {
          expect(query).toContain("$.challanType");
          expect(query).toContain("= 'delivery'");
          expect(query).toContain("json_valid");
        },
      },
      {
        query: /^select .* from `operation_records`/,
        rows: [{ challan_id: "ch-1", challan_no: "DC1-7", total_net_kg: 30.5 }],
        inspect: (query) => {
          expect(query).toContain("$.orderId");
          expect(query).toContain("json_type");
        },
      },
      {
        query: /^select .* from `operation_records`/,
        rows: [
          operationRecord(
            "send-1",
            "job_work_send",
            sendRow({ date: istDaysAgo(2) }),
          ),
          operationRecord("receive-1", "job_work_receive", receive),
        ],
        inspect: (query) => {
          expect(query).toContain("'job_work_send'");
          expect(query).toContain("'job_work_receive'");
          expect(query).not.toContain("'challan'");
        },
      },
      receiveLookupStep([{ id: "receive-1", data: JSON.stringify(receive) }]),
    ]);
    const result = await readAnalysis(fixture.db, "company", {
      tab: "job_worker",
    });
    expect(result.totals.dispatchedKg).toBe(30.5);
    expect(result.alerts).toContainEqual({
      kind: "unmatched_challan",
      refId: "ch-1",
      refNo: "DC1-7",
      message: "Challan DC1-7 has no order link.",
      netKg: 30.5,
    });
    fixture.done();
  });

  test("pushes the job worker filter into SQL while keeping the JavaScript filter authoritative", async () => {
    const fixture = database([
      ...challanSummarySteps(),
      {
        query: /^select .* from `operation_records`/,
        rows: [
          operationRecord(
            "send-1",
            "job_work_send",
            sendRow({ date: istDaysAgo(2) }),
          ),
          operationRecord(
            "send-2",
            "job_work_send",
            sendRow({
              id: "send-2",
              sendNo: "JW1-2",
              jobWorkerId: "worker-2",
              jobWorkerName: "Other Dyers",
              date: istDaysAgo(1),
            }),
          ),
        ],
        inspect: (query) => {
          expect(query).toContain("$.jobWorkerId");
          expect(query).toContain("'worker-1'");
          expect(query).toContain("json_valid");
        },
      },
      receiveLookupStep(),
    ]);
    const result = await readAnalysis(fixture.db, "company", {
      tab: "job_worker",
      jobWorker: "worker-1",
    });
    expect(result.jobWorkerRows).toHaveLength(1);
    expect(result.jobWorkerRows[0]?.jobWorkerId).toBe("worker-1");
    fixture.done();
  });

  test("pushes safe query words into SQL and keeps the exact JavaScript filter", async () => {
    const fixture = database([
      {
        query: /^select .* from `operation_records`/,
        rows: [
          operationRecord(
            "send-1",
            "job_work_send",
            sendRow({ date: istDaysAgo(2) }),
          ),
          operationRecord(
            "send-2",
            "job_work_send",
            sendRow({
              id: "send-2",
              sendNo: "JW1-2",
              date: istDaysAgo(1),
              rows: [
                {
                  key: "row-1",
                  boxNo: "B-1",
                  lotNo: "L2",
                  denier: "100D",
                  colorId: null,
                  colorLabel: "",
                  bags: "1",
                  cones: "10",
                  grossKg: "20",
                  lessKg: "0",
                },
              ],
            }),
          ),
        ],
        inspect: (query) => {
          expect(query).toContain("case when json_valid");
          expect(query).toContain("instr(lower");
          expect(query).toContain("'l1'");
        },
      },
      receiveLookupStep(),
    ]);
    const result = await readAnalysis(fixture.db, "company", {
      tab: "job_worker",
      q: "l1",
    });
    expect(result.jobWorkerRows).toHaveLength(1);
    expect(result.jobWorkerRows[0]?.lotNo).toBe("L1");
    fixture.done();
  });

  test("credits a sibling's earlier receive outside the date filter for days pending", async () => {
    const sendRowWith = (id: string, sendNo: string, date: string) =>
      sendRow({
        id,
        sendNo,
        date,
        totalNetKg: 10,
        totalGrossKg: 10,
        totalCones: 10,
        rows: [
          {
            key: "row-1",
            boxNo: "B-1",
            lotNo: "L1",
            denier: "100D",
            colorId: null,
            colorLabel: "",
            bags: "1",
            cones: "10",
            grossKg: "10",
            lessKg: "0",
          },
        ],
      });
    const receiveWith = (
      id: string,
      receiveNo: string,
      date: string,
      sendIds: string[],
      kg: number,
    ) =>
      receiveRow({
        id,
        receiveNo,
        date,
        sendLinks: sendIds.map((sendId) => ({ sendId })),
        totalGoodKg: kg,
        totalRejectKg: 0,
        totalNetKg: kg,
        totalGrossKg: kg,
        totalCones: kg,
        rows: [
          {
            key: "row-1",
            boxNo: "B-2",
            lotNo: "L1",
            denier: "100D",
            colorId: null,
            colorLabel: "",
            bags: "1",
            cones: String(kg),
            grossKg: String(kg),
            baseTareKg: "",
            lessKg: null,
            isReject: false,
            rejectNote: "",
          },
        ],
      });
    const sendA = sendRowWith("send-a", "JW1-1", istDaysAgo(2));
    const sendB = sendRowWith("send-b", "JW1-2", istDaysAgo(10));
    const recvB = receiveWith("recv-b", "JWR-1", istDaysAgo(9), ["send-b"], 8);
    const recvShared = receiveWith(
      "recv-shared",
      "JWR-2",
      istDaysAgo(1),
      ["send-b", "send-a"],
      10,
    );
    const fixture = database([
      ...challanSummarySteps(),
      {
        query: /^select .* from `operation_records`/,
        rows: [
          operationRecord("send-a", "job_work_send", sendA),
          operationRecord("recv-shared", "job_work_receive", recvShared),
        ],
      },
      receiveLookupStep([
        { id: "recv-shared", data: JSON.stringify(recvShared) },
      ]),
      {
        query: /^select .* from `operation_records`.*`id` in \('send-b'\)/,
        rows: [{ id: "send-b", data: JSON.stringify(sendB) }],
      },
      receiveLookupStep([
        { id: "recv-b", data: JSON.stringify(recvB) },
        { id: "recv-shared", data: JSON.stringify(recvShared) },
      ]),
    ]);
    const result = await readAnalysis(fixture.db, "company", {
      tab: "job_worker",
      first: istDaysAgo(5),
    });
    expect(result.jobWorkerRows[0]?.daysPending).toBe(2);
    fixture.done();
  });

  test("order flow hydrates only SQL-matching orders and skips the separate party read", async () => {
    const order = {
      id: "order-1",
      company_id: "company",
      number: 1,
      date: "2026-12-01",
      due_date: null,
      party_id: "party-1",
      delivery_location_id: null,
      delivery_location_name: null,
      delivery_location_address: null,
      notes: null,
      status: "open",
      status_reason: null,
      status_changed_at: null,
      revision: 1,
      created_by: "user",
      created_at: timestamp,
      updated_at: timestamp,
      deleted_at: null,
      name: "Customer",
    };
    const line = {
      id: "line-1",
      order_id: "order-1",
      position: 0,
      denier: "100D",
      color_id: null,
      job_worker_id: null,
      target_kg: 100,
      target_cones: 10,
      notes: null,
      status: "open",
      status_reason: null,
      status_changed_at: null,
      created_at: timestamp,
      updated_at: timestamp,
      joined_color_id: null,
      joined_color_name: null,
      joined_job_worker_name: null,
    };
    const fixture = database([
      {
        query: /^select .* from `orders`/,
        rows: [order],
        inspect: (query) => {
          expect(query).toContain("left join `parties`");
          expect(query).toContain("instr(lower");
          expect(query).toContain("'customer'");
          expect(query).toContain("exists");
        },
      },
      {
        query: /^select .* from `operation_records`/,
        rows: [],
      },
      {
        query: /^select .* from `order_lines`/,
        rows: [line],
      },
      {
        query: /^select .* from `operation_records`/,
        rows: [],
      },
    ]);
    const result = await readAnalysis(fixture.db, "company", {
      tab: "order_flow",
      q: "customer",
    });
    expect(result.orderFlowRows).toEqual([
      expect.objectContaining({
        orderId: "order-1",
        orderNumber: 1,
        partyName: "Customer",
        orderedKg: 100,
        orderedCones: 10,
      }),
    ]);
    fixture.done();
  });
});
