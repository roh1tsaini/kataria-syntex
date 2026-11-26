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

export type ChallanCopy = "Original" | "Duplicate" | "Triplicate";

export type PrintFirm = {
  name: string;
  address: string;
  mobile: string;
  gstin: string;
  pan: string;
  /** The firm's own terms; blank prints the two standard lines. */
  terms: string;
};

export type PrintParty = {
  name: string;
  address: string;
  mobile: string;
  gstin: string;
  /** The party's "name will go on documents" choice. False prints no name. */
  printName: boolean;
};

export type DeliveryChallanRow = {
  /** Printed carton number, or blank for a row sent out by weight. */
  boxNo: string;
  /** Packages on a row without a box number; counted in Total Box. */
  bags: number | null;
  cheese: number | null;
  grossKg: number;
  lessKg: number;
  netKg: number;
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
  /** Second party block: where the goods go when it differs from the bill-to party. */
  deliveryAt: { name: string; address: string } | null;
  vehicleNo: string;
  driver: string;
  ewayBillNo: string;
  hsnCode: string;
  remarks: string;
  through?: string;
  ppRrMrNo?: string;
  lrNo?: string;
  broker?: string;
  buyersOrderNo?: string;
  invoiceNo?: string;
  rows: DeliveryChallanRow[];
  /** "Original", "Duplicate" and optionally "Triplicate". */
  copies: ChallanCopy[];
  /** App-generated inline SVG of the challan's shared link, when one exists. */
  qrSvg?: string | null;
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
      grossKg: round3(sum.grossKg + row.grossKg),
      lessKg: round3(sum.lessKg + row.lessKg),
      netKg: round3(sum.netKg + row.netKg),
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

/** Characters per line in each wrapping column at the 6pt table size. */
function rowLines(row: DeliveryChallanRow) {
  return Math.max(
    lines(row.denier, 16),
    lines(row.color, 12),
    lines(row.lotNo, 6),
    lines(boxCell(row.boxNo, row.bags), 6),
  );
}

/** Height of one table row on paper, in millimetres. */
export function challanRowHeightMm(row: DeliveryChallanRow): number {
  return ROW_PADDING_MM + rowLines(row) * ROW_LINE_MM;
}

const ROW_LINE_MM = 2.55;
const ROW_PADDING_MM = 0.8;

type Extra = { label: string; value: string };

/** Pad fields always print (blank lines get filled by pen); the rest only when filled. */
export function challanExtras(view: DeliveryChallanView): Extra[] {
  const always: Extra[] = [
    { label: "Through", value: view.through ?? "" },
    { label: "P/P / R.R / M.R. No.", value: view.ppRrMrNo ?? "" },
    { label: "L.R. No.", value: view.lrNo ?? "" },
    { label: "Vehicle", value: view.vehicleNo },
  ];
  const optional: Extra[] = [
    { label: "Driver", value: view.driver },
    { label: "E-way bill", value: view.ewayBillNo },
    { label: "Broker", value: view.broker ?? "" },
    { label: "Buyer's Order No.", value: view.buyersOrderNo ?? "" },
    { label: "Invoice No.", value: view.invoiceNo ?? "" },
    { label: "HSN", value: view.hsnCode },
  ];
  return [...always, ...optional.filter((extra) => extra.value.trim())];
}

/**
 * Millimetres left for table rows in one copy after the masthead, party,
 * transport and footer blocks. The estimate errs on the safe side so rows
 * never run into the totals; a printed check covers the worst cases.
 */
export function challanRowSpaceMm(view: DeliveryChallanView): number {
  const { firm, party } = view;
  const firmLines =
    (firm.address.trim() ? lines(firm.address, 48) : 0) + (firm.mobile ? 1 : 0);
  const longFirm = firm.name.length > 40;
  const nameLines = lines(firm.name, longFirm ? 29 : 18);
  const mast = 7.4 + (nameLines - 1) * (longFirm ? 3.8 : 5.6) + firmLines * 2.5;
  const partyLines = party.printName
    ? lines(party.name, 30) * 3.3 +
      (party.address.trim() ? lines(party.address, 48) * 2.5 : 0) +
      (party.mobile || party.gstin ? 2.5 : 0)
    : 0;
  const partyBlock = Math.max(14.2, 3 + partyLines);
  const deliveryAt = view.deliveryAt
    ? 2 + lines(`${view.deliveryAt.name} ${view.deliveryAt.address}`, 58) * 2.5
    : 0;
  const extraLines = challanExtras(view).map(({ label, value }) =>
    lines(value, Math.max(10, 33 - label.length)),
  );
  let extras = 1.6;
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
  return 140 - mast - partyBlock - deliveryAt - extras - bottom - fixed;
}

/** Splits rows into printed pages by height, never splitting a row. */
export function paginateChallanRows(
  rows: readonly DeliveryChallanRow[],
  spaceMm: number,
): DeliveryChallanRow[][] {
  const pages: DeliveryChallanRow[][] = [];
  let page: DeliveryChallanRow[] = [];
  let used = 0;
  for (const row of rows) {
    const need = challanRowHeightMm(row);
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

const DEFAULT_TERMS = [
  "1. Please do not mix different lots.",
  "2. Subject to Surat jurisdiction.",
];

const COLUMNS: { label: string; width: number; className?: string }[] = [
  { label: "Sr.", width: 4 },
  { label: "Box No.", width: 8 },
  { label: "Cheese", width: 7.5 },
  { label: "Gross Wt.", width: 9.5, className: "num" },
  { label: "Less Wt.", width: 8.5, className: "num" },
  { label: "Nett Wt.", width: 9.5, className: "num" },
  { label: "Denier", width: 24, className: "text" },
  { label: "Color", width: 19, className: "text" },
  { label: "Lot No.", width: 10 },
];

function multiline(text: string) {
  return escapeHtml(text.trim()).replace(/\s*\n\s*/g, "<br>");
}

function partyBlock(view: DeliveryChallanView) {
  const { party } = view;
  if (!party.printName) {
    return `<div class="party"><span class="ms">M/s,</span><span class="write-in"></span></div>`;
  }
  const contact = joinFilled(
    [
      party.mobile && `Mobile: ${party.mobile}`,
      party.gstin && `GSTIN: ${party.gstin}`,
    ],
    " · ",
  );
  return `<div class="party"><span class="ms">M/s,</span><strong class="party-name">${escapeHtml(party.name)}</strong>${party.address ? `<p class="party-address">${multiline(party.address)}</p>` : ""}${contact ? `<p class="party-contact">${escapeHtml(contact)}</p>` : ""}</div>`;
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
  const extras = challanExtras(view);
  const pageTotals = challanTotals(pageRows);
  const terms = firm.terms.trim()
    ? firm.terms
        .trim()
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
    : DEFAULT_TERMS;
  const registration = joinFilled(
    [
      firm.gstin && `GSTIN : ${escapeHtml(firm.gstin)}`,
      firm.pan && `PAN No. : ${escapeHtml(firm.pan)}`,
    ],
    "<br>",
  );
  let left = 0;
  const guides = COLUMNS.slice(0, -1)
    .map((column) => {
      left += column.width;
      return `<i style="left:${left}%"></i>`;
    })
    .join("");
  const body = pageRows
    .map(
      (row, index) =>
        `<tr><td>${firstSr + index}</td><td>${escapeHtml(boxCell(row.boxNo, row.bags))}</td><td>${row.cheese ?? ""}</td><td class="num">${printKg(row.grossKg)}</td><td class="num">${printKg(row.lessKg)}</td><td class="num">${printKg(row.netKg)}</td><td class="text">${escapeHtml(row.denier)}</td><td class="text">${escapeHtml(row.color)}</td><td>${escapeHtml(row.lotNo)}</td></tr>`,
    )
    .join("");
  const totalsRows: [string, string, boolean][] = [
    ["Total Box", String(totals.boxes), true],
    ["Total Cheese", String(totals.cheese), true],
    ["Total Gross Wt.", printKg(totals.grossKg), false],
    ["Total Less Wt.", printKg(totals.lessKg), false],
    ["Total Nett Wt.", printKg(totals.netKg), true],
  ];
  const pageNote =
    pageCount > 1
      ? ` · This page: ${pageTotals.boxes} boxes · Nett ${printKg(pageTotals.netKg)} kg`
      : "";
  const contact = firm.mobile ? `Contact No.: ${escapeHtml(firm.mobile)}` : "";
  const deliveryHeading = joinFilled(
    [
      view.deliveryAt?.name
        ? `<strong>${escapeHtml(view.deliveryAt.name)}</strong>`
        : "",
      view.deliveryAt?.address
        ? escapeHtml(view.deliveryAt.address.replace(/\s*\n\s*/g, ", "))
        : "",
    ],
    " · ",
  );
  return `<section class="copy" data-copy="${copy}">
<header class="mast"><div class="doc-title">${escapeHtml(view.title)}</div><div class="copy-mark">${copy.toUpperCase()}</div>${firmHeading(firm.name)}${firm.address || contact ? `<p class="firm-address">${joinFilled([multiline(firm.address), contact], "<br>")}</p>` : ""}</header>
<div class="frame">
<div class="party-row">${partyBlock(view)}<div class="number"><span>Challan No.</span><b>${escapeHtml(view.number)}</b><span>Date</span><b>${escapeHtml(printShortDate(view.date))}</b><span class="fy">${escapeHtml(view.financialYear)}</span></div></div>
${view.deliveryAt ? `<div class="delivery-at"><span>Consignee / Delivery At:</span> ${deliveryHeading || "—"}</div>` : ""}
<dl class="extras">${extras.map((extra) => `<div><dt>${escapeHtml(extra.label)}:</dt><dd>${escapeHtml(extra.value)}</dd></div>`).join("")}</dl>
<div class="table-zone"><div class="guides" aria-hidden="true">${guides}</div><table class="lines"><colgroup>${COLUMNS.map((column) => `<col style="width:${column.width}%">`).join("")}</colgroup><thead><tr>${COLUMNS.map((column) => `<th scope="col"${column.className ? ` class="${column.className}"` : ""}>${column.label}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>
<div class="bottom"><div class="bottom-left">${registration ? `<p class="registration">${registration}</p>` : ""}<p class="remarks"><b>Remarks:</b> ${multiline(view.remarks)}</p>${view.qrSvg ? `<figure class="qr">${view.qrSvg}<figcaption>Scan for electronic copy</figcaption></figure>` : ""}</div><div class="totals"><p class="totals-caption">${pageCount > 1 ? "Challan totals · all pages" : "Challan totals"} · kg</p>${totalsRows.map(([label, value, strong]) => `<span${strong ? ' class="strong"' : ""}>${label}</span><b${strong ? ' class="strong"' : ""}>${value}</b>`).join("")}</div></div>
<div class="signs"><div class="terms"><b>Terms &amp; Conditions:</b><br>${terms.map(escapeHtml).join("<br>")}</div><div class="receiver">Receiver's Sign.</div><div class="authorised"><strong>For ${escapeHtml(firm.name)}</strong><span>AUTHORISED SIGNATORY</span></div></div>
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
.party-row{display:grid;grid-template-columns:1fr 30mm;border-bottom:0.25mm solid CanvasText;flex-shrink:0}
.party{padding:1.2mm 1.5mm;min-height:11mm;overflow-wrap:anywhere}
.party .ms{margin-right:1mm}
.party-name{font-size:7.5pt}
.party-address,.party-contact{font-size:6pt;margin-top:0.4mm}
.write-in{display:inline-block;width:60mm;border-bottom:0.2mm solid CanvasText;height:3mm;vertical-align:bottom}
.number{border-left:0.25mm solid CanvasText;padding:1.2mm 1.5mm;display:grid;grid-template-columns:auto 1fr;gap:0.4mm 1.5mm;align-items:baseline;align-content:start}
.number b{font-size:8.5pt;text-align:right;overflow-wrap:anywhere}
.number .fy{grid-column:1/-1;text-align:right;font-weight:700;font-size:6pt}
.delivery-at{padding:0.8mm 1.5mm;border-bottom:0.25mm solid CanvasText;font-size:6pt;overflow-wrap:anywhere;flex-shrink:0}
.extras{display:grid;grid-template-columns:1fr 1fr;margin:0;padding:0.6mm 1.5mm;column-gap:3mm;border-bottom:0.25mm solid CanvasText;font-size:6pt;flex-shrink:0}
.extras div{display:flex;gap:1mm;min-height:3.3mm;align-items:baseline}
.extras dt{white-space:nowrap}
.extras dd{margin:0;flex:1;font-weight:700;border-bottom:0.15mm dotted CanvasText;overflow-wrap:anywhere}
.table-zone{flex:1;min-height:0;position:relative}
.guides{position:absolute;inset:0;pointer-events:none}
.guides i{position:absolute;top:0;bottom:0;border-left:0.2mm solid CanvasText}
.lines{width:100%;border-collapse:collapse;table-layout:fixed;font-size:6pt;line-height:2.55mm;position:relative}
.lines th{font-size:5.5pt;line-height:1.15;font-weight:700;padding:0.6mm 0.3mm;height:6mm;border-bottom:0.4mm solid CanvasText;text-align:center;vertical-align:middle}
.lines td{padding:0.4mm 0.6mm;text-align:center;vertical-align:top;overflow-wrap:anywhere}
.lines .num{text-align:right}
.lines .text{text-align:left}
.bottom{display:grid;grid-template-columns:1fr 38mm;border-top:0.25mm solid CanvasText;flex-shrink:0}
.bottom-left{padding:1mm 1.5mm;display:flex;flex-direction:column;gap:0.8mm;position:relative;min-width:0}
.registration{font-weight:700}
.remarks,.terms{overflow-wrap:anywhere}
.qr{position:absolute;right:1mm;bottom:0.8mm;margin:0;width:13mm;text-align:center}
.qr svg{display:block;width:13mm;height:13mm}
.qr figcaption{font-size:3.8pt;line-height:1.1}
.bottom-left:has(.qr){padding-right:16mm}
.totals{border-left:0.25mm solid CanvasText;padding:0.8mm 1.5mm;display:grid;grid-template-columns:1fr auto;gap:0.2mm 1.5mm;align-content:start}
.totals-caption{grid-column:1/-1;font-size:5.5pt;font-weight:700}
.totals b{text-align:right;font-weight:400}
.totals .strong{font-weight:700}
.signs{display:grid;grid-template-columns:1fr 17mm 31mm;gap:1.5mm;border-top:0.25mm solid CanvasText;padding:0.8mm 1.5mm;min-height:12mm;font-size:5.8pt;line-height:1.3;flex-shrink:0}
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
      terms: take("Terms & Conditions", view.firm.terms, 30, 4),
    },
    party: {
      ...view.party,
      address: view.party.printName
        ? take("Party address", view.party.address, 45, 5)
        : "",
    },
    deliveryAt: view.deliveryAt && {
      ...view.deliveryAt,
      address: take("Delivery address", view.deliveryAt.address, 58, 5),
    },
    remarks: take("Remarks", view.remarks, view.qrSvg ? 24 : 40, 6),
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
${view.party.printName ? `<p>M/s, ${escapeHtml(view.party.name)}</p>` : ""}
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
  const totals = challanTotals(view.rows);
  const { compact, pages: details } = additionalDetails(view);
  const pages = paginateChallanRows(view.rows, challanRowSpaceMm(compact));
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
