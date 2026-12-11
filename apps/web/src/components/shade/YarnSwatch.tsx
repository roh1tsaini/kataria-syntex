import { memo } from "react";
import { yarnBackground } from "@/components/shade/woven";
import { cn } from "@kataria-syntex/shared/cn";

/**
 * A wound-yarn swatch: the texture plus the physical wrap, with rounded
 * corners, a light catch along the top strands, and press-shadow falling
 * into the sides and bottom edge, so the band reads as raised yarn on a
 * card rather than a colored box.
 */
export const YarnSwatch = memo(
  function YarnSwatch({
    colors,
    rowHeight,
    seed,
    className,
  }: {
    colors: string[];
    rowHeight: number;
    /** Stable per-shade seed (e.g. the shade code) for melange threads. */
    seed: string | number;
    className?: string;
  }) {
    return (
      <span
        aria-hidden="true"
        className={cn(
          "block rounded-chip yarn-swatch",
          colors.length > 1 ? "yarn-swatch-melange" : "yarn-swatch-solid",
          className,
        )}
        style={yarnBackground(colors, rowHeight, seed)}
      />
    );
  },
  (a, b) =>
    a.rowHeight === b.rowHeight &&
    a.seed === b.seed &&
    a.className === b.className &&
    a.colors.length === b.colors.length &&
    a.colors.every((color, index) => color === b.colors[index]),
);
