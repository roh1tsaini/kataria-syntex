/**
 * The printed challan as a PDF: two copies side by side on one A5 landscape
 * sheet (Original | Duplicate), with an optional Triplicate on its own sheet.
 * Loaded on demand (`operation-print.ts`), because it carries the PDF library.
 *
 * Every block is measured at its real letter widths first, and the rows get
 * the height that is left, so nothing overflows a cell or reaches the totals.
 */
import { PDFDocument, PrintScaling } from "@cantoo/pdf-lib";
import {
  challanColumns,
  challanExtras,
  challanTotals,
  firmContactLine,
  packCell,
  packPrint,
  paginateChallanRows,
  partyContactLine,
  registrationLines,
  type ChallanCopy,
  type DeliveryChallanRow,
  type DeliveryChallanView,
} from "@kataria-syntex/shared/challan-paper";
import { printKg, printShortDate } from "@kataria-syntex/shared/print-format";
import {
  lineHeight,
  PdfInk,
  PT_PER_MM,
  type PdfSheet,
  type TextLine,
  type TextStyle,
} from "./pdf-ink";

// ── The paper, in millimetres ───────────────────────────────────────────────

const SHEET = { width: 210, height: 148 };
const COPY_WIDTH = SHEET.width / 2;
const MARGIN = { side: 4.5, top: 4.5, bottom: 3.5 };
/** Outer width of the ruled frame, and the room inside its border. */
const FRAME_WIDTH = COPY_WIDTH - MARGIN.side * 2;
const FRAME_LINE = 0.3;
const INNER_WIDTH = FRAME_WIDTH - FRAME_LINE * 2;
const RULE = 0.25;
const PAD = 1.5;
/** Room beside the firm name for the title and the copy mark. */
const MAST_SIDE = 17;
const MAST_WIDTH = FRAME_WIDTH - MAST_SIDE * 2;
const NUMBER_WIDTH = 37;
const TOTALS_WIDTH = 38;
const SIGN_WIDTH = 31;
const RECEIVER_WIDTH = 17;
const HEAD_HEIGHT = 6.3;
const HEAD_RULE = 0.4;
const CELL_PAD = { x: 0.8, y: 0.4 };
/** A cell with more lines than this prints smaller instead of taller. */
const CELL_LINES = 6;
const SMALLEST_CELL = 4;
/** Names never print smaller than this, in points. */
const SMALLEST_NAME = 3.5;
/** Lines of continued text on one continuation page. */
const DETAIL_LINES = 29;

const text = (
  size: number,
  leading = 1.25,
  face: TextStyle["face"] = "sans",
): TextStyle => ({ size, leading, face });

const BODY = text(6.5);
const STYLE = {
  title: text(6.5, 1.25, "serifBold"),
  mark: { ...text(5.5, 1.25, "sansBold"), tracking: 0.04 },
  firm: { ...text(15, 1.05, "serifBold"), tracking: -0.02 },
  firmLong: { ...text(10, 1.05, "serifBold"), tracking: -0.02 },
  firmAddress: text(5.5, 1.3),
  partyName: text(7.5, 1.25, "sansBold"),
  small: text(6),
  smallBold: text(6, 1.25, "sansBold"),
  number: text(8, 1.25, "sansBold"),
  strong: text(6.5, 1.25, "sansBold"),
  head: text(5.2, 1.2, "sansBold"),
  cell: text(6, (2.55 * PT_PER_MM) / 6),
  caption: text(5.5, 1.25, "sansBold"),
  sign: text(5.8, 1.3),
  signBold: text(5.8, 1.3, "sansBold"),
  signFirm: text(7, 1.15, "serifBold"),
  signRole: text(5.5, 1.3),
  foot: text(5.3),
  detailTitle: text(10, 1.25, "sansBold"),
  detail: text(8, (3.5 * PT_PER_MM) / 8),
} satisfies Record<string, TextStyle>;

