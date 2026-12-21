import type { ComponentProps } from "react";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/ui/components/ui/input-group";
import { cn } from "@/ui/lib/cn";
import type { WeightUnit } from "@/ui/lib/form-weight-unit";

/**
 * The one input for every weight staff can put on a scale. Staff type the
 * value; the field shows the kg/g unit beside it when the label does not
 * already say it.
 */
export function WeightInput({
  label,
  value,
  onChange,
  unit = "kg",
  showUnit = false,
  readOnly,
  disabled,
  required,
  className,
  "aria-describedby": describedBy,
  "aria-required": ariaRequired,
  onFocus,
  onBlur,
  onKeyDown,
  ...props
}: Omit<ComponentProps<"input">, "value" | "onChange"> & {
  /** The field's visible label, kept for callers and screen readers. */
  label: string;
  value: string;
  onChange: (value: string) => void;
  unit?: WeightUnit;
  /** Show the unit inside the field when the label does not already say it. */
  showUnit?: boolean;
  required?: boolean;
}) {
  return (
    <InputGroup>
      <InputGroupInput
        value={value}
        readOnly={readOnly}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        onFocus={onFocus}
        onBlur={onBlur}
        onKeyDown={onKeyDown}
        inputMode="decimal"
        enterKeyHint="next"
        autoComplete="off"
        className={cn("h-full tabular-nums", className)}
        aria-required={ariaRequired ?? (required ? "true" : undefined)}
        aria-describedby={describedBy}
        {...props}
      />
      {showUnit && (
        <InputGroupAddon
          align="inline-end"
          className="text-(length:--text-meta)"
        >
          {unit}
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}
