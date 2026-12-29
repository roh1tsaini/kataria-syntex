import {
  useEffectEvent,
  useLayoutEffect,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from "react";
import { PanelLeft, PictureInPicture2, X } from "lucide-react";
import { useShell } from "@/store/shell";
import { CalculatorSurface } from "./calculator-surface";
import { noDragStyle } from "./title-bar";
import { Button } from "./ui/button";
import { useTooltip } from "./ui/tooltip";
import "./calculator-dock.css";

/** The same two buttons end the bar in both wide hosts. */
export function CalculatorBarActions({
  onAttach,
  onDetach,
  onClose,
}: {
  onAttach?: () => void;
  onDetach?: () => void;
  onClose: () => void;
}) {
  const move = onDetach ?? onAttach;
  const label = onDetach ? "Detach calculator" : "Attach to sidebar";
  const tooltip = useTooltip(label);
  const closeTooltip = useTooltip("Close calculator");
  return (
    <div className="calculator-bar-actions">
      {move && (
        <Button
          variant="ghost"
          size="icon-sm"
          shape="control"
          aria-label={label}
          {...tooltip}
          onClick={move}
        >
          {onDetach ? (
            <PictureInPicture2 aria-hidden />
          ) : (
            <PanelLeft aria-hidden />
          )}
        </Button>
      )}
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
 * Calculator, joined to the wide sidebar. The sidebar grows by this column and
 * the page moves across, so nothing is ever covered while a figure is worked
 * out. It stays through page changes.
 */
export function CalculatorDock({
  ref,
  open,
  onDetach,
  onClose,
}: {
  ref: RefObject<HTMLElement | null>;
  open: boolean;
  onDetach: () => void;
  onClose: () => void;
}) {
  const close = useEffectEvent(onClose);
  const setJoined = useShell((state) => state.setCalculatorJoined);

  // Said by the column itself, so the sidebar closes in the frame the column
  // starts to open and never ahead of a chunk that is still loading.
  useLayoutEffect(() => {
    if (!open) return;
    setJoined(true);
    return () => setJoined(false);
  }, [open, setJoined]);

  useLayoutEffect(() => {
    const dock = ref.current;
    if (!open || !dock) return;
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
      onClick={keepFocus}
    >
      <div className="calculator-dock-body">
        <header className="calculator-bar">
          <h2 className="calculator-bar-title">Calculator</h2>
          <CalculatorBarActions onDetach={onDetach} onClose={onClose} />
        </header>
        <CalculatorSurface />
      </div>
    </section>
  );
}
