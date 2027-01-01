/** One shape for a register line, whether it is a saved challan or a draft. */
import type {
  ChallanDraftRecord,
  ChallanRegisterRecord,
} from "@kataria-syntex/shared/challan";
import { FIXED_CHALLAN_NAMES } from "@kataria-syntex/shared/challan-core";
import { fmtDay, foldSearch } from "@kataria-syntex/shared/format";
import { indiaDay } from "@kataria-syntex/shared/india-time";
import { financialYearLabel } from "@kataria-syntex/shared/print-format";
import { roundKg } from "@kataria-syntex/shared/weight";
import {
  computeBoxMetrics,
  sumBoxMetrics,
  type WeighedRow,
} from "@/ui/lib/weight-field";

type ChallanRowBase = {
  id: string;
  challanNo: string;
  typeName: string;
  date: string;
  financialYear: string;
  partyName: string;
  /** Second line under the title: delivery address for challans, last saved day for drafts. */
  secondary: string;
  boxes: number;
  lots: readonly { lotNo: string }[];
  cones: number;
  bags: number;
  /** Null when no box has been weighed. */
  netKg: number | null;
  grossKg: number;
  tareKg: number;
};

export type SavedChallanRow = ChallanRowBase & {
  kind: "challan";
  record: ChallanRegisterRecord;
};

type DraftChallanRow = ChallanRowBase & {
  kind: "draft";
  draft: ChallanDraftRecord;
  searchText: string;
};

export type ChallanRow = SavedChallanRow | DraftChallanRow;

function draftTypeLabel(draft: ChallanDraftRecord): string {
  return (
    draft.typeName ||
    (draft.challanType === "custom"
      ? "Custom challan"
      : FIXED_CHALLAN_NAMES[draft.challanType])
  );
}

export function draftTitle(draft: ChallanDraftRecord): string {
  return (
    (draft.challanType === "job_work"
      ? draft.jobWorkerName
      : draft.partyName) || "Unnamed draft"
  );
}

function parseWholeCount(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  const parsed = Number(trimmed);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
}

function draftWeighedRows(draft: ChallanDraftRecord): {
  rows: WeighedRow[];
  lots: readonly { lotNo: string }[];
  bags: number;
  searchParts: string[];
} {
  if (draft.challanType === "job_work") {
    const lots = draft.lots ?? [];
    const rows: WeighedRow[] = [];
    const searchParts: string[] = [];
    for (const lot of lots) {
      searchParts.push(lot.lotNo, lot.denier, lot.colorLabel);
      for (const box of lot.boxes ?? []) {
        rows.push({
          cones: typeof box.cones === "string" ? box.cones : "",
          grossKg: typeof box.grossKg === "string" ? box.grossKg : "",
          packingTareKg:
            typeof box.packingTareKg === "string" ? box.packingTareKg : "",
          skipTareIds: Array.isArray(box.skipTareIds) ? box.skipTareIds : [],
        });
      }
    }
    return { rows, lots, bags: 0, searchParts };
  }
  const sourceRows = draft.rows ?? [];
  const rows: WeighedRow[] = [];
  const searchParts: string[] = [];
  let bags = 0;
  for (const row of sourceRows) {
    searchParts.push(row.lotNo, row.denier, row.colorLabel);
    bags += parseWholeCount(typeof row.bags === "string" ? row.bags : "");
    rows.push({
      cones: typeof row.cones === "string" ? row.cones : "",
      grossKg: typeof row.grossKg === "string" ? row.grossKg : "",
      packingTareKg:
        typeof row.packingTareKg === "string" ? row.packingTareKg : "",
      skipTareIds: Array.isArray(row.skipTareIds) ? row.skipTareIds : [],
    });
  }
  return { rows, lots: sourceRows, bags, searchParts };
}

export function challanRow(record: ChallanRegisterRecord): SavedChallanRow {
  const shared = {
    kind: "challan" as const,
    id: record.id,
    challanNo: record.challanNo ?? "",
    typeName: record.typeName,
    date: record.date,
    financialYear: record.financialYear || financialYearLabel(record.date),
    secondary: record.deliveryLocationLabel.split(/\r?\n/)[0] ?? "",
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

export function challanDraftRow(draft: ChallanDraftRecord): DraftChallanRow {
  const tareItems = Array.isArray(draft.tareItems) ? draft.tareItems : [];
  const { rows, lots, bags, searchParts } = draftWeighedRows(draft);
  const metrics = rows.map((row) => computeBoxMetrics(row, tareItems));
  const weighed = metrics.some((row) => row.grossKg !== null);
  const totals = sumBoxMetrics(metrics);
  const typeName = draftTypeLabel(draft);
  const secondary = draft.updatedAt
    ? `Last saved ${fmtDay(indiaDay(draft.updatedAt))}`
    : "";
  return {
    kind: "draft",
    id: draft.id,
    challanNo: "",
    typeName,
    date: draft.date,
    financialYear: "",
    partyName: draftTitle(draft),
    secondary,
    boxes: totals.boxes,
    lots,
    cones: totals.cones,
    bags,
    netKg: weighed ? totals.netKg : null,
    grossKg: weighed ? totals.grossKg : 0,
    tareKg: weighed ? roundKg(totals.packingTareKg + totals.itemsKg) : 0,
    draft,
    searchText: foldSearch(
      [draft.partyName, draft.jobWorkerName, typeName, ...searchParts].join(
        " ",
      ),
    ),
  };
}
