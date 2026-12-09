import Link from "next/link";
import type { ComponentProps } from "react";
import { ArrowRight } from "lucide-react";
import { cn } from "@kataria-syntex/shared/cn";

/**
 * Quiet inline action with an arrow: accent on light, dark accent on dark
 * surfaces. Used where a section's action should not compete with the page's
 * primary button.
 */
export function TextLink({
  className,
  children,
  ...props
}: ComponentProps<typeof Link>) {
  return (
    <Link
      className={cn(
        "group inline-flex min-h-11 items-center gap-2 font-semibold text-accent transition-colors duration-200 hover:text-accent-hover in-data-[surface=dark]:text-dark-accent in-data-[surface=dark]:hover:text-on-dark",
        className,
      )}
      {...props}
    >
      {children}
      <ArrowRight
        aria-hidden="true"
        className="size-4 transition-transform duration-200 ease-out group-hover:translate-x-0.5"
      />
    </Link>
  );
}
