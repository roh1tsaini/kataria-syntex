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
        "flex size-10 shrink-0 items-center justify-center rounded-(--radius-control) border border-border bg-muted text-muted-foreground max-md:rounded-full [&_svg:not([class*='size-'])]:size-5",
        className,
      )}
    >
      {children}
    </span>
  );
}
