import { WORKER_SEND_COMPLETE_SCOPE } from "./worker-send-balance-core";
export * from "./worker-send-balance-core";
import { boolean, number, strictObject, string, uuid } from "zod";
import type { output as ZodOutput } from "zod";
import { workerBalanceResultSchema } from "./worker-balance";

const id = string().trim().min(1).max(36).toLowerCase();
const safeCount = number().int().safe().min(0);

function isCanonicalTimestamp(value: string): boolean {
  const date = new Date(value);
  const time = date.getTime();
  return Number.isSafeInteger(time) && date.toISOString() === value;
}

const canonicalTimestamp = string().refine(
  isCanonicalTimestamp,
  "Expected a canonical UTC ISO timestamp.",
);

/** Current worker-send quantities and the explicit physical-completion state. */
export const workerSendBalanceRecordSchema = strictObject({
  sendId: id,
  revision: safeCount,
  quantities: workerBalanceResultSchema,
  coneBalance: strictObject({
    comparable: boolean(),
    pendingCones: safeCount.nullable(),
  }).refine(
    ({ comparable, pendingCones }) => comparable === (pendingCones !== null),
    "Comparable cone balances need a count; unknown balances do not.",
  ),
  physicalCompleteAt: canonicalTimestamp.nullable(),
  closedAt: canonicalTimestamp.nullable(),
});
export type WorkerSendBalanceRecord = ZodOutput<
  typeof workerSendBalanceRecordSchema
>;

export const workerSendCompleteSchema = strictObject({
  companyId: id,
  sendId: id,
  expectedRevision: number().int().safe().min(1),
});
export type WorkerSendCompleteInput = ZodOutput<
  typeof workerSendCompleteSchema
>;

export const workerSendCompleteResultSchema = strictObject({
  operationId: uuid(),
  balance: workerSendBalanceRecordSchema,
});
export type WorkerSendCompleteResult = ZodOutput<
  typeof workerSendCompleteResultSchema
>;
