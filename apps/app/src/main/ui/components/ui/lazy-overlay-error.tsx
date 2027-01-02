import { useState, type ReactNode } from "react";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { LazyLoadBoundary } from "@/ui/components/ui/lazy-boundary";

/**
 * The retry dialog a lazy overlay shows when its chunk fails to load. It uses
 * the shell's dialog chunk rather than the failed overlay chunk, so the person
 * can retry or close instead of landing on the page error screen.
 */
export function LazyOverlayError({
  open,
  onOpenChange,
  title,
  onRetry,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  onRetry: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="ui-compact-dialog ui-compact-dialog-sm"
        showCloseButton={false}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            This screen could not load. Check your connection and try again.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button onClick={onRetry}>Try again</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A popup from its own code, or that dialog while its code cannot load. */
export function LazySheetBoundary({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const [attempt, setAttempt] = useState(0);
  return (
    <LazyLoadBoundary
      resetKey={attempt}
      fallback={
        <LazyOverlayError
          open
          onOpenChange={(open) => {
            if (!open) onClose();
          }}
          title={title}
          onRetry={() => setAttempt((value) => value + 1)}
        />
      }
    >
      {children}
    </LazyLoadBoundary>
  );
}
