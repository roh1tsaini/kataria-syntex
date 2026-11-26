import { describe, expect, test } from "bun:test";
import {
  challanRecordSchema,
  packingRecordSchema,
} from "@kataria-syntex/shared";
import type {
  ChallanRecord,
  MasterRecord,
  PackingRecord,
} from "@kataria-syntex/shared";
import {
  cartonStickersHtml,
  DO_NOT_MIX_LINE,
} from "../../src/main/lib/carton-sticker-html";
import {
  challanRowHeightMm,
  challanRowSpaceMm,
  challanTotals,
  deliveryChallanHtml,
  paginateChallanRows,
  type DeliveryChallanRow,
} from "../../src/main/lib/delivery-challan-html";
import { dispatchReportHtml } from "../../src/main/lib/dispatch-report-html";
import {
  cartonStickerViews,
  challanTitle,
  colorMap,
  deliveryChallanView,
  dispatchReportView,
  partyPrintsName,
} from "../../src/main/lib/operation-print-models";
import {
  escapeHtml,
  financialYearLabel,
  printBoxNo,
  printKg,
  printLongDate,
  printShortDate,
} from "../../src/main/lib/print-format";

const company: MasterRecord = {
  kind: "company",
  id: "c1",
  name: "KATARIA SYNTEX",
  address: "Plot No. 115-116, Jai Jalaram Ind. Estate\nPandesara, Surat 394221",
  gstin: "24ABCDE1234F1Z5",
  pan: "ABCDE1234F",
  mobile: "+91 93758 30760",
  terms: "",
};

const party: MasterRecord = {
  kind: "party",
  id: "p1",
  name: "SHRI RAM EMBROIDERY",
  address: "Ludhiana",
  gstin: "03ABCDE1234F1Z5",
  mobile: "98140 00000",
  tags: ["customer"],
  locations: [
    {
      id: "loc1",
      name: "Godown 2",
      address: "Focal Point, Ludhiana",
      isDefault: true,
    },
  ],
  jobWorker: null,
  shortCode: "",
  city: "",
  state: "",
  printNameOnDocument: true,
  defaultBrokerId: null,
  bookingStation: "",
  godownAddress: "",
  distanceKm: null,
};

const color: MasterRecord = {
  kind: "color",
  id: "col1",
  name: "COFFEE",
  code: "1152",
  partyId: null,
  notes: "",
  isDark: true,
  shadeSystem: "customer_name",
  depth: null,
  defaultQualityId: null,
  aliases: [],
  recipes: [],
};

const colors = colorMap([color]);

function challan(overrides: Partial<ChallanRecord> = {}): ChallanRecord {
  return challanRecordSchema.parse({
    id: "ch1",
    revision: 1,
    updatedAt: "2026-08-08T10:00:00.000Z",
    companyId: "c1",
    challanType: "delivery",
    seriesCode: "DC1",
    customHeading: "",
    date: "2026-08-08",
    partyId: "p1",
    partyName: "SHRI RAM EMBROIDERY",
    deliveryLocationId: "loc1",
    deliveryLocationLabel: "Godown 2",
    vehicleNo: "GJ05AB1234",
    driver: "",
    ewayBillNo: "",
    hsnCode: "54023300",
    remarks: "Keep lots separate",
    challanNo: "DC1-267",
    reason: "",
    totalRows: 2,
    totalBags: 0,
    totalCones: 45,
    totalGrossKg: 81.82,
    totalLessKg: 6.82,
    totalNetKg: 75,
    rows: [
      {
        key: "r1",
        sourceBatchId: "b1",
        boxNo: "BOX-1596",
        lotNo: "246",
        denier: "225 RESAM SILK",
        colorId: "col1",
        colorLabel: "COFFEE",
        bags: "",
        cones: "27",
        grossKg: "40",
        lessKg: "3.35",
      },
      {
        key: "r2",
        sourceBatchId: "b2",
        boxNo: "BOX-1597",
        lotNo: "246",
        denier: "225 RESAM SILK",
        colorId: null,
        colorLabel: "OFF WHITE -8012",
        bags: "",
        cones: "18",
        grossKg: "41.82",
        lessKg: "3.47",
      },
    ],
    ...overrides,
  });
}

