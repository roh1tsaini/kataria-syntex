import * as React from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { motion, useReducedMotion } from "motion/react";
import { X } from "lucide-react";
import { cn } from "@/ui/lib/cn";

import { Button } from "@/ui/components/ui/button";
import { EASE_OUT, MORPH, MORPH_EXIT } from "@/ui/lib/motion";

type DialogContextType = { open: boolean };

const DialogContext = React.createContext<DialogContextType | null>(null);

/** Shared with every ≤sm sheet rendering (dialog.tsx, settings-window.tsx). */
export function useMobileSheet() {
  const subscribe = React.useCallback((onChange: () => void) => {
    const mq = window.matchMedia("(max-width: 639px)");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return React.useSyncExternalStore(
    subscribe,
    () => window.matchMedia("(max-width: 639px)").matches,
    () => false,
  );
}

/** Shared scrim for dialogs, settings and route transitions. */
export const DIALOG_SCRIM_CLASS =
  "fixed inset-0 z-50 bg-black/80 backdrop-blur-xs";

function Dialog({
  open,
  children,
  ...props
}: DialogPrimitive.Root.Props & { open: boolean }) {
  return (
    <DialogContext.Provider value={{ open }}>
      <DialogPrimitive.Root data-slot="dialog" open={open} {...props}>
        {children}
      </DialogPrimitive.Root>
    </DialogContext.Provider>
  );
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
  const reduce = useReducedMotion();
  const open = React.useContext(DialogContext)?.open ?? false;

  return (
    <DialogPrimitive.Backdrop
      {...props}
      data-slot="dialog-overlay"
      className={cn(DIALOG_SCRIM_CLASS, className)}
      render={
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: open ? 1 : 0 }}
          transition={{ duration: reduce ? 0 : 0.2, ease: EASE_OUT }}
        />
      }
    />
  );
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  style,
  ...props
}: DialogPrimitive.Popup.Props & {
  showCloseButton?: boolean;
}) {
  const open = React.useContext(DialogContext)?.open ?? false;
  const reduce = useReducedMotion();
  const sheet = useMobileSheet();

  const initial = reduce
    ? { opacity: 0 }
    : sheet
      ? { y: "100%" }
      : { opacity: 0, scale: 0.96, y: 8 };
  const animate = reduce
    ? { opacity: 1 }
    : sheet
      ? { y: 0 }
      : { opacity: 1, scale: 1, y: 0 };
  const exit = reduce
    ? { opacity: 0, transition: { duration: 0 } }
    : sheet
      ? { y: "100%", transition: MORPH_EXIT }
      : { opacity: 0, scale: 0.96, y: 8, transition: MORPH_EXIT };

  return (
    <DialogPortal keepMounted>
      <DialogOverlay />
      <DialogPrimitive.Popup
        {...props}
        data-slot="dialog-content"
        className={cn(
          "fixed top-1/2 left-1/2 z-50 grid w-full max-w-[calc(100%-2rem)] gap-6 rounded-[min(var(--radius-4xl),24px)] bg-popover p-6 text-sm text-popover-foreground shadow-xl ring-1 ring-foreground/5 outline-none sm:max-w-md",
          "max-sm:inset-x-0 max-sm:bottom-0 max-sm:top-auto max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-b-none max-sm:rounded-t-[min(var(--radius-4xl),24px)] max-sm:pb-[calc(1.5rem+var(--safe-area-inset-bottom))]",
          className,
        )}
        style={sheet ? style : { ...style, translate: "-50% -50%" }}
        render={
          <motion.div
            initial={initial}
            animate={open ? animate : exit}
            transition={reduce ? { duration: 0 } : MORPH}
          />
        }
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            aria-label="Close dialog"
            title="Close dialog"
            render={
              <Button
                variant="ghost"
                className="absolute top-4 right-4 z-10 bg-secondary"
                size="icon-sm"
              />
            }
          >
            <X aria-hidden />
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Popup>
    </DialogPortal>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-1.5 pr-10", className)}
      {...props}
    />
  );
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean;
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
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
        "font-heading text-base leading-none font-medium",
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
      className={cn("text-sm text-muted-foreground", className)}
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
