import { useEffect, useRef, useState } from "react";
import { friendlyError } from "@kataria-syntex/app-core";
import {
  formatOrderNumber,
  type OrderHistoryPayload,
  type OrderRecord,
} from "@kataria-syntex/shared";
import { fetchOrderHistory, restoreOrderVersion } from "@/lib/business-api";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { HistoryComparison } from "@/ui/components/history-comparison";
import type { DiffField } from "@/ui/components/history-diff";
import { LoadingButton } from "@/ui/components/loading-button";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Button } from "@/ui/components/ui/button";
import { WorkPage } from "@/ui/components/work-page";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";

export type OrderHistoryPageProps = {
  orderId: string;
  orderNumber: number;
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
export function OrderHistoryPage({
  orderId,
  orderNumber,
  canRestore,
  onBack,
  onRestored,
}: OrderHistoryPageProps) {
  const [history, setHistory] = useState<OrderHistoryPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [reload, setReload] = useState(0);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const { confirm, dialog } = useConfirm();
  usePendingSaveGuard(saving);
  useEffect(() => {
    let alive = true;
    void fetchOrderHistory(orderId)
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
  }, [orderId, reload]);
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
      const result = await restoreOrderVersion(orderId, version);
      onRestored(result);
      setSelected(null);
      setReload((value) => value + 1);
    } catch (cause) {
      setError(friendlyError(cause));
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }
  return (
    <WorkPage
      id="order-history"
      width="standard"
      title="History"
      description={formatOrderNumber(orderNumber)}
      onBack={() => {
        if (!pending.current) onBack();
      }}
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
                onClick={() => setReload((value) => value + 1)}
              >
                Try again
              </Button>
            }
          >
            {error}
          </ScreenNotice>
        )}
        {!history && !error && <p role="status">Loading history…</p>}
        {history?.versions.length === 0 && <p>No saved changes yet.</p>}
        {history?.versions.map((version, index) => (
          <section key={version.version} className="master-subsection">
            <div className="master-section-heading">
              <div>
                <h3 className="form-section-title">
                  Version {version.version} ·{" "}
                  {version.kind === "create"
                    ? "Created"
                    : version.kind === "restore"
                      ? "Restored"
                      : version.kind === "delete"
                        ? "Deleted"
                        : "Edited"}
                  {index === 0 ? " · Current" : ""}
                </h3>
                <p className="text-muted-foreground">
                  {version.byName} ·{" "}
                  {new Date(version.at).toLocaleString("en-IN")}
                </p>
              </div>
              <Button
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
                      : fields(version.before)
                  }
                  after={fields(version.data)}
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
                      Restore this version
                    </LoadingButton>
                  </div>
                )}
              </>
            )}
          </section>
        ))}
      </div>
      {dialog}
    </WorkPage>
  );
}
