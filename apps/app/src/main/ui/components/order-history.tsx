import { useEffect, useRef, useState } from "react";
import { History } from "lucide-react";
import { friendlyError, toastUpdate } from "@kataria-syntex/app-core";
import {
  formatOrderNumber,
  type OrderHistoryPayload,
  type OrderRecord,
} from "@kataria-syntex/shared";
import { fetchOrderHistory, restoreOrderVersion } from "@/lib/business-api";
import { useConfirm } from "@/ui/components/confirm-dialog";
import type { DiffField } from "@/ui/components/history-diff";
import { HistoryVersionCard } from "@/ui/components/history-version-card";
import { Skeleton } from "@/ui/components/motion";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Button } from "@/ui/components/ui/button";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { WorkPage } from "@/ui/components/work-page";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";

type OrderHistoryPageProps = {
  order: OrderRecord;
  canRestore: boolean;
  onBack: () => void;
  onRestored: (order: OrderRecord) => void;
};
const status = (value: string) =>
  value === "in_progress"
    ? "In progress"
    : value.charAt(0).toUpperCase() + value.slice(1);
function fields(order: OrderRecord): DiffField[] {
  const row = (
    key: string,
    label: string,
    value: string | null,
  ): DiffField => ({ key, label, value: value || "Empty" });
  return [
    row("party", "Party", order.partyName),
    row("date", "Order date", order.date),
    row("due", "Delivery date", order.dueDate),
    row(
      "type",
      "Order type",
      order.orderType === "own_yarn"
        ? "Our yarn"
        : order.orderType === "party_yarn"
          ? "Party's yarn"
          : "Not specified",
    ),
    row(
      "location",
      "Delivery location",
      [order.deliveryLocationName, order.deliveryLocationAddress]
        .filter(Boolean)
        .join(" · "),
    ),
    row("reference", "Party reference", order.partyReference),
    row("notes", "Notes", order.notes),
    row("status", "Status", status(order.status)),
    row("reason", "Status reason", order.statusReason),
    ...order.lines.map((line, index) =>
      row(
        `line:${index}`,
        `Item ${index + 1}`,
        [
          line.denier,
          line.colorName || "Undyed / Raw",
          line.targetKg === null ? null : `Target ${line.targetKg} kg`,
          line.targetCones === null ? null : `Target ${line.targetCones} cones`,
          status(line.status),
          line.statusReason,
          line.notes,
        ]
          .filter(Boolean)
          .join(" · "),
      ),
    ),
  ];
}
/**
 * Order change history: the same shared version cards as raw material and
 * masters, newest first, with one Restore action on older versions.
 */
export function OrderHistoryPage({
  order,
  canRestore,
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
    void fetchOrderHistory(order.id)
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
  }, [order.id, reload]);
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
    setRestoring(version);
    setError(null);
    try {
      const restored = await restoreOrderVersion(order.id, version);
      onRestored(restored);
      setHistory(null);
      toastUpdate("Version restored");
      try {
        setHistory(await fetchOrderHistory(order.id));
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
  }
  return (
    <WorkPage
      id="order-history"
      width="standard"
      title="History"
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
            aria-label="Loading history"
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
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <History aria-hidden />
              </EmptyMedia>
              <EmptyTitle>No saved changes yet</EmptyTitle>
            </EmptyHeader>
          </Empty>
        ) : (
          <ol className="flex flex-col gap-3">
            {history?.versions.map((version, index) => (
              <HistoryVersionCard
                key={version.version}
                version={version.version}
                kind={version.kind}
                at={version.at}
                byName={version.byName}
                isCurrent={index === 0}
                before={
                  version.before == null
                    ? version.before
                    : fields(version.before)
                }
                after={fields(version.data)}
                canRestore={canRestore}
                restoring={restoring === version.version}
                mutationPending={saving}
                onRestore={() => void restore(version.version)}
              />
            ))}
          </ol>
        )}
      </div>
      {dialog}
    </WorkPage>
  );
}
