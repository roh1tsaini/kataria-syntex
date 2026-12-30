/**
 * The printed challan in the C5 "Reference classic" layout: two copies side
 * by side on one A5 landscape sheet (Original | Duplicate), with an optional
 * Triplicate on its own sheet. Pure: takes a typed view model, returns a
 * self-contained, script-free HTML document for `printDocument`.
 */
import {
  boxCell,
  escapeHtml,
  joinFilled,
  packageCount,
  printDocumentShell,
  printKg,
  printShortDate,
} from "./print-format";
import { PACK_TYPE_LABELS, type PackType } from "./challan-core";
import { formatPhone } from "./phone";

const formatPhoneList = (value: string) =>
  value
    .split(",")
    .map((part) => formatPhone(part))
    .filter(Boolean)
    .join(", ");

export type ChallanCopy = "Original" | "Duplicate" | "Triplicate";

export type PrintFirm = {
  name: string;
  address: string;
  mobile: string;
  gstin: string;
  pan: string;
  /** The series' own terms; blank omits the terms block. */
  terms: string;
};

export type PrintParty = {
  name: string;
  address: string;
  mobile: string;
  gstin: string;
};

export type DeliveryChallanRow = {
  /** Whether the row prints as a box or a bag. */
  packType: PackType;
  /** Printed carton number, or blank for a row sent out by weight. */
  boxNo: string;
  /** Packages on a row without a box number; counted in Total Box. */
  bags: number | null;
  cheese: number | null;
  /** Null when the row was not weighed; it prints blank, never zero. */
  grossKg: number | null;
  lessKg: number | null;
  netKg: number | null;
  denier: string;
  color: string;
  lotNo: string;
};

export type DeliveryChallanView = {
  /** Two-line masthead title, such as "Delivery Challan". */
  title: string;
  number: string;
  /** Calendar day, `YYYY-MM-DD`. */
  date: string;
  /** "FY 2026-27", printed beside the number. */
  financialYear: string;
  firm: PrintFirm;
  party: PrintParty;
  /** Linked Job Work order reference; other challans leave this unset. */
  orderNo?: string;
  remarks: string;
  rows: DeliveryChallanRow[];
  /** "Original", "Duplicate" and optionally "Triplicate". */
  copies: ChallanCopy[];
  /** Visually separate consecutive lots with a horizontal rule. */
  groupByLot?: boolean;
};

export type DeliveryChallanTotals = {
  boxes: number;
  cheese: number;
  grossKg: number;
  lessKg: number;
  netKg: number;
};

const round3 = (value: number) => Math.round(value * 1000) / 1000 + 0;

/** A box row is one package; a loose row counts its bags. */
export function challanTotals(
  rows: readonly DeliveryChallanRow[],
): DeliveryChallanTotals {
  const weights = rows.reduce(
    (sum, row) => ({
      cheese: sum.cheese + (row.cheese ?? 0),
      grossKg: round3(sum.grossKg + (row.grossKg ?? 0)),
      lessKg: round3(sum.lessKg + (row.lessKg ?? 0)),
      netKg: round3(sum.netKg + (row.netKg ?? 0)),
    }),
    { cheese: 0, grossKg: 0, lessKg: 0, netKg: 0 },
  );
  return { boxes: packageCount(rows), ...weights };
}

/**
 * Printed lines a text needs when it wraps at about `perLine` characters,
 * breaking between words like the browser and splitting over-long words.
 */
function wrapText(text: string, perLine: number) {
  const wrapped: string[] = [];
  for (const paragraph of text.trim().split(/\r?\n/)) {
    let line = "";
    for (let word of paragraph.split(/\s+/).filter(Boolean)) {
      if (line && line.length + word.length + 1 > perLine) {
        wrapped.push(line);
        line = "";
      }
      while (word.length > perLine) {
        wrapped.push(word.slice(0, perLine));
        word = word.slice(perLine);
      }
      line = line ? `${line} ${word}` : word;
    }
    wrapped.push(line);
  }
  return wrapped;
}

function lines(text: string, perLine: number) {
  return wrapText(text, perLine).length;
}

