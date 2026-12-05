/**
 * Picker options for qualities and shades, shared by every entry form so the
 * fused names ("300 LICHI", "COFFEE-1006", "1152 COFFEE") and their other
 * spellings read and search the same everywhere.
 */
import type { Quality } from "@kataria-syntex/shared/business";
import {
  colorDisplayName,
  colorSpellings,
  qualitySpellings,
} from "@kataria-syntex/shared/master-normalize";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import type { PickerOption } from "@/ui/components/ui/picker";

type ColorMaster = Extract<MasterRecord, { kind: "color" }>;

/**
 * Quality options keyed by name: entries store the denier text itself, so a
 * renamed master never rewrites saved stock.
 */
export function qualityPickerOptions(
  qualities: readonly Quality[],
): PickerOption[] {
  return qualities.map((quality) => {
    const aliases = quality.aliases ?? [];
    return {
      id: quality.name,
      name: quality.name,
      keywords: [
        ...aliases,
        ...qualitySpellings(quality.name),
        ...aliases.flatMap(qualitySpellings),
      ],
    };
  });
}

/** A color master as a picker option: the shown pair plus every other spelling. */
export function colorPickerOption(
  color: ColorMaster,
  suffix = "",
): PickerOption {
  return {
    id: color.id,
    name: `${colorDisplayName(color)}${suffix}`,
    keywords: colorSpellings(color),
  };
}

/** Color masters from a mixed master list, sorted by their shown pair. */
export function colorPickerOptions(
  records: readonly MasterRecord[] | undefined,
): PickerOption[] {
  return (records ?? [])
    .filter((record): record is ColorMaster => record.kind === "color")
    .map((color) => colorPickerOption(color))
    .sort((a, b) =>
      a.name.localeCompare(b.name, "en-IN", { sensitivity: "base" }),
    );
}
