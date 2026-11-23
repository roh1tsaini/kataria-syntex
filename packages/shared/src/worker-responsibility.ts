import { WORKER_RESPONSIBILITY_SCOPE } from "./worker-responsibility-core";
export * from "./worker-responsibility-core";
import { z } from "zod";
import {
  missingCaseStateSchema,
  missingQuantitySchema,
} from "./worker-missing";
import { workerSendBalanceRecordSchema } from "./worker-send-balance";
import { stockOperationReferenceSchema } from "./stock-operation";

const id = z.string().trim().min(1).max(36).toLowerCase();
const revision = z.number().int().safe().min(1);
const notes = z.string().trim().max(1000).nullable();
const base = {
  companyId: id,
  sendId: id,
  expectedBalanceRevision: z.number().int().safe().min(0),
  notes,
};
const change = {
  ...base,
  caseId: z.uuid().toLowerCase(),
  expectedCaseRevision: revision,
  quantity: z.union([missingQuantitySchema, z.literal("all")]),
};
export const workerResponsibilityActionSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...base,
    kind: z.literal("declare"),
    caseId: z.uuid().toLowerCase(),
    date: z.iso.date(),
    quantity: missingQuantitySchema,
    coneRelation: z.enum(["same", "changed", "unknown"]),
  }),
  z.strictObject({ ...change, kind: z.literal("settle") }),
  z.strictObject({ ...change, kind: z.literal("reopen") }),
  z.strictObject({ ...base, kind: z.literal("physical_complete") }),
  z.strictObject({ ...base, kind: z.literal("reopen_send") }),
]);
export type WorkerResponsibilityAction = z.output<
  typeof workerResponsibilityActionSchema
>;
export const workerMissingCaseSchema = z.strictObject({
  id: z.uuid().toLowerCase(),
  companyId: id,
  workerId: id,
  sendId: id,
  date: z.iso.date(),
  ownerId: id,
  ownerType: z.enum(["company", "party"]),
  coneRelation: z.enum(["same", "changed", "unknown"]),
  state: missingCaseStateSchema,
  notes,
  revision,
  createdBy: id,
  updatedBy: id,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type WorkerMissingCase = z.output<typeof workerMissingCaseSchema>;

export const workerResponsibilityResultSchema = z.strictObject({
  operationId: z.uuid().toLowerCase(),
  eventId: z.uuid().toLowerCase(),
  action: workerResponsibilityActionSchema,
  case: workerMissingCaseSchema.nullable(),
  balance: workerSendBalanceRecordSchema,
});
export type WorkerResponsibilityResult = z.output<
  typeof workerResponsibilityResultSchema
>;
export const workerResponsibilityPageSchema = z.strictObject({
  cases: z.array(workerMissingCaseSchema).max(50),
  nextId: z.uuid().nullable(),
  hasOpenCases: z.boolean(),
  balance: workerSendBalanceRecordSchema,
});
export const workerResponsibilityEventSchema = z.strictObject({
  id: z.uuid().toLowerCase(),
  companyId: id,
  sendId: id,
  caseId: z.uuid().nullable(),
  userId: id,
  at: z.iso.datetime(),
  data: z.strictObject({
    kind: z.enum([
      "declare",
      "settle",
      "reopen",
      "physical_complete",
      "reopen_send",
    ]),
    reference: stockOperationReferenceSchema,
    action: workerResponsibilityActionSchema,
    payloadHash: z.string().regex(/^[a-f0-9]{64}$/),
    notes,
    before: workerMissingCaseSchema.nullable(),
    after: workerMissingCaseSchema.nullable(),
    beforeBalance: workerSendBalanceRecordSchema,
    balance: workerSendBalanceRecordSchema,
  }),
});
export type WorkerResponsibilityEvent = z.output<
  typeof workerResponsibilityEventSchema
>;
export const workerResponsibilityHistorySchema = z.strictObject({
  events: z.array(workerResponsibilityEventSchema).max(50),
  next: z
    .strictObject({ at: z.iso.datetime(), id: z.uuid().toLowerCase() })
    .nullable(),
});
