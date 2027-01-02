import { expect, test } from "bun:test";
import { PDFDocument, StandardFonts } from "@cantoo/pdf-lib";
import { arrangePdf } from "../../src/main/lib/pdf/arrange-pdf";
import { readPdf } from "./pdf-text";

const MM = 72 / 25.4;

/** Pages of one size with their number 10 mm from the top left. */
async function pdf(count: number, width: number, height: number) {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (let page = 1; page <= count; page += 1)
    document.addPage([width * MM, height * MM]).drawText(`Page ${page}`, {
      x: 10 * MM,
      y: (height - 10) * MM,
      size: 10,
      font,
    });
  document.setTitle("Labels DC1-2");
  document.setAuthor("Kataria Syntex");
  return new Uint8Array(await document.save());
}
const words = async (bytes: Uint8Array) =>
  (await readPdf(bytes)).pages.map(({ words }) =>
    words.map(({ text }) => text).join(" "),
  );

test("the document's own paper and every page is the very same file", async () => {
  const bytes = await pdf(1, 210, 148);
  expect(await arrangePdf(bytes, "challan", { sheet: "a5", pages: "" })).toBe(
    bytes,
  );
});

test("only the chosen pages print, and a page past the end is refused", async () => {
  const bytes = await pdf(5, 210, 297);
  const some = await arrangePdf(bytes, "plain", {
    sheet: "a4",
    pages: "2-3,5",
  });
  expect(await words(some ?? bytes)).toEqual(["Page 2", "Page 3", "Page 5"]);
  expect(
    await arrangePdf(bytes, "plain", { sheet: "a4", pages: "5-6" }),
  ).toBeNull();
});

test("an A5 challan keeps its size at the top of an upright A4", async () => {
  const placed = await arrangePdf(await pdf(2, 210, 148), "challan", {
    sheet: "a4",
    pages: "",
  });
  const { title, pages } = await readPdf(placed ?? new Uint8Array());
  expect(title).toBe("Labels DC1-2");
  expect(pages).toHaveLength(2);
  const [page] = pages;
  expect(page?.width).toBeCloseTo(210, 0);
  expect(page?.height).toBeCloseTo(297, 0);
  expect(page?.words[0]?.x).toBeCloseTo(10, 0);
  expect(page?.words[0]?.y).toBeCloseTo(10, 0);
});

test("a changed file says nothing about who made it", async () => {
  const placed = await arrangePdf(await pdf(1, 210, 297), "plain", {
    sheet: "a5",
    pages: "",
  });
  const document = await PDFDocument.load(placed ?? new Uint8Array(), {
    updateMetadata: false,
  });
  expect(document.getAuthor()).toBeUndefined();
  expect(document.getPage(0).getWidth()).toBeCloseTo(148 * MM, 0);
});
