import { useSyncExternalStore, type ReactNode, type RefObject } from "react";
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

const SMALL_SCREEN_QUERY = "(max-width: 639px)";

function subscribeSmallScreen(callback: () => void) {
  if (typeof window === "undefined") return () => {};

  const mediaQuery = window.matchMedia(SMALL_SCREEN_QUERY);
  mediaQuery.addEventListener("change", callback);
  return () => mediaQuery.removeEventListener("change", callback);
}

function getSmallScreenSnapshot() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia(SMALL_SCREEN_QUERY).matches
  );
}

export function useSmallScreen() {
  return useSyncExternalStore(
    subscribeSmallScreen,
    getSmallScreenSnapshot,
    () => false,
  );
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
          className="fixed inset-x-0 bottom-0 z-50 flex max-h-dvh w-screen flex-col overflow-hidden rounded-t-4xl rounded-b-none border-t border-border bg-popover text-sm text-popover-foreground outline-none"
        >
          <div className="flex shrink-0 items-center gap-3 border-b border-border px-4 pt-[calc(0.75rem+var(--safe-area-inset-top))] pb-3">
            <DialogPrimitive.Close
              render={<IconButton type="button" aria-label="Back" />}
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
