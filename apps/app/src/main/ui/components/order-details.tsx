import { useRef, useState } from "react";
import { FileQuestion } from "lucide-react";
import { ApiError, fmtDateTime, friendlyError } from "@kataria-syntex/app-core";
import {
  fmtDay,
  fmtKg,
  formatOrderNumber,
  type OrderRecord,
  type OrderStatus,
  type OrderStatusAction,
  type OrderYarnType,
} from "@kataria-syntex/shared";
import { changeOrderStatus, deleteOrder } from "@/lib/business-api";
import { orderStatusBadgeVariant } from "@/ui/lib/order-status";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { useConfirm } from "./confirm-dialog";
import { LoadingButton } from "./loading-button";
import { MoreMenu, type MoreMenuItem } from "./more-menu";
import { ScreenNotice } from "./screen-notice";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "./ui/empty";
import { Field, FieldLabel } from "./ui/field";
import { Textarea } from "./ui/textarea";
import { WorkPage } from "./work-page";
import "@/ui/styles/job-work.css";

type OrderDetailsPageProps = {
  order: OrderRecord;
  canManage: boolean;
  onBack: () => void;
  onEdit: () => void;
  onHistory: () => void;
  onUpdated: (order: OrderRecord) => void;
  onDeleted: () => void;
  onReload: () => Promise<void>;
};

export function orderStatusLabel(status: OrderStatus): string {
  return {
    open: "Open",
    in_progress: "In progress",
    completed: "Completed",
    cancelled: "Cancelled",
  }[status];
}
export function orderTypeLabel(type: OrderYarnType): string {
  return type === "own_yarn" ? "Our yarn" : "Party's yarn";
}
/** A load failure that can never succeed on retry is not an error state. */
export type OrderLoadFailure =
  { kind: "missing" } | { kind: "error"; message: string };
/**
 * A 404 means the order is gone for good, so it opens the not-found state
 * instead of a Retry button that would fail every time.
 */
export function orderLoadFailure(cause: unknown): OrderLoadFailure {
  return cause instanceof ApiError && cause.code === "not_found"
    ? { kind: "missing" }
    : { kind: "error", message: friendlyError(cause) };
}
/** Deleted or missing order: say what happened and offer the way back. */
export function OrderNotAvailablePage({ onBack }: { onBack: () => void }) {
  return (
    <WorkPage
      id="order-not-available"
      width="compact"
      title="Order"
      onBack={onBack}
    >
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FileQuestion aria-hidden />
          </EmptyMedia>
          <EmptyTitle>Order not found</EmptyTitle>
          <EmptyDescription>
            This order was deleted, or the link is out of date. Deleted orders
            stay in the Recycle bin for 30 days.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" onClick={onBack}>
            Back to orders
          </Button>
        </EmptyContent>
      </Empty>
    </WorkPage>
  );
}
type PendingAction =
  | {
      label: string;
      target: "order";
      status: "completed" | "cancelled";
      cancelScope?: "remaining" | "all";
    }
  | {
      label: string;
      target: "line";
      lineId: string;
      status: "completed" | "cancelled";
    };
