import type { PrintPaper } from "@kataria-syntex/shared/print-paper";

/** A rectangle of a page, as shares of its width and height from the top left. */
export type PdfRegion = {
  left: number;
  top: number;
  width: number;
  height: number;
};

/** One finished PDF. Viewing, printing and sharing all use these same bytes. */
export type PdfFile = {
  /** What people read, such as "Delivery Challan DC1-2". */
  title: string;
  /** The saved or sent file's name, ending in `.pdf`. */
  fileName: string;
  paper: PrintPaper;
  bytes: Uint8Array<ArrayBuffer>;
  /** The part of the first page a phone opens on; the whole width when unset. */
  phoneFocus?: PdfRegion;
};

/** A challan's sheet, known before the PDF is made, so its place can wait for
 *  it. The Original fills the left half, which is what a phone opens on. */
export const CHALLAN_SHEET: Required<Pick<PdfFile, "paper" | "phoneFocus">> = {
  paper: "a5-landscape",
  phoneFocus: { left: 0, top: 0, width: 0.5, height: 1 },
};
