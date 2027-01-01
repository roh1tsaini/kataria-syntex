/**
 * Printing and sharing a finished PDF on each shell, for the shell adapter
 * (`platform.ts`), which loads this module with the first print or share so
 * boot never parses it. Every shell takes the same bytes the viewer shows.
 */
import type {
  HostPdf,
  PdfShareResult,
  PdfShareTarget,
} from "@kataria-syntex/app-core/adapter";
import { capacitorCore, desktopBridge, detectHost, loadOnce } from "./platform";

/** How long a print may take to open before the caller hears that it failed. */
const PRINT_TIMEOUT_MS = 120_000;
/** A browser reads a saved or opened file after the click has returned. */
const RELEASE_AFTER_MS = 60_000;

type DocumentPrintPlugin = {
  printPdf(options: {
    data: string;
    title: string;
    paper: HostPdf["paper"];
  }): Promise<void>;
  sharePdf(options: {
    data: string;
    title: string;
    fileName: string;
  }): Promise<void>;
};

const documentPrint = loadOnce(() =>
  capacitorCore().then(({ registerPlugin }): DocumentPrintPlugin => {
    const plugin = registerPlugin<DocumentPrintPlugin>("DocumentPrint");
    return {
      printPdf: (options) => plugin.printPdf(options),
      sharePdf: (options) => plugin.sharePdf(options),
    };
  }),
);

/** The native bridge carries text only. Read in pieces, because one call with
 *  every byte as an argument overflows the stack. */
export function pdfBase64(bytes: Uint8Array): string {
  let text = "";
  for (let start = 0; start < bytes.length; start += 0x8000)
    text += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  return btoa(text);
}

function pdfUrl(file: HostPdf): string {
  return URL.createObjectURL(
    new Blob([file.bytes], { type: "application/pdf" }),
  );
}

// ── Browser ─────────────────────────────────────────────────────────────────

/** Phone browsers show a framed PDF as a picture, or not at all. */
function printsFramedPdf(): boolean {
  const ios =
    /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  return navigator.pdfViewerEnabled && !ios;
}

function downloadPdf(file: HostPdf): void {
  const url = pdfUrl(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), RELEASE_AFTER_MS);
}

/** Shows the PDF in the browser's own reader, which has Print, or saves it
 *  where the browser opens no new tab. */
function openPdf(file: HostPdf): void {
  const url = pdfUrl(file);
  const tab = window.open(url, "_blank");
  if (!tab) {
    URL.revokeObjectURL(url);
    downloadPdf(file);
    return;
  }
  setTimeout(() => URL.revokeObjectURL(url), RELEASE_AFTER_MS);
}

/** Removes the frame of the last print. The browser's PDF reader gives no
 *  reliable sign that its dialog closed, and a frame removed too early closes
 *  the dialog, so one frame stays until the next print replaces it. */
let releaseLastPrint: (() => void) | null = null;

function printInBrowser(file: HostPdf): Promise<void> {
  if (!printsFramedPdf()) {
    openPdf(file);
    return Promise.resolve();
  }
  releaseLastPrint?.();
  return new Promise<void>((resolve, reject) => {
    const url = pdfUrl(file);
    const frame = document.createElement("iframe");
    frame.title = file.title;
    frame.tabIndex = -1;
    frame.setAttribute("aria-hidden", "true");
    // Hidden by size: a frame that is not rendered prints blank pages.
    Object.assign(frame.style, {
      position: "fixed",
      right: "0",
      bottom: "0",
      width: "0",
      height: "0",
      border: "0",
    });
    const release = () => {
      if (releaseLastPrint === release) releaseLastPrint = null;
      clearTimeout(timer);
      frame.remove();
      URL.revokeObjectURL(url);
    };
    releaseLastPrint = release;
    const timer = setTimeout(() => {
      release();
      reject(new Error("The print dialog did not open. Try again."));
    }, PRINT_TIMEOUT_MS);
    frame.onload = () => {
      clearTimeout(timer);
      try {
        const target = frame.contentWindow;
        if (!target) throw new Error("no_print_frame");
        target.focus();
        target.print();
      } catch {
        // Some browsers keep their PDF reader out of reach of the page.
        release();
        openPdf(file);
      }
      resolve();
    };
    frame.src = url;
    document.body.append(frame);
  });
}

async function shareInBrowser(file: HostPdf): Promise<PdfShareResult> {
  try {
    await navigator.share({
      files: [
        new File([file.bytes], file.fileName, { type: "application/pdf" }),
      ],
      title: file.title,
    });
    return "done";
  } catch (error) {
    // Closing the sheet, or tapping Share twice, is not a failure.
    if (
      error instanceof DOMException &&
      (error.name === "AbortError" || error.name === "InvalidStateError")
    )
      return "cancelled";
    downloadPdf(file);
    return "done";
  }
}

// ── The adapter's calls ─────────────────────────────────────────────────────

export async function printPdfInHost(file: HostPdf): Promise<void> {
  const desktop = desktopBridge();
  if (desktop) {
    const { title, fileName, paper, bytes } = file;
    await desktop.printPdf({ title, fileName, paper, bytes });
    return;
  }
  if (detectHost() === "android") {
    await (
      await documentPrint()
    ).printPdf({
      data: pdfBase64(file.bytes),
      title: file.title,
      paper: file.paper,
    });
    return;
  }
  await printInBrowser(file);
}

export async function sharePdfInHost(
  file: HostPdf,
  target: PdfShareTarget,
): Promise<PdfShareResult> {
  const { title, fileName, paper, bytes } = file;
  const desktop = desktopBridge();
  if (desktop) {
    if (target === "whatsapp") {
      const { queued } = await desktop.shareOnWhatsApp({
        documents: [{ kind: "pdf", title, bytes }],
      });
      return queued > 0 ? "done" : "cancelled";
    }
    return (await desktop.savePdf({ title, fileName, paper, bytes }))
      ? "done"
      : "cancelled";
  }
  if (detectHost() === "android") {
    await (
      await documentPrint()
    ).sharePdf({ data: pdfBase64(bytes), title, fileName });
    return "done";
  }
  if (target === "system") return shareInBrowser(file);
  downloadPdf(file);
  return "done";
}
