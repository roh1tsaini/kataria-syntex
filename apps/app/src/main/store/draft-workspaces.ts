import type {
  ChallanFields,
  ChallanRecord,
} from "@kataria-syntex/shared/challan";

export { roundKg3 } from "@kataria-syntex/shared/challan-core";
export type { ChallanType } from "@kataria-syntex/shared/challan-core";

export type ChallanItemDraft = ChallanFields["rows"][number];
export type ChallanDraft = ChallanRecord;

/** Parse a finite number from a numeric text field, or null when blank. */
export function parseNumberField(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}
