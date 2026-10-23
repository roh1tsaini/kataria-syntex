import type { KeyboardEventHandler, RefObject } from "react";

import { SearchIcon } from "lucide-react";

import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/ui/components/ui/input-group";
import { Kbd } from "@/ui/components/ui/kbd";
import { cn } from "@/ui/lib/cn";

/**
 * The one search field (design.md "Search"): the shadcn input group with a
 * lucide search icon and, for the shell shortcut, the shadcn kbd hint.
 */
export function SearchField({
  value,
  onChange,
  label,
  placeholder = "Search",
  shortcut,
  inputRef,
  className,
  onKeyDown,
}: {
  value: string;
  onChange: (next: string) => void;
  /** Accessible name. */
  label: string;
  placeholder?: string;
  /** Right-aligned key hint, e.g. `⌘K`. */
  shortcut?: string;
  inputRef?: RefObject<HTMLInputElement | null>;
  className?: string;
  onKeyDown?: KeyboardEventHandler<HTMLInputElement>;
}) {
  return (
    <InputGroup role="search" className={cn(className)} aria-label={label}>
      <InputGroupAddon>
        <SearchIcon aria-hidden />
      </InputGroupAddon>
      <InputGroupInput
        ref={inputRef}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        autoComplete="off"
        className="[&::-webkit-search-cancel-button]:appearance-none"
      />
      {shortcut && (
        <InputGroupAddon align="inline-end">
          <Kbd>{shortcut}</Kbd>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}
