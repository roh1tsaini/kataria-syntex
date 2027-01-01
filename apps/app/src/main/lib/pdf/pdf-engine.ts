import {
  getDocument,
  PDFWorker,
  RenderingCancelledException,
  TextLayer,
  VerbosityLevel,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import { STANDARD_FONTS } from "./pdf-fonts";
import { PX_PER_POINT, type PdfSize } from "./pdf-layout";

/**
 * The PDF reader (pdf.js), behind the few calls the viewer needs. This module is
 * big, so only `loadPdfEngine` imports it, never a page.
 *
 * The legacy build: the plain one needs JavaScript newer than the WebView on
 * many phones. Nothing here evaluates code, uses WebAssembly or reads anything
 * but the app's own files.
 */

type Reader = { worker: PDFWorker; lost: Promise<never> };

let reader: Reader | null = null;

/** One worker for the whole session. One that fails is replaced on next use. */
function pdfReader(): Reader {
  if (reader) return reader;
  const port = new Worker(new URL("./pdf-worker.ts", import.meta.url), {
    type: "module",
    name: "pdf-reader",
  });
  const lost = new Promise<never>((_, reject) => {
    port.addEventListener("error", () => {
      if (reader === started) reader = null;
      port.terminate();
      reject(new Error("The PDF reader could not start."));
    });
  });
  lost.catch(() => undefined);
  const started: Reader = {
    worker: PDFWorker.create({ port, verbosity: VerbosityLevel.ERRORS }),
    lost,
  };
  reader = started;
  return started;
}

/** Starts the worker, so the first PDF does not wait for it. */
export async function warmPdfEngine(): Promise<void> {
  const { worker, lost } = pdfReader();
  await Promise.race([worker.promise, lost]);
}

/** Hands the reader a standard font by its hashed address. */
class BundledFonts {
  async fetch({ filename }: { kind: string; filename: string }) {
    const url = STANDARD_FONTS[filename];
    if (!url) throw new Error(`No bundled font file ${filename}`);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Font ${filename} did not load`);
    return new Uint8Array(await response.arrayBuffer());
  }
}

type DrawJob = { urgent: () => boolean; run: () => Promise<void> };

/** One page is drawn at a time, a page in view before its neighbour. */
const waiting: DrawJob[] = [];
let drawing = false;

async function drawNext() {
  if (drawing) return;
  drawing = true;
  while (waiting.length) {
    const next = waiting.findIndex((job) => job.urgent());
    const [job] = waiting.splice(Math.max(0, next), 1);
    await job?.run();
  }
  drawing = false;
}

/** Work that can be called off. A cancelled one ends with null, never throws. */
export type PdfWork<T> = { done: Promise<T | null>; cancel: () => void };

export type OpenPdf = {
  pageCount: number;
  /** Every page at the first page's size, until `sizes` has read them all. */
  firstSize: PdfSize;
  sizes: () => Promise<PdfSize[]>;
  /** A finished picture of one page, `size` in real pixels. */
  draw: (
    index: number,
    size: PdfSize,
    urgent: () => boolean,
  ) => PdfWork<HTMLCanvasElement>;
  /** Fills `layer` with the page's words in their places, unseen, for selecting
   *  and copying. `layer` must not be in the document yet: pdf.js measures each
   *  run as it goes, and every one would restyle the whole page. */
  layText: (index: number, layer: HTMLElement) => PdfWork<true>;
  /** The page's words in reading order. */
  words: (index: number) => Promise<string>;
  /** Frees what a page that left the screen still holds. */
  release: (index: number) => void;
  close: () => void;
};

export async function openPdf(
  bytes: Uint8Array<ArrayBuffer>,
): Promise<OpenPdf> {
  const { worker, lost } = pdfReader();
  const loading = getDocument({
    // The worker takes the bytes it is given, and printing needs them too.
    data: bytes.slice(),
    worker,
    BinaryDataFactory: BundledFonts,
    useWorkerFetch: false,
    useSystemFonts: false,
    useWasm: false,
    enableXfa: false,
    verbosity: VerbosityLevel.ERRORS,
  });
  try {
    const document = await Promise.race([loading.promise, lost]);
    const first = pageSize(await document.getPage(1));
    return openDocument(document, first, () => {
      loading.destroy().catch(() => undefined);
    });
  } catch (error) {
    loading.destroy().catch(() => undefined);
    throw error;
  }
}

function pageSize(page: PDFPageProxy): PdfSize {
  const { width, height } = page.getViewport({ scale: PX_PER_POINT });
  return { width, height };
}

function openDocument(
  document: PDFDocumentProxy,
  firstSize: PdfSize,
  destroy: () => void,
): OpenPdf {
  let closed = false;
  const page = (index: number) => document.getPage(index + 1);

  return {
    pageCount: document.numPages,
    firstSize,
    async sizes() {
      const sizes: PdfSize[] = [firstSize];
      for (let index = 1; index < document.numPages && !closed; index += 1)
        sizes.push(pageSize(await page(index)));
      return sizes;
    },
    draw(index, size, urgent) {
      let stop: (() => void) | null = null;
      let cancelled = false;
      const done = new Promise<HTMLCanvasElement | null>((resolve, reject) => {
        waiting.push({
          urgent,
          async run() {
            if (cancelled || closed) return resolve(null);
            const canvas = window.document.createElement("canvas");
            try {
              const sheet = await page(index);
              if (cancelled || closed) return resolve(null);
              const base = sheet.getViewport({ scale: 1 });
              canvas.width = size.width;
              canvas.height = size.height;
              const task = sheet.render({
                canvas,
                viewport: sheet.getViewport({ scale: size.width / base.width }),
              });
              stop = () => task.cancel();
              await task.promise;
              resolve(canvas);
            } catch (error) {
              canvas.width = canvas.height = 0;
              if (
                cancelled ||
                closed ||
                error instanceof RenderingCancelledException
              )
                resolve(null);
              else reject(error);
            }
          },
        });
        void drawNext();
      });
      return {
        done,
        cancel() {
          cancelled = true;
          stop?.();
        },
      };
    },
    layText(index, container) {
      let text: TextLayer | null = null;
      let cancelled = false;
      const lay = async () => {
        try {
          const sheet = await page(index);
          if (cancelled || closed) return null;
          const textContentSource = await sheet.getTextContent();
          if (cancelled || closed) return null;
          text = new TextLayer({
            textContentSource,
            container,
            viewport: sheet.getViewport({ scale: 1 }),
          });
          await text.render();
          return cancelled ? null : (true as const);
        } catch (error) {
          // The picture is on screen either way; only copying goes without.
          if (!cancelled && !closed) console.warn("PDF text", error);
          return null;
        }
      };
      return {
        done: lay(),
        cancel() {
          cancelled = true;
          text?.cancel();
        },
      };
    },
    async words(index) {
      const { items } = await (await page(index)).getTextContent();
      return items
        .map((item) =>
          "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "",
        )
        .join("")
        .trim();
    },
    release(index) {
      if (closed) return;
      page(index).then(
        (sheet) => sheet.cleanup(),
        () => undefined,
      );
    },
    close() {
      closed = true;
      destroy();
    },
  };
}
