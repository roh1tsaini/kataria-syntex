"use client";

import { useRef, useState, type ComponentProps } from "react";
import { cn } from "@kataria-syntex/shared/cn";
import { useInViewOnce } from "@/lib/use-in-view-once";

/**
 * Fade and 14px rise on the cinema curve, once, when the block enters the
 * viewport (design.md Section 4). Content stays visible without JavaScript;
 * reduced motion collapses the rise to a short fade in globals.css.
 * Stagger siblings with `delay` (60 to 80ms steps, at most 5 siblings).
 */
export function Reveal({
  delay = 0,
  className,
  style,
  ...props
}: ComponentProps<"div"> & { delay?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);

  useInViewOnce(ref, () => setShown(true), {
    threshold: 0.12,
    rootMargin: "0px 0px -8% 0px",
  });

  return (
    <div
      ref={ref}
      data-shown={shown}
      className={cn("ks-reveal", className)}
      style={delay ? { transitionDelay: `${delay}ms`, ...style } : style}
      {...props}
    />
  );
}
