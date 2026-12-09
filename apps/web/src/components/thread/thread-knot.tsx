import { cn } from "@kataria-syntex/shared/cn";
import { StrandPaths } from "@/components/thread/thread-strand";
import { threadTones } from "@/components/thread/tones";
import { shadeColors, threadShade } from "@/content/home-shades";

const tones = threadTones(threadShade ? shadeColors(threadShade) : []);

/**
 * The site thread caught in a tangle: it runs in from one edge, loops over
 * itself near the middle and runs out the other side. Used on the route
 * error screens. Keeps its shape and crops at the sides on narrow screens.
 * Decorative only.
 */
export function ThreadKnot({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 1200 200"
      preserveAspectRatio="xMidYMid slice"
      className={cn(
        "pointer-events-none block aspect-[6/1] min-h-36 w-full",
        className,
      )}
    >
      <StrandPaths
        tones={tones}
        d="M-20 118C170 108 350 128 462 110C536 98 552 46 608 46C672 46 680 134 616 146C556 156 528 92 582 72C640 50 710 88 690 132C674 168 600 164 586 124C572 86 640 52 700 70C742 82 716 138 664 140C618 142 610 96 650 92C700 86 760 110 820 106C930 98 1060 86 1220 92"
      />
    </svg>
  );
}
