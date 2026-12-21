import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { toastUpdate } from "@kataria-syntex/app-core/toast";
import { formatOrderNumber } from "@kataria-syntex/shared/orders-core";
import type {
  OrderHistoryPayload,
  OrderRecord,
} from "@kataria-syntex/shared/orders";
import { fetchOrderHistory, restoreOrderVersion } from "@/lib/business-api";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { orderFields } from "@/ui/components/history-diff";
import { HistoryEmpty } from "@/ui/components/history-empty";
import { HistoryVersionCard } from "@/ui/components/history-version-card";
import { Skeleton } from "@/ui/components/motion";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Button } from "@/ui/components/ui/button";
import { WorkPage } from "@/ui/components/work-page";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";

type OrderHistoryPageProps = {
  order: OrderRecord;
  onBack: () => void;
  onRestored: (order: OrderRecord) => void;
};
/**
 * Order change history: the shared version cards, newest first, with one
 * Restore action on older versions.
 */
export function OrderHistoryPage({
  order,
  onBack,
  onRestored,
}: OrderHistoryPageProps) {
  const [history, setHistory] = useState<OrderHistoryPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState<number | null>(null);
  const [reload, setReload] = useState(0);
  const pending = useRef(false);
  const saving = restoring !== null;
  const { confirm, dialog } = useConfirm();
  usePendingSaveGuard(saving);
  useEffect(() => {
    let alive = true;
    void fetchOrderHistory(order.companyId, order.id)
      .then((result) => {
        if (alive) {
          setHistory(result);
          setError(null);
        }
      })
      .catch((cause: unknown) => {
        if (alive) setError(friendlyError(cause));
      });
    return () => {
      alive = false;
    };
  }, [order.companyId, order.id, reload]);
  const restore = useCallback(
    async (version: number) => {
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
      setRestoring(version);
      setError(null);
      try {
        const restored = await restoreOrderVersion(
          order.companyId,
          order.id,
          version,
        );
        onRestored(restored);
        setHistory(null);
        toastUpdate("Version restored");
        try {
          setHistory(await fetchOrderHistory(order.companyId, order.id));
        } catch (cause) {
          setError(
            `Version restored. Could not refresh history. ${friendlyError(cause)}`,
          );
        }
      } catch (cause) {
        setError(friendlyError(cause));
      } finally {
        pending.current = false;
        setRestoring(null);
      }
    },
    [confirm, order.companyId, order.id, onRestored],
  );

  // Extract each version's diff fields once per loaded history, so a parent
  // re-render does not re-extract every card.
  const cards = useMemo(() => {
    if (!history) return [];
    return history.versions.map((version, index) => ({
      version: version.version,
      kind: version.kind,
      at: version.at,
      byName: version.byName,
      isCurrent: index === 0,
      before:
        version.before == null ? version.before : orderFields(version.before),
      after: orderFields(version.data),
    }));
  }, [history]);
  return (
    <WorkPage
      id="order-history"
      width="compact"
      title="Change history"
      description={`${formatOrderNumber(order.number)} · ${order.partyName}`}
      onBack={() => {
        if (!pending.current) onBack();
      }}
      backDisabled={saving}
    >
      <div className="history-page-body">
        <p className="mb-3 text-(length:--text-meta) text-muted-foreground">
          Saved changes are kept for 30 days.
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
        {history === null && !error ? (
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
        ) : history?.versions.length === 0 ? (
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
                canRestore
                restoring={restoring === card.version}
                mutationPending={saving}
                onRestore={restore}
              />
            ))}
          </ol>
        )}
      </div>
      {dialog}
    </WorkPage>
  );
}
