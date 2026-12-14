import {
  createContext,
  useContext,
  useRef,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Ref,
} from "react";
import { Check } from "lucide-react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";

import { BackButton, CloseButton } from "@/ui/components/icon-button";
import { LoadingButton } from "@/ui/components/loading-button";
import { useTooltip } from "@/ui/components/ui/tooltip";
import { useWideLayout } from "@/ui/hooks/use-form-factor";
import { getMotionTiming, reducedMotionList } from "@/ui/lib/motion";
import { cn } from "@/ui/lib/cn";

/**
 * The old bottom button's job, moved into the top bar. A `form` keeps the
 * Tick a real submit button, so validation and Enter still run the form.
 */
export type SheetTopBarAction = {
  /** The footer button's label: the circle's accessible name and tooltip. */
  label: string;
  onClick?: () => void;
  form?: string;
  /** Shows the app spinner inside the circle while the action runs. */
  loading?: boolean;
  disabled?: boolean;
  /** Filled destructive for a final destructive confirmation. */
  variant?: "default" | "destructive-solid";
};

/**
 * Asks the popup around a top bar to close, so a downward drag on the bar
 * puts the island away the same way its X does. A form island provides this;
 * a field action sheet keeps its own X and scrim tap, so it simply does not.
 */
export const SheetDismissContext = createContext<(() => void) | null>(null);

/** A downward drag past this puts the island away, as does a fast flick. */
const DRAG_DISMISS_PX = 80;

/** A flick this fast (CSS px per ms) dismisses from a much shorter travel. */
const DRAG_FLICK_VELOCITY = 0.55;

/** Below this the gesture is a tap on the bar, never a drag. */
const DRAG_MIN_PX = 12;

/** The popup a top bar belongs to: the one surface the drag moves. */
const SHEET_POPUP_SELECTOR =
  '[data-slot="dialog-content"], [data-slot="field-action-sheet-content"]';

/**
 * Pinned top bar of a phone popup: circular X, one-line title, circular Tick.
 * Phone popups keep their actions here instead of a bottom footer, so the
 * buttons never sit under the soft keyboard or the thumb holding the phone.
 * Wide layouts keep their own header and footer and do not render this.
 *
 * The bar spans its island edge to edge with a `--border` hairline under it
 * and stays put while the fields scroll. On a phone it also carries the
 * grabber and the one drag band: dragging the bar follows the finger one to
 * one and springs back on the surface curve, and only the bar takes the
 * gesture, so the body under it still scrolls normally.
 */
const TITLE_CLASS =
  "sheet-top-bar-title font-heading text-(length:--text-title) leading-(--leading-heading) font-semibold tracking-(--tracking-section)";

type DragState = {
  pointerId: number;
  startY: number;
  startTime: number;
  dy: number;
  popup: HTMLElement | null;
  moved: boolean;
};

