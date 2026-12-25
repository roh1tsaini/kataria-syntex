import type { ReactNode } from "react";
import { CalendarDays, X } from "lucide-react";
import { fmtDay } from "@kataria-syntex/shared/format";
import { InputGroup, InputGroupButton } from "@/ui/components/ui/input-group";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/ui/components/ui/popover";

/**
 * The wide date picker popover, lazy-loaded so register pages never carry the
 * overlay menu family until a date field opens.
 */
export function DateFieldPopover({
  open,
  onOpenChange,
  inputId,
  label,
  value,
  displayText,
  selected,
  required,
  invalid,
  optional,
  onClear,
  initialFocus,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  inputId: string;
  label: string;
  value: string;
  displayText: string;
  selected: boolean;
  required: boolean;
  invalid: boolean;
  optional: boolean;
  onClear: () => void;
  initialFocus: () => HTMLElement | null;
  children: ReactNode;
}) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <InputGroup className="touch-44 date-field-group">
        <PopoverTrigger
          id={inputId}
          className="date-field-trigger"
          aria-label={`Choose ${label.toLowerCase()}, ${selected ? fmtDay(value) : "no date selected"}`}
          aria-required={required ? "true" : undefined}
          aria-invalid={invalid || undefined}
          render={<button type="button" data-slot="input-group-control" />}
        >
          <CalendarDays aria-hidden="true" className="date-field-icon" />
          <span
            className="date-field-value"
            data-placeholder={displayText ? undefined : ""}
          >
            {displayText || "Choose date"}
          </span>
        </PopoverTrigger>
        {optional && value.length > 0 && (
          <InputGroupButton
            type="button"
            size="icon-sm"
            className="date-field-clear"
            aria-label={`Clear ${label.toLowerCase()}`}
            onClick={onClear}
          >
            <X aria-hidden="true" />
          </InputGroupButton>
        )}
      </InputGroup>
      <PopoverContent
        align="start"
        collisionPadding={12}
        className="date-picker-popover"
        initialFocus={initialFocus}
      >
        <PopoverTitle className="sr-only">
          {`Choose ${label.toLowerCase()}`}
        </PopoverTitle>
        <div className="ui-popup-scroll">{children}</div>
      </PopoverContent>
    </Popover>
  );
}
