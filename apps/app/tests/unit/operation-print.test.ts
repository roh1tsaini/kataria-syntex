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
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { masterListQuery } from "../../src/main/lib/masters-api";
import {
  printChallanRecord,
  printPackingStickers,
} from "../../src/main/lib/operation-print";
import { appQueryClient, registerAccountKey } from "../../src/main/lib/query";
import { testAdapter } from "./adapter";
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
} from "@kataria-syntex/shared/delivery-challan-html";
import { dispatchReportHtml } from "../../src/main/lib/dispatch-report-html";
import {
  cartonStickerViews,
  challanTitle,
  colorMap,
  deliveryChallanView,
  dispatchReportView,
} from "../../src/main/lib/operation-print-models";
import {
  escapeHtml,
  financialYearLabel,
  printBoxNo,
  printKg,
  printLongDate,
  printShortDate,
} from "@kataria-syntex/shared/print-format";

const company: MasterRecord = {
  kind: "company",
  id: "c1",
  name: "KATARIA SYNTEX",
  address: "Plot No. 115-116, Jai Jalaram Ind. Estate\nPandesara, Surat 394221",
  gstin: "24ABCDE1234F1Z5",
  pan: "ABCDE1234F",
  phones: ["+91 93758 30760"],
  email: "",
  website: "",
};

const party: MasterRecord = {
  kind: "party",
  id: "p1",
  name: "SHRI RAM EMBROIDERY",
  address: "Ludhiana",
  gstin: "03ABCDE1234F1Z5",
  mobile: "98140 00000",
  locations: [{ id: "loc1", address: "Focal Point, Ludhiana" }],
  jobWorker: null,
  city: "",
  state: "",
};

