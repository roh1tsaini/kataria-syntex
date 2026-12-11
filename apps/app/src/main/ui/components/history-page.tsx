import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { RotateCcwClock } from "lucide-react";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import type { HistoryPayload, RawEntry } from "@kataria-syntex/shared/business";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { formatReceiptWeight } from "@kataria-syntex/app-core/receipt-weights";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastError, toastUpdate } from "@kataria-syntex/app-core/toast";

import { rawFields } from "./history-diff";
import { HistoryVersionCard } from "./history-version-card";

import { fetchHistory, restoreVersion } from "@/lib/business-api";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { WorkPage } from "@/ui/components/work-page";
import { Skeleton } from "@/ui/components/motion";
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
 * first, with version, who, when, and what changed (old → new). Restore lives
 * on each older card; a restore is itself a new change, so the chain
 * stays complete. Nested above the receipt page it returns with the
 * draft intact.
 */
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
    // Keyed on the record id, not the row object: a refetched register row
    // arrives as a new object for the same record and must not wipe the list
    // that a restore just refreshed.
  }, [entry.id, load]);

  const onRestore = useCallback(
    async (version: number) => {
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
        toastUpdate("Version restored");
        onRestored();
        await load(entry.id);
      } catch (err) {
        toastError("Could not restore version", friendlyError(err));
      } finally {
        setRestoring(null);
        restorePending.current = false;
      }
    },
    [canRestore, confirm, entry.id, load, onRestored],
  );

  // Extract each version's diff fields once per loaded history, so a parent
  // re-render (for example the restoring flag) does not re-extract every card.
  const cards = useMemo(() => {
    if (!payload) return [];
    return payload.versions.map((version, index) => ({
      version: version.version,
      kind: version.kind,
      at: version.at,
      byName: version.byName,
      isCurrent: index === 0,
      before:
        version.before == null
          ? version.before
          : rawFields(version.before, payload),
      after: rawFields(version.data, payload),
    }));
  }, [payload]);

  const sender =
    entry.entryKind === "opening_stock"
      ? "Opening stock"
      : (entry.supplierName ?? "No sender recorded");
  const description = `${sender} · ${
    entry.lotNo ? `Lot ${entry.lotNo}` : "No lot"
  } · ${formatReceiptWeight(entry.netKg)}`;

  return (
    <WorkPage
      id="receipt-history"
      width="form"
      title="Change history"
      description={description}
      onBack={onBack}
    >
      <div className="history-page-body">
        <p className="mb-3 text-(length:--text-meta) text-muted-foreground">
          Saved changes are kept for 30 days.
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
            <span className="sr-only">Loading history…</span>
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
                <RotateCcwClock aria-hidden />
              </EmptyMedia>
              <EmptyTitle>No saved changes yet</EmptyTitle>
              <EmptyDescription>
                Changes to this record appear here as they are saved.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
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
                restoring={restoring === card.version}
                mutationPending={restoring !== null}
                canRestore={canRestore}
                onRestore={onRestore}
              />
            ))}
          </ol>
        )}
      </div>
      {dialog}
    </WorkPage>
  );
}
