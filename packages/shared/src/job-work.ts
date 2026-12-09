import { JOB_SEND_CREATE_SCOPE } from "./job-work-core";
export * from "./job-work-core";
import {
  array,
  boolean,
  discriminatedUnion,
  iso,
  literal,
  number,
  object,
  record,
  strictObject,
  string,
  union,
  uuid,
  enum as zEnum,
  null as zNull,
} from "zod";
import type { infer as ZodInfer, output as ZodOutput, ZodType } from "zod";
import type { HistoryKind, OwnerType } from "./business";
import { workerSendBalanceRecordSchema } from "./worker-send-balance";

const id = string().trim().min(1).max(36);
const text = (max: number) => string().trim().max(max).nullable();

// Weighed kg stops at whole grams (three decimals), the same limit the raw
// receipt and worker-arrival inputs enforce: a finer value is rejected here
// instead of being silently rounded when the send is stored.
function hasGramPrecision(value: number): boolean {
  const grams = value * 1000;
  return (
    Math.abs(grams - Math.round(grams)) <=
    Number.EPSILON * Math.max(1, Math.abs(grams)) * 4
  );
}
const kg = number()
  .finite()
  .min(0.001)
  .max(100_000_000)
  .refine(hasGramPrecision, "Use no more than three decimal places.");
const nonNegativeKg = number()
  .finite()
  .min(0)
  .max(100_000_000)
  .refine(hasGramPrecision, "Use no more than three decimal places.");
const count = number().int().positive().max(10_000_000);

export const jobSendColorPlanInputSchema = object({
  colorId: id.nullable(),
  plannedKg: kg.nullable().default(null),
  deliveryPartyId: id.nullable().default(null),
  brokerId: id.nullable().default(null),
});
export type JobSendColorPlanInput = ZodOutput<
  typeof jobSendColorPlanInputSchema
>;

export const jobSendSchema = object({
  id: uuid().toLowerCase(),
  companyId: id,
  date: iso.date(),
  workerId: id,
  sourceBatchId: id,
  material: zEnum(["raw", "soft"]),
  grossKg: kg,
  manualLessKg: nonNegativeKg.nullable(),
  allowanceKg: nonNegativeKg.nullable().optional(),
  cones: count.nullable(),
  bags: number().int().min(0).max(1_000_000),
  allMaterialMoved: boolean().default(false),
  tubeTareId: id.nullable(),
  bagTareId: id.nullable(),
  colorIds: array(id.nullable()).min(1).max(200),
  colorPlans: array(jobSendColorPlanInputSchema).min(1).max(200).optional(),
  remarks: text(1000),
}).superRefine((value, ctx) => {
  if (value.material === "soft" && value.cones === null)
    ctx.addIssue({
      code: "custom",
      path: ["cones"],
      message: "Enter the soft-yarn cone count.",
    });
  if (value.material === "raw" && value.cones !== null)
    ctx.addIssue({
      code: "custom",
      path: ["cones"],
      message: "Raw yarn uses kg until soft cones are known.",
    });
  if (value.colorPlans && value.colorPlans.length !== value.colorIds.length)
    ctx.addIssue({
      code: "custom",
      path: ["colorPlans"],
      message: "Planned color entries must match planned color groups.",
    });
  if (
    value.colorPlans &&
    value.colorPlans.some(
      (plan, index) => plan.colorId !== value.colorIds[index],
    )
  )
    ctx.addIssue({
      code: "custom",
      path: ["colorPlans"],
      message: "Planned color entries must match the chosen colors.",
    });
});

export type JobSendInput = ZodInfer<typeof jobSendSchema>;

export type JobSource = {
  id: string;
  /** The receipt and stock batch have separate identifiers. */
  receiptId: string;
  lotNo: string | null;
  denier: string | null;
  ownerId: string;
  ownerType: OwnerType;
  ownerName: string;
  /** Null means the source total is unknown, not zero available. */
  availableKg: number | null;
  /** Receipt counts only; remaining counts are not inferred from kg sends. */
  bags: number | null;
  cones: number | null;
  date: string;
};
export type JobStock = JobSource;
export const jobSourceSchema = object({
  id,
  receiptId: id,
  lotNo: string().nullable(),
  denier: string().nullable(),
  ownerId: id,
  ownerType: zEnum(["company", "party"]),
  ownerName: string(),
  availableKg: number().finite().nonnegative().nullable(),
  bags: number().int().nonnegative().nullable(),
  cones: number().int().nonnegative().nullable(),
  date: iso.date(),
}) satisfies ZodType<JobSource>;

type JobSendRow = {
  id: string;
  colorId: string | null;
  colorName: string | null;
  cones: number | null;
  plannedKg?: number | null;
  deliveryPartyId?: string | null;
  deliveryPartyName?: string | null;
  brokerId?: string | null;
  brokerName?: string | null;
};

export type JobSend = {
  id: string;
  companyId: string;
  number: string;
  date: string;
  workerId: string;
  workerName: string;
  workerAddress: string | null;
  workerGstin: string | null;
  companyName: string;
  companyAddress: string | null;
  companyGstin: string | null;
  companyPan: string | null;
  companyMobile: string | null;
  companyTerms: string | null;
  ownerId: string;
  ownerType: OwnerType;
  ownerName: string;
  sourceBatchId: string;
  lotNo: string | null;
  denier: string | null;
  material: "raw" | "soft";
  grossKg: number;
  lessKg: number;
  netKg: number;
  allowanceKg?: number | null;
  allMaterialMoved: boolean;
  bags: number;
  cones: number | null;
  capacityCones: number | null;
  alertDays: number | null;
  tubeTare: { name: string; grams: number } | null;
  bagTare: { name: string; grams: number } | null;
  manualLess: boolean;
  remarks: string | null;
  byName: string;
  createdAt: string;
  rows: JobSendRow[];
};

