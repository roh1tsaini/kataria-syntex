/** One shape for a register line, whichever kind of challan it is. */
import type { ChallanRegisterRecord } from "@kataria-syntex/shared/challan";

export type ChallanRow = {
  id: string;
  challanNo: string;
  typeName: string;
  date: string;
  financialYear: string;
  partyName: string;
  address: string;
  boxes: number;
  lots: readonly { lotNo: string }[];
  cones: number;
  bags: number;
  /** Null when the yarn went out by cones alone, never weighed. */
  netKg: number | null;
  grossKg: number;
  tareKg: number;
  record: ChallanRegisterRecord;
};

export function challanRow(record: ChallanRegisterRecord): ChallanRow {
  const shared = {
    id: record.id,
    challanNo: record.challanNo ?? "",
    typeName: record.typeName,
    date: record.date,
    financialYear: record.financialYear,
    address: record.deliveryLocationLabel.split(/\r?\n/)[0] ?? "",
    cones: record.totalCones ?? 0,
    netKg: record.totalNetKg,
    grossKg: record.totalGrossKg ?? 0,
    tareKg: record.totalLessKg ?? 0,
    record,
  };
  return record.kind === "job_work"
    ? {
        ...shared,
        partyName: record.jobWorkerName,
        boxes: record.totalBoxes,
        lots: record.lots,
        bags: 0,
      }
    : {
        ...shared,
        partyName: record.partyName,
        boxes: record.totalRows,
        lots: record.rows,
        bags: record.totalBags,
      };
}
