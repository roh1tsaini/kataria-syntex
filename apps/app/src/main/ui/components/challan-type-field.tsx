import { useId } from "react";
import type { ChallanTypeSetting } from "@kataria-syntex/shared/challan-core";
import { NO_CHALLAN_LABEL } from "@kataria-syntex/shared/flow-core";
import { Field, FieldLabel } from "./ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";

/** Yarn sent with no paper: a choice of its own beside the challans. */
export const NO_CHALLAN = "none";

/**
 * Which challan a form makes: the two fixed ones, then the custom ones. A saved challan keeps its
 * type and number, so its name shows from the record even after the type is
 * deleted.
 */
export function ChallanTypeField({
  types,
  value,
  onChange,
  saved,
  allowNone = false,
  error,
  disabled = false,
}: {
  types: readonly ChallanTypeSetting[];
  value: string | null;
  onChange: (id: string) => void;
  /** The type already printed on this challan; no other type is offered. */
  saved?: { id: string; name: string } | null;
  allowNone?: boolean;
  error?: string;
  disabled?: boolean;
}) {
  const labelId = useId();
  const items = [
    ...(saved
      ? [{ value: saved.id, label: saved.name }]
      : types.map((type) => ({ value: type.id, label: type.name }))),
    ...(allowNone ? [{ value: NO_CHALLAN, label: NO_CHALLAN_LABEL }] : []),
  ];
  return (
    <Field data-invalid={Boolean(error) || undefined}>
      <FieldLabel id={labelId} required>
        Challan type
      </FieldLabel>
      <Select
        items={items}
        value={value ?? ""}
        disabled={disabled || items.length === 0}
        onValueChange={(next) => {
          if (typeof next === "string" && next) onChange(next);
        }}
        sheetTitle="Challan type"
      >
        <SelectTrigger
          aria-labelledby={labelId}
          aria-invalid={Boolean(error) || undefined}
          layout="field"
        >
          <SelectValue placeholder="Choose type" />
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
