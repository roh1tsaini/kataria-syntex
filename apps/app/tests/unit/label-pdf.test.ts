import { beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { constants, inflateSync } from "node:zlib";
import type { DeliveryChallanRow } from "@kataria-syntex/shared/challan-paper";
import type { LabelFonts } from "../../src/main/lib/pdf/label-faces";
import { labelPdf, type LabelSheets } from "../../src/main/lib/pdf/label-pdf";
import { readPdf, type PdfPageText } from "./pdf-text";

const FIRM = "Kataria Syntex";
const row: DeliveryChallanRow = {
  packType: "box",
  boxNo: "1596",
  bags: null,
  cheese: 27,
  grossKg: 40,
  lessKg: 3.35,
  netKg: 36.65,
  denier: "225 Resam silk",
  color: "SRE-101",
  lotNo: "246",
};
const rows = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    ...row,
    boxNo: String(1001 + index),
  }));

let fonts: LabelFonts;
beforeAll(async () => {
  const read = async (weight: number) =>
    new Uint8Array(
      await Bun.file(
        join(
          import.meta.dirname,
          `../../src/main/lib/pdf/label-fonts/label-${weight}.ttf`,
        ),
      ).arrayBuffer(),
    );
  fonts = {
    500: await read(500),
    600: await read(600),
    700: await read(700),
    800: await read(800),
    850: await read(850),
  };
});

const make = (labels: Partial<LabelSheets>) =>
  labelPdf(
    { title: "Labels DC1-2", party: "Shah Textiles", rows: [row], ...labels },
    fonts,
  );
const draw = async (labels: Partial<LabelSheets>) =>
  (await readPdf(await make(labels))).pages;
/** The words of one sixth of a sheet, counted left to right, then down. */
const part = (page: PdfPageText | undefined, place: number) =>
  (page?.words ?? []).filter(
    ({ x, y }) => Math.floor(x / 105) + 2 * Math.floor(y / 99) === place,
  );
const textOf = (words: PdfPageText["words"]) =>
  words.map(({ text }) => text).join(" ");

/** Every word inside the ruled frame of its own label. */
function expectInside(pages: PdfPageText[]) {
  for (const { words } of pages)
    for (const { x, y, width, size } of words) {
      const left = Math.floor(x / 105) * 105 + 8.5;
      const top = Math.floor(y / 99) * 99 + 8;
      expect(x).toBeGreaterThan(left);
      expect(x + width).toBeLessThan(left + 88);
      expect(y - size * 0.7).toBeGreaterThan(top);
      expect(y).toBeLessThan(top + 83);
    }
}

/** Every packed part of the file, opened. */
function streams(bytes: Uint8Array): string[] {
  const raw = Buffer.from(bytes);
  const file = raw.toString("latin1");
  return [...file.matchAll(/(?<!end)stream\r?\n/g)].flatMap((found) => {
    const packed = raw.subarray(found.index + found[0].length);
    try {
      return [
        inflateSync(packed, { finishFlush: constants.Z_SYNC_FLUSH }).toString(
          "latin1",
        ),
      ];
    } catch {
      return [];
    }
  });
}
/** What draws the sheets. */
const drawing = (bytes: Uint8Array) =>
  streams(bytes)
    .filter((part) => part.includes(" Tf\n"))
    .join("\n");
const everything = (bytes: Uint8Array) =>
  [Buffer.from(bytes).toString("latin1"), ...streams(bytes)].join("\n");

