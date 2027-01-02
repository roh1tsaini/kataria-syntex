import { PDFDocument, PrintScaling } from "@cantoo/pdf-lib";
import {
  DOCUMENT_SHEETS,
  parsePages,
  placeOnSheet,
  SHEETS,
  type PrintDocument,
  type PrintOptions,
} from "@kataria-syntex/shared/printing-core";

const POINTS = 72 / 25.4;

/**
 * The PDF as another PC prints it: only the chosen pages, and on another paper
 * size each page placed at the top, in the middle, at its real size or smaller.
 * The printer then has nothing left to scale. Null when a chosen page is not in
 * the file. Untouched when nothing was asked.
 */
export async function arrangePdf(
  bytes: Uint8Array<ArrayBuffer>,
  document: PrintDocument,
  { sheet, pages }: Pick<PrintOptions, "sheet" | "pages">,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const sameSheet = DOCUMENT_SHEETS[document].size === sheet;
  if (sameSheet && !pages.trim()) return bytes;
  const source = await PDFDocument.load(bytes, { updateMetadata: false });
  const count = source.getPageCount();
  const ranges = parsePages(pages, count);
  if (!ranges) return null;
  const chosen = ranges.length
    ? ranges.flatMap(({ from, to }) =>
        Array.from({ length: to - from + 1 }, (_, index) => from - 1 + index),
      )
    : source.getPageIndices();

  const made = await PDFDocument.create({ updateMetadata: false });
  if (sameSheet)
    for (const page of await made.copyPages(source, chosen)) made.addPage(page);
  else {
    const { scale, landscape } = placeOnSheet(document, sheet);
    const { width: short, height: long } = SHEETS[sheet];
    const width = (landscape ? long : short) * POINTS;
    const height = (landscape ? short : long) * POINTS;
    for (const page of await made.embedPdf(source, chosen)) {
      const size = page.scale(scale);
      made.addPage([width, height]).drawPage(page, {
        x: (width - size.width) / 2,
        y: height - size.height,
        ...size,
      });
    }
  }
  // Only the title, which names the job in the printer's queue.
  const title = source.getTitle();
  if (title) made.setTitle(title, { showInWindowTitleBar: true });
  made.catalog
    .getOrCreateViewerPreferences()
    .setPrintScaling(PrintScaling.None);
  return new Uint8Array(await made.save());
}
