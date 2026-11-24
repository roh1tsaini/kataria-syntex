import type { CSSProperties } from "react";
import { YarnSwatch } from "@/components/shade/YarnSwatch";
import { ThreadAnchor } from "@/components/thread/thread-anchor";
import { heroHanks, shadeColors, threadShade } from "@/content/home-shades";

/** Relative hank lengths, left to right; the thread's hank is the longest. */
const LENGTHS = [0.78, 0.92, 0.7, 0.84, 1, 0.74, 0.88, 0.8];

/**
 * Hero artwork: real shades wound on long cards, hanging from a rail like
 * hanks in a dye house. The row runs past the right edge on wide screens
 * (the hero clips it). The home thread starts inside the 102DL hank and
 * drops from its foot. Decorative; the shade codes are on the shade card.
 */
export function HankRail() {
  return (
    <div
      aria-hidden="true"
      className="relative [--hank-max:clamp(13.5rem,38vw,35rem)] [--hank-w:clamp(2.25rem,5.4vw,5.25rem)]"
    >
      <div className="relative z-30 h-2.5 w-[calc(100%+50vw)] rounded-full bg-ink" />
      <ul className="-mt-1 flex gap-[clamp(0.375rem,0.8vw,0.75rem)] pl-2">
        {heroHanks.map((shade, index) => {
          const length = LENGTHS[index % LENGTHS.length];
          const isThread = shade.code === threadShade?.code;
          return (
            <li
              key={shade.code}
              className="relative shrink-0"
              style={
                {
                  width: "var(--hank-w)",
                  height: `calc(var(--hank-max) * ${length})`,
                } as CSSProperties
              }
            >
              <span
                className="ks-hang relative z-20 -mt-3 block h-[calc(100%+0.75rem)] w-full"
                style={{ animationDelay: `${120 + index * 60}ms` }}
              >
                <YarnSwatch
                  colors={shadeColors(shade)}
                  rowHeight={9}
                  seed={shade.code}
                  className="size-full rounded-t-[3px] rounded-b-[calc(var(--hank-w)/2)]"
                />
                <span className="absolute top-4 left-1/2 -translate-x-1/2 rounded-[3px] bg-surface px-1 py-0.5 font-mono text-[10px] leading-none text-ink sm:text-[11px]">
                  {shade.code}
                </span>
              </span>
              {isThread ? (
                <>
                  <ThreadAnchor className="bottom-[calc(var(--hank-w)/3)] left-1/2" />
                  <ThreadAnchor className="-bottom-12 left-1/2 lg:-bottom-20" />
                </>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
