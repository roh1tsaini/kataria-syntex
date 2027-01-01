import { memo } from "react";
import { yarnSwatchStyle } from "@/lib/yarn-swatch-style";
import { cn } from "@/ui/lib/cn";
import "./yarn-swatch.css";

/** A strip of wound yarn in one saved color. Its size comes from its place. */
export const YarnSwatch = memo(function YarnSwatch({
  hex,
  rowHeight,
  className,
}: {
  hex: string;
  /** Height of one strand, in pixels. */
  rowHeight?: number;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn("yarn-swatch yarn-swatch-solid", className)}
      style={yarnSwatchStyle(hex, rowHeight)}
    />
  );
});