const CONTINUED = "See continuation pages.";

/** The most lines each free text may take before it moves to its own page. */
type Limits = {
  firmAddress: number;
  partyAddress: number;
  order: number;
  remarks: number;
  terms: number;
};

const ROOMY: Limits = {
  firmAddress: 5,
  partyAddress: 5,
  order: 4,
  remarks: 6,
  terms: 4,
};
/** For a sheet whose texts together would leave the rows no room. */
const TIGHT: Limits = {
  firmAddress: 1,
  partyAddress: 1,
  order: 1,
  remarks: 2,
  terms: 2,
};
/** Rows always get at least this much of the sheet, in millimetres. */
const LEAST_ROW_SPACE = 20;

type Cell = { lines: TextLine[]; style: TextStyle };
type Row = { source: DeliveryChallanRow; cells: Cell[]; height: number };
type Detail = { label: string; text: string };

/** Everything that prints the same on each sheet, measured once. */
type Layout = ReturnType<typeof measure>;

/** `style` with the line height that sets it on the baseline of a neighbour. */
const onBaselineOf = (style: TextStyle, neighbour: TextStyle): TextStyle => ({
  ...style,
  leading:
    (neighbour.size * neighbour.leading +
      0.693 * (neighbour.size - style.size)) /
    style.size,
});

const stack = (lines: readonly TextLine[], style: TextStyle) =>
  lines.length * lineHeight(style);

/**
 * Wraps a name that must print whole: letters get smaller instead of the block
 * growing past `most` lines.
 */
function wrapName(
  ink: PdfInk,
  value: string,
  base: TextStyle,
  width: number,
  most: number,
  indent = 0,
): Cell {
  let style = base;
  let lines = ink.wrap(value, style, width, { indent });
  while (lines.length > most && style.size > SMALLEST_NAME) {
    style = { ...style, size: style.size - 0.5 };
    lines = ink.wrap(value, style, width, { indent });
  }
  return { lines, style };
}

