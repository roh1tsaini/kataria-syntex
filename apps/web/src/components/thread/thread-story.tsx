"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@kataria-syntex/shared/cn";
import {
  buildDepthTable,
  lengthAtDepth,
  smoothPath,
  type DepthTable,
  type Point,
} from "@/components/thread/route";
import { strandLayers } from "@/components/thread/thread-strand";
import type { ThreadTones } from "@/components/thread/tones";

/** Where the drawn tip sits, as a fraction of the viewport height. */
const DRAW_LINE = 0.8;
/** Path sampling step for the depth lookup, in CSS pixels. */
const SAMPLE_STEP = 6;
/** Share of the remaining distance the tip covers each frame. */
const EASE = 0.12;

function isShown(element: Element): boolean {
  return typeof element.checkVisibility === "function"
    ? element.checkVisibility()
    : element.getClientRects().length > 0;
}

/**
 * The home-page thread (design.md Section 2.10). Wraps the story sections
 * and lays one SVG strand over them that passes through every visible
 * `ThreadAnchor` (or `data-thread-anchor` element) in document order.
 *
 * - The strand draws with scroll: one passive scroll listener, throttled to
 *   animation frames, moves `stroke-dashoffset` so the tip follows a line
 *   at 80% of the viewport height, easing across flat runs.
 * - Reduced motion: the routed strand is drawn complete and never animates.
 * - No JavaScript: a straight strand runs down the phone lane instead.
 * - `pointer-events: none` throughout; the route is rebuilt on resize and
 *   once fonts load. Sets `data-thread-done` when the strand is fully drawn,
 *   which the closing cone uses to fill.
 */
export function ThreadStory({
  tones,
  className,
  children,
}: {
  tones: ThreadTones;
  className?: string;
  children: ReactNode;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const pathsRef = useRef<Array<SVGPathElement | null>>([]);

  useEffect(() => {
    const root = rootRef.current;
    const svg = svgRef.current;
    const paths = pathsRef.current.filter(
      (path): path is SVGPathElement => path !== null,
    );
    const probe = paths[0];
    if (!root || !svg || !probe) return;

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    let table: DepthTable | null = null;
    let total = 0;
    let drawn = 0;
    let top = 0;
    let frame = 0;
    let layoutFrame = 0;
    let done: boolean | null = null;

    const setDone = (value: boolean) => {
      if (value === done) return;
      done = value;
      root.dataset.threadDone = String(value);
    };

    const paint = () => {
      const offset = String(Math.max(0, total - drawn));
      for (const path of paths) path.style.strokeDashoffset = offset;
      setDone(drawn >= total - 1);
    };

    const tick = () => {
      frame = 0;
      if (!table) return;
      const atBottom =
        window.scrollY + window.innerHeight >=
        document.documentElement.scrollHeight - 2;
      const target =
        reduce.matches || atBottom
          ? total
          : lengthAtDepth(
              table,
              window.scrollY + window.innerHeight * DRAW_LINE - top,
            );
      if (reduce.matches) {
        drawn = target;
      } else {
        drawn += (target - drawn) * EASE;
        if (Math.abs(target - drawn) < 0.5) drawn = target;
      }
      paint();
      if (drawn !== target) frame = requestAnimationFrame(tick);
    };

    const request = () => {
      if (!frame) frame = requestAnimationFrame(tick);
    };

    const layout = () => {
      layoutFrame = 0;
      const box = root.getBoundingClientRect();
      top = box.top + window.scrollY;
      const points: Point[] = [];
      root.querySelectorAll("[data-thread-anchor]").forEach((anchor) => {
        if (!isShown(anchor)) return;
        const rect = anchor.getBoundingClientRect();
        points.push({
          x: rect.left + rect.width / 2 - box.left,
          y: rect.top + rect.height / 2 - box.top,
        });
      });
      if (points.length < 2) {
        delete root.dataset.thread;
        table = null;
        return;
      }
      const d = smoothPath(points);
      svg.setAttribute("viewBox", `0 0 ${box.width} ${box.height}`);
      for (const path of paths) path.setAttribute("d", d);
      const length = probe.getTotalLength();
      const samples: Array<{ length: number; y: number }> = [];
      for (let at = 0; at < length; at += SAMPLE_STEP)
        samples.push({ length: at, y: probe.getPointAtLength(at).y });
      samples.push({ length, y: probe.getPointAtLength(length).y });
      table = buildDepthTable(samples);
      // Keep the drawn share steady when the route changes length.
      drawn = total > 0 ? (drawn / total) * length : 0;
      total = length;
      const dash = `${length} ${length}`;
      for (const path of paths) path.style.strokeDasharray = dash;
      paint();
      root.dataset.thread = "ready";
      request();
    };

    const scheduleLayout = () => {
      if (!layoutFrame) layoutFrame = requestAnimationFrame(layout);
    };

    layout();
    const resize = new ResizeObserver(scheduleLayout);
    resize.observe(root);
    window.addEventListener("scroll", request, { passive: true });
    window.addEventListener("resize", request, { passive: true });
    reduce.addEventListener("change", request);
    let alive = true;
    void document.fonts?.ready.then(() => {
      if (alive) scheduleLayout();
    });

    return () => {
      alive = false;
      cancelAnimationFrame(frame);
      cancelAnimationFrame(layoutFrame);
      resize.disconnect();
      window.removeEventListener("scroll", request);
      window.removeEventListener("resize", request);
      reduce.removeEventListener("change", request);
    };
  }, []);

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      {children}
      <svg
        ref={svgRef}
        aria-hidden="true"
        focusable="false"
        className="ks-thread"
      >
        {/* 14px matches --thread-lane, the phone lane (globals.css). */}
        <line
          className="ks-thread-fallback"
          x1="14"
          x2="14"
          y1="0"
          y2="100%"
          stroke={tones.mid}
          strokeWidth={4}
          strokeLinecap="round"
        />
        <g
          className="ks-thread-route"
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {strandLayers(tones).map((layer, index) => (
            <path
              key={layer.width}
              ref={(node) => {
                pathsRef.current[index] = node;
              }}
              stroke={layer.stroke}
              strokeWidth={layer.width}
              transform={layer.shift}
            />
          ))}
        </g>
      </svg>
    </div>
  );
}