function packing(): PackingRecord {
  return packingRecordSchema.parse({
    id: "pk1",
    revision: 1,
    updatedAt: "2026-04-01T10:00:00.000Z",
    companyId: "c1",
    sourceBatchId: "src",
    date: "2026-04-01",
    lotNo: "246",
    colorId: "col1",
    colorLabel: "COFFEE",
    denier: "300 LICHI",
    tubeTareId: null,
    tubeTareLabel: "",
    tubeGrams: 80,
    boxTareId: null,
    boxTareLabel: "",
    boxGrams: 1850,
    remarks: "",
    totalCones: 0,
    totalGrossKg: 0,
    totalLessKg: 0,
    totalNetKg: 0,
    totalBoxes: 8,
    rejectBoxes: 1,
    boxes: Array.from({ length: 8 }, (_, index) => ({
      key: `k${index}`,
      batchId: `batch${index}`,
      boxNo: `BOX-${1032 + index}`,
      unit: "kg" as const,
      gross: "29.46",
      cones: "18",
      manualLess: false,
      less: "",
      isReject: index === 7,
      rejectNote: "",
    })),
  });
}

describe("paper formats", () => {
  test("financial year turns over on 1 April", () => {
    expect(financialYearLabel("2026-03-31")).toBe("FY 2025-26");
    expect(financialYearLabel("2026-04-01")).toBe("FY 2026-27");
    expect(financialYearLabel("2027-01-15")).toBe("FY 2026-27");
    expect(financialYearLabel("2099-12-31")).toBe("FY 2099-00");
    expect(financialYearLabel("not a date")).toBe("");
  });

  test("box numbers print as the plain running number", () => {
    expect(printBoxNo("BOX-1596")).toBe("1596");
    expect(printBoxNo("box-7")).toBe("7");
    expect(printBoxNo("A12")).toBe("A12");
  });

  test("dates and weights use the pad shapes", () => {
    expect(printShortDate("2026-08-08")).toBe("08-08-26");
    expect(printLongDate("2026-08-08")).toBe("08-08-2026");
    expect(printKg(36.65)).toBe("36.650");
    expect(printKg(0.1 + 0.2)).toBe("0.300");
    expect(printKg(null)).toBe("");
    expect(escapeHtml(`<b>"x" & 'y'</b>`)).toBe(
      "&lt;b&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/b&gt;",
    );
  });
});

