"use client";

import { Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { documentCopy as text } from "@/content/document-copy";
import {
  ZOOM_MAX,
  ZOOM_MIN,
  percent,
  zoomIn,
  zoomOut,
  type Zoom,
} from "@/lib/document-view";

/** A pressed zoom choice uses the selected-state accent, not a second primary fill. */
const PRESSED =
  "aria-pressed:border-transparent aria-pressed:bg-accent aria-pressed:text-accent-ink";

type ZoomControlProps = {
  /** The scale on screen now, including fit width. */
  scale: number;
  zoom: Zoom;
  onZoom: (next: Zoom) => void;
  /** Toolbar on wide; the options sheet on phone gives every button 44 px. */
  placement: "toolbar" | "sheet";
};

/**
 * On-screen zoom: smaller and larger steps from 50% to 200%, the level read
 * out between them, and Fit width. Browser zoom and pinch zoom are left alone.
 */
export function ZoomControl({
  scale,
  zoom,
  onZoom,
  placement,
}: ZoomControlProps) {
  const ready = scale > 0;
  const level = ready ? percent(scale) : "";
  const fit = zoom === "fit";

  const steps = (
    <div
      role="group"
      aria-label={text.zoom.label}
      className="flex items-center gap-1"
    >
      <Button
        variant="ghost"
        size="icon"
        aria-label={text.zoom.zoomOut}
        disabled={!ready || scale <= ZOOM_MIN + 0.005}
        onClick={() => onZoom(zoomOut(scale))}
      >
        <Minus aria-hidden="true" />
      </Button>
      <output
        aria-live="polite"
        aria-label={`${text.zoom.level} ${level}`}
        className={
          placement === "toolbar"
            ? "w-12 text-center text-meta font-medium text-ink tnum"
            : "min-w-16 flex-1 text-center text-body font-semibold text-ink tnum"
        }
      >
        {level}
      </output>
      <Button
        variant="ghost"
        size="icon"
        aria-label={text.zoom.zoomIn}
        disabled={!ready || scale >= ZOOM_MAX - 0.005}
        onClick={() => onZoom(zoomIn(scale))}
      >
        <Plus aria-hidden="true" />
      </Button>
    </div>
  );

  if (placement === "toolbar") {
    return (
      <div className="flex items-center gap-1">
        {steps}
        <Button
          variant="ghost"
          size="sm"
          className={PRESSED}
          aria-pressed={fit}
          onClick={() => onZoom(fit ? 1 : "fit")}
        >
          {text.zoom.fit}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2 [&>[role=group]]:w-full">
        {steps}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Button
          variant="secondary"
          className={PRESSED}
          aria-pressed={fit}
          onClick={() => onZoom("fit")}
        >
          {text.zoom.fit}
        </Button>
        <Button
          variant="secondary"
          className={PRESSED}
          aria-pressed={zoom === 1}
          onClick={() => onZoom(1)}
        >
          {text.zoom.actual}
        </Button>
      </div>
    </div>
  );
}
