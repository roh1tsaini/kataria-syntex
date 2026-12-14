"use client";

import * as React from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { cn } from "@/ui/lib/cn";
import { useScrollEdgeFade } from "@/ui/lib/scroll-edge-fades";
import { useFormFactor, useWideLayout } from "@/ui/hooks/use-form-factor";
import {
  SheetHostContext,
  useSheetChoiceHost,
  useSheetResizeMotion,
} from "./sheet-morph";
import { sheetScrim, sheetSurface } from "./sheet-motion";

import { CloseButton } from "@/ui/components/icon-button";
import {
  SheetDismissContext,
  SheetTopBar,
} from "@/ui/components/ui/sheet-top-bar";
import { useDialogRef } from "@/ui/lib/overlay-registry";

/** Closes the choice shown inside an open phone form island, if any. */
const DialogChoiceCloseContext = React.createContext<React.RefObject<
  (() => void) | null
> | null>(null);

function Dialog({
  onOpenChange,
  children,
  ...props
}: DialogPrimitive.Root.Props) {
  const closeChoice = React.useRef<(() => void) | null>(null);
  return (
    <DialogChoiceCloseContext.Provider value={closeChoice}>
      <DialogPrimitive.Root
        data-slot="dialog"
        onOpenChange={(open, details) => {
          // A tap on the backdrop while a field choice fills the island only
          // goes back to the form; the form's draft stays.
          if (
            !open &&
            details.reason === "outside-press" &&
            closeChoice.current
          ) {
            details.cancel();
            closeChoice.current();
            return;
          }
          onOpenChange?.(open, details);
        }}
        {...props}
      >
        {children}
      </DialogPrimitive.Root>
    </DialogChoiceCloseContext.Provider>
  );
}

function DialogPortal({ ...props }: DialogPrimitive.Portal.Props) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

