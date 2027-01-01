import type {
  ChallanSummary,
  ChallanType,
  ChallanTypeSetting,
} from "@kataria-syntex/shared/challan-core";
import type { SectionChip } from "@/ui/components/register-sections";
import { loadedLabels } from "@/ui/lib/loaded-shape";

/** Storage key for remembering the firm's challan chip labels across loads. */
export const CHALLAN_CHIPS_LIST = "Challan chips";
/** The chip used last, kept beside the labels so the page opens on it. */
export const CHALLAN_CHIP_IN_USE = "Challan chip in use";

/** Remembered row/height key for each Challans chip view. */
export function challanListKey(list: string): string {
  if (!list || list === "all") return "Challans";
  if (list === "drafts") return "Challan drafts";
  return `Challans ${list}`;
}

const TYPE_SORT_RANK: Readonly<Record<ChallanType, number>> = {
  delivery: 0,
  job_work: 1,
  custom: 2,
};

function compareNames(a: string, b: string): number {
  return a.localeCompare(b, undefined, { sensitivity: "base" });
}

/**
 * Firm series chips in display order: active types ordered by
 * delivery, job_work, custom, then name; deleted types that still hold
 * challans last, ordered by name.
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
  const active = [...types]
    .sort(
      (a, b) =>
        TYPE_SORT_RANK[a.challanType] - TYPE_SORT_RANK[b.challanType] ||
        compareNames(a.name, b.name),
    )
    .map(({ id, name }) => ({
      id,
      label: name,
      count: summary ? (counts.get(id)?.count ?? 0) : undefined,
    }));
  const activeIds = new Set(active.map(({ id }) => id));
  const deleted = [...counts]
    .filter(([id]) => !activeIds.has(id))
    .map(([id, { typeName, count }]) => ({ id, label: typeName, count }))
    .sort((a, b) => compareNames(a.label, b.label));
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
