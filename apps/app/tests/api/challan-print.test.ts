import { describe, expect, test } from "bun:test";
import { firmFromMaster } from "@kataria-syntex/shared/challan-view";
import {
  deliveryChallanHtml,
  type DeliveryChallanView,
} from "@kataria-syntex/shared/delivery-challan-html";
import {
  masterInputSchema,
  type MasterRecord,
} from "@kataria-syntex/shared/masters";

const company: MasterRecord = {
  id: "company-1",
  ...masterInputSchema.parse({
    kind: "company",
    name: "Kataria Syntex",
    address: "Ring Road, Surat",
  }),
};

const view: DeliveryChallanView = {
  title: "Delivery Challan",
  number: "DC1-10",
  date: "2026-11-01",
  financialYear: "FY 2026-27",
  firm: {
    ...firmFromMaster(company, "Kataria Syntex"),
    address: "Ring Road, Surat",
  },
  party: {
    name: "Shree Textiles",
    address: "Plot 4, Sachin",
    mobile: "",
    gstin: "",
  },
  remarks: "",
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

describe("challan print output", () => {
  test("omits blank firm GSTIN, PAN and contact lines", () => {
    const firm = firmFromMaster(company, "Kataria Syntex");
    expect(firm).toMatchObject({
      name: "Kataria Syntex",
      mobile: "",
      gstin: "",
      pan: "",
    });
    const html = deliveryChallanHtml(view);
    expect(html).not.toContain("GSTIN");
    expect(html).not.toContain("PAN No.");
    expect(html).not.toContain("Contact No.");
    expect(html).not.toContain("Mobile:");
    expect(html).not.toContain('class="registration"');
    expect(html).not.toContain('class="party-contact"');
  });

  test("treats whitespace-only GSTIN, PAN and contact values as blank", () => {
    const html = deliveryChallanHtml({
      ...view,
      firm: { ...view.firm, gstin: "   ", pan: "   ", mobile: "   " },
      party: { ...view.party, gstin: "   ", mobile: "   " },
    });
    expect(html).not.toContain("GSTIN");
    expect(html).not.toContain("PAN No.");
    expect(html).not.toContain("Contact No.");
    expect(html).not.toContain("Mobile:");
  });
});
