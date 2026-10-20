import type { KeyboardEventHandler, RefObject } from "react";
import { Search } from "lucide-react";

import { cn } from "@/ui/lib/cn";
import { inputVariants } from "@/ui/components/ui/input";

/** The one search field (design.md Sections 3 and 4): sidebar and settings. */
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
    <div className={cn("relative", className)}>
      <Search
        className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
      <input
        ref={inputRef}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        aria-label={label}
        autoComplete="off"
        className={cn(
          inputVariants(),
          "pl-8 [&::-webkit-search-cancel-button]:appearance-none",
          shortcut ? "pr-10" : "pr-3",
        )}
      />
      {shortcut && (
        <kbd className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded-sm border border-border bg-card px-1.5 py-px text-[10px] font-medium text-muted-foreground">
          {shortcut}
        </kbd>
      )}
    </div>
  );
}