export function SheetTopBar({
  title,
  titleId,
  titleRef,
  back,
  action,
  hint,
  className,
}: {
  /** The popup title; one line, cut with an ellipsis when it is long. */
  title: string;
  /**
   * Names the island from this heading instead of the dialog's own title. A
   * nested choice inside a form island passes this, so the plain heading
   * never replaces the form's title.
   */
  titleId?: string;
  /** Receives focus when the popup opens instead of its first field. */
  titleRef?: Ref<HTMLHeadingElement>;
  /**
   * The circle on the left: a dismiss cross, or a back chevron that leaves a
   * nested choice and returns to the sheet that opened it.
   */
  back?: {
    label: string;
    onClick: () => void;
    disabled?: boolean;
    /** A chevron instead of the cross, for one step back. */
    chevron?: boolean;
  };
  action?: SheetTopBarAction;
  /** A short line under the title, such as the sheet's current value. */
  hint?: ReactNode;
  className?: string;
}) {
  const dismiss = useContext(SheetDismissContext);
  const wide = useWideLayout();
  const drag = useRef<DragState | null>(null);
  // The Tick's label doubles as the accessible name and the styled tooltip,
  // so no native `title` is set beside it.
  const actionTooltip = useTooltip(action?.label);

  const clearDrag = () => {
    const state = drag.current;
    drag.current = null;
    if (!state) return;
    const { popup } = state;
    if (!popup) return;
    popup.style.removeProperty("transform");
    popup.style.removeProperty("will-change");
    delete popup.dataset.sheetDragging;
  };

  const finishDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state || state.pointerId !== event.pointerId) return;
    const { dy, moved, startTime, popup } = state;
    const elapsed = Math.max(1, Date.now() - startTime);
    const velocity = dy / elapsed;
    const dismissible =
      dismiss !== null &&
      moved &&
      popup !== null &&
      dy > DRAG_MIN_PX &&
      (dy > DRAG_DISMISS_PX || velocity > DRAG_FLICK_VELOCITY);
    const clearance = popup?.getBoundingClientRect().height ?? 0;
    // Clearing the inline transform hands the popup back to its own
    // `transform` transition, which runs on the surface curve, so a released
    // drag springs back as one continuous movement from the finger.
    clearDrag();
    if (!dismissible || !popup) return;
    // A dismissal leaves from where the finger did: the island clears the
    // viewport on the sheet's exit step while its own opacity exit runs
    // underneath, and the close part then takes the usual route out.
    const timing = getMotionTiming("sheet");
    if (timing.duration > 0) {
      popup.animate(
        [
          { transform: `translate3d(0, ${dy}px, 0)` },
          { transform: `translate3d(0, ${clearance}px, 0)` },
        ],
        { duration: timing.duration, easing: timing.easing, fill: "forwards" },
      );
    }
    dismiss?.();
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    // A drag starts on the bar itself, never on one of its circles, and it
    // never competes with a mouse: a pointer that can hover dismisses with
    // the X and the scrim it already has. Only a phone island has somewhere
    // to travel to, so a wide centered dialog keeps its bar inert.
    if (event.pointerType === "mouse" || wide) return;
    if (event.target instanceof Element && event.target.closest("button, a")) {
      return;
    }
    if (reducedMotionList()?.matches) return;
    const popup =
      event.currentTarget.closest<HTMLElement>(SHEET_POPUP_SELECTOR);
    if (!popup) return;
    drag.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startTime: Date.now(),
      dy: 0,
      popup,
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state || state.pointerId !== event.pointerId) return;
    // A downward drag is the only direction: past the start the island sits
    // back on its resting place, so a finger that comes back up brings it
    // with it instead of leaving it stranded lower down.
    const dy = Math.max(0, event.clientY - state.startY);
    state.dy = dy;
    state.moved ||= dy > 0;
    const { popup } = state;
    if (!popup) return;
    // While the finger is down the surface follows it exactly, so the drag
    // must not run through the popup's own transition.
    popup.dataset.sheetDragging = "true";
    popup.style.willChange = "transform";
    popup.style.transform = `translate3d(0, ${dy}px, 0)`;
  };

  const onPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state || state.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    finishDrag(event);
  };

  /**
   * A cancelled gesture is never a dismissal: the browser took the pointer
   * away (a scroll took over, the window lost focus), so the island springs
   * back to its resting place and the draft stays exactly as it was typed.
   */
  const cancelDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state || state.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    clearDrag();
  };

  return (
    <div
      data-slot="sheet-top-bar"
      className={cn("sheet-top-bar", className)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={cancelDrag}
    >
      <span aria-hidden="true" className="sheet-top-bar-grabber" />
      {back ? (
        back.chevron ? (
          <BackButton
            surface="overlay"
            label={back.label}
            disabled={back.disabled}
            onClick={back.onClick}
          />
        ) : (
          <CloseButton
            label={back.label}
            disabled={back.disabled}
            onClick={back.onClick}
          />
        )
      ) : (
        <span aria-hidden className="sheet-top-bar-space" />
      )}
      {titleId === undefined ? (
        <DialogPrimitive.Title
          ref={titleRef}
          data-slot="dialog-title"
          tabIndex={-1}
          className={TITLE_CLASS}
        >
          {title}
        </DialogPrimitive.Title>
      ) : (
        <h2 id={titleId} tabIndex={-1} className={TITLE_CLASS}>
          {title}
        </h2>
      )}
      {action ? (
        <LoadingButton
          type={action.form ? "submit" : "button"}
          form={action.form}
          variant={action.variant ?? "default"}
          size="icon-sm"
          shape="circle"
          aria-label={action.label}
          loading={action.loading}
          disabled={action.disabled}
          onClick={action.onClick}
          {...actionTooltip}
        >
          <Check aria-hidden />
        </LoadingButton>
      ) : (
        <span aria-hidden className="sheet-top-bar-space" />
      )}
      {hint !== undefined && (
        // A hint is the bar's only state line, and it appears on its own: it
        // announces the discard prompt and a save in flight instead of leaving
        // those states to the eye alone.
        <p className="ui-field-sheet-selection" role="status">
          {hint}
        </p>
      )}
    </div>
  );
}
