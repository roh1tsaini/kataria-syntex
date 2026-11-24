import { describe, expect, test } from "bun:test";
import { inlineQrSvg } from "./challan-qr";

const rendererSvg = (inner: string) =>
  `<?xml version="1.0" standalone="no"?>\r\n<svg xmlns="http://www.w3.org/2000/svg" width="1000px" height="1000px" viewBox="0 0 1000 1000">${inner}</svg>`;

describe("inline challan QR", () => {
  test("drops the XML prolog and the renderer's own canvas size", () => {
    const svg = inlineQrSvg(
      rendererSvg('<rect width="1000" height="1000" fill="Canvas"/>'),
    );
    expect(svg).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000"><rect width="1000" height="1000" fill="Canvas"/></svg>',
    );
    expect(svg).not.toContain("<?xml");
    expect(svg).toStartWith("<svg");
    expect(svg).toEndWith("</svg>");
  });

  test("keeps the viewBox so the document owns the printed size", () => {
    const svg = inlineQrSvg(rendererSvg(""));
    expect(svg).toContain('viewBox="0 0 1000 1000"');
    expect(svg).not.toContain("width=");
    expect(svg).not.toContain("height=");
  });

  test("leaves the drawing itself untouched", () => {
    const inner =
      '<path d="M0 0h7v7H0z" fill="CanvasText"/><path stroke-width="2" d="M1 1"/>';
    expect(inlineQrSvg(rendererSvg(inner))).toBe(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000">${inner}</svg>`,
    );
  });

  test("refuses anything that is not one whole SVG", () => {
    for (const value of [
      "",
      "null",
      "<svg",
      "<p>Not a code</p>",
      "<svg></svg><svg></svg>",
      "<svg></svg>trailing",
    ])
      expect(inlineQrSvg(value)).toBeNull();
  });
});
