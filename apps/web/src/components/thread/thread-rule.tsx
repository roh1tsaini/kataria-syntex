import { cn } from "@kataria-syntex/shared/cn";
import { StrandPaths } from "@/components/thread/thread-strand";
import { threadTones } from "@/components/thread/tones";
import { shadeColors, threadShade } from "@/content/home-shades";

const tones = threadTones(threadShade ? shadeColors(threadShade) : []);

/**
 * A short, static run of the site thread: a soft wave across the full width,
 * used under interior page heads and as a divider. Decorative only.
 */
export function ThreadRule({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 1200 24"
      preserveAspectRatio="none"
      className={cn(
        "pointer-events-none h-6 w-full overflow-visible",
        className,
      )}
    >
      <StrandPaths
        tones={tones}
        d="M-10 16C150 4 300 22 460 14S760 2 900 12 1100 20 1210 8"
      />
    </svg>
  );
}
