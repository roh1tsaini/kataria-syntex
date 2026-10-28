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
  initialFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: ReactNode;
  bodyClassName?: string;
  portalContainerRef?: RefObject<HTMLDivElement | null>;
  initialFocus?: DialogPrimitive.Popup.Props["initialFocus"];
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPortal keepMounted>
        <DialogOverlay
          data-slot="field-action-sheet-overlay"
          className="w-screen"
        />
        <DialogPrimitive.Popup
          initialFocus={initialFocus}
          data-slot="field-action-sheet-content"
          className="ui-field-sheet fixed z-50 flex flex-col overflow-hidden border border-border bg-popover text-sm text-popover-foreground shadow-(--shadow-float) outline-none"
        >
          <div className="ui-field-sheet-header flex shrink-0 items-center gap-3 border-b border-border">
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
            <div className={cn("ui-field-sheet-body", bodyClassName)}>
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
