import * as React from "react";
import { AlertDialog as AlertDialogPrimitive } from "@base-ui/react/alert-dialog";
import { cn } from "@/ui/lib/cn";
import { useDeferredOpen } from "@/ui/hooks/use-deferred-open";
import { useFormFactor, useWideLayout } from "@/ui/hooks/use-form-factor";
import { useDialogRef } from "@/ui/lib/overlay-registry";
import { useSheetResizeMotion } from "./sheet-morph";
import { sheetScrim, sheetSurface } from "./sheet-motion";
import "./primitives.css";

import { Button } from "@/ui/components/ui/button";

function AlertDialog({
  open,
  children,
  ...props
}: AlertDialogPrimitive.Root.Props) {
  // A confirmation dialog mounts already open (useConfirm renders it only
  // while a request is queued), so Base UI would skip its starting-style frame
  // and show it at rest. Deferring the initial open by one painted frame gives
  // it the same enter motion as every other dialog and sheet.
  const deferredOpen = useDeferredOpen(open === true);
  return (
    <AlertDialogPrimitive.Root
      data-slot="alert-dialog"
      {...(open === undefined ? {} : { open: deferredOpen })}
      {...props}
    >
      {children}
    </AlertDialogPrimitive.Root>
  );
}

function AlertDialogPortal({ ...props }: AlertDialogPrimitive.Portal.Props) {
  return (
    <AlertDialogPrimitive.Portal data-slot="alert-dialog-portal" {...props} />
  );
}

function AlertDialogOverlay({
  className,
  ...props
}: AlertDialogPrimitive.Backdrop.Props) {
  return (
    <AlertDialogPrimitive.Backdrop
      data-slot="alert-dialog-overlay"
      // A confirmation opened over a form dialog is nested, and Base UI drops
      // a nested backdrop by default. Keep it so the dialog behind dims too.
      // It stands on the popover layer: a calendar or list left open under the
      // question would otherwise cover its buttons.
      forceRender
      className={cn(
        "fixed inset-0 isolate z-(--z-popover) bg-(--overlay-scrim)",
        className,
      )}
      {...props}
    />
  );
}

function AlertDialogContent({
  className,
  children,
  ref,
  ...props
}: AlertDialogPrimitive.Popup.Props) {
  const phone = useFormFactor();
  const wide = useWideLayout();
  // The keyboard controller follows the held presentation, but its motion
  // cannot: the CSS makes this popup a bottom island below 768px whether or
  // not a save is pending, so the travel marker reads the layout painted now.
  const sheetMotion = !wide;
  // The popup only mounts while the alert is open, so this is "phone and
  // open": a phone alert opened over an active keyboard joins the same
  // minimal-lift controller as the other islands.
  const sheetRef = useSheetResizeMotion(phone);
  // The shell's shortcut guard reads this registry instead of querying the
  // document for `role="alertdialog"` on every key press.
  const registerDialog = useDialogRef();
  // The sheet controller and any caller-supplied ref share the node: a plain
  // ref={sheetRef} would let the props spread clobber it.
  const popupRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      sheetRef(node);
      registerDialog(node);
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    },
    [sheetRef, registerDialog, ref],
  );
  return (
    <AlertDialogPortal>
      <AlertDialogOverlay {...sheetScrim(sheetMotion)} />
      <AlertDialogPrimitive.Popup
        ref={popupRef}
        data-slot="alert-dialog-content"
        {...sheetSurface(sheetMotion)}
        className={cn(
          "ui-dialog ui-alert-dialog group/alert-dialog-content fixed z-(--z-popover) grid gap-(--overlay-padding) overflow-x-hidden overflow-y-auto overscroll-contain rounded-(--radius-overlay) border border-border bg-popover p-(--overlay-padding) text-(length:--text-body) text-popover-foreground outline-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
          className,
        )}
        {...props}
      >
        {children}
      </AlertDialogPrimitive.Popup>
    </AlertDialogPortal>
  );
}

function AlertDialogHeader({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-header"
      className={cn(
        "grid grid-rows-[auto_1fr] place-items-center gap-(--space-1-5) text-center has-data-[slot=alert-dialog-media]:grid-rows-[auto_auto_1fr] has-data-[slot=alert-dialog-media]:gap-x-4 md:place-items-start md:text-left md:has-data-[slot=alert-dialog-media]:grid-cols-[auto_minmax(0,1fr)] md:has-data-[slot=alert-dialog-media]:grid-rows-[auto_1fr]",
        className,
      )}
      {...props}
    />
  );
}

function AlertDialogFooter({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-footer"
      className={cn(
        "ui-dialog-footer ui-alert-dialog-footer gap-(--space-2) bg-popover pt-(--space-1) md:flex-row md:flex-nowrap md:justify-end",
        className,
      )}
      {...props}
    />
  );
}

function AlertDialogMedia({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-media"
      className={cn(
        "mb-2 inline-flex size-12 items-center justify-center rounded-(--radius-full) bg-muted md:mb-0 md:row-span-2 *:[svg:not([class*='size-'])]:size-6",
        className,
      )}
      {...props}
    />
  );
}

function AlertDialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Title>) {
  return (
    <AlertDialogPrimitive.Title
      data-slot="alert-dialog-title"
      className={cn(
        "font-heading text-(length:--text-title) leading-(--leading-heading) font-semibold tracking-(--tracking-section) md:group-has-data-[slot=alert-dialog-media]/alert-dialog-content:col-start-2",
        className,
      )}
      {...props}
    />
  );
}

function AlertDialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Description>) {
  return (
    <AlertDialogPrimitive.Description
      data-slot="alert-dialog-description"
      className={cn(
        "text-(length:--text-body) text-balance text-muted-foreground md:text-pretty *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className,
      )}
      {...props}
    />
  );
}

function AlertDialogCancel({
  className,
  variant = "outline",
  size = "default",
  ...props
}: AlertDialogPrimitive.Close.Props &
  Pick<React.ComponentProps<typeof Button>, "variant" | "size">) {
  return (
    <AlertDialogPrimitive.Close
      data-slot="alert-dialog-cancel"
      className={cn(className)}
      render={<Button variant={variant} size={size} />}
      {...props}
    />
  );
}

export {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
};
