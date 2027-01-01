import { describe, expect, test } from "bun:test";
import type {
  DeliveryChallanRow,
  DeliveryChallanView,
} from "@kataria-syntex/shared/challan-paper";
import { challanPdf } from "../../src/main/lib/pdf/challan-pdf";
import { copyText, readPdf, type PdfPageText } from "./pdf-text";

const row: DeliveryChallanRow = {
  packType: "box",
  boxNo: "1596",
  bags: null,
  cheese: 12,
  grossKg: 100.5,
  lessKg: 8.5,
  netKg: 92,
  denier: "75D",
  color: "Black",
  lotNo: "LOT-9",
};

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
  rows: [row],
  copies: ["Original", "Duplicate"],
};

const draw = async (next: DeliveryChallanView) =>
  (await readPdf(await challanPdf(next))).pages;
const original = async (next: DeliveryChallanView) =>
  copyText((await draw(next))[0]);

const rows = (count: number, change: Partial<DeliveryChallanRow> = {}) =>
  Array.from({ length: count }, (_, index) => ({
    ...row,
    boxNo: String(2000 + index),
    lotNo: `L-${Math.floor(index / 7)}`,
    ...change,
  }));

/** Every word inside its own copy, and no table row below the totals' top. */
function expectTidy(pages: PdfPageText[]) {
  for (const page of pages) {
    for (const word of page.words) {
      const fold = word.x < 105 ? 0 : 105;
      expect(word.x).toBeGreaterThanOrEqual(fold + 4.4);
      expect(word.x + word.width).toBeLessThanOrEqual(fold + 100.7);
      expect(word.y).toBeGreaterThan(4.5);
      expect(word.y).toBeLessThan(145);
    }
    for (const half of [0, 105]) {
      const copy = page.words.filter(
        (word) => word.x >= half && word.x < half + 105,
      );
      const caption = copy.find((word) =>
        word.text.startsWith("Challan totals"),
      );
      const head = copy.find((word) => word.text === "Sr.");
      if (!caption || !head) continue;
      const totalsTop = caption.y - caption.size;
      // The Color and Net Wt. columns stand right above the totals.
      const last = copy.filter((word) => word.y < caption.y - 0.1);
      for (const word of last) expect(word.y).toBeLessThan(totalsTop - 0.3);
      // Nothing of the table is drawn among the totals either.
      const totals = copy.filter(
        (word) => word.x > half + 62 && word.y >= totalsTop,
      );
      expect(totals.some((word) => word.text === row.denier)).toBe(false);
    }
  }
}

