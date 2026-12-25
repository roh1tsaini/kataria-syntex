import { useMemo } from "react";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/ui/components/ui/select";

export const NONE_LOCATION = "__none__";

/**
 * Delivery address for a party or job worker: the party's own address or one
 * of its saved delivery locations. It sits beside the party picker and stays
 * disabled until a party is chosen.
 */
export function DeliveryAddressField({
  labelId,
  partyId,
  locations,
  value,
  onChange,
  disabled = false,
  placeholder = "Choose party first",
}: {
  labelId: string;
  partyId: string | null;
  locations: readonly { id: string; address: string }[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
}) {
  const items = useMemo(
    () => [
      { value: NONE_LOCATION, label: "Use party address" },
      ...locations.map((location) => ({
        value: location.id,
        label: location.address,
      })),
    ],
    [locations],
  );
  return (
    <Field>
      <FieldLabel id={labelId}>Delivery address</FieldLabel>
      <Select
        items={items}
        value={partyId ? value : ""}
        disabled={disabled || !partyId}
        onValueChange={(next) => onChange(next ?? NONE_LOCATION)}
        sheetTitle="Delivery address"
      >
        <SelectTrigger aria-labelledby={labelId} layout="field">
          <SelectValue className="min-w-0 truncate" placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}
