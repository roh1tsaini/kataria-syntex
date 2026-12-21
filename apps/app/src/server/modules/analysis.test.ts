import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import {
  challanRecordSchema,
  jobWorkReceiveRecordSchema,
  jobWorkSendRecordSchema,
  packingRecordSchema,
} from "@kataria-syntex/shared/packing-challan";
import { readAnalysis } from "./analysis";

type Row = Record<string, string | number | null>;
type Step = { query: RegExp; rows?: Row[] };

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
          types: fields.map((name) => ({ name, type: "VARCHAR" })),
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

function packingRow(overrides: Record<string, unknown> = {}) {
  return packingRecordSchema.parse({
    companyId: "company",
    date: "2026-12-10",
    lotNo: "L1",
    colorId: null,
    colorLabel: "",
    denier: "100D",
    tubeTareId: null,
    tubeTareLabel: "None (0 g)",
    tubeGrams: 0,
    boxTareId: null,
    boxTareLabel: "None (0 g)",
    boxGrams: 0,
    remarks: "",
    boxes: [
      {
        key: "box-1",
        boxNo: "B-1",
        unit: "kg",
        gross: "20",
        cones: "10",
        manualLess: false,
        less: "",
        isReject: false,
        rejectNote: "",
        batchId: "batch-1",
      },
    ],
    id: "pack-1",
    revision: 1,
    updatedAt: timestamp,
    totalBoxes: 1,
    rejectBoxes: 0,
    totalCones: 10,
    totalGrossKg: 20,
    totalLessKg: 0,
    totalNetKg: 20,
    ...overrides,
  });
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
        sourceBatchId: null,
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
        unit: "kg",
        boxNo: "B-2",
        lotNo: "L1",
        denier: "100D",
        colorId: null,
        colorLabel: "",
        bags: "1",
        cones: "9",
        gross: "19",
        manualLess: false,
        less: "",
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

function challanRow() {
  return challanRecordSchema.parse({
    companyId: "company",
    challanType: "delivery",
    seriesCode: "DC1",
    customHeading: "",
    date: "2026-12-17",
    partyId: "party-1",
    partyName: "Customer",
    deliveryLocationId: null,
    deliveryLocationLabel: "",
    remarks: "",
    rows: [
      {
        key: "row-1",
        sourceBatchId: "batch-1",
        boxNo: "B-1",
        lotNo: "L1",
        denier: "100D",
        colorId: null,
        colorLabel: "",
        bags: "1",
        cones: "5",
        grossKg: "8",
        lessKg: "0",
      },
    ],
    id: "challan-1",
    revision: 1,
    updatedAt: timestamp,
    challanNo: "DC1-1",
    reason: "",
    totalRows: 1,
    totalBags: 1,
    totalCones: 5,
    totalGrossKg: 8,
    totalLessKg: 0,
    totalNetKg: 8,
  });
}

function operationRecord(id: string, kind: string, data: unknown): Row {
  return { id, kind, date: "2026-12-10", data: JSON.stringify(data) };
}

describe("readAnalysis", () => {
  test("balances sent versus received per worker, lot, denier and shade", async () => {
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
            "receive-1",
            "job_work_receive",
            receiveRow({ date: istDaysAgo(1) }),
          ),
        ],
      },
      {
        query: /^select .* from `job_workers`/,
        rows: [{ party_id: "worker-1", alert_days: 5 }],
      },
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
      packedKg: 0,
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
        unit: "kg",
        boxNo: "B-2",
        lotNo: "L1",
        denier: "100D",
        colorId: null,
        colorLabel: "",
        bags: "1",
        cones: "9",
        gross: String(goodKg),
        manualLess: false,
        less: "",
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
                gross: String(rejectKg),
                isReject: true,
                rejectNote: "Damaged",
              },
            ]
          : []),
      ];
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
              "receive-1",
              "job_work_receive",
              receiveRow({
                date: istDaysAgo(1),
                rows,
                totalGoodKg: goodKg,
                totalRejectKg: rejectKg,
                totalNetKg: goodKg + rejectKg,
                totalGrossKg: goodKg + rejectKg,
                totalCones: rejectKg > 0 ? 18 : 9,
              }),
            ),
          ],
        },
        { query: /^select .* from `job_workers`/, rows: [] },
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

  test("raises both over-receipt and process-loss alerts", async () => {
    const fixture = database([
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
                  sourceBatchId: null,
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
          operationRecord(
            "receive-1",
            "job_work_receive",
            receiveRow({
              rows: [
                {
                  key: "row-1",
                  unit: "kg",
                  boxNo: "B-2",
                  lotNo: "L1",
                  denier: "100D",
                  colorId: null,
                  colorLabel: "",
                  bags: "1",
                  cones: "8",
                  gross: "80",
                  manualLess: false,
                  less: "",
                  isReject: false,
                  rejectNote: "",
                },
                {
                  key: "row-2",
                  unit: "kg",
                  boxNo: "B-3",
                  lotNo: "L1",
                  denier: "100D",
                  colorId: null,
                  colorLabel: "",
                  bags: "1",
                  cones: "2",
                  gross: "25",
                  manualLess: false,
                  less: "",
                  isReject: true,
                  rejectNote: "Damaged",
                },
              ],
              totalGoodKg: 80,
              totalRejectKg: 25,
              totalNetKg: 105,
              totalGrossKg: 105,
              totalCones: 10,
            }),
          ),
        ],
      },
      { query: /^select .* from `job_workers`/, rows: [] },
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

  test("raises unmatched, reject, overdue and loss alerts", async () => {
    const fixture = database([
      {
        query: /^select .* from `operation_records`/,
        rows: [
          operationRecord(
            "send-1",
            "job_work_send",
            sendRow({ date: istDaysAgo(30) }),
          ),
          operationRecord(
            "receive-1",
            "job_work_receive",
            receiveRow({
              sendLinks: [],
              rows: [
                {
                  key: "row-1",
                  unit: "kg",
                  boxNo: "B-2",
                  lotNo: "L1",
                  denier: "100D",
                  colorId: null,
                  colorLabel: "",
                  bags: "1",
                  cones: "5",
                  gross: "5",
                  manualLess: false,
                  less: "",
                  isReject: false,
                  rejectNote: "",
                },
              ],
              totalGoodKg: 5,
              totalRejectKg: 2,
              totalNetKg: 7,
              totalGrossKg: 7,
              totalCones: 5,
            }),
          ),
        ],
      },
      { query: /^select .* from `job_workers`/, rows: [] },
    ]);
    const result = await readAnalysis(fixture.db, "company", {
      tab: "job_worker",
    });
    const kinds = result.alerts.map((alert) => alert.kind);
    expect(kinds).toContain("unmatched_receive");
    expect(kinds).toContain("overdue_job_work");
    expect(kinds).toContain("reject");
    expect(kinds).toContain("pending_job_work");
    expect(
      result.alerts.find((alert) => alert.kind === "pending_job_work")?.message,
    ).toContain("Process loss");
    fixture.done();
  });

  test("ignores custom challans and excludes reject boxes from packed totals", async () => {
    const packing = packingRow({
      boxes: [
        {
          key: "box-1",
          boxNo: "B-1",
          unit: "kg",
          gross: "20",
          cones: "10",
          manualLess: false,
          less: "",
          isReject: false,
          rejectNote: "",
          batchId: "batch-1",
        },
        {
          key: "box-2",
          boxNo: "B-2",
          unit: "kg",
          gross: "5",
          cones: "2",
          manualLess: false,
          less: "",
          isReject: true,
          rejectNote: "Off shade",
          batchId: "batch-2",
        },
      ],
      totalBoxes: 2,
      rejectBoxes: 1,
      rejectNetKg: 5,
      // Stale stored totals that still include the reject box: Analysis must
      // read the good boxes only.
      totalCones: 12,
      totalGrossKg: 25,
      totalLessKg: 0,
      totalNetKg: 25,
    });
    const customChallan = challanRecordSchema.parse({
      companyId: "company",
      challanType: "custom",
      seriesCode: "CH1",
      customHeading: "Gate pass",
      date: "2026-12-17",
      partyId: "party-1",
      partyName: "Customer",
      deliveryLocationId: null,
      deliveryLocationLabel: "",
      remarks: "",
      rows: [
        {
          key: "row-1",
          sourceBatchId: null,
          boxNo: "",
          lotNo: "L1",
          denier: "100D",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "5",
          grossKg: "50",
          lessKg: "0",
        },
      ],
      id: "challan-custom",
      revision: 1,
      updatedAt: timestamp,
      challanNo: "CH1-1",
      reason: "",
      totalRows: 1,
      totalBags: 1,
      totalCones: 5,
      totalGrossKg: 50,
      totalLessKg: 0,
      totalNetKg: 50,
    });
    const fixture = database([
      {
        query: /^select .* from `operation_records`/,
        rows: [
          operationRecord("pack-1", "packing", packing),
          operationRecord("challan-custom", "challan", customChallan),
        ],
      },
      { query: /^select .* from `batches`/, rows: [] },
    ]);
    const result = await readAnalysis(fixture.db, "company", {
      tab: "packing_godown",
    });
    expect(result.totals.packedKg).toBe(20);
    expect(result.totals.dispatchedKg).toBe(0);
    expect(result.packingRows).toEqual([
      {
        key: "L1|100D|",
        lotNo: "L1",
        denier: "100D",
        colorId: null,
        colorLabel: "",
        receivedKg: 0,
        packedKg: 20,
        dispatchedKg: 0,
        readyBoxes: 0,
        readyKg: 0,
      },
    ]);
    expect(
      result.alerts.some((alert) => alert.kind === "unmatched_challan"),
    ).toBe(false);
    fixture.done();
  });

  test("matches received, packed, dispatched and ready boxes per stock group", async () => {
    const fixture = database([
      {
        query: /^select .* from `operation_records`/,
        rows: [
          operationRecord("pack-1", "packing", packingRow()),
          operationRecord("challan-1", "challan", challanRow()),
          operationRecord(
            "receive-1",
            "job_work_receive",
            receiveRow({
              rows: [
                {
                  key: "row-1",
                  unit: "kg",
                  boxNo: "B-2",
                  lotNo: "L1",
                  denier: "100D",
                  colorId: null,
                  colorLabel: "",
                  bags: "1",
                  cones: "5",
                  gross: "10",
                  manualLess: false,
                  less: "",
                  isReject: false,
                  rejectNote: "",
                },
              ],
              totalGoodKg: 10,
              totalNetKg: 10,
              totalGrossKg: 10,
              totalCones: 5,
            }),
          ),
        ],
      },
      {
        query: /^select .* from `batches`/,
        rows: [
          {
            lot_no: "L1",
            denier: "100D",
            color_id: null,
            name: "",
            ready_boxes: 2,
            ready_kg: 12,
          },
        ],
      },
    ]);
    const result = await readAnalysis(fixture.db, "company", {
      tab: "packing_godown",
    });
    expect(result.packingRows).toEqual([
      {
        key: "L1|100D|",
        lotNo: "L1",
        denier: "100D",
        colorId: null,
        colorLabel: "",
        receivedKg: 10,
        packedKg: 20,
        dispatchedKg: 8,
        readyBoxes: 2,
        readyKg: 12,
      },
    ]);
    expect(result.jobWorkerRows).toEqual([]);
    expect(result.alerts.map((alert) => alert.kind)).toContain(
      "unmatched_packing",
    );
    fixture.done();
  });
});
