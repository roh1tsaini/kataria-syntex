import { describe, expect, test } from "bun:test";
import {
  challanRowHeightMm,
  challanRowSpaceMm,
  challanTotals,
  deliveryChallanHtml,
  type DeliveryChallanView,
} from "./delivery-challan-html";

const view: DeliveryChallanView = {
  title: "Delivery Challan",
  number: "DC1-10",
  date: "2026-11-01",
  financialYear: "FY 2026-27",
  firm: {
    name: "Kataria Syntex",
    address: "Ring Road, Surat",
    mobile: "+91 93758 30760",
    gstin: "24BBBBB0000B1Z6",
    pan: "BBBBB0000B",
    terms: "",
  },
  party: {
    name: "Shree Textiles",
    address: "Plot 4, Sachin",
    mobile: "+91 90000 00000",
    gstin: "24AAAAA0000A1Z5",
  },
  remarks: "Handle with care",
  rows: [
    {
      packType: "box",
      boxNo: "BOX-1596",
      bags: null,
      cheese: 12,
      grossKg: 100.5,
      lessKg: 8.5,
      netKg: 92,
      denier: "75D",
      color: "Black",
      lotNo: "LOT-9",
    },
  ],
  copies: ["Original", "Duplicate"],
};

describe("delivery challan document", () => {
  test("prints entered text as text in the party block and the rows", () => {
    const html = deliveryChallanHtml({
      ...view,
      party: {
        ...view.party,
        name: 'Sons & Co <script>alert("party")</script>',
      },
      rows: [{ ...view.rows[0], color: "<b>Black</b>", denier: '75"D' }],
    });
    expect(html).not.toContain("<script");
    expect(html).toContain(
      "Sons &amp; Co &lt;script&gt;alert(&quot;party&quot;)&lt;/script&gt;",
    );
    expect(html).toContain("&lt;b&gt;Black&lt;/b&gt;");
    expect(html).toContain("75&quot;D");
  });

  test("escapes a multi-line remark and keeps its line break", () => {
    const html = deliveryChallanHtml({
      ...view,
      remarks: "Line one <b>bold</b>\nLine two & more",
      firm: { ...view.firm, address: "Ring Road & Lane 2\nSurat <Gujarat>" },
    });
    expect(html).not.toContain("<b>bold</b>");
    expect(html).toContain(
      "Line one &lt;b&gt;bold&lt;/b&gt;<br>Line two &amp; more",
    );
    expect(html).toContain("Ring Road &amp; Lane 2<br>Surat &lt;Gujarat&gt;");
  });

  test("prints Box or Bag once, and beside each number when a challan has both", () => {
    const row = { ...view.rows[0], boxNo: "7" };
    const bag = { ...row, packType: "bag" as const };
    const boxes = deliveryChallanHtml({ ...view, rows: [row] });
    expect(boxes).toContain(">Box No.<");
    expect(boxes).toContain("Total Box<");
    const bags = deliveryChallanHtml({ ...view, rows: [bag] });
    expect(bags).toContain(">Bag No.<");
    expect(bags).toContain("Total Bag<");
    expect(bags).toContain("<td>7</td>");
    expect(bags).not.toContain("Box");
    const both = deliveryChallanHtml({ ...view, rows: [row, bag] });
    expect(both).toContain("<td>Box 7</td>");
    expect(both).toContain("<td>Bag 7</td>");
    expect(both).toContain("Total Box / Bag<");
    // "Box 1018" takes two printed lines, so its row is counted taller.
    expect(challanRowHeightMm({ ...row, boxNo: "1018" }, true)).toBeGreaterThan(
      challanRowHeightMm({ ...row, boxNo: "1018" }),
    );
    // Box 7 and Bag 7 are two packages.
    expect(challanTotals([row, bag]).boxes).toBe(2);
  });

  test("leaves empty values blank instead of printing undefined or null", () => {
    const html = deliveryChallanHtml({
      ...view,
      remarks: "",
      party: { ...view.party, gstin: "" },
    });
    expect(html).not.toContain("undefined");
    expect(html).not.toContain("null");
  });

  test("omits blank firm and party GSTIN, PAN and contact labels", () => {
    const html = deliveryChallanHtml({
      ...view,
      firm: { ...view.firm, gstin: "", pan: "", mobile: "" },
      party: { ...view.party, gstin: "", mobile: "" },
    });
    expect(html).not.toContain("GSTIN");
    expect(html).not.toContain("PAN No.");
    expect(html).not.toContain("Contact No.");
    expect(html).not.toContain("Mobile:");
    expect(html).not.toContain('class="registration"');
    expect(html).not.toContain('class="party-contact"');

    const whitespace = deliveryChallanHtml({
      ...view,
      firm: { ...view.firm, gstin: "   ", pan: "   ", mobile: "   " },
      party: { ...view.party, gstin: "   ", mobile: "   " },
    });
    expect(whitespace).not.toContain("GSTIN");
    expect(whitespace).not.toContain("PAN No.");
    expect(whitespace).not.toContain("Contact No.");
    expect(whitespace).not.toContain("Mobile:");
  });

  test("omits the entire terms block when terms are blank", () => {
    const html = deliveryChallanHtml({
      ...view,
      firm: { ...view.firm, address: "Ring Road", terms: "   \n  " },
    });
    expect(html).not.toContain("Terms &amp; Conditions");
    expect(html).not.toContain('class="terms"');
    expect(html).not.toContain("Surat");
    expect(html).not.toContain("Please do not mix");
    expect(html).not.toContain('class="signs has-terms"');
    expect(html).toContain('<div class="signs"><div class="receiver">');
    expect(html).toContain(
      ".signs{display:grid;grid-template-columns:1fr 31mm",
    );
    expect(html).toContain(
      ".signs.has-terms{grid-template-columns:1fr 17mm 31mm}",
    );
  });

  test("prints nonblank series terms cleanly with the three-column signs row", () => {
    const html = deliveryChallanHtml({
      ...view,
      firm: {
        ...view.firm,
        address: "Ring Road",
        terms: "1. Keep lots separate.\n2. Subject to test <jurisdiction>.",
      },
    });
    expect(html).toContain('<div class="signs has-terms">');
    expect(html).toContain("<b>Terms &amp; Conditions:</b>");
    expect(html).toContain(
      "1. Keep lots separate.<br>2. Subject to test &lt;jurisdiction&gt;.",
    );
    expect(html).not.toContain("Please do not mix");
    expect(html).not.toContain("Surat");
  });

  test("paginates long custom terms onto continuation pages", () => {
    const html = deliveryChallanHtml({
      ...view,
      firm: {
        ...view.firm,
        terms: "Keep lots separate. ".repeat(30) + "Terms-end",
      },
    });
    expect(html).toContain("See continuation pages.");
    expect(html).toContain("Terms &amp; Conditions");
    expect(html.split("Terms-end")).toHaveLength(3);
  });

  test("prints one party address under the party name with no Delivery At block", () => {
    const html = deliveryChallanHtml(view);
    expect(html).not.toContain("Delivery At");
    expect(html).not.toContain('class="delivery-at"');
    expect(html).toContain('<p class="party-address">Plot 4, Sachin</p>');
    expect(html.split("Plot 4, Sachin")).toHaveLength(3); // Original + Duplicate

    const blankHtml = deliveryChallanHtml({
      ...view,
      party: { ...view.party, address: "   " },
    });
    expect(blankHtml).not.toContain('class="party-address"');
    expect(blankHtml).not.toContain("Delivery At");
  });

  test("prints a linked Job Work order under its neutral label", () => {
    const html = deliveryChallanHtml({
      ...view,
      title: "Job Work Challan",
      orderNo: "ORD-7",
    });
    expect(html).toContain("<dt>Order No.:</dt>");
    expect(html).toContain("<dd>ORD-7</dd>");
    expect(html).not.toContain("Buyer's Order No.");
  });

  test("prints one combined tare column and total without tare item labels", () => {
    const html = deliveryChallanHtml(view);
    expect(html).toContain("Tare Wt.");
    expect(html).toContain("Total Tare Wt.");
    expect(html).not.toContain("Per cone");
    expect(html).not.toContain("Per row");
  });

  test("formats printed phone numbers and reserves height for wrapped contact lines", () => {
    const html = deliveryChallanHtml({
      ...view,
      firm: { ...view.firm, mobile: "+919375830760, 9000000000" },
      party: { ...view.party, mobile: "9876543210" },
    });
    expect(html).toContain("Contact No.: +91 93758 30760, +91 90000 00000");
    expect(html).toContain("Mobile: +91 98765 43210 · GSTIN: 24AAAAA0000A1Z5");

    const singleSpace = challanRowSpaceMm({
      ...view,
      firm: { ...view.firm, mobile: "+919375830760" },
      party: { ...view.party, mobile: "+919876543210", gstin: "" },
    });
    const multiSpace = challanRowSpaceMm({
      ...view,
      firm: {
        ...view.firm,
        mobile: "+919375830760, +919000000000, +919876543210",
      },
      party: {
        ...view.party,
        mobile: "+919876543210",
        gstin: "24AAAAA0000A1Z5",
      },
    });
    expect(multiSpace).toBeLessThan(singleSpace);
  });
});
