import { z } from "zod";
import type { HistoryKind, OwnerType } from "./business";

const id = z.string().trim().min(1).max(36);
const text = (max: number) => z.string().trim().max(max).nullable();
const kg = z.number().finite().min(0.001).max(100_000_000);
const count = z.number().int().positive().max(10_000_000);

export const jobSendSchema = z
  .object({
    id: z.uuid(),
    companyId: id,
    date: z.iso.date(),
    workerId: id,
    sourceBatchId: id,
    material: z.enum(["raw", "soft"]),
    grossKg: kg,
    manualLessKg: z.number().finite().min(0).max(100_000_000).nullable(),
    cones: count.nullable(),
    bags: z.number().int().min(0).max(1_000_000),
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

export const jobReceiptSchema = z
  .object({
    id: z.uuid(),
    companyId: id,
    sendId: id,
    date: z.iso.date(),
    challanNo: text(60),
    rows: z
      .array(
        z.object({
          sendRowId: id,
          full: z.boolean(),
          cones: count.nullable(),
          coveredKg: kg.nullable(),
          returnedKg: kg.nullable(),
          colorId: id.nullable(),
          lotNo: text(40),
        }),
      )
      .min(1)
      .max(200),
  })
  .superRefine((value, ctx) => {
    if (
      new Set(value.rows.map((row) => row.sendRowId)).size !== value.rows.length
    )
      ctx.addIssue({
        code: "custom",
        path: ["rows"],
        message: "Each dye batch can appear only once.",
      });
  });

export type JobSendInput = z.infer<typeof jobSendSchema>;
export type JobReceiptInput = z.infer<typeof jobReceiptSchema>;

export type JobStock = {
  id: string;
  lotNo: string | null;
  denier: string | null;
  ownerId: string;
  ownerType: OwnerType;
  ownerName: string;
  availableKg: number;
  date: string;
};

export type JobSendRow = {
  id: string;
  batchId: string;
  colorId: string | null;
  colorName: string | null;
  cones: number | null;
  kg: number;
  bags: number;
  receivedCones: number;
  coveredKg: number;
};

export type JobReturnRow = {
  sendRowId: string;
  batchId: string;
  cones: number | null;
  coveredKg: number;
  returnedKg: number | null;
  stockKg: number;
  colorId: string | null;
  colorName: string | null;
  lotNo: string | null;
  colorChanged: boolean;
};

export type JobReceipt = {
  id: string;
  date: string;
  challanNo: string | null;
  byName: string;
  rows: JobReturnRow[];
  createdAt: string;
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
  bags: number;
  cones: number | null;
  capacityCones: number | null;
  alertDays: number | null;
  kgBasis: "includes_tubes" | "excludes_tubes" | "unknown";
  tubeTare: { name: string; grams: number } | null;
  bagTare: { name: string; grams: number } | null;
  manualLess: boolean;
  remarks: string | null;
  byName: string;
  createdAt: string;
  rows: JobSendRow[];
  receipts: JobReceipt[];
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

export type JobWorkData = { stock: JobStock[]; sends: JobSend[] };

const returnRowSchema = z.object({
  sendRowId: id,
  batchId: id,
  cones: count.nullable(),
  coveredKg: kg,
  returnedKg: kg.nullable(),
  stockKg: kg,
  colorId: id.nullable(),
  colorName: z.string().nullable(),
  lotNo: text(40),
  colorChanged: z.boolean(),
});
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
  bags: z.number().int().nonnegative(),
  cones: count.nullable(),
  capacityCones: count.nullable(),
  alertDays: count.nullable(),
  kgBasis: z.enum(["includes_tubes", "excludes_tubes", "unknown"]),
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
      batchId: id,
      colorId: id.nullable(),
      colorName: z.string().nullable(),
      cones: count.nullable(),
      kg,
      bags: z.number().int().nonnegative(),
      receivedCones: z.number().int().nonnegative(),
      coveredKg: z.number().nonnegative(),
    }),
  ),
  receipts: z.array(
    z.object({
      id,
      date: z.iso.date(),
      challanNo: text(60),
      byName: z.string(),
      rows: z.array(returnRowSchema),
      createdAt: z.string(),
    }),
  ),
}) satisfies z.ZodType<JobSend>;

export function pendingJobKg(send: JobSend): number {
  return roundJobKg(
    send.rows.reduce((sum, row) => sum + row.kg - row.coveredKg, 0),
  );
}

export function pendingJobCones(row: JobSendRow): number | null {
  return row.cones === null ? null : row.cones - row.receivedCones;
}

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
