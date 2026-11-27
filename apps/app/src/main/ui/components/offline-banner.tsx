import { useState } from "react";
import { CloudOff } from "lucide-react";
import { probeServer, useSync } from "@kataria-syntex/app-core";
import { LoadingButton } from "@/ui/components/loading-button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";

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
    <Dialog
      open={!online}
      onOpenChange={() => undefined}
      disablePointerDismissal
    >
      <DialogContent
        presentation="form"
        className="ui-compact-dialog"
        showCloseButton={false}
      >
        <DialogHeader>
          <div className="inline-flex size-12 items-center justify-center rounded-(--radius-full) bg-muted text-muted-foreground">
            <CloudOff className="size-6" aria-hidden />
          </div>
          <DialogTitle>Connection lost</DialogTitle>
          <DialogDescription>
            Go online to use the app. Your unsaved form stays here.
          </DialogDescription>
        </DialogHeader>
        {failed && (
          <p
            role="status"
            className="text-(length:--text-body) text-muted-foreground"
          >
            The server is still unavailable.
          </p>
        )}
        <DialogFooter>
          <LoadingButton loading={checking} onClick={() => void retry()}>
            Try again
          </LoadingButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
