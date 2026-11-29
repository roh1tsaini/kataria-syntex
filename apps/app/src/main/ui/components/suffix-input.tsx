import type { ComponentProps } from "react";
import { Input } from "@/ui/components/ui/input";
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
  required,
  "aria-required": ariaRequired,
  className,
  ...props
}: Omit<ComponentProps<"input">, "value" | "onChange"> & {
  suffix: string;
  value: string;
  onChange: (next: string) => void;
  inputMode?: "decimal" | "numeric";
  required?: boolean;
}) {
  return (
    <InputGroup>
      <InputGroupInput
        value={value}
        onChange={(event) => onChange(event.target.value)}
        inputMode={inputMode}
        enterKeyHint={enterKeyHint}
        autoComplete="off"
        aria-required={ariaRequired ?? (required ? "true" : undefined)}
        className={cn("h-full tabular-nums", className)}
        {...props}
      />
      <InputGroupAddon align="inline-end" className="text-(length:--text-meta)">
        {suffix}
      </InputGroupAddon>
    </InputGroup>
  );
}

/** The last-4-characters input of a login code, shared by scan-approve and
 *  the approve dialog: uppercase alphanumerics only, clamped to 4. */
export function SuffixInput({
  id,
  value,
  onChange,
  error,
  describedBy,
  disabled = false,
}: {
  id: string;
  value: string;
  onChange: (next: string) => void;
  error?: string | null;
  describedBy?: string;
  disabled?: boolean;
}) {
  return (
    <Input
      id={id}
      disabled={disabled}
      value={value}
      onChange={(e) =>
        onChange(
          e.target.value
            .toUpperCase()
            .replace(/[^A-Z0-9]/g, "")
            .slice(0, 4),
        )
      }
      placeholder="XXXX"
      className="font-mono text-(length:--text-body) tracking-(--tracking-code)"
      autoCapitalize="characters"
      autoCorrect="off"
      autoComplete="off"
      spellCheck={false}
      enterKeyHint="go"
      // eslint-disable-next-line jsx-a11y/no-autofocus -- The surrounding approval flow opens this field for immediate code entry.
      autoFocus
      aria-invalid={!!error}
      aria-describedby={error ? describedBy : undefined}
    />
  );
}
