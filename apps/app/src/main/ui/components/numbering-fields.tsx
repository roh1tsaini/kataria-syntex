import { useId } from "react";
import {
  MAX_CHALLAN_START_NUMBER,
  MAX_SERIES_PREFIX_LENGTH,
  MAX_SERIES_SUFFIX_LENGTH,
  formatOperationNumber,
} from "@kataria-syntex/shared/challan-core";
import { Field, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";
import { Switch } from "./ui/switch";
import "./settings-group.css";
import "./challan-types.css";

export type NumberingDraft = {
  prefix: string;
  suffix: string;
  nextNumber: string;
  resetOnFinancialYear: boolean;
};

export const NEXT_NUMBER_ERROR = `Enter a whole number from 1 to ${MAX_CHALLAN_START_NUMBER}.`;

/** The typed next number, or 0 while it is not a usable one. */
export function readNextNumber(value: string): number {
  return /^\d{1,9}$/.test(value.trim()) ? Number(value) : 0;
}

/** What the next number looks like, or `…` while it is not a usable one. */
export function previewNumber(value: NumberingDraft): string {
  const next = readNextNumber(value.nextNumber);
  return next ? formatOperationNumber(value.prefix, next, value.suffix) : "…";
}

/** Prefix, first number, suffix and the yearly restart, as the popup that sets
 *  a fixed challan up asks for them. */
export function NumberingFields({
  value,
  error,
  onChange,
}: {
  value: NumberingDraft;
  error?: string;
  onChange: (patch: Partial<NumberingDraft>) => void;
}) {
  const id = useId();
  return (
    <>
      <div className="challan-type-numbers">
        <Field>
          <FieldLabel htmlFor={`${id}-prefix`}>Prefix</FieldLabel>
          <Input
            id={`${id}-prefix`}
            value={value.prefix}
            maxLength={MAX_SERIES_PREFIX_LENGTH}
            placeholder="None"
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => onChange({ prefix: event.target.value })}
          />
        </Field>
        <Field data-invalid={Boolean(error) || undefined}>
          <FieldLabel htmlFor={`${id}-next`} required>
            Start from
          </FieldLabel>
          <Input
            id={`${id}-next`}
            value={value.nextNumber}
            inputMode="numeric"
            maxLength={9}
            autoComplete="off"
            required
            className="tabular-nums"
            aria-invalid={Boolean(error) || undefined}
            onChange={(event) => onChange({ nextNumber: event.target.value })}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-suffix`}>Suffix</FieldLabel>
          <Input
            id={`${id}-suffix`}
            value={value.suffix}
            maxLength={MAX_SERIES_SUFFIX_LENGTH}
            placeholder="None"
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => onChange({ suffix: event.target.value })}
          />
        </Field>
      </div>
      <div className="challan-type-preview" role="status">
        <span className="challan-type-hint">First number</span>
        <span className="challan-type-preview-value">
          {previewNumber(value)}
        </span>
      </div>
      <div className="settings-list">
        <div className="settings-list-row">
          <p
            id={`${id}-reset`}
            className="settings-list-title settings-list-main"
          >
            Start again from 1 every 1 April
          </p>
          <Switch
            aria-labelledby={`${id}-reset`}
            checked={value.resetOnFinancialYear}
            onCheckedChange={(resetOnFinancialYear) =>
              onChange({ resetOnFinancialYear })
            }
          />
        </div>
      </div>
    </>
  );
}
