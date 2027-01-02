/**
 * Printing and saving a finished PDF. The bytes stay in memory: the hidden
 * print window reads them from a handler in this process, so nothing is left
 * on disk, and that window's session answers every other address itself, so it
 * can never reach the network.
 */
import {
  app,
  BrowserWindow,
  dialog,
  session,
  type SaveDialogOptions,
  type Session,
  type WebContents,
  type WebContentsPrintOptions,
} from "electron";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import type { PdfRequest } from "./pdf-file";

/** In memory only: no `persist:` prefix. */
const PRINT_PARTITION = "pdf-print";
const PRINT_ORIGIN = "https://print.invalid";
/** A driver that takes the job and never answers must not hold the window. */
const PRINT_TIMEOUT_MS = 120_000;
/** A challan is ready in well under a second. */
const READY_TIMEOUT_MS = 20_000;
/** Wait for a reader that does not say how many pages it holds. */
const SETTLE_MS = 1_500;
/** Zero while the reader is still opening the file. */
const PAGE_COUNT_EXPRESSION =
  'document.querySelector("pdf-viewer")?.docLength_ ?? null';

/** PDFs waiting in an open print window, by path. */
const waiting = new Map<string, PdfRequest["bytes"]>();
let printSession: Session | null = null;

function sessionForPrinting(): Session {
  if (printSession) return printSession;
  const created = session.fromPartition(PRINT_PARTITION);
  created.protocol.handle("https", (request) => {
    const bytes = request.url.startsWith(`${PRINT_ORIGIN}/`)
      ? waiting.get(new URL(request.url).pathname)
      : undefined;
    return bytes
      ? new Response(bytes, {
          headers: {
            "Content-Type": "application/pdf",
            "Content-Length": String(bytes.byteLength),
            "Cache-Control": "no-store",
          },
        })
      : new Response(null, { status: 404 });
  });
  created.setPermissionRequestHandler((_contents, _permission, done) =>
    done(false),
  );
  created.setPermissionCheckHandler(() => false);
  printSession = created;
  return created;
}

/**
 * Waits until Chromium's PDF reader holds every page. The window's own load
 * ends as soon as the reader starts, and a print sent then comes out as one
 * blank sheet. The reader draws the PDF in a frame of its own and names its
 * page count; a reader that stops naming it gets a fixed moment instead.
 */
async function pdfIsReady(contents: WebContents, target: string) {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  let drawnSince: number | null = null;
  while (Date.now() < deadline && !contents.isDestroyed()) {
    const main = contents.mainFrame;
    const inner = main.framesInSubtree.filter((frame) => frame !== main);
    if (inner.some((frame) => frame.url === target)) {
      drawnSince ??= Date.now();
      const reader = inner.find((frame) =>
        frame.url.startsWith("chrome-extension:"),
      );
      const pages: unknown = await reader
        ?.executeJavaScript(PAGE_COUNT_EXPRESSION)
        .catch(() => null);
      if (typeof pages === "number" && pages > 0) return;
      if (typeof pages !== "number" && Date.now() - drawnSince > SETTLE_MS)
        return;
    }
    await wait(50);
  }
  throw new Error("Could not prepare the PDF. Try again.");
}

/** Opens the PDF in a hidden window, sends it to `options`, and settles with
 *  Chromium's answer. The window's title is the PDF's own: it names the job in
 *  the printer's queue. */
async function printFrom(
  { title, bytes }: Pick<PdfRequest, "title" | "bytes">,
  options: WebContentsPrintOptions,
): Promise<{ success: boolean; reason: string }> {
  const path = `/${randomUUID()}.pdf`;
  const target = PRINT_ORIGIN + path;
  waiting.set(path, bytes);
  const printWindow = new BrowserWindow({
    show: false,
    title,
    webPreferences: {
      session: sessionForPrinting(),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // Chromium's own PDF reader is a plugin; it is what prints the pages.
      plugins: true,
    },
  });
  const contents = printWindow.webContents;
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  // The window may show its own PDF and nothing else. The one intended
  // address is allowed explicitly so the guard is attached before the load.
  const guard = (event: { url: string; preventDefault: () => void }) => {
    if (event.url !== target) event.preventDefault();
  };
  contents.on("will-navigate", guard);
  contents.on("will-redirect", guard);
  try {
    await contents.loadURL(target);
    await pdfIsReady(contents, target);
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("The printer did not respond. Try again.")),
        PRINT_TIMEOUT_MS,
      );
      contents.print(
        {
          printBackground: true,
          // The PDF carries its own margins. Without any, Chromium also prints
          // it at its real size; with its default ones a silent print shrinks.
          margins: { marginType: "none" },
          ...options,
        },
        (success, reason) => {
          clearTimeout(timer);
          resolve({ success, reason });
        },
      );
    });
  } finally {
    waiting.delete(path);
    if (!printWindow.isDestroyed()) printWindow.destroy();
  }
}

/** Opens the system print dialog for the PDF and settles when it closes. */
export async function printPdf({
  title,
  paper,
  bytes,
}: PdfRequest): Promise<void> {
  const { success, reason } = await printFrom(
    { title, bytes },
    {
      silent: false,
      pageSize: paper.startsWith("a4") ? "A4" : "A5",
      landscape: paper.endsWith("landscape"),
    },
  );
  if (!success && !reason.toLowerCase().includes("cancel"))
    throw new Error("Could not print. Check the printer and try again.");
}

/**
 * Prints without a dialog, for a job sent from another device. What is not set
 * here, such as the tray or the quality, stays as the printer entry has it.
 * Settles once the printer's queue has taken it.
 */
export async function printPdfSilently(
  file: Pick<PdfRequest, "title" | "bytes">,
  options: WebContentsPrintOptions & { deviceName: string },
): Promise<void> {
  const { success, reason } = await printFrom(file, {
    ...options,
    silent: true,
  });
  if (!success) throw new Error(reason || "print_failed");
}

/** The folder chosen last, so a day's challans land together. */
let lastFolder: string | null = null;

/** Asks where to keep the PDF. False when the person closes the dialog. */
export async function savePdf(
  owner: BrowserWindow | null,
  { title, fileName, bytes }: PdfRequest,
): Promise<boolean> {
  const options: SaveDialogOptions = {
    title: `Save ${title}`,
    defaultPath: join(lastFolder ?? app.getPath("downloads"), fileName),
    filters: [{ name: "PDF", extensions: ["pdf"] }],
  };
  const { canceled, filePath } = await (owner
    ? dialog.showSaveDialog(owner, options)
    : dialog.showSaveDialog(options));
  if (canceled || !filePath) return false;
  try {
    await writeFile(filePath, bytes);
  } catch {
    throw new Error("Could not save the PDF. Choose another folder.");
  }
  lastFolder = dirname(filePath);
  return true;
}
