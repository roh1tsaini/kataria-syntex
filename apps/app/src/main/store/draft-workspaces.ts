import { create } from "zustand";
import { registerDataCache } from "@kataria-syntex/app-core/data-caches";
import type { MasterRecipe } from "@kataria-syntex/shared/masters";
import type {
  ChallanFields,
  ChallanRecord,
  PackingFields,
  PackingRecord,
} from "@kataria-syntex/shared/packing-challan";
import type { DoseUnit } from "@kataria-syntex/shared/recipe-dose";

export { roundKg3 } from "@kataria-syntex/shared/packing-challan-core";
export type { ChallanType } from "@kataria-syntex/shared/packing-challan-core";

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
const LAST_TUBE_TARE_KEY = "ks-packing-tube-tare.v1";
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

function readRememberedTare(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeRememberedTare(key: string, id: string | null): void {
  try {
    if (id) localStorage.setItem(key, id);
    else localStorage.removeItem(key);
  } catch {
    // Storage unavailable; keep in-memory choice for this session.
  }
}

/**
 * The tare this device picked last, kept for the next packing entry so staff
 * do not re-pick the same tube and box cover on every batch.
 */
export const useDraftWorkspaces = create<{
  lastBoxTareId: string | null;
  lastTubeTareId: string | null;
  rememberBoxTare: (id: string | null) => void;
  rememberTubeTare: (id: string | null) => void;
}>()((set) => ({
  lastBoxTareId: readRememberedTare(LAST_BOX_TARE_KEY),
  lastTubeTareId: readRememberedTare(LAST_TUBE_TARE_KEY),
  rememberBoxTare: (id) => {
    writeRememberedTare(LAST_BOX_TARE_KEY, id);
    set({ lastBoxTareId: id });
  },
  rememberTubeTare: (id) => {
    writeRememberedTare(LAST_TUBE_TARE_KEY, id);
    set({ lastTubeTareId: id });
  },
}));
registerDataCache(() => {
  writeRememberedTare(LAST_BOX_TARE_KEY, null);
  writeRememberedTare(LAST_TUBE_TARE_KEY, null);
  useDraftWorkspaces.setState({ lastBoxTareId: null, lastTubeTareId: null });
});

/** Parse a finite number from a numeric text field, or null when blank. */
export function parseNumberField(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

// One formatter per unit: a scaled dose renders on every recipe keystroke, and
// building an Intl instance per call was the slowest part of that render.
const KG_DOSE_FORMAT = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});
const GRAM_DOSE_FORMAT = new Intl.NumberFormat("en-IN", {
  maximumFractionDigits: 2,
});

/** Split a scaled batch dye or chemical weight into a value and its unit. */
export function scaledWeightParts(
  grams: number,
): { value: string; unit: "g" | "kg" } | null {
  if (!Number.isFinite(grams) || grams <= 0) return null;
  if (grams >= 1000) {
    const kg = Math.round(grams) / 1000;
    return { value: KG_DOSE_FORMAT.format(kg), unit: "kg" };
  }
  // A real dose never reads as 0 g.
  if (grams < 0.005) return { value: "< 0.01", unit: "g" };
  return {
    value: GRAM_DOSE_FORMAT.format(Math.round(grams * 100) / 100),
    unit: "g",
  };
}

/** Format a scaled batch dye or chemical weight in g or kg. */
export function formatScaledWeight(grams: number): string {
  const parts = scaledWeightParts(grams);
  return parts ? `${parts.value} ${parts.unit}` : "-";
}
