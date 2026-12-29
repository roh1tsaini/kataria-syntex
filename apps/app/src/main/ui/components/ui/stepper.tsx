import { Minus, Plus } from "lucide-react";
import "./stepper.css";

/**
 * A value in fixed steps: minus, the value, plus. An end button goes quiet with
 * `aria-disabled` instead of `disabled`, so reaching the limit keeps focus.
 */
export function Stepper({
  label,
  value,
  min,
  max,
  step,
  format = String,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format?: (value: number) => string;
  onChange: (value: number) => void;
}) {
  const move = (delta: number) => {
    const next = Math.min(max, Math.max(min, value + delta));
    if (next !== value) onChange(next);
  };
  return (
    <div role="group" aria-label={label} className="ui-stepper">
      <button
        type="button"
        className="ui-stepper-button"
        aria-label={`Decrease ${label}`}
        aria-disabled={value <= min || undefined}
        onClick={() => move(-step)}
      >
        <Minus aria-hidden />
      </button>
      <output className="ui-stepper-value">{format(value)}</output>
      <button
        type="button"
        className="ui-stepper-button"
        aria-label={`Increase ${label}`}
        aria-disabled={value >= max || undefined}
        onClick={() => move(step)}
      >
        <Plus aria-hidden />
      </button>
    </div>
  );
}
