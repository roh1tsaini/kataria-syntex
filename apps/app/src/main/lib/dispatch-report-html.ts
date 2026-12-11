/**
 * The internal dispatch record: SALES CHALLAN REPORT (DATE-PARTY WISE) in the
 * R3 "Grouped register" layout on A4 landscape. One block per challan (date,
 * challan number and party once, its boxes underneath, a block total) and a
 * Grand Total at the foot. Pure: typed view model in, HTML document out.
 */
import {
  boxCell,
  escapeHtml,
  printDocumentShell,
  packageCount,
  printKg,
  printLongDate,
} from "@kataria-syntex/shared/print-format";

export type DispatchReportRow = {
  boxNo: string;
  /** Packages on a row sent out by weight, without a box number. */
  bags: number | null;
  lotNo: string;
  grossKg: number;
  lessKg: number;
  netKg: number;
  denier: string;
  color: string;
};

export type DispatchReportGroup = {
  date: string;
  challanNo: string;
  partyName: string;
  remarks: string;
  rows: DispatchReportRow[];
};

export type DispatchReportView = {
  firmName: string;
  /** Calendar days, `YYYY-MM-DD`. */
  from: string;
  to: string;
  /** Set when every challan in the report belongs to one party. */
  partyName: string | null;
  /** Local time the report was made, already formatted for paper. */
  printedAt: string;
  groups: DispatchReportGroup[];
};

export type DispatchTotals = {
  boxes: number;
  grossKg: number;
  lessKg: number;
  netKg: number;
};

const round3 = (value: number) => Math.round(value * 1000) / 1000 + 0;

export function dispatchTotals(
  rows: readonly DispatchReportRow[],
): DispatchTotals {
  const weights = rows.reduce(
    (sum, row) => ({
      grossKg: round3(sum.grossKg + row.grossKg),
      lessKg: round3(sum.lessKg + row.lessKg),
      netKg: round3(sum.netKg + row.netKg),
    }),
    { grossKg: 0, lessKg: 0, netKg: 0 },
  );
  return { boxes: packageCount(rows), ...weights };
}

const COLUMNS: { label: string; width: number; className?: string }[] = [
  { label: "Date", width: 8.5 },
  { label: "Ch. No.", width: 7.5 },
  { label: "Party Name", width: 17 },
  { label: "Box No.", width: 6.5 },
  { label: "Lot No.", width: 6.5 },
  { label: "Gross Wt.", width: 8, className: "num weight-start" },
  { label: "Tare Wt.", width: 7, className: "num" },
  { label: "Net Wt.", width: 8, className: "num" },
  { label: "Denier Name", width: 12, className: "material-start" },
  { label: "Color Name", width: 10 },
  { label: "Remarks", width: 9.5 },
];

function totalCells(totals: DispatchTotals) {
  return `<td class="num weight-start">${printKg(totals.grossKg)}</td><td class="num">${printKg(totals.lessKg)}</td><td class="num">${printKg(totals.netKg)}</td>`;
}

function groupRows(group: DispatchReportGroup, totals: DispatchTotals) {
  const rows = group.rows
    .map((row, index) => {
      const first = index === 0;
      return `<tr${first ? ' class="first"' : ""}><td>${first ? escapeHtml(printLongDate(group.date)) : ""}</td><td>${first ? escapeHtml(group.challanNo) : ""}</td><td class="party">${first ? escapeHtml(group.partyName) : ""}</td><td>${escapeHtml(boxCell(row.boxNo, row.bags))}</td><td>${escapeHtml(row.lotNo)}</td><td class="num weight-start">${printKg(row.grossKg)}</td><td class="num">${printKg(row.lessKg)}</td><td class="num nett">${printKg(row.netKg)}</td><td class="material-start">${escapeHtml(row.denier)}</td><td>${escapeHtml(row.color)}</td><td>${first ? escapeHtml(group.remarks) : ""}</td></tr>`;
    })
    .join("");
  return `<tbody class="group">${rows}<tr class="subtotal"><td colspan="5">Total · Ch. No. ${escapeHtml(group.challanNo)} · ${totals.boxes} ${totals.boxes === 1 ? "box" : "boxes"}</td>${totalCells(totals)}<td colspan="3"></td></tr></tbody>`;
}

