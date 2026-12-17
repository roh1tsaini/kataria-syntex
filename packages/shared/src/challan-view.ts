import type {
  ChallanCopy,
  DeliveryChallanView,
  PrintFirm,
  PrintParty,
} from "./delivery-challan-html";
import { colorDisplayName } from "./master-normalize";
import type { MasterRecord } from "./masters";
import type {
  ChallanFields,
  ChallanRecord,
  JobWorkSendRecord,
} from "./packing-challan";
import { challanRowWeights } from "./packing-challan-core";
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
    mobile: record?.phones?.length
      ? record.phones.join(", ")
      : (record?.mobile ?? ""),
    gstin: record?.gstin ?? "",
    pan: record?.pan ?? "",
    terms: record?.terms ?? "",
  };
}

/**
 * The party's "name will go on documents" flag (`NAME JAYGA / NAME NAHI
 * JAYGA`, on by default). A missing party master prints the saved name.
 */
export function partyPrintsName(party: MasterRecord | null | undefined) {
  return party?.kind !== "party" || party.printNameOnDocument;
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
    printName: partyPrintsName(record),
  };
}

/**
 * Shade as the trade writes it, code and name together ("1152 COFFEE",
 * "COFFEE-1006"), following the shade's system in the Color book.
 */
export function shadeText(
  colorId: string | null,
  label: string,
  colors: ReadonlyMap<string, ColorMaster>,
): string {
  const saved = label.trim();
  const color = colorId ? colors.get(colorId) : undefined;
  if (!color) return saved;
  return colorDisplayName({ ...color, name: saved || color.name });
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

/** Printed table rows shared by sales challans and job-work slips. */
function challanViewRows(
  rows: readonly ChallanFields["rows"][number][],
  colors: ReadonlyMap<string, ColorMaster>,
): DeliveryChallanView["rows"] {
  return rows.map((row) => {
    const weights = challanRowWeights(row);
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
    case "return":
      return "Return Challan";
    case "custom":
      return record.customHeading || "Challan";
  }
}

export type ChallanPrintSources = {
  company: MasterRecord | null | undefined;
  companyName: string;
  party: MasterRecord | null | undefined;
  consignee?: MasterRecord | null | undefined;
  through?: MasterRecord | null | undefined;
  broker?: MasterRecord | null | undefined;
  colors: ReadonlyMap<string, ColorMaster>;
};

function resolveDeliveryAt(
  record: ChallanRecord,
  party: PartyMaster | null,
  consignee: PartyMaster | null,
): { name: string; address: string } | null {
  const hasSecondConsignee = Boolean(
    record.consigneePartyId ||
    record.consigneeName.trim() ||
    record.consigneeAddress.trim(),
  );
  if (hasSecondConsignee) {
    const printName = partyPrintsName(consignee);
    const name = printName
      ? record.consigneeName.trim() || consignee?.name || ""
      : "";
    const defaultLoc =
      consignee?.locations.find((row) => row.isDefault) ??
      consignee?.locations[0];
    const address =
      record.consigneeAddress.trim() ||
      defaultLoc?.address ||
      consignee?.address ||
      "";
    if (!name && !address) return null;
    return { name, address };
  }
  const location = record.deliveryLocationId
    ? party?.locations.find((row) => row.id === record.deliveryLocationId)
    : undefined;
  if (location || record.deliveryLocationLabel) {
    return {
      name: location?.name ?? record.deliveryLocationLabel,
      address: location?.address ?? "",
    };
  }
  return null;
}

export function deliveryChallanView(
  record: ChallanRecord,
  sources: ChallanPrintSources,
  options: { triplicate?: boolean; qrSvg?: string | null } = {},
): DeliveryChallanView {
  const party = sources.party?.kind === "party" ? sources.party : null;
  const consignee =
    sources.consignee?.kind === "party" ? sources.consignee : null;
  const throughParty =
    sources.through?.kind === "party" ? sources.through : null;
  const brokerParty = sources.broker?.kind === "party" ? sources.broker : null;
  const deliveryAt = resolveDeliveryAt(record, party, consignee);
  const copies: ChallanCopy[] = options.triplicate
    ? ["Original", "Duplicate", "Triplicate"]
    : ["Original", "Duplicate"];
  return {
    title: challanTitle(record),
    number: record.challanNo,
    date: record.date,
    financialYear: record.financialYear || financialYearLabel(record.date),
    firm: firmFromMaster(sources.company, sources.companyName),
    party: partyFromMaster(party, record.partyName),
    deliveryAt,
    through: record.through || throughParty?.name || "",
    ppRrMrNo: record.ppRrMrNo,
    lrNo: record.lrNo,
    vehicleNo: record.vehicleNo,
    driver: record.driver,
    ewayBillNo: record.ewayBillNo,
    broker: record.broker || brokerParty?.name || "",
    buyersOrderNo: record.buyersOrderNo,
    invoiceNo: record.invoiceNo,
    hsnCode: record.hsnCode,
    remarks: record.remarks,
    rows: challanViewRows(record.rows, sources.colors),
    copies,
    qrSvg: options.qrSvg ?? null,
  };
}

export type JobWorkSendPrintSources = {
  company: MasterRecord | null | undefined;
  companyName: string;
  jobWorker: MasterRecord | null | undefined;
  colors: ReadonlyMap<string, ColorMaster>;
};

/**
 * A job-work send as the same view model a sales challan prints through, so
 * the A5 two-up slip layout (`deliveryChallanHtml`) is shared, not copied. The
 * job worker prints as the party and the optional order number as the buyer's
 * order reference.
 */
export function jobWorkSendView(
  record: JobWorkSendRecord,
  sources: JobWorkSendPrintSources,
  options: { triplicate?: boolean; qrSvg?: string | null } = {},
): DeliveryChallanView {
  const jobWorker =
    sources.jobWorker?.kind === "party" ? sources.jobWorker : null;
  const copies: ChallanCopy[] = options.triplicate
    ? ["Original", "Duplicate", "Triplicate"]
    : ["Original", "Duplicate"];
  return {
    title: "Job Work Challan",
    number: record.sendNo,
    date: record.date,
    financialYear: record.financialYear || financialYearLabel(record.date),
    firm: firmFromMaster(sources.company, sources.companyName),
    party: partyFromMaster(jobWorker, record.jobWorkerName),
    deliveryAt: null,
    through: "",
    ppRrMrNo: "",
    lrNo: "",
    vehicleNo: record.vehicleNo,
    driver: "",
    ewayBillNo: "",
    broker: "",
    buyersOrderNo: record.orderNo,
    invoiceNo: "",
    hsnCode: "",
    remarks: record.remarks,
    rows: challanViewRows(record.rows, sources.colors),
    copies,
    qrSvg: options.qrSvg ?? null,
  };
}
