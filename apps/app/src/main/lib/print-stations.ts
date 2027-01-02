/**
 * Printing on another PC, from the person's side: which PCs are online, what
 * was chosen there last, and sending one job. The PC's own half is
 * `station-print.ts`.
 */
import { queryOptions } from "@tanstack/react-query";
import { core } from "@kataria-syntex/app-core/adapter";
import { api } from "@kataria-syntex/app-core/api";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import {
  defaultSheet,
  sheetsFor,
  type PrintDocument,
  type PrintJobRequest,
  type PrintJobState,
  type PrintJobView,
  type PrintOptions,
  type PrintStation,
  type StationPrinter,
} from "@kataria-syntex/shared/printing-core";
import { desktopBridge, loadOnce } from "./platform";
import { appQueryClient, registerAccountKey } from "./query";

/** This PC is "This device", never a line of its own. */
const ownStation = loadOnce(
  async () => (await desktopBridge()?.getStation())?.id ?? null,
);

export function printStationsQuery(account: string | null) {
  return queryOptions({
    queryKey: ["print-stations", account],
    queryFn: async ({ signal }) => {
      const [{ stations }, own] = await Promise.all([
        api<{ stations: PrintStation[] }>("/print/stations", {
          signal,
          timeoutMs: 8_000,
        }),
        ownStation().catch(() => null),
      ]);
      return stations.filter(({ id }) => id !== own);
    },
    // Who is online changes by the minute, so each opening asks again.
    staleTime: 5_000,
    gcTime: 5 * 60_000,
    retry: false,
  });
}

/** How long a tap on Print in a list waits to hear who is online. */
const ASK_WITHIN_MS = 1_500;

/** The PCs online now, for a menu that did not ask before. Nobody waits for
 *  a slow answer: it then prints on this device, as it would without any PC. */
export async function findPrintStations(): Promise<PrintStation[]> {
  const account = registerAccountKey(useAuth.getState().user);
  if (!account) return [];
  return Promise.race([
    appQueryClient
      .fetchQuery(printStationsQuery(account))
      .catch((): PrintStation[] => []),
    new Promise<PrintStation[]>((resolve) =>
      setTimeout(() => resolve([]), ASK_WITHIN_MS),
    ),
  ]);
}

// ── What was chosen last, on this device ────────────────────────────────────

type Remembered = { printer: string } & Partial<
  Pick<PrintOptions, "sheet" | "twoSided" | "color">
>;
const MEMORY_KEY = "print.stations";
const MEMORY_SIZE = 40;
const memoryKey = (station: string, document: PrintDocument) =>
  `${station}:${document}`;

function readMemory(): Record<string, Remembered> {
  try {
    const saved: unknown = JSON.parse(core().storage.get(MEMORY_KEY) ?? "{}");
    return saved !== null && typeof saved === "object"
      ? (saved as Record<string, Remembered>)
      : {};
  } catch {
    return {};
  }
}

/** Copies and pages belong to one print, so they are not kept. */
export function rememberPrint(
  station: string,
  document: PrintDocument,
  printer: string,
  { sheet, twoSided, color }: PrintOptions,
): void {
  const { [memoryKey(station, document)]: _old, ...others } = readMemory();
  const kept = Object.entries(others).slice(1 - MEMORY_SIZE);
  core().storage.set(
    MEMORY_KEY,
    JSON.stringify({
      ...Object.fromEntries(kept),
      [memoryKey(station, document)]: { printer, sheet, twoSided, color },
    }),
  );
}

/** Where the sheet starts: as last time, else the PC's default printer with the
 *  document's own paper and the printer's own settings. */
export function startingPrinter(
  station: PrintStation,
  document: PrintDocument,
): StationPrinter | undefined {
  const last = readMemory()[memoryKey(station.id, document)];
  return (
    station.printers.find(({ name }) => name === last?.printer) ??
    station.printers.find(({ isDefault }) => isDefault) ??
    station.printers[0]
  );
}

export function startingOptions(
  station: PrintStation,
  document: PrintDocument,
  printer: StationPrinter,
): PrintOptions {
  const last = readMemory()[memoryKey(station.id, document)];
  const same = last?.printer === printer.name ? last : undefined;
  const flag = (now: boolean | null, before: unknown) =>
    now !== null && typeof before === "boolean" ? before : now;
  return {
    copies: 1,
    pages: "",
    sheet:
      same?.sheet && sheetsFor(printer, document).includes(same.sheet)
        ? same.sheet
        : defaultSheet(printer, document),
    twoSided: flag(printer.twoSided, same?.twoSided),
    color: flag(printer.color, same?.color),
  };
}

// ── One job ─────────────────────────────────────────────────────────────────

type JobAnswer = { job: PrintJobView };
const jobPath = (id: string) => `/print/jobs/${encodeURIComponent(id)}`;

/** The id is part of the request, so sending it again never prints twice. */
export const sendPrintJob = (request: PrintJobRequest) =>
  api<JobAnswer>("/print/jobs", { method: "POST", body: request });

/** Answers once the job has left `after`, or as it is after a while. */
export const printJobAfter = (id: string, after: PrintJobState) =>
  api<JobAnswer>(`${jobPath(id)}?after=${after}`);

export const cancelPrintJob = (id: string) =>
  api<JobAnswer>(jobPath(id), { method: "DELETE" });
