"use client";

import {
  memo,
  useRef,
  type CSSProperties,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { cn } from "@kataria-syntex/shared/cn";
import { type Shade } from "@kataria-syntex/shared/shades";
import { YarnSwatch } from "@/components/shade/YarnSwatch";

/** Breathing room kept above and below the focused tile. */
const FOCUS_GAP = 8;

/**
 * Scrolls the focused tile clear of the sticky header and any fixed bar at
 * the foot of the screen (the shade card's phone selection bar marks itself
 * with `data-shade-bar`). The browser's own focus scrolling ignores both.
 */
function revealTile(tile: HTMLElement) {
  const header = getComputedStyle(document.documentElement).getPropertyValue(
    "--spacing-header",
  );
  const barHeight =
    document.querySelector<HTMLElement>("[data-shade-bar]")?.offsetHeight ?? 0;
  const top = (Number.parseFloat(header) || 0) + FOCUS_GAP;
  const bottom = window.innerHeight - barHeight - FOCUS_GAP;
  const rect = tile.getBoundingClientRect();
  if (rect.bottom > bottom)
    window.scrollBy({ top: Math.min(rect.bottom - bottom, rect.top - top) });
  else if (rect.top < top) window.scrollBy({ top: rect.top - top });
}

/**
 * One wall tile. Single dyes use the light `yarn-swatch-tint` texture (only
 * a background colour inline); melanges use the full thread texture.
 */
const WallTile = memo(function WallTile({
  shade,
  label,
  checked,
  focusable,
  codes,
  onSelect,
  onPreview,
}: {
  shade: Shade;
  label: string;
  checked: boolean;
  focusable: boolean;
  codes: "hover" | "always";
  onSelect: (shade: Shade) => void;
  onPreview?: (shade: Shade | null) => void;
}) {
  const swatch = shade.colors ? (
    <YarnSwatch
      colors={shade.colors}
      rowHeight={5}
      seed={shade.code}
      className="absolute inset-0 rounded-[3px]"
    />
  ) : (
    <span
      aria-hidden="true"
      className="absolute inset-0 rounded-[3px] yarn-swatch yarn-swatch-tint"
      style={
        {
          backgroundColor: shade.hex,
          "--yarn-row-height": "5px",
        } as CSSProperties
      }
    />
  );
  if (codes === "always")
    return (
      <button
        type="button"
        role="radio"
        aria-checked={checked}
        aria-label={label}
        tabIndex={focusable ? 0 : -1}
        data-code={shade.code}
        data-flip-id={shade.code}
        onClick={() => onSelect(shade)}
        onPointerEnter={(event) => {
          if (event.pointerType === "mouse") onPreview?.(shade);
        }}
        className="group/tile relative flex w-full flex-col gap-1.5 rounded-[5px] p-1 text-left outline-offset-1 transition-[scale,background-color] duration-200 ease-out hover:z-10 hover:scale-[1.06] focus-visible:z-10 aria-checked:z-10 aria-checked:bg-[color-mix(in_srgb,currentColor_14%,transparent)] aria-checked:outline-2 aria-checked:outline-current"
      >
        <span className="relative block aspect-[5/4] w-full">{swatch}</span>
        <span
          aria-hidden="true"
          className="font-mono text-[11px] leading-4 opacity-70 transition-opacity duration-200 group-hover/tile:opacity-100 group-aria-checked/tile:opacity-100 sm:text-xs"
        >
          {shade.code}
        </span>
      </button>
    );
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      aria-label={label}
      tabIndex={focusable ? 0 : -1}
      data-code={shade.code}
      data-flip-id={shade.code}
      onClick={() => onSelect(shade)}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") onPreview?.(shade);
      }}
      className="group/tile relative block aspect-[5/4] min-h-11 w-full rounded-[3px] outline-offset-2 transition-[scale] duration-200 ease-out hover:z-10 hover:scale-[1.08] focus-visible:z-10 aria-checked:z-10 aria-checked:outline-2 aria-checked:outline-current"
    >
      {swatch}
      <span
        aria-hidden="true"
        className="absolute bottom-1 left-1 rounded-[2px] bg-dark px-1 font-mono text-[10px] leading-4 text-on-dark opacity-0 transition-opacity duration-200 group-hover/tile:opacity-100 group-focus-visible/tile:opacity-100 group-aria-checked/tile:opacity-100"
      >
        {shade.code}
      </span>
    </button>
  );
});

