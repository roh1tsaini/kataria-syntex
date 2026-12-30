import { Skeleton } from "@/ui/components/motion";
import { useId, type ComponentProps } from "react";
import { INDIA_CODE, nationalDigits } from "@kataria-syntex/shared/phone";
import { IndiaFlagIcon } from "@/ui/components/india-flag-icon";
import { Input } from "@/ui/components/ui/input";
import { cn } from "@/ui/lib/cn";
import "./phone-field.css";

/** Locked country code box placed before every Indian phone input. */
/** The locked box and an empty input, while a form is loading. */
export function PhoneInputSkeleton() {
  return (
    <div className="phone-field">
      <PhoneCodeBox />
      <Skeleton shape="control" className="h-(--control-h) flex-1" />
    </div>
  );
}

export function PhoneCodeBox({ className }: { className?: string }) {
  return (
    <span className={cn("phone-field-code", className)} aria-hidden="true">
      <IndiaFlagIcon />
      <span className="phone-field-prefix">{INDIA_CODE}</span>
    </span>
  );
}

export type PhoneInputProps = Omit<
  ComponentProps<typeof Input>,
  "type" | "inputMode" | "value" | "onChange"
> & {
  value: string;
  onValueChange: (digits: string) => void;
};

/**
 * The app's only phone number input: a locked `+91` box with India's flag
 * before a numeric input holding national digits only.
 */
export function PhoneInput({
  value,
  onValueChange,
  className,
  placeholder = "98765 43210",
  autoComplete = "tel-national",
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
  disabled,
  ...props
}: PhoneInputProps) {
  const hintId = useId();
  const invalid = ariaInvalid === true || ariaInvalid === "true";
  const describedBy = [ariaDescribedBy, hintId].filter(Boolean).join(" ");
  return (
    <div
      className={cn("phone-field", className)}
      data-invalid={invalid || undefined}
      data-disabled={disabled || undefined}
    >
      <PhoneCodeBox />
      <span id={hintId} className="sr-only">
        Country code {INDIA_CODE} is added.
      </span>
      <Input
        {...props}
        type="tel"
        inputMode="numeric"
        autoComplete={autoComplete}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        placeholder={placeholder}
        value={nationalDigits(value)}
        disabled={disabled}
        aria-invalid={ariaInvalid}
        aria-describedby={describedBy}
        onChange={(event) => onValueChange(nationalDigits(event.target.value))}
      />
    </div>
  );
}
