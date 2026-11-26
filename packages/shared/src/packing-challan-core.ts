import { tareLessGrams } from "./master-normalize";
import type { ChallanFields, PackingFields } from "./packing-challan";

export const CHALLAN_SERIES = {
  delivery: "DC1",
  job_send: "JWS1",
  return: "RT1",
  custom: "CH1",
} as const;
export type ChallanType = keyof typeof CHALLAN_SERIES;

export const CHALLAN_SERIES_LABELS: Record<ChallanType, string> = {
  delivery: "Delivery challan",
  job_send: "Job-work send challan",
  return: "Return challan",
  custom: "Custom challan",
};

export type ChallanSeriesSetting = {
  series: string;
  challanType: ChallanType;
  label: string;
  resetOnFinancialYear: boolean;
  financialYear: string;
  nextNumber: string;
};

export type ChallanNextNumber = {
  challanNo: string;
  financialYear: string;
  resetOnFinancialYear: boolean;
};

export type PackingSortKey = "date" | "lotNo" | "netKg";
export type ChallanSortKey = "date" | "challanNo" | "partyName" | "netKg";

export type OperationCursor = {
  scope: string;
  id: string;
  date: string;
  value?: string | number | null;
};

export type PackingSummary = {
  total: number;
  count: number;
  totalBoxes: number;
  rejectBoxes: number;
  totalNetKg: number;
};

export type ChallanSummary = {
  total: number;
  count: number;
  totalRows: number;
  totalNetKg: number;
};

export type PackingRegisterCriteria = {
  company: string;
  q?: string;
  first?: string;
  last?: string;
  rejectOnly?: boolean;
  sort: PackingSortKey;
  direction: "asc" | "desc";
};

export type ChallanRegisterCriteria = {
  company: string;
  q?: string;
  first?: string;
  last?: string;
  challanType?: ChallanType;
  sort: ChallanSortKey;
  direction: "asc" | "desc";
};

export function roundKg3(value: number) {
  return Math.round(value * 1000) / 1000 + 0;
}

export function packingBoxWeights(
  box: PackingFields["boxes"][number],
  tubeGrams: number,
  boxGrams: number,
) {
  const factor = box.unit === "g" ? 1000 : 1;
  const grossKg = roundKg3(Number(box.gross) / factor);
  const cones = Number(box.cones);
  const lessKg = roundKg3(
    box.manualLess
      ? Number(box.less) / factor
      : tareLessGrams(cones, tubeGrams, boxGrams) / 1000,
  );
  return { grossKg, lessKg, cones, netKg: roundKg3(grossKg - lessKg) };
}

export function challanRowWeights(row: ChallanFields["rows"][number]) {
  const grossKg = roundKg3(Number(row.grossKg));
  const lessKg = roundKg3(Number(row.lessKg));
  return { grossKg, lessKg, netKg: roundKg3(grossKg - lessKg) };
}

export type OperationKind = "packing" | "challan";

export type StockChoice = {
  id: string;
  lotNo: string | null;
  denier: string | null;
  colorId: string | null;
  availableKg: number;
  box: { boxNo: string; grossKg: number; lessKg: number; cones: number } | null;
};

export const operationPermissions = {
  packing: "packing.manage",
  challan: "challans.manage",
  color_recipe: "masters.manage",
} as const;
