import { useRef, type RefObject } from "react";
import { Check } from "lucide-react";
import { FieldActionSheet } from "@/ui/components/ui/action-sheet";
import type { SearchFilterId } from "./choice-page";

export type SearchFilterOption = {
  id: SearchFilterId;
  label: string;
};

/**
 * The phone Search page's scope picker. It loads as its own lazy chunk so the
 * shared action sheet overlay family stays off the shell's first paint, and it
 * returns focus to the search field whenever it closes.
 */
export function SearchFilterSheet({
  open,
  onOpenChange,
  onOpenChangeComplete,
  options,
  value,
  onSelect,
  inputRef,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenChangeComplete?: (open: boolean) => void;
  options: readonly SearchFilterOption[];
  value: SearchFilterId;
  onSelect: (id: SearchFilterId) => void;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  const optionsRef = useRef<HTMLDivElement>(null);
  const choose = (id: SearchFilterId) => {
    onSelect(id);
    onOpenChange(false);
  };
  return (
    <FieldActionSheet
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={onOpenChangeComplete}
      title="Search filters"
      returnFocusRef={inputRef}
      initialFocus={() =>
        optionsRef.current?.querySelector<HTMLElement>(
          '[role="radio"][aria-checked="true"]',
        ) ??
        optionsRef.current?.querySelector<HTMLElement>('[role="radio"]') ??
        true
      }
    >
      <div
        ref={optionsRef}
        className="search-filter-options"
        role="radiogroup"
        aria-label="Search scope"
      >
        {options.map((option) => {
          const selected = option.id === value;
          return (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={selected}
              className="search-filter-option"
              onClick={() => choose(option.id)}
            >
              <span className="search-filter-option-label">{option.label}</span>
              {selected && (
                <Check className="search-filter-option-check" aria-hidden />
              )}
            </button>
          );
        })}
      </div>
    </FieldActionSheet>
  );
}
