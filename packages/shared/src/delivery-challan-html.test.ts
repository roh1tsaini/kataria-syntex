import { describe, expect, test } from "bun:test";
import {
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

  test("removes old reference fields from Delivery Challan output", () => {
    const legacyView = {
      ...view,
      broker: "Old Broker",
      buyersOrderNo: "BUY-OLD",
      invoiceNo: "INV-OLD",
      hsnCode: "5402",
    };
    const html = deliveryChallanHtml(legacyView);
    expect(html).not.toContain("Broker:");
    expect(html).not.toContain("Buyer's Order No.");
    expect(html).not.toContain("Invoice No.");
    expect(html).not.toContain("HSN:");
    expect(html).not.toContain("Old Broker");
    expect(html).not.toContain("BUY-OLD");
    expect(html).not.toContain("INV-OLD");
    expect(html).not.toContain("5402");
    expect(html).not.toContain('<dl class="extras">');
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

  test("never prints reject rows or reject labels", () => {
    const rejectRow = {
      ...view.rows[0],
      boxNo: "BOX-999",
      lotNo: "REJECT-LOT",
      netKg: 50,
      isReject: true,
    };
    const rows = [...view.rows, rejectRow];
    const totals = challanTotals(rows);
    expect(totals.boxes).toBe(1);
    expect(totals.netKg).toBe(92);
    const html = deliveryChallanHtml({ ...view, rows });
    expect(html).not.toContain("REJECT-LOT");
    expect(html).not.toContain("BOX-999");
    expect(html).not.toContain("Reject");
    expect(html).not.toContain("50.000");
  });

  test("prints one combined tare column and total without tare item labels", () => {
    const html = deliveryChallanHtml(view);
    expect(html).toContain("Tare Wt.");
    expect(html).toContain("Total Tare Wt.");
    expect(html).not.toContain("Per cone");
    expect(html).not.toContain("Per row");
  });
});
