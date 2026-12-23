import { LayoutGrid, List as ListIcon } from "lucide-react";
import { Button } from "@/ui/components/ui/button";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";

export type ColorRecipeView = "list" | "grid";

/** The register's List and Grid choice, shared by loaded and loading frames. */
export function ColorRecipeViewControl({
  value,
  onChange,
  disabled = false,
}: {
  value: ColorRecipeView;
  onChange?: (value: ColorRecipeView) => void;
  disabled?: boolean;
}) {
  return (
    <div className="register-view-control color-recipe-view-control">
      <SlidingChoiceGroup
        role="group"
        aria-label="Color recipe layout"
        className="register-view-choices segmented-choice"
      >
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-pressed={value === "list"}
          data-choice-item=""
          disabled={disabled}
          onClick={() => onChange?.("list")}
        >
          <SlidingChoiceIndicator active={value === "list"} />
          <ListIcon aria-hidden />
          <span>List</span>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-pressed={value === "grid"}
          data-choice-item=""
          disabled={disabled}
          onClick={() => onChange?.("grid")}
        >
          <SlidingChoiceIndicator active={value === "grid"} />
          <LayoutGrid aria-hidden />
          <span>Grid</span>
        </Button>
      </SlidingChoiceGroup>
    </div>
  );
}
