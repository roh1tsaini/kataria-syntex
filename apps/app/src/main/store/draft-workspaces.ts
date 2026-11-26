import { create } from "zustand";
import { registerDataCache } from "@kataria-syntex/app-core";
import type {
  DoseUnit,
  ChallanFields,
  ChallanRecord,
  MasterRecipe,
  PackingFields,
  PackingRecord,
} from "@kataria-syntex/shared";

export { roundKg3, type ChallanType } from "@kataria-syntex/shared";
export type PackingBoxDraft = PackingFields["boxes"][number];
export type PackingDraft = PackingRecord;
export type ChallanItemDraft = ChallanFields["rows"][number];
export type ChallanDraft = ChallanRecord;
export type IngredientRole = NonNullable<MasterRecipe["items"][number]["role"]>;
export type RecipeIngredientDraft = {
  key: string;
  name: string;
  role: IngredientRole;
  /** Typed dose in the form's current unit (`DoseUnit`). */
  dose: string;
};

const LAST_BOX_TARE_KEY = "ks-packing-box-tare.v1";
const RECIPE_DOSE_UNIT_KEY = "ks-recipe-dose-unit.v1";

function readRecipeDoseUnit(): DoseUnit {
  try {
    return localStorage.getItem(RECIPE_DOSE_UNIT_KEY) === "grams_per_kg"
      ? "grams_per_kg"
      : "percent";
  } catch {
    return "percent";
  }
}

/** Percent on weight unless this device last chose grams per kg. */
export const useRecipeDoseUnit = create<{
  unit: DoseUnit;
  setUnit: (unit: DoseUnit) => void;
}>()((set) => ({
  unit: readRecipeDoseUnit(),
  setUnit: (unit) => {
    try {
      localStorage.setItem(RECIPE_DOSE_UNIT_KEY, unit);
    } catch {
      // Storage unavailable; the choice lasts for this session.
    }
    set({ unit });
  },
}));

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

export const useDraftWorkspaces = create<{
  lastBoxTareId: string | null;
  rememberBoxTare: (id: string | null) => void;
}>()((set) => ({
  lastBoxTareId: readRememberedBoxTare(),
  rememberBoxTare: (id) => {
    writeRememberedBoxTare(id);
    set({ lastBoxTareId: id });
  },
}));
registerDataCache(() => {
  writeRememberedBoxTare(null);
  useDraftWorkspaces.setState({ lastBoxTareId: null });
});

/** Parse a finite number from a numeric text field, or null when blank. */
export function parseNumberField(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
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
