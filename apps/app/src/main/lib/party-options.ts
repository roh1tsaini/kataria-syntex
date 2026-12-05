import type { Party } from "@kataria-syntex/shared/business";
import type { PickerOption } from "@/ui/components/ui/picker";

function toPartyOption(party: Party): PickerOption {
  return {
    id: party.id,
    name: party.name,
    tags: party.tags.length
      ? party.tags.map((tag) => tag.charAt(0).toUpperCase() + tag.slice(1))
      : undefined,
  };
}

/** Filters parties by `role` when any carry that tag; otherwise shows every party. */
export function partyOptionsForRole(
  parties: readonly Party[],
  role: string,
): PickerOption[] {
  const sorted = [...parties].sort((a, b) => a.name.localeCompare(b.name));
  const matched = sorted.filter((party) =>
    party.tags.some((tag) => tag.toLowerCase() === role),
  );
  return (matched.length > 0 ? matched : sorted).map(toPartyOption);
}
