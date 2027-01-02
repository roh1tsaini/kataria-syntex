/**
 * Measured text and ruled lines on a PDF page, in millimetres from the top
 * left like the paper itself. Only the PDF builders import this module, and
 * they are loaded on demand, so the PDF library never reaches a page's boot.
 *
 * Text uses the standard PDF fonts, which every reader carries, so a file
 * stays small and its words stay selectable. Those fonts hold Latin letters
 * only: a word in another script, such as Gujarati or the rupee sign, is drawn
 * by the browser's own fonts and placed as a black stencil in the same spot.
 */
import {
  appendBezierCurve,
  beginText,
  closePath,
  concatTransformationMatrix,
  drawObject,
  endText,
  lineTo,
  moveTo,
  PDFDict,
  PDFName,
  popGraphicsState,
  pushGraphicsState,
  setCharacterSpacing,
  setDashPattern,
  setFontAndSize,
  setLineWidth,
  setTextMatrix,
  showText,
  StandardFonts,
  stroke,
  type PDFDocument,
  type PDFFont,
  type PDFOperator,
  type PDFPage,
  type PDFRef,
} from "@cantoo/pdf-lib";

/** PDF points in one millimetre. */
export const PT_PER_MM = 72 / 25.4;

type StandardFace = "sans" | "sansBold" | "serifBold";
/** The label's own letters, by weight (`label-faces.ts`). */
export type LabelFace = "500" | "600" | "700" | "800" | "850";
type FaceName = StandardFace | LabelFace;

export type TextStyle = {
  face: FaceName;
  /** Points, like the paper's design. */
  size: number;
  /** Line height as a multiple of the size. */
  leading: number;
  /** Extra space after each letter, as a share of the size. */
  tracking?: number;
};

export type TextLine = { text: string; width: number };

/** The letters of one font in one document. */
export type Face = {
  key: PDFName;
  ref: PDFRef;
  /** Code points it can spell. */
  letters: ReadonlySet<number>;
  ascent: number;
  descent: number;
  /** The browser's font for a word these letters cannot spell. */
  css: string;
  /** Width of a run as a multiple of its size. */
  ems: (text: string) => number;
  show: (text: string) => PDFOperator;
  /** Writes what the font still owes the file. */
  finish: () => Promise<void>;
};

const FACES: Record<
  StandardFace,
  { standard: StandardFonts; ascent: number; descent: number; css: string }
> = {
  sans: {
    standard: StandardFonts.Helvetica,
    ascent: 0.905,
    descent: 0.212,
    css: "400 {px} Arial, Helvetica, sans-serif",
  },
  sansBold: {
    standard: StandardFonts.HelveticaBold,
    ascent: 0.905,
    descent: 0.212,
    css: "700 {px} Arial, Helvetica, sans-serif",
  },
  serifBold: {
    standard: StandardFonts.TimesRomanBold,
    ascent: 0.891,
    descent: 0.216,
    css: '700 {px} "Times New Roman", Georgia, serif',
  },
};

/** Pixels per em of a stencil: about 900 dots per inch at table size. */
const STENCIL_PX = 100;

/** Ordinary punctuation the standard fonts spell another way. */
const PUNCTUATION: Readonly<Record<string, string>> = {
  "\u02bc": "'",
  "\u02b9": "'",
  "\u2032": "'",
  "\u2035": "'",
  "\u02ba": '"',
  "\u2033": '"',
  "\u2036": '"',
  "\u201b": "'",
  "\u201f": '"',
  "\u2010": "-",
  "\u2011": "-",
  "\u2012": "-",
  "\u2015": "-",
  "\u2043": "-",
  "\u2212": "-",
  "\u2044": "/",
  "\u2215": "/",
  "\u2219": "\u00b7",
  "\u22c5": "\u00b7",
  "\u2217": "*",
  "\u2236": ":",
  "\u2028": "\n",
  "\u2029": "\n",
};

