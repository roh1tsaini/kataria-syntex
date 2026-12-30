import type {
  ChallanSummary,
  ChallanType,
  ChallanTypeSetting,
} from "@kataria-syntex/shared/challan-core";
import { ChipCount } from "@/ui/components/register-chrome";
import { useSectionChipsScroll } from "@/ui/hooks/use-section-chips-scroll";
import { loadedLabels, type LoadedLabel } from "@/ui/lib/loaded-shape";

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

export type ChallanSeriesChip = {
  id: string;
  label: string;
  count?: number;
  deleted: boolean;
};

export type ChallanChip = {
  id: string;
  label: string;
  count?: number;
};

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
export function buildChallanSeriesChips(
  types: readonly ChallanTypeSetting[],
  summary: ChallanSummary | null,
): ChallanSeriesChip[] {
  const counts = new Map<string, { typeName: string; count: number }>();
  for (const entry of summary?.types ?? []) {
    counts.set(entry.typeId, {
      typeName: entry.typeName,
      count: entry.count,
    });
  }
  const activeIds = new Set<string>();
  const activeChips: (ChallanSeriesChip & { challanType: ChallanType })[] = [];
  for (const type of types) {
    activeIds.add(type.id);
    activeChips.push({
      id: type.id,
      label: type.name,
      count: summary ? (counts.get(type.id)?.count ?? 0) : undefined,
      deleted: false,
      challanType: type.challanType,
    });
  }
  activeChips.sort((a, b) => {
    const rankDiff =
      TYPE_SORT_RANK[a.challanType] - TYPE_SORT_RANK[b.challanType];
    if (rankDiff !== 0) return rankDiff;
    return compareNames(a.label, b.label);
  });

  const deletedChips: ChallanSeriesChip[] = [];
  for (const [typeId, entry] of counts) {
    if (activeIds.has(typeId)) continue;
    deletedChips.push({
      id: typeId,
      label: entry.typeName,
      count: entry.count,
      deleted: true,
    });
  }
  deletedChips.sort((a, b) => compareNames(a.label, b.label));

  return [
    ...activeChips.map(({ id, label, count, deleted }) => ({
      id,
      label,
      count,
      deleted,
    })),
    ...deletedChips,
  ];
}

/** The challan name the page opens on, for reading its list ahead. */
export function openingChallanType(
  types: readonly ChallanTypeSetting[],
): string | undefined {
  const last = loadedLabels(CHALLAN_CHIP_IN_USE)[0]?.id;
  return types.some((type) => type.id === last)
    ? last
    : buildChallanSeriesChips(types, null)[0]?.id;
}

export function ChallanChips({
  chips,
  active,
  onSelect,
}: {
  chips: readonly ChallanChip[];
  active: string;
  onSelect: (id: string) => void;
}) {
  const stripRef = useSectionChipsScroll(active);
  return (
    <div
      ref={stripRef}
      className="section-chips register-section-chips orders-stage-chips"
      role="group"
      aria-label="Challan lists"
    >
      {chips.map((chip) => (
        <button
          key={chip.id}
          type="button"
          className="section-chip"
          aria-pressed={active === chip.id}
          onClick={() => {
            if (active !== chip.id) onSelect(chip.id);
          }}
        >
          <span>{chip.label}</span>
          <ChipCount value={chip.count} />
        </button>
      ))}
    </div>
  );
}

export function PendingChallanChips({
  series,
  canMake,
  active = "",
}: {
  series: readonly LoadedLabel[];
  canMake: boolean;
  active?: string;
}) {
  const stripRef = useSectionChipsScroll(active);
  const chips: LoadedLabel[] = [
    ...(canMake ? [{ id: "drafts", label: "Drafts" }] : []),
    ...series,
  ];
  if (chips.length === 0) return null;
  return (
    <div
      ref={stripRef}
      className="section-chips register-section-chips orders-stage-chips"
    >
      {chips.map((chip) => (
        <span
          key={chip.id}
          className="section-chip"
          aria-current={chip.id === active ? "page" : undefined}
        >
          <span>{chip.label}</span>
          <ChipCount />
        </span>
      ))}
    </div>
  );
}
