import { deliveryChallanHtml } from "@kataria-syntex/shared/delivery-challan-html";
import type { SharedChallan } from "@kataria-syntex/shared/shared-documents";

export type SheetSpec = { widthMm: number; heightMm: number; marginMm: number };
export const DELIVERY_SHEET: SheetSpec = {
  widthMm: 210,
  heightMm: 148,
  marginMm: 0,
};

/** Paper the link holder prints on. A5 is the size staff print. */
export type PaperSize = "a5" | "a4";

/** Sheet sizes in millimetres, with the 8 mm print margin of the shared layout. */
export const PAPER: Record<PaperSize, { width: number; height: number }> = {
  a5: { width: 148, height: 210 },
  a4: { width: 210, height: 297 },
};
export const PAPER_MARGIN_MM = 8;

/**
 * On A4 each copy owns half the printable height, so the cut line under the
 * original falls on the middle of the sheet: 8 mm margin plus 140.5 mm.
 */
export const A4_HALF_MM = (PAPER.a4.height - PAPER_MARGIN_MM * 2) / 2;

/**
 * Height each A4 copy's content may take: half the printable height less the
 * 4 mm gap on its side of the cut line and the line itself.
 */
export const A4_COPY_MAX_MM = A4_HALF_MM - 5;

/**
 * A copy taller than its half is drawn smaller, down to this scale, so both
 * copies still share one sheet. Anything longer keeps full size and moves its
 * duplicate to a second sheet rather than printing too small to read.
 */
export const A4_MIN_SCALE = 0.8;

/** A4 scale that fits a copy whose content is `naturalMm` tall at full size. */
export function a4FitScale(naturalMm: number): number {
  if (naturalMm <= A4_COPY_MAX_MM) return 1;
  const scale = Math.floor((A4_COPY_MAX_MM / naturalMm) * 100) / 100;
  return scale >= A4_MIN_SCALE ? scale : 1;
}

/**
 * The challan as staff print it.
 */
export function sharedChallanHtml(challan: SharedChallan): string {
  return deliveryChallanHtml({
    ...challan,
    copies: ["Original", "Duplicate"],
    qrSvg: null,
  });
}
