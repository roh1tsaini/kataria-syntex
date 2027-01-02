/**
 * The carton label's letters: Inter in five weights, with figures of one width.
 * They travel inside the PDF, because no reader carries them. The files are made
 * by `scripts/label-fonts.py`, which lists the same letters in the same order.
 */
import {
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFOperator,
  PDFOperatorNames,
  PDFString,
  type PDFArray,
  type PDFContext,
  type PDFDocument,
} from "@cantoo/pdf-lib";
import type { Face, LabelFace } from "./pdf-ink";

export type LabelFonts = Readonly<Record<LabelFace, Uint8Array>>;

const codes = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, index) =>
    String.fromCodePoint(from + index),
  ).join("");
/** Glyph 1 is the first of these, and so on. */
const LETTERS =
  codes(0x20, 0x7f) +
  codes(0xa1, 0xad) +
  codes(0xae, 0x100) +
  "\u2013\u2014\u2018\u2019\u201a\u201c\u201d\u201e\u2022\u2026\u20ac\u2122\u0152\u0153";
/** The marks that stand higher between capitals and figures come after them. */
const CASED = "()-:@[]{}+*<>=";

const GLYPH = new Map(Array.from(LETTERS, (char, index) => [char, index + 1]));
const CASED_GLYPH = new Map(
  Array.from(CASED, (char, index) => [char, LETTERS.length + index + 1]),
);
const POINTS: ReadonlySet<number> = new Set(
  Array.from(LETTERS, (char) => char.codePointAt(0) ?? 0),
);
const CAPITAL = /[\p{Lu}0-9]/u;

/** The glyphs of a run. A mark is raised when a capital or a figure stands on
 *  one side of it and no small letter on the other, as in `SRE-101`. */
function glyphsOf(text: string): number[] {
  return Array.from(text, (char, index) => {
    const raised = CASED_GLYPH.get(char);
    if (raised !== undefined) {
      const sides = [text[index - 1] ?? " ", text[index + 1] ?? " "];
      if (
        sides.some((side) => CAPITAL.test(side)) &&
        sides.every((side) => side === " " || CAPITAL.test(side))
      )
        return raised;
    }
    return GLYPH.get(char) ?? 0;
  });
}

type Metrics = { widths: number[]; steps: Map<number, number>; units: number };

const pair = (left: number, right: number) => left * 0x10000 + right;

/** Letter widths, and the steps between letters that lean into each other. */
function readMetrics(file: Uint8Array): Metrics {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const tables = new Map<string, number>();
  for (let index = 0; index < view.getUint16(4); index += 1) {
    const entry = 12 + index * 16;
    const tag = String.fromCharCode(...file.subarray(entry, entry + 4));
    tables.set(tag, view.getUint32(entry + 8));
  }
  const start = (tag: string) => {
    const at = tables.get(tag);
    if (at === undefined) throw new Error(`Label font without ${tag}`);
    return at;
  };
  const long = view.getUint16(start("hhea") + 34);
  const hmtx = start("hmtx");
  const widths = Array.from(
    { length: view.getUint16(start("maxp") + 4) },
    (_, glyph) => view.getUint16(hmtx + Math.min(glyph, long - 1) * 4),
  );
  const kern = start("kern");
  const steps = new Map<number, number>();
  for (let index = 0; index < view.getUint16(kern + 10); index += 1) {
    const at = kern + 18 + index * 6;
    steps.set(
      pair(view.getUint16(at), view.getUint16(at + 2)),
      view.getInt16(at + 4),
    );
  }
  return { widths, steps, units: view.getUint16(start("head") + 18) };
}

const hex = (value: number) => value.toString(16).padStart(4, "0");