function measure(ink: PdfInk, view: DeliveryChallanView, limits: Limits) {
  const { firm, party } = view;
  const details: Detail[] = [];
  const take = (
    label: string,
    value: string,
    style: TextStyle,
    width: number,
    most: number,
    indent = 0,
  ): TextLine[] => {
    const lines = ink.wrap(value, style, width, { indent });
    if (lines.length <= most) return lines;
    details.push({ label, text: value });
    return ink.wrap(CONTINUED, style, width, { indent });
  };

  // Masthead
  const title = wrapName(ink, view.title, STYLE.title, MAST_SIDE - 1, 5);
  const firmName = wrapName(
    ink,
    firm.name,
    firm.name.length > 40 ? STYLE.firmLong : STYLE.firm,
    MAST_WIDTH,
    4,
  );
  const firmAddress = [
    ...take(
      "Firm address",
      firm.address,
      STYLE.firmAddress,
      MAST_WIDTH,
      limits.firmAddress,
    ),
    ...ink.wrap(firmContactLine(firm), STYLE.firmAddress, MAST_WIDTH),
  ];
  const mastHeight =
    Math.max(
      stack(title.lines, title.style),
      stack(firmName.lines, firmName.style) +
        (firmAddress.length ? 0.6 + stack(firmAddress, STYLE.firmAddress) : 0),
    ) + 1.5;

  // Party and number
  const partyWidth = INNER_WIDTH - NUMBER_WIDTH - PAD * 2;
  const toWidth = ink.width("M/s,", BODY) + 1;
  const partyName = wrapName(
    ink,
    party.name,
    STYLE.partyName,
    partyWidth,
    3,
    toWidth,
  );
  const partyAddress = take(
    "Party address",
    party.address,
    STYLE.small,
    partyWidth,
    limits.partyAddress,
  );
  const partyContact = ink.wrap(
    partyContactLine(party),
    STYLE.small,
    partyWidth,
  );
  const numberLabel = ink.width("Challan No.", BODY) + PAD;
  const numberWidth = NUMBER_WIDTH - RULE - PAD * 2 - numberLabel;
  const numberFit = ink.fit(view.number, STYLE.number, numberWidth);
  const number = wrapName(
    ink,
    view.number,
    { ...numberFit, size: Math.max(numberFit.size, 6) },
    numberWidth,
    2,
  );
  const rowGap = 0.4;
  const numberHeight = Math.max(
    lineHeight(STYLE.number),
    stack(number.lines, number.style),
  );
  const partyHeight =
    Math.max(
      11,
      2.4 +
        stack(partyName.lines, partyName.style) +
        (partyAddress.length ? 0.4 + stack(partyAddress, STYLE.small) : 0) +
        (partyContact.length ? 0.4 + stack(partyContact, STYLE.small) : 0),
      2.4 +
        numberHeight +
        lineHeight(STYLE.number) +
        lineHeight(STYLE.smallBold) +
        rowGap * 2,
    ) + RULE;

  // Order reference
  const extras = challanExtras(view).map(({ label, value }) => {
    const labelWidth = ink.width(`${label}:`, STYLE.small) + 1;
    const half = (INNER_WIDTH - PAD * 2 - 3) / 2;
    const short = ink.wrap(value, STYLE.smallBold, half - labelWidth);
    // A long list of orders takes the whole row instead of half of it.
    const width = short.length > 1 ? INNER_WIDTH - PAD * 2 : half;
    return {
      label: `${label}:`,
      labelWidth,
      width,
      lines: take(
        label,
        value,
        STYLE.smallBold,
        width - labelWidth,
        limits.order,
      ),
    };
  });
  const extrasHeight = extras.length
    ? extras.reduce(
        (sum, { lines }) => sum + Math.max(3.3, stack(lines, STYLE.smallBold)),
        1.2,
      ) + RULE
    : 0;

  // Registration, remarks and totals
  const pack = packPrint(view.rows);
  const totals = challanTotals(view.rows);
  const totalLines: [label: string, value: string, strong: boolean][] = [
    [pack.total, String(totals.boxes), true],
    ["Total Cones", String(totals.cheese), true],
    ["Total Gross Wt.", printKg(totals.grossKg), false],
    ["Total Tare Wt.", printKg(totals.lessKg), false],
    ["Total Net Wt.", printKg(totals.netKg), true],
  ];
  const leftWidth = INNER_WIDTH - TOTALS_WIDTH - PAD * 2;
  const registration = registrationLines(firm).flatMap((line) =>
    ink.wrap(line, STYLE.strong, leftWidth),
  );
  const remarksLabel = ink.width("Remarks: ", STYLE.strong);
  const remarks = take(
    "Remarks",
    view.remarks,
    BODY,
    leftWidth,
    limits.remarks,
    remarksLabel,
  );
  const totalsHeight =
    1.6 +
    lineHeight(STYLE.caption) +
    totalLines.length * (lineHeight(BODY) + 0.2);
  const bottomHeight =
    Math.max(
      2 +
        (registration.length ? stack(registration, STYLE.strong) + 0.8 : 0) +
        Math.max(1, remarks.length) * lineHeight(BODY),
      totalsHeight,
    ) + RULE;

  // Terms and signatures
  const termsWidth =
    INNER_WIDTH - PAD * 2 - RECEIVER_WIDTH - SIGN_WIDTH - 1.5 * 2;
  const terms = take(
    "Terms & Conditions",
    firm.terms,
    STYLE.sign,
    termsWidth,
    limits.terms,
  );
  const signFirm = wrapName(
    ink,
    `For ${firm.name}`,
    STYLE.signFirm,
    SIGN_WIDTH,
    4,
  );
  const signsHeight =
    Math.max(
      12,
      1.6 + (terms.length ? (terms.length + 1) * lineHeight(STYLE.sign) : 0),
      1.6 + stack(signFirm.lines, signFirm.style) + lineHeight(STYLE.signRole),
    ) + RULE;

  const footHeight = 0.7 + lineHeight(STYLE.foot);
  const frameHeight =
    SHEET.height - MARGIN.top - MARGIN.bottom - mastHeight - footHeight;
  const rowSpace =
    frameHeight -
    FRAME_LINE * 2 -
    partyHeight -
    extrasHeight -
    HEAD_HEIGHT -
    bottomHeight -
    signsHeight;
  return {
    ink,
    view,
    pack,
    columns: challanColumns(pack),
    details,
    title,
    firmName,
    firmAddress,
    mastHeight,
    toWidth,
    partyName,
    partyAddress,
    partyContact,
    partyHeight,
    number,
    numberHeight,
    extras,
    extrasHeight,
    registration,
    remarksLabel,
    remarks,
    totalLines,
    bottomHeight,
    terms,
    termsWidth,
    signFirm,
    signsHeight,
    footHeight,
    frameHeight,
    rowSpace,
  };
}

