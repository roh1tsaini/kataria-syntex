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

/** Parse a finite number from a numeric text field, or null when blank. */
export function parseNumberField(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}