/** Spaces of any width, including the no-break ones. */
const ODD_SPACE = /[\t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g;
/** Marks with no shape of their own. The joiners stay: Indic words need them. */
const INVISIBLE =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g;
const JOINERS = /[\u200c\u200d\ufe0e\ufe0f]/g;

const round = (value: number) => Math.round(value * 1000) / 1000;

const stencilFont = (face: Face) => face.css.replace("{px}", `${STENCIL_PX}px`);

type Pen = CanvasRenderingContext2D;

/** One of the fonts every reader carries. */
function standardFace(document: PDFDocument, name: StandardFace): Face {
  const { standard, ascent, descent, css } = FACES[name];
  const font = document.embedStandardFont(standard);
  const widths = new Map<string, number>();
  return {
    key: PDFName.of(`F-${name}`),
    ref: font.ref,
    letters: new Set(font.getCharacterSet()),
    ascent,
    descent,
    css,
    ems(text) {
      let ems = 0;
      for (const char of text) {
        let width = widths.get(char);
        if (width === undefined) {
          width = font.widthOfTextAtSize(char, 1);
          widths.set(char, width);
        }
        ems += width;
      }
      return ems;
    },
    show: (text) => showText(font.encodeText(text)),
    finish: () => writeWidths(document, font, name === "serifBold"),
  };
}

const standardFaces = (
  document: PDFDocument,
): ReadonlyMap<StandardFace, Face> =>
  new Map(
    (["sans", "sansBold", "serifBold"] as const).map((name) => [
      name,
      standardFace(document, name),
    ]),
  );

/**
 * Writes each letter's width beside its font. A reader without Helvetica or
 * Times borrows another font, and these widths keep its letters inside the
 * room measured here instead of running over the next column.
 */
async function writeWidths(
  { context }: PDFDocument,
  font: PDFFont,
  serif: boolean,
): Promise<void> {
  await font.embed();
  const widths = new Array<number>(224).fill(0);
  for (const point of font.getCharacterSet()) {
    const char = String.fromCodePoint(point);
    const code = parseInt(font.encodeText(char).asString(), 16);
    if (code >= 32 && code < 256)
      widths[code - 32] = Math.round(font.widthOfTextAtSize(char, 1000));
  }
  const { ascent, descent } = FACES[serif ? "serifBold" : "sans"];
  const dictionary = context.lookup(font.ref, PDFDict);
  dictionary.set(PDFName.of("FirstChar"), context.obj(32));
  dictionary.set(PDFName.of("LastChar"), context.obj(255));
  dictionary.set(PDFName.of("Widths"), context.obj(widths));
  const bold = font.name.includes("Bold");
  const descriptor = context.obj({
    Type: "FontDescriptor",
    FontName: font.name,
    // Ordinary Latin letters, with strokes when the face has them.
    Flags: serif ? 34 : 32,
    FontBBox: [-170, -228, 1003, 962],
    ItalicAngle: 0,
    Ascent: Math.round(ascent * 1000),
    Descent: -Math.round(descent * 1000),
    CapHeight: serif ? 676 : 718,
    StemV: bold ? 140 : 88,
  });
  dictionary.set(PDFName.of("FontDescriptor"), context.register(descriptor));
}

/** A canvas pen, or null where there is no page to draw on (a unit test). */
function createPen(): Pen | null {
  if (typeof document === "undefined") return null;
  return document
    .createElement("canvas")
    .getContext("2d", { willReadFrequently: true });
}

/** A letter with its marks, and the letters a Hindi or Gujarati virama or a
 *  joiner ties to it, so a word is never cut inside one written shape. */
const WRITTEN_LETTER =
  /\P{M}\p{M}*(?:(?<=[\u094d\u0acd\u200d])\P{M}\p{M}*)*|\p{M}+/gu;

const graphemes = (text: string): string[] => text.match(WRITTEN_LETTER) ?? [];

type Stencil = {
  ref: PDFRef;
  /** Box around the baseline origin, in ems. */
  left: number;
  bottom: number;
  width: number;
  height: number;
};

/** The document's fonts, widths and stencils, shared by all its pages. */
export class PdfInk {
  private readonly stencils = new Map<string, Stencil | null>();
  private readonly cleaned = new Map<string, string>();
  private pen: Pen | null | undefined;

  private constructor(
    private readonly document: PDFDocument,
    private readonly faces: ReadonlyMap<FaceName, Face>,
    private readonly letters: ReadonlySet<number>,
  ) {}

  /** Writes with the standard fonts, or with faces that share one alphabet. */
  static create(
    document: PDFDocument,
    faces: ReadonlyMap<FaceName, Face> = standardFaces(document),
  ): PdfInk {
    const [first] = faces.values();
    return new PdfInk(document, faces, first?.letters ?? new Set());
  }

  page(widthMm: number, heightMm: number): PdfSheet {
    const page = this.document.addPage([
      widthMm * PT_PER_MM,
      heightMm * PT_PER_MM,
    ]);
    for (const { key, ref } of this.faces.values())
      page.node.setFontDictionary(key, ref);
    return new PdfSheet(this, page, heightMm);
  }

  face(name: FaceName): Face {
    const face = this.faces.get(name);
    if (!face) throw new Error(`This document has no ${name} letters`);
    return face;
  }

  private canvas(): Pen | null {
    if (this.pen === undefined) this.pen = createPen();
    return this.pen;
  }

  /** Called once, after the last page. */
  async finish(): Promise<void> {
    for (const face of this.faces.values()) await face.finish();
  }

  /** True when the fonts hold every letter of `text`. */
  spells(text: string): boolean {
    for (const char of text)
      if (!this.letters.has(char.codePointAt(0) ?? 0)) return false;
    return true;
  }

  /** `text` in letters this document can print, line breaks kept. */
  clean(raw: string): string {
    const known = this.cleaned.get(raw);
    if (known !== undefined) return known;
    let text = raw
      .normalize("NFC")
      .replace(/\r\n?/g, "\n")
      .replace(ODD_SPACE, " ")
      .replace(INVISIBLE, "");
    if (!this.spells(text.replaceAll("\n", ""))) {
      text = Array.from(text, (char) => this.spelling(char)).join("");
      // Joiners only shape letters of other scripts.
      text = text
        .split(/( |\n)/)
        .map((word) => {
          const plain = word.replace(JOINERS, "");
          return this.spells(plain) ? plain : word;
        })
        .join("");
    }
    this.cleaned.set(raw, text);
    return text;
  }

  private spelling(char: string): string {
    if (char === "\n" || this.spells(char)) return char;
    const plain = PUNCTUATION[char] ?? char.normalize("NFKC");
    if (plain !== char && (plain === "\n" || this.spells(plain))) return plain;
    if (this.canvas()) return char;
    // No canvas to draw with: the nearest letters, and never a silent gap.
    if (char === "\u20b9") return "Rs.";
    if (/^[\u200c\u200d\ufe0e\ufe0f]$/.test(char)) return "";
    const base = char.normalize("NFD").replace(/\p{M}/gu, "");
    return base && this.spells(base) ? base : "?";
  }

  /** Width of one line of cleaned text, in millimetres. */
  width(text: string, style: TextStyle): number {
    return (this.ems(text, style) * style.size) / PT_PER_MM;
  }

  /** Width as a multiple of the letter size. */
  private ems(text: string, style: TextStyle): number {
    const face = this.face(style.face);
    if (!this.spells(text))
      return this.runs(text).reduce((sum, run) => {
        if (this.spells(run)) return sum + this.ems(run, style);
        const pen = this.canvas();
        if (!pen) return sum;
        pen.font = stencilFont(face);
        return sum + pen.measureText(run).width / STENCIL_PX;
      }, 0);
    return text.length * (style.tracking ?? 0) + face.ems(text);
  }

  /** Neighbouring words that print the same way, spaces kept with the word
   *  before them, so a run's shape never depends on the next one. */
  private runs(text: string): string[] {
    const runs: string[] = [];
    let plain: boolean | null = null;
    for (const [word] of text.matchAll(/ +|[^ ]+ */g)) {
      const spelled = this.spells(word);
      if (spelled === plain) runs[runs.length - 1] += word;
      else runs.push(word);
      plain = spelled;
    }
    return runs;
  }

  /**
   * Breaks text to `width` millimetres at its real letter widths: between
   * words, then after a hyphen, then anywhere, so no line is ever wider.
   * `indent` is room already taken on the first line.
   */
  wrap(
    raw: string,
    style: TextStyle,
    width: number,
    options: { indent?: number; keepBlankLines?: boolean } = {},
  ): TextLine[] {
    const lines: TextLine[] = [];
    let indent = options.indent ?? 0;
    let line = "";
    const flush = () => {
      lines.push({ text: line, width: this.width(line, style) });
      line = "";
      indent = 0;
    };
    const fits = (text: string) =>
      this.width(text, style) <= width - indent + 0.001;
    const paragraphs = this.clean(raw.trim()).split("\n");
    for (const paragraph of paragraphs) {
      const words = paragraph.split(/ +/).filter(Boolean);
      if (words.length === 0) {
        if (options.keepBlankLines) flush();
        continue;
      }
      for (const word of words) {
        const joined = line ? `${line} ${word}` : word;
        if (fits(joined)) {
          line = joined;
          continue;
        }
        if (line || indent > 0) flush();
        if (fits(word)) {
          line = word;
          continue;
        }
        for (const part of word.split(/(?<=-)/)) {
          if (fits(line + part)) {
            line += part;
            continue;
          }
          if (line) flush();
          for (const letter of graphemes(part)) {
            if (line && !fits(line + letter)) flush();
            line += letter;
          }
        }
      }
      flush();
    }
    return lines;
  }

  /** True when `wrap` would cut no word except after a hyphen. */
  keepsWords(raw: string, style: TextStyle, width: number): boolean {
    return this.clean(raw)
      .split(/\s+|(?<=-)/)
      .every((part) => this.width(part, style) <= width);
  }

  /** One line, smaller when it would not fit `width`; never wrapped. */
  fit(raw: string, style: TextStyle, width: number): TextStyle {
    const needed = this.width(this.clean(raw), style);
    return needed <= width
      ? style
      : { ...style, size: (style.size * width) / needed };
  }

  /** One line with its baseline starting at `x`, `y`, both in PDF points. */
  draw(
    text: string,
    style: TextStyle,
    x: number,
    y: number,
    page: PDFPage,
  ): PDFOperator[] {
    const face = this.face(style.face);
    const operators: PDFOperator[] = [];
    let left = x;
    for (const run of this.runs(text)) {
      if (this.spells(run)) {
        operators.push(
          beginText(),
          setFontAndSize(face.key, round(style.size)),
          setCharacterSpacing(round((style.tracking ?? 0) * style.size)),
          setTextMatrix(1, 0, 0, 1, round(left), round(y)),
          face.show(run),
          endText(),
        );
      } else {
        const stencil = this.stencil(run.trimEnd(), style.face);
        if (stencil) {
          const key = PDFName.of(`I-${stencil.ref.objectNumber}`);
          page.node.setXObject(key, stencil.ref);
          operators.push(
            pushGraphicsState(),
            concatTransformationMatrix(
              round(stencil.width * style.size),
              0,
              0,
              round(stencil.height * style.size),
              round(left + stencil.left * style.size),
              round(y + stencil.bottom * style.size),
            ),
            drawObject(key),
            popGraphicsState(),
          );
        }
      }
      left += this.width(run, style) * PT_PER_MM;
    }
    return operators;
  }

  /** The browser's own drawing of `text` as a one-bit black stencil. */
  private stencil(text: string, name: FaceName): Stencil | null {
    const id = `${name} ${text}`;
    const known = this.stencils.get(id);
    if (known !== undefined) return known;
    const made = this.makeStencil(text, name);
    this.stencils.set(id, made);
    return made;
  }

  private makeStencil(text: string, name: FaceName): Stencil | null {
    const pen = this.canvas();
    if (!pen) return null;
    const font = stencilFont(this.face(name));
    pen.font = font;
    const box = pen.measureText(text);
    const left = Math.ceil(box.actualBoundingBoxLeft) + 1;
    const above = Math.ceil(box.actualBoundingBoxAscent) + 1;
    const width = left + Math.ceil(box.actualBoundingBoxRight) + 1;
    const height = above + Math.ceil(box.actualBoundingBoxDescent) + 1;
    if (width < 3 || height < 3) return null;
    // Sizing the canvas resets its state, so the font is set again.
    pen.canvas.width = width;
    pen.canvas.height = height;
    pen.font = font;
    pen.fillStyle = "black";
    pen.fillText(text, left, above);
    const { data } = pen.getImageData(0, 0, width, height);
    const stride = Math.ceil(width / 8);
    const bits = new Uint8Array(stride * height).fill(0xff);
    for (let row = 0; row < height; row++)
      for (let column = 0; column < width; column++)
        if ((data[(row * width + column) * 4 + 3] ?? 0) > 127) {
          const at = row * stride + (column >> 3);
          bits[at] = (bits[at] ?? 0xff) & ~(0x80 >> (column & 7));
        }
    const { context } = this.document;
    const image = context.flateStream(bits, {
      Type: "XObject",
      Subtype: "Image",
      Width: width,
      Height: height,
      ImageMask: true,
      BitsPerComponent: 1,
    });
    return {
      ref: context.register(image),
      left: -left / STENCIL_PX,
      bottom: (above - height) / STENCIL_PX,
      width: width / STENCIL_PX,
      height: height / STENCIL_PX,
    };
  }
}

/** One page to write and rule on, measured in millimetres from its top left. */
export class PdfSheet {
  private operators: PDFOperator[] = [];

  constructor(
    private readonly ink: PdfInk,
    private readonly page: PDFPage,
    private readonly heightMm: number,
  ) {}

  private y(mm: number): number {
    return round((this.heightMm - mm) * PT_PER_MM);
  }

  /**
   * Prints lines down from `top` and returns where the next one starts.
   * `x` is the left edge, the middle or the right edge, as `align` says.
   */
  lines(
    lines: readonly TextLine[],
    style: TextStyle,
    x: number,
    top: number,
    align: "left" | "center" | "right" = "left",
  ): number {
    const { ascent, descent } = this.ink.face(style.face);
    const pitch = lineHeight(style);
    const baseline =
      pitch / 2 + ((ascent - descent) * style.size) / 2 / PT_PER_MM;
    let y = top;
    for (const { text, width } of lines) {
      if (text) {
        const left =
          align === "left" ? x : align === "right" ? x - width : x - width / 2;
        this.operators.push(
          ...this.ink.draw(
            text,
            style,
            left * PT_PER_MM,
            this.y(y + baseline),
            this.page,
          ),
        );
      }
      y += pitch;
    }
    return y;
  }

  /** One unwrapped line; the caller has made sure it fits. */
  line(
    raw: string,
    style: TextStyle,
    x: number,
    top: number,
    align: "left" | "center" | "right" = "left",
  ): number {
    const text = this.ink.clean(raw);
    const width = this.ink.width(text, style);
    return this.lines([{ text, width }], style, x, top, align);
  }

  /** A straight rule `weight` millimetres thick, centred on its points. */
  rule(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    weight: number,
    dash: readonly number[] = [],
  ): void {
    this.operators.push(
      setLineWidth(round(weight * PT_PER_MM)),
      setDashPattern(
        dash.map((part) => round(part * PT_PER_MM)),
        0,
      ),
      moveTo(round(x1 * PT_PER_MM), this.y(y1)),
      lineTo(round(x2 * PT_PER_MM), this.y(y2)),
      stroke(),
    );
  }

  /** An outline whose border lies inside the given box. */
  box(
    left: number,
    top: number,
    width: number,
    height: number,
    weight: number,
    radius = 0,
  ): void {
    const inset = weight / 2;
    const x1 = round((left + inset) * PT_PER_MM);
    const x2 = round((left + width - inset) * PT_PER_MM);
    const y1 = this.y(top + inset);
    const y2 = this.y(top + height - inset);
    const r = Math.max(0, radius - inset) * PT_PER_MM;
    // How far a curve's handles sit from the corner to draw a quarter circle.
    const c = r * 0.4477;
    const at = (value: number) => round(value);
    this.operators.push(
      setLineWidth(round(weight * PT_PER_MM)),
      setDashPattern([], 0),
      moveTo(at(x1 + r), y1),
      lineTo(at(x2 - r), y1),
      appendBezierCurve(at(x2 - c), y1, x2, at(y1 - c), x2, at(y1 - r)),
      lineTo(x2, at(y2 + r)),
      appendBezierCurve(x2, at(y2 + c), at(x2 - c), y2, at(x2 - r), y2),
      lineTo(at(x1 + r), y2),
      appendBezierCurve(at(x1 + c), y2, x1, at(y2 + c), x1, at(y2 + r)),
      lineTo(x1, at(y1 - r)),
      appendBezierCurve(x1, at(y1 - c), at(x1 + c), y1, at(x1 + r), y1),
      closePath(),
      stroke(),
    );
  }

  /** Writes everything drawn so far into the page. */
  finish(): void {
    this.page.pushOperators(...this.operators);
    this.operators = [];
  }
}

/** Height of one printed line, in millimetres. */
export function lineHeight(style: TextStyle): number {
  return (style.size * style.leading) / PT_PER_MM;
}
