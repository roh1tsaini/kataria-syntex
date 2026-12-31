import { useMemo } from "react";
import { PickerField, type PickerOption } from "@/ui/components/ui/picker";

export type AddressOption = {
  id: string;
  address: string;
};

function splitAddressLines(address: string): {
  firstLine: string;
  rest: string | undefined;
} {
  const lines = address
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const firstLine = lines[0] ?? address.trim();
  const rest = lines.length > 1 ? lines.slice(1).join(", ") : undefined;
  return { firstLine, rest };
}

/**
 * Address picker for a party or job worker: shows the address text itself
 * (first line prominent, rest as secondary text). Sits beside the party picker
 * and stays disabled until a party with saved addresses is chosen.
 */
export function DeliveryAddressField({
  label = "Address",
  accessibleLabel,
  hideLabel = false,
  partyId,
  locations,
  value,
  onChange,
  disabled = false,
  loading = false,
  placeholder = "Choose party first",
}: {
  label?: string;
  accessibleLabel?: string;
  hideLabel?: boolean;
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
      locations.map((location) => {
        const { firstLine, rest } = splitAddressLines(location.address);
        return {
          id: location.id,
          name: firstLine,
          description: rest,
        };
      }),
    [locations],
  );
  const resolvedPlaceholder = !partyId
    ? placeholder
    : loading && options.length === 0
      ? ""
      : options.length === 0
        ? "No saved addresses"
        : "None";
  return (
    <PickerField
      label={label}
      accessibleLabel={accessibleLabel}
      hideLabel={hideLabel}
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
