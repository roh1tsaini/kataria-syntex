import {
  useEffectEvent,
  useLayoutEffect,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from "react";
import { PanelLeft, PanelRight, X } from "lucide-react";
import type { CalculatorSide } from "@/store/calculator-dock";
import { useShell } from "@/store/shell";
import { createLayoutFrame } from "@/ui/lib/layout-frame";
import { CalculatorSurface } from "./calculator-surface";
import { noDragStyle } from "./title-bar";
import { Button } from "./ui/button";
import { useTooltip } from "./ui/tooltip";
import "./calculator-dock.css";

function CalculatorBarActions({
  side,
  onMoveSide,
  onClose,
}: {
  side: CalculatorSide;
  onMoveSide: () => void;
  onClose: () => void;
}) {
  const label = side === "left" ? "Move to right side" : "Move to left side";
  const tooltip = useTooltip(label);
  const closeTooltip = useTooltip("Close calculator");
  return (
    <div className="calculator-bar-actions">
      <Button
        variant="ghost"
        size="icon-sm"
        shape="control"
        aria-label={label}
        {...tooltip}
        onClick={onMoveSide}
      >
        {side === "left" ? (
          <PanelRight aria-hidden />
        ) : (
          <PanelLeft aria-hidden />
        )}
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        shape="control"
        aria-label="Close calculator"
        {...closeTooltip}
        onClick={onClose}
      >
        <X aria-hidden />
      </Button>
    </div>
  );
}

/**
 * Calculator attached to the left or right side of the wide shell. The page
 * moves over so nothing is ever covered while a figure is worked out, and it
 * stays open through page changes.
 */
export function CalculatorDock({
  ref,
  side,
  hasTopbar,
  open,
  onMoveSide,
  onClose,
  shouldKeepJoined,
}: {
  ref: RefObject<HTMLElement | null>;
  side: CalculatorSide;
  hasTopbar: boolean;
  open: boolean;
  onMoveSide: () => void;
  onClose: () => void;
  shouldKeepJoined: () => boolean;
}) {
  const close = useEffectEvent(onClose);
  const setJoined = useShell((state) => state.setCalculatorJoined);

  // Said by the column itself, so the sidebar closes in the frame the column
  // starts to open and never ahead of a chunk that is still loading. A side
  // swap keeps the calculator open, so it skips the leaving cleanup.
  useLayoutEffect(() => {
    if (!open) return;
    setJoined(true);
    return () => {
      if (!shouldKeepJoined()) setJoined(false);
    };
  }, [open, setJoined, shouldKeepJoined]);

  // On the right side with a top bar, follow the bar's real bottom edge so
  // work tabs, drag regions and caption controls keep their full width.
  // Dependent on side/hasTopbar rather than open so closing keeps the same
  // top edge until the exit transition finishes.
  useLayoutEffect(() => {
    if (side !== "right" || !hasTopbar) return;
    const dock = ref.current;
    const body = dock?.closest<HTMLElement>(".shell-body");
    const bar = body?.querySelector<HTMLElement>(
      ".app-shell-col > .shell-topbar",
    );
    if (!dock || !body || !bar) return;
    const write = () => {
      const top = Math.max(
        0,
        Math.round(
          bar.getBoundingClientRect().bottom - body.getBoundingClientRect().top,
        ),
      );
      dock.style.setProperty("--calculator-dock-top", `${top}px`);
    };
    write();
    const frame = createLayoutFrame(write);
    const resize = new ResizeObserver(frame.schedule);
    resize.observe(bar);
    return () => {
      resize.disconnect();
      frame.cancel();
      dock.style.removeProperty("--calculator-dock-top");
    };
  }, [side, hasTopbar, ref]);

  useLayoutEffect(() => {
    const dock = ref.current;
    if (!open || !dock) return;
    // Also after a side change: the column takes focus rather than the button
    // that moved it, so Enter still means equals.
    dock.focus({ preventScroll: true });
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    dock.addEventListener("keydown", closeOnEscape);
    return () => dock.removeEventListener("keydown", closeOnEscape);
  }, [open, ref]);

  // A click on a figure or on blank space keeps typing on the keypad.
  function keepFocus(event: ReactMouseEvent<HTMLElement>) {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest("button")) return;
    event.currentTarget.focus({ preventScroll: true });
  }

  return (
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- The handler only moves focus to this column; every action inside keeps its own keyboard support.
    <section
      ref={ref}
      className="calculator-dock"
      style={noDragStyle}
      aria-label="Calculator"
      tabIndex={-1}
      inert={!open}
      data-calculator-scope="docked"
      data-side={side}
      data-topbar={hasTopbar ? "true" : undefined}
      onClick={keepFocus}
    >
      <div className="calculator-dock-body">
        <header className="calculator-bar">
          <h2 className="calculator-bar-title">Calculator</h2>
          <CalculatorBarActions
            side={side}
            onMoveSide={onMoveSide}
            onClose={onClose}
          />
        </header>
        <CalculatorSurface />
      </div>
    </section>
  );
}