function Status({
  status,
  reason,
  at,
}: {
  status: OrderStatus;
  reason: string | null;
  at: string | null;
}) {
  return (
    <>
      <Badge variant={orderStatusBadgeVariant(status)} className="status-badge">
        {orderStatusLabel(status)}
      </Badge>
      {reason && (
        <p className="mt-1 text-(length:--text-body) whitespace-pre-wrap wrap-anywhere">
          {reason}
        </p>
      )}
      {at && (
        <p className="mt-1 text-(length:--text-meta) text-muted-foreground">
          Changed <time dateTime={at}>{fmtDateTime(at)}</time>
        </p>
      )}
    </>
  );
}
export function OrderDetailsPage({
  order,
  canManage,
  onBack,
  onEdit,
  onHistory,
  onUpdated,
  onDeleted,
  onReload,
}: OrderDetailsPageProps) {
  const phone = useFormFactor();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [reason, setReason] = useState("");
  const { confirm, dialog } = useConfirm();
  usePendingSaveGuard(busy);
  const report = (cause: unknown) => {
    if (cause instanceof ApiError && cause.code === "order_revision_conflict") {
      setConflict(true);
      setError(
        "This order changed elsewhere. Reload it before making changes.",
      );
    } else setError(friendlyError(cause));
  };
  const change = async (action: OrderStatusAction) => {
    if (!canManage || busyRef.current || conflict) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const updated = await changeOrderStatus(order.id, action);
      setPending(null);
      setReason("");
      onUpdated(updated);
    } catch (cause) {
      report(cause);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const start = (action: PendingAction) => {
    setReason("");
    setPending(action);
  };
  const submit = () => {
    if (!pending) return;
    const common = {
      status: pending.status,
      reason: reason.trim() || null,
      revision: order.revision,
    };
    void change(
      pending.target === "line"
        ? { ...common, target: "line", lineId: pending.lineId }
        : {
            ...common,
            target: "order",
            ...(pending.cancelScope
              ? { cancelScope: pending.cancelScope }
              : {}),
          },
    );
  };
  const remove = async () => {
    if (!canManage || busyRef.current || conflict) return;
    const approved = await confirm({
      title: "Delete order?",
      description:
        "This order moves to the Recycle bin for 30 days. Its order number is never reused.",
      confirmLabel: "Delete order",
      destructive: true,
    });
    if (!approved || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await deleteOrder(order.id, order.revision);
      onDeleted();
    } catch (cause) {
      report(cause);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const reload = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await onReload();
      setConflict(false);
      setError(null);
      setPending(null);
      setReason("");
    } catch (cause) {
      setError(friendlyError(cause));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const lines = [...order.lines].sort((a, b) => a.position - b.position);
  const hasOpen = lines.some((line) => line.status === "open");
  const active = lines.some(
    (line) => line.status === "open" || line.status === "in_progress",
  );
  const completed = lines.some((line) => line.status === "completed");
  const canReopen = lines.some(
    (line) => line.status === "completed" || line.status === "cancelled",
  );
  const primaryAction = hasOpen
    ? "in_progress"
    : active
      ? "completed"
      : canReopen
        ? "reopen"
        : null;
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const overdue =
    order.dueDate !== null &&
    order.dueDate < today &&
    (order.status === "open" || order.status === "in_progress");
  const disabled = busy || conflict;
  const multiLine = lines.length > 1;
  const hasCancellable = lines.some((line) => line.status !== "cancelled");
  const primary = canManage ? (
    primaryAction === "in_progress" ? (
      <Button
        disabled={disabled}
        onClick={() =>
          void change({
            target: "order",
            status: "in_progress",
            reason: null,
            revision: order.revision,
          })
        }
      >
        Mark in progress
      </Button>
    ) : primaryAction === "completed" ? (
      <Button
        disabled={disabled}
        onClick={() =>
          start({
            label: "Complete order",
            target: "order",
            status: "completed",
          })
        }
      >
        Complete order
      </Button>
    ) : primaryAction === "reopen" ? (
      <Button
        disabled={disabled}
        onClick={() =>
          void change({
            target: "order",
            status: "open",
            reason: null,
            revision: order.revision,
          })
        }
      >
        Reopen order
      </Button>
    ) : (
      <Button disabled={disabled} onClick={onEdit}>
        Edit order
      </Button>
    )
  ) : null;
  const moreItems: MoreMenuItem[] = [
    ...(canManage && active && primaryAction !== "completed"
      ? [
          {
            id: "complete-order",
            label: "Complete order",
            disabled,
            onSelect: () =>
              start({
                label: "Complete order",
                target: "order",
                status: "completed",
              }),
          },
        ]
      : []),
    ...(canManage && canReopen && primaryAction !== "reopen"
      ? [
          {
            id: "reopen-order",
            label: "Reopen order",
            disabled,
            onSelect: () =>
              void change({
                target: "order",
                status: "open",
                reason: null,
                revision: order.revision,
              }),
          },
        ]
      : []),
    ...(canManage && primaryAction !== null
      ? [
          {
            id: "edit-order",
            label: "Edit order",
            disabled,
            onSelect: onEdit,
          },
        ]
      : []),
    {
      id: "history",
      label: "History",
      disabled: busy,
      onSelect: onHistory,
    },
    ...(canManage && hasCancellable
      ? completed && active
        ? [
            {
              id: "cancel-remaining",
              label: "Cancel remaining lines",
              destructive: true,
              disabled,
              onSelect: () =>
                start({
                  label: "Cancel remaining lines",
                  target: "order",
                  status: "cancelled",
                  cancelScope: "remaining",
                }),
            },
            {
              id: "cancel-all",
              label: "Cancel entire order",
              destructive: true,
              disabled,
              onSelect: () =>
                start({
                  label: "Cancel entire order",
                  target: "order",
                  status: "cancelled",
                  cancelScope: "all",
                }),
            },
          ]
        : [
            {
              id: "cancel-order",
              label: "Cancel order",
              destructive: true,
              disabled,
              onSelect: () =>
                start({
                  label: "Cancel order",
                  target: "order",
                  status: "cancelled",
                  cancelScope: "all",
                }),
            },
          ]
      : []),
  ];
  const actions = (
    <>
      <MoreMenu items={moreItems} label="More order actions" disabled={busy} />
      {primary}
    </>
  );
  return (
    <WorkPage
      id="order-details"
      width="compact"
      title={order.partyName}
      description={formatOrderNumber(order.number)}
      onBack={onBack}
      backDisabled={busy}
    >
      {error && (
        <ScreenNotice
          tone="error"
          action={
            conflict ? (
              <LoadingButton
                variant="outline"
                size="sm"
                loading={busy}
                onClick={() => void reload()}
              >
                Reload order
              </LoadingButton>
            ) : undefined
          }
        >
          {error}
        </ScreenNotice>
      )}
      <section className="ui-surface job-summary" aria-label="Order summary">
        <div className="job-summary-head">
          <div className="job-summary-lead">
            <span className="job-summary-label">Status</span>
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant={orderStatusBadgeVariant(order.status)}
                className="status-badge"
                data-status={order.status}
              >
                {orderStatusLabel(order.status)}
              </Badge>
              {overdue && (
                <Badge variant="destructive" className="status-badge">
                  Overdue
                </Badge>
              )}
            </div>
          </div>
          {!phone && (primary || moreItems.length > 0) && (
            <div className="job-summary-actions">{actions}</div>
          )}
        </div>
        <dl className="job-facts">
          <div>
            <dt>Order date</dt>
            <dd>{fmtDay(order.date)}</dd>
          </div>
          <div>
            <dt>Due / Delivery date</dt>
            <dd className={order.dueDate ? undefined : "text-muted-foreground"}>
              {order.dueDate ? fmtDay(order.dueDate) : "No due date"}
            </dd>
          </div>
          {order.orderType && (
            <div>
              <dt>Order type</dt>
              <dd>{orderTypeLabel(order.orderType)}</dd>
            </div>
          )}
          {(order.deliveryLocationName || order.deliveryLocationAddress) && (
            <div>
              <dt>Delivery location</dt>
              <dd>
                {[order.deliveryLocationName, order.deliveryLocationAddress]
                  .filter(Boolean)
                  .join(" · ")}
              </dd>
            </div>
          )}
          {order.partyReference && (
            <div>
              <dt>Party reference / PO</dt>
              <dd>{order.partyReference}</dd>
            </div>
          )}
          {order.statusChangedAt && (
            <div>
              <dt>Status changed</dt>
              <dd>
                <time dateTime={order.statusChangedAt}>
                  {fmtDateTime(order.statusChangedAt)}
                </time>
              </dd>
            </div>
          )}
          {order.statusReason && (
            <div>
              <dt>Status reason</dt>
              <dd className="whitespace-pre-wrap wrap-anywhere">
                {order.statusReason}
              </dd>
            </div>
          )}
          {order.notes && (
            <div>
              <dt>Notes</dt>
              <dd className="whitespace-pre-wrap wrap-anywhere">
                {order.notes}
              </dd>
            </div>
          )}
        </dl>
      </section>
      {pending && canManage && (
        <section
          className="ui-surface job-detail-section"
          aria-label={pending.label}
        >
          <h2 className="job-detail-title">{pending.label}</h2>
          <Field>
            <FieldLabel htmlFor="order-status-reason">Reason</FieldLabel>
            <Textarea
              id="order-status-reason"
              maxLength={1000}
              value={reason}
              disabled={busy}
              onChange={(event) => setReason(event.target.value)}
              placeholder="e.g. delivered 97 kg and party closed order"
            />
          </Field>
          <div className="job-inline-actions">
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => setPending(null)}
            >
              Cancel
            </Button>
            <LoadingButton loading={busy} disabled={conflict} onClick={submit}>
              {pending.label}
            </LoadingButton>
          </div>
        </section>
      )}
      <section className="job-section">
        <h2 className="job-detail-title">Items</h2>
        {lines.map((line, index) => (
          <div className="job-batch" key={line.id}>
            <h3 className="form-section-title">Item {index + 1}</h3>
            <dl className="job-facts">
              <div>
                <dt>Denier / quality</dt>
                <dd>{line.denier}</dd>
              </div>
              <div>
                <dt>Color</dt>
                <dd>
                  {line.colorId === null
                    ? "Undyed / Raw"
                    : [
                        line.colorName,
                        line.colorCode,
                        line.colorPartyName &&
                        line.colorPartyId !== order.partyId
                          ? line.colorPartyName
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                </dd>
              </div>
              <div>
                <dt>Target weight</dt>
                <dd
                  className={
                    line.targetKg === null ? "text-muted-foreground" : undefined
                  }
                >
                  {line.targetKg === null
                    ? "Not set"
                    : `about ${fmtKg(line.targetKg)}\u00A0kg`}
                </dd>
              </div>
              <div>
                <dt>Target cones</dt>
                <dd
                  className={
                    line.targetCones === null
                      ? "text-muted-foreground"
                      : undefined
                  }
                >
                  {line.targetCones === null
                    ? "Not set"
                    : `${line.targetCones} cones`}
                </dd>
              </div>
              {line.notes && (
                <div>
                  <dt>Item note</dt>
                  <dd className="whitespace-pre-wrap wrap-anywhere">
                    {line.notes}
                  </dd>
                </div>
              )}
              <div>
                <dt>Status</dt>
                <dd>
                  <Status
                    status={line.status}
                    reason={line.statusReason}
                    at={line.statusChangedAt}
                  />
                </dd>
              </div>
            </dl>
            {canManage && multiLine && (
              <div className="flex flex-wrap gap-2">
                {line.status === "open" && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={disabled}
                    onClick={() =>
                      void change({
                        target: "line",
                        lineId: line.id,
                        status: "in_progress",
                        reason: null,
                        revision: order.revision,
                      })
                    }
                  >
                    Mark in progress
                  </Button>
                )}
                {(line.status === "open" || line.status === "in_progress") && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={disabled}
                    onClick={() =>
                      start({
                        label: `Complete item ${index + 1}`,
                        target: "line",
                        lineId: line.id,
                        status: "completed",
                      })
                    }
                  >
                    Complete
                  </Button>
                )}
                {line.status !== "cancelled" && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={disabled}
                    onClick={() =>
                      start({
                        label: `Cancel item ${index + 1}`,
                        target: "line",
                        lineId: line.id,
                        status: "cancelled",
                      })
                    }
                  >
                    Cancel
                  </Button>
                )}
                {(line.status === "completed" ||
                  line.status === "cancelled") && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={disabled}
                    onClick={() =>
                      void change({
                        target: "line",
                        lineId: line.id,
                        status: "open",
                        reason: null,
                        revision: order.revision,
                      })
                    }
                  >
                    Reopen
                  </Button>
                )}
              </div>
            )}
          </div>
        ))}
      </section>
      {canManage && (
        <div className="job-detail-danger">
          <Button
            variant="destructive-outline"
            disabled={disabled}
            onClick={() => void remove()}
          >
            Delete order
          </Button>
        </div>
      )}
      {phone && (primary || moreItems.length > 0) && (
        <div className="work-page-actions job-detail-footer">{actions}</div>
      )}
      {dialog}
    </WorkPage>
  );
}
