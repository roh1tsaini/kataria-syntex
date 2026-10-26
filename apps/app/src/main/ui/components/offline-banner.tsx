import { useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { CloudOff } from "lucide-react";
import { probeServer, useSync } from "@kataria-syntex/app-core";
import { LoadingButton } from "@/ui/components/loading-button";

export function OfflineBanner() {
  const online = useSync((state) => state.online);
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState(false);
  async function retry() {
    setChecking(true);
    try {
      setFailed(!(await probeServer()));
    } catch {
      setFailed(true);
    } finally {
      setChecking(false);
    }
  }
  return (
    <Dialog.Root
      open={!online}
      onOpenChange={() => undefined}
      disablePointerDismissal
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-(--scrim)" />
        <Dialog.Popup className="fixed inset-x-(--gutter) top-1/2 z-50 mx-auto flex max-w-(--auth-max) -translate-y-1/2 flex-col gap-4 rounded-(--radius-overlay) border border-border bg-popover p-(--card-pad) text-popover-foreground shadow-(--shadow-float) outline-none">
          <CloudOff className="size-6 text-muted-foreground" aria-hidden />
          <Dialog.Title className="text-(length:--text-title) font-semibold">
            Connection lost
          </Dialog.Title>
          <Dialog.Description className="text-muted-foreground">
            Go online to use the app. Your unsaved form stays here.
          </Dialog.Description>
          {failed && (
            <p
              role="status"
              className="text-(length:--text-meta) text-muted-foreground"
            >
              The server is still unavailable.
            </p>
          )}
          <LoadingButton loading={checking} onClick={() => void retry()}>
            Try again
          </LoadingButton>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
