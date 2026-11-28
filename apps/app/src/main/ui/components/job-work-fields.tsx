import { useId } from "react";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { WeightInput } from "@/ui/components/weight-input";
import type { WeightUnit } from "@/ui/lib/weight-scan";

export function JobField({
  label,
  value,
  onChange,
  numeric = false,
  weight,
  error,
  description,
  maxLength,
  readOnly = false,
  required = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  numeric?: boolean;
  /** A weight staff can read off a scale: typed, or scanned with the camera. */
  weight?: WeightUnit;
  error?: string;
  description?: string;
  maxLength?: number;
  readOnly?: boolean;
  required?: boolean;
}) {
  const id = useId();
  const describedBy = error
    ? `${id}-error`
    : description
      ? `${id}-description`
      : undefined;
  return (
    <Field data-invalid={Boolean(error)}>
      <FieldLabel htmlFor={id} required={required}>
        {label}
      </FieldLabel>
      {weight ? (
        <WeightInput
          id={id}
          label={label}
          unit={weight}
          showUnit
          value={value}
          onChange={onChange}
          maxLength={maxLength}
          readOnly={readOnly}
          required={required}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
        />
      ) : (
        <Input
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          enterKeyHint="next"
          inputMode={numeric ? "decimal" : undefined}
          maxLength={maxLength}
          readOnly={readOnly}
          required={required}
          className={numeric ? "tabular-nums" : undefined}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
        />
      )}
      {description && (
        <FieldDescription id={`${id}-description`}>
          {description}
        </FieldDescription>
      )}
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </Field>
  );
}

export function jobNumber(value: string): number | null {
  if (!value.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : Number.NaN;
}
