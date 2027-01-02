import {
  array,
  boolean,
  discriminatedUnion,
  enum as zodEnum,
  literal,
  strictObject,
  string,
  int,
  uuid,
} from "zod";
import type { infer as ZodInfer } from "zod";
import { operationIdSchema } from "./challan";
import {
  MAX_PRINT_COPIES,
  MAX_STATION_NAME,
  PRINT_DOCUMENTS,
  PRINT_FAILURES,
  SHEET_SIZES,
  parsePages,
  type PrintJobRequest,
  type StationPrinter,
} from "./printing-core";

/** Largest message a PC may send. Thirty printers need about a tenth of it. */
export const MAX_STATION_MESSAGE = 64 * 1024;

const printerName = string().min(1).max(220);
const stationId = uuid().toLowerCase();

const printerSchema = strictObject({
  name: printerName,
  label: string().trim().min(1).max(220),
  isDefault: boolean(),
  sheets: array(zodEnum(SHEET_SIZES)).max(SHEET_SIZES.length).nullable(),
  maxCopies: int().min(1).max(MAX_PRINT_COPIES),
  twoSided: boolean().nullable(),
  color: boolean().nullable(),
}) satisfies { _output: StationPrinter };

const target = {
  company: operationIdSchema,
  kind: zodEnum(["challan", "job_work"]),
  record: operationIdSchema,
  document: zodEnum(PRINT_DOCUMENTS),
};

const job = {
  ...target,
  id: stationId,
  printer: printerName,
  options: strictObject({
    copies: int().min(1).max(MAX_PRINT_COPIES),
    sheet: zodEnum(SHEET_SIZES),
    pages: string()
      .trim()
      .max(60)
      .refine((value) => parsePages(value) !== null),
    twoSided: boolean().nullable(),
    color: boolean().nullable(),
  }),
};

export const printJobRequestSchema = strictObject({
  ...job,
  station: stationId,
}) satisfies { _output: PrintJobRequest };

/** From a PC to the server. */
export const stationMessageSchema = discriminatedUnion("type", [
  /** Sent first on every line, and again when its name or printers change.
   *  `jobs` are those it still holds, so the server knows which are lost. */
  strictObject({
    type: literal("hello"),
    id: stationId,
    name: string().trim().min(1).max(MAX_STATION_NAME),
    version: string().min(1).max(20),
    printers: array(printerSchema).max(40),
    jobs: array(stationId).max(50),
  }),
  /** Asks to print it. Nothing is printed before the server says go. */
  strictObject({ type: literal("take"), job: stationId }),
  strictObject({
    type: literal("result"),
    job: stationId,
    failure: zodEnum(PRINT_FAILURES).nullable(),
  }),
]);
export type StationMessage = ZodInfer<typeof stationMessageSchema>;

/** From the server to a PC. */
export const deskMessageSchema = discriminatedUnion("type", [
  strictObject({ type: literal("ready") }),
  strictObject({ type: literal("job"), job: strictObject(job) }),
  strictObject({ type: literal("go"), job: stationId }),
  /** Cancelled, expired or not this PC's any more: it must not print. */
  strictObject({ type: literal("drop"), job: stationId }),
]);
export type DeskMessage = ZodInfer<typeof deskMessageSchema>;

/** Answered on the line by the server itself, without waking anything. */
export const LINE_PING = "ping";
export const LINE_PONG = "pong";

/** A line the server refuses closes with this and the HTTP status it means. */
export const LINE_REFUSED = 4000;
export const LINE_CLOSED = {
  /** The session, device or person changed. The PC connects again and is
   *  checked as if it were new. */
  checkAgain: 4000,
  /** Another PC already uses this station id. */
  sameStation: 4409,
} as const;
