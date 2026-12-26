import type {
  ChallanCopy,
  DeliveryChallanView,
  PrintFirm,
  PrintParty,
} from "./delivery-challan-html";
import type { MasterRecord } from "./masters";
import type { ChallanRecord, TareItemSnapshot } from "./challan";
import { JOB_WORK_SERIES_LABELS, challanRowWeights } from "./challan-core";
import type { TareRowInput } from "./challan-core";
import { computeLotBoxNet } from "./flow-core";
import type { JobWorkRecord } from "./job-work-flow";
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
  chosenAddress = "",
): PrintParty {
  const record: PartyMaster | null = party?.kind === "party" ? party : null;
  return {
    name: savedName || record?.name || "",
    address: chosenAddress.trim(),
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

function resolveDeliveryAddress(record: {
  deliveryLocationId: string | null;
  deliveryLocationLabel: string;
}): string {
  if (!record.deliveryLocationId) return "";
  return record.deliveryLocationLabel.trim();
}

export function deliveryChallanView(
  record: ChallanRecord,
  sources: ChallanPrintSources,
  options: { triplicate?: boolean } = {},
): DeliveryChallanView {
  const party = sources.party?.kind === "party" ? sources.party : null;
  const chosenAddress = resolveDeliveryAddress(record);
  const copies: ChallanCopy[] = options.triplicate
    ? ["Original", "Duplicate", "Triplicate"]
    : ["Original", "Duplicate"];
  const firm = firmFromMaster(sources.company, sources.companyName);
  firm.terms = sources.seriesTerms?.trim() ?? "";
  // Group rows by lot while preserving first-seen lot order so printed
  // delivery challans keep each lot's boxes together under one rule.
  const lotBuckets = new Map<string, typeof record.rows>();
  for (const row of record.rows) {
    const key = row.lotNo.trim().toLowerCase();
    const bucket = lotBuckets.get(key);
    if (bucket) bucket.push(row);
    else lotBuckets.set(key, [row]);
  }
  const groupedRows = [...lotBuckets.values()].flat();
  return {
    title: challanTitle(record),
    number: record.challanNo,
    date: record.date,
    financialYear: record.financialYear || financialYearLabel(record.date),
    firm,
    party: partyFromMaster(party, record.partyName, chosenAddress),
    remarks: record.remarks,
    rows: challanViewRows(groupedRows, sources.colors, record.tareItems),
    copies,
    groupByLot: true,
  };
}

export type JobWorkPrintSources = {
  company: MasterRecord | null | undefined;
  companyName: string;
  jobWorker: MasterRecord | null | undefined;
  colors: ReadonlyMap<string, ColorMaster>;
  /** Per-series print terms; blank omits the terms block. */
  seriesTerms?: string | null;
};

/**
 * A `job_work` record printed through the same A5 two-up challan layout,
 * grouped by lot. Records marked "No challan" cannot print.
 */
export function jobWorkView(
  record: JobWorkRecord,
  sources: JobWorkPrintSources,
  options: { triplicate?: boolean } = {},
): DeliveryChallanView {
  if (!record.makeChallan || !record.challanNo) {
    throw new Error("no_challan");
  }
  const jobWorker =
    sources.jobWorker?.kind === "party" ? sources.jobWorker : null;
  const chosenAddress = resolveDeliveryAddress(record);
  const copies: ChallanCopy[] = options.triplicate
    ? ["Original", "Duplicate", "Triplicate"]
    : ["Original", "Duplicate"];
  const firm = firmFromMaster(sources.company, sources.companyName);
  firm.terms = sources.seriesTerms?.trim() ?? "";
  const rows: DeliveryChallanView["rows"] = [];
  const orderNos = new Set<string>();
  for (const lot of record.lots) {
    const color = shadeText(lot.colorId, lot.colorLabel, sources.colors);
    for (const alloc of lot.allocations) {
      if (alloc.orderNo.trim()) orderNos.add(alloc.orderNo.trim());
    }
    for (const box of lot.boxes) {
      const netKg = computeLotBoxNet(box.grossKg, box.tareKg);
      const weighed = netKg !== null;
      const grossKg = weighed ? Number(box.grossKg) : null;
      const lessKg = weighed ? Number(box.tareKg || 0) : null;
      rows.push({
        boxNo: box.boxNo ? printBoxNo(box.boxNo) : "",
        bags: null,
        cheese: box.cones ? Number(box.cones) : null,
        grossKg,
        lessKg,
        netKg,
        denier: lot.denier,
        color,
        lotNo: lot.lotNo,
      });
    }
  }
  return {
    title: JOB_WORK_SERIES_LABELS.send,
    number: record.challanNo,
    date: record.date,
    financialYear: record.financialYear || financialYearLabel(record.date),
    firm,
    party: partyFromMaster(jobWorker, record.jobWorkerName, chosenAddress),
    orderNo: [...orderNos].join(", "),
    remarks: record.remarks,
    rows,
    copies,
    groupByLot: true,
  };
}
