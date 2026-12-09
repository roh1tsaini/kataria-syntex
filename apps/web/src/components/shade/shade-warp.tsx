import type { CSSProperties } from "react";
import { shades } from "@kataria-syntex/shared/shades";
import { YarnSwatch } from "@/components/shade/YarnSwatch";
import { ThreadRule } from "@/components/thread/thread-rule";

/**
 * Every shade on the card as one warp: a thin vertical strand per shade in
 * card order, edge to edge, with the site thread woven across it.
 * Single dyes use the light `yarn-swatch-tint` texture; melanges use the
 * full thread texture. Decorative; the wall below is the working card.
 */
export function ShadeWarp({ className }: { className?: string }) {
  return (
    <div aria-hidden="true" className={className}>
      <div className="relative h-full">
        <ul className="flex h-full">
          {shades.map((shade) => (
            <li key={shade.code} className="relative h-full min-w-0 flex-1">
              {shade.colors ? (
                <YarnSwatch
                  colors={shade.colors}
                  rowHeight={4}
                  seed={shade.code}
                  className="absolute inset-0 rounded-none"
                />
              ) : (
                <span
                  className="absolute inset-0 yarn-swatch yarn-swatch-tint"
                  style={
                    {
                      backgroundColor: shade.hex,
                      "--yarn-row-height": "4px",
                    } as CSSProperties
                  }
                />
              )}
            </li>
          ))}
        </ul>
        <ThreadRule className="absolute inset-x-0 top-1/2 -translate-y-1/2" />
      </div>
    </div>
  );
}
