"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { cn } from "@kataria-syntex/shared/cn";

export type SegmentedOption<T extends string> = {
  id: T;
  label: string;
  /** Shown beside the label, or alone with `iconOnly`. */
  icon?: ReactNode;
};

/** Reads one motion token from globals.css at call time. */
function motionTiming() {
  const style = getComputedStyle(document.documentElement);
  const duration = Number.parseFloat(
    style.getPropertyValue("--duration-enter"),
  );
  const easing = style.getPropertyValue("--docs-ease-out").trim();
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return {
    duration: reduced || !Number.isFinite(duration) ? 0 : duration,
    easing: easing || "ease-out",
  };
}

/**
 * Two or three choices on one row, styled like the business app's segmented
 * choice: a capsule track on `surface-muted` and a raised pill that slides to
 * the picked segment on the shared enter timing (180 ms). Only a pick made in
 * this control slides; outside changes and resizes move the pill at once.
 *
 * Full width on phone; pass `className="w-auto"` to size to the labels.
 */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
  size = "md",
  iconOnly = false,
}: {
  label: string;
  value: T;
  options: SegmentedOption<T>[];
  onChange: (next: T) => void;
  className?: string;
  size?: "md" | "sm";
  iconOnly?: boolean;
}) {
  const track = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  const slide = useRef(false);
  const motion = useRef<Animation | null>(null);

  useLayoutEffect(() => {
    const group = track.current;
    const indicator = pill.current;
    if (!group || !indicator) return;

    const place = (animate: boolean) => {
      const active = group.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (!active) return;
      const ready = group.dataset.indicator === "ready";
      // Start from where the pill is drawn now, even mid-slide.
      const from = indicator.getBoundingClientRect();
      const origin = group.getBoundingClientRect();
      const x = active.offsetLeft;
      const width = active.offsetWidth;
      motion.current?.cancel();
      motion.current = null;
      indicator.style.transform = `translateX(${x}px)`;
      indicator.style.width = `${width}px`;
      group.dataset.indicator = "ready";
      if (!animate || !ready || typeof indicator.animate !== "function") {
        return;
      }
      const startX = from.left - origin.left;
      if (Math.abs(startX - x) < 1 && Math.abs(from.width - width) < 1) {
        return;
      }
      const timing = motionTiming();
      if (timing.duration === 0) return;
      motion.current = indicator.animate(
        [
          { transform: `translateX(${startX}px)`, width: `${from.width}px` },
          { transform: `translateX(${x}px)`, width: `${width}px` },
        ],
        timing,
      );
    };

    place(slide.current);
    slide.current = false;

    // Font loading, text size and viewport changes move the pill without motion.
    const observer = new ResizeObserver(() => place(false));
    observer.observe(group);
    for (const item of group.querySelectorAll(".docs-segment")) {
      observer.observe(item);
    }
    return () => observer.disconnect();
  }, [value, options.length]);

  const height = size === "sm" ? "h-(--control-h-sm)" : "h-(--control-h)";

  return (
    <div
      ref={track}
      role="group"
      aria-label={label}
      data-indicator="pending"
      // `cn` lets a caller's width (`w-auto`) replace the default `w-full`.
      // The track carries no text size, so tailwind-merge has nothing to
      // confuse here; the item classes below are joined by hand.
      className={cn(
        "relative isolate inline-flex w-full max-w-full items-stretch rounded-segment bg-surface-muted px-1 outline-1 -outline-offset-1 outline-line outline-solid",
        className,
      )}
    >
      <span ref={pill} aria-hidden="true" className="docs-segment-indicator" />
      {options.map((option) => {
        const pressed = option.id === value;
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={pressed}
            aria-label={iconOnly ? option.label : undefined}
            title={iconOnly ? option.label : undefined}
            onClick={() => {
              if (pressed) return;
              slide.current = true;
              onChange(option.id);
            }}
            className={[
              "docs-segment relative z-10 inline-flex min-w-0 items-center justify-center gap-2 rounded-segment text-body font-medium whitespace-nowrap select-none [&_svg]:size-4 [&_svg]:shrink-0",
              height,
              iconOnly
                ? `w-10 flex-none px-0 ${size === "sm" ? "md:w-8" : "md:w-9"}`
                : "flex-1 px-3 md:flex-none",
              pressed ? "text-ink" : "text-ink-soft hover:text-ink",
            ].join(" ")}
          >
            {option.icon}
            {iconOnly ? null : option.label}
          </button>
        );
      })}
    </div>
  );
}
