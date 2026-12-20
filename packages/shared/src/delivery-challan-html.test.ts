import { describe, expect, test } from "bun:test";
import {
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
  deliveryAt: null,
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

  test("prints a dash instead of an empty value", () => {
    const html = deliveryChallanHtml({
      ...view,
      remarks: "",
      party: { ...view.party, gstin: "" },
    });
    expect(html).not.toContain("undefined");
    expect(html).not.toContain("null");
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
});
