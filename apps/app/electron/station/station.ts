/**
 * This PC prints for the phone, the website and other PCs. The app in the tray
 * is the station: it keeps one line to the server, lets the page make each PDF
 * with the person's own sign-in, and prints it without a dialog.
 * Loaded after the window is up (main.ts).
 */
import { app, net, powerMonitor, type BrowserWindow } from "electron";
import { randomUUID } from "node:crypto";
import tls from "node:tls";
import {
  printerTakes,
  PRINT_FAILURES,
  type StationJob,
  type StationPrinter,
} from "@kataria-syntex/shared/printing-core";
import { releaseVersion } from "@kataria-syntex/shared/semver";
import { API_ORIGIN } from "../origin";
import { printPdfSilently } from "../pdf";
import { isPdfBytes, isPdfTitle, type PdfRequest } from "../pdf-file";
import { readToken } from "../session-token";
import { JobFailure, StationJobs } from "./jobs";
import { StationLine } from "./line";
import { printOptionsFor } from "./print-options";
import { FACTS_AGE_MS, readPrinters } from "./printers";
import {
  cleanStationName,
  readStationSettings,
  saveStationSettings,
} from "./settings";

/** What Settings shows about this PC. */
export type StationStatus = {
  id: string;
  hasPrinter: boolean;
  on: boolean;
  name: string;
};
/** The page's answer to a job. */
export type MadePdf = Pick<PdfRequest, "title" | "bytes">;

const MAKE_WITHIN_MS = 60_000;
/** Printers are added and removed while the app runs. This asks the computer
 *  only, and the server hears of it only when something changed. */
const LOOK_AT_PRINTERS_MS = 15 * 60_000;
/** An update waits this long for a print; one never takes longer. */
const REST_WITHIN_MS = 5 * 60_000;
/** Only matters when the restart did not happen. */
const RESUME_AFTER_MS = 2 * 60_000;

let getWindow: () => BrowserWindow | null = () => null;
let printers: StationPrinter[] = [];
/** What the server was last told. */
let told = "";

// ── The PDF, from the page ──────────────────────────────────────────────────

const making = new Map<
  string,
  { resolve: (file: MadePdf) => void; reject: (error: Error) => void }
>();

function makeInPage(job: StationJob): Promise<MadePdf> {
  return new Promise((resolve, reject) => {
    const win = getWindow();
    if (!win || win.isDestroyed()) return reject(new JobFailure("failed"));
    const { webContents } = win;
    const end = () => {
      clearTimeout(timer);
      making.delete(job.id);
      if (making.size === 0 && !webContents.isDestroyed())
        webContents.setBackgroundThrottling(true);
    };
    const timer = setTimeout(() => {
      end();
      reject(new JobFailure("failed"));
    }, MAKE_WITHIN_MS);
    making.set(job.id, {
      resolve: (file) => {
        end();
        resolve(file);
      },
      reject: (error) => {
        end();
        reject(error);
      },
    });
    // In the tray the page's timers run once a minute, and a long label file
    // rests on them between sheets.
    webContents.setBackgroundThrottling(false);
    webContents.send("kc:station:job", job);
  });
}

/** `kc:station:made`, from the trusted page only. */
export function pageMade(id: unknown, answer: unknown): void {
  const waiting = typeof id === "string" ? making.get(id) : undefined;
  if (!waiting || answer === null || typeof answer !== "object") return;
  const { title, bytes, failure } = answer as Record<string, unknown>;
  if (isPdfTitle(title) && isPdfBytes(bytes))
    return waiting.resolve({ title, bytes });
  waiting.reject(
    new JobFailure(
      PRINT_FAILURES.find((known) => known === failure) ?? "failed",
    ),
  );
}

// ── Jobs and the line ───────────────────────────────────────────────────────

const jobs = new StationJobs<MadePdf>({
  send: (message) => line.send(message),
  make: makeInPage,
  now: () => Date.now(),
  async print(job, file) {
    const printer = (await lookAtPrinters(Infinity)).find(
      ({ name }) => name === job.printer,
    );
    if (!printer || !printerTakes(printer, job.document, job.options)) {
      // "Choose again" must not offer the same printer once more.
      followQuietly();
      throw new JobFailure("printer_missing");
    }
    try {
      await printPdfSilently(file, printOptionsFor(job, printer));
    } catch {
      throw new JobFailure("printer_failed");
    }
  },
});

let trusting = false;
/** An antivirus that checks secure traffic signs it with its own certificate.
 *  Windows and the page trust that one, so this line does too. */
