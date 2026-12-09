import type { CSSProperties } from "react";
import { cn } from "@kataria-syntex/shared/cn";
import { type Shade } from "@kataria-syntex/shared/shades";
import { YarnSwatch } from "@/components/shade/YarnSwatch";
import { shadeColors } from "@/content/home-shades";

/** Relative hank lengths, left to right, as on the home hero rail. */
const LENGTHS = [0.82, 1, 0.74, 0.9, 0.78, 0.96, 0.7, 0.88, 0.8, 0.93, 0.76];

/**
 * Real shades hung as hanks from a short rail: the home hero rail in
 * miniature. Decorative; the caption or a nearby link carries the meaning.
 * Size it with `--hank-w` (hank width) and `--hank-h` (longest hank) in
 * `className`. The rail takes `currentColor`.
 */
export function HankStrip({
  shades,
  className,
}: {
  shades: readonly Shade[];
  className?: string;
}) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "[--hank-h:clamp(4.5rem,12vw,7rem)] [--hank-w:clamp(1.5rem,4vw,2.25rem)]",
        className,
      )}
    >
      <div className="relative z-10 h-1.5 rounded-full bg-current" />
      <ul className="-mt-1 flex gap-[calc(var(--hank-w)/5)] pl-1">
        {shades.map((shade, index) => (
          <li
            key={shade.code}
            className="w-(--hank-w) shrink-0"
            style={
              {
                height: `calc(var(--hank-h) * ${LENGTHS[index % LENGTHS.length]})`,
              } as CSSProperties
            }
          >
            <YarnSwatch
              colors={shadeColors(shade)}
              rowHeight={6}
              seed={shade.code}
              className="size-full rounded-t-[2px] rounded-b-[calc(var(--hank-w)/2)]"
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
