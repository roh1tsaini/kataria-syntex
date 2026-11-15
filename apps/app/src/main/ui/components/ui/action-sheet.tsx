import {
  useContext,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { ArrowLeft } from "lucide-react";

import {
  Dialog,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { IconButton } from "@/ui/components/icon-button";
import { cn } from "@/ui/lib/cn";
import { getMotionTiming } from "@/ui/lib/motion";
import { SheetHostContext, useSheetChoiceHost } from "./sheet-morph";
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
  bodyClassName,
  portalContainerRef,
  initialFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  selectedLabel?: string;
  children: ReactNode;
  bodyClassName?: string;
  portalContainerRef?: RefObject<HTMLDivElement | null>;
  initialFocus?: DialogPrimitive.Popup.Props["initialFocus"];
}) {
  const parent = useContext(SheetHostContext);
  const id = useId();
  const { choice, slot, context } = useSheetChoiceHost(open);
  const popup = useRef<HTMLDivElement>(null);
  // A dedicated selection page replaces shell content; this sheet would sit
  // stale above it with a focus trap, so any choice page closes it.
  const closeOnChoice = useCallback(() => onOpenChange(false), [onOpenChange]);
  useCloseOnChoiceOpen(closeOnChoice);
  const previousHeight = useRef<number | null>(null);

  useEffect(() => {
    if (!parent) return;
    if (open && parent.open) {
      parent.show({
        id,
        title,
        selectedLabel,
        close: () => onOpenChange(false),
      });
    } else {
      parent.hide(id);
    }
  }, [parent, open, id, title, selectedLabel, onOpenChange]);

  useEffect(() => {
    if (!parent) return;
    return () => parent.hide(id);
  }, [parent, id]);

  // Keep the same surface while short choice content changes, and animate
  // its measured height rather than replacing the popup.
  useLayoutEffect(() => {
    if (!open || parent) {
      previousHeight.current = null;
      return;
    }
    const element = popup.current;
    if (!element) return;
    const currentAnimation = element
      .getAnimations()
      .find((animation) =>
        animation.effect instanceof KeyframeEffect
          ? animation.effect.getKeyframes().some((frame) => "height" in frame)
          : false,
      );
    const from = currentAnimation
      ? element.getBoundingClientRect().height
      : previousHeight.current;
    currentAnimation?.cancel();
    const to = element.getBoundingClientRect().height;
    previousHeight.current = to;
    if (
      from === null ||
      Math.abs(from - to) < 1 ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    element.animate(
      [{ height: `${from}px` }, { height: `${to}px` }],
      getMotionTiming("enter"),
    );
  }, [open, parent, choice]);

  const body = (
    <div className={cn("ui-field-sheet-body", bodyClassName)}>
      <div ref={portalContainerRef} className="ring-room">
        {children}
      </div>
    </div>
  );

  if (parent) {
    return open && parent.open && parent.slot.current
      ? createPortal(
          <div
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
        onOpenChange(next);
      }}
    >
      <DialogPortal keepMounted>
        <DialogOverlay
          data-slot="field-action-sheet-overlay"
          className="w-screen"
        />
        <DialogPrimitive.Popup
          ref={popup}
          initialFocus={initialFocus}
          data-slot="field-action-sheet-content"
          data-choosing={choice ? "true" : undefined}
          className="ui-field-sheet fixed z-50 flex flex-col overflow-hidden border border-border bg-popover text-sm text-popover-foreground shadow-(--shadow-float) outline-none"
        >
          <div className="ui-field-sheet-header flex shrink-0 items-center gap-3 border-b border-border">
            {choice ? (
              <IconButton
                type="button"
                aria-label={`Back to ${title}`}
                shape="circle"
                onClick={choice.close}
              >
                <ArrowLeft aria-hidden="true" />
              </IconButton>
            ) : (
              <DialogPrimitive.Close
                render={
                  <IconButton type="button" aria-label="Back" shape="circle" />
                }
              >
                <ArrowLeft aria-hidden="true" />
              </DialogPrimitive.Close>
            )}
            <div className="ui-field-sheet-heading">
              {choice && (
                <p className="ui-field-sheet-context">{title} · Choosing</p>
              )}
              <DialogTitle>{choice?.title ?? title}</DialogTitle>
              {(choice?.selectedLabel ?? selectedLabel) !== undefined && (
                <p className="ui-field-sheet-selection">
                  Current: {choice?.selectedLabel ?? selectedLabel}
                </p>
              )}
            </div>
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