// ── Rows ────────────────────────────────────────────────────────────────────

/**
 * Wraps a cell at its own size. Letters get a little smaller when that keeps a
 * box number or a word whole, and smaller still when the cell would grow past
 * six lines.
 */
function wrapCell(ink: PdfInk, value: string, width: number): Cell {
  const sizes = [STYLE.cell.size, 5.5, 5];
  const whole = sizes.find((size) =>
    ink.keepsWords(value, { ...STYLE.cell, size }, width),
  );
  let style: TextStyle = { ...STYLE.cell, size: whole ?? STYLE.cell.size };
  let lines = ink.wrap(value, style, width);
  while (lines.length > CELL_LINES && style.size > SMALLEST_CELL) {
    style = { ...style, size: style.size - 0.5 };
    lines = ink.wrap(value, style, width);
  }
  return { lines, style };
}

/** A number never breaks across lines, so a long one prints smaller. */
function numberCell(ink: PdfInk, value: string, width: number): Cell {
  const style = ink.fit(value, STYLE.cell, width);
  return { lines: value ? ink.wrap(value, style, width + 1) : [], style };
}

function measureRow(
  { ink, pack, columns }: Layout,
  row: DeliveryChallanRow,
  serial: number,
): Row {
  const room = (index: number, pad = CELL_PAD.x) =>
    (INNER_WIDTH * (columns[index]?.width ?? 0)) / 100 - pad * 2;
  const cells = [
    // The narrow serial column keeps three digits on one line.
    numberCell(ink, String(serial), room(0, 0.35)),
    wrapCell(ink, packCell(row, pack.mixed), room(1)),
    numberCell(ink, row.cheese === null ? "" : String(row.cheese), room(2)),
    numberCell(ink, printKg(row.grossKg), room(3)),
    numberCell(ink, printKg(row.lessKg), room(4)),
    numberCell(ink, printKg(row.netKg), room(5)),
    wrapCell(ink, row.denier, room(6)),
    wrapCell(ink, row.color, room(7)),
    wrapCell(ink, row.lotNo, room(8)),
  ];
  const tallest = Math.max(
    lineHeight(STYLE.cell),
    ...cells.map(({ lines, style }) => stack(lines, style)),
  );
  return { source: row, cells, height: tallest + CELL_PAD.y * 2 };
}

// ── Drawing ─────────────────────────────────────────────────────────────────

type PageInfo = { copy: ChallanCopy; page: number; pages: number };

