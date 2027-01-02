import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { JobWorkRecord } from "@kataria-syntex/shared/job-work-flow";
import { challanRecordSchema } from "@kataria-syntex/shared";
import { NO_ACCESS } from "@kataria-syntex/shared/access";
import type { ChallanRecord, MasterRecord } from "@kataria-syntex/shared";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { masterListQuery } from "../../src/main/lib/masters-api";
import { recordPdf } from "../../src/main/lib/operation-print";
import { appQueryClient, registerAccountKey } from "../../src/main/lib/query";
import { makeStationPdf } from "../../src/main/lib/station-print";
import { testAdapter } from "./adapter";
import { copyText, readPdf } from "./pdf-text";
import {
  challanTotals,
  type DeliveryChallanRow,
} from "@kataria-syntex/shared/challan-paper";
import {
  colorMap,
  deliveryChallanView,
} from "@kataria-syntex/shared/challan-view";
import {
  financialYearLabel,
  printKg,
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
  gstin: "03ABCDE1234F1Z5",
  mobile: "98140 00000",
  locations: [{ id: "loc1", address: "Focal Point, Ludhiana" }],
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
    typeId: "delivery",
    typeName: "Delivery Challan",
    date: "2026-08-08",
    partyId: "p1",
    partyName: "SHRI RAM EMBROIDERY",
    deliveryLocationId: "loc1",
    deliveryLocationLabel: "Focal Point, Ludhiana",
    tareItems: [],
    remarks: "Keep lots separate",
    challanNo: "DC1-267",
    financialYear: "FY 2026-27",
    finishOrderIds: [],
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
        boxNo: "BOX-1596",
        lotNo: "246",
        denier: "225 RESAM SILK",
        colorId: "col1",
        colorLabel: "COFFEE",
        bags: "",
        cones: "27",
        grossKg: "40",
        packingTareKg: "3.35",
        skipTareIds: [],
        packType: "box",
        orderId: null,
        lotId: null,
      },
      {
        key: "r2",
        boxNo: "BOX-1597",
        lotNo: "246",
        denier: "225 RESAM SILK",
        colorId: null,
        colorLabel: "OFF WHITE -8012",
        bags: "",
        cones: "18",
        grossKg: "41.82",
        packingTareKg: "3.47",
        skipTareIds: [],
        packType: "box",
        orderId: null,
        lotId: null,
      },
    ],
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

  test("dates and weights use the pad shapes", () => {
    expect(printShortDate("2026-08-08")).toBe("08-08-2026");
    expect(printKg(36.65)).toBe("36.650");
    expect(printKg(0.1 + 0.2)).toBe("0.300");
    expect(printKg(null)).toBe("");
  });
});