function DialogOverlay({
  className,
  ...props
}: DialogPrimitive.Backdrop.Props) {
  return (
    <DialogPrimitive.Backdrop
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 isolate z-(--z-overlay) bg-(--overlay-scrim)",
        className,
      )}
      {...props}
    />
  );
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  presentation = "dialog",
  overlayClassName,
  keepMounted = false,
  onKeyDownCapture,
  initialFocus,
  ...props
}: DialogPrimitive.Popup.Props & {
  showCloseButton?: boolean;
  presentation?: "dialog" | "form" | "fullscreen";
  overlayClassName?: string;
  keepMounted?: boolean;
}) {
  const phone = useFormFactor();
  const wide = useWideLayout();
  const sheet = phone && presentation === "form";
  // The choice list scrolls inside the island, so it states its own edge
  // fade while the popup keeps its own surface and motion.
  const choiceScrollRef = React.useRef<HTMLDivElement>(null);
  useScrollEdgeFade(choiceScrollRef);
  // The island chrome follows the held presentation, but its motion cannot:
  // the CSS moves this popup to the bottom edge at 768px whether or not a
  // save is pending, so the travel marker reads the layout painted now.
  const sheetMotion = !wide && presentation === "form";
  const sheetRef = useSheetResizeMotion(sheet);
  const { choice, slot, context } = useSheetChoiceHost(sheet);
  const choiceTitleId = React.useId();
  const closeChoice = React.useContext(DialogChoiceCloseContext);
  // The shell's shortcut guard reads this registry instead of querying the
  // document for `role="dialog"` on every key press.
  const registerDialog = useDialogRef();
  const popupNode = React.useRef<HTMLDivElement | null>(null);
  // The top bar's downward drag closes the island through this part, so the
  // gesture leaves by exactly the path its own X and Escape take.
  const dismissNode = React.useRef<HTMLButtonElement | null>(null);
  const dismiss = React.useCallback(() => {
    dismissNode.current?.click();
  }, []);
  const popupRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      popupNode.current = node;
      sheetRef(node);
      registerDialog(node);
    },
    [sheetRef, registerDialog],
  );
  // A form island opens on its own title, never on the first tabbable control:
  // that control sits in the top left corner (Cancel or the cross), so an
  // Enter pressed on open would throw away the draft it just showed. The title
  // is `tabIndex={-1}`, so it takes focus without joining the tab order.
  const focusIslandTitle = React.useCallback(() => {
    const popup = popupNode.current;
    if (!popup) return true;
    return (
      popup.querySelector<HTMLElement>('[data-slot="dialog-title"]') ?? popup
    );
  }, []);
  React.useLayoutEffect(() => {
    if (!closeChoice) return;
    closeChoice.current = sheet && choice ? choice.close : null;
    return () => {
      closeChoice.current = null;
    };
  }, [closeChoice, sheet, choice]);
  const resolvedInitialFocus =
    initialFocus ?? (presentation === "form" ? focusIslandTitle : undefined);

  return (
    <DialogPortal keepMounted={keepMounted}>
      <DialogOverlay
        forceRender={presentation !== "fullscreen"}
        data-presentation={presentation}
        className={overlayClassName}
        {...sheetScrim(sheetMotion)}
      />
      <DialogPrimitive.Popup
        ref={popupRef}
        initialFocus={resolvedInitialFocus}
        data-slot="dialog-content"
        data-presentation={presentation}
        {...sheetSurface(sheetMotion)}
        data-has-close={showCloseButton ? "true" : undefined}
        data-choosing={sheet && choice ? "true" : undefined}
        {...(sheet && choice ? { "aria-labelledby": choiceTitleId } : {})}
        onKeyDownCapture={(event) => {
          if (sheet && choice && event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            choice.close();
            return;
          }
          onKeyDownCapture?.(event);
        }}
        className={cn(
          presentation === "fullscreen"
            ? "ui-dialog ui-fullscreen-dialog fixed z-(--z-overlay) flex flex-col overflow-hidden bg-background text-foreground outline-none"
            : presentation === "form"
              ? "ui-dialog ui-form-dialog fixed z-(--z-overlay) flex flex-col gap-(--overlay-padding) overflow-hidden rounded-(--radius-overlay) border border-border bg-popover p-(--overlay-padding) text-(length:--text-body) text-popover-foreground shadow-(--shadow-float) outline-none"
              : "ui-dialog fixed top-[calc(50%+(max(var(--safe-area-inset-top),var(--chrome-top-inset))-var(--safe-area-inset-bottom))/2)] left-[calc(50%+(var(--safe-area-inset-left)-var(--safe-area-inset-right))/2)] z-(--z-overlay) grid w-[calc(100%-var(--space-8)-var(--safe-area-inset-left)-var(--safe-area-inset-right))] max-w-md max-h-[calc(100dvh-var(--space-8)-max(var(--safe-area-inset-top),var(--chrome-top-inset))-var(--safe-area-inset-bottom))] -translate-x-1/2 -translate-y-1/2 gap-(--overlay-padding) overflow-y-auto rounded-(--radius-overlay) border border-border bg-popover p-(--overlay-padding) text-(length:--text-body) text-popover-foreground shadow-(--shadow-float) outline-none",
          className,
        )}
        {...props}
      >
        <SheetDismissContext.Provider value={sheet ? dismiss : null}>
          <SheetHostContext.Provider value={sheet ? context : null}>
            {presentation === "dialog" ? (
              // A plain dialog pins its Close circle: the popup itself never
              // scrolls, only this body does, so the circle cannot ride out of
              // sight on a long dialog.
              <div data-slot="dialog-body" className="ui-dialog-body">
                {children}
              </div>
            ) : (
              children
            )}
            {/* The in-card Scan weight bar: empty (and so invisible) until the
                weight input portals its pill in, and hidden while a nested
                choice fills the island. */}
            {presentation === "form" && (
              <div className="sheet-scan-slot" data-slot="sheet-scan-slot" />
            )}
            {showCloseButton && (
              <DialogPrimitive.Close
                data-slot="dialog-close"
                render={
                  <CloseButton
                    className={cn(
                      "absolute top-(--overlay-padding)",
                      // A phone island dismisses from its top left, where the
                      // X, title and action bar reads from.
                      sheet
                        ? "left-(--overlay-padding)"
                        : "right-(--overlay-padding)",
                    )}
                  />
                }
              />
            )}
            {sheet && (
              <div
                className="ui-form-sheet-choice"
                data-slot="form-sheet-choice"
                hidden={!choice}
              >
                <SheetTopBar
                  titleId={choiceTitleId}
                  title={choice?.title ?? ""}
                  hint={
                    choice?.selectedLabel !== undefined
                      ? `Current: ${choice.selectedLabel}`
                      : undefined
                  }
                  back={{
                    label: "Back to form",
                    onClick: () => choice?.close(),
                    chevron: true,
                  }}
                />
                <div
                  ref={choiceScrollRef}
                  className="ui-form-sheet-choice-scroll scroll-edge-fade-y"
                >
                  <div ref={slot} />
                </div>
              </div>
            )}
            {sheet && (
              // The drag band's dismissal leaves through the island's own
              // close part, so focus return and the exit path stay Base UI's.
              <DialogPrimitive.Close
                ref={dismissNode}
                data-slot="dialog-dismiss"
                hidden
                tabIndex={-1}
                aria-hidden="true"
              />
            )}
          </SheetHostContext.Provider>
        </SheetDismissContext.Provider>
      </DialogPrimitive.Popup>
    </DialogPortal>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-(--space-1-5)", className)}
      {...props}
    />
  );
}

function DialogFooter({
  className,
  children,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "ui-dialog-footer gap-(--space-2) pt-(--space-1)",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      // A form island opens on this heading, so it must take focus without
      // joining the tab order.
      tabIndex={-1}
      className={cn(
        "font-heading text-(length:--text-title) leading-(--leading-heading) font-semibold tracking-(--tracking-section)",
        className,
      )}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-(length:--text-body) text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className,
      )}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
};
