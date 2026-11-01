import { useCallback, useEffect, useRef, useState } from "react";

import { History, RotateCcw } from "lucide-react";
import {
  fmtKg,
  fmtRelative,
  type HistoryKind,
  type HistoryPayload,
  type HistoryVersion,
  type RawEntry,
} from "@kataria-syntex/shared";
import {
  friendlyError,
  toastError,
  toastSuccess,
} from "@kataria-syntex/app-core";

import { HistoryComparison } from "./history-comparison";
import { rawFields } from "./history-diff";

import { fetchHistory, restoreVersion } from "@/lib/business-api";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { LoadingButton } from "@/ui/components/loading-button";
import { DialogIconButton } from "@/ui/components/icon-button";
import { Skeleton } from "@/ui/components/motion";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";

/**
 * The History view: one card per version, newest first — version, who, when,
 * and what changed (old → new). Restore lives on each older card; a restore is
 * itself a new change, so the chain stays complete.
 */

const KIND_LABEL: Record<HistoryKind, string> = {
  create: "Created",
  edit: "Edited",
  delete: "Deleted",
  restore: "Restored",
};

const KIND_BADGE: Record<
  HistoryKind,
  { variant: "outline" | "destructive" | "secondary"; className?: string }
> = {
  create: {
    variant: "outline",
    className: "border-transparent bg-success-soft text-success",
  },
  edit: { variant: "outline" },
  delete: { variant: "destructive" },
  restore: {
    variant: "outline",
    className: "border-transparent bg-accent text-accent-foreground",
  },
};

function VersionCard({
  version,
  payload,
  isCurrent,
  restoring,
  mutationPending,
  onRestore,
}: {
  version: HistoryVersion;
  payload: HistoryPayload;
  isCurrent: boolean;
  /** This version is the one in flight. */
  restoring: boolean;
  /** Any restore in this list is in flight. */
  mutationPending: boolean;
  onRestore: () => void;
}) {
  const badgeConfig = KIND_BADGE[version.kind];

  return (
    <li className="history-version">
      <div className="flex flex-wrap items-center gap-2 px-3.5 pt-3.5">
        <span className="text-sm font-semibold text-foreground">
          Version {version.version}
        </span>
        <Badge variant={badgeConfig.variant} className={badgeConfig.className}>
          {KIND_LABEL[version.kind]}
        </Badge>
        {isCurrent && (
          <Badge
            variant="outline"
            className="border-transparent bg-accent text-accent-foreground"
          >
            Current
          </Badge>
        )}
        <span className="ml-auto text-xs text-muted-foreground">
          {fmtRelative(version.at, { freshLabel: "just now" })}
        </span>
      </div>
      <p className="px-3.5 pt-1 text-xs text-muted-foreground">
        {version.byName}
      </p>

      <div className="px-3.5 pb-3.5">
        <HistoryComparison
          before={
            version.before == null
              ? version.before
              : rawFields(version.before, payload)
          }
          after={rawFields(version.data, payload)}
          created={version.kind === "create"}
        />
      </div>

      {!isCurrent && (
        <div className="flex justify-end border-t border-border px-3.5 py-2.5">
          <LoadingButton
            variant="outline"
            size="sm"
            onClick={onRestore}
            disabled={mutationPending}
            loading={restoring}
            aria-label={`Restore version ${version.version}`}
            className="h-11 md:h-8"
          >
            <RotateCcw className="size-3.5" aria-hidden />
            Restore
          </LoadingButton>
        </div>
      )}
    </li>
  );
}

export function HistoryDialog({
  entry,
  open,
  onOpenChange,
  onRestored,
}: {
  /** The live record whose versions are shown; null = closed. */
  entry: RawEntry | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Runs after a restore lands, so the page refetches its list. */
  onRestored: () => void;
}) {
  const [payload, setPayload] = useState<HistoryPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState<number | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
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
    if (!open || !entry) return;
    setPayload(null);
    void load(entry.id);
    return () => {
      ++requestSequence.current;
    };
  }, [open, entry, load]);

  const onRestore = async (version: number) => {
    if (!entry || restorePending.current) return;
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

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        presentation="form"
        className="gap-0 overflow-hidden p-0"
        initialFocus={titleRef}
      >
        <DialogIconButton className="history-dialog-close top-4 right-4 md:top-5 md:right-5" />
        <DialogHeader className="history-dialog-header shrink-0 border-b border-border px-4 pt-4 pr-16 pb-3.5 md:px-5 md:pt-5 md:pb-4">
          <DialogTitle ref={titleRef} tabIndex={-1} className="outline-none">
            Entry history
          </DialogTitle>
          {entry && (
            <DialogDescription>
              <span className="font-medium text-foreground">
                {entry.supplierName}
              </span>
              {` · ${entry.lotNo ? `Lot ${entry.lotNo}` : "No lot"} · ${fmtKg(entry.netKg)} kg`}
            </DialogDescription>
          )}
        </DialogHeader>

        <div className="history-dialog-body min-h-0 flex-1 overflow-y-auto p-4 md:p-5">
          <p className="mb-3 text-xs text-muted-foreground">
            Changes are retained for 30 days.
          </p>
          {loadError ? (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-3 rounded-(--radius-overlay-inner) border border-destructive/30 bg-destructive-soft px-4 py-3 text-sm text-destructive"
            >
              {loadError}
              <Button
                variant="outline"
                size="sm"
                className="ml-auto"
                onClick={() => {
                  if (entry) void load(entry.id);
                }}
              >
                Try again
              </Button>
            </div>
          ) : payload === null ? (
            <div
              role="status"
              aria-live="polite"
              className="flex flex-col gap-3"
            >
              <span className="sr-only">Loading history</span>
              {Array.from({ length: 3 }, (_, index) => (
                <div
                  key={index}
                  aria-hidden
                  className="rounded-xl border border-border p-3.5"
                >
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
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border p-8 text-center">
              <History className="size-5 text-muted-foreground" aria-hidden />
              <p className="text-sm font-medium text-foreground">
                No versions recorded
              </p>
              <p className="text-xs text-muted-foreground">
                This entry has no saved changes yet.
              </p>
            </div>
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
                  onRestore={() => void onRestore(version.version)}
                />
              ))}
            </ol>
          )}
        </div>
        {dialog}
      </DialogContent>
    </Dialog>
  );
}
