/**
 * Carton labels as a PDF: one for every box row of a challan, six to an A4
 * sheet, to be cut apart. The branded label has our firm in its heading and the
 * party in a row of its own. The other one has the party in the heading, and the
 * firm is not handed to this module for it, so its name cannot reach the file.
 */
import { PDFDocument, PrintScaling } from "@cantoo/pdf-lib";
import type { DeliveryChallanRow } from "@kataria-syntex/shared/challan-paper";
import { printKg } from "@kataria-syntex/shared/print-format";
import { labelFaces, type LabelFonts } from "./label-faces";
import {
  lineHeight,
  PdfInk,
  type LabelFace,
  type PdfSheet,
  type TextLine,
  type TextStyle,
} from "./pdf-ink";

export type LabelSheets = {
  /** The file's own title, such as "Labels DC1-2". */
  title: string;
  /** Our firm's name on the branded label, and left out on the other. */
  firm?: string;
  party: string;
  rows: readonly DeliveryChallanRow[];
};

// ── The sheet, in millimetres ───────────────────────────────────────────────

const SHEET = { width: 210, height: 297 };
const ACROSS = 2;
const DOWN = 3;
const PER_SHEET = ACROSS * DOWN;
const PART = { width: SHEET.width / ACROSS, height: SHEET.height / DOWN };
/** The 96 by 88.5 mm label stands in the middle of its part, and its ruled
 *  frame this far inside the label. */
const LABEL = { width: 96, height: 88.5 };
const FRAME = { x: 4, y: 2.75, width: 88, height: 83 };
/** Most printers leave this much of the sheet's edge blank. */
const UNPRINTED = 5;

// ── The label ───────────────────────────────────────────────────────────────

/** One pixel of the approved page, which is how its thin lines print. */
const RULE = 25.4 / 96;
const TOP_RULE = 1.6;
const INNER = FRAME.width - RULE * 2;
const PAD = 3.8;
const GAP = 2.4;
/** One of the three equal columns. Cheese and shade start on the third. */
const COLUMN = (INNER - 2 * PAD - 2 * GAP) / 3;
const WIDE = COLUMN * 2 + GAP;
const LOT_WIDTH = COLUMN + 2 * PAD;
const BOX = { rule: 0.25, radius: 1, x: 2.2 };
/** Long names step down to this size on whole words. Below it they may break. */
const SMALL = 8;
const SMALLEST = 3;

const face = (
  name: LabelFace,
  size: number,
  leading: number,
  tracking = 0,
): TextStyle => ({ face: name, size, leading, tracking });

const CAPTION = face("500", 6.8, 1.2, 0.06);
const VALUE = face("600", 12.5, 1.12, -0.01);
const NOTE = face("500", 7.8, 1);
const NOTE_HEAD = face("700", 7.8, 1);
const NOTE_WORDS = ["Note:", " Please do not mix different lots."] as const;

/** Our own name takes a slimmer heading, so the party gets a row of its own. */
const PLAIN = {
  heading: 18,
  name: face("800", 20, 1.08, -0.025),
  nameLines: 2,
  lotCaption: 0.9,
  top: 4.4,
  bottom: 2.6,
  number: face("700", 40, 0.78, -0.045),
  cheese: face("700", 20, 0.8, -0.03),
  weight: 14,
  box: { top: 1.5, bottom: 1.6 },
};
const BRANDED: typeof PLAIN = {
  heading: 12.5,
  name: face("800", 17, 1.08, -0.025),
  nameLines: 1,
  lotCaption: 0.5,
  top: 3,
  bottom: 2.2,
  number: face("700", 33, 0.78, -0.045),
  cheese: face("700", 18, 0.8, -0.03),
  weight: 13.5,
  box: { top: 1.2, bottom: 1.3 },
};
const PARTY = face("700", 16, 1.1, -0.02);

type Block = { lines: TextLine[]; style: TextStyle };

const heightOf = ({ lines, style }: Block) => lines.length * lineHeight(style);

/** Lines of even length: the narrowest block that takes no extra line. */
function balanced(
  ink: PdfInk,
  value: string,
  style: TextStyle,
  width: number,
): TextLine[] {
  const lines = ink.wrap(value, style, width);
  if (lines.length < 2) return lines;
  let best = lines;
  let low = 0;
  let high = width;
  while (high - low > 0.1) {
    const middle = (low + high) / 2;
    const tried = ink.wrap(value, style, middle);
    if (
      tried.length === lines.length &&
      ink.keepsWords(value, style, middle) ===
        ink.keepsWords(value, style, width)
    ) {
      best = tried;
      high = middle;
    } else low = middle;
  }
  return best;
}