describe("delivery challan", () => {
  const sources = {
    company,
    companyName: "Fallback",
    party,
    colors,
  };

  test("maps the record, masters and copies into the view", () => {
    const view = deliveryChallanView(challan(), sources, { triplicate: true });
    expect(view.title).toBe("Delivery Challan");
    expect(view.number).toBe("DC1-267");
    expect(view.financialYear).toBe("FY 2026-27");
    expect(view.firm.gstin).toBe("24ABCDE1234F1Z5");
    expect(view.party).toMatchObject({
      name: "SHRI RAM EMBROIDERY",
      gstin: "03ABCDE1234F1Z5",
      printName: true,
    });
    expect(view.deliveryAt).toEqual({
      name: "Godown 2",
      address: "Focal Point, Ludhiana",
    });
    expect(view.copies).toEqual(["Original", "Duplicate", "Triplicate"]);
    expect(view.rows[0]).toMatchObject({
      boxNo: "1596",
      cheese: 27,
      grossKg: 40,
      lessKg: 3.35,
      netKg: 36.65,
      color: "1152 COFFEE",
    });
    expect(view.rows[1].color).toBe("OFF WHITE -8012");
    expect(view.through).toBe("");
  });

  test("titles follow the challan type", () => {
    expect(challanTitle(challan({ challanType: "job_send" }))).toBe(
      "Jobwork Delivery Challan",
    );
    expect(challanTitle(challan({ challanType: "return" }))).toBe(
      "Return Challan",
    );
    expect(
      challanTitle(
        challan({ challanType: "custom", customHeading: "Sample challan" }),
      ),
    ).toBe("Sample challan");
  });

  test("a party whose name must not go prints a blank M/s line", () => {
    const hidden = { ...party, printNameOnDocument: false };
    expect(partyPrintsName(hidden)).toBe(false);
    expect(partyPrintsName(party)).toBe(true);
    const html = deliveryChallanHtml(
      deliveryChallanView(challan(), { ...sources, party: hidden }),
    );
    expect(html).not.toContain("SHRI RAM EMBROIDERY");
    expect(html).not.toContain("03ABCDE1234F1Z5");
    expect(html).toContain('class="write-in"');
  });

  test("prints the real column words, totals stack and terms", () => {
    const html = deliveryChallanHtml(deliveryChallanView(challan(), sources));
    for (const word of [
      "Sr.",
      "Box No.",
      "Cheese",
      "Gross Wt.",
      "Less Wt.",
      "Nett Wt.",
      "Denier",
      "Color",
      "Lot No.",
      "Total Box",
      "Total Cheese",
      "Total Gross Wt.",
      "Total Less Wt.",
      "Total Nett Wt.",
      "1. Please do not mix different lots.",
      "2. Subject to Surat jurisdiction.",
      "GSTIN : 24ABCDE1234F1Z5",
      "PAN No. : ABCDE1234F",
      "Receiver's Sign.",
      "AUTHORISED SIGNATORY",
      "Through:",
      "P/P / R.R / M.R. No.:",
      "L.R. No.:",
      "Consignee / Delivery At:",
      "FY 2026-27",
      "08-08-26",
      "@page{size:A5 landscape",
    ])
      expect(html).toContain(word);
    expect(html.indexOf("Total Box")).toBeLessThan(
      html.indexOf("Total Nett Wt."),
    );
    expect(html.match(/data-copy="Original"/g)).toHaveLength(1);
    expect(html.match(/data-copy="Duplicate"/g)).toHaveLength(1);
    expect(html).not.toContain("Triplicate");
    expect(html).toContain('<b class="strong">75.000</b>');
    expect(html).not.toContain("<script");
  });

  test("optional fields print only when filled", () => {
    const view = {
      ...deliveryChallanView(challan(), sources),
      broker: "R K AGENCY",
      invoiceNo: "G-14",
      buyersOrderNo: "",
    };
    const html = deliveryChallanHtml(view);
    expect(html).toContain("Broker:");
    expect(html).toContain("R K AGENCY");
    expect(html).toContain("Invoice No.:");
    expect(html).not.toContain("Buyer's Order No.:");
    expect(html).not.toContain("Driver:");
  });

  test("wrapped names make a row taller and leave less room", () => {
    const base = deliveryChallanView(challan(), sources).rows[0];
    expect(challanRowHeightMm({ ...base, denier: "300 LICHI" })).toBeLessThan(
      challanRowHeightMm({
        ...base,
        denier: "225 RESAM SILK MILLS SPECIAL TWIST EXTRA",
      }),
    );
    const plain = deliveryChallanView(challan(), sources);
    expect(
      challanRowSpaceMm({
        ...plain,
        broker: "R K AGENCY",
        invoiceNo: "G-14",
        buyersOrderNo: "PO 1",
      }),
    ).toBeLessThan(challanRowSpaceMm(plain));
  });

  test("totals count box rows once and loose rows by bags", () => {
    const rows: DeliveryChallanRow[] = [
      {
        boxNo: "1",
        bags: null,
        cheese: 18,
        grossKg: 29.46,
        lessKg: 3.29,
        netKg: 26.17,
        denier: "300 LICHI",
        color: "RED",
        lotNo: "",
      },
      {
        boxNo: "",
        bags: 3,
        cheese: null,
        grossKg: 64.996,
        lessKg: 0,
        netKg: 64.996,
        denier: "300 LICHI",
        color: "RED",
        lotNo: "",
      },
    ];
    expect(challanTotals(rows)).toEqual({
      boxes: 4,
      cheese: 18,
      grossKg: 94.456,
      lessKg: 3.29,
      netKg: 91.166,
    });
  });

  test("counts one mixed-lot carton while adding both rows' weights", () => {
    const [row] = deliveryChallanView(challan(), sources).rows;
    const view = deliveryChallanView(challan(), sources);
    expect(challanTotals([row, { ...row, lotNo: "other" }])).toMatchObject({
      boxes: 1,
      netKg: 73.3,
    });
    const html = deliveryChallanHtml({
      ...view,
      firm: { ...view.firm, gstin: "A & B", pan: "A < B" },
    });
    expect(html).toContain("GSTIN : A &amp; B<br>PAN No. : A &lt; B");
  });

  test("long challans continue on numbered pages and repeat identity", () => {
    const many = challan({
      rows: Array.from({ length: 30 }, (_, index) => ({
        ...challan().rows[0],
        key: `r${index}`,
        boxNo: `BOX-${2000 + index}`,
      })),
    });
    const view = deliveryChallanView(many, sources, { triplicate: true });
    const space = challanRowSpaceMm(view);
    expect(space).toBeGreaterThan(30);
    const pages = paginateChallanRows(view.rows, space);
    expect(pages.flat()).toHaveLength(30);
    for (const page of pages)
      expect(
        page.reduce((sum, row) => sum + challanRowHeightMm(row), 0),
      ).toBeLessThanOrEqual(space);
    const html = deliveryChallanHtml(view);
    const pageCount = html.match(/Page 1 of (\d+)/)?.[1];
    expect(Number(pageCount)).toBeGreaterThan(1);
    // Original, Duplicate and Triplicate on every content page.
    expect(html.match(/<section class="copy"/g)).toHaveLength(
      Number(pageCount) * 3,
    );
    expect(html).toContain("Challan totals · all pages");
    expect(html).toContain(">30<");
  });

  test("prints long addresses, terms and remarks on each copy's continuation", () => {
    const view = deliveryChallanView(challan(), sources, { triplicate: true });
    const html = deliveryChallanHtml({
      ...view,
      firm: {
        ...view.firm,
        address: "Industrial estate address ".repeat(25) + "Address-end",
        terms: "Keep lots separate. ".repeat(30) + "Terms-end",
      },
      remarks: "Keep packages dry. ".repeat(25) + "Remarks-end",
    });
    expect(html).toContain("See continuation pages.");
    for (const end of ["Address-end", "Terms-end", "Remarks-end"])
      expect(html.split(end)).toHaveLength(4);
    expect(html).toContain('class="copy appendix" data-copy="Triplicate"');
  });
});