const color: MasterRecord = {
  kind: "color",
  id: "col1",
  name: "COFFEE",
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
    deliveryLocationLabel: "Focal Point, Ludhiana",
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

function packing(overrides: Partial<PackingRecord> = {}): PackingRecord {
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
    tareItems: [
      { id: "tube-1", label: "Paper tube", weightKg: 0.08, appliesTo: "cone" },
      { id: "box-1", label: "Carton", weightKg: 1.85, appliesTo: "row" },
    ],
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
      grossKg: "29.46",
      cones: "18",
      baseTareKg: "",
      lessKg: null,
      isReject: index === 7,
      rejectNote: "",
    })),
    ...overrides,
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
    // Print terms come only from the series settings.
    seriesTerms: "",
  };

  test("maps the record, masters and copies into the view", () => {
    const view = deliveryChallanView(challan(), sources, { triplicate: true });
    expect(view.title).toBe("Delivery Challan");
    expect(view.number).toBe("DC1-267");
    expect(view.financialYear).toBe("FY 2026-27");
    expect(view.firm.gstin).toBe("24ABCDE1234F1Z5");
    expect(view.party).toMatchObject({
      name: "SHRI RAM EMBROIDERY",
      address: "Ludhiana",
      mobile: "98140 00000",
      gstin: "03ABCDE1234F1Z5",
    });
    expect(view.deliveryAt).toEqual({
      address: "Focal Point, Ludhiana",
    });
    expect(view.copies).toEqual(["Original", "Duplicate", "Triplicate"]);
    expect(view.rows[0]).toMatchObject({
      boxNo: "1596",
      cheese: 27,
      grossKg: 40,
      lessKg: 3.35,
      netKg: 36.65,
      color: "COFFEE",
    });
    expect(view.rows[1].color).toBe("OFF WHITE -8012");
  });

  test("prints trimmed series terms and omits the terms block when blank", () => {
    const custom = deliveryChallanView(challan(), {
      ...sources,
      seriesTerms: "  Series terms line.  ",
    });
    expect(custom.firm.terms).toBe("Series terms line.");
    const customHtml = deliveryChallanHtml(custom);
    expect(customHtml).toContain("<b>Terms &amp; Conditions:</b>");
    expect(customHtml).toContain("Series terms line.");
    expect(customHtml).not.toContain("Please do not mix");
    expect(customHtml).not.toContain("Subject to Surat");

    for (const seriesTerms of ["", "   ", null, undefined]) {
      const blank = deliveryChallanView(challan(), {
        ...sources,
        seriesTerms,
      });
      expect(blank.firm.terms).toBe("");
      const html = deliveryChallanHtml(blank);
      expect(html).not.toContain("Terms &amp; Conditions");
      expect(html).not.toContain('class="terms"');
      expect(html).not.toContain("Please do not mix");
      expect(html).not.toContain("Subject to Surat");
      expect(html).not.toContain('class="signs has-terms"');
      expect(html).toContain('<div class="signs"><div class="receiver">');
    }
  });

  test("titles follow the challan type", () => {
    expect(challanTitle(challan())).toBe("Delivery Challan");
    expect(
      challanTitle(
        challan({ challanType: "custom", customHeading: "Sample challan" }),
      ),
    ).toBe("Sample challan");
    expect(
      challanTitle(
        challan({
          challanType: "custom",
          seriesCode: "CH1",
          customHeading: "",
        }),
      ),
    ).toBe("Challan");
  });

  test("always prints the party name and GSTIN on the challan", () => {
    const html = deliveryChallanHtml(deliveryChallanView(challan(), sources));
    expect(html).toContain("SHRI RAM EMBROIDERY");
    expect(html).toContain("03ABCDE1234F1Z5");
    expect(html).toContain('class="party-name"');
  });

  test("prints the delivery address directly, with the saved label as fallback", () => {
    const matched = deliveryChallanView(challan(), sources);
    expect(matched.deliveryAt).toEqual({ address: "Focal Point, Ludhiana" });
    const html = deliveryChallanHtml(matched);
    expect(html).toContain("Delivery At:");
    expect(html).toContain("Focal Point, Ludhiana");
    const removed = deliveryChallanView(
      challan({ deliveryLocationId: "deleted-loc" }),
      sources,
    );
    expect(removed.deliveryAt).toEqual({ address: "Focal Point, Ludhiana" });
    const none = deliveryChallanView(
      challan({ deliveryLocationId: null, deliveryLocationLabel: "" }),
      sources,
    );
    expect(none.deliveryAt).toBeNull();
    const blankLabel = deliveryChallanView(
      challan({ deliveryLocationId: null, deliveryLocationLabel: "   " }),
      sources,
    );
    const blankHtml = deliveryChallanHtml(blankLabel);
    expect(blankHtml).not.toContain("Delivery At");
    expect(blankHtml).not.toContain('class="delivery-at"');
    expect(blankHtml).not.toContain("> -<");
  });

  test("prints the real column words and totals stack", () => {
    const html = deliveryChallanHtml(deliveryChallanView(challan(), sources));
    for (const word of [
      "Sr.",
      "Box No.",
      "Cones",
      "Gross Wt.",
      "Tare Wt.",
      "Net Wt.",
      "Denier",
      "Color",
      "Lot No.",
      "Total Box",
      "Total Cones",
      "Total Gross Wt.",
      "Total Tare Wt.",
      "Total Net Wt.",
      "GSTIN : 24ABCDE1234F1Z5",
      "PAN No. : ABCDE1234F",
      "Receiver's Sign.",
      "AUTHORISED SIGNATORY",
      "FY 2026-27",
      "08-08-26",
      "@page{size:A5 landscape",
    ])
      expect(html).toContain(word);
    expect(html.indexOf("Total Box")).toBeLessThan(
      html.indexOf("Total Net Wt."),
    );
    expect(html.match(/data-copy="Original"/g)).toHaveLength(1);
    expect(html.match(/data-copy="Duplicate"/g)).toHaveLength(1);
    expect(html).not.toContain("Triplicate");
    expect(html).toContain('<b class="strong">75.000</b>');
    expect(html).not.toContain("Terms &amp; Conditions");
    expect(html).not.toContain("Please do not mix");
    expect(html).not.toContain("<script");
  });

  test("does not print broker, buyer order, invoice or HSN labels", () => {
    const html = deliveryChallanHtml(deliveryChallanView(challan(), sources));
    for (const label of [
      "Broker:",
      "Buyer's Order No.:",
      "Invoice No.:",
      "HSN:",
    ]) {
      expect(html).not.toContain(label);
    }
    expect(html).not.toContain('<dl class="extras"></dl>');
  });

  test("wrapped names make a row taller", () => {
    const base = deliveryChallanView(challan(), sources).rows[0];
    expect(challanRowHeightMm({ ...base, denier: "300 LICHI" })).toBeLessThan(
      challanRowHeightMm({
        ...base,
        denier: "225 RESAM SILK MILLS SPECIAL TWIST EXTRA",
      }),
    );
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

  test("prints long custom terms, addresses and remarks on each copy's continuation", () => {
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
    expect(html).toContain("Terms &amp; Conditions");
    for (const end of ["Address-end", "Terms-end", "Remarks-end"])
      expect(html.split(end)).toHaveLength(4);
    expect(html).toContain('class="copy appendix" data-copy="Triplicate"');
    expect(html).not.toContain("Please do not mix");
  });

  test("omits terms and the continuation page when terms are blank", () => {
    const html = deliveryChallanHtml(
      deliveryChallanView(challan(), { ...sources, seriesTerms: "" }),
    );
    expect(html).not.toContain("Terms &amp; Conditions");
    expect(html).not.toContain("See continuation pages.");
  });
});