/**
 * A name that always prints whole. It gets smaller until it takes `most` lines
 * of whole words, and a very long one goes on in even smaller lines that
 * together are no taller.
 */
function fitted(
  ink: PdfInk,
  value: string,
  base: TextStyle,
  width: number,
  most: number,
): Block {
  const room = most * lineHeight(base);
  for (let size = base.size; ; size -= 0.5) {
    const style = { ...base, size };
    const lines = ink.wrap(value, style, width);
    const fits =
      size >= SMALL
        ? lines.length <= most && ink.keepsWords(value, style, width)
        : heightOf({ lines, style }) <= room;
    if (fits || size <= SMALLEST)
      return { lines: balanced(ink, value, style, width), style };
  }
}

/** Fits each name once, however many boxes carry it. */
function nameFitter(ink: PdfInk) {
  const known = new Map<string, Block>();
  return (value: string, base: TextStyle, width: number, most: number) => {
    const key = `${base.face} ${base.size} ${width} ${value}`;
    let block = known.get(key);
    if (!block) {
      block = fitted(ink, value, base, width, most);
      known.set(key, block);
    }
    return block;
  };
}

/** Draws labels that share a heading and a party. `left` and `top` are the
 *  label's own corner. */
function labelPen(ink: PdfInk, { firm, party }: LabelSheets) {
  const design = firm === undefined ? PLAIN : BRANDED;
  const fit = nameFitter(ink);
  const caption = lineHeight(CAPTION);

  return (
    sheet: PdfSheet,
    row: DeliveryChallanRow,
    left: number,
    top: number,
  ) => {
    /** A caption with its value under it. A value that is missing takes the
     *  caption along, and nothing else moves. */
    const field = (
      label: string,
      value: Block,
      x: number,
      y: number,
      gap = 0.9,
    ) => {
      if (value.lines.length === 0) return;
      sheet.line(label.toUpperCase(), CAPTION, x, y);
      sheet.lines(value.lines, value.style, x, y + caption + gap);
    };
    /** One line that gets smaller instead of wider, on the baseline of its
     *  full size. */
    const figure = (value: string, style: TextStyle, width: number): Block => {
      const { size } = ink.fit(value, style, width);
      const own = { ...style, size };
      return {
        lines: value ? ink.wrap(value, own, width + 1) : [],
        style: {
          ...own,
          leading:
            (style.size * style.leading + 0.7276 * (style.size - size)) / size,
        },
      };
    };

    const frame = { x: left + FRAME.x, y: top + FRAME.y };
    const x = frame.x + RULE;
    const right = x + INNER;
    const bottom = frame.y + FRAME.height - RULE;
    sheet.box(frame.x, frame.y, FRAME.width, FRAME.height, RULE);
    sheet.rule(
      frame.x,
      frame.y + TOP_RULE / 2,
      frame.x + FRAME.width,
      frame.y + TOP_RULE / 2,
      TOP_RULE,
    );

    // Heading
    let y = frame.y + TOP_RULE;
    const head = design.heading - RULE;
    const split = right - LOT_WIDTH;
    sheet.rule(x, y + head + RULE / 2, right, y + head + RULE / 2, RULE);
    sheet.rule(split + RULE / 2, y, split + RULE / 2, y + head, RULE);
    const name = fit(
      firm ?? party,
      design.name,
      INNER - LOT_WIDTH - PAD - 2,
      design.nameLines,
    );
    sheet.lines(
      name.lines,
      name.style,
      x + PAD,
      y + (head - heightOf(name)) / 2,
    );
    const lotSize = firm !== undefined ? 17 : row.lotNo.length > 4 ? 15 : 22;
    const lot = fit(
      row.lotNo,
      face("800", lotSize, 0.95, -0.03),
      COLUMN - RULE,
      1,
    );
    field(
      "Lot no.",
      lot,
      split + RULE + PAD,
      y + (head - caption - design.lotCaption - heightOf(lot)) / 2,
      design.lotCaption,
    );
    y += design.heading + design.top;

    // Rows, with equal space between them
    const number = figure(row.boxNo, design.number, WIDE);
    const denier = fit(row.denier, VALUE, WIDE, 2);
    const shade = fit(row.color, VALUE, COLUMN, 2);
    const weight = face("600", design.weight, 1.05, -0.03);
    const partyName =
      firm === undefined ? null : fit(party, PARTY, INNER - 2 * PAD, 1);
    const partyHeight = partyName ? caption + 0.6 + heightOf(partyName) : 0;
    const numberHeight = caption + 0.9 + lineHeight(design.number);
    const namesHeight =
      caption +
      0.9 +
      Math.max(lineHeight(VALUE), heightOf(denier), heightOf(shade));
    const boxHeight =
      BOX.rule * 2 +
      design.box.top +
      caption +
      0.5 +
      lineHeight(weight) +
      design.box.bottom;
    const space =
      (bottom -
        design.bottom -
        y -
        partyHeight -
        numberHeight -
        namesHeight -
        boxHeight -
        lineHeight(NOTE)) /
      (partyName ? 4 : 3);

    const start = x + PAD;
    const third = start + WIDE + GAP;
    if (partyName) {
      field("Party", partyName, start, y, 0.6);
      y += partyHeight + space;
    }
    const numberTop = y + caption + 0.9;
    if (number.lines.length) {
      const words = row.packType === "bag" ? "BAG NO." : "CARTON NO.";
      sheet.line(words, CAPTION, start, y);
      sheet.lines(number.lines, number.style, start - 0.6, numberTop);
    }
    y += numberHeight;
    field(
      "Cheese",
      figure(
        row.cheese === null ? "" : String(row.cheese),
        design.cheese,
        COLUMN,
      ),
      third,
      y - lineHeight(design.cheese) - 0.9 - caption,
    );
    y += space;
    field("Denier", denier, start, y);
    field("Shade", shade, third, y);
    y += namesHeight + space;

    const weights = [
      ["Gross kg", printKg(row.grossKg) || "-", "600"],
      ["Tare kg", printKg(row.lessKg), "600"],
      ["Net kg", printKg(row.netKg) || "-", "850"],
    ] as const;
    for (const [index, [label, value, strong]] of weights.entries()) {
      if (!value) continue;
      const boxLeft = start + index * (COLUMN + GAP);
      sheet.box(boxLeft, y, COLUMN, boxHeight, BOX.rule, BOX.radius);
      field(
        label,
        figure(
          value,
          { ...weight, face: strong },
          COLUMN - 2 * (BOX.rule + BOX.x),
        ),
        boxLeft + BOX.rule + BOX.x,
        y + BOX.rule + design.box.top,
        0.5,
      );
    }
    y += boxHeight + space;

    const [noteHead, note] = NOTE_WORDS;
    const headWidth = ink.width(noteHead, NOTE_HEAD);
    const noteLeft = x + (INNER - headWidth - ink.width(note, NOTE)) / 2;
    sheet.line(noteHead, NOTE_HEAD, noteLeft, y);
    sheet.line(note, NOTE, noteLeft + headWidth, y);
  };
}