function drawMast(
  sheet: PdfSheet,
  layout: Layout,
  left: number,
  copy: ChallanCopy,
): void {
  const { ink, title, firmName, firmAddress } = layout;
  const top = MARGIN.top;
  sheet.lines(title.lines, title.style, left, top);
  const mark = copy.toUpperCase();
  const markWidth = ink.width(mark, STYLE.mark) + 2 + 0.6;
  const markHeight = lineHeight(STYLE.mark) + 0.8 + 0.6;
  const markLeft = left + FRAME_WIDTH - markWidth;
  sheet.box(markLeft, top, markWidth, markHeight, FRAME_LINE);
  sheet.line(mark, STYLE.mark, markLeft + 1.3, top + 0.7);
  const middle = left + FRAME_WIDTH / 2;
  const y = sheet.lines(firmName.lines, firmName.style, middle, top, "center");
  sheet.lines(firmAddress, STYLE.firmAddress, middle, y + 0.6, "center");
}

function drawFoot(
  sheet: PdfSheet,
  { ink, view }: Layout,
  left: number,
  info: PageInfo,
  note = "",
): void {
  const top = SHEET.height - MARGIN.bottom - lineHeight(STYLE.foot);
  const pages = `Page ${info.page} of ${info.pages}`;
  sheet.line(pages, STYLE.foot, left + FRAME_WIDTH, top, "right");
  const words = `Challan No. ${view.number} · ${info.copy}${note}`;
  const room = FRAME_WIDTH - ink.width(pages, STYLE.foot) - 2;
  sheet.line(words, ink.fit(words, STYLE.foot, room), left, top);
}

/** Party on the left, challan number and date on the right. */
function drawParty(
  sheet: PdfSheet,
  layout: Layout,
  x: number,
  top: number,
): void {
  const { view, toWidth, partyName, partyAddress, partyContact } = layout;
  const left = x + PAD;
  let y = top + 1.2;
  // Both sit on the first line; the smaller word is lowered onto its baseline.
  sheet.line("M/s,", onBaselineOf(BODY, partyName.style), left, y);
  sheet.lines(partyName.lines.slice(0, 1), partyName.style, left + toWidth, y);
  y += lineHeight(partyName.style);
  y = sheet.lines(partyName.lines.slice(1), partyName.style, left, y);
  if (partyAddress.length)
    y = sheet.lines(partyAddress, STYLE.small, left, y + 0.4);
  sheet.lines(partyContact, STYLE.small, left, y + 0.4);

  const split = x + INNER_WIDTH - NUMBER_WIDTH;
  sheet.rule(
    split + RULE / 2,
    top,
    split + RULE / 2,
    top + layout.partyHeight,
    RULE,
  );
  const labelLeft = split + RULE + PAD;
  const right = x + INNER_WIDTH - PAD;
  const labelStyle = onBaselineOf(BODY, STYLE.number);
  y = top + 1.2;
  sheet.line("Challan No.", labelStyle, labelLeft, y);
  sheet.lines(layout.number.lines, layout.number.style, right, y, "right");
  y += layout.numberHeight + 0.4;
  sheet.line("Date", labelStyle, labelLeft, y);
  y = sheet.line(printShortDate(view.date), STYLE.number, right, y, "right");
  sheet.line(view.financialYear, STYLE.smallBold, right, y + 0.4, "right");
}

function drawExtras(
  sheet: PdfSheet,
  { extras }: Layout,
  x: number,
  top: number,
): void {
  let y = top + 0.6;
  for (const { label, labelWidth, width, lines } of extras) {
    const left = x + PAD;
    sheet.line(label, STYLE.small, left, y);
    const end = sheet.lines(lines, STYLE.smallBold, left + labelWidth, y);
    sheet.rule(
      left + labelWidth,
      end + 0.1,
      left + width,
      end + 0.1,
      0.15,
      [0.15, 0.3],
    );
    y = Math.max(y + 3.3, end);
  }
}

