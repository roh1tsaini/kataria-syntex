/**
 * Picker options for qualities and colors, shared by every entry form.
 * Quality options stay keyed by name because entries store the denier text
 * itself, so a renamed master never rewrites saved stock; color options key
 * by the record id because entries store the color id.
 */
import type { Quality } from "@kataria-syntex/shared/business";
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
  return qualities.map((quality) => ({
    id: quality.name,
    name: quality.name,
  }));
}

/** A color master as a picker option: the record id and its name. */
export function colorPickerOption(color: ColorMaster): PickerOption {
  return { id: color.id, name: color.name };
}

/** Color masters from a mixed master list, sorted by name. */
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