/** Which letter each glyph is, so words on the label can be found and copied. */
function unicodeMap(): string {
  const lines = [...GLYPH, ...CASED_GLYPH].map(
    ([char, glyph]) => `<${hex(glyph)}> <${hex(char.codePointAt(0) ?? 0)}>`,
  );
  const blocks: string[] = [];
  // A block holds 100 at most.
  for (let at = 0; at < lines.length; at += 100) {
    const part = lines.slice(at, at + 100);
    blocks.push(`${part.length} beginbfchar`, ...part, "endbfchar");
  }
  return [
    "/CIDInit /ProcSet findresource begin",
    "12 dict begin",
    "begincmap",
    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
    "/CMapName /Adobe-Identity-UCS def",
    "/CMapType 2 def",
    "1 begincodespacerange",
    "<0000> <ffff>",
    "endcodespacerange",
    ...blocks,
    "endcmap",
    "CMapName currentdict /CMap defineresource pop",
    "end",
    "end",
  ].join("\n");
}

const ASCENT = 0.96875;
const DESCENT = 0.2412;

function embed(
  context: PDFContext,
  weight: LabelFace,
  file: Uint8Array,
  widths: readonly number[],
) {
  const name = `InterLabel-${weight}`;
  const descriptor = context.register(
    context.obj({
      Type: "FontDescriptor",
      FontName: name,
      Flags: 4,
      FontBBox: [-800, -300, 2700, 1100],
      ItalicAngle: 0,
      Ascent: Math.round(ASCENT * 1000),
      Descent: -Math.round(DESCENT * 1000),
      CapHeight: 727,
      StemV: Math.round(Number(weight) / 5),
      FontFile2: context.register(
        context.flateStream(file, { Length1: file.byteLength }),
      ),
    }),
  );
  const letters = context.register(
    context.obj({
      Type: "Font",
      Subtype: "CIDFontType2",
      BaseFont: name,
      CIDSystemInfo: {
        Registry: PDFString.of("Adobe"),
        Ordering: PDFString.of("Identity"),
        Supplement: 0,
      },
      FontDescriptor: descriptor,
      CIDToGIDMap: "Identity",
      W: [0, [...widths]],
    }),
  );
  return context.register(
    context.obj({
      Type: "Font",
      Subtype: "Type0",
      BaseFont: name,
      Encoding: "Identity-H",
      DescendantFonts: [letters],
      ToUnicode: context.register(context.flateStream(unicodeMap())),
    }),
  );
}

function labelFace(
  { context }: PDFDocument,
  weight: LabelFace,
  file: Uint8Array,
): Face {
  const { widths, steps, units } = readMetrics(file);
  const step = (glyphs: readonly number[], index: number) =>
    steps.get(pair(glyphs[index] ?? 0, glyphs[index + 1] ?? 0)) ?? 0;
  return {
    key: PDFName.of(`L-${weight}`),
    ref: embed(
      context,
      weight,
      file,
      widths.map((width) => Math.round((width * 10_000) / units) / 10),
    ),
    letters: POINTS,
    ascent: ASCENT,
    descent: DESCENT,
    css: `${weight} {px} Arial, Helvetica, sans-serif`,
    ems(text) {
      const glyphs = glyphsOf(text);
      const total = glyphs.reduce(
        (sum, glyph, index) => sum + (widths[glyph] ?? 0) + step(glyphs, index),
        0,
      );
      return total / units;
    },
    show(text) {
      const glyphs = glyphsOf(text);
      const parts: PDFArray = context.obj([]);
      let run = "";
      for (const [index, glyph] of glyphs.entries()) {
        run += hex(glyph);
        const by = step(glyphs, index);
        if (!by && index < glyphs.length - 1) continue;
        parts.push(PDFHexString.of(run));
        // The PDF counts backwards, in thousandths of the size.
        if (by) parts.push(PDFNumber.of(Math.round((by * -1000) / units)));
        run = "";
      }
      return PDFOperator.of(PDFOperatorNames.ShowTextAdjusted, [parts]);
    },
    finish: () => Promise.resolve(),
  };
}

const WEIGHTS = ["500", "600", "700", "800", "850"] as const;

export const labelFaces = (
  document: PDFDocument,
  fonts: LabelFonts,
): ReadonlyMap<LabelFace, Face> =>
  new Map(
    WEIGHTS.map((weight) => [
      weight,
      labelFace(document, weight, fonts[weight]),
    ]),
  );
