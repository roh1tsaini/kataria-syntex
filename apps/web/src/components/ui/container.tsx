import type { ComponentProps } from "react";
import { cn } from "@kataria-syntex/shared/cn";

/**
 * Content column with the design.md Section 2.2 page gutters. `wide` uses
 * the 1360px editorial measure (home); the default is 1180px. `lane` keeps
 * the phone thread lane clear on the left (design.md Section 2.10).
 */
export function Container({
  wide = false,
  lane = false,
  className,
  ...props
}: ComponentProps<"div"> & { wide?: boolean; lane?: boolean }) {
  return (
    <div
      className={cn(
        "mx-auto w-full px-4 sm:px-6 lg:px-8",
        wide ? "max-w-wide" : "max-w-content",
        lane && "max-lg:pl-lane",
        className,
      )}
      {...props}
    />
  );
}
