/** How Delivery and Custom Challans and their series settings read in History. */
import type {
  ChallanRecord,
  ChallanSeriesSettingsSave,
} from "@kataria-syntex/shared/challan";
import {
  CHALLAN_SERIES,
  CHALLAN_SERIES_LABELS,
  JOB_WORK_SERIES,
  JOB_WORK_SERIES_LABELS,
  type ChallanType,
} from "@kataria-syntex/shared/challan-core";
import {
  historyChanges,
  historyRowChanges,
  showDay,
  type HistoryFields,
  type HistoryRecord,
} from "./history";

const TYPE_NAMES: Record<ChallanType, string> = {
  delivery: "Delivery",
  custom: "Custom",
};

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
    title: `${TYPE_NAMES[record.challanType]} Challan ${record.challanNo}`,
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
  Heading: record.customHeading,
  Remarks: record.remarks,
  "Tare items": record.tareItems
    .map((item) => `${item.label} ${item.weightKg} kg`)
    .join(", "),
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
  return [
    ...historyChanges(recordFields(previous), recordFields(after)),
    ...historyRowChanges<Row>(previous.rows, after.rows, {
      id: (row) => row.key,
      name: (_row, index) => `Row ${index + 1}`,
      fields: (row) => ({
        box: row.boxNo,
        lot: row.lotNo,
        denier: row.denier,
        color: row.colorLabel,
        bags: row.bags,
        cones: row.cones,
        "gross kg": row.grossKg,
        "tare kg": row.baseTareKg,
        "less kg": row.lessKg,
        order: orderRowName(row, names),
      }),
      summary: rowSummary,
    }),
  ];
}

type SeriesInput = ChallanSeriesSettingsSave["settings"][number];
export type StoredSeries = {
  series: string;
  label: string | null;
  challanType: string | null;
  terms: string | null;
  prefix: string | null;
  suffix: string | null;
  resetOnFinancialYear: number;
};

const BUILT_IN_SERIES: ReadonlyMap<string, string> = new Map([
  [CHALLAN_SERIES.delivery, CHALLAN_SERIES_LABELS.delivery],
  [CHALLAN_SERIES.custom, CHALLAN_SERIES_LABELS.custom],
  [JOB_WORK_SERIES.send, JOB_WORK_SERIES_LABELS.send],
]);

/** The settings in force for a series, stored or default. */
function seriesFields(
  series: string,
  stored: StoredSeries | undefined,
): HistoryFields {
  const builtIn = BUILT_IN_SERIES.get(series);
  return {
    Name: builtIn ?? (stored?.label || series),
    Type:
      !builtIn &&
      (stored?.challanType === "delivery" || stored?.challanType === "custom")
        ? TYPE_NAMES[stored.challanType]
        : null,
    Prefix: stored?.prefix ?? series,
    Suffix: stored?.suffix ?? "",
    "Restart each financial year": stored?.resetOnFinancialYear ? "Yes" : "No",
    Terms: stored?.terms ?? "",
  };
}

/** One record for each series a settings save really changes. */
export function seriesSettingHistory(
  companyId: string,
  stored: readonly StoredSeries[],
  inputs: readonly SeriesInput[],
): HistoryRecord[] {
  const bySeries = new Map(stored.map((row) => [row.series, row]));
  return inputs.map((input) => {
    const old = bySeries.get(input.series);
    const next: StoredSeries = {
      series: input.series,
      label: input.label || null,
      challanType: input.challanType ?? null,
      terms: input.terms || null,
      // A save without a prefix keeps the stored one.
      prefix: input.prefix ?? old?.prefix ?? null,
      suffix: input.suffix || null,
      resetOnFinancialYear: input.resetOnFinancialYear ? 1 : 0,
    };
    const fields = seriesFields(input.series, next);
    const added = !old && !BUILT_IN_SERIES.has(input.series);
    return {
      area: "challans" as const,
      action: added ? ("added" as const) : ("edited" as const),
      entityId: input.series,
      companyId,
      title: `${fields.Name} series`,
      changes: added
        ? undefined
        : historyChanges(seriesFields(input.series, old), fields),
    };
  });
}