export type JobVersion = {
  version: number;
  kind: HistoryKind;
  byName: string;
  at: string;
  data: JobSend;
  /** Undefined is a legacy gap; null is the explicit creation/empty state. */
  before?: JobSend | null;
};

export type JobWorkData = { stock: JobSource[]; sends: JobSend[] };

/** Matches the immutable request hash stored with an issued send. */
export async function jobSendRequestHash(input: JobSendInput): Promise<string> {
  const normalized = jobSendSchema.parse(input);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(normalized)),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export const jobSendRecordSchema = object({
  id,
  companyId: id,
  number: string(),
  date: iso.date(),
  workerId: id,
  workerName: string(),
  workerAddress: string().nullable(),
  workerGstin: string().nullable(),
  companyName: string(),
  companyAddress: string().nullable(),
  companyGstin: string().nullable(),
  companyPan: string().nullable(),
  companyMobile: string().nullable(),
  companyTerms: string().nullable(),
  ownerId: id,
  ownerType: zEnum(["company", "party"]),
  ownerName: string(),
  sourceBatchId: id,
  lotNo: text(40),
  denier: text(60),
  material: zEnum(["raw", "soft"]),
  grossKg: kg,
  lessKg: number().nonnegative(),
  netKg: kg,
  allowanceKg: number().nonnegative().nullable().optional(),
  allMaterialMoved: boolean(),
  bags: number().int().nonnegative(),
  cones: count.nullable(),
  capacityCones: count.nullable(),
  alertDays: count.nullable(),
  tubeTare: object({ name: string(), grams: number().positive() }).nullable(),
  bagTare: object({ name: string(), grams: number().positive() }).nullable(),
  manualLess: boolean(),
  remarks: text(1000),
  byName: string(),
  createdAt: string(),
  rows: array(
    object({
      id,
      colorId: id.nullable(),
      colorName: string().nullable(),
      cones: count.nullable(),
      plannedKg: kg.nullable().optional(),
      deliveryPartyId: id.nullable().optional(),
      deliveryPartyName: string().nullable().optional(),
      brokerId: id.nullable().optional(),
      brokerName: string().nullable().optional(),
    }),
  ),
}) satisfies ZodType<JobSend>;
export const jobWorkDataSchema = object({
  stock: array(jobSourceSchema),
  sends: array(jobSendRecordSchema),
}) satisfies ZodType<JobWorkData>;

export const jobSendSortKeySchema = zEnum(["date", "workerName", "pendingKg"]);
export type JobSendSortKey = ZodOutput<typeof jobSendSortKeySchema>;

export const jobSendStatusFilterSchema = zEnum(["all", "pending", "completed"]);
export type JobSendStatusFilter = ZodOutput<typeof jobSendStatusFilterSchema>;

export const jobSendCursorSchema = object({
  scope: string().length(43),
  id,
  date: iso.date(),
  createdAt: string().min(1).max(30),
  value: union([string().max(200), number(), zNull()]).optional(),
  edge: zEnum(["next", "prev"]).optional(),
});
export type JobSendCursor = ZodOutput<typeof jobSendCursorSchema>;

export const jobSendListCriteriaSchema = object({
  company: id,
  q: string().trim().max(1000).optional(),
  workerId: id.optional(),
  status: jobSendStatusFilterSchema.default("all"),
  sort: jobSendSortKeySchema.default("date"),
  direction: zEnum(["asc", "desc"]).default("desc"),
});
export type JobSendListCriteria = ZodOutput<typeof jobSendListCriteriaSchema>;

export const jobSendsSummarySchema = object({
  count: number().int().nonnegative(),
  total: number().int().nonnegative(),
  openCount: number().int().nonnegative(),
  closedCount: number().int().nonnegative(),
  knownPendingKg: number().nonnegative(),
  unweighedPending: number().int().nonnegative(),
  openWorkers: number().int().nonnegative(),
  hasAvailableStock: boolean(),
});

export const jobSendsPageSchema = object({
  sends: array(jobSendRecordSchema),
  // One balance per send on this page, resolved by the server so the
  // register needs one request per page instead of a page plus balances.
  balances: record(string(), workerSendBalanceRecordSchema),
  summary: jobSendsSummarySchema,
  workers: array(object({ id, name: string() })).optional(),
  nextCursor: jobSendCursorSchema.nullable(),
  prevCursor: jobSendCursorSchema.nullable(),
});
export type JobSendsPage = ZodOutput<typeof jobSendsPageSchema>;

const jobSendRequestHashSchema = string().regex(/^[a-f0-9]{64}$/);
export const jobSendCreateQuerySchema = strictObject({
  company: id,
  hash: jobSendRequestHashSchema,
});
export const jobSendCreateProofSchema = strictObject({
  status: literal("committed"),
  scope: literal(JOB_SEND_CREATE_SCOPE),
  companyId: id,
  userId: string().min(1).max(64),
  requestHash: jobSendRequestHashSchema,
  send: jobSendRecordSchema,
});
export const jobSendCreateLookupSchema = discriminatedUnion("status", [
  strictObject({ status: literal("unknown") }),
  strictObject({ status: literal("conflict") }),
  jobSendCreateProofSchema,
]);