/** Where the sheet is cut into six, between the labels. */
function drawCuts(sheet: PdfSheet): void {
  const dash = [1.5, 1.5];
  for (let column = 1; column < ACROSS; column += 1) {
    const x = column * PART.width;
    sheet.rule(x, UNPRINTED, x, SHEET.height - UNPRINTED, 0.15, dash);
  }
  for (let line = 1; line < DOWN; line += 1) {
    const y = line * PART.height;
    sheet.rule(UNPRINTED, y, SHEET.width - UNPRINTED, y, 0.15, dash);
  }
}

/** Sheets drawn before the page gets a moment for its own work. */
const SHEETS_PER_TURN = 4;
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve));

export async function labelPdf(
  labels: LabelSheets,
  fonts: LabelFonts,
): Promise<Uint8Array<ArrayBuffer>> {
  const document = await PDFDocument.create();
  const ink = PdfInk.create(document, labelFaces(document, fonts));
  const draw = labelPen(ink, labels);
  for (let first = 0; first < labels.rows.length; first += PER_SHEET) {
    if (first && (first / PER_SHEET) % SHEETS_PER_TURN === 0) await breathe();
    const sheet = ink.page(SHEET.width, SHEET.height);
    drawCuts(sheet);
    for (const [place, row] of labels.rows
      .slice(first, first + PER_SHEET)
      .entries())
      draw(
        sheet,
        row,
        (place % ACROSS) * PART.width + (PART.width - LABEL.width) / 2,
        Math.floor(place / ACROSS) * PART.height +
          (PART.height - LABEL.height) / 2,
      );
    sheet.finish();
  }
  document.setTitle(labels.title, { showInWindowTitleBar: true });
  if (labels.firm !== undefined) document.setAuthor(labels.firm);
  document.setLanguage("en-IN");
  // The parts are A4 to the millimetre, so a printer must not resize them.
  document.catalog
    .getOrCreateViewerPreferences()
    .setPrintScaling(PrintScaling.None);
  await ink.finish();
  const bytes = await document.save();
  return new Uint8Array(bytes);
}
