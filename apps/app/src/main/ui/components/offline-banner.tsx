import { useEffect, useState } from "react";
import { CloudOff, TriangleAlert } from "lucide-react";
import { probeServer, useSync } from "@kataria-syntex/app-core";
import { LoadingButton } from "@/ui/components/loading-button";
import { SystemNoticeHeader } from "@/ui/components/system-notice-header";
import { Dialog, DialogContent, DialogFooter } from "@/ui/components/ui/dialog";

/**
 * Blocks work while the app cannot reach the server, so a save never fails
 * silently. Cast in the same system-notice shape as the update dialog: quiet
 * icon, one plain instruction and one retry.
 */
export function OfflineBanner() {
  const online = useSync((state) => state.online);
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState(false);
  // Reconnecting clears the stale "still unavailable" line, so the next drop
  // starts from a clean dialog instead of an old retry's verdict.
  useEffect(() => {
    if (online) setFailed(false);
  }, [online]);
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
        dragDismiss={false}
      >
        <SystemNoticeHeader
          icon={<CloudOff aria-hidden />}
          title="Connection lost"
          description="Check Wi-Fi or mobile data, then try again. Your unsaved form stays here."
        />
        {failed && (
          <p
            role="status"
            className="flex items-start gap-2 text-(length:--text-body) text-warning"
          >
            <TriangleAlert
              className="mt-0.5 size-(--icon-size) shrink-0"
              aria-hidden
            />
            <span>The server is still unavailable.</span>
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
