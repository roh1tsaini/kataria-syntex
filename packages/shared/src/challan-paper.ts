/**
 * What one printed challan says: the typed view model and the words, columns,
 * totals and page breaks of the two-up A5 "Reference classic" sheet. Pure and
 * free of any document format; `apps/app/src/main/lib/pdf/challan-pdf.ts`
 * measures and draws it.
 */
import { boxCell, joinFilled, packageCount } from "./print-format";
import { PACK_TYPE_LABELS, type PackType } from "./challan-core";
import { formatPhone } from "./phone";

export type ChallanCopy = "Original" | "Duplicate" | "Triplicate";

export type PrintFirm = {
  name: string;
  address: string;
  mobile: string;
  gstin: string;
  pan: string;
  /** The series' own terms; blank omits the terms block. */
  terms: string;
};

export type PrintParty = {
  name: string;
  address: string;
  mobile: string;
  gstin: string;
};

export type DeliveryChallanRow = {
  /** Whether the row prints as a box or a bag. */
  packType: PackType;
  /** Printed carton number, or blank for a row sent out by weight. */
  boxNo: string;
  /** Packages on a row without a box number; counted in Total Box. */
  bags: number | null;
  cheese: number | null;
  /** Null when the row was not weighed; it prints blank, never zero. */
  grossKg: number | null;
  lessKg: number | null;
  netKg: number | null;
  denier: string;
  color: string;
  lotNo: string;
};

export type DeliveryChallanView = {
  /** Two-line masthead title, such as "Delivery Challan". */
  title: string;
  number: string;
  /** Calendar day, `YYYY-MM-DD`. */
  date: string;
  /** "FY 2026-27", printed beside the number. */
  financialYear: string;
  firm: PrintFirm;
  party: PrintParty;
  /** Linked Job Work order reference; other challans leave this unset. */
  orderNo?: string;
  remarks: string;
  rows: DeliveryChallanRow[];
  /** "Original", "Duplicate" and optionally "Triplicate". */
  copies: ChallanCopy[];
  /** Visually separate consecutive lots with a horizontal rule. */
  groupByLot?: boolean;
};

export type DeliveryChallanTotals = {
  boxes: number;
  cheese: number;
  grossKg: number;
  lessKg: number;
  netKg: number;
};

const round3 = (value: number) => Math.round(value * 1000) / 1000 + 0;

/** A box row is one package; a loose row counts its bags. */
export function challanTotals(
  rows: readonly DeliveryChallanRow[],
): DeliveryChallanTotals {
  const weights = rows.reduce(
    (sum, row) => ({
      cheese: sum.cheese + (row.cheese ?? 0),
      grossKg: round3(sum.grossKg + (row.grossKg ?? 0)),
      lessKg: round3(sum.lessKg + (row.lessKg ?? 0)),
      netKg: round3(sum.netKg + (row.netKg ?? 0)),
    }),
    { cheese: 0, grossKg: 0, lessKg: 0, netKg: 0 },
  );
  return { boxes: packageCount(rows), ...weights };
}

/** One kind names the column once; a mix says Box or Bag beside each number. */
export function packPrint(rows: readonly DeliveryChallanRow[]) {
  const kinds = new Set(rows.map((row) => row.packType));
  const mixed = kinds.size > 1;
  const kind = kinds.has("bag") ? "bag" : "box";
  const label = mixed ? "Box / Bag" : PACK_TYPE_LABELS[kind];
  return {
    mixed,
    heading: mixed ? label : `${label} No.`,
    total: `Total ${label}`,
    plural: mixed ? "packages" : kind === "bag" ? "bags" : "boxes",
  };
}

export const packCell = (row: DeliveryChallanRow, mixed: boolean) =>
  boxCell(row.boxNo, row.bags, mixed ? row.packType : undefined);

type Extra = { label: string; value: string };

/** The Job Work order reference prints only when filled. */
export function challanExtras(view: DeliveryChallanView): Extra[] {
  return [{ label: "Order No.", value: view.orderNo ?? "" }].filter((extra) =>
    extra.value.trim(),
  );
}

export type ChallanColumn = {
  label: string;
  width: number;
  align?: "left" | "right";
};

/** Widths are shares of the table in percent. */
export const challanColumns = (
  pack: ReturnType<typeof packPrint>,
): ChallanColumn[] => [
  { label: "Sr.", width: 4 },
  { label: pack.heading, width: pack.mixed ? 10.5 : 7 },
  { label: "Cones", width: 7 },
  { label: "Gross Wt.", width: 11.5, align: "right" },
  { label: "Tare Wt.", width: 10, align: "right" },
  { label: "Net Wt.", width: 11.5, align: "right" },
  { label: "Denier", width: pack.mixed ? 18 : 21.5, align: "left" },
  { label: "Color", width: 17.5, align: "left" },
  { label: "Lot No.", width: 10 },
];

/** Splits measured rows into printed pages by height, never splitting a row. */
export function paginateChallanRows<Row extends { height: number }>(
  rows: readonly Row[],
  space: number,
): Row[][] {
  const pages: Row[][] = [];
  let page: Row[] = [];
  let used = 0;
  for (const row of rows) {
    if (page.length && used + row.height > space) {
      pages.push(page);
      page = [];
      used = 0;
    }
    page.push(row);
    used += row.height;
  }
  if (page.length || pages.length === 0) pages.push(page);
  return pages;
}

/** The firm's phones in one line, or blank when it has none. */
export function firmContactLine(firm: PrintFirm): string {
  const mobile = firm.mobile
    .split(",")
    .map((part) => formatPhone(part))
    .filter(Boolean)
    .join(", ");
  return mobile ? `Contact No.: ${mobile}` : "";
}

/** The party's mobile and GSTIN in one line, blank values left out. */
export function partyContactLine(party: PrintParty): string {
  const mobile = formatPhone(party.mobile);
  const gstin = party.gstin.trim();
  return joinFilled(
    [mobile && `Mobile: ${mobile}`, gstin && `GSTIN: ${gstin}`],
    " · ",
  );
}

/** The firm's GSTIN and PAN lines, blank values left out. */
export function registrationLines(firm: PrintFirm): string[] {
  const gstin = firm.gstin.trim();
  const pan = firm.pan.trim();
  return [
    ...(gstin ? [`GSTIN : ${gstin}`] : []),
    ...(pan ? [`PAN No. : ${pan}`] : []),
  ];
}
