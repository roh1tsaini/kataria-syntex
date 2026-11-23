import {
  useContext,
  useCallback,
  useId,
  useLayoutEffect,
  type ReactNode,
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
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  selectedLabel?: string;
  children: ReactNode;
  initialFocus?: DialogPrimitive.Popup.Props["initialFocus"];
}) {
  const parent = useContext(SheetHostContext);
  const id = useId();
  const { choice, slot, context } = useSheetChoiceHost(open);
  const popup = useSheetResizeMotion(!parent);
  // Only the page launcher should hold focus when it opens.
  const closeOnChoice = useCallback(() => onOpenChange(false), [onOpenChange]);
  useCloseOnChoiceOpen(closeOnChoice);
  useLayoutEffect(() => {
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

  useLayoutEffect(() => {
    if (!parent) return;
    return () => parent.hide(id);
  }, [parent, id]);

  const body = (
    <div className="ui-field-sheet-body">
      <div className="ring-room">{children}</div>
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
        {/* The company picker needs its own backdrop over the drawer. */}
        <DialogOverlay
          forceRender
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
          <div className="ui-field-sheet-header">
            {choice ? (
              <IconButton
                type="button"
                aria-label={`Back to ${title}`}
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
                  <IconButton type="button" aria-label="Back" shape="circle" />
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
