import { type ReactNode, type RefObject } from "react";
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

export function useSmallScreen() {
  return useFormFactor();
}

export function FieldActionSheet({
  open,
  onOpenChange,
  title,
  children,
  bodyClassName,
  portalContainerRef,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: ReactNode;
  bodyClassName?: string;
  portalContainerRef?: RefObject<HTMLDivElement | null>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPortal keepMounted>
        <DialogOverlay
          data-slot="field-action-sheet-overlay"
          className="w-screen"
        />
        <DialogPrimitive.Popup
          data-slot="field-action-sheet-content"
          className="ui-field-sheet fixed inset-x-3 bottom-3 z-50 flex max-h-[calc(100dvh-1.5rem)] flex-col overflow-hidden rounded-(--radius-overlay) border border-border bg-popover text-sm text-popover-foreground shadow-(--shadow-float) outline-none"
        >
          <div className="flex shrink-0 items-center gap-3 border-b border-border p-4">
            <DialogPrimitive.Close
              render={
                <IconButton type="button" aria-label="Back" shape="circle" />
              }
            >
              <ArrowLeft aria-hidden="true" />
            </DialogPrimitive.Close>
            <DialogTitle>{title}</DialogTitle>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <div
              className={cn(
                "p-4 pb-[calc(1rem+var(--safe-area-inset-bottom))]",
                bodyClassName,
              )}
            >
              <div ref={portalContainerRef} className="ring-room">
                {children}
              </div>
            </div>
          </div>
        </DialogPrimitive.Popup>
      </DialogPortal>
    </Dialog>
  );
}
