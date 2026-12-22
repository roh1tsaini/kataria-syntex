import { memo } from "react";
import {
  DEFAULT_YARN_ROW_HEIGHT,
  yarnSwatchStyle,
} from "@/lib/yarn-swatch-style";
import { cn } from "@/ui/lib/cn";
import "./yarn-swatch.css";

/**
 * A wound-yarn swatch strip from one stored hex color, matching the public
 * shade card texture. The runtime color is recipe data; the shading comes
 * from pure CSS gradients and inline SVG grain, with no canvas, raster assets
 * or animation.
 */
export const YarnSwatch = memo(
  function YarnSwatch({
    hex,
    rowHeight = DEFAULT_YARN_ROW_HEIGHT,
    seed = "yarn",
    className,
  }: {
    hex: string;
    rowHeight?: number;
    /** Stable per-recipe seed for the strand jitter order. */
    seed?: string | number;
    className?: string;
  }) {
    return (
      <span
        aria-hidden="true"
        className={cn("yarn-swatch yarn-swatch-solid", className)}
        style={yarnSwatchStyle(hex, rowHeight, seed)}
      />
    );
  },
  (a, b) =>
    a.hex === b.hex &&
    a.rowHeight === b.rowHeight &&
    a.seed === b.seed &&
    a.className === b.className,
);
