import { cn } from "@kataria-syntex/shared/cn";
import { StrandPaths } from "@/components/thread/thread-strand";
import { threadTones } from "@/components/thread/tones";
import { shadeColors, threadShade } from "@/content/home-shades";

const tones = threadTones(threadShade ? shadeColors(threadShade) : []);

/** Loose fibres at a cut end: short curls from the tip, offsets in viewBox units. */
const FIBRES = [
  "c2 9 -4 15 -11 19",
  "c4 7 6 15 3 22",
  "c-3 5 -11 7 -17 4",
  "c6 3 12 9 13 17",
  "c-1 8 -7 11 -6 18",
] as const;

function Fray({
  x,
  y,
  flip = false,
}: {
  x: number;
  y: number;
  flip?: boolean;
}) {
  const layers = [tones.light, tones.mid, tones.deep, tones.mid, tones.light];
  return (
    <g
      fill="none"
      strokeLinecap="round"
      transform={
        flip
          ? `translate(${x} ${y}) scale(-1.7 1.7)`
          : `translate(${x} ${y}) scale(1.7)`
      }
    >
      {FIBRES.map((fibre, index) => (
        <path
          key={fibre}
          d={`M0 0${fibre}`}
          stroke={layers[index]}
          strokeWidth={1.4}
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </g>
  );
}

/**
 * The site thread, snapped: two lengths sag from the page edges and stop at
 * frayed ends near the middle. Used on the not-found page. The drawing keeps
 * its shape and crops at the sides on narrow screens. Decorative only.
 */
export function ThreadSnap({ className }: { className?: string }) {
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
        d="M-20 46C200 34 380 62 482 102S562 148 572 166"
      />
      <Fray x={572} y={166} />
      <StrandPaths
        tones={tones}
        d="M1220 30C1010 38 830 72 724 112S642 160 632 176"
      />
      <Fray x={632} y={176} flip />
    </svg>
  );
}
