import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
} from "react";

import { History, RotateCcw } from "lucide-react";
import {
  canWork,
  fmtRelative,
  type HistoryKind,
  type HistoryPayload,
  type HistoryVersion,
  type RawEntry,
} from "@kataria-syntex/shared";
import {
  friendlyError,
  formatReceiptWeight,
  toastError,
  toastSuccess,
  useAuth,
} from "@kataria-syntex/app-core";

import { HistoryComparison } from "./history-comparison";
import { rawFields } from "./history-diff";

import { fetchHistory, restoreVersion } from "@/lib/business-api";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { LoadingButton } from "@/ui/components/loading-button";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { WorkPage } from "@/ui/components/work-page";
import { Skeleton } from "@/ui/components/motion";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";

/**
 * The dedicated entry-history work page: one card per version, newest
 * first — version, who, when, and what changed (old → new). Restore lives
 * on each older card; a restore is itself a new change, so the chain
 * stays complete. Nested above the receipt page it returns with the
 * draft intact.
 */

const KIND_LABEL: Record<HistoryKind, string> = {
  create: "Created",
  edit: "Edited",
  delete: "Deleted",
  restore: "Restored",
};

const KIND_BADGE = {
  create: "success",
  edit: "outline",
  delete: "destructive",
  restore: "default",
} satisfies Record<HistoryKind, ComponentProps<typeof Badge>["variant"]>;

function VersionCard({
  version,
  payload,
  isCurrent,
  restoring,
  mutationPending,
  canRestore,
  onRestore,
}: {
  version: HistoryVersion;
  payload: HistoryPayload;
  isCurrent: boolean;
  /** This version is the one in flight. */
  restoring: boolean;
  /** Any restore in this list is in flight. */
  mutationPending: boolean;
  canRestore: boolean;
  onRestore: () => void;
}) {
  return (
    <li className="history-version">
      <div className="flex flex-wrap items-center gap-(--space-inline)">
        <span className="text-sm font-semibold text-foreground">
          Version {version.version}
        </span>
        <Badge variant={KIND_BADGE[version.kind]}>
          {KIND_LABEL[version.kind]}
        </Badge>
        {isCurrent && <Badge>Current</Badge>}
        <span className="ml-auto text-(length:--text-meta) text-muted-foreground">
          {fmtRelative(version.at, { freshLabel: "just now" })}
        </span>
      </div>
      <p className="mt-(--space-unit) text-(length:--text-meta) wrap-anywhere text-muted-foreground">
        {version.byName}
      </p>

      <HistoryComparison
        before={
          version.before == null
            ? version.before
            : rawFields(version.before, payload)
        }
        after={rawFields(version.data, payload)}
        created={version.kind === "create"}
      />

      {!isCurrent && canRestore && (
        <div className="mt-(--surface-padding) flex justify-end border-t border-border pt-(--surface-padding)">
          <LoadingButton
            variant="outline"
            size="sm"
            onClick={onRestore}
            disabled={mutationPending}
            loading={restoring}
            aria-label={`Restore version ${version.version}`}
          >
            <RotateCcw aria-hidden />
            <span>Restore</span>
          </LoadingButton>
        </div>
      )}
    </li>
  );
}

export function HistoryPage({
  entry,
  onBack,
  onRestored,
}: {
  /** The live record whose versions are shown; the page is mounted while set. */
  entry: RawEntry;
  onBack: () => void;
  /** Runs after a restore lands, so the parent refetches its list. */
  onRestored: () => void;
}) {
  const user = useAuth((state) => state.user);
  const canRestore =
    canWork(user, "receipts.manage") && canWork(user, "history.restore");
  const [payload, setPayload] = useState<HistoryPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState<number | null>(null);

  const requestSequence = useRef(0);
  const restorePending = useRef(false);
  const { confirm, dialog } = useConfirm();

  const load = useCallback(async (id: string) => {
    const sequence = ++requestSequence.current;
    setLoadError(null);
    try {
      const response = await fetchHistory(id);
      if (sequence === requestSequence.current) setPayload(response);
    } catch (err) {
      if (sequence === requestSequence.current)
        setLoadError(friendlyError(err, "Could not load history."));
    }
  }, []);

  useEffect(() => {
    setPayload(null);
    void load(entry.id);
    return () => {
      requestSequence.current += 1;
    };
  }, [entry, load]);

  const onRestore = async (version: number) => {
    if (!canRestore || restorePending.current) return;
    restorePending.current = true;
    const approved = await confirm({
      title: `Restore version ${version}?`,
      description: "The saved details will become a new change.",
      confirmLabel: "Restore version",
    });
    if (!approved) {
      restorePending.current = false;
      return;
    }
    setRestoring(version);
    try {
      await restoreVersion(entry.id, version);
      toastSuccess("Restored.");
      onRestored();
      await load(entry.id);
    } catch (err) {
      toastError("Could not restore version", friendlyError(err));
    } finally {
      setRestoring(null);
      restorePending.current = false;
    }
  };

  const description = `${entry.supplierName ?? "No sender recorded"} · ${
    entry.lotNo ? `Lot ${entry.lotNo}` : "No lot"
  } · ${formatReceiptWeight(entry.netKg)}`;

  return (
    <WorkPage
      id="receipt-history"
      width="standard"
      title="Entry history"
      description={description}
      onBack={onBack}
    >
      <div className="history-page-body">
        <p className="mb-3 text-xs text-muted-foreground">
          Changes are retained for 30 days.
        </p>
        {loadError ? (
          <ScreenNotice
            tone="error"
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  void load(entry.id);
                }}
              >
                Try again
              </Button>
            }
          >
            {loadError}
          </ScreenNotice>
        ) : payload === null ? (
          <div role="status" aria-live="polite" className="flex flex-col gap-3">
            <span className="sr-only">Loading history</span>
            {Array.from({ length: 3 }, (_, index) => (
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
        ) : payload.versions.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <History aria-hidden />
              </EmptyMedia>
              <EmptyTitle>No versions recorded</EmptyTitle>
            </EmptyHeader>
          </Empty>
        ) : (
          <ol className="flex flex-col gap-3">
            {payload.versions.map((version, index) => (
              <VersionCard
                key={version.version}
                version={version}
                payload={payload}
                isCurrent={index === 0}
                restoring={restoring === version.version}
                mutationPending={restoring !== null}
                canRestore={canRestore}
                onRestore={() => void onRestore(version.version)}
              />
            ))}
          </ol>
        )}
      </div>
      {dialog}
    </WorkPage>
  );
}
