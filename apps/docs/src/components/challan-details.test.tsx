import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { SharedChallan } from "@kataria-syntex/shared/shared-documents";
import { ChallanDetails } from "./challan-details";

const delivery: SharedChallan = {
  kind: "challan",
  title: "Delivery Challan",
  number: "DC1-42",
  date: "2026-11-26",
  financialYear: "FY 2026-27",
  firm: {
    name: "Kataria Syntex",
    address: "Ring Road,\nSurat, Gujarat",
    mobile: "+91 93758 30760",
    gstin: "24ABCDE1234F1Z5",
    pan: "ABCDE1234F",
    terms: "Interest at 18% after 30 days.",
  },
  party: {
    name: "Shree Textiles",
    address: "Pandesara,\nSurat",
    mobile: "+91 98250 11111",
    gstin: "24BBBBB0000B1Z5",
    printName: true,
  },
  deliveryAt: { name: "Bharat Dyeing", address: "Plot 8, Sachin" },
  through: "Ratan Transport",
  ppRrMrNo: "PP-12",
  lrNo: "LR-88",
  vehicleNo: "GJ-05-AB-1234",
  driver: "Ramesh",
  ewayBillNo: "987654321000",
  broker: "Mehta Agency",
  buyersOrderNo: "PO-42",
  invoiceNo: "G-90",
  hsnCode: "5402",
  remarks: "Gate 2",
  rows: [
    {
      boxNo: "1596",
      bags: null,
      cheese: 24,
      grossKg: 40,
      lessKg: 3.2,
      netKg: 36.8,
      denier: "300 LICHI",
      color: "COFFEE",
      lotNo: "KS-10",
    },
  ],
};

const render = (challan: SharedChallan) =>
  renderToStaticMarkup(<ChallanDetails challan={challan} />);

describe("challan details", () => {
  test("shows the printed section titles in order", () => {
    const html = render(delivery);
    const titles = [...html.matchAll(/<h2[^>]*>(.*?)<\/h2>/g)].map(
      (match) => match[1],
    );
    expect(titles).toEqual([
      "From",
      "To",
      "Delivery Challan",
      "Items",
      "Totals",
      "Remarks",
      "Terms",
    ]);
  });

  test("renders operation delivery challans including transport references and hidden buyer privacy", () => {
    const html = render({
      ...delivery,
      party: {
        name: "",
        address: "",
        mobile: "",
        gstin: "",
        printName: false,
      },
    });
    for (const expectedText of [
      "DC1-42",
      "FY 2026-27",
      "Bharat Dyeing",
      "Ratan Transport",
      "PP-12",
      "LR-88",
      "Mehta Agency",
      "PO-42",
      "G-90",
      "36.800 kg",
    ]) {
      expect(html).toContain(expectedText);
    }
    expect(html).not.toContain("Shree Textiles");
  });

  test("hides remarks and terms when the challan has none", () => {
    const html = render({
      ...delivery,
      remarks: "",
      firm: { ...delivery.firm, terms: "" },
    });
    expect(html).not.toContain("Remarks");
    expect(html).not.toContain("Terms");
  });

  test("renders a script-bearing remark as text, never as markup", () => {
    const html = render({
      ...delivery,
      remarks: '<script>alert("x")</script>',
    });
    expect(html).not.toContain("<script");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&lt;/script&gt;");
  });

  test("keeps address line breaks and reads only SharedChallan fields", () => {
    const html = render(delivery);
    expect(html).toContain("Ring Road,\nSurat, Gujarat");
    expect(html).toContain("Pandesara,\nSurat");
    expect(html).toContain("whitespace-pre-wrap");

    type Props = Parameters<typeof ChallanDetails>[0];
    const sharedOnly: SharedChallan extends Props["challan"]
      ? Props["challan"] extends SharedChallan
        ? true
        : false
      : false = true;
    const props: Props = { challan: delivery };
    expect(sharedOnly).toBe(true);
    expect(Object.keys(props)).toEqual(["challan"]);
  });
});
