import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { fmtDay, fmtKg, type SharedChallan } from "@kataria-syntex/shared";
import { ChallanDetails } from "./challan-details";

const NOTES =
  "Weights and bags are recorded for the whole send; individual groups have not been weighed separately.";

/** A complete challan: every field the printed copy shows has a value. */
const full: SharedChallan = {
  number: "JW1-12",
  date: "2026-11-22",
  companyName: "Kataria Syntex",
  companyAddress: "Ring Road,\nSurat, Gujarat",
  companyGstin: "24AAAAA0000A1Z5",
  companyPan: "AAAAA0000A",
  companyMobile: "+91 93758 30760",
  companyTerms: "Interest at 18% after 30 days.\nCheque in the company name.",
  workerName: "Shree Dyeing",
  workerAddress: "Pandesara,\nSurat",
  workerGstin: "24BBBBB0000B1Z5",
  ownerName: "Kataria Syntex",
  bags: 24,
  cones: 480,
  grossKg: 1512.4,
  lessKg: 12.4,
  netKg: 1500,
  denier: "75/36",
  lotNo: "LOT-8842",
  tubeTare: { name: "Paper tube", grams: 8 },
  bagTare: { name: "PP bag", grams: 120 },
  manualLess: true,
  remarks: "Keep dry.",
  byName: "Rohit Kataria",
  rows: [
    { cones: 240, colorName: "Indigo" },
    { cones: 120, colorName: "Cream" },
    { cones: 120, colorName: "Indigo" },
  ],
};

const render = (challan: SharedChallan) =>
  renderToStaticMarkup(<ChallanDetails challan={challan} />);

describe("challan details", () => {
  test("shows the printed section titles in order", () => {
    const html = render(full);
    const titles = [...html.matchAll(/<h2[^>]*>(.*?)<\/h2>/g)].map(
      (match) => match[1],
    );
    expect(titles).toEqual([
      "From",
      "To",
      "Send",
      "Cone groups",
      "Tares",
      "Remarks",
      "Terms",
      "Issued by",
    ]);
  });

  test("labels every field the printed challan carries", () => {
    const html = render(full);
    for (const label of [
      "Name",
      "Address",
      "GSTIN",
      "PAN",
      "Mobile",
      "Party",
      "Number",
      "Date",
      "Owner",
      "Bags",
      "Cheese",
      "Gross kg",
      "Less kg",
      "Nett kg",
      "Denier",
      "Color",
      "Source lot",
      "Tube tare",
      "Bag tare",
      "Less entered manually",
      "Group 1",
      "Group 2",
      "Group 3",
    ]) {
      expect(html).toContain(`>${label}</dt>`);
    }
  });

  test("formats weights and dates with the shared helpers", () => {
    const html = render(full);
    expect(html).toContain(`>${fmtKg(full.grossKg)}</dd>`);
    expect(html).toContain(`>${fmtKg(full.lessKg)}</dd>`);
    expect(html).toContain(`>${fmtKg(full.netKg)}</dd>`);
    expect(html).toContain(`>${fmtDay(full.date)}</dd>`);
    // Groups keep en-IN and trim trailing zeros, like the paper.
    expect(fmtKg(full.grossKg)).toBe("1,512.4");
    expect(html).toContain(">24</dd>");
    expect(html).toContain(">480</dd>");
  });

  test("joins colours once each and keeps the printed tare text", () => {
    const html = render(full);
    expect(html).toContain(">Indigo, Cream</dd>");
    expect(html).toContain(">Paper tube · 8 g each</dd>");
    expect(html).toContain(">PP bag · 120 g each</dd>");
    expect(html).toContain(">240 cheese · Indigo</dd>");
    expect(html).toContain(">120 cheese · Cream</dd>");
  });

  test("hides cone groups and explains why when the send has no rows", () => {
    const html = render({ ...full, rows: [] });
    expect(html).not.toContain("Cone groups");
    expect(html).not.toContain("Group 1");
    expect(html).not.toContain(NOTES);
    // A send without planned groups has no colour line to print either.
    expect(html).toContain(">—</dd>");
  });

  test("shows the groups with their whole-send note when rows exist", () => {
    const html = render(full);
    expect(html).toContain("Cone groups");
    expect(html).toContain("Group 1");
    expect(html).toContain(NOTES);
    expect(html).toContain(">120 cheese · Cream</dd>");
  });

  test("falls back to Not planned for a group without a colour", () => {
    const html = render({
      ...full,
      rows: [{ cones: 240, colorName: null }],
    });
    expect(html).toContain(">Not planned</dd>");
    expect(html).toContain(">240 cheese · Not planned</dd>");
  });

  test("hides remarks and terms when the challan has none", () => {
    const html = render({ ...full, remarks: null, companyTerms: null });
    expect(html).not.toContain("Remarks");
    expect(html).not.toContain("Terms");
    expect(html).not.toContain("Keep dry.");
  });

  test("prints Less entered manually only when the less was typed", () => {
    expect(render(full)).toContain("Less entered manually");
    expect(render({ ...full, manualLess: false })).not.toContain(
      "Less entered manually",
    );
  });

  test("prints a dash for every empty value", () => {
    const html = render({
      ...full,
      denier: null,
      lotNo: null,
      cones: null,
      companyPan: null,
      workerAddress: null,
      tubeTare: null,
      rows: [{ cones: null, colorName: "Cream" }],
    });
    expect(html).not.toContain("null");
    expect(html).toContain(">—</dd>");
    expect(html).toContain(">— cheese · Cream</dd>");
  });

  test("renders a script-bearing remark as text, never as markup", () => {
    const html = render({ ...full, remarks: '<script>alert("x")</script>' });
    expect(html).not.toContain("<script");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&lt;/script&gt;");
  });

  test("keeps the address and remark line breaks", () => {
    const html = render(full);
    expect(html).toContain("Ring Road,\nSurat, Gujarat");
    expect(html).toContain("Pandesara,\nSurat");
    expect(html).toContain("whitespace-pre-wrap");
  });

  test("reads only fields the shared challan carries", () => {
    // Type-level: the prop is exactly SharedChallan, so a component that read
    // any other job-send field would fail to typecheck, not just to render.
    type Props = Parameters<typeof ChallanDetails>[0];
    const sharedOnly: SharedChallan extends Props["challan"]
      ? Props["challan"] extends SharedChallan
        ? true
        : false
      : false = true;
    const props: Props = { challan: full };
    expect(sharedOnly).toBe(true);
    expect(Object.keys(props)).toEqual(["challan"]);
  });
});
