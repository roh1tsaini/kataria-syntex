import {
  FIXED_CHALLAN_NAMES,
  type ChallanSummary,
  type ChallanTypeSetting,
} from "@kataria-syntex/shared/challan-core";
import type { SectionChip } from "@/ui/components/register-sections";
import { loadedLabels } from "@/ui/lib/loaded-shape";

/** Storage key for remembering the firm's challan chip labels across loads. */
export const CHALLAN_CHIPS_LIST = "Challan chips";
/** The chip used last, kept beside the labels so the page opens on it. */
export const CHALLAN_CHIP_IN_USE = "Challan chip in use";

/** The chips to start with: last time's, or the two every firm has. */
export function startingChallanChips(
  seesChallans: boolean,
): readonly { id: string; label: string }[] {
  const last = loadedLabels(CHALLAN_CHIPS_LIST);
  if (last.length) return last;
  return Object.entries(FIXED_CHALLAN_NAMES)
    .filter(([id]) => seesChallans || id === "job_work")
    .map(([id, label]) => ({ id, label }));
}

/** Remembered row/height key for each Challans chip view. */
export function challanListKey(list: string): string {
  if (!list || list === "all") return "Challans";
  if (list === "drafts") return "Challan drafts";
  return `Challans ${list}`;
}

/**
 * One chip for each challan, in the order the server lists them, then deleted
 * ones that still hold challans, by name.
 */
export function buildChallanChips(
  types: readonly ChallanTypeSetting[],
  summary: ChallanSummary | null,
): SectionChip[] {
  const counts = new Map<string, { typeName: string; count: number }>();
  for (const entry of summary?.types ?? []) {
    counts.set(entry.typeId, {
      typeName: entry.typeName,
      count: entry.count,
    });
  }
  const active = types.map(({ id, name }) => ({
    id,
    label: name,
    count: summary ? (counts.get(id)?.count ?? 0) : undefined,
  }));
  const activeIds = new Set(active.map(({ id }) => id));
  const deleted = [...counts]
    .filter(([id]) => !activeIds.has(id))
    .map(([id, { typeName, count }]) => ({ id, label: typeName, count }))
    .sort((a, b) =>
      a.label.localeCompare(b.label, undefined, { sensitivity: "base" }),
    );
  return [...active, ...deleted];
}

/** The challan name the page opens on, for reading its list ahead. */
export function openingChallanType(
  types: readonly ChallanTypeSetting[],
): string | undefined {
  const last = loadedLabels(CHALLAN_CHIP_IN_USE)[0]?.id;
  return types.some((type) => type.id === last)
    ? last
    : buildChallanChips(types, null)[0]?.id;
}
