import { useEffect, useRef, useState } from "react";
import { friendlyError, toastSuccess } from "@kataria-syntex/app-core";
import type { MasterRecord, MasterVersion } from "@kataria-syntex/shared";
import { fetchMasterHistory, restoreMasterVersion } from "@/lib/business-api";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { DialogIconButton } from "@/ui/components/icon-button";
import { LoadingButton } from "@/ui/components/loading-button";
import { HistoryComparison } from "./history-comparison";
import { masterFields } from "./history-diff";
import { useMasters } from "@/store/masters";
import { Skeleton } from "@/ui/components/motion";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";

export function MasterHistoryDialog({
  record,
  open,
  onOpenChange,
  onRestored,
}: {
  record: MasterRecord;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRestored: (record: MasterRecord) => void;
}) {
  const parties = useMasters((state) => state.parties);
  const [versions, setVersions] = useState<MasterVersion[] | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const { confirm, dialog } = useConfirm();
  useEffect(() => {
    if (!open) return;
    let alive = true;
    void fetchMasterHistory(record)
      .then((result) => {
        if (alive) {
          setVersions(result.versions);
          setError(null);
        }
      })
      .catch((cause: unknown) => {
        if (alive) setError(friendlyError(cause));
      });
    return () => {
      alive = false;
    };
  }, [record, open, reload]);

  async function restore(version: number) {
    if (pending.current) return;
    pending.current = true;
    const approved = await confirm({
      title: `Restore version ${version}?`,
      description:
        "These details will become a new version. The full history stays available.",
      confirmLabel: "Restore version",
    });
    if (!approved) {
      pending.current = false;
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const result = await restoreMasterVersion(record, version);
      onRestored(result.record);
      setSelected(null);
      setVersions(null);
      toastSuccess("Version restored");
      try {
        const history = await fetchMasterHistory(result.record);
        setVersions(history.versions);
      } catch (cause) {
        setError(
          `Version restored. Could not refresh history. ${friendlyError(cause)}`,
        );
      }
    } catch (cause) {
      setError(friendlyError(cause));
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!pending.current) onOpenChange(next);
      }}
    >
      <DialogContent
        presentation="form"
        showCloseButton={false}
        className="master-dialog gap-0 overflow-hidden p-0"
      >
        <DialogHeader className="receipt-form-header">
          <div className="receipt-form-heading">
            <DialogTitle>History</DialogTitle>
            <DialogDescription className="break-words">
              {versions?.[0]?.data.name ?? record.name}
            </DialogDescription>
          </div>
          <DialogIconButton className="receipt-form-close" disabled={saving} />
        </DialogHeader>
        <div className="master-form-content min-h-0 overflow-y-auto">
          <p className="mb-3 text-xs text-muted-foreground">
            Changes are retained for 30 days.
          </p>
          {error && (
            <ScreenNotice
              tone="error"
              action={
                <Button
                  size="sm"
                  variant="outline"
                  disabled={saving}
                  onClick={() => setReload((value) => value + 1)}
                >
                  Try again
                </Button>
              }
            >
              {error}
            </ScreenNotice>
          )}
          {versions === null && !error ? (
            <div
              role="status"
              aria-label="Loading history"
              className="space-y-3"
            >
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          ) : versions?.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No saved changes yet.
            </p>
          ) : (
            versions?.map((version, index) => (
              <section key={version.version} className="master-subsection">
                <div className="master-section-heading">
                  <div className="min-w-0">
                    <h3 className="text-sm font-medium">
                      Version {version.version} ·{" "}
                      {version.kind === "create"
                        ? "Created"
                        : version.kind === "restore"
                          ? "Restored"
                          : "Edited"}
                      {index === 0 ? " · Current" : ""}
                    </h3>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {version.byName} ·{" "}
                      {new Date(version.at).toLocaleString("en-IN")}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-expanded={selected === version.version}
                    onClick={() =>
                      setSelected(
                        selected === version.version ? null : version.version,
                      )
                    }
                  >
                    View details
                  </Button>
                </div>
                {selected === version.version && (
                  <>
                    <HistoryComparison
                      before={
                        version.before == null
                          ? version.before
                          : masterFields(version.before, parties)
                      }
                      after={masterFields(version.data, parties)}
                      created={version.kind === "create"}
                    />
                    {index > 0 && (
                      <LoadingButton
                        variant="outline"
                        loading={saving}
                        onClick={() => void restore(version.version)}
                      >
                        Restore this version
                      </LoadingButton>
                    )}
                  </>
                )}
              </section>
            ))
          )}
        </div>
        {dialog}
      </DialogContent>
    </Dialog>
  );
}
