import { describe, expect, test } from "bun:test";
import { jobChallanHtml } from "./job-challan";
import type { SharedChallan } from "./shared-documents";

const challan: SharedChallan = {
  number: "JW1-7",
  date: "2026-11-01",
  companyName: "Kataria Syntex",
  companyAddress: "Ring Road, Surat",
  companyGstin: "24BBBBB0000B1Z6",
  companyPan: "BBBBB0000B",
  companyMobile: "+91 93758 30760",
  companyTerms: "Yarn is dyed at the worker's risk.",
  workerName: "Ravi Patel",
  workerAddress: "Plot 4, Sachin",
  workerGstin: "24AAAAA0000A1Z5",
  ownerName: "Kataria Syntex",
  bags: 6,
  cones: 48,
  grossKg: 100.5,
  lessKg: 8.5,
  netKg: 92,
  denier: "75D",
  lotNo: "LOT-9",
  tubeTare: { name: "Tube A", grams: 40 },
  bagTare: { name: "Bag B", grams: 25 },
  manualLess: true,
  remarks: "Handle with care",
  byName: "Rohit",
  rows: [{ cones: 24, colorName: "Black" }],
};

const qrSvg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 21 21"><rect width="21" height="21" fill="#fff"/></svg>';

describe("job challan document", () => {
  test("prints both copies on A5 with no script and no QR unless asked", () => {
    const html = jobChallanHtml(challan, true);
    expect(html.match(/<section class="copy">/g)).toHaveLength(2);
    expect(html).toContain("@page{size:A5");
    expect(html).toContain("Job-work send-out challan");
    expect(html).not.toContain('class="qr"');
    expect(html).not.toContain("Scan for electronic copy");
    expect(html).not.toContain("<script");
    expect(html).toContain("default-src 'none'; style-src 'unsafe-inline'");
  });

  test("the same layout carries the electronic-copy QR in both copies", () => {
    const html = jobChallanHtml(challan, false, { qrSvg });
    expect(html.match(/<figure class="qr">/g)).toHaveLength(2);
    expect(html.match(/Scan for electronic copy/g)).toHaveLength(2);
    expect(html.match(/<svg xmlns=/g)).toHaveLength(2);
    expect(html).toContain("@page{size:A5");
    expect(html).toContain("Original");
    expect(html).toContain("Duplicate");
    // Inline SVG needs no CSP source of its own; the page stays self-contained.
    expect(html).toContain("default-src 'none'; style-src 'unsafe-inline'");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script");
    // The namespace URI is not a fetch: nothing loads from the network.
    expect(html).not.toContain("src=");
    expect(html).not.toContain("url(");
    expect(html).not.toContain("xlink:href");
  });

  test("entered text stays escaped next to the QR code", () => {
    const html = jobChallanHtml(
      { ...challan, remarks: '<script>alert("remarks")</script>' },
      true,
      { qrSvg },
    );
    expect(html).not.toContain("<script");
    expect(html).toContain("&lt;script&gt;");
  });
});
