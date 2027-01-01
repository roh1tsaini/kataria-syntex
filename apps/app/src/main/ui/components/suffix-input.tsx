import type { ComponentProps } from "react";
import { CodeInput } from "@/ui/components/code-input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/ui/components/ui/input-group";
import { cn } from "@/ui/lib/cn";

/** Numeric input with an inline trailing unit (e.g. "kg", "cones") and the
 *  matching mobile keypad (`decimal` or `numeric`). */
export function UnitSuffixInput({
  suffix,
  value,
  onChange,
  inputMode = "decimal",
  enterKeyHint = "next",
  className,
  ...props
}: Omit<ComponentProps<"input">, "value" | "onChange"> & {
  suffix: string;
  value: string;
  onChange: (next: string) => void;
  inputMode?: "decimal" | "numeric";
}) {
  return (
    <InputGroup>
      <InputGroupInput
        value={value}
        onChange={(event) => onChange(event.target.value)}
        inputMode={inputMode}
        enterKeyHint={enterKeyHint}
        autoComplete="off"
        className={cn("h-full tabular-nums", className)}
        {...props}
      />
      <InputGroupAddon align="inline-end" className="text-(length:--text-meta)">
        {suffix}
      </InputGroupAddon>
    </InputGroup>
  );
}

/** The last four characters of a login code, shared by scan-approve and the
 *  approve dialog. */
export function SuffixInput({
  id,
  value,
  onChange,
  error,
  readOnly = false,
}: {
  id: string;
  value: string;
  onChange: (next: string) => void;
  error?: string | null;
  readOnly?: boolean;
}) {
  return (
    <CodeInput
      id={id}
      className="code-field-short"
      length={4}
      readOnly={readOnly}
      value={value}
      onCode={onChange}
      autoComplete="off"
      enterKeyHint="go"
      // eslint-disable-next-line jsx-a11y/no-autofocus -- The surrounding approval flow opens this field for immediate code entry.
      autoFocus
      aria-invalid={!!error}
    />
  );
}
