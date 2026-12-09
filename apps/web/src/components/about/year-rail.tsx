import type { CSSProperties } from "react";
import { cn } from "@kataria-syntex/shared/cn";
import { YarnSwatch } from "@/components/shade/YarnSwatch";
import { ThreadAnchor } from "@/components/thread/thread-anchor";
import { shadeColors } from "@/content/home-shades";
import { yearShades } from "@/content/story-shades";

/** Relative hank length for a year: a slow wave, so the fringe reads as hand hung. */
const lengthAt = (index: number) =>
  0.56 + 0.2 * (0.5 + 0.5 * Math.sin(index * 0.85)) + 0.06 * (index % 3);

/**
 * The about page rail: one hank of a real shade for every year in the
 * trade, hung on an ink rail from the first year to this one. This year's
 * hank is the site thread's own shade and holds the thread's first anchors,
 * so the about thread runs on from it. The hanks are decorative; the
 * figure caption and year labels carry the meaning.
 */
export function YearRail({
  from,
  to,
  caption,
  className,
}: {
  from: number;
  to: number;
  caption: string;
  className?: string;
}) {
  const count = Math.max(1, to - from + 1);
  const hanks = yearShades(count);
  return (
    <figure
      className={cn(
        "[--rail-max:clamp(9rem,26vw,22rem)] [--rail-gap:clamp(2px,0.45vw,8px)]",
        className,
      )}
    >
      <p className="mb-3 flex justify-between font-mono text-sm tnum">
        <span>{from}</span>
        <span>{to}</span>
      </p>
      <div aria-hidden="true">
        <div className="relative z-30 h-2 rounded-full bg-ink lg:h-2.5" />
        <ul className="-mt-1 flex gap-(--rail-gap) px-1">
          {hanks.map((shade, index) => {
            const last = index === hanks.length - 1;
            const length = last ? 1 : lengthAt(index);
            return (
              <li
                key={`${from + index}-${shade.code}`}
                className="relative min-w-0 flex-1"
                style={{ height: `calc(var(--rail-max) * ${length})` }}
              >
                <span
                  className="ks-hang relative z-20 -mt-2 block h-[calc(100%+0.5rem)] w-full"
                  style={{ animationDelay: `${80 + index * 28}ms` }}
                >
                  {shade.colors ? (
                    <YarnSwatch
                      colors={shadeColors(shade)}
                      rowHeight={6}
                      seed={shade.code}
                      className="size-full rounded-t-[2px] rounded-b-full"
                    />
                  ) : (
                    <span
                      className="block size-full rounded-t-[2px] rounded-b-full yarn-swatch yarn-swatch-tint"
                      style={
                        {
                          backgroundColor: shade.hex,
                          "--yarn-row-height": "5px",
                        } as CSSProperties
                      }
                    />
                  )}
                </span>
                {last ? (
                  <>
                    <ThreadAnchor className="bottom-[12%] left-1/2" />
                    <ThreadAnchor className="-bottom-10 left-1/2 lg:-bottom-16" />
                  </>
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>
      <figcaption className="mt-6 max-w-[calc(100%-6rem)] text-sm text-pretty text-ink-soft">
        {caption}
      </figcaption>
    </figure>
  );
}
