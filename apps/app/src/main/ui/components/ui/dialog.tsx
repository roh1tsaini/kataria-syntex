"use client";

import * as React from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { cn } from "@/ui/lib/cn";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import {
  SheetHostContext,
  useSheetChoiceHost,
  useSheetResizeMotion,
} from "./sheet-morph";

import { CloseButton } from "@/ui/components/icon-button";
import { SheetTopBar } from "@/ui/components/ui/sheet-top-bar";
import { useSheetDragDismiss } from "@/ui/hooks/use-sheet-drag-dismiss";

/** Closes the choice shown inside an open phone form island, if any. */
const DialogChoiceCloseContext = React.createContext<React.RefObject<
  (() => void) | null
> | null>(null);

/** The hidden close the Dialog wrapper owns, outside the portal. */
const DialogCloseRefContext =
  React.createContext<React.RefObject<HTMLButtonElement | null> | null>(null);

/** The wrapper's hidden close ahead of the caller's children, keeping the
 *  payload render-function contract Root itself applies to children. */
function withHiddenClose(
  children: DialogPrimitive.Root.Props["children"],
  close: React.ReactNode,
): DialogPrimitive.Root.Props["children"] {
  return typeof children === "function" ? (
    (props) => (
      <>
        {close}
        {children(props)}
      </>
    )
  ) : (
    <>
      {close}
      {children}
    </>
  );
}

function Dialog({
  onOpenChange,
  children,
  ...props
}: DialogPrimitive.Root.Props) {
  const closeChoice = React.useRef<(() => void) | null>(null);
  const closeRef = React.useRef<HTMLButtonElement | null>(null);
  return (
    <DialogChoiceCloseContext.Provider value={closeChoice}>
      <DialogCloseRefContext.Provider value={closeRef}>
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
          {/* A phone drag-to-dismiss closes through the genuine close event,
              so every busy/pending guard keeps working. It lives outside
              the portal and the a11y tree: the popup's own close queries
              and `[data-has-close]` styling never see it. */}
          {withHiddenClose(
            children,
            <DialogPrimitive.Close
              ref={closeRef}
              className="sr-only"
              aria-hidden="true"
              tabIndex={-1}
            />,
          )}
        </DialogPrimitive.Root>
      </DialogCloseRefContext.Provider>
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
        "fixed inset-0 isolate z-50 bg-(--overlay-scrim)",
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
  dragDismiss,
  onKeyDownCapture,
  ...props
}: DialogPrimitive.Popup.Props & {
  showCloseButton?: boolean;
  presentation?: "dialog" | "form" | "fullscreen";
  overlayClassName?: string;
  keepMounted?: boolean;
  /** `false` keeps the phone island pinned; a function dismisses it its
   *  own way instead of the dialog's close event. */
  dragDismiss?: boolean | (() => void);
}) {
  const phone = useFormFactor();
  const sheet = phone && presentation === "form";
  const sheetRef = useSheetResizeMotion(sheet);
  const { choice, slot, context } = useSheetChoiceHost(sheet);
  const closeRef = React.useContext(DialogCloseRefContext);
  const dragEnabled = sheet && dragDismiss !== false;
  const dragDismissRef = useSheetDragDismiss({
    enabled: dragEnabled,
    onDismiss: () => {
      // A choice filling the island steps back to the form; the draft stays.
      if (sheet && choice) choice.close();
      else if (typeof dragDismiss === "function") dragDismiss();
      else closeRef?.current?.click();
    },
  });
  const popupRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      sheetRef(node);
      dragDismissRef(node);
    },
    [sheetRef, dragDismissRef],
  );
  const choiceTitleId = React.useId();
  const closeChoice = React.useContext(DialogChoiceCloseContext);
  React.useLayoutEffect(() => {
    if (!closeChoice) return;
    closeChoice.current = sheet && choice ? choice.close : null;
    return () => {
      closeChoice.current = null;
    };
  }, [closeChoice, sheet, choice]);

  return (
    <DialogPortal keepMounted={keepMounted}>
      <DialogOverlay
        forceRender={presentation !== "fullscreen"}
        data-presentation={presentation}
        className={overlayClassName}
      />
      <DialogPrimitive.Popup
        ref={popupRef}
        data-slot="dialog-content"
        data-presentation={presentation}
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
            ? "ui-dialog ui-fullscreen-dialog fixed z-50 flex flex-col overflow-hidden bg-background text-foreground outline-none"
            : presentation === "form"
              ? "ui-dialog ui-form-dialog fixed z-50 flex flex-col gap-5 overflow-hidden rounded-(--radius-overlay) border border-border bg-popover p-(--overlay-padding) text-(length:--text-body) text-popover-foreground shadow-(--shadow-float) outline-none"
              : "ui-dialog fixed top-[calc(50%+(max(var(--safe-area-inset-top),var(--chrome-top-inset))-var(--safe-area-inset-bottom))/2)] left-[calc(50%+(var(--safe-area-inset-left)-var(--safe-area-inset-right))/2)] z-50 grid w-[calc(100%-2rem-var(--safe-area-inset-left)-var(--safe-area-inset-right))] max-w-md max-h-[calc(100dvh-2rem-max(var(--safe-area-inset-top),var(--chrome-top-inset))-var(--safe-area-inset-bottom))] -translate-x-1/2 -translate-y-1/2 gap-5 overflow-y-auto rounded-(--radius-overlay) border border-border bg-popover p-(--overlay-padding) text-(length:--text-body) text-popover-foreground shadow-(--shadow-float) outline-none",
          className,
        )}
        {...props}
      >
        {dragEnabled && (
          <span className="ui-sheet-grabber" aria-hidden="true">
            <span className="ui-sheet-grabber-pill" />
          </span>
        )}
        <SheetHostContext.Provider value={sheet ? context : null}>
          {children}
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
              <div className="ui-form-sheet-choice-scroll">
                <div ref={slot} />
              </div>
            </div>
          )}
        </SheetHostContext.Provider>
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
      className={cn(
        "font-heading text-(length:--text-title) leading-snug font-semibold tracking-(--tracking-heading)",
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