/**
 * A wall of real shades as one radio group (design.md Section 2.7): Tab
 * enters at the selected tile, arrow keys move by one or by a row, Home and
 * End jump to the ends, and selection follows focus. A mouse pointer
 * previews a shade without selecting it; a tap or click selects. Each tile
 * shows its code on hover, focus or selection. Columns come from
 * `className` grid classes; arrow rows are measured from the layout.
 *
 * Optional, for the shade card page:
 * - `codes="always"` prints each code under its tile, like a printed card.
 * - `wallRef` exposes the grid element (for example to `useFlip`); every
 *   tile carries `data-flip-id`.
 * - When `selected` is not on the wall (nothing picked yet), the first tile
 *   is the tab stop.
 */
export function SwatchWall({
  shades,
  selected,
  onSelect,
  onPreview,
  label,
  tileLabel,
  codes = "hover",
  wallRef,
  className,
}: {
  shades: readonly Shade[];
  selected: string;
  onSelect: (shade: Shade) => void;
  onPreview?: (shade: Shade | null) => void;
  label: string;
  tileLabel: (shade: Shade) => string;
  codes?: "hover" | "always";
  wallRef?: RefObject<HTMLDivElement | null>;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const tabCode = shades.some((shade) => shade.code === selected)
    ? selected
    : shades[0]?.code;

  const columns = () => {
    const tiles = ref.current?.querySelectorAll<HTMLElement>("[data-code]");
    if (!tiles || tiles.length === 0) return 1;
    const firstTop = tiles[0].offsetTop;
    let count = 0;
    for (const tile of tiles) {
      if (tile.offsetTop !== firstTop) break;
      count += 1;
    }
    return Math.max(1, count);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // Move from the focused tile, which is the selected one once a shade
    // is picked, or the first tile while nothing is.
    const target = event.target;
    const from =
      target instanceof HTMLElement && target.dataset.code
        ? target.dataset.code
        : selected;
    const index = shades.findIndex((shade) => shade.code === from);
    const steps: Record<string, number> = {
      ArrowRight: 1,
      ArrowLeft: -1,
      ArrowDown: columns(),
      ArrowUp: -columns(),
    };
    let next: number | null = null;
    if (event.key in steps) next = index + steps[event.key];
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = shades.length - 1;
    if (next === null) return;
    event.preventDefault();
    const shade = shades[Math.min(shades.length - 1, Math.max(0, next))];
    onSelect(shade);
    const tile = ref.current?.querySelector<HTMLElement>(
      `[data-code="${CSS.escape(shade.code)}"]`,
    );
    if (!tile) return;
    // Scroll here rather than at focus, so the sticky header and the phone
    // selection bar are part of the same calculation.
    tile.focus({ preventScroll: true });
    revealTile(tile);
  };

  return (
    // eslint-disable-next-line jsx-a11y/interactive-supports-focus -- roving tabindex: the checked radio inside is the tab stop
    <div
      ref={(node) => {
        ref.current = node;
        if (wallRef) wallRef.current = node;
      }}
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      onPointerLeave={() => onPreview?.(null)}
      className={cn("grid gap-1", className)}
    >
      {shades.map((shade) => (
        <WallTile
          key={shade.code}
          shade={shade}
          label={tileLabel(shade)}
          checked={shade.code === selected}
          focusable={shade.code === tabCode}
          codes={codes}
          onSelect={onSelect}
          onPreview={onPreview}
        />
      ))}
    </div>
  );
}
