import { useCallback, useEffect, useRef, useState } from "react";
import { TriangleAlert } from "lucide-react";

import { hapticWarning } from "@/lib/platform";
import { LoadingButton } from "@/ui/components/loading-button";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@/ui/components/ui/alert-dialog";

type ConfirmOptions = {
  title: string;
  description?: string;
  confirmLabel?: string;
  destructive?: boolean;
  /** Runs before the dialog closes, with the action showing its busy state.
   *  A rejection leaves the dialog open; the caller owns the error surface. */
  onConfirm?: () => Promise<void>;
};

type ConfirmRequest = {
  id: number;
  options: ConfirmOptions;
  resolve: (v: boolean) => void;
  open: boolean;
};

export function useConfirm() {
  // FIFO queue: concurrent confirm() calls line up instead of overwriting
  // each other (which would leave the first promise unresolved forever).
  const [queue, setQueue] = useState<ConfirmRequest[]>([]);
  const nextId = useRef(0);
  // Every live request by id, so settleRequest resolves the promise outside
  // a setState updater: StrictMode may double-invoke updaters, and a double
  // resolve would settle the caller's promise twice.
  const requestsRef = useRef(new Map<number, ConfirmRequest>());
  // Ids whose promise already resolved. The guard lives here rather than in
  // the dialog because a parent relocation remounts the dialog mid-exit and
  // a ref local to the dialog would reset with the remount.
  const settledIdsRef = useRef(new Set<number>());

  const confirm = useCallback((options: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      const id = nextId.current++;
      const request: ConfirmRequest = { id, options, resolve, open: true };
      requestsRef.current.set(id, request);
      setQueue((prev) => [...prev, request]);
    });
  }, []);

  const settleRequest = useCallback((id: number, value: boolean) => {
    if (settledIdsRef.current.has(id)) return;
    settledIdsRef.current.add(id);
    setQueue((prev) =>
      prev.map((item) => (item.id === id ? { ...item, open: false } : item)),
    );
    requestsRef.current.get(id)?.resolve(value);
  }, []);

  const handleExited = useCallback((id: number) => {
    settledIdsRef.current.delete(id);
    requestsRef.current.delete(id);
    setQueue((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const current = queue[0] ?? null;

  const dialog = current ? (
    <ConfirmDialog
      key={current.id}
      options={current.options}
      open={current.open}
      onResolve={(v) => {
        settleRequest(current.id, v);
      }}
      onExited={() => {
        handleExited(current.id);
      }}
    />
  ) : null;

  return { confirm, dialog };
}

function ConfirmDialog({
  options,
  open,
  onResolve,
  onExited,
}: {
  options: ConfirmOptions;
  open: boolean;
  onResolve: (value: boolean) => void;
  onExited: () => void;
}) {
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const destructiveHapticFiredRef = useRef(false);
  // Whether this mount started open. A mount that starts already closed (the
  // parent relocated the dialog after its exit began) has no exit animation
  // of its own to wait for.
  const mountedOpenRef = useRef(open);
  const onExitedRef = useRef(onExited);
  useEffect(() => {
    onExitedRef.current = onExited;
  }, [onExited]);

  // A mount that starts already closed never sees onOpenChangeComplete(false):
  // the old subtree took the exit animation's DOM with it when it unmounted.
  // Remove the queue entry here instead of waiting for an event that never
  // fires. A mount that started open leaves the exit untouched and waits for
  // onOpenChangeComplete so the animation completes normally.
  useEffect(() => {
    if (!mountedOpenRef.current && !open) onExitedRef.current();
  }, [open]);

  useEffect(() => {
    if (open && options.destructive && !destructiveHapticFiredRef.current) {
      destructiveHapticFiredRef.current = true;
      hapticWarning();
    }
  }, [open, options.destructive]);

  // Settlement is guarded once in useConfirm, so this may fire from both the
  // Cancel click and the close event without resolving twice.
  const settle = (value: boolean) => {
    onResolve(value);
  };

  const handleConfirm = async () => {
    if (pendingRef.current) return;
    const action = options.onConfirm;
    if (!action) {
      settle(true);
      return;
    }
    pendingRef.current = true;
    setPending(true);
    try {
      await action();
    } catch {
      // The caller showed its own error; keep the dialog open to retry.
      pendingRef.current = false;
      setPending(false);
      return;
    }
    pendingRef.current = false;
    setPending(false);
    settle(true);
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next, details) => {
        // A pending action owns the dialog: dismissal waits for it to land.
        if (!next && pendingRef.current) {
          details.cancel();
          return;
        }
        if (!next) settle(false);
      }}
      onOpenChangeComplete={(next) => {
        if (!next) onExited();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia
            className={
              options.destructive
                ? "bg-(--destructive-soft) text-destructive"
                : "bg-accent text-accent-foreground"
            }
          >
            <TriangleAlert aria-hidden />
          </AlertDialogMedia>
          <AlertDialogTitle>{options.title}</AlertDialogTitle>
          {options.description && (
            <AlertDialogDescription>
              {options.description}
            </AlertDialogDescription>
          )}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending} onClick={() => settle(false)}>
            Cancel
          </AlertDialogCancel>
          <LoadingButton
            variant={options.destructive ? "destructive-solid" : "default"}
            onClick={() => void handleConfirm()}
            loading={pending}
          >
            {options.confirmLabel ?? "Confirm"}
          </LoadingButton>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
