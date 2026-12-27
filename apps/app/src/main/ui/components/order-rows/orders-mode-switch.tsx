import { Button } from "@/ui/components/ui/button";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import type { OrdersViewMode } from "./use-orders-mode";

export function OrdersModeSwitch({
  value,
  onChange,
  disabled = false,
}: {
  value: OrdersViewMode;
  onChange?: (next: OrdersViewMode) => void;
  /** The loading page holds the real switch, not yet usable. */
  disabled?: boolean;
}) {
  return (
    <div className="orders-mode-switch">
      <SlidingChoiceGroup
        role="group"
        aria-label="Rows or orders"
        className="register-view-choices segmented-choice"
      >
        {(["rows", "orders"] as const).map((option) => (
          <Button
            key={option}
            type="button"
            variant="ghost"
            size="sm"
            aria-pressed={value === option}
            data-choice-item=""
            disabled={disabled}
            onClick={() => onChange?.(option)}
          >
            <SlidingChoiceIndicator active={value === option} />
            {option === "rows" ? "Rows" : "Orders"}
          </Button>
        ))}
      </SlidingChoiceGroup>
    </div>
  );
}
