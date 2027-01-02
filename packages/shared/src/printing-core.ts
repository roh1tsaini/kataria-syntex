/**
 * Printing on another PC: what a PC reports about its printers, what a person
 * asks for, and the states a job goes through. Free of Zod, so a page can use
 * it; the schemas are in `printing.ts`.
 */

/** What a saved challan can be printed as. */
export const PRINT_DOCUMENTS = [
  "challan",
  "challan_3",
  "branded",
  "plain",
] as const;
export type PrintDocument = (typeof PRINT_DOCUMENTS)[number];

/** Paper sizes offered, in millimetres, upright. Smaller paper than A5 would
 *  make a challan unreadable, so it is never offered. */
export const SHEETS = {
  a5: { label: "A5", width: 148, height: 210 },
  b5: { label: "B5", width: 182, height: 257 },
  a4: { label: "A4", width: 210, height: 297 },
  letter: { label: "Letter", width: 215.9, height: 279.4 },
  legal: { label: "Legal", width: 215.9, height: 355.6 },
  b4: { label: "B4", width: 257, height: 364 },
  a3: { label: "A3", width: 297, height: 420 },
} as const;
export type SheetSize = keyof typeof SHEETS;
export const SHEET_SIZES = Object.keys(SHEETS) as [SheetSize, ...SheetSize[]];

/** The paper a document is made for. */
export const DOCUMENT_SHEETS: Record<
  PrintDocument,
  { size: SheetSize; landscape: boolean }
> = {
  challan: { size: "a5", landscape: true },
  challan_3: { size: "a5", landscape: true },
  branded: { size: "a4", landscape: false },
  plain: { size: "a4", landscape: false },
};

export const MAX_PRINT_COPIES = 99;
export const MAX_STATION_NAME = 40;

/** One printer entry of a PC, with only what that PC could read about it. */
export type StationPrinter = {
  /** The name the computer knows it by. */
  name: string;
  label: string;
  isDefault: boolean;
  /** Null when its paper sizes could not be read. */
  sheets: SheetSize[] | null;
  maxCopies: number;
  /** How the entry is set now; null when it cannot, or could not be read. */
  twoSided: boolean | null;
  color: boolean | null;
};

export type PrintStation = {
  id: string;
  name: string;
  printers: StationPrinter[];
};

export type PrintOptions = {
  copies: number;
  sheet: SheetSize;
  /** Such as `1-3, 5`. Empty means every page. */
  pages: string;
  /** Null leaves the printer's own setting alone. */
  twoSided: boolean | null;
  color: boolean | null;
};

/** Which record, and as what. */
export type PrintTarget = {
  company: string;
  kind: "challan" | "job_work";
  record: string;
  document: PrintDocument;
};

export type PrintJobRequest = PrintTarget & {
  /** Made once by the sender, so a repeated send is the same job. */
  id: string;
  station: string;
  printer: string;
  options: PrintOptions;
};

/** What the PC is told: the request without its own address. */
export type StationJob = Omit<PrintJobRequest, "station">;

export const PRINT_FAILURES = [
  "signed_out",
  "no_access",
  "not_found",
  "pages",
  "printer_missing",
  "printer_failed",
  "too_late",
  "failed",
] as const;
export type PrintFailure = (typeof PRINT_FAILURES)[number];

/**
 * `sent` waits for the PC, `printing` was taken by it. The rest are final.
 * `unknown`: the PC took the job and its line dropped, so nobody can say.
 */
export type PrintJobState =
  "sent" | "printing" | "done" | "failed" | "expired" | "cancelled" | "unknown";

export type PrintJobView = {
  id: string;
  state: PrintJobState;
  /** Only with `failed`. */
  reason: PrintFailure | null;
};

export const isPrintJobOver = (state: PrintJobState) =>
  state !== "sent" && state !== "printing";

export type PageRange = { from: number; to: number };

/**
 * Reads `1-3, 5` into ranges, first page 1. An empty text is every page (an
 * empty list). Null when it is not a range, or names a page past `count`.
 */
export function parsePages(text: string, count?: number): PageRange[] | null {
  if (!text.trim()) return [];
  const ranges: PageRange[] = [];
  for (const part of text.split(",")) {
    const match = /^\s*(\d{1,3})\s*(?:-\s*(\d{1,3})\s*)?$/.exec(part);
    if (!match) return null;
    const from = Number(match[1]);
    const to = Number(match[2] ?? match[1]);
    if (from < 1 || to < from || (count !== undefined && to > count))
      return null;
    ranges.push({ from, to });
  }
  return ranges;
}

/** Sizes this printer can take for the document. One that could not be read
 *  gets only the document's own. */
export function sheetsFor(
  printer: Pick<StationPrinter, "sheets">,
  document: PrintDocument,
): SheetSize[] {
  const own = DOCUMENT_SHEETS[document].size;
  return printer.sheets?.length ? printer.sheets : [own];
}

/** The document's own paper where the printer has it, else the smallest sheet
 *  it fits on, else the largest there is. */
export function defaultSheet(
  printer: Pick<StationPrinter, "sheets">,
  document: PrintDocument,
): SheetSize {
  const sheets = sheetsFor(printer, document);
  const own = DOCUMENT_SHEETS[document].size;
  if (sheets.includes(own)) return own;
  const bySize = SHEET_SIZES.filter((size) => sheets.includes(size));
  return (
    bySize.find((size) => placeOnSheet(document, size).scale === 1) ??
    bySize.at(-1) ??
    own
  );
}

/**
 * How a document sits on a sheet: never enlarged, shrunk only when it does not
 * fit, and turned the way that keeps it largest. An A5 challan takes the top
 * half of an upright A4 sheet at its real size.
 */
export function placeOnSheet(
  document: PrintDocument,
  sheet: SheetSize,
): { scale: number; landscape: boolean } {
  const { size, landscape } = DOCUMENT_SHEETS[document];
  if (size === sheet) return { scale: 1, landscape };
  const own = SHEETS[size];
  const width = landscape ? own.height : own.width;
  const height = landscape ? own.width : own.height;
  const { width: short, height: long } = SHEETS[sheet];
  const upright = Math.min(1, short / width, long / height);
  const turned = Math.min(1, long / width, short / height);
  return turned > upright
    ? { scale: turned, landscape: true }
    : { scale: upright, landscape: false };
}

/** Whether the printer can do all that was asked. Checked where the job is
 *  sent from, by the server and by the PC. */
export function printerTakes(
  printer: StationPrinter,
  document: PrintDocument,
  options: PrintOptions,
): boolean {
  return (
    options.copies >= 1 &&
    options.copies <= printer.maxCopies &&
    sheetsFor(printer, document).includes(options.sheet) &&
    (options.twoSided === null || printer.twoSided !== null) &&
    (options.color === null || printer.color !== null) &&
    parsePages(options.pages) !== null
  );
}
