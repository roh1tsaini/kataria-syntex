/** How Job Work reads in History. */
import { PACK_TYPE_LABELS } from "@kataria-syntex/shared/challan-core";
import type { TareItemSnapshot } from "@kataria-syntex/shared/tare-item";
import type {
  JobWorkAllocation,
  JobWorkLotRecord,
  JobWorkLotStateRecord,
  JobWorkRecord,
  JobWorkRedyeRef,
} from "@kataria-syntex/shared/job-work-flow";
import {
  historyChanges,
  historyRowChanges,
  showCount,
  showDay,
  showKg,
  showTareItems,
  skippedTareNames,
  type HistoryFields,
  type HistoryRecord,
} from "./history";

type Box = JobWorkLotRecord["boxes"][number];

function challanName(challanNo: string | null): string {
  return challanNo ? `Job Work Challan ${challanNo}` : "Job Work";
}

/** A record saved without a challan is known by its first lot. */
export function jobWorkTitle(record: JobWorkRecord): string {
  return record.challanNo
    ? `${record.typeName} ${record.challanNo}`
    : `Job Work lot ${record.lots[0]?.lotNo ?? ""}`.trim();
}

export function jobWorkLotTitle(lot: JobWorkLotStateRecord): string {
  return `${challanName(lot.challanNo)}, Lot ${lot.lotNo}`;
}

export function jobWorkHistory(
  action: HistoryRecord["action"],
  entry: { id: string; companyId: string; title: string },
  changes?: HistoryRecord["changes"],
): HistoryRecord {
  return {
    area: "job_work",
    action,
    entityId: entry.id,
    companyId: entry.companyId,
    title: entry.title,
    changes,
  };
}

const recordFields = (record: JobWorkRecord): HistoryFields => ({
  Date: showDay(record.date),
  "Job worker": record.jobWorkerName,
  "Delivery address": record.deliveryLocationLabel,
  Remarks: record.remarks,
  "Tare items": showTareItems(record.tareItems),
  "Challan number": record.challanNo ?? "No challan",
});

/** Lot totals are left out: they only repeat what the boxes say. */
const lotFields = (lot: JobWorkLotRecord): HistoryFields => ({
  number: lot.lotNo,
  denier: lot.denier,
  color: lot.colorLabel,
});

const boxFields = (
  box: Box,
  tareItems: readonly TareItemSnapshot[],
): HistoryFields => ({
  "box number": box.boxNo,
  "printed as": PACK_TYPE_LABELS[box.packType],
  cones: box.cones,
  "gross kg": box.grossKg,
  "packing tare kg": box.packingTareKg,
  "tare items left out": skippedTareNames(box, tareItems),
});

const boxSummary = (box: Box) =>
  [box.cones && `${box.cones} cones`, box.grossKg && `${box.grossKg} kg gross`]
    .filter(Boolean)
    .join(", ");

const cones = (count: number | null) =>
  count === null ? "Assigned" : `${showCount(count)} cones`;

/** Boxes, order rows and re-dye sources inside one lot that stayed. */
function lotDetailChanges(
  before: JobWorkLotRecord,
  after: JobWorkLotRecord,
  tareItems: readonly TareItemSnapshot[],
) {
  const lot = `Lot ${after.lotNo}`;
  return [
    ...historyRowChanges<Box>(before.boxes, after.boxes, {
      id: (box) => box.key,
      name: (box) => `${lot}, box ${box.boxNo}`,
      fields: (box) => boxFields(box, tareItems),
      summary: boxSummary,
      order: `${lot}, box order`,
    }),
    ...historyRowChanges<JobWorkAllocation>(
      before.allocations,
      after.allocations,
      {
        id: (row) => row.orderId,
        name: (row) => `${lot}, ${row.orderNo}`,
        fields: (row) => ({ cones: showCount(row.cones) }),
        summary: (row) => cones(row.cones),
        order: null,
      },
    ),
    ...historyRowChanges<JobWorkRedyeRef>(before.redyeOf, after.redyeOf, {
      id: (ref) => ref.lotId,
      name: (ref) => `${lot}, re-dyed from lot ${ref.lotNo}`,
      fields: (ref) => ({ cones: showCount(ref.cones) }),
      summary: (ref) => cones(ref.cones),
      order: null,
    }),
  ];
}

export function jobWorkChanges(before: JobWorkRecord, after: JobWorkRecord) {
  const tareItems = [...before.tareItems, ...after.tareItems];
  const old = new Map(before.lots.map((lot) => [lot.id, lot]));
  // A record keeps names as they were when saved. A master renamed since is not
  // a change to this record.
  const previous: JobWorkRecord = {
    ...before,
    jobWorkerName:
      before.jobWorkerId === after.jobWorkerId
        ? after.jobWorkerName
        : before.jobWorkerName,
    lots: before.lots.map((lot) => {
      const next = after.lots.find((item) => item.id === lot.id);
      return next && next.colorId === lot.colorId
        ? { ...lot, colorLabel: next.colorLabel }
        : lot;
    }),
  };
  return [
    ...historyChanges(recordFields(previous), recordFields(after)),
    ...historyRowChanges<JobWorkLotRecord>(previous.lots, after.lots, {
      id: (lot) => lot.id,
      name: (lot) => `Lot ${lot.lotNo}`,
      fields: lotFields,
      summary: (lot) =>
        [
          lot.denier,
          lot.colorLabel,
          lot.sentCones === null ? null : `${showCount(lot.sentCones)} cones`,
          showKg(lot.sentKg),
        ]
          .filter(Boolean)
          .join(", "),
      order: "Lot order",
    }),
    ...after.lots.flatMap((lot) => {
      const earlier = old.get(lot.id);
      return earlier ? lotDetailChanges(earlier, lot, tareItems) : [];
    }),
  ];
}

type ReturnValues = {
  date: string;
  cones: number | null;
  kg: number | null;
  rejectedCones: number;
  rejectedKg: number;
  note: string;
};
type LotState = {
  closedAt: string | null;
  lostCones: number;
  lostKg: number;
};

const returnFields = (value: ReturnValues): HistoryFields => ({
  Date: showDay(value.date),
  Cones: showCount(value.cones),
  Kg: showKg(value.kg),
  "Rejected cones": showCount(value.rejectedCones),
  "Rejected kg": showKg(value.rejectedKg),
  Note: value.note,
});

const lotStateFields = (lot: LotState): HistoryFields => ({
  "Lot status": lot.closedAt ? "Returned" : "Out",
  "Lost cones": showCount(lot.lostCones),
  "Lost kg": showKg(lot.lostKg),
});

export function lotStateChanges(before: LotState, after: LotState) {
  return historyChanges(lotStateFields(before), lotStateFields(after));
}

export function returnChanges(before: ReturnValues, after: ReturnValues) {
  return historyChanges(returnFields(before), returnFields(after));
}
