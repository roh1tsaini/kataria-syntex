import { ChevronDown } from "lucide-react";
import { Button } from "@/ui/components/ui/button";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import { useSectionChipsScroll } from "@/ui/hooks/use-section-chips-scroll";
import type { SwitchPlace } from "@/ui/components/pdf-page-parts";
import { SELECT_TRIGGER_CLASS } from "@/ui/lib/select-trigger-class";

export type ChallanPane = "challan" | "branded" | "plain" | "details";

export const CHALLAN_PANES: readonly { id: ChallanPane; label: string }[] = [
  { id: "challan", label: "Challan" },
  { id: "branded", label: "Branded label" },
  { id: "plain", label: "Non-branded label" },
  { id: "details", label: "Details" },
];

export type PaneSwitchProps = {
  value: ChallanPane;
  /** What this challan has, in the order above. */
  panes: readonly ChallanPane[];
  /** Left out in a loading frame. */
  onChange?: (next: ChallanPane) => void;
  /** Someone is about to choose. */
  onNear?: () => void;
};

/** The challan, its labels and the record behind them: one row in the heading,
 *  or chips that scroll over the paper on a phone. */
export function ChallanPaneSwitch({
  place,
  ...props
}: PaneSwitchProps & { place: Exclude<SwitchPlace, "select"> }) {
  return place === "phone" ? <PaneChips {...props} /> : <PaneRow {...props} />;
}

function PaneRow({ value, panes, onChange, onNear }: PaneSwitchProps) {
  return (
    <SlidingChoiceGroup
      role="group"
      aria-label="Show"
      className="segmented-choice"
      onPointerEnter={onNear}
      onFocus={onNear}
    >
      {CHALLAN_PANES.filter(({ id }) => panes.includes(id)).map(
        ({ id, label }) => (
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
        ),
      )}
    </SlidingChoiceGroup>
  );
}

function PaneChips({ value, panes, onChange, onNear }: PaneSwitchProps) {
  const stripRef = useSectionChipsScroll(value);
  return (
    <div
      ref={stripRef}
      role="group"
      aria-label="Show"
      className="section-chips"
      onPointerEnter={onNear}
      onFocus={onNear}
    >
      {CHALLAN_PANES.filter(({ id }) => panes.includes(id)).map(
        ({ id, label }) => (
          <button
            key={id}
            type="button"
            className="section-chip"
            aria-pressed={value === id}
            onClick={() => onChange?.(id)}
          >
            {label}
          </button>
        ),
      )}
    </div>
  );
}

/** The closed select in a loading frame, without the code that opens it. */
export function PaneSelectFrame({ value }: { value: ChallanPane }) {
  return (
    <div className="pdf-page-select">
      <button
        type="button"
        disabled
        data-slot="select-trigger"
        data-size="default"
        data-layout="field"
        className={SELECT_TRIGGER_CLASS}
      >
        <span className="ui-select-value flex flex-1 text-left">
          {CHALLAN_PANES.find(({ id }) => id === value)?.label}
        </span>
        <ChevronDown
          aria-hidden
          className="ui-trigger-chevron text-muted-foreground size-(--icon-size)"
        />
      </button>
    </div>
  );
}