describe("carton labels", () => {
  test("fill an A4 sheet of six parts, left to right, then down", async () => {
    for (const [count, sheets] of [
      [1, 1],
      [6, 1],
      [7, 2],
      [100, 17],
    ] as const) {
      const pages = await draw({ rows: rows(count) });
      expect(pages).toHaveLength(sheets);
      const numbers = pages.flatMap((page) => {
        expect(page.width).toBeCloseTo(210, 1);
        expect(page.height).toBeCloseTo(297, 1);
        return [0, 1, 2, 3, 4, 5].map(
          (place) => /CARTON NO\. (\d+)/.exec(textOf(part(page, place)))?.[1],
        );
      });
      // What the last sheet has left over stays blank.
      const blank = Array.from({ length: sheets * 6 - count }, () => undefined);
      expect(numbers).toEqual([
        ...rows(count).map(({ boxNo }) => boxNo),
        ...blank,
      ]);
    }
  });

  test("stand in the middle of equal parts, cut between them", async () => {
    const [page] = await draw({ rows: rows(6) });
    const places = [0, 1, 2, 3, 4, 5].map((place) => {
      const [first] = part(page, place);
      return [first?.x ?? 0, first?.y ?? 0];
    });
    const [[x = 0, y = 0] = []] = places;
    places.forEach(([left = 0, top = 0], place) => {
      expect(left - x).toBeCloseTo((place % 2) * 105, 1);
      expect(top - y).toBeCloseTo(Math.floor(place / 2) * 99, 1);
    });
    // One cut down and two across, dashed, none in the outer 5 mm.
    const mm = (value: number) => (value * 72) / 25.4;
    const cuts = [
      ...drawing(await make({ rows: rows(6) })).matchAll(
        /\[[\d.]+ [\d.]+\] 0 d\s+([\d.]+) ([\d.]+) m\s+([\d.]+) ([\d.]+) l/g,
      ),
    ].map((found) => found.slice(1).map(Number));
    expect(cuts).toHaveLength(3);
    for (const [index, line] of [
      [105, 292, 105, 5],
      [5, 198, 205, 198],
      [5, 99, 205, 99],
    ].entries())
      line.forEach((value, at) =>
        expect(cuts[index]?.[at]).toBeCloseTo(mm(value), 1),
      );
  });

  test("print every value under its name, in black only", async () => {
    const [page] = await draw({ firm: FIRM });
    expect(textOf(part(page, 0))).toBe(
      "Kataria Syntex LOT NO. 246 PARTY Shah Textiles CARTON NO. 1596 CHEESE 27 DENIER 225 Resam silk SHADE SRE-101 GROSS KG 40.000 TARE KG 3.350 NET KG 36.650 Note: Please do not mix different lots.",
    );
    const [plain] = await draw({});
    expect(textOf(part(plain, 0))).toStartWith(
      "Shah Textiles LOT NO. 246 CARTON",
    );
    const ink = drawing(await make({ firm: FIRM }));
    expect(ink.length).toBeGreaterThan(1000);
    expect(ink.match(/\s(?:rg|RG|g|G|k|K|gs|sc|SC|scn|SCN)\s/g)).toBeNull();
  });

  test("the non-branded file holds our name nowhere", async () => {
    const plain = everything(await make({ rows: rows(7) }));
    const branded = everything(await make({ rows: rows(7), firm: FIRM }));
    const utf16 = Buffer.from(FIRM, "utf16le").swap16().toString("hex");
    expect(branded.toLowerCase().includes(utf16)).toBe(true);
    expect(plain.toLowerCase().includes(utf16)).toBe(false);
    expect(plain.includes("/Title")).toBe(true);
    expect(plain.includes("/Author")).toBe(false);
    expect(plain.match(/kataria|syntex/gi)).toBeNull();
    for (const { words } of await draw({ rows: rows(7) }))
      expect(textOf(words)).not.toMatch(/kataria|syntex/i);
  });

  test("a bag row says Bag no., whatever its neighbours are", async () => {
    const [page] = await draw({ rows: [{ ...row, packType: "bag" }, row] });
    expect(textOf(part(page, 0))).toContain("BAG NO. 1596");
    expect(textOf(part(page, 0))).not.toContain("CARTON");
    expect(textOf(part(page, 1))).toContain("CARTON NO. 1596");
  });

  test("a missing value goes with its name, and the rest stays put", async () => {
    const empty: DeliveryChallanRow = {
      ...row,
      boxNo: "",
      cheese: null,
      grossKg: null,
      lessKg: null,
      netKg: null,
      denier: "",
      color: "",
      lotNo: "",
    };
    const [page] = await draw({ rows: [empty] });
    expect(textOf(part(page, 0))).toBe(
      "Shah Textiles GROSS KG - NET KG - Note: Please do not mix different lots.",
    );
    const [full] = await draw({ rows: [row] });
    for (const word of ["GROSS KG", "NET KG", "Note:"]) {
      const at = (of: PdfPageText | undefined) => {
        const found = of?.words.find(({ text }) => text === word);
        return [found?.x, found?.y];
      };
      expect(at(page), word).toEqual(at(full));
    }
  });

  test("long names print whole inside their label", async () => {
    const long = (words: string, length: number) =>
      words.repeat(20).slice(0, length).trim();
    const party = long("Shah Embroidery & Textile Processing Works ", 120);
    const wide: DeliveryChallanRow = {
      ...row,
      boxNo: "CARTON-2026-000000159612",
      cheese: 123456,
      grossKg: 123456.789,
      lessKg: 123456.789,
      netKg: 123456.789,
      denier: long("225 Resam silk special twist ", 120),
      color: long("SRE-101 customer shade ", 120),
      lotNo: "KS-246-2026-SPECIAL-LOT-000123",
    };
    const unbroken = {
      ...wide,
      denier: "D".repeat(120),
      color: "W".repeat(120),
    };
    for (const firm of [undefined, "Kataria Syntex And Sons Private Limited"]) {
      const pages = await draw({ firm, party, rows: [wide, unbroken] });
      expectInside(pages);
      const plain = (text: string) => text.replaceAll(/\s/g, "");
      const words = plain(textOf(part(pages[0], 0)));
      for (const value of [
        party,
        wide.denier,
        wide.color,
        wide.lotNo,
        wide.boxNo,
      ])
        expect(words).toContain(plain(value));
      expect(plain(textOf(part(pages[0], 1)))).toContain("W".repeat(120));
    }
  });

  test("odd marks and other scripts never throw", async () => {
    const [page] = await draw({
      party: "\u0936\u093e\u0939 Textiles",
      rows: [{ ...row, denier: "75\u2011D \u2018x\u2019" }],
    });
    expect(textOf(part(page, 0))).toContain("75-D \u2018x\u2019");
  });
});
