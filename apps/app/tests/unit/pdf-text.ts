import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

export type PdfWord = {
  text: string;
  /** Box in millimetres from the page's top left; `y` is the baseline. */
  x: number;
  y: number;
  width: number;
  size: number;
};

export type PdfPageText = { width: number; height: number; words: PdfWord[] };

const MM = 25.4 / 72;

/** Reads a PDF back with the reader the app's viewer uses. */
export async function readPdf(bytes: Uint8Array): Promise<{
  title: unknown;
  pages: PdfPageText[];
}> {
  // The reader takes the buffer over, so it gets a copy.
  const task = getDocument({ data: bytes.slice(), verbosity: 0 });
  const document = await task.promise;
  const { info } = await document.getMetadata();
  const pages: PdfPageText[] = [];
  for (let number = 1; number <= document.numPages; number++) {
    const page = await document.getPage(number);
    const [, , width = 0, height = 0] = page.view;
    const { items } = await page.getTextContent();
    pages.push({
      width: width * MM,
      height: height * MM,
      words: items.flatMap((item) => {
        if (!("str" in item) || !item.str.trim()) return [];
        const [size = 0, , , , x = 0, y = 0] = item.transform as number[];
        return [
          {
            text: item.str,
            x: x * MM,
            y: (height - y) * MM,
            width: item.width * MM,
            size: size * MM,
          },
        ];
      }),
    });
  }
  await task.destroy();
  return { title: "Title" in info ? info.Title : undefined, pages };
}

/** The words of one half of a page, in drawing order, joined by spaces. */
export function copyText(
  page: PdfPageText | undefined,
  half: "left" | "right" = "left",
): string {
  return (page?.words ?? [])
    .filter((word) => word.x < 105 === (half === "left"))
    .map((word) => word.text)
    .join(" ");
}