describe("delivery challan", () => {
  const sources = {
    company,
    companyName: "Fallback",
    party,
    colors,
    // Print terms come only from the series settings.
    typeTerms: "",
  };

  test("maps the record, masters and copies into the view", () => {
    const view = deliveryChallanView(challan(), sources, { triplicate: true });
    expect(view.title).toBe("Delivery Challan");
    expect(view.number).toBe("DC1-267");
    expect(view.financialYear).toBe("FY 2026-27");
    expect(view.firm.gstin).toBe("24ABCDE1234F1Z5");
    expect(view.party).toMatchObject({
      name: "SHRI RAM EMBROIDERY",
      address: "Focal Point, Ludhiana",
      mobile: "+91 98140 00000",
      gstin: "03ABCDE1234F1Z5",
    });
    expect("deliveryAt" in view).toBe(false);
    expect(view.copies).toEqual(["Original", "Duplicate", "Triplicate"]);
    expect(view.rows[0]).toMatchObject({
      boxNo: "BOX-1596",
      cheese: 27,
      grossKg: 40,
      lessKg: 3.35,
      netKg: 36.65,
      color: "COFFEE",
    });
    expect(view.rows[1].color).toBe("OFF WHITE -8012");
  });

  test("takes trimmed series terms and none when blank", () => {
    const custom = deliveryChallanView(challan(), {
      ...sources,
      typeTerms: "  Series terms line.  ",
    });
    expect(custom.firm.terms).toBe("Series terms line.");
    for (const typeTerms of ["", "   ", null, undefined]) {
      const blank = deliveryChallanView(challan(), {
        ...sources,
        typeTerms,
      });
      expect(blank.firm.terms).toBe("");
    }
  });

  test("a firm without GSTIN, PAN or phones prints none", () => {
    const bare = { ...company, gstin: "", pan: "", phones: [] };
    expect(
      deliveryChallanView(challan(), { ...sources, company: bare }).firm,
    ).toMatchObject({ name: "KATARIA SYNTEX", gstin: "", pan: "", mobile: "" });
  });

  test("the title is the type's own name", () => {
    expect(
      deliveryChallanView(challan({ typeName: "Sample challan" }), sources)
        .title,
    ).toBe("Sample challan");
  });

  test("takes the chosen address, also when its location is gone", () => {
    const matched = deliveryChallanView(challan(), sources);
    expect(matched.party.address).toBe("Focal Point, Ludhiana");
    const removed = deliveryChallanView(
      challan({ deliveryLocationId: "deleted-loc" }),
      sources,
    );
    expect(removed.party.address).toBe("Focal Point, Ludhiana");

    const none = deliveryChallanView(
      challan({ deliveryLocationId: null, deliveryLocationLabel: "" }),
      sources,
    );
    expect(none.party.address).toBe("");
  });

  test("totals count box rows once and loose rows by bags", () => {
    const rows: DeliveryChallanRow[] = [
      {
        packType: "box",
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
        packType: "box",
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
    expect(challanTotals([row, { ...row, lotNo: "other" }])).toMatchObject({
      boxes: 1,
      netKg: 73.3,
    });
  });
});

describe("challan files", () => {
  const user = {
    id: "print-test-account",
    name: "Print test",
    phone: "+919000000000",
    email: null,
    role: "developer" as const,
    access: NO_ACCESS,
    status: "active" as const,
    authVersion: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
  };
  const account = registerAccountKey(user) ?? "";

  beforeEach(() => {
    testAdapter();
    useAuth.setState({ status: "authed", user });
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
    appQueryClient.setQueryData(
      ["operations", account, "c1", "challan", "types", "2026-08-08"],
      { types: [] },
    );
  });
  afterEach(() => {
    appQueryClient.removeQueries({ queryKey: ["master-list", account] });
    appQueryClient.removeQueries({ queryKey: ["operations", account] });
    useAuth.setState({ status: "loading", user: null });
  });

  const paper = (overrides?: Partial<ChallanRecord>) => ({
    kind: "challan" as const,
    ...challan(overrides),
  });
  const deleted = paper({
    partyId: "deleted-party",
    partyName: "SAVED CHALLAN PARTY",
    deliveryLocationId: "deleted-location",
    deliveryLocationLabel: "Saved delivery address",
  });

  test("names the file after the challan, safe on every file system", async () => {
    const file = await recordPdf(
      paper({ challanNo: "DC/1:267", typeName: "Delivery Challan" }),
    );
    expect(file).toMatchObject({
      title: "Delivery Challan DC/1:267",
      fileName: "Delivery Challan DC-1-267.pdf",
      paper: "a5-landscape",
      phoneFocus: { left: 0, top: 0, width: 0.5, height: 1 },
    });
  });

  test("a deleted party keeps its saved name and address", async () => {
    const { bytes } = await recordPdf(deleted);
    const text = copyText((await readPdf(bytes)).pages[0]);
    expect(text).toContain("SAVED CHALLAN PARTY Saved delivery address");
    expect(text).toContain("KATARIA SYNTEX");
  });

  test("the Triplicate is a second sheet when asked for", async () => {
    const pages = async (triplicate: boolean) =>
      (await readPdf((await recordPdf(deleted, { triplicate })).bytes)).pages
        .length;
    expect(await pages(false)).toBe(1);
    expect(await pages(true)).toBe(2);
  });

  test("another PC prints the terms as they are now, not as it last read them", async () => {
    const saved = paper();
    const types = (terms: string) => ({
      types: [{ id: "delivery", name: "Delivery Challan", terms }],
    });
    appQueryClient.setQueryData(
      ["operations", account, "c1", "challan", "types", "2026-08-08"],
      types("Old terms"),
    );
    const answers: Record<string, unknown> = {
      "/api/challans/ch1": { record: saved },
      "/api/challans/types": types("New terms"),
      "/api/masters/company": { records: [company] },
      "/api/masters/party": { records: [party] },
      "/api/masters/color": { records: [color] },
    };
    const before = globalThis.fetch;
    const asked: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const { pathname } = new URL(String(input), "https://test.invalid");
      asked.push(pathname);
      return Response.json(answers[pathname] ?? {}, {
        status: answers[pathname] ? 200 : 404,
      });
    }) as typeof fetch;
    try {
      const made = await makeStationPdf({
        id: "00000000-0000-4000-8000-000000000001",
        company: "c1",
        kind: "challan",
        record: "ch1",
        document: "challan",
        printer: "Laser",
        options: {
          copies: 1,
          sheet: "a5",
          pages: "",
          twoSided: null,
          color: null,
        },
      });
      if (!("bytes" in made))
        throw new Error(`${made.failure} after ${asked.join(", ")}`);
      const text = copyText((await readPdf(made.bytes)).pages[0]);
      expect(text).toContain("New terms");
      expect(text).not.toContain("Old terms");
    } finally {
      globalThis.fetch = before;
    }
  });

  test("a Job Work record without a challan has nothing to print", async () => {
    const record = { makeChallan: false, challanNo: null };
    await expect(
      recordPdf({ kind: "job_work", ...(record as unknown as JobWorkRecord) }),
    ).rejects.toThrow("no_challan");
  });
});