function trustWhatTheSystemTrusts(): void {
  if (trusting) return;
  trusting = true;
  try {
    tls.setDefaultCACertificates([
      ...tls.getCACertificates("default"),
      ...tls.getCACertificates("system"),
    ]);
  } catch {
    // The built-in certificates stay, which is enough for most PCs.
  }
}

const line = new StationLine({
  async connect(events) {
    const token = await readToken();
    if (!token) return null;
    trustWhatTheSystemTrusts();
    const socket = new WebSocket(
      `${API_ORIGIN.replace(/^http/, "ws")}/api/print/line`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          "X-App-Version": releaseVersion(app.getVersion()),
        },
        // Node takes headers here; the browser's type knows only protocols.
      } as unknown as string[],
    );
    socket.addEventListener("open", events.open);
    socket.addEventListener("message", ({ data }) => {
      if (typeof data === "string") events.message(data);
    });
    socket.addEventListener("close", ({ code }) => events.close(code));
    // A close always follows; without a listener Node would end the app.
    socket.addEventListener("error", () => undefined);
    return socket;
  },
  online: () => net.isOnline(),
  opened: () => void introduce(true),
  message(message) {
    if (message.type === "ready") jobs.lineReady();
    else if (message.type === "job") jobs.offer(message.job);
    else if (message.type === "go") jobs.go(message.job);
    else jobs.drop(message.job);
  },
  lost: () => jobs.lineLost(),
  sameStation: () => void saveStationSettings({ id: randomUUID() }),
  setTimer: (run, delay) => setTimeout(run, delay),
  clearTimer: (timer) => clearTimeout(timer as NodeJS.Timeout),
  now: () => Date.now(),
  random: () => Math.random(),
});

/** Names this PC and its printers on a new line, or after a change. */
async function introduce(always = false): Promise<void> {
  const { id, name } = await readStationSettings();
  const facts = JSON.stringify([id, name, printers]);
  if (!always && facts === told) return;
  if (
    line.send({
      type: "hello",
      id,
      name,
      version: releaseVersion(app.getVersion()),
      printers,
      jobs: jobs.held(),
    })
  )
    told = facts;
}

async function lookAtPrinters(maxAge: number): Promise<StationPrinter[]> {
  const win = getWindow();
  if (!win || win.isDestroyed()) return printers;
  try {
    printers = await readPrinters(win.webContents, maxAge);
  } catch {
    // The list read before is still the best there is.
  }
  return printers;
}

/** Opens or closes the line to match the switch and the printers. */
async function follow(maxAge = FACTS_AGE_MS): Promise<StationStatus> {
  await lookAtPrinters(maxAge);
  // Read last: the printers can take half a minute, and the switch may have
  // been turned in between.
  const { id, on, name } = await readStationSettings();
  const hasPrinter = printers.length > 0;
  if (on && hasPrinter) {
    line.start();
    await introduce();
  } else line.stop();
  return { id, hasPrinter, on, name };
}

const followQuietly = () =>
  void follow().catch((error: unknown) =>
    console.error("print_station_failed", error),
  );

// ── What main.ts calls ──────────────────────────────────────────────────────

export function startStation(window: () => BrowserWindow | null): void {
  getWindow = window;
  followQuietly();
  setInterval(followQuietly, LOOK_AT_PRINTERS_MS);
  // Asleep it cannot print, so it leaves the list at once.
  powerMonitor.on("suspend", () => line.stop());
  powerMonitor.on("resume", followQuietly);
  powerMonitor.on("unlock-screen", () => line.check());
}

/** Someone signed in or out. */
export const stationSignInChanged = (): void => line.again();

export const stationIsBusy = (): boolean => jobs.busy;

/** Answers with what is known; the abilities are read again behind it. */
export async function stationStatus(): Promise<StationStatus> {
  const status = await follow();
  void follow(0).catch(() => undefined);
  return status;
}

export async function setStation(raw: unknown): Promise<StationStatus> {
  if (raw !== null && typeof raw === "object") {
    const { on, name } = raw as Record<string, unknown>;
    const cleaned = cleanStationName(name);
    await saveStationSettings({
      ...(typeof on === "boolean" ? { on } : {}),
      ...(cleaned ? { name: cleaned } : {}),
    });
  }
  return follow();
}

/** Before an update restarts the app: nothing new, and the running one ends. */
export async function restStation(): Promise<void> {
  await Promise.race([
    jobs.rest(),
    new Promise((resolve) => setTimeout(resolve, REST_WITHIN_MS)),
  ]);
  line.stop();
  setTimeout(() => {
    jobs.resume();
    followQuietly();
  }, RESUME_AFTER_MS);
}

/** Quitting: the PC leaves the list now, not half a minute later. */
export const closeStation = (): void => line.stop();
