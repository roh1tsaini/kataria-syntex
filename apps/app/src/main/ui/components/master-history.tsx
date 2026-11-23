import { useEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import { friendlyError, toastUpdate, useAuth } from "@kataria-syntex/app-core";
import {
  canWork,
  type MasterRecord,
  type MasterVersion,
} from "@kataria-syntex/shared";
import { fetchMasterHistory, restoreMasterVersion } from "@/lib/business-api";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { LoadingButton } from "@/ui/components/loading-button";
import { WorkPage } from "@/ui/components/work-page";
import { HistoryComparison } from "./history-comparison";
import { masterFields } from "./history-diff";
import { useMasters } from "@/store/masters";
import { Skeleton } from "@/ui/components/motion";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Button } from "@/ui/components/ui/button";
import { Empty, EmptyHeader, EmptyTitle } from "@/ui/components/ui/empty";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";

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
  const [versions, setVersions] = useState<MasterVersion[] | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  // Restoring a version holds the browser-history trap until it lands.
  usePendingSaveGuard(saving);
  const { confirm, dialog } = useConfirm();
  useEffect(() => {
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
  }, [record, reload]);

  async function restore(version: number) {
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
    setSaving(true);
    setError(null);
    try {
      const result = await restoreMasterVersion(record, version);
      onRestored(result.record);
      setSelected(null);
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
      setSaving(false);
    }
  }
  const requestBack = () => {
    if (pending.current) return;
    onBack();
  };
  return (
    <WorkPage
      id="master-history"
      width="standard"
      title="History"
      description={versions?.[0]?.data.name ?? record.name}
      onBack={requestBack}
      backDisabled={saving}
    >
      <div className="flex min-w-0 flex-col gap-3">
        <p className="text-(length:--text-meta) text-muted-foreground">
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
          <div role="status" aria-label="Loading history" className="space-y-3">
            <Skeleton className="h-16 w-full rounded-(--radius-surface)" />
            <Skeleton className="h-16 w-full rounded-(--radius-surface)" />
          </div>
        ) : versions?.length === 0 ? (
          <Empty className="border border-border bg-card px-4 py-6">
            <EmptyHeader>
              <EmptyTitle className="text-(length:--text-body)">
                No saved changes yet.
              </EmptyTitle>
            </EmptyHeader>
          </Empty>
        ) : (
          versions?.map((version, index) => (
            <section key={version.version} className="master-subsection">
              <div className="master-section-heading">
                <div className="min-w-0">
                  <h3 className="form-section-title">
                    Version {version.version} ·{" "}
                    {version.kind === "create"
                      ? "Created"
                      : version.kind === "restore"
                        ? "Restored"
                        : "Edited"}
                    {index === 0 ? " · Current" : ""}
                  </h3>
                  <p className="mt-1 text-(length:--text-meta) wrap-anywhere text-muted-foreground">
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
                  {index > 0 && canRestore && (
                    <div className="flex justify-end border-t border-border pt-3">
                      <LoadingButton
                        variant="outline"
                        size="sm"
                        loading={saving}
                        onClick={() => void restore(version.version)}
                      >
                        <RotateCcw aria-hidden />
                        Restore this version
                      </LoadingButton>
                    </div>
                  )}
                </>
              )}
            </section>
          ))
        )}
      </div>
      {dialog}
    </WorkPage>
  );
}
