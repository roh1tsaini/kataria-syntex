import type { ReactNode } from "react";

import { cn } from "@/ui/lib/cn";

/**
 * The one list-row lead tile (design.md Section 1 unification law): 40px,
 * rounded-xl, accent fill, 20px glyph or initial — identical in every
 * register row, dialog header and skeleton.
 */
export function LeadTile({
  className,
  children,
  ariaHidden = false,
}: {
  className?: string;
  children?: ReactNode;
  ariaHidden?: boolean;
}) {
  return (
    <span
      aria-hidden={ariaHidden || undefined}
      className={cn(
        "flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-foreground [&_svg:not([class*='size-'])]:size-5",
        className,
      )}
    >
      {children}
    </span>
  );
}
