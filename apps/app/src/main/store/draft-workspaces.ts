import type {
  ChallanFields,
  ChallanRecord,
} from "@kataria-syntex/shared/challan";

export type ChallanItemDraft = ChallanFields["rows"][number];
export type ChallanDraft = ChallanRecord;

/** The number in a text field: null when blank, NaN when it is not one. Only
 *  plain digits count, so `1e5` or `0x10` never saves as another number. */
export function parseNumberField(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  return /^-?(?:\d+\.?\d*|\.\d+)$/.test(trimmed) ? Number(trimmed) : Number.NaN;
}