describe("delivery challan PDF", () => {
  test("is one A5 landscape sheet with Original left and Duplicate right", async () => {
    const bytes = await challanPdf(view);
    expect(new TextDecoder().decode(bytes.subarray(0, 5))).toBe("%PDF-");
    // Standard fonts stay outside the file, so it is a few kilobytes.
    expect(bytes.byteLength).toBeLessThan(10_000);
    const { title, pages } = await readPdf(bytes);
    expect(title).toBe("Delivery Challan DC1-10");
    expect(pages).toHaveLength(1);
    expect(pages[0]?.width).toBeCloseTo(210, 1);
    expect(pages[0]?.height).toBeCloseTo(148, 1);
    expect(copyText(pages[0], "left")).toContain("ORIGINAL");
    expect(copyText(pages[0], "right")).toContain("DUPLICATE");
    expect(copyText(pages[0], "right")).toBe(
      copyText(pages[0], "left")
        .replace("ORIGINAL", "DUPLICATE")
        .replace("Original", "Duplicate"),
    );
    expectTidy(pages);
  });

  test("prints every value in the paper's order", async () => {
    const text = await original(view);
    let at = -1;
    for (const words of [
      "Delivery Challan ORIGINAL Kataria Syntex Ring Road, Surat",
      "Contact No.: +91 93758 30760",
      "M/s, Shree Textiles Plot 4, Sachin",
      "Mobile: +91 90000 00000 · GSTIN: 24AAAAA0000A1Z5",
      "Challan No. DC1-10 Date 01-11-2026 FY 2026-27",
      "Sr. Box No. Cones Gross Wt. Tare Wt. Net Wt. Denier Color Lot No.",
      "1 1596 12 100.500 8.500 92.000 75D Black LOT-9",
      "GSTIN : 24BBBBB0000B1Z6 PAN No. : BBBBB0000B",
      "Remarks: Handle with care",
      "Challan totals · kg",
      "Total Box 1 Total Cones 12 Total Gross Wt. 100.500 Total Tare Wt. 8.500 Total Net Wt. 92.000",
      "Receiver's Sign. For Kataria Syntex AUTHORISED SIGNATORY",
      "Page 1 of 1",
    ]) {
      const found = text.indexOf(words);
      expect(found, words).toBeGreaterThan(at);
      at = found;
    }
    for (const gone of [
      "Delivery At",
      "Broker",
      "Invoice No.",
      "HSN",
      "Per cone",
      "Order No.",
      "Terms",
      "undefined",
      "null",
    ])
      expect(text).not.toContain(gone);
  });

  test("prints entered text as text", async () => {
    const text = await original({
      ...view,
      party: { ...view.party, name: 'Sons & Co <script>"x"</script>' },
      rows: [{ ...row, color: "<b>Black</b>", denier: '75"D' }],
      firm: { ...view.firm, gstin: "A & B", pan: "A < B" },
      remarks: "Line one <b>bold</b>\nLine two & more",
    });
    expect(text).toContain('Sons & Co <script>"x"</script>');
    expect(text).toContain("<b>Black</b>");
    expect(text).toContain('75"D');
    expect(text).toContain("Line one <b>bold</b> Line two & more");
    expect(text).toContain("GSTIN : A & B PAN No. : A < B");
  });

  test("prints Box or Bag once, and beside each number when a challan has both", async () => {
    const bag = { ...row, packType: "bag" as const };
    const boxes = await original(view);
    expect(boxes).toContain("Box No.");
    expect(boxes).toContain("Total Box 1");
    const bags = await original({ ...view, rows: [bag] });
    expect(bags).toContain("Bag No.");
    expect(bags).toContain("Total Bag 1");
    expect(bags).not.toContain("Box");
    const both = await original({ ...view, rows: [row, bag] });
    expect(both).toContain("Box / Bag");
    expect(both).toContain("Box 1596");
    expect(both).toContain("Bag 1596");
    // Box 1596 and Bag 1596 are two packages.
    expect(both).toContain("Total Box / Bag 2");
  });

  test("leaves out blank GSTIN, PAN, contact and address, spaces included", async () => {
    for (const blank of ["", "   "]) {
      const text = await original({
        ...view,
        firm: { ...view.firm, gstin: blank, pan: blank, mobile: blank },
        party: { ...view.party, gstin: blank, mobile: blank, address: blank },
        remarks: blank,
      });
      for (const gone of ["GSTIN", "PAN No.", "Contact No.", "Mobile:"])
        expect(text).not.toContain(gone);
      expect(text).toContain("Shree Textiles Challan No.");
      expect(text).toContain("Remarks: Challan totals");
    }
  });

  test("leaves an unweighed row blank and counts loose bags", async () => {
    const text = await original({
      ...view,
      rows: [
        {
          ...row,
          boxNo: "",
          bags: 3,
          cheese: null,
          grossKg: null,
          lessKg: null,
          netKg: null,
        },
      ],
    });
    expect(text).toContain("1 3 bags 75D Black LOT-9");
    expect(text).toContain("Total Box 3");
  });

  test("prints short terms on the sheet and omits them when blank", async () => {
    const terms =
      "1. Keep lots separate.\n\n2. Subject to test <jurisdiction>.";
    const text = await original({ ...view, firm: { ...view.firm, terms } });
    expect(text).toContain(
      "Terms & Conditions: 1. Keep lots separate. 2. Subject to test <jurisdiction>.",
    );
    const blank = await original({
      ...view,
      firm: { ...view.firm, terms: "   \n  " },
    });
    expect(blank).not.toContain("Terms");
  });

  test("prints linked Job Work orders, a long list across the sheet", async () => {
    const few = await original({ ...view, orderNo: "ORD-7, ORD-9" });
    expect(few).toContain("Order No.: ORD-7, ORD-9");
    const many = Array.from({ length: 60 }, (_, index) => `ORDER-${index}`);
    const pages = await draw({ ...view, orderNo: many.join(", ") });
    expect(copyText(pages[0])).toContain("Order No.: See continuation pages.");
    expect(copyText(pages[1])).toContain("ORDER-59");
    expectTidy(pages);
  });

  test("formats phone numbers and gives a wrapped contact line its height", async () => {
    const few = await draw({
      ...view,
      firm: { ...view.firm, mobile: "+919375830760, 9000000000" },
      party: { ...view.party, mobile: "9876543210" },
    });
    const text = copyText(few[0]);
    expect(text).toContain("Contact No.: +91 93758 30760, +91 90000 00000");
    expect(text).toContain("Mobile: +91 98765 43210 · GSTIN: 24AAAAA0000A1Z5");
    const many = await draw({
      ...view,
      firm: {
        ...view.firm,
        mobile: Array.from({ length: 8 }, () => "+919375830760").join(", "),
      },
    });
    const headY = (page?: PdfPageText) =>
      page?.words.find((word) => word.text === "Sr.")?.y ?? 0;
    expect(headY(many[0])).toBeGreaterThan(headY(few[0]) + 2);
  });
});