function drawTable(
  sheet: PdfSheet,
  layout: Layout,
  x: number,
  top: number,
  bottom: number,
  rows: readonly Row[],
): void {
  const { columns, view, ink } = layout;
  const edges = columns.reduce<number[]>(
    (found, { width }) => [
      ...found,
      (found.at(-1) ?? x) + (INNER_WIDTH * width) / 100,
    ],
    [x],
  );
  const column = (index: number) => ({
    left: edges[index] ?? x,
    right: edges[index + 1] ?? x + INNER_WIDTH,
    align: columns[index]?.align,
  });
  for (const edge of edges.slice(1, -1))
    sheet.rule(edge, top, edge, bottom, 0.2);
  for (const [index, { label }] of columns.entries()) {
    const { left, right, align } = column(index);
    const room = right - left - 0.6;
    const words = ink.wrap(label, STYLE.head, room);
    const y =
      top + (HEAD_HEIGHT - HEAD_RULE / 2 - stack(words, STYLE.head)) / 2;
    if (align === "left") sheet.lines(words, STYLE.head, left + CELL_PAD.x, y);
    else if (align === "right")
      sheet.lines(words, STYLE.head, right - CELL_PAD.x, y, "right");
    else sheet.lines(words, STYLE.head, (left + right) / 2, y, "center");
  }
  const headLine = top + HEAD_HEIGHT - HEAD_RULE / 2;
  sheet.rule(x, headLine, x + INNER_WIDTH, headLine, HEAD_RULE);

  let y = top + HEAD_HEIGHT;
  for (const [index, row] of rows.entries()) {
    const previous = rows[index - 1];
    if (
      view.groupByLot &&
      previous &&
      previous.source.lotNo !== row.source.lotNo
    )
      sheet.rule(x, y, x + INNER_WIDTH, y, RULE);
    for (const [at, { lines, style }] of row.cells.entries()) {
      const { left, right, align } = column(at);
      // A smaller number still sits in the middle of its line.
      const slack =
        lines.length === 1 ? lineHeight(STYLE.cell) - lineHeight(style) : 0;
      const cellTop = y + CELL_PAD.y + slack / 2;
      if (align === "left")
        sheet.lines(lines, style, left + CELL_PAD.x, cellTop);
      else if (align === "right")
        sheet.lines(lines, style, right - CELL_PAD.x, cellTop, "right");
      else sheet.lines(lines, style, (left + right) / 2, cellTop, "center");
    }
    y += row.height;
  }
}

function drawBottom(
  sheet: PdfSheet,
  layout: Layout,
  x: number,
  top: number,
  pages: number,
): void {
  const { ink, registration, remarksLabel, remarks, totalLines } = layout;
  const left = x + PAD;
  let y = top + 1;
  if (registration.length)
    y = sheet.lines(registration, STYLE.strong, left, y) + 0.8;
  sheet.line("Remarks:", STYLE.strong, left, y);
  sheet.lines(remarks.slice(0, 1), BODY, left + remarksLabel, y);
  sheet.lines(remarks.slice(1), BODY, left, y + lineHeight(BODY));

  const split = x + INNER_WIDTH - TOTALS_WIDTH;
  sheet.rule(
    split + RULE / 2,
    top,
    split + RULE / 2,
    top + layout.bottomHeight - RULE,
    RULE,
  );
  const labelLeft = split + RULE + PAD;
  const right = x + INNER_WIDTH - PAD;
  const caption = `${pages > 1 ? "Challan totals · all pages" : "Challan totals"} · kg`;
  y = sheet.line(
    caption,
    ink.fit(caption, STYLE.caption, right - labelLeft),
    labelLeft,
    top + 0.8,
  );
  for (const [label, value, strong] of totalLines) {
    const style = strong ? STYLE.strong : BODY;
    y += 0.2;
    sheet.line(label, style, labelLeft, y);
    const room = right - labelLeft - ink.width(label, style) - 1;
    sheet.line(value, ink.fit(value, style, room), right, y, "right");
    y += lineHeight(BODY);
  }
}