describe("carton stickers", () => {
  test("one sticker per packed box, rejects skipped, tare from cheese and cover", () => {
    const stickers = cartonStickerViews(packing(), {
      firmName: "KATARIA SYNTEX",
      party: { name: "SHRI RAM EMBROIDERY", printName: true },
      colors,
    });
    expect(stickers).toHaveLength(7);
    expect(stickers[0]).toMatchObject({
      boxNo: "1032",
      financialYear: "FY 2026-27",
      partyName: "SHRI RAM EMBROIDERY",
      lotNo: "246",
      grossKg: 29.46,
      lessKg: 3.29,
      netKg: 26.17,
      cheese: 18,
      denier: "300 LICHI",
      shade: "1152 COFFEE",
    });
  });

  test("a hidden party name leaves the party line blank", () => {
    const stickers = cartonStickerViews(packing(), {
      firmName: "KATARIA SYNTEX",
      party: { name: "SHRI RAM EMBROIDERY", printName: false },
      colors,
    });
    expect(stickers.every((sticker) => sticker.partyName === null)).toBe(true);
  });

  test("six labels to an A4 sheet with the exact do-not-mix line", () => {
    const stickers = cartonStickerViews(packing(), {
      firmName: "KATARIA SYNTEX",
      party: null,
      colors,
    });
    const html = cartonStickersHtml("Carton stickers", stickers);
    expect(DO_NOT_MIX_LINE).toBe(
      "Please do not mix this lot no. with any other lot no.",
    );
    expect(html.split(DO_NOT_MIX_LINE)).toHaveLength(8);
    expect(html.match(/<div class="sheet">/g)).toHaveLength(2);
    for (const word of [
      "Carton No.",
      "Lot No.",
      "Gross Wt.",
      "Less Wt.",
      "Nett Wt.",
      "Denier",
      "Sh.",
      "Cheese",
      "FY 2026-27",
      "@page{size:A4 portrait",
    ])
      expect(html).toContain(word);
    expect(html.indexOf("Gross Wt.")).toBeLessThan(html.indexOf("Less Wt."));
    expect(html.indexOf("Less Wt.")).toBeLessThan(html.indexOf("Nett Wt."));
  });
});

