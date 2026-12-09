import { deliveryChallanHtml } from "@kataria-syntex/shared/delivery-challan-html";
import { jobChallanHtml } from "@kataria-syntex/shared/job-challan";
import {
  isSharedDeliveryChallan,
  type SharedChallan,
  type SharedJobChallan,
} from "@kataria-syntex/shared/shared-documents";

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
 * The printed layout reads only the fields a shared challan carries, but its
 * parameter type is the full `JobSend` because staff print from a complete
 * send. Narrowing the signature here keeps one cast at this boundary instead
 * of inventing the private fields (ids, material, created time) that a link
 * holder must never receive.
 */
const render = jobChallanHtml as unknown as (
  challan: SharedJobChallan,
  perBatch: boolean,
) => string;

/**
 * A screen shows the original copy only; printing still gives original and
 * duplicate.
 */
const SCREEN_FIRST_COPY_ONLY = "@media screen{.copy~.copy{display:none}}";

/**
 * A4: both copies on one sheet, one above the other. The original fills the
 * top half and ends in a dashed cut line. The wider A4 line leaves room to
 * tighten the vertical spacing (same type sizes) so a per-batch challan with a
 * few groups still fits a half. A copy never splits across sheets, so a longer
 * challan moves its duplicate to a second sheet instead.
 */
const A4_TWO_COPIES = `@page{size:A4;margin:${PAPER_MARGIN_MM}mm}
.copy{break-after:auto;break-inside:avoid}
.copy:first-child{min-height:${A4_HALF_MM}mm;padding-bottom:4mm;border-bottom:0.5pt dashed CanvasText}
.copy+.copy{padding-top:4mm}
header{padding-bottom:2mm}h2{margin:2mm 0}p{margin:1.2mm 0}
table{margin-top:1.5mm}footer{padding-top:6mm}`;

/**
 * The challan as staff print it, plus the viewer's own rules. They are added
 * after the shared styles so they win, and the shared layout stays untouched.
 */
export function sharedChallanHtml(
  challan: SharedChallan,
  perBatch: boolean,
  paper: PaperSize = "a5",
  a4Scale = 1,
): string {
  if (isSharedDeliveryChallan(challan)) {
    return deliveryChallanHtml({
      ...challan,
      copies: ["Original", "Duplicate"],
      qrSvg: null,
    });
  }
  const fit =
    a4Scale < 1 ? `.copy>*{zoom:${Math.max(A4_MIN_SCALE, a4Scale)}}` : "";
  const viewer =
    paper === "a4"
      ? `${SCREEN_FIRST_COPY_ONLY}${A4_TWO_COPIES}${fit}`
      : SCREEN_FIRST_COPY_ONLY;
  return render(challan, perBatch).replace(
    "</head>",
    `<style>${viewer}</style></head>`,
  );
}
