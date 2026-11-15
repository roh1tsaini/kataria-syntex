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

import { Button } from "@/ui/components/ui/button";
import { ArrowLeft, XIcon } from "lucide-react";

function Dialog({ ...props }: DialogPrimitive.Root.Props) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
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
      className={cn("fixed inset-0 isolate z-50 bg-(--scrim)", className)}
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
  ...props
}: DialogPrimitive.Popup.Props & {
  showCloseButton?: boolean;
  presentation?: "dialog" | "form" | "fullscreen";
  overlayClassName?: string;
  keepMounted?: boolean;
}) {
  const phone = useFormFactor();
  const sheet = phone && presentation === "form";
  const sheetRef = useSheetResizeMotion(sheet);
  const { choice, slot, context } = useSheetChoiceHost(sheet);
  const choiceTitleId = React.useId();

  return (
    <DialogPortal keepMounted={keepMounted}>
      <DialogOverlay className={overlayClassName} />
      <DialogPrimitive.Popup
        ref={sheetRef}
        data-slot="dialog-content"
        data-presentation={presentation}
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
              ? "ui-dialog ui-form-dialog fixed z-50 flex flex-col gap-5 overflow-hidden rounded-(--radius-overlay) border border-border bg-popover p-(--overlay-padding) text-sm text-popover-foreground shadow-(--shadow-float) outline-none"
              : "ui-dialog fixed top-1/2 left-1/2 z-50 grid w-[calc(100%-2rem)] max-w-md max-h-[calc(100dvh-2rem)] -translate-x-1/2 -translate-y-1/2 gap-5 overflow-y-auto rounded-(--radius-overlay) border border-border bg-popover p-(--overlay-padding) text-sm text-popover-foreground shadow-(--shadow-float) outline-none",
          className,
        )}
        {...props}
      >
        <SheetHostContext.Provider value={sheet ? context : null}>
          {children}
          {showCloseButton && (
            <DialogPrimitive.Close
              data-slot="dialog-close"
              render={
                <Button
                  variant="ghost"
                  shape="circle"
                  className="absolute top-(--overlay-padding) right-(--overlay-padding)"
                  size="icon-sm"
                />
              }
            >
              <XIcon />
              <span className="sr-only">Close</span>
            </DialogPrimitive.Close>
          )}
          {sheet && (
            <div
              className="ui-form-sheet-choice"
              data-slot="form-sheet-choice"
              hidden={!choice}
            >
              <div className="ui-form-sheet-choice-header">
                <Button
                  type="button"
                  variant="outline"
                  shape="circle"
                  size="icon-sm"
                  aria-label="Back to form"
                  onClick={choice?.close}
                >
                  <ArrowLeft aria-hidden="true" />
                </Button>
                <div className="ui-field-sheet-heading">
                  <p className="ui-field-sheet-context">Choosing</p>
                  <h2
                    className="font-heading text-lg font-semibold"
                    id={choiceTitleId}
                  >
                    {choice?.title}
                  </h2>
                  {choice?.selectedLabel !== undefined && (
                    <p className="ui-field-sheet-selection">
                      Current: {choice.selectedLabel}
                    </p>
                  )}
                </div>
              </div>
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
      className={cn("flex flex-col gap-2", className)}
      {...props}
    />
  );
}

function DialogFooter({
  className,
  showCloseButton = false,
  presentation = "dialog",
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean;
  presentation?: "dialog" | "form";
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "ui-dialog-footer flex gap-2 border-t bg-muted p-(--overlay-padding) sm:justify-end",
        presentation === "form"
          ? "shrink-0 flex-row"
          : "-mx-(--overlay-padding) -mb-(--overlay-padding) flex-col-reverse rounded-b-[inherit] sm:flex-row",
        className,
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close render={<Button variant="outline" />}>
          Close
        </DialogPrimitive.Close>
      )}
    </div>
  );
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        "font-heading text-lg leading-snug font-semibold",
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
        "text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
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
  DialogTrigger,
};
