import { useMemo } from "react";
import { PickerField, type PickerOption } from "@/ui/components/ui/picker";

export const NONE_LOCATION = "__none__";

export type AddressOption = {
  id: string;
  title: string;
  address: string;
};

/**
 * Address picker for a party or job worker: shows saved address titles with
 * the full address as secondary text. Sits beside the party picker and stays
 * disabled until a party with saved addresses is chosen.
 */
export function DeliveryAddressField({
  label = "Address",
  partyId,
  locations,
  value,
  onChange,
  disabled = false,
  loading = false,
  placeholder = "Choose party first",
}: {
  label?: string;
  partyId: string | null;
  locations: readonly AddressOption[];
  value: string | null;
  onChange: (value: string | null) => void;
  disabled?: boolean;
  loading?: boolean;
  placeholder?: string;
}) {
  const options = useMemo<PickerOption[]>(
    () =>
      locations.map((location) => ({
        id: location.id,
        name: location.title,
        description: location.address,
      })),
    [locations],
  );
  const resolvedPlaceholder = !partyId
    ? placeholder
    : loading && options.length === 0
      ? "Loading addresses…"
      : options.length === 0
        ? "No saved addresses"
        : "None";
  return (
    <PickerField
      label={label}
      value={partyId ? value : null}
      options={options}
      placeholder={resolvedPlaceholder}
      optional={options.length > 0}
      clearLabel="None"
      disabled={disabled || !partyId || options.length === 0}
      onChange={onChange}
    />
  );
}
