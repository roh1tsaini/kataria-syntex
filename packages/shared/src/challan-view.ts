import type {
  ChallanCopy,
  DeliveryChallanView,
  PrintFirm,
  PrintParty,
} from "./delivery-challan-html";
import type { MasterRecord } from "./masters";
import type {
  ChallanRecord,
  JobWorkSendRecord,
  TareItemSnapshot,
} from "./challan";
import { JOB_WORK_SERIES_LABELS, challanRowWeights } from "./challan-core";
import type { TareRowInput } from "./challan-core";
import { financialYearLabel, printBoxNo } from "./print-format";

type CompanyMaster = Extract<MasterRecord, { kind: "company" }>;
type PartyMaster = Extract<MasterRecord, { kind: "party" }>;
type ColorMaster = Extract<MasterRecord, { kind: "color" }>;

export function firmFromMaster(
  company: MasterRecord | null | undefined,
  fallbackName: string,
): PrintFirm {
  const record: CompanyMaster | null =
    company?.kind === "company" ? company : null;
  return {
    name: record?.name || fallbackName,
    address: record?.address ?? "",
    // Company phones are the only source; there is no separate mobile field.
    mobile: record?.phones?.join(", ") ?? "",
    gstin: record?.gstin ?? "",
    pan: record?.pan ?? "",
    terms: "",
  };
}

export function partyFromMaster(
  party: MasterRecord | null | undefined,
  savedName: string,
): PrintParty {
  const record: PartyMaster | null = party?.kind === "party" ? party : null;
  return {
    name: savedName || record?.name || "",
    address: record?.address ?? "",
    mobile: record?.mobile ?? "",
    gstin: record?.gstin ?? "",
  };
}

/**
 * Shade name for a challan row: the saved label when present, otherwise the
 * color master's name.
 */
export function shadeText(
  colorId: string | null,
  label: string,
  colors: ReadonlyMap<string, ColorMaster>,
): string {
  const saved = label.trim();
  const color = colorId ? colors.get(colorId) : undefined;
  if (!color) return saved;
  return saved || color.name;
}

export function colorMap(
  records: readonly MasterRecord[] | undefined,
): Map<string, ColorMaster> {
  const map = new Map<string, ColorMaster>();
  for (const record of records ?? []) {
    if (record.kind === "color") map.set(record.id, record);
  }
  return map;
}

type PrintableChallanRow = TareRowInput & {
  boxNo: string;
  lotNo: string;
  denier: string;
  colorId: string | null;
  colorLabel: string;
  bags: string;
  isReject?: boolean;
};

/** Printed table rows shared by sales challans and job-work slips. */
function challanViewRows(
  rows: readonly PrintableChallanRow[],
  colors: ReadonlyMap<string, ColorMaster>,
  tareItems: readonly TareItemSnapshot[] = [],
): DeliveryChallanView["rows"] {
  return rows
    .filter((row) => row.isReject !== true)
    .map((row) => {
      const weights = challanRowWeights(row, tareItems);
      const bags = row.bags ? Number(row.bags) : null;
      const cones = row.cones ? Number(row.cones) : null;
      return {
        boxNo: row.boxNo ? printBoxNo(row.boxNo) : "",
        bags,
        cheese: cones,
        grossKg: weights.grossKg,
        lessKg: weights.lessKg,
        netKg: weights.netKg,
        denier: row.denier,
        color: shadeText(row.colorId, row.colorLabel, colors),
        lotNo: row.lotNo,
      };
    });
}

/** Masthead title by challan type; a custom challan prints its own heading. */
export function challanTitle(record: ChallanRecord): string {
  switch (record.challanType) {
    case "delivery":
      return "Delivery Challan";
    case "custom":
      return record.customHeading || "Challan";
  }
}

export type ChallanPrintSources = {
  company: MasterRecord | null | undefined;
  companyName: string;
  party: MasterRecord | null | undefined;
  colors: ReadonlyMap<string, ColorMaster>;
  /** Per-series print terms; blank omits the terms block. */
  seriesTerms?: string | null;
};

function resolveDeliveryAt(
  record: {
    deliveryLocationId: string | null;
    deliveryLocationLabel: string;
  },
  party: PartyMaster | null,
): { address: string } | null {
  const location = record.deliveryLocationId
    ? party?.locations.find((row) => row.id === record.deliveryLocationId)
    : undefined;
  if (location) return { address: location.address };
  if (record.deliveryLocationLabel)
    return { address: record.deliveryLocationLabel };
  return null;
}

export function deliveryChallanView(
  record: ChallanRecord,
  sources: ChallanPrintSources,
  options: { triplicate?: boolean } = {},
): DeliveryChallanView {
  const party = sources.party?.kind === "party" ? sources.party : null;
  const deliveryAt = resolveDeliveryAt(record, party);
  const copies: ChallanCopy[] = options.triplicate
    ? ["Original", "Duplicate", "Triplicate"]
    : ["Original", "Duplicate"];
  const firm = firmFromMaster(sources.company, sources.companyName);
  firm.terms = sources.seriesTerms?.trim() ?? "";
  return {
    title: challanTitle(record),
    number: record.challanNo,
    date: record.date,
    financialYear: record.financialYear || financialYearLabel(record.date),
    firm,
    party: partyFromMaster(party, record.partyName),
    deliveryAt,
    remarks: record.remarks,
    rows: challanViewRows(record.rows, sources.colors, record.tareItems),
    copies,
  };
}

export type JobWorkSendPrintSources = {
  company: MasterRecord | null | undefined;
  companyName: string;
  jobWorker: MasterRecord | null | undefined;
  colors: ReadonlyMap<string, ColorMaster>;
  /** Per-series print terms; blank omits the terms block. */
  seriesTerms?: string | null;
};

/**
 * A job-work send as the same view model a sales challan prints through, so
 * the A5 two-up slip layout (`deliveryChallanHtml`) is shared, not copied. The
 * job worker prints as the party and its linked order number as Order No.
 */
export function jobWorkSendView(
  record: JobWorkSendRecord,
  sources: JobWorkSendPrintSources,
  options: { triplicate?: boolean } = {},
): DeliveryChallanView {
  const jobWorker =
    sources.jobWorker?.kind === "party" ? sources.jobWorker : null;
  const copies: ChallanCopy[] = options.triplicate
    ? ["Original", "Duplicate", "Triplicate"]
    : ["Original", "Duplicate"];
  const firm = firmFromMaster(sources.company, sources.companyName);
  firm.terms = sources.seriesTerms?.trim() ?? "";
  return {
    title: JOB_WORK_SERIES_LABELS.send,
    number: record.sendNo,
    date: record.date,
    financialYear: record.financialYear || financialYearLabel(record.date),
    firm,
    party: partyFromMaster(jobWorker, record.jobWorkerName),
    deliveryAt: resolveDeliveryAt(record, jobWorker),
    orderNo: record.orderNo,
    remarks: record.remarks,
    rows: challanViewRows(record.rows, sources.colors),
    copies,
  };
}
