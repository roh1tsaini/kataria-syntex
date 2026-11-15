import { describe, expect, test } from "bun:test";
import { resolveWorkerBalance } from "./worker-balance";
import {
  WORKER_SEND_COMPLETE_SCOPE,
  workerSendBalanceRecordSchema,
  workerSendCompleteResultSchema,
  workerSendCompleteSchema,
} from "./worker-send-balance";

const quantities = resolveWorkerBalance({
  sentNetKg: 100,
  receivedKnownNetKg: 98,
  unknownReturnCount: 0,
  settledMissingKnownNetKg: 0,
  unknownMissingSettlementCount: 0,
  closed: true,
});

const balance = {
  sendId: "send-a",
  revision: 2,
  quantities,
  coneBalance: { comparable: true, pendingCones: 0 },
  physicalCompleteAt: "2026-11-08T12:00:00.000Z",
  closedAt: "2026-11-08T12:00:00.000Z",
};

describe("worker send balance contracts", () => {
  test("accepts a closed physical balance with canonical timestamps", () => {
    expect(workerSendBalanceRecordSchema.parse(balance)).toEqual(balance);
    expect(quantities).toMatchObject({
      pendingKg: 0,
      varianceKg: -2,
      closed: true,
    });
  });

  test("requires complete, strict balance data and safe revisions", () => {
    expect(
      workerSendBalanceRecordSchema.safeParse({ ...balance, extra: true })
        .success,
    ).toBe(false);
    expect(
      workerSendBalanceRecordSchema.safeParse({
        ...balance,
        revision: Number.MAX_SAFE_INTEGER + 1,
      }).success,
    ).toBe(false);
    expect(
      workerSendBalanceRecordSchema.safeParse({
        ...balance,
        closedAt: "2026-11-08T12:00:00Z",
      }).success,
    ).toBe(false);
    expect(
      workerSendBalanceRecordSchema.safeParse({
        ...balance,
        coneBalance: { comparable: false, pendingCones: 2 },
      }).success,
    ).toBe(false);
  });

  test("validates completion input and operation result", () => {
    expect(
      workerSendCompleteSchema.parse({
        companyId: "company",
        sendId: "send-a",
        expectedRevision: 1,
      }),
    ).toEqual({
      companyId: "company",
      sendId: "send-a",
      expectedRevision: 1,
    });
    expect(
      workerSendCompleteSchema.safeParse({
        companyId: "company",
        sendId: "send-a",
        expectedRevision: 0,
      }).success,
    ).toBe(false);
    expect(
      workerSendCompleteResultSchema.safeParse({
        operationId: crypto.randomUUID(),
        balance,
      }).success,
    ).toBe(true);
    expect(WORKER_SEND_COMPLETE_SCOPE).toBe("worker.send.complete");
  });
});