/** One kind names the column once; a mix says Box or Bag beside each number. */
function packPrint(rows: readonly DeliveryChallanRow[]) {
  const kinds = new Set(rows.map((row) => row.packType));
  const mixed = kinds.size > 1;
  const kind = kinds.has("bag") ? "bag" : "box";
  const label = mixed ? "Box / Bag" : PACK_TYPE_LABELS[kind];
  return {
    mixed,
    heading: mixed ? label : `${label} No.`,
    total: `Total ${label}`,
    plural: mixed ? "packages" : kind === "bag" ? "bags" : "boxes",
  };
}

const packCell = (row: DeliveryChallanRow, mixed: boolean) =>
  boxCell(row.boxNo, row.bags, mixed ? row.packType : undefined);

/** Characters per line in each wrapping column at the 6pt table size. */
function rowLines(row: DeliveryChallanRow, mixed: boolean) {
  return Math.max(
    lines(row.denier, mixed ? 13 : 16),
    lines(row.color, 12),
    lines(row.lotNo, 6),
    lines(packCell(row, mixed), 6),
  );
}

/** Height of one table row on paper, in millimetres. */
export function challanRowHeightMm(
  row: DeliveryChallanRow,
  mixed = false,
): number {
  return ROW_PADDING_MM + rowLines(row, mixed) * ROW_LINE_MM;
}

const ROW_LINE_MM = 2.55;
const ROW_PADDING_MM = 0.8;

type Extra = { label: string; value: string };

/** The Job Work order reference prints only when filled. */
function challanExtras(view: DeliveryChallanView): Extra[] {
  return [{ label: "Order No.", value: view.orderNo ?? "" }].filter((extra) =>
    extra.value.trim(),
  );
}

/**
 * Millimetres left for table rows in one copy after the masthead, party,
 * reference and footer blocks. The estimate errs on the safe side so rows
 * never run into the totals; a printed check covers the worst cases.
 */
export function challanRowSpaceMm(view: DeliveryChallanView): number {
  const { firm, party } = view;
  const firmMobile = formatPhoneList(firm.mobile);
  const firmContact = firmMobile ? `Contact No.: ${firmMobile}` : "";
  const firmLines =
    (firm.address.trim() ? lines(firm.address, 48) : 0) +
    (firmContact ? lines(firmContact, 48) : 0);
  const longFirm = firm.name.length > 40;
  const nameLines = lines(firm.name, longFirm ? 29 : 18);
  const mast = 7.4 + (nameLines - 1) * (longFirm ? 3.8 : 5.6) + firmLines * 2.5;
  const partyMobile = formatPhone(party.mobile);
  const partyContact = joinFilled(
    [
      partyMobile && `Mobile: ${partyMobile}`,
      party.gstin.trim() && `GSTIN: ${party.gstin.trim()}`,
    ],
    " · ",
  );
  const partyLines =
    lines(party.name, 30) * 3.3 +
    (party.address.trim() ? lines(party.address, 48) * 2.5 : 0) +
    (partyContact ? lines(partyContact, 45) * 2.5 : 0);
  const partyBlock = Math.max(14.2, 3 + partyLines);
  const extraLines = challanExtras(view).map(({ label, value }) =>
    lines(value, Math.max(10, 33 - label.length)),
  );
  let extras = extraLines.length ? 1.6 : 0;
  for (let index = 0; index < extraLines.length; index += 2)
    extras += Math.max(
      3.6,
      2.8 * Math.max(extraLines[index], extraLines[index + 1] ?? 0),
    );
  const remarks = Math.min(8, lines(view.remarks || " ", 52));
  const bottom = Math.max(18.5, 7 + remarks * 2.6);
  // Page foot, signatures, table head, frame borders and a safety margin.
  const signature = Math.max(13.4, lines(firm.name, 19) * 3 + 4);
  const fixed = 3.4 + signature + 6.6 + 1.2 + 2;
  return 140 - mast - partyBlock - extras - bottom - fixed;
}

