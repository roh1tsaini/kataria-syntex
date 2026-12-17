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
};

export function useConfirm() {
  // FIFO queue: concurrent confirm() calls line up instead of overwriting
  // each other (which would leave the first promise unresolved forever).
  const [queue, setQueue] = useState<ConfirmRequest[]>([]);
  const nextId = useRef(0);

  const confirm = useCallback((options: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      const id = nextId.current++;
      setQueue((prev) => [...prev, { id, options, resolve }]);
    });
  }, []);

  const current = queue[0] ?? null;

  const dialog = current ? (
    <ConfirmDialog
      key={current.id}
      options={current.options}
      onResolve={(v) => {
        current.resolve(v);
      }}
      onExited={() => {
        setQueue((prev) => prev.filter((item) => item.id !== current.id));
      }}
    />
  ) : null;

  return { confirm, dialog };
}

function ConfirmDialog({
  options,
  onResolve,
  onExited,
}: {
  options: ConfirmOptions;
  onResolve: (value: boolean) => void;
  onExited: () => void;
}) {
  const [open, setOpen] = useState(true);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  // One settle per dialog: Cancel fires both its click and the close event,
  // and the queue must advance by exactly one entry.
  const settledRef = useRef(false);
  const destructiveHapticFiredRef = useRef(false);

  useEffect(() => {
    if (options.destructive && !destructiveHapticFiredRef.current) {
      destructiveHapticFiredRef.current = true;
      hapticWarning();
    }
  }, [options.destructive]);

  const settle = (value: boolean) => {
    if (settledRef.current) return;
    settledRef.current = true;
    setOpen(false);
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
