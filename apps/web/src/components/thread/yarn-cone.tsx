import { useId } from "react";
import { cn } from "@kataria-syntex/shared/cn";
import { ThreadAnchor } from "@/components/thread/thread-anchor";
import type { ThreadTones } from "@/components/thread/tones";

const BODY = "M74 52Q100 44 126 52L184 246Q100 268 16 246Z";

/**
 * A precision-wound yarn cone in the thread's own tones, where the home
 * thread ends. Holds the thread's last anchor inside its winding, sits above
 * the thread layer, and fills once ThreadStory reports the strand complete.
 * `anchorClassName` positions that anchor for each layout.
 */
export function YarnCone({
  tones,
  className,
  anchorClassName,
}: {
  tones: ThreadTones;
  className?: string;
  anchorClassName?: string;
}) {
  const id = useId();
  const crossA = `${id}-a`;
  const crossB = `${id}-b`;
  const shade = `${id}-s`;
  return (
    <div className={cn("relative", className)}>
      <ThreadAnchor className={anchorClassName} />
      <svg
        aria-hidden="true"
        focusable="false"
        viewBox="0 0 200 280"
        className="relative z-20 block h-auto w-full overflow-visible"
      >
        <defs>
          <pattern
            id={crossA}
            width="9"
            height="9"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(32)"
          >
            <rect width="9" height="9" fill={tones.mid} />
            <line
              x1="0"
              y1="2"
              x2="9"
              y2="2"
              stroke={tones.deep}
              strokeWidth="2.2"
            />
          </pattern>
          <pattern
            id={crossB}
            width="9"
            height="9"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(-32)"
          >
            <line
              x1="0"
              y1="6"
              x2="9"
              y2="6"
              stroke={tones.light}
              strokeWidth="1.6"
            />
          </pattern>
          <linearGradient id={shade} x1="0" x2="1" y1="0" y2="0">
            <stop offset="0.08" className="ks-cone-dark" />
            <stop offset="0.3" className="ks-cone-light" />
            <stop offset="0.55" className="ks-cone-clear" />
            <stop offset="1" className="ks-cone-dark" />
          </linearGradient>
        </defs>
        {/* Paper tube: base and the tip above the winding. */}
        <ellipse
          cx="100"
          cy="250"
          rx="78"
          ry="14"
          className="fill-surface-sunken stroke-line"
        />
        <path
          d="M88 6H112L120 60H80Z"
          className="fill-surface-sunken stroke-line"
        />
        <ellipse cx="100" cy="6" rx="12" ry="3.5" className="fill-surface" />
        <g className="ks-cone-body">
          <path d={BODY} fill={`url(#${crossA})`} />
          <path d={BODY} fill={`url(#${crossB})`} />
          <path d={BODY} fill={`url(#${shade})`} />
        </g>
      </svg>
    </div>
  );
}
