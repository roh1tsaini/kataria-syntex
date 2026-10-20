import * as React from "react";
import { Check } from "lucide-react";

import { cn } from "@/ui/lib/cn";

/**
 * The one list row (design.md Section 3 "Pickers"): reference picker rows,
 * the `+ Add` row and the company switcher rows render through this.
 */
export const RowButton = React.forwardRef<
  HTMLButtonElement,
  React.ComponentProps<"button"> & {
    selected?: boolean;
    muted?: boolean;
    accent?: boolean;
    leading?: React.ReactNode;
    trailing?: React.ReactNode;
    showCheck?: boolean;
  }
>(
  (
    {
      className,
      selected,
      muted,
      accent,
      leading,
      trailing,
      showCheck,
      type = "button",
      children,
      ...props
    },
    ref,
  ) => (
    <button
      ref={ref}
      type={type}
      aria-pressed={selected}
      className={cn(
        "btn-motion flex min-h-8 w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-meta outline-none touch-44 focus-visible:ring-[3px] focus-visible:ring-ring/50",
        !selected && "[@media(hover:hover)]:hover:bg-muted active:bg-muted",
        selected && "font-medium",
        muted && "text-muted-foreground",
        accent && "font-medium text-primary",
        className,
      )}
      {...props}
    >
      {leading}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {trailing}
      {selected && showCheck && (
        <Check className="size-4 shrink-0 text-primary" aria-hidden />
      )}
    </button>
  ),
);
RowButton.displayName = "RowButton";
