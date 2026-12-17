import { describe, expect, test } from "bun:test";
import type { SharedChallan } from "@kataria-syntex/shared/shared-documents";
import {
  A4_COPY_MAX_MM,
  A4_HALF_MM,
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
  kind: "challan",
  title: "Delivery Challan",
  number: "DC1-12",
  date: "2026-11-22",
  financialYear: "FY 2026-27",
  firm: {
    name: "Kataria Syntex",
    address: "Ring Road, Surat",
    mobile: "+91 93758 30760",
    gstin: "24AAAAA0000A1Z5",
    pan: "AAAAA0000A",
    terms: "",
  },
  party: {
    name: "Shree Textiles",
    address: "Pandesara, Surat",
    mobile: "",
    gstin: "",
    printName: true,
  },
  deliveryAt: null,
  vehicleNo: "",
  driver: "",
  ewayBillNo: "",
  hsnCode: "5402",
  remarks: "",
  rows: [
    {
      boxNo: "1",
      bags: null,
      cheese: 10,
      grossKg: 20,
      lessKg: 1.5,
      netKg: 18.5,
      denier: "300 LICHI",
      color: "COFFEE",
      lotNo: "KS-1",
    },
  ],
};

describe("shared challan HTML", () => {
  test("renders both copies and escapes remarks", () => {
    const html = sharedChallanHtml({
      ...challan,
      remarks: '<script>alert("x")</script>',
    });
    expect(html.match(/class="copy"/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  test("the A4 fit scale shrinks only what does not fit", () => {
    expect(A4_HALF_MM).toBe(140.5);
    expect(a4FitScale(A4_COPY_MAX_MM - 10)).toBe(1);
    expect(a4FitScale(A4_COPY_MAX_MM)).toBe(1);
    const scale = a4FitScale(A4_COPY_MAX_MM / 0.9);
    expect(scale).toBeGreaterThanOrEqual(0.89);
    expect(scale).toBeLessThanOrEqual(0.9);
    expect(a4FitScale(A4_COPY_MAX_MM * 2)).toBe(1);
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
