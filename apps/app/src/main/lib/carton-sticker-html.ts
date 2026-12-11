/**
 * Carton stickers in the S6 "Heavy frame" layout: six plain ruled labels on
 * one A4 portrait sheet (two across, three down), one label per packed box.
 * Pure: takes typed view models, returns a script-free HTML document.
 */
import {
  escapeHtml,
  printDocumentShell,
  printKg,
} from "@kataria-syntex/shared/print-format";

export type CartonStickerView = {
  firmName: string;
  /** "FY 2026-27" of the packing date, the year context for the carton number. */
  financialYear: string;
  /** Null leaves a blank line: no party chosen, or its name must not print. */
  partyName: string | null;
  boxNo: string;
  lotNo: string;
  grossKg: number | null;
  lessKg: number | null;
  netKg: number;
  denier: string;
  /** Shade code and name together, such as "1152 COFFEE". */
  shade: string;
  cheese: number | null;
};

/** The exact line every real sticker carries. */
export const DO_NOT_MIX_LINE =
  "Please do not mix this lot no. with any other lot no.";

export const STICKERS_PER_SHEET = 6;

function label(sticker: CartonStickerView) {
  const long = sticker.denier.length > 24 || sticker.shade.length > 24;
  const compact =
    sticker.firmName.length > 40 ||
    (sticker.partyName?.length ?? 0) > 40 ||
    sticker.lotNo.length > 16 ||
    sticker.denier.length + sticker.shade.length > 110;
  const density = compact ? " compact" : long ? " long" : "";
  return `<article class="label${density}">
<div class="brand"><span class="firm">${escapeHtml(sticker.firmName)}</span><span class="fy">${escapeHtml(sticker.financialYear)}</span></div>
<p class="party">${sticker.partyName ? escapeHtml(sticker.partyName) : '<span class="write-in"></span>'}</p>
<div class="identity"><div><span class="name">Carton No.</span><strong class="carton">${escapeHtml(sticker.boxNo)}</strong></div><div class="lot"><span class="name">Lot No.</span><strong>${escapeHtml(sticker.lotNo) || "&nbsp;"}</strong></div></div>
<div class="spec"><div class="wide"><span class="name">Denier</span><b>${escapeHtml(sticker.denier)}</b></div><div class="wide"><span class="name">Sh.</span><b>${escapeHtml(sticker.shade)}</b></div><div class="cheese"><span class="name">Cones</span><b>${sticker.cheese ?? ""}</b></div></div>
<div class="foot"><div class="weights"><span>Gross Wt.</span><b>${printKg(sticker.grossKg)}</b><span>Tare Wt.</span><b>${printKg(sticker.lessKg)}</b></div><div class="nett"><span class="name">Net Wt.</span><strong>${printKg(sticker.netKg)}</strong></div></div>
<p class="note">${DO_NOT_MIX_LINE}</p>
</article>`;
}

const CSS = `@page{size:A4 portrait;margin:0}
.sheet{width:210mm;height:297mm;display:grid;grid-template-columns:repeat(2,96mm);grid-template-rows:repeat(3,88.5mm);gap:5mm 4mm;padding:10.75mm 7mm;align-content:start;overflow:hidden;break-after:page;page-break-after:always}
.sheet:last-child{break-after:auto;page-break-after:auto}
.label{width:96mm;height:88.5mm;border:0.8mm solid CanvasText;padding:3.5mm;display:flex;flex-direction:column;overflow:hidden;font-size:8.5pt;line-height:1.25}
.brand{display:flex;justify-content:space-between;align-items:baseline;gap:2mm;padding-bottom:1.5mm;border-bottom:0.6mm solid CanvasText}
.firm{font-size:12pt;font-weight:800;letter-spacing:-0.02em;overflow-wrap:anywhere}
.fy{font-size:8pt;font-weight:700;white-space:nowrap}
.party{font-size:11pt;font-weight:700;padding:1.5mm 0;min-height:7.5mm;border-bottom:0.25mm solid CanvasText;overflow-wrap:anywhere}
.write-in{display:block;height:4mm}
.name{display:block;font-size:7.5pt;margin-bottom:0.3mm}
.identity{display:flex;justify-content:space-between;align-items:flex-end;gap:3mm;padding:1.6mm 0}
.carton{display:block;font-size:32pt;font-weight:800;line-height:0.95;letter-spacing:-0.03em;overflow-wrap:anywhere}
.lot{text-align:right;min-width:0}
.lot strong{display:block;font-size:20pt;font-weight:700;line-height:1.05;overflow-wrap:anywhere}
.spec{display:grid;grid-template-columns:1fr auto;grid-template-areas:"denier cheese" "shade cheese";gap:1.2mm 3mm;border-top:0.25mm solid CanvasText;padding:2mm 0;align-items:end}
.spec .wide:first-child{grid-area:denier}
.spec .wide:nth-child(2){grid-area:shade}
.spec .cheese{grid-area:cheese;text-align:right}
.spec b{display:block;font-size:11.5pt;line-height:1.2;overflow-wrap:anywhere}
.spec .wide{display:flex;gap:2mm;align-items:baseline}
.spec .wide .name{display:inline;margin:0;min-width:11mm}
.spec .cheese b{font-size:16pt;line-height:1.05}
.long .spec .wide b{font-size:10pt}
.compact.label{padding:2.5mm}
.compact .firm,.compact .party,.compact .spec .wide b{font-size:8pt;line-height:1.1}
.compact .lot strong{font-size:10pt}
.compact .carton{font-size:23pt}
.compact .party,.compact .identity,.compact .spec{padding-block:1mm}
.compact .spec .name{min-width:8mm}
.foot{display:flex;justify-content:space-between;align-items:stretch;gap:3mm;border-top:0.3mm solid CanvasText;margin-top:auto;padding-top:1.6mm}
.weights{display:grid;grid-template-columns:auto auto;gap:0.6mm 3mm;align-content:center;font-size:9pt}
.weights b{text-align:right;font-weight:600}
.nett{border:0.5mm solid CanvasText;padding:1mm 2mm;text-align:right;min-width:36mm}
.nett strong{display:block;font-size:19pt;font-weight:800;line-height:1.05;letter-spacing:-0.02em}
.note{font-size:8pt;font-weight:700;line-height:1.2;margin-top:1.6mm}`;

/** One label per packed box, six to an A4 sheet in reading order. */
export function cartonStickersHtml(
  title: string,
  stickers: readonly CartonStickerView[],
): string {
  const sheets: string[] = [];
  for (let start = 0; start < stickers.length; start += STICKERS_PER_SHEET) {
    sheets.push(
      `<div class="sheet">${stickers
        .slice(start, start + STICKERS_PER_SHEET)
        .map(label)
        .join("")}</div>`,
    );
  }
  return printDocumentShell(title, CSS, sheets.join(""));
}