function drawSigns(
  sheet: PdfSheet,
  layout: Layout,
  x: number,
  top: number,
): void {
  const { terms, termsWidth, signFirm } = layout;
  const left = x + PAD;
  const right = x + INNER_WIDTH - PAD;
  const end = top + layout.signsHeight - RULE - 0.8;
  if (terms.length) {
    const y = sheet.line(
      "Terms & Conditions:",
      STYLE.signBold,
      left,
      top + 0.8,
    );
    sheet.lines(terms, STYLE.sign, left, y);
  }
  const receiverLeft = terms.length ? left + termsWidth + 1.5 : left;
  const receiverRight = right - SIGN_WIDTH - 1.5;
  sheet.line(
    "Receiver's Sign.",
    STYLE.sign,
    (receiverLeft + receiverRight) / 2,
    end - lineHeight(STYLE.sign),
    "center",
  );
  sheet.lines(signFirm.lines, signFirm.style, right, top + 0.8, "right");
  sheet.line(
    "AUTHORISED SIGNATORY",
    STYLE.signRole,
    right,
    end - lineHeight(STYLE.signRole),
    "right",
  );
}

/** One copy of one page of rows. */
function drawCopy(
  sheet: PdfSheet,
  layout: Layout,
  offset: number,
  info: PageInfo,
  rows: readonly Row[],
): void {
  const left = offset + MARGIN.side;
  drawMast(sheet, layout, left, info.copy);
  const frameTop = MARGIN.top + layout.mastHeight;
  sheet.box(left, frameTop, FRAME_WIDTH, layout.frameHeight, FRAME_LINE, 0.8);
  const x = left + FRAME_LINE;
  /** A full-width rule that closes the block above `y`. */
  const close = (y: number) =>
    sheet.rule(x, y - RULE / 2, x + INNER_WIDTH, y - RULE / 2, RULE);

  let y = frameTop + FRAME_LINE;
  drawParty(sheet, layout, x, y);
  y += layout.partyHeight;
  close(y);
  if (layout.extras.length) {
    drawExtras(sheet, layout, x, y);
    y += layout.extrasHeight;
    close(y);
  }
  const signsTop =
    frameTop + layout.frameHeight - FRAME_LINE - layout.signsHeight;
  const bottomTop = signsTop - layout.bottomHeight;
  drawTable(sheet, layout, x, y, bottomTop, rows);
  close(bottomTop + RULE);
  drawBottom(sheet, layout, x, bottomTop + RULE, info.pages);
  close(signsTop + RULE);
  drawSigns(sheet, layout, x, signsTop + RULE);

  const here = challanTotals(rows.map(({ source }) => source));
  drawFoot(
    sheet,
    layout,
    left,
    info,
    info.pages > 1
      ? ` · This page: ${here.boxes} ${layout.pack.plural} · Net ${printKg(here.netKg)} kg`
      : "",
  );
}

/** One copy of a page of texts too long for the challan itself. */
function drawDetails(
  sheet: PdfSheet,
  layout: Layout,
  offset: number,
  info: PageInfo,
  lines: readonly TextLine[],
): void {
  const { ink, view } = layout;
  const left = offset + MARGIN.side;
  drawMast(sheet, layout, left, info.copy);
  let y = MARGIN.top + layout.mastHeight;
  const label = "Challan No. ";
  const day = ` · ${view.financialYear} · ${printShortDate(view.date)}`;
  const numberLeft = left + ink.width(label, BODY);
  const room = FRAME_WIDTH - ink.width(label + day, BODY);
  const numberStyle = ink.fit(view.number, STYLE.strong, room);
  sheet.line(label, BODY, left, y);
  sheet.line(view.number, numberStyle, numberLeft, y);
  const dayLeft = numberLeft + ink.width(ink.clean(view.number), numberStyle);
  y = sheet.line(day, BODY, dayLeft, y);
  y = sheet.lines(
    ink.wrap(`M/s, ${view.party.name}`, BODY, FRAME_WIDTH),
    BODY,
    left,
    y,
  );
  y = sheet.line("Challan continuation", STYLE.detailTitle, left, y + 3) + 3;
  sheet.lines(lines, STYLE.detail, left, y);
  drawFoot(sheet, layout, left, info);
}