describe("sales challan report", () => {
  test("escapes date fallback text and preserves literal firm characters", () => {
    const html = dispatchReportHtml({
      firmName: "Yarn $& Co",
      from: "A < B",
      to: "A & B",
      partyName: null,
      printedAt: "",
      groups: [],
    });
    expect(html).toContain("FROM : A &lt; B &nbsp; TO : A &amp; B");
    expect(html).toContain('content:"Yarn $& Co · Sales challan report"');
  });
  const records = [
    challan({ id: "a", challanNo: "DC1-10", date: "2026-08-09" }),
    challan({ id: "b", challanNo: "DC1-9", date: "2026-08-09" }),
    challan({ id: "c", challanNo: "DC1-2", date: "2026-08-01" }),
    challan({ id: "d", challanNo: "RT1-1", challanType: "return" }),
  ];

  test("covers delivery challans in date and number order", () => {
    const view = dispatchReportView(records, {
      firmName: "KATARIA SYNTEX",
      from: undefined,
      to: undefined,
      printedAt: "09-08-2026 18:36",
      colors,
    });
    expect(view.groups.map((group) => group.challanNo)).toEqual([
      "DC1-2",
      "DC1-9",
      "DC1-10",
    ]);
    expect(view.from).toBe("2026-08-01");
    expect(view.to).toBe("2026-08-09");
    expect(view.partyName).toBe("SHRI RAM EMBROIDERY");
    expect(view.groups[0].rows[0]).toMatchObject({
      boxNo: "1596",
      netKg: 36.65,
      color: "1152 COFFEE",
    });
  });

  test("names no single party when several appear", () => {
    const view = dispatchReportView(
      [...records, challan({ id: "e", partyName: "OTHER PARTY" })],
      {
        firmName: "KATARIA SYNTEX",
        from: "2026-08-01",
        to: "2026-08-31",
        printedAt: "",
        colors,
      },
    );
    expect(view.partyName).toBeNull();
    const html = dispatchReportHtml(view);
    expect(html).toContain("PARTY NAME : <b>All parties</b>");
    expect(html).toContain("FROM : 01-08-2026");
  });

  test("counts a loose row by its bags, like the challan", () => {
    const loose = challan({
      rows: [
        challan().rows[0],
        {
          ...challan().rows[1],
          key: "loose",
          boxNo: "",
          bags: "3",
          cones: "",
        },
      ],
    });
    const html = dispatchReportHtml(
      dispatchReportView([loose], {
        firmName: "KATARIA SYNTEX",
        from: "2026-08-08",
        to: "2026-08-08",
        printedAt: "",
        colors,
      }),
    );
    expect(html).toContain("<td>3 bags</td>");
    expect(html).toContain("Grand Total · 1 challan · 4 boxes");
  });

  test("prints the grouped register words and grand total", () => {
    const html = dispatchReportHtml(
      dispatchReportView(records, {
        firmName: "KATARIA SYNTEX",
        from: "2026-08-01",
        to: "2026-08-09",
        printedAt: "09-08-2026 18:36",
        colors,
      }),
    );
    for (const word of [
      "SALES CHALLAN REPORT (DATE-PARTY WISE)",
      "Date",
      "Ch. No.",
      "Party Name",
      "Box No.",
      "Lot No.",
      "Gross Wt.",
      "Less Wt.",
      "Nett Wt.",
      "Denier Name",
      "Color Name",
      "Remarks",
      "Grand Total · 3 challans · 6 boxes",
      "225.000",
      "@page{size:A4 landscape",
    ])
      expect(html).toContain(word);
  });

  test("renders stored transport, reference fields, second consignee and QR SVG", () => {
    const testSources = {
      company,
      companyName: "Fallback",
      party,
      colors,
    };
    const consigneeParty = {
      ...party,
      id: "party-consignee",
      name: "BHARAT DYEING",
      address: "Plot 88, GIDC Sachin",
      locations: [],
    };
    const filled = challan({
      consigneePartyId: consigneeParty.id,
      consigneeName: consigneeParty.name,
      consigneeAddress: consigneeParty.address,
      throughPartyId: "party-transporter",
      through: "Ratan Transport",
      ppRrMrNo: "PP-112",
      lrNo: "LR-908",
      brokerId: "party-broker",
      broker: "Mehta Agency",
      buyersOrderNo: "PO-445",
      invoiceNo: "G-712",
      driver: "Suresh",
      ewayBillNo: "123456789012",
    });
    const view = deliveryChallanView(
      filled,
      { ...testSources, consignee: consigneeParty },
      {
        qrSvg: '<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>',
      },
    );
    expect(view.deliveryAt).toEqual({
      name: "BHARAT DYEING",
      address: "Plot 88, GIDC Sachin",
    });
    expect(view.through).toBe("Ratan Transport");
    expect(view.ppRrMrNo).toBe("PP-112");
    expect(view.lrNo).toBe("LR-908");
    expect(view.broker).toBe("Mehta Agency");
    expect(view.buyersOrderNo).toBe("PO-445");
    expect(view.invoiceNo).toBe("G-712");

    const html = deliveryChallanHtml(view);
    for (const text of [
      "BHARAT DYEING",
      "Plot 88, GIDC Sachin",
      "Ratan Transport",
      "PP-112",
      "LR-908",
      "Mehta Agency",
      "PO-445",
      "G-712",
      "Scan for electronic copy",
    ]) {
      expect(html).toContain(text);
    }

    const hiddenConsigneeView = deliveryChallanView(filled, {
      ...testSources,
      consignee: { ...consigneeParty, printNameOnDocument: false },
    });
    expect(hiddenConsigneeView.deliveryAt).toEqual({
      name: "",
      address: "Plot 88, GIDC Sachin",
    });
  });
});
