import { array, boolean, literal, number, object, string, union } from "zod";
import type { SharedChallan } from "@kataria-syntex/shared/shared-documents";

type ChallanResult =
  { status: "ready"; challan: SharedChallan } | { status: "unavailable" };

const nullableText = string().nullable();
const printFirmSchema = object({
  name: string(),
  address: string(),
  mobile: string(),
  gstin: string(),
  pan: string(),
  terms: string(),
});
const printPartySchema = object({
  name: string(),
  address: string(),
  mobile: string(),
  gstin: string(),
  printName: boolean(),
});
const deliveryRowSchema = object({
  boxNo: string(),
  bags: number().nullable(),
  cheese: number().nullable(),
  grossKg: number(),
  lessKg: number(),
  netKg: number(),
  denier: string(),
  color: string(),
  lotNo: string(),
});
const deliveryChallanSchema = object({
  kind: literal("challan"),
  title: string(),
  number: string(),
  date: string(),
  financialYear: string(),
  firm: printFirmSchema,
  party: printPartySchema,
  deliveryAt: object({ name: string(), address: string() }).nullable(),
  vehicleNo: string(),
  driver: string(),
  ewayBillNo: string(),
  hsnCode: string(),
  remarks: string(),
  through: string().optional(),
  ppRrMrNo: string().optional(),
  lrNo: string().optional(),
  broker: string().optional(),
  buyersOrderNo: string().optional(),
  invoiceNo: string().optional(),
  rows: array(deliveryRowSchema),
});
const tareSchema = object({ name: string(), grams: number() });
const jobRowSchema = object({
  cones: number().nullable(),
  colorName: nullableText,
  plannedKg: number().optional(),
  deliveryPartyName: string().optional(),
});
const jobChallanSchema = object({
  kind: literal("job_send").optional(),
  number: string(),
  date: string(),
  companyName: string(),
  companyAddress: nullableText,
  companyGstin: nullableText,
  companyPan: nullableText,
  companyMobile: nullableText,
  companyTerms: nullableText,
  workerName: string(),
  workerAddress: nullableText,
  workerGstin: nullableText,
  ownerName: string(),
  bags: number(),
  cones: number().nullable(),
  grossKg: number(),
  lessKg: number(),
  netKg: number(),
  allowanceKg: number().optional(),
  denier: nullableText,
  lotNo: nullableText,
  tubeTare: tareSchema.nullable(),
  bagTare: tareSchema.nullable(),
  manualLess: boolean(),
  remarks: nullableText,
  byName: string(),
  rows: array(jobRowSchema),
});

/**
 * The app Worker owns the document shape; the viewer validates every field it
 * renders, so a malformed reply fails as a load error instead of rendering
 * half a challan. The shared package carries the types only, so the schema
 * lives beside its one consumer and mirrors the producer field for field.
 */
const sharedChallanSchema = union([deliveryChallanSchema, jobChallanSchema]);

/**
 * One POST per open. The code travels in the request body, never in a URL, so
 * neither the page request nor the API call carries it in a log line.
 */
export async function fetchChallan(code: string): Promise<ChallanResult> {
  const response = await fetch("/api/challan", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code }),
    cache: "no-store",
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });

  if (response.status === 404) return { status: "unavailable" };
  if (!response.ok)
    throw new Error(`Challan request failed with status ${response.status}`);

  const body: unknown = await response.json().catch(() => null);
  const challan =
    typeof body === "object" && body !== null && "challan" in body
      ? body.challan
      : null;
  const parsed = sharedChallanSchema.safeParse(challan);
  if (!parsed.success) throw new Error("Challan response was not readable");

  return { status: "ready", challan: parsed.data };
}
