import type { ReactNode } from "react";
import { cn } from "@kataria-syntex/shared/cn";

/**
 * Section h2 with an optional intro. `size="display"` uses the editorial
 * `type-display-2` role; the default is the interior `heading-section`.
 */
export function SectionHeading({
  id,
  title,
  intro,
  size = "section",
  className,
}: {
  id?: string;
  title: ReactNode;
  intro?: ReactNode;
  size?: "section" | "display";
  className?: string;
}) {
  return (
    <div
      className={cn(size === "display" ? "max-w-4xl" : "max-w-2xl", className)}
    >
      <h2
        id={id}
        className={size === "display" ? "type-display-2" : "heading-section"}
      >
        {title}
      </h2>
      {intro ? (
        <p className="mt-5 max-w-2xl type-lede text-ink-soft in-data-[surface=dark]:text-on-dark-soft">
          {intro}
        </p>
      ) : null}
    </div>
  );
}
