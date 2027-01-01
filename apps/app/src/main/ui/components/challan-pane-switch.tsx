import { Button } from "@/ui/components/ui/button";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";

export type ChallanPane = "paper" | "details";

const PANES: readonly { id: ChallanPane; label: string }[] = [
  { id: "paper", label: "Challan" },
  { id: "details", label: "Details" },
];

/** The paper, or the record behind it. */
export function ChallanPaneSwitch({
  value,
  onChange,
}: {
  value: ChallanPane;
  /** Left out in a loading frame. */
  onChange?: (next: ChallanPane) => void;
}) {
  return (
    <SlidingChoiceGroup
      role="group"
      aria-label="Show"
      className="segmented-choice"
    >
      {PANES.map(({ id, label }) => (
        <Button
          key={id}
          type="button"
          variant="ghost"
          size="sm"
          aria-pressed={value === id}
          data-choice-item=""
          onClick={() => onChange?.(id)}
        >
          <SlidingChoiceIndicator active={value === id} />
          {label}
        </Button>
      ))}
    </SlidingChoiceGroup>
  );
}