/** The continued texts, each under its own name, cut into pages. */
function detailPages(layout: Layout): TextLine[][] {
  const { ink, details, view } = layout;
  const lines = details.flatMap(({ label, text: value }, index) => [
    ...(index > 0
      ? ink.wrap(" ", STYLE.detail, 1, { keepBlankLines: true })
      : []),
    ...ink.wrap(label, STYLE.detail, FRAME_WIDTH),
    ...ink.wrap(value, STYLE.detail, FRAME_WIDTH, { keepBlankLines: true }),
  ]);
  const head =
    MARGIN.top +
    layout.mastHeight +
    lineHeight(BODY) +
    stack(ink.wrap(`M/s, ${view.party.name}`, BODY, FRAME_WIDTH), BODY) +
    6 +
    lineHeight(STYLE.detailTitle);
  const room = SHEET.height - MARGIN.bottom - layout.footHeight - head;
  const most = Math.max(
    1,
    Math.min(DETAIL_LINES, Math.floor(room / lineHeight(STYLE.detail))),
  );
  const pages: TextLine[][] = [];
  for (let start = 0; start < lines.length; start += most)
    pages.push(lines.slice(start, start + most));
  return pages;
}

/**
 * Every content page prints as one A5 landscape sheet with Original on the
 * left and Duplicate on the right. A Triplicate prints on the following
 * sheet, its right half left blank. Continuation pages repeat the firm, party
 * and number; the totals stack always shows the whole challan.
 */
export async function challanPdf(
  view: DeliveryChallanView,
): Promise<Uint8Array<ArrayBuffer>> {
  const document = await PDFDocument.create();
  const ink = PdfInk.create(document);
  const roomy = measure(ink, view, ROOMY);
  const layout =
    roomy.rowSpace < LEAST_ROW_SPACE ? measure(ink, view, TIGHT) : roomy;

  const pages = paginateChallanRows(
    view.rows.map((row, index) => measureRow(layout, row, index + 1)),
    layout.rowSpace,
  );
  const details = detailPages(layout);
  const count = pages.length + details.length;
  const paired = view.copies.filter((copy) => copy !== "Triplicate");
  const extra = view.copies.includes("Triplicate");

  const print = (
    page: number,
    draw: (sheet: PdfSheet, offset: number, info: PageInfo) => void,
  ) => {
    const sheetFor = (copies: readonly ChallanCopy[]) => {
      const sheet = ink.page(SHEET.width, SHEET.height);
      // Where the sheet is folded and cut between the two copies.
      sheet.rule(COPY_WIDTH, 0, COPY_WIDTH, SHEET.height, 0.2, [0.6, 0.6]);
      copies.forEach((copy, index) =>
        draw(sheet, index * COPY_WIDTH, { copy, page, pages: count }),
      );
      sheet.finish();
    };
    sheetFor(paired);
    if (extra) sheetFor(["Triplicate"]);
  };
  pages.forEach((rows, index) => {
    print(index + 1, (sheet, offset, info) =>
      drawCopy(sheet, layout, offset, info, rows),
    );
  });
  details.forEach((lines, index) => {
    print(pages.length + index + 1, (sheet, offset, info) =>
      drawDetails(sheet, layout, offset, info, lines),
    );
  });

  document.setTitle(`${view.title} ${view.number}`, {
    showInWindowTitleBar: true,
  });
  document.setAuthor(view.firm.name);
  document.setLanguage("en-IN");
  // The sheet is already A5 to the millimetre, so a printer must not resize it.
  document.catalog
    .getOrCreateViewerPreferences()
    .setPrintScaling(PrintScaling.None);
  await ink.finish();
  // One pass: waiting between objects only helps files of thousands of pages.
  const bytes = await document.save({ objectsPerTick: Infinity });
  return new Uint8Array(bytes);
}
