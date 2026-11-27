import type { ReactNode } from "react";

import { cn } from "@/ui/lib/cn";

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
        "flex size-8 shrink-0 items-center justify-center text-muted-foreground [&_svg:not([class*='size-'])]:size-[min(calc(1.5*var(--icon-size)),24px)] [&_svg]:stroke-[1.5]",
        className,
      )}
    >
      {children}
    </span>
  );
}
