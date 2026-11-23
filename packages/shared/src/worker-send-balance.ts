import { WORKER_SEND_COMPLETE_SCOPE } from "./worker-send-balance-core";
export * from "./worker-send-balance-core";
import { z } from "zod";
import { workerBalanceResultSchema } from "./worker-balance";

const id = z.string().trim().min(1).max(36).toLowerCase();
const safeCount = z.number().int().safe().min(0);

function isCanonicalTimestamp(value: string): boolean {
  const date = new Date(value);
  const time = date.getTime();
  return Number.isSafeInteger(time) && date.toISOString() === value;
}

const canonicalTimestamp = z
  .string()
  .refine(isCanonicalTimestamp, "Expected a canonical UTC ISO timestamp.");

/** Current worker-send quantities and the explicit physical-completion state. */
export const workerSendBalanceRecordSchema = z.strictObject({
  sendId: id,
  revision: safeCount,
  quantities: workerBalanceResultSchema,
  coneBalance: z
    .strictObject({
      comparable: z.boolean(),
      pendingCones: safeCount.nullable(),
    })
    .refine(
      ({ comparable, pendingCones }) => comparable === (pendingCones !== null),
      "Comparable cone balances need a count; unknown balances do not.",
    ),
  physicalCompleteAt: canonicalTimestamp.nullable(),
  closedAt: canonicalTimestamp.nullable(),
});
export type WorkerSendBalanceRecord = z.output<
  typeof workerSendBalanceRecordSchema
>;

export const workerSendCompleteSchema = z.strictObject({
  companyId: id,
  sendId: id,
  expectedRevision: z.number().int().safe().min(1),
});
export type WorkerSendCompleteInput = z.output<typeof workerSendCompleteSchema>;

export const workerSendCompleteResultSchema = z.strictObject({
  operationId: z.uuid(),
  balance: workerSendBalanceRecordSchema,
});
export type WorkerSendCompleteResult = z.output<
  typeof workerSendCompleteResultSchema
>;
