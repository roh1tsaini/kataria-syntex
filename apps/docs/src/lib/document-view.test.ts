import { describe, expect, test } from "bun:test";
import type { SharedChallan } from "@kataria-syntex/shared/shared-documents";
import {
  A4_COPY_MAX_MM,
  A4_HALF_MM,
  A4_MIN_SCALE,
  a4FitScale,
  sharedChallanHtml,
} from "./challan-html";
import {
  FIT_MAX,
  ZOOM_MAX,
  ZOOM_MIN,
  fitScale,
  percent,
  readPaperPreference,
  sheetPixels,
  zoomIn,
  zoomOut,
} from "./document-view";

const challan: SharedChallan = {
  number: "JW1-12",
  date: "2026-11-22",
  companyName: "Kataria Syntex",
  companyAddress: "Ring Road, Surat",
  companyGstin: "24AAAAA0000A1Z5",
  companyPan: "AAAAA0000A",
  companyMobile: "+91 93758 30760",
  companyTerms: null,
  workerName: "Shree Dyeing",
  workerAddress: "Pandesara, Surat",
  workerGstin: null,
  ownerName: "Kataria Syntex",
  bags: 24,
  cones: 480,
  grossKg: 1512.4,
  lessKg: 12.4,
  netKg: 1500,
  denier: "75/36",
  lotNo: null,
  tubeTare: null,
  bagTare: null,
  manualLess: false,
  remarks: null,
  byName: "Rohit",
  rows: [{ cones: 480, colorName: "Indigo" }],
};

describe("paper size in the printed copy", () => {
  test("A5 keeps the shared page size and hides the duplicate on screen", () => {
    const html = sharedChallanHtml(challan, false, "a5");
    expect(html).toContain("@page{size:A5;margin:8mm}");
    expect(html).toContain("@media screen{.copy~.copy{display:none}}");
    expect(html).not.toContain("size:A4");
    // Both copies are still in the document, so printing gives both.
    expect(html.match(/<section class="copy">/g)).toHaveLength(2);
  });

  test("A4 puts both copies on one sheet with the cut line in the middle", () => {
    const html = sharedChallanHtml(challan, false, "a4");
    expect(A4_HALF_MM).toBe(140.5);
    // The viewer's rule follows the shared one, so it wins.
    expect(html.indexOf("size:A4")).toBeGreaterThan(html.indexOf("size:A5"));
    expect(html).toContain(`.copy:first-child{min-height:${A4_HALF_MM}mm`);
    expect(html).toContain("border-bottom:0.5pt dashed CanvasText");
    expect(html).toContain(".copy{break-after:auto;break-inside:avoid}");
    expect(html).toContain("@media screen{.copy~.copy{display:none}}");
    expect(html).not.toContain("zoom:");
  });

  test("a long A4 copy is drawn smaller, never below the floor", () => {
    expect(sharedChallanHtml(challan, true, "a4", 0.9)).toContain(
      ".copy>*{zoom:0.9}",
    );
    expect(sharedChallanHtml(challan, true, "a4", 0.5)).toContain(
      `.copy>*{zoom:${A4_MIN_SCALE}}`,
    );
    // The scale only applies to A4.
    expect(sharedChallanHtml(challan, true, "a5", 0.9)).not.toContain("zoom:");
  });

  test("the A4 fit scale shrinks only what does not fit", () => {
    expect(a4FitScale(A4_COPY_MAX_MM - 10)).toBe(1);
    expect(a4FitScale(A4_COPY_MAX_MM)).toBe(1);
    const scale = a4FitScale(A4_COPY_MAX_MM / 0.9);
    expect(scale).toBeGreaterThanOrEqual(0.89);
    expect(scale).toBeLessThanOrEqual(0.9);
    // Too long to fit at a readable size: full size, duplicate on sheet two.
    expect(a4FitScale(A4_COPY_MAX_MM * 2)).toBe(1);
  });

  test("the challan fields are escaped in every size", () => {
    const html = sharedChallanHtml(
      { ...challan, remarks: '<script>alert("x")</script>' },
      false,
      "a4",
    );
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("screen zoom", () => {
  test("steps run from 50% to 200% and start from whatever shows now", () => {
    expect(ZOOM_MIN).toBe(0.5);
    expect(ZOOM_MAX).toBe(2);
    expect(zoomIn(0.64)).toBe(0.75);
    expect(zoomOut(0.64)).toBe(0.5);
    expect(zoomIn(1)).toBe(1.25);
    expect(zoomOut(1)).toBe(0.75);
    expect(zoomIn(2)).toBe(2);
    expect(zoomOut(0.5)).toBe(0.5);
  });

  test("fit width fills the space but never draws a poster", () => {
    const a5 = sheetPixels("a5").width;
    expect(fitScale("a5", a5 / 2)).toBeCloseTo(0.5);
    expect(fitScale("a5", a5 * 3)).toBe(FIT_MAX);
    expect(fitScale("a4", 0)).toBe(0);
    expect(sheetPixels("a4").width).toBeGreaterThan(a5);
  });

  test("percent reads as a whole number", () => {
    expect(percent(0.6418)).toBe("64%");
    expect(percent(1.25)).toBe("125%");
  });

  test("the paper preference falls back to A5 without browser storage", () => {
    expect(readPaperPreference()).toBe("a5");
  });
});