/** Splits rows into printed pages by height, never splitting a row. */
export function paginateChallanRows(
  rows: readonly DeliveryChallanRow[],
  spaceMm: number,
): DeliveryChallanRow[][] {
  const { mixed } = packPrint(rows);
  const pages: DeliveryChallanRow[][] = [];
  let page: DeliveryChallanRow[] = [];
  let used = 0;
  for (const row of rows) {
    const need = challanRowHeightMm(row, mixed);
    if (page.length && used + need > spaceMm) {
      pages.push(page);
      page = [];
      used = 0;
    }
    page.push(row);
    used += need;
  }
  if (page.length || pages.length === 0) pages.push(page);
  return pages;
}

type Column = { label: string; width: number; className?: string };

const columnsFor = (pack: ReturnType<typeof packPrint>): Column[] => [
  { label: "Sr.", width: 4 },
  { label: pack.heading, width: pack.mixed ? 10.5 : 7 },
  { label: "Cones", width: 7 },
  { label: "Gross Wt.", width: 11.5, className: "num" },
  { label: "Tare Wt.", width: 10, className: "num" },
  { label: "Net Wt.", width: 11.5, className: "num" },
  { label: "Denier", width: pack.mixed ? 18 : 21.5, className: "text" },
  { label: "Color", width: 17.5, className: "text" },
  { label: "Lot No.", width: 10 },
];

function multiline(text: string) {
  return escapeHtml(text.trim()).replace(/\s*\n\s*/g, "<br>");
}

function partyBlock(view: DeliveryChallanView) {
  const { party } = view;
  const mobile = formatPhone(party.mobile);
  const gstin = party.gstin.trim();
  const contact = joinFilled(
    [mobile && `Mobile: ${mobile}`, gstin && `GSTIN: ${gstin}`],
    " · ",
  );
  return `<div class="party"><span class="ms">M/s,</span><strong class="party-name">${escapeHtml(party.name)}</strong>${party.address.trim() ? `<p class="party-address">${multiline(party.address)}</p>` : ""}${contact ? `<p class="party-contact">${escapeHtml(contact)}</p>` : ""}</div>`;
}