const CSS = `@page{size:A4 landscape;margin:10mm 10mm 12mm}
@page{@bottom-left{content:FOOT_LEFT;font:7pt Arial,sans-serif}@bottom-right{content:"Page " counter(page) " of " counter(pages);font:7pt Arial,sans-serif}}
body{font-size:8pt;line-height:1.3}
.mast{display:flex;justify-content:space-between;align-items:flex-end;gap:6mm;padding-bottom:2.5mm;border-bottom:0.7mm double CanvasText}
.firm{font-size:16pt;font-weight:800;letter-spacing:-0.02em}
.title{font-size:10pt;font-weight:700;margin-top:0.8mm}
.scope{margin-top:0.8mm;font-size:8.5pt}
.scope b{font-weight:700}
.stamp{text-align:right;font-size:7.5pt;white-space:nowrap}
table{width:100%;border-collapse:collapse;table-layout:fixed;margin-top:3mm}
thead{display:table-header-group}
th{font-size:7.5pt;font-weight:700;text-align:left;padding:1.2mm 1.2mm;border-bottom:0.3mm solid CanvasText;vertical-align:bottom}
thead .group-head th{font-weight:400;font-size:7pt;border-bottom:0;padding-bottom:0}
thead tr:last-child th{border-top:0.3mm solid CanvasText}
td{padding:0.9mm 1.2mm;vertical-align:top;overflow-wrap:anywhere}
.num{text-align:right;white-space:nowrap}
.weight-start,.material-start{border-left:0.3mm solid CanvasText}
.nett{font-weight:700}
tr{break-inside:avoid}
.group .first,.group tr:nth-last-child(2){break-after:avoid-page}
.first td{border-top:0.2mm solid CanvasText}
.party{font-weight:700}
.subtotal td{font-weight:700;border-top:0.2mm dotted CanvasText;padding-bottom:1.6mm}
.grand td{font-weight:800;font-size:9pt;border-top:0.5mm solid CanvasText;border-bottom:0.7mm double CanvasText;padding:1.6mm 1.2mm}
.empty{padding:8mm 0;text-align:center}`;

/** A quoted CSS string that can never close the style element. */
function cssString(text: string) {
  return `"${text
    .replace(/[\\"]/g, "\\$&")
    .replace(/[\r\n]+/g, " ")
    .replace(/</g, "\\3C ")}"`;
}

export function dispatchReportHtml(view: DispatchReportView): string {
  const subtotals = view.groups.map((group) => dispatchTotals(group.rows));
  const grand = subtotals.reduce(
    (sum, subtotal) => ({
      boxes: sum.boxes + subtotal.boxes,
      grossKg: round3(sum.grossKg + subtotal.grossKg),
      lessKg: round3(sum.lessKg + subtotal.lessKg),
      netKg: round3(sum.netKg + subtotal.netKg),
    }),
    { boxes: 0, grossKg: 0, lessKg: 0, netKg: 0 },
  );
  const range = `FROM : ${escapeHtml(printLongDate(view.from))} &nbsp; TO : ${escapeHtml(printLongDate(view.to))}`;
  const head = `<thead><tr class="group-head"><th colspan="5">Dispatch details</th><th colspan="3" class="weight-start">Weight · kg</th><th colspan="3" class="material-start">Material</th></tr><tr>${COLUMNS.map((column) => `<th scope="col"${column.className ? ` class="${column.className}"` : ""}>${column.label}</th>`).join("")}</tr></thead>`;
  const body = view.groups.length
    ? `${view.groups.map((group, index) => groupRows(group, subtotals[index])).join("")}<tbody><tr class="grand"><td colspan="5">Grand Total · ${view.groups.length} ${view.groups.length === 1 ? "challan" : "challans"} · ${grand.boxes} ${grand.boxes === 1 ? "box" : "boxes"}</td>${totalCells(grand)}<td colspan="3"></td></tr></tbody>`
    : `<tbody><tr><td class="empty" colspan="${COLUMNS.length}">No delivery challans in this period.</td></tr></tbody>`;
  const document = `<header class="mast"><div><p class="firm">${escapeHtml(view.firmName)}</p><h1 class="title">SALES CHALLAN REPORT (DATE-PARTY WISE)</h1><p class="scope">${range} &nbsp; PARTY NAME : <b>${escapeHtml(view.partyName ?? "All parties")}</b></p></div><p class="stamp">Printed ${escapeHtml(view.printedAt)}</p></header><table><colgroup>${COLUMNS.map((column) => `<col style="width:${column.width}%">`).join("")}</colgroup>${head}${body}</table>`;
  return printDocumentShell(
    "Sales challan report",
    CSS.replace("FOOT_LEFT", () =>
      cssString(`${view.firmName} · Sales challan report`),
    ),
    document,
  );
}
