import { z } from "zod";
import type { HistoryKind, OwnerType } from "./business";

const id = z.string().trim().min(1).max(36);
const text = (max: number) => z.string().trim().max(max).nullable();
const kg = z.number().finite().min(0.001).max(100_000_000);
const count = z.number().int().positive().max(10_000_000);

export const jobSendSchema = z
  .object({
    id: z.uuid().toLowerCase(),
    companyId: id,
    date: z.iso.date(),
    workerId: id,
    sourceBatchId: id,
    material: z.enum(["raw", "soft"]),
    grossKg: kg,
    manualLessKg: z.number().finite().min(0).max(100_000_000).nullable(),
    cones: count.nullable(),
    bags: z.number().int().min(0).max(1_000_000),
    allMaterialMoved: z.boolean().default(false),
    tubeTareId: id.nullable(),
    bagTareId: id.nullable(),
    colorIds: z.array(id.nullable()).min(1).max(200),
    remarks: text(1000),
  })
  .superRefine((value, ctx) => {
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
  });

export type JobSendInput = z.infer<typeof jobSendSchema>;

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
export const jobSourceSchema = z.object({
  id,
  receiptId: id,
  lotNo: z.string().nullable(),
  denier: z.string().nullable(),
  ownerId: id,
  ownerType: z.enum(["company", "party"]),
  ownerName: z.string(),
  availableKg: z.number().finite().nonnegative().nullable(),
  bags: z.number().int().nonnegative().nullable(),
  cones: z.number().int().nonnegative().nullable(),
  date: z.iso.date(),
}) satisfies z.ZodType<JobSource>;

export type JobSendRow = {
  id: string;
  colorId: string | null;
  colorName: string | null;
  cones: number | null;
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

export const jobSendRecordSchema = z.object({
  id,
  companyId: id,
  number: z.string(),
  date: z.iso.date(),
  workerId: id,
  workerName: z.string(),
  workerAddress: z.string().nullable(),
  workerGstin: z.string().nullable(),
  companyName: z.string(),
  companyAddress: z.string().nullable(),
  companyGstin: z.string().nullable(),
  companyPan: z.string().nullable(),
  companyMobile: z.string().nullable(),
  companyTerms: z.string().nullable(),
  ownerId: id,
  ownerType: z.enum(["company", "party"]),
  ownerName: z.string(),
  sourceBatchId: id,
  lotNo: text(40),
  denier: text(60),
  material: z.enum(["raw", "soft"]),
  grossKg: kg,
  lessKg: z.number().nonnegative(),
  netKg: kg,
  allMaterialMoved: z.boolean(),
  bags: z.number().int().nonnegative(),
  cones: count.nullable(),
  capacityCones: count.nullable(),
  alertDays: count.nullable(),
  tubeTare: z
    .object({ name: z.string(), grams: z.number().positive() })
    .nullable(),
  bagTare: z
    .object({ name: z.string(), grams: z.number().positive() })
    .nullable(),
  manualLess: z.boolean(),
  remarks: text(1000),
  byName: z.string(),
  createdAt: z.string(),
  rows: z.array(
    z.object({
      id,
      colorId: id.nullable(),
      colorName: z.string().nullable(),
      cones: count.nullable(),
    }),
  ),
}) satisfies z.ZodType<JobSend>;
export const jobWorkDataSchema = z.object({
  stock: z.array(jobSourceSchema),
  sends: z.array(jobSendRecordSchema),
}) satisfies z.ZodType<JobWorkData>;

export const JOB_SEND_CREATE_SCOPE = "job-work.send.create";
export const jobSendRequestHashSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const jobSendCreateQuerySchema = z.strictObject({
  company: id,
  hash: jobSendRequestHashSchema,
});
export const jobSendCreateProofSchema = z.strictObject({
  status: z.literal("committed"),
  scope: z.literal(JOB_SEND_CREATE_SCOPE),
  companyId: id,
  userId: z.string().min(1).max(64),
  requestHash: jobSendRequestHashSchema,
  send: jobSendRecordSchema,
});
export const jobSendCreateLookupSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("unknown") }),
  z.strictObject({ status: z.literal("conflict") }),
  jobSendCreateProofSchema,
]);

export function roundJobKg(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function jobPendingDays(date: string, today = new Date()): number {
  return Math.max(
    0,
    Math.floor(
      (Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) -
        Date.parse(`${date}T00:00:00Z`)) /
        86_400_000,
    ),
  );
}