function copyPage(
  view: DeliveryChallanView,
  copy: ChallanCopy,
  pageRows: readonly DeliveryChallanRow[],
  firstSr: number,
  pageIndex: number,
  pageCount: number,
  totals: DeliveryChallanTotals,
) {
  const { firm } = view;
  const pack = packPrint(view.rows);
  const columns = columnsFor(pack);
  const extras = challanExtras(view);
  const pageTotals = challanTotals(pageRows);
  const terms = firm.terms.trim()
    ? firm.terms
        .trim()
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
    : [];
  const firmGstin = firm.gstin.trim();
  const firmPan = firm.pan.trim();
  const registration = joinFilled(
    [
      firmGstin && `GSTIN : ${escapeHtml(firmGstin)}`,
      firmPan && `PAN No. : ${escapeHtml(firmPan)}`,
    ],
    "<br>",
  );
  let left = 0;
  const guides = columns
    .slice(0, -1)
    .map((column) => {
      left += column.width;
      return `<i style="left:${left}%"></i>`;
    })
    .join("");
  const body = pageRows
    .map((row, index) => {
      const prev = index > 0 ? pageRows[index - 1] : null;
      const lotStart =
        Boolean(view.groupByLot) && prev !== null && prev.lotNo !== row.lotNo;
      return `<tr${lotStart ? ' class="lot-start"' : ""}><td>${firstSr + index}</td><td>${escapeHtml(packCell(row, pack.mixed))}</td><td>${row.cheese ?? ""}</td><td class="num">${printKg(row.grossKg)}</td><td class="num">${printKg(row.lessKg)}</td><td class="num">${printKg(row.netKg)}</td><td class="text">${escapeHtml(row.denier)}</td><td class="text">${escapeHtml(row.color)}</td><td>${escapeHtml(row.lotNo)}</td></tr>`;
    })
    .join("");
  const totalsRows: [string, string, boolean][] = [
    [pack.total, String(totals.boxes), true],
    ["Total Cones", String(totals.cheese), true],
    ["Total Gross Wt.", printKg(totals.grossKg), false],
    ["Total Tare Wt.", printKg(totals.lessKg), false],
    ["Total Net Wt.", printKg(totals.netKg), true],
  ];
  const pageNote =
    pageCount > 1
      ? ` · This page: ${pageTotals.boxes} ${pack.plural} · Net ${printKg(pageTotals.netKg)} kg`
      : "";
  const firmMobile = formatPhoneList(firm.mobile);
  const contact = firmMobile ? `Contact No.: ${escapeHtml(firmMobile)}` : "";
  return `<section class="copy" data-copy="${copy}">
<header class="mast"><div class="doc-title">${escapeHtml(view.title)}</div><div class="copy-mark">${copy.toUpperCase()}</div>${firmHeading(firm.name)}${firm.address || contact ? `<p class="firm-address">${joinFilled([multiline(firm.address), contact], "<br>")}</p>` : ""}</header>
<div class="frame">
<div class="party-row">${partyBlock(view)}<div class="number"><span>Challan No.</span><b>${escapeHtml(view.number)}</b><span>Date</span><b>${escapeHtml(printShortDate(view.date))}</b><span class="fy">${escapeHtml(view.financialYear)}</span></div></div>
${extras.length ? `<dl class="extras">${extras.map((extra) => `<div><dt>${escapeHtml(extra.label)}:</dt><dd>${escapeHtml(extra.value)}</dd></div>`).join("")}</dl>` : ""}
<div class="table-zone"><div class="guides" aria-hidden="true">${guides}</div><table class="lines"><colgroup>${columns.map((column) => `<col style="width:${column.width}%">`).join("")}</colgroup><thead><tr>${columns.map((column) => `<th scope="col"${column.className ? ` class="${column.className}"` : ""}>${column.label}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>
<div class="bottom"><div class="bottom-left">${registration ? `<p class="registration">${registration}</p>` : ""}<p class="remarks"><b>Remarks:</b> ${multiline(view.remarks)}</p></div><div class="totals"><p class="totals-caption">${pageCount > 1 ? "Challan totals · all pages" : "Challan totals"} · kg</p>${totalsRows.map(([label, value, strong]) => `<span${strong ? ' class="strong"' : ""}>${label}</span><b${strong ? ' class="strong"' : ""}>${value}</b>`).join("")}</div></div>
<div class="signs${terms.length ? " has-terms" : ""}">${terms.length ? `<div class="terms"><b>Terms &amp; Conditions:</b><br>${terms.map(escapeHtml).join("<br>")}</div>` : ""}<div class="receiver">Receiver's Sign.</div><div class="authorised"><strong>For ${escapeHtml(firm.name)}</strong><span>AUTHORISED SIGNATORY</span></div></div>
</div>
<footer class="page-foot"><span>Challan No. ${escapeHtml(view.number)} · ${copy}${pageNote}</span><span>Page ${pageIndex + 1} of ${pageCount}</span></footer>
</section>`;
}

const CSS = `@page{size:A5 landscape;margin:0}
.sheet{width:210mm;height:148mm;display:grid;grid-template-columns:105mm 105mm;overflow:hidden;break-after:page;page-break-after:always}
.sheet:last-child{break-after:auto;page-break-after:auto}
.copy{width:105mm;height:148mm;padding:4.5mm 4.5mm 3.5mm;display:flex;flex-direction:column;font-size:6.5pt;line-height:1.25;overflow:hidden}
.copy+.copy,.copy+.blank{border-left:0.2mm dashed CanvasText}
.mast{position:relative;text-align:center;padding:0 17mm 1.5mm;flex-shrink:0}
.doc-title{position:absolute;left:0;top:0;width:17mm;text-align:left;font:700 6.5pt/1.25 Georgia,"Times New Roman",serif}
.copy-mark{position:absolute;right:0;top:0;border:0.3mm solid CanvasText;padding:0.4mm 1mm;font-size:5.5pt;font-weight:700;letter-spacing:0.04em}
.firm{font:700 15pt/1.05 Georgia,"Times New Roman",serif;letter-spacing:-0.02em;overflow-wrap:anywhere}
.firm-long{font-size:10pt}
.firm-address{font-size:5.5pt;line-height:1.3;margin-top:0.6mm}
.frame{flex:1;min-height:0;display:flex;flex-direction:column;border:0.3mm solid CanvasText;border-radius:0.8mm}
.party-row{display:grid;grid-template-columns:1fr 37mm;border-bottom:0.25mm solid CanvasText;flex-shrink:0}
.party{padding:1.2mm 1.5mm;min-height:11mm;overflow-wrap:anywhere}
.party .ms{margin-right:1mm}
.party-name{font-size:7.5pt}
.party-address,.party-contact{font-size:6pt;margin-top:0.4mm}
.number{border-left:0.25mm solid CanvasText;padding:1.2mm 1.5mm;display:grid;grid-template-columns:auto 1fr;gap:0.4mm 1.5mm;align-items:baseline;align-content:start}
.number span{white-space:nowrap}
.number b{font-size:8pt;text-align:right;white-space:nowrap}
.number .fy{grid-column:1/-1;text-align:right;font-weight:700;font-size:6pt}
.extras{display:grid;grid-template-columns:1fr 1fr;margin:0;padding:0.6mm 1.5mm;column-gap:3mm;border-bottom:0.25mm solid CanvasText;font-size:6pt;flex-shrink:0}
.extras div{display:flex;gap:1mm;min-height:3.3mm;align-items:baseline}
.extras dt{white-space:nowrap}
.extras dd{margin:0;flex:1;font-weight:700;border-bottom:0.15mm dotted CanvasText;overflow-wrap:anywhere}
.table-zone{flex:1;min-height:0;position:relative}
.guides{position:absolute;inset:0;pointer-events:none}
.guides i{position:absolute;top:0;bottom:0;border-left:0.2mm solid CanvasText}
.lines{width:100%;border-collapse:collapse;table-layout:fixed;font-size:6pt;line-height:2.55mm;position:relative}
.lines th{font-size:5.2pt;line-height:1.2;font-weight:700;padding:0.6mm 0.8mm;height:6mm;border-bottom:0.4mm solid CanvasText;text-align:center;vertical-align:middle}
.lines td{padding:0.4mm 0.8mm;text-align:center;vertical-align:top;overflow-wrap:anywhere}
.lines tr.lot-start td{border-top:0.25mm solid CanvasText}
.lines .num{text-align:right;white-space:nowrap}
.lines .text{text-align:left}
.bottom{display:grid;grid-template-columns:1fr 38mm;border-top:0.25mm solid CanvasText;flex-shrink:0}
.bottom-left{padding:1mm 1.5mm;display:flex;flex-direction:column;gap:0.8mm;position:relative;min-width:0}
.registration{font-weight:700}
.remarks,.terms{overflow-wrap:anywhere}
.totals{border-left:0.25mm solid CanvasText;padding:0.8mm 1.5mm;display:grid;grid-template-columns:1fr auto;gap:0.2mm 1.5mm;align-content:start}
.totals-caption{grid-column:1/-1;font-size:5.5pt;font-weight:700}
.totals b{text-align:right;font-weight:400}
.totals .strong{font-weight:700}
.signs{display:grid;grid-template-columns:1fr 31mm;gap:1.5mm;border-top:0.25mm solid CanvasText;padding:0.8mm 1.5mm;min-height:12mm;font-size:5.8pt;line-height:1.3;flex-shrink:0}
.signs.has-terms{grid-template-columns:1fr 17mm 31mm}
.receiver{align-self:end;text-align:center}
.authorised{display:flex;flex-direction:column;justify-content:space-between;text-align:right}
.authorised strong{font:700 7pt/1.15 Georgia,"Times New Roman",serif;overflow-wrap:anywhere}
.authorised span{font-size:5.5pt}
.page-foot{display:flex;justify-content:space-between;gap:2mm;font-size:5.3pt;padding-top:0.7mm;flex-shrink:0}
.blank{width:105mm;height:148mm}
.appendix-title{font-size:10pt;margin:3mm 0}
.appendix-text{font-size:8pt;line-height:3.5mm;white-space:pre-wrap;overflow-wrap:anywhere}
.appendix .page-foot{margin-top:auto}`;

function additionalDetails(view: DeliveryChallanView) {
  const notes: string[] = [];
  const continuation = "See continuation pages.";
  const take = (
    label: string,
    text: string,
    width: number,
    maxLines: number,
  ) => {
    if (lines(text, width) <= maxLines) return text;
    notes.push(label, ...wrapText(text, 46), "");
    return continuation;
  };
  const compact = {
    ...view,
    firm: {
      ...view.firm,
      address: take("Firm address", view.firm.address, 48, 5),
      terms: view.firm.terms.trim()
        ? take("Terms & Conditions", view.firm.terms, 30, 4)
        : "",
    },
    party: {
      ...view.party,
      address: take("Party address", view.party.address, 45, 5),
    },
    remarks: take("Remarks", view.remarks, 40, 6),
  };
  const pages: string[] = [];
  for (let start = 0; start < notes.length; start += 29)
    pages.push(
      notes
        .slice(start, start + 29)
        .join("\n")
        .trimEnd(),
    );
  return { compact, pages };
}

function detailsPage(
  view: DeliveryChallanView,
  copy: ChallanCopy,
  details: string,
  pageNumber: number,
  pageCount: number,
) {
  return `<section class="copy appendix" data-copy="${copy}">
<header class="mast"><p class="doc-title">${escapeHtml(view.title)}</p><div class="copy-mark">${copy.toUpperCase()}</div>${firmHeading(view.firm.name)}</header>
<p>Challan No. <b>${escapeHtml(view.number)}</b> · ${escapeHtml(view.financialYear)} · ${escapeHtml(printShortDate(view.date))}</p>
<p>M/s, ${escapeHtml(view.party.name)}</p>
<h2 class="appendix-title">Challan continuation</h2>
<p class="appendix-text">${escapeHtml(details)}</p>
<footer class="page-foot"><span>Challan No. ${escapeHtml(view.number)} · ${copy}</span><span>Page ${pageNumber} of ${pageCount}</span></footer>
</section>`;
}

function firmHeading(name: string) {
  return `<h1 class="firm${name.length > 40 ? " firm-long" : ""}">${escapeHtml(name)}</h1>`;
}

/**
 * Every content page prints as one A5 landscape sheet with Original on the
 * left and Duplicate on the right. A Triplicate prints on the following
 * sheet, its right half left blank. Continuation pages repeat the firm, party
 * and number; the totals stack always shows the whole challan.
 */
export function deliveryChallanHtml(view: DeliveryChallanView): string {
  const rows = view.rows;
  const totals = challanTotals(rows);
  const { compact, pages: details } = additionalDetails(view);
  const pages = paginateChallanRows(rows, challanRowSpaceMm(compact));
  const pageCount = pages.length + details.length;
  const paired = view.copies.filter((copy) => copy !== "Triplicate");
  const extra = view.copies.includes("Triplicate");
  let firstSr = 1;
  const sheets: string[] = [];
  function appendSheets(render: (copy: ChallanCopy) => string) {
    sheets.push(
      `<div class="sheet">${paired.map(render).join("")}${paired.length < 2 ? '<div class="blank"></div>' : ""}</div>`,
    );
    if (extra)
      sheets.push(
        `<div class="sheet">${render("Triplicate")}<div class="blank"></div></div>`,
      );
  }
  pages.forEach((pageRows, index) => {
    appendSheets((copy) =>
      copyPage(compact, copy, pageRows, firstSr, index, pageCount, totals),
    );
    firstSr += pageRows.length;
  });
  details.forEach((details, index) => {
    appendSheets((copy) =>
      detailsPage(view, copy, details, pages.length + index + 1, pageCount),
    );
  });
  return printDocumentShell(`Challan ${view.number}`, CSS, sheets.join(""));
}