describe("challan pages", () => {
  test("a Triplicate follows on its own sheet with a blank right half", async () => {
    const pages = await draw({
      ...view,
      copies: ["Original", "Duplicate", "Triplicate"],
    });
    expect(pages).toHaveLength(2);
    expect(copyText(pages[1])).toContain("TRIPLICATE");
    expect(copyText(pages[1])).toContain("Page 1 of 1");
    expect(copyText(pages[1], "right")).toBe("");
  });

  test("a long challan continues, repeats its identity and totals everything", async () => {
    const pages = await draw({ ...view, rows: rows(60), groupByLot: true });
    expect(pages.length).toBeGreaterThan(2);
    const all = pages.map((page) => copyText(page));
    all.forEach((text, index) => {
      expect(text).toContain("Kataria Syntex");
      expect(text).toContain("M/s, Shree Textiles");
      expect(text).toContain("Challan totals · all pages · kg");
      expect(text).toContain("Total Box 60");
      expect(text).toContain("Total Net Wt. 5520.000");
      expect(text).toContain("This page: ");
      expect(text).toContain(`Page ${index + 1} of ${pages.length}`);
    });
    for (let index = 0; index < 60; index++)
      expect(all.filter((text) => text.includes(` ${2000 + index} `))).toEqual([
        expect.stringContaining(`${index + 1} ${2000 + index} 12`),
      ]);
    expectTidy(pages);
  });

  test("200 rows with three copies stay tidy", async () => {
    const pages = await draw({
      ...view,
      rows: rows(200),
      copies: ["Original", "Duplicate", "Triplicate"],
    });
    expect(pages.length % 2).toBe(0);
    expect(copyText(pages.at(-1))).toContain("200 2199 12 100.500");
    expectTidy(pages);
  });

  test("identical rows keep their own serial numbers", async () => {
    const text = await original({ ...view, rows: [row, row, row] });
    expect(text).toContain("3 1596 12 100.500");
  });

  test("long address, terms and remarks print whole on each copy's continuation", async () => {
    const pages = await draw({
      ...view,
      firm: {
        ...view.firm,
        address: "Industrial estate address ".repeat(25) + "Address-end",
        terms: "Keep lots separate. ".repeat(30) + "Terms-end",
      },
      remarks: "Keep packages dry. ".repeat(25) + "Remarks-end",
      copies: ["Original", "Duplicate", "Triplicate"],
    });
    const first = copyText(pages[0]);
    expect(first).toContain("Remarks: See continuation pages.");
    expect(first).toContain("Terms & Conditions: See continuation pages.");
    const every = pages
      .flatMap((page) => [copyText(page), copyText(page, "right")])
      .join("\n");
    for (const end of ["Address-end", "Terms-end", "Remarks-end"])
      expect(every.split(end)).toHaveLength(4);
    expect(every).toContain("Challan continuation");
    expectTidy(pages);
  });
});

