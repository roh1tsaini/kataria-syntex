import { cn } from "@kataria-syntex/shared/cn";

/**
 * A bead on the home thread that marks an ordered step. It is the anchor
 * itself, so the thread passes through its centre, and it sits above the
 * thread layer. The step number is decorative; the list carries order.
 */
export function ThreadBead({
  number,
  className,
}: {
  number: number;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      data-thread-anchor=""
      className={cn(
        "relative z-20 inline-flex size-8 items-center justify-center rounded-full border-2 border-ink bg-bg font-mono text-sm font-medium text-ink lg:size-12 lg:text-base",
        className,
      )}
    >
      {number}
    </span>
  );
}
