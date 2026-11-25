/**
 * Session-only drafts for Packing, Challans and Color recipes while backend
 * endpoints and print rules remain unbuilt. Packing and challan drafts belong
 * to one company. Cleared on account reset.
 */
import { create } from "zustand";
import { registerDataCache } from "@kataria-syntex/app-core";

export type PackingBoxDraft = {
  key: string;
  boxNo: string;
  unit: "kg" | "g";
  gross: string;
  cones: string;
  manualLess: boolean;
  less: string;
  isReject: boolean;
  rejectNote: string;
};

export type PackingDraft = {
  id: string;
  companyId: string;
  date: string;
  lotNo: string;
  colorId: string | null;
  colorLabel: string;
  denier: string;
  tubeTareId: string | null;
  tubeTareLabel: string;
  tubeGrams: number;
  boxTareId: string | null;
  boxTareLabel: string;
  boxGrams: number;
  remarks: string;
  boxes: PackingBoxDraft[];
  totalBoxes: number;
  totalCones: number;
  totalGrossKg: number;
  totalLessKg: number;
  totalNetKg: number;
  rejectBoxes: number;
  updatedAt: string;
};

export type ChallanType = "delivery" | "job_send" | "return" | "custom";

export type ChallanItemDraft = {
  key: string;
  boxNo: string;
  lotNo: string;
  denier: string;
  colorId: string | null;
  colorLabel: string;
  bags: string;
  cones: string;
  grossKg: string;
  lessKg: string;
};

export type ChallanDraft = {
  id: string;
  companyId: string;
  challanType: ChallanType;
  customHeading: string;
  seriesCode: string;
  challanNo: string;
  date: string;
  partyId: string | null;
  partyName: string;
  deliveryLocationId: string | null;
  deliveryLocationLabel: string;
  vehicleNo: string;
  driver: string;
  ewayBillNo: string;
  hsnCode: string;
  remarks: string;
  rows: ChallanItemDraft[];
  totalRows: number;
  totalBags: number;
  totalCones: number;
  totalGrossKg: number;
  totalLessKg: number;
  totalNetKg: number;
  updatedAt: string;
};

export type IngredientRole = "dye" | "auxiliary" | "salt_alkali" | "other";

export type RecipeIngredientDraft = {
  key: string;
  name: string;
  role: IngredientRole;
  gramsPerKg: string;
};

export type ColorRecipeDraft = {
  id: string;
  colorId: string | null;
  shadeName: string;
  shadeCode: string;
  isDark: boolean;
  yarnName: string;
  yarnType: string;
  timeMinutes: string;
  temperatureC: string;
  liquorRatio: string;
  bathPh: string;
  targetBatchKg: string;
  steps: string;
  items: RecipeIngredientDraft[];
  totalGramsPerKg: number;
  updatedAt: string;
};

const LAST_BOX_TARE_KEY = "ks-packing-box-tare.v1";

function readRememberedBoxTare(): string | null {
  try {
    return localStorage.getItem(LAST_BOX_TARE_KEY);
  } catch {
    return null;
  }
}

function writeRememberedBoxTare(id: string | null): void {
  try {
    if (id) localStorage.setItem(LAST_BOX_TARE_KEY, id);
    else localStorage.removeItem(LAST_BOX_TARE_KEY);
  } catch {
    // Storage unavailable; keep in-memory choice for this session.
  }
}

type DraftWorkspacesState = {
  packingDrafts: PackingDraft[];
  lastBoxTareId: string | null;
  challanDrafts: ChallanDraft[];
  recipeDrafts: ColorRecipeDraft[];
  savePackingDraft: (draft: PackingDraft) => void;
  removePackingDraft: (id: string) => void;
  rememberBoxTare: (id: string | null) => void;
  saveChallanDraft: (draft: ChallanDraft) => void;
  removeChallanDraft: (id: string) => void;
  saveRecipeDraft: (draft: ColorRecipeDraft) => void;
  removeRecipeDraft: (id: string) => void;
};

function upsert<T extends { id: string }>(list: readonly T[], item: T): T[] {
  return [item, ...list.filter((entry) => entry.id !== item.id)];
}

export const useDraftWorkspaces = create<DraftWorkspacesState>()((set) => ({
  packingDrafts: [],
  lastBoxTareId: readRememberedBoxTare(),
  challanDrafts: [],
  recipeDrafts: [],
  savePackingDraft: (draft) =>
    set((state) => ({ packingDrafts: upsert(state.packingDrafts, draft) })),
  removePackingDraft: (id) =>
    set((state) => ({
      packingDrafts: state.packingDrafts.filter((row) => row.id !== id),
    })),
  rememberBoxTare: (id) => {
    writeRememberedBoxTare(id);
    set({ lastBoxTareId: id });
  },
  saveChallanDraft: (draft) =>
    set((state) => ({ challanDrafts: upsert(state.challanDrafts, draft) })),
  removeChallanDraft: (id) =>
    set((state) => ({
      challanDrafts: state.challanDrafts.filter((row) => row.id !== id),
    })),
  saveRecipeDraft: (draft) =>
    set((state) => ({ recipeDrafts: upsert(state.recipeDrafts, draft) })),
  removeRecipeDraft: (id) =>
    set((state) => ({
      recipeDrafts: state.recipeDrafts.filter((row) => row.id !== id),
    })),
}));

registerDataCache(() => {
  writeRememberedBoxTare(null);
  useDraftWorkspaces.setState({
    packingDrafts: [],
    lastBoxTareId: null,
    challanDrafts: [],
    recipeDrafts: [],
  });
});

/** Round a kilogram value to whole grams (3 decimal places), never `-0`. */
export function roundKg3(value: number): number {
  return Math.round(value * 1000) / 1000 + 0;
}

/** Parse a finite number from a numeric text field, or null when blank. */
export function parseNumberField(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

/** Next sequential preview number for a challan series, e.g. DC1-1. */
export function nextChallanNumberPreview(
  drafts: readonly ChallanDraft[],
  seriesCode: string,
  excludeId?: string,
): string {
  const code = seriesCode.trim().toUpperCase() || "CH";
  let highest = 0;
  const prefix = `${code}-`;
  for (const draft of drafts) {
    if (draft.id === excludeId) continue;
    if (!draft.challanNo.toUpperCase().startsWith(prefix)) continue;
    const seq = Number(draft.challanNo.slice(prefix.length));
    if (Number.isInteger(seq) && seq > highest) highest = seq;
  }
  return `${code}-${highest + 1}`;
}

/** Split a scaled batch dye or chemical weight into a value and its unit. */
export function scaledWeightParts(
  grams: number,
): { value: string; unit: "g" | "kg" } | null {
  if (!Number.isFinite(grams) || grams <= 0) return null;
  if (grams >= 1000) {
    const kg = Math.round(grams) / 1000;
    return {
      value: kg.toLocaleString("en-IN", {
        minimumFractionDigits: 3,
        maximumFractionDigits: 3,
      }),
      unit: "kg",
    };
  }
  // A real dose never reads as 0 g.
  if (grams < 0.005) return { value: "< 0.01", unit: "g" };
  return {
    value: (Math.round(grams * 100) / 100).toLocaleString("en-IN", {
      maximumFractionDigits: 2,
    }),
    unit: "g",
  };
}

/** Format a scaled batch dye or chemical weight in g or kg. */
export function formatScaledWeight(grams: number): string {
  const parts = scaledWeightParts(grams);
  return parts ? `${parts.value} ${parts.unit}` : "—";
}