describe("text the paper has to fit", () => {
  test("the longest values the app saves never overflow", async () => {
    const wide = (length: number) => "W".repeat(length);
    const pages = await draw({
      ...view,
      title: wide(80),
      number: "9".repeat(80),
      orderNo: Array.from({ length: 60 }, () => "ORDER-1000").join(", "),
      firm: {
        ...view.firm,
        name: "WWWW MMMMMMMM INDUSTRIES ".repeat(5).slice(0, 120),
        address: "WWWW MMMMMMMM ".repeat(70),
        mobile: Array.from({ length: 10 }, () => "+919375830760").join(", "),
        terms: "WWWW MMMMMMMM ".repeat(300),
      },
      party: {
        ...view.party,
        name: wide(120),
        address: "WWWW MMMMMMMM ".repeat(70),
      },
      remarks: "WWWW MMMMMMMM ".repeat(70),
      rows: rows(4, {
        boxNo: wide(32),
        cheese: 1_000_000,
        grossKg: 99_999_999.999,
        lessKg: 99_999_999.999,
        netKg: 99_999_999.999,
        denier: wide(60),
        color: wide(120),
        lotNo: wide(60),
      }),
    });
    expectTidy(pages);
    const first = copyText(pages[0]).replaceAll(" ", "");
    expect(first).toContain("99999999.999");
    expect(first).toContain(wide(120));
  });

  test("a four-digit box number and a two-digit serial stay on one line", async () => {
    const pages = await draw({ ...view, rows: rows(12) });
    const words = pages[0]?.words.map((word) => word.text) ?? [];
    expect(words).toContain("2011");
    expect(words).toContain("12");
  });

  test("the serial counts on through lots, pages and copies, three digits at full size", async () => {
    const pages = await draw({ ...view, rows: rows(120), groupByLot: true });
    const serials = (fold: number) =>
      pages.flatMap((page) => {
        const copy = page.words.filter(
          (word) => word.x >= fold && word.x < fold + 105,
        );
        const head = copy.find((word) => word.text === "Sr.");
        if (!head) throw new Error("No Sr. column");
        return copy.filter(
          (word) =>
            word.y > head.y + 1 &&
            word.x < fold + 9.5 &&
            /^\d{1,3}$/.test(word.text),
        );
      });
    for (const fold of [0, 105])
      expect(serials(fold).map((word) => Number(word.text))).toEqual(
        Array.from({ length: 120 }, (_, index) => index + 1),
      );
    const sizes = new Set(serials(0).map((word) => word.size.toFixed(2)));
    expect(sizes.size).toBe(1);
  });

  test("odd punctuation prints in ordinary letters", async () => {
    const text = await original({
      ...view,
      remarks:
        "5\u2032 \u2212 3\u2033 \u2018ok\u2019\u00a0non\u2011stop \ufb01ne\u200b",
    });
    expect(text).toContain("5' - 3\" \u2018ok\u2019 non-stop fine");
  });

  test("other scripts never throw or vanish without a canvas", async () => {
    const text = await original({
      ...view,
      party: { ...view.party, name: "\u0936\u094d\u0930\u0940 RAM" },
      remarks: "\u20b9500, \u0101m",
    });
    expect(text).toContain("? RAM");
    expect(text).toContain("Remarks: Rs.500, am");
  });
});
