import * as React from "react";
import { AlertDialog as AlertDialogPrimitive } from "@base-ui/react/alert-dialog";
import { cn } from "@/ui/lib/utils";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useSheetDragDismiss } from "@/ui/hooks/use-sheet-drag-dismiss";
import { useSheetResizeMotion } from "./sheet-morph";
import "./primitives.css";

import { Button } from "@/ui/components/ui/button";

/** The hidden close the AlertDialog wrapper owns, outside the portal. */
const AlertDialogCloseRefContext =
  React.createContext<React.RefObject<HTMLButtonElement | null> | null>(null);

/** The wrapper's hidden close ahead of the caller's children, keeping the
 *  payload render-function contract Root itself applies to children. */
function withHiddenClose(
  children: AlertDialogPrimitive.Root.Props["children"],
  close: React.ReactNode,
): AlertDialogPrimitive.Root.Props["children"] {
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

function AlertDialog({ children, ...props }: AlertDialogPrimitive.Root.Props) {
  const closeRef = React.useRef<HTMLButtonElement | null>(null);
  return (
    <AlertDialogCloseRefContext.Provider value={closeRef}>
      <AlertDialogPrimitive.Root data-slot="alert-dialog" {...props}>
        {/* A phone drag-to-dismiss closes through the genuine close event,
            so confirmations keep their pending guard working. It lives
            outside the portal and the a11y tree: the popup's own cancel
            queries never see it. */}
        {withHiddenClose(
          children,
          <AlertDialogPrimitive.Close
            ref={closeRef}
            className="sr-only"
            aria-hidden="true"
            tabIndex={-1}
          />,
        )}
      </AlertDialogPrimitive.Root>
    </AlertDialogCloseRefContext.Provider>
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
      className={cn(
        "fixed inset-0 isolate z-50 bg-(--overlay-scrim)",
        className,
      )}
      {...props}
    />
  );
}

function AlertDialogContent({
  className,
  children,
  dragDismiss,
  ref,
  ...props
}: AlertDialogPrimitive.Popup.Props & {
  /** `false` keeps the phone alert pinned; a function dismisses it its
   *  own way instead of the dialog's close event. */
  dragDismiss?: boolean | (() => void);
}) {
  const phone = useFormFactor();
  const closeRef = React.useContext(AlertDialogCloseRefContext);
  // The popup only mounts while the alert is open, so this is "phone and
  // open": a phone alert opened over an active keyboard joins the same
  // minimal-lift controller as the other islands.
  const sheetRef = useSheetResizeMotion(phone);
  const dragEnabled = phone && dragDismiss !== false;
  const dragDismissRef = useSheetDragDismiss({
    enabled: dragEnabled,
    onDismiss: () => {
      if (typeof dragDismiss === "function") dragDismiss();
      else closeRef?.current?.click();
    },
  });
  // The drag hook, the sheet controller and any caller-supplied ref share
  // the node: a plain ref={dragDismissRef} would let the props spread
  // clobber the hooks' refs.
  const popupRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      sheetRef(node);
      dragDismissRef(node);
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    },
    [sheetRef, dragDismissRef, ref],
  );
  return (
    <AlertDialogPortal>
      <AlertDialogOverlay />
      <AlertDialogPrimitive.Popup
        ref={popupRef}
        data-slot="alert-dialog-content"
        className={cn(
          "ui-dialog ui-alert-dialog group/alert-dialog-content fixed z-50 grid gap-5 overflow-y-auto overscroll-contain rounded-(--radius-overlay) border border-border bg-popover p-(--overlay-padding) text-(length:--text-body) text-popover-foreground shadow-(--shadow-float) outline-none",
          className,
        )}
        {...props}
      >
        {dragEnabled && (
          <span className="ui-sheet-grabber" aria-hidden="true">
            <span className="ui-sheet-grabber-pill" />
          </span>
        )}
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
        "ui-dialog-footer ui-alert-dialog-footer gap-(--space-2) bg-popover pt-(--space-1)",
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
        "font-heading text-(length:--text-title) leading-snug font-semibold tracking-(--tracking-heading) md:group-has-data-[slot=alert-dialog-media]/alert-dialog-content:col-start-2",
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
