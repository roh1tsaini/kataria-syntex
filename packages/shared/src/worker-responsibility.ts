import { WORKER_RESPONSIBILITY_SCOPE } from "./worker-responsibility-core";
export * from "./worker-responsibility-core";
import {
  array,
  boolean,
  discriminatedUnion,
  iso,
  literal,
  number,
  strictObject,
  string,
  union,
  uuid,
  enum as zEnum,
} from "zod";
import type { output as ZodOutput } from "zod";
import {
  missingCaseStateSchema,
  missingQuantitySchema,
} from "./worker-missing";
import { workerSendBalanceRecordSchema } from "./worker-send-balance";
import { stockOperationReferenceSchema } from "./stock-operation";

const id = string().trim().min(1).max(36).toLowerCase();
const revision = number().int().safe().min(1);
const notes = string().trim().max(1000).nullable();
const base = {
  companyId: id,
  sendId: id,
  expectedBalanceRevision: number().int().safe().min(0),
  notes,
};
const change = {
  ...base,
  caseId: uuid().toLowerCase(),
  expectedCaseRevision: revision,
  quantity: union([missingQuantitySchema, literal("all")]),
};
export const workerResponsibilityActionSchema = discriminatedUnion("kind", [
  strictObject({
    ...base,
    kind: literal("declare"),
    caseId: uuid().toLowerCase(),
    date: iso.date(),
    quantity: missingQuantitySchema,
    coneRelation: zEnum(["same", "changed", "unknown"]),
  }),
  strictObject({ ...change, kind: literal("settle") }),
  strictObject({ ...change, kind: literal("reopen") }),
  strictObject({ ...base, kind: literal("physical_complete") }),
  strictObject({ ...base, kind: literal("reopen_send") }),
]);
export type WorkerResponsibilityAction = ZodOutput<
  typeof workerResponsibilityActionSchema
>;
export const workerMissingCaseSchema = strictObject({
  id: uuid().toLowerCase(),
  companyId: id,
  workerId: id,
  sendId: id,
  date: iso.date(),
  ownerId: id,
  ownerType: zEnum(["company", "party"]),
  coneRelation: zEnum(["same", "changed", "unknown"]),
  state: missingCaseStateSchema,
  notes,
  revision,
  createdBy: id,
  updatedBy: id,
  createdAt: iso.datetime(),
  updatedAt: iso.datetime(),
});
export type WorkerMissingCase = ZodOutput<typeof workerMissingCaseSchema>;

export const workerResponsibilityResultSchema = strictObject({
  operationId: uuid().toLowerCase(),
  eventId: uuid().toLowerCase(),
  action: workerResponsibilityActionSchema,
  case: workerMissingCaseSchema.nullable(),
  balance: workerSendBalanceRecordSchema,
});
export type WorkerResponsibilityResult = ZodOutput<
  typeof workerResponsibilityResultSchema
>;
export const workerResponsibilityPageSchema = strictObject({
  cases: array(workerMissingCaseSchema).max(50),
  nextId: uuid().nullable(),
  hasOpenCases: boolean(),
  balance: workerSendBalanceRecordSchema,
});
export const workerResponsibilityEventSchema = strictObject({
  id: uuid().toLowerCase(),
  companyId: id,
  sendId: id,
  caseId: uuid().nullable(),
  userId: id,
  at: iso.datetime(),
  data: strictObject({
    kind: zEnum([
      "declare",
      "settle",
      "reopen",
      "physical_complete",
      "reopen_send",
    ]),
    reference: stockOperationReferenceSchema,
    action: workerResponsibilityActionSchema,
    payloadHash: string().regex(/^[a-f0-9]{64}$/),
    notes,
    before: workerMissingCaseSchema.nullable(),
    after: workerMissingCaseSchema.nullable(),
    beforeBalance: workerSendBalanceRecordSchema,
    balance: workerSendBalanceRecordSchema,
  }),
});
export type WorkerResponsibilityEvent = ZodOutput<
  typeof workerResponsibilityEventSchema
>;
export const workerResponsibilityHistorySchema = strictObject({
  events: array(workerResponsibilityEventSchema).max(50),
  next: strictObject({
    at: iso.datetime(),
    id: uuid().toLowerCase(),
  }).nullable(),
});
