import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastUpdate } from "@kataria-syntex/app-core/toast";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import type {
  MasterRecord,
  MasterVersion,
} from "@kataria-syntex/shared/masters";
import { fetchMasterHistory, restoreMasterVersion } from "@/lib/business-api";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { CloseButton } from "@/ui/components/icon-button";
import { masterFields } from "./history-diff";
import { HistoryEmpty } from "./history-empty";
import { HistoryVersionCard } from "./history-version-card";
import { useMasters } from "@/store/masters";
import { Skeleton } from "@/ui/components/motion";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import "@/ui/styles/masters.css";

export function MasterHistoryPage({
  record,
  onBack,
  onRestored,
}: {
  record: MasterRecord;
  onBack: () => void;
  onRestored: (record: MasterRecord) => void;
}) {
  const user = useAuth((state) => state.user);
  const canRestore =
    canWork(user, "masters.manage") && canWork(user, "history.restore");
  const parties = useMasters((state) => state.parties);
  const qualities = useMasters((state) => state.qualities);
  const [versions, setVersions] = useState<MasterVersion[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [restoringVersion, setRestoringVersion] = useState<number | null>(null);
  const pending = useRef(false);
  // The load below is keyed on the record's id: a refetched register row
  // arrives as a new object for the same record and must not refetch history.
  const recordRef = useRef(record);
  recordRef.current = record;
  const saving = restoringVersion !== null;
  // Restoring a version holds the browser-history trap until it lands.
  usePendingSaveGuard(saving);
  const { confirm, dialog } = useConfirm();
  useEffect(() => {
    let alive = true;
    void fetchMasterHistory(recordRef.current)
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
  }, [record.id, record.kind, reload]);

  const restore = useCallback(
    async (version: number) => {
      if (!canRestore || pending.current) return;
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
      setRestoringVersion(version);
      setError(null);
      try {
        const result = await restoreMasterVersion(record, version);
        onRestored(result.record);
        setVersions(null);
        toastUpdate("Version restored");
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
        setRestoringVersion(null);
      }
    },
    [canRestore, confirm, record, onRestored],
  );

  // Extract each version's diff fields once per loaded history and lookup
  // change, so a parent re-render does not re-extract every card.
  const cards = useMemo(
    () =>
      (versions ?? []).map((version, index) => ({
        version: version.version,
        kind: version.kind,
        at: version.at,
        byName: version.byName,
        isCurrent: index === 0,
        before:
          version.before == null
            ? version.before
            : masterFields(version.before, parties, qualities),
        after: masterFields(version.data, parties, qualities),
      })),
    [versions, parties, qualities],
  );
  const requestBack = () => {
    if (pending.current) return;
    onBack();
  };
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) requestBack();
      }}
    >
      <DialogContent
        presentation="form"
        className="master-dialog master-history-dialog"
        showCloseButton={false}
        data-work-page="master-history"
        aria-describedby={undefined}
      >
        {dialog}
        <div className="master-dialog-header">
          <DialogTitle>Change history</DialogTitle>
          <DialogClose
            render={
              <CloseButton className="master-dialog-close" disabled={saving} />
            }
          />
        </div>
        <div className="master-dialog-body">
          <div className="history-page-body">
            <p className="mb-3 text-(length:--text-meta) text-muted-foreground">
              {versions?.[0]?.data.name ?? record.name} · Saved changes are kept
              for 30 days.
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
                aria-label="Loading history…"
                className="flex flex-col gap-3"
              >
                {Array.from({ length: 2 }, (_, index) => (
                  <div key={index} aria-hidden className="history-version">
                    <div className="flex items-center gap-2">
                      <Skeleton className="h-4 w-24" />
                      <Skeleton className="h-5 w-16 rounded-full" />
                      <Skeleton className="ml-auto h-3 w-16" />
                    </div>
                    <Skeleton className="mt-2 h-3 w-28" />
                    <Skeleton className="mt-3 h-12 w-full" />
                  </div>
                ))}
              </div>
            ) : versions?.length === 0 ? (
              <HistoryEmpty />
            ) : (
              <ol className="flex flex-col gap-3">
                {cards.map((card) => (
                  <HistoryVersionCard
                    key={card.version}
                    version={card.version}
                    kind={card.kind}
                    at={card.at}
                    byName={card.byName}
                    isCurrent={card.isCurrent}
                    before={card.before}
                    after={card.after}
                    canRestore={canRestore}
                    restoring={restoringVersion === card.version}
                    mutationPending={saving}
                    onRestore={restore}
                  />
                ))}
              </ol>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
