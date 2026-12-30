/** How Delivery and Custom Challans and their types read in History. */
import type {
  ChallanRecord,
  ChallanTypeSave,
} from "@kataria-syntex/shared/challan";
import {
  CHALLAN_TYPE_LABELS,
  PACK_TYPE_LABELS,
  type ChallanType,
} from "@kataria-syntex/shared/challan-core";
import {
  historyChanges,
  historyRowChanges,
  showDay,
  showTareItems,
  skippedTareNames,
  type HistoryFields,
  type HistoryRecord,
} from "./history";

export function challanHistory(
  action: HistoryRecord["action"],
  record: ChallanRecord,
  changes?: HistoryRecord["changes"],
): HistoryRecord {
  return {
    area: "challans",
    action,
    entityId: record.id,
    companyId: record.companyId,
    title: `${record.typeName} ${record.challanNo}`,
    changes,
  };
}

type Row = ChallanRecord["rows"][number];
/** Order numbers as a person knows them, keyed by order id and order row id. */
export type OrderNames = ReadonlyMap<string, string>;

const orderRowName = (row: Row, names: OrderNames) =>
  names.get(row.orderLineId ?? "") ?? names.get(row.orderId ?? "") ?? null;

const rowSummary = (row: Row) =>
  [
    row.boxNo && `box ${row.boxNo}`,
    row.lotNo && `lot ${row.lotNo}`,
    row.denier,
    row.colorLabel,
    row.cones && `${row.cones} cones`,
    row.grossKg && `${row.grossKg} kg gross`,
  ]
    .filter(Boolean)
    .join(", ");

const recordFields = (record: ChallanRecord): HistoryFields => ({
  Date: showDay(record.date),
  Party: record.partyName,
  "Delivery address": record.deliveryLocationLabel,
  Remarks: record.remarks,
  "Tare items": showTareItems(record.tareItems),
});

export function challanChanges(
  before: ChallanRecord,
  after: ChallanRecord,
  names: OrderNames,
) {
  // A record keeps names as they were when saved. A master renamed since is not
  // a change to this record.
  const colors = new Map(
    after.rows.map((row) => [row.colorId, row.colorLabel]),
  );
  const previous: ChallanRecord = {
    ...before,
    partyName:
      before.partyId === after.partyId ? after.partyName : before.partyName,
    rows: before.rows.map((row) => ({
      ...row,
      colorLabel:
        (row.colorId ? colors.get(row.colorId) : undefined) ?? row.colorLabel,
    })),
  };
  const tareItems = [...before.tareItems, ...after.tareItems];
  return [
    ...historyChanges(recordFields(previous), recordFields(after)),
    ...historyRowChanges<Row>(previous.rows, after.rows, {
      id: (row) => row.key,
      name: (_row, index) => `Row ${index + 1}`,
      fields: (row) => ({
        box: row.boxNo,
        "printed as": PACK_TYPE_LABELS[row.packType],
        lot: row.lotNo,
        denier: row.denier,
        color: row.colorLabel,
        bags: row.bags,
        cones: row.cones,
        "gross kg": row.grossKg,
        "packing tare kg": row.packingTareKg,
        "tare items left out": skippedTareNames(row, tareItems),
        order: orderRowName(row, names),
      }),
      summary: rowSummary,
    }),
  ];
}

type TypeFields = Pick<ChallanTypeSave, "name" | "prefix" | "suffix"> & {
  id: string;
  challanType: string;
  terms: string | null;
  resetOnFinancialYear: boolean | number;
  nextNumber?: number;
};

const typeFields = (type: TypeFields): HistoryFields => ({
  Name: type.name,
  "What it does": CHALLAN_TYPE_LABELS[type.challanType as ChallanType],
  Prefix: type.prefix,
  Suffix: type.suffix,
  "Restart each financial year": type.resetOnFinancialYear ? "Yes" : "No",
  Terms: type.terms ?? "",
  "Next number": type.nextNumber ? String(type.nextNumber) : null,
});

export function challanTypeHistory(
  action: HistoryRecord["action"],
  companyId: string,
  type: TypeFields,
  previous?: TypeFields,
): HistoryRecord {
  return {
    area: "challans",
    action,
    entityId: type.id,
    companyId,
    title: `${type.name} challan type`,
    changes: previous
      ? historyChanges(typeFields(previous), typeFields(type))
      : undefined,
  };
}