describe("carton stickers", () => {
  test("one sticker per packed box, rejects skipped, tare from cheese and cover", () => {
    const stickers = cartonStickerViews(packing(), {
      firmName: "KATARIA SYNTEX",
      party: { name: "SHRI RAM EMBROIDERY" },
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
      shade: "COFFEE",
    });
  });

  test("every sticker prints the party name, and no party leaves the write-in line", () => {
    const named = cartonStickerViews(packing(), {
      firmName: "KATARIA SYNTEX",
      party: { name: "SHRI RAM EMBROIDERY" },
      colors,
    });
    expect(
      named.every((sticker) => sticker.partyName === "SHRI RAM EMBROIDERY"),
    ).toBe(true);
    expect(cartonStickersHtml("Carton stickers", named)).toContain(
      "SHRI RAM EMBROIDERY",
    );
    const anonymous = cartonStickerViews(packing(), {
      firmName: "KATARIA SYNTEX",
      party: null,
      colors,
    });
    expect(anonymous.every((sticker) => sticker.partyName === null)).toBe(true);
    expect(cartonStickersHtml("Carton stickers", anonymous)).toContain(
      'class="write-in"',
    );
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
      "Tare Wt.",
      "Net Wt.",
      "Denier",
      "Sh.",
      "Cones",
      "FY 2026-27",
      "@page{size:A4 portrait",
    ])
      expect(html).toContain(word);
    expect(html.indexOf("Gross Wt.")).toBeLessThan(html.indexOf("Tare Wt."));
    expect(html.indexOf("Tare Wt.")).toBeLessThan(html.indexOf("Net Wt."));
  });
});

describe("printing with soft-deleted masters", () => {
  test("reprinting a challan and stickers keeps the saved party name and address", async () => {
    const printed: { html: string; title: string }[] = [];
    testAdapter({
      printDocument: async (html, title) => {
        printed.push({ html, title });
      },
    });
    const user = {
      id: "print-test-account",
      name: "Print test",
      phone: "+919000000000",
      email: null,
      status: "active" as const,
      authVersion: 1,
      createdAt: "2026-01-01T00:00:00.000Z",
    };
    useAuth.setState({ status: "authed", user });
    const account = registerAccountKey(user);
    if (!account) throw new Error("Expected an account key");
    const seed = (
      kind: "company" | "party" | "color",
      records: MasterRecord[],
    ) =>
      appQueryClient.setQueryData(masterListQuery(account, kind).queryKey, {
        kind,
        records,
      });
    seed("company", [company]);
    seed("party", []);
    seed("color", [color]);
    const deletedChallan = challan({
      partyId: "deleted-party",
      partyName: "SAVED CHALLAN PARTY",
      deliveryLocationId: "deleted-location",
      deliveryLocationLabel: "Saved delivery address",
    });
    appQueryClient.setQueryData(
      [
        "operations",
        account,
        deletedChallan.companyId,
        "challan",
        "series-settings",
        deletedChallan.date,
      ],
      { settings: [] },
    );
    try {
      await printChallanRecord(deletedChallan);
      const challanHtml = printed.at(-1)?.html ?? "";
      expect(challanHtml).toContain("SAVED CHALLAN PARTY");
      expect(challanHtml).toContain("Saved delivery address");
      expect(challanHtml).toContain('class="party-name"');

      const deletedPacking = packing({
        customerId: "deleted-party",
        customerName: "SAVED STICKER PARTY",
      });
      await printPackingStickers(deletedPacking, deletedPacking.customerId);
      const stickerHtml = printed.at(-1)?.html ?? "";
      expect(stickerHtml).toContain("SAVED STICKER PARTY");
      expect(stickerHtml).not.toContain('class="write-in"');
      // Reject box BOX-1039 never prints a sticker.
      expect(stickerHtml).not.toContain("1039");
    } finally {
      appQueryClient.removeQueries({ queryKey: ["master-list", account] });
      appQueryClient.removeQueries({ queryKey: ["operations", account] });
      useAuth.setState({ status: "loading", user: null });
    }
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
    challan({
      id: "d",
      challanNo: "CH1-1",
      challanType: "custom",
      seriesCode: "CH1",
      customHeading: "Gate Pass",
    }),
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
      color: "COFFEE",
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
      "Tare Wt.",
      "Net Wt.",
      "Denier Name",
      "Color Name",
      "Remarks",
      "Grand Total · 3 challans · 6 boxes",
      "225.000",
      "@page{size:A4 landscape",
    ])
      expect(html).toContain(word);
  });

  test("leaves the empty reference list off a delivery challan", () => {
    const view = deliveryChallanView(challan(), {
      company,
      companyName: "Fallback",
      party,
      colors,
    });
    const html = deliveryChallanHtml(view);
    expect(html).not.toContain('<dl class="extras">');
  });
});
