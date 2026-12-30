import {
  PACK_TYPES,
  PACK_TYPE_LABELS,
  type PackType,
} from "@kataria-syntex/shared/challan-core";
import { Button } from "./ui/button";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "./ui/sliding-choice";
import "./pack-switch.css";

/** Whether a row prints as a box or a bag. It changes nothing else. */
export function PackSwitch({
  value,
  label,
  disabled = false,
  onChange,
}: {
  value: PackType;
  /** Names the row, such as "lot 1, box 2". */
  label: string;
  disabled?: boolean;
  onChange: (next: PackType) => void;
}) {
  return (
    <SlidingChoiceGroup
      role="group"
      aria-label={`Print as, ${label}`}
      className="segmented-choice pack-switch"
    >
      {PACK_TYPES.map((option) => (
        <Button
          key={option}
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          aria-pressed={value === option}
          data-choice-item=""
          onClick={() => onChange(option)}
        >
          <SlidingChoiceIndicator active={value === option} />
          {PACK_TYPE_LABELS[option]}
        </Button>
      ))}
    </SlidingChoiceGroup>
  );
}
