import { cn } from "@kataria-syntex/shared/cn";

/**
 * An invisible point the home thread passes through. ThreadStory joins all
 * visible anchors in document order, so place them with responsive classes
 * (for example `absolute lane-start top-0 lg:hidden`). Anchors hidden with
 * `display: none` at a width are skipped at that width.
 */
export function ThreadAnchor({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      data-thread-anchor=""
      className={cn("pointer-events-none absolute block size-0", className)}
    />
  );
}
