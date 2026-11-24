import type { SVGProps } from "react";
import type { ThreadTones } from "@/components/thread/tones";

/**
 * The thread's look, shared by the scrolling thread and static rules: a
 * deep outer ply, a mid core and a light hairline set slightly off-centre,
 * so the strand reads as twisted yarn without blur or glow.
 */
export const strandLayers = (tones: ThreadTones) =>
  [
    { stroke: tones.deep, width: 5.5, shift: "translate(0.4 0.6)" },
    { stroke: tones.mid, width: 3.4, shift: "translate(-0.3 -0.4)" },
    { stroke: tones.light, width: 1.3, shift: "translate(-1.1 -1.3)" },
  ] as const;

/** One static strand along `d`. */
export function StrandPaths({
  d,
  tones,
  ...props
}: { d: string; tones: ThreadTones } & SVGProps<SVGGElement>) {
  return (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round" {...props}>
      {strandLayers(tones).map((layer) => (
        <path
          key={layer.width}
          d={d}
          stroke={layer.stroke}
          strokeWidth={layer.width}
          transform={layer.shift}
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </g>
  );
}
