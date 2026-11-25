import {
  useContext,
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { ChevronLeft } from "lucide-react";

import {
  Dialog,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { IconButton } from "@/ui/components/icon-button";
import {
  SheetHostContext,
  useSheetChoiceHost,
  useSheetResizeMotion,
} from "./sheet-morph";
import { useCloseOnChoiceOpen } from "@/ui/components/choice-page";

export function useSmallScreen() {
  return useFormFactor();
}

export function FieldActionSheet({
  open,
  onOpenChange,
  title,
  selectedLabel,
  children,
  initialFocus,
  returnFocusRef,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  selectedLabel?: string;
  children: ReactNode;
  initialFocus?: DialogPrimitive.Popup.Props["initialFocus"];
  /** The field that opened the choice. Taps do not always focus a button,
   *  so the opener is the surest place to return to. */
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const parent = useContext(SheetHostContext);
  const id = useId();
  const { choice, slot, context } = useSheetChoiceHost(open);
  const popup = useSheetResizeMotion(!parent && open);
  // Only the page launcher should hold focus when it opens.
  const closeOnChoice = useCallback(() => onOpenChange(false), [onOpenChange]);
  useCloseOnChoiceOpen(closeOnChoice, open);
  // A nested choice hides the outer form, including the field that opened it.
  // Remember that field so going back lands where staff left off.
  const returnFocus = useRef<HTMLElement | null>(null);
  const [choiceRoot, setChoiceRoot] = useState<HTMLDivElement | null>(null);
  const nested = Boolean(parent && open && parent.open);

  useLayoutEffect(() => {
    if (!parent) return;
    if (open && parent.open) {
      const active = document.activeElement;
      if (!returnFocus.current) {
        const opener = returnFocusRef?.current;
        if (opener?.isConnected) returnFocus.current = opener;
        else if (
          active instanceof HTMLElement &&
          active !== document.body &&
          !parent.slot.current?.contains(active)
        )
          returnFocus.current = active;
      }
      parent.show({
        id,
        title,
        selectedLabel,
        close: () => onOpenChange(false),
      });
    } else {
      parent.hide(id);
    }
  }, [parent, open, id, title, selectedLabel, onOpenChange, returnFocusRef]);

  useLayoutEffect(() => {
    if (!parent) return;
    return () => parent.hide(id);
  }, [parent, id]);

  // Base UI only manages focus for its own popup; a choice shown inside the
  // outer island moves focus itself once it is visible.
  useLayoutEffect(() => {
    if (!nested || !choiceRoot) return;
    const frame = requestAnimationFrame(() => {
      if (choiceRoot.contains(document.activeElement)) return;
      const target =
        typeof initialFocus === "function"
          ? initialFocus("")
          : typeof initialFocus === "object"
            ? initialFocus.current
            : initialFocus;
      if (target === false) return;
      const element =
        target instanceof HTMLElement
          ? target
          : choiceRoot.querySelector<HTMLElement>(
              'input:not([type="hidden"]):not(:disabled), [role="option"]:not([aria-disabled="true"]), button:not(:disabled), [tabindex]:not([tabindex="-1"])',
            );
      element?.focus({ preventScroll: true });
      element?.scrollIntoView({ block: "nearest", behavior: "instant" });
    });
    return () => cancelAnimationFrame(frame);
  }, [nested, choiceRoot, initialFocus]);

  useLayoutEffect(() => {
    if (nested) return;
    const trigger = returnFocus.current;
    returnFocus.current = null;
    if (!trigger) return;
    // Wait for the outer form to be shown again before focusing into it.
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      const lost =
        !active ||
        active === document.body ||
        !active.isConnected ||
        active.getClientRects().length === 0;
      if (lost && trigger.isConnected && trigger.getClientRects().length)
        trigger.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [nested]);

  const body = (
    <div className="ui-field-sheet-body">
      <div className="ring-room">{children}</div>
    </div>
  );

  if (parent) {
    return open && parent.open && parent.slot.current
      ? createPortal(
          <div
            ref={setChoiceRoot}
            data-slot="field-action-sheet-choice"
            onKeyDownCapture={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                onOpenChange(false);
              }
            }}
          >
            {body}
          </div>,
          parent.slot.current,
        )
      : null;
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next, details) => {
        if (!next && details.reason === "escape-key")
          details.event.preventDefault();
        // A backdrop tap during a nested choice only goes back one step.
        if (!next && details.reason === "outside-press" && choice) {
          details.cancel();
          choice.close();
          return;
        }
        onOpenChange(next);
      }}
    >
      <DialogPortal keepMounted>
        {/* The company picker needs its own backdrop over the drawer. */}
        <DialogOverlay
          forceRender
          data-slot="field-action-sheet-overlay"
          className="w-screen"
        />
        <DialogPrimitive.Popup
          ref={popup}
          initialFocus={initialFocus}
          finalFocus={returnFocusRef}
          data-slot="field-action-sheet-content"
          data-choosing={choice ? "true" : undefined}
          className="ui-field-sheet fixed z-50 flex flex-col overflow-hidden border border-border bg-popover text-(length:--text-body) text-popover-foreground shadow-(--shadow-float) outline-none"
        >
          <div className="ui-field-sheet-header">
            {choice ? (
              <IconButton
                type="button"
                aria-label={`Back to ${title}`}
                variant="secondary"
                shape="circle"
                onClick={choice.close}
              >
                <ChevronLeft
                  className="size-5.5 -translate-x-px"
                  aria-hidden="true"
                />
              </IconButton>
            ) : (
              <DialogPrimitive.Close
                render={
                  <IconButton
                    type="button"
                    aria-label="Back"
                    variant="secondary"
                    shape="circle"
                  />
                }
              >
                <ChevronLeft
                  className="size-5.5 -translate-x-px"
                  aria-hidden="true"
                />
              </DialogPrimitive.Close>
            )}
            <DialogTitle className="ui-field-sheet-title">
              {choice?.title ?? title}
            </DialogTitle>
            {(choice?.selectedLabel ?? selectedLabel) !== undefined && (
              <p className="ui-field-sheet-selection">
                Current: {choice?.selectedLabel ?? selectedLabel}
              </p>
            )}
          </div>
          <SheetHostContext.Provider value={context}>
            <div className="ui-field-sheet-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain">
              <div className="ui-field-sheet-primary" hidden={Boolean(choice)}>
                {body}
              </div>
              <div
                className="ui-field-sheet-choice"
                hidden={!choice}
                ref={slot}
              />
            </div>
          </SheetHostContext.Provider>
        </DialogPrimitive.Popup>
      </DialogPortal>
    </Dialog>
  );
}
