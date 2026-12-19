import { create } from "zustand";
import { registerDataCache } from "@kataria-syntex/app-core/data-caches";
import type {
  ChallanFields,
  ChallanRecord,
  PackingFields,
  PackingRecord,
} from "@kataria-syntex/shared/packing-challan";

export { roundKg3 } from "@kataria-syntex/shared/packing-challan-core";
export type { ChallanType } from "@kataria-syntex/shared/packing-challan-core";

export type PackingBoxDraft = PackingFields["boxes"][number];
export type PackingDraft = PackingRecord;
export type ChallanItemDraft = ChallanFields["rows"][number];
export type ChallanDraft = ChallanRecord;

const LAST_BOX_TARE_KEY = "ks-packing-box-tare.v1";
const LAST_TUBE_TARE_KEY = "ks-packing-tube-tare.v1";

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
