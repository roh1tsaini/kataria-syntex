import { useRef, useState } from "react";
import { ApiError, friendlyError } from "@kataria-syntex/app-core";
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
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { useConfirm } from "./confirm-dialog";
import { LoadingButton } from "./loading-button";
import { ScreenNotice } from "./screen-notice";
import { Button } from "./ui/button";
import { Field, FieldLabel } from "./ui/field";
import { Textarea } from "./ui/textarea";
import { WorkPage } from "./work-page";
import "@/ui/styles/job-work.css";

export type OrderDetailsPageProps = {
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
      <span className="inline-flex rounded-full bg-muted px-2 py-1 text-xs font-medium">
        {orderStatusLabel(status)}
      </span>
      {reason && (
        <p className="mt-1 text-sm whitespace-pre-wrap wrap-anywhere">
          {reason}
        </p>
      )}
      {at && (
        <p className="mt-1 text-xs text-muted-foreground">
          Changed {new Date(at).toLocaleString("en-IN")}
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
  const active = lines.some(
    (line) => line.status === "open" || line.status === "in_progress",
  );
  const completed = lines.some((line) => line.status === "completed");
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const overdue =
    order.dueDate !== null &&
    order.dueDate < today &&
    (order.status === "open" || order.status === "in_progress");
  const disabled = busy || conflict;
  return (
    <WorkPage
      id="order-details"
      width="standard"
      title={`${formatOrderNumber(order.number)} · ${order.partyName}`}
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
      <dl className="job-facts">
        <div>
          <dt>Order number</dt>
          <dd>{formatOrderNumber(order.number)}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>
            <Status
              status={order.status}
              reason={order.statusReason}
              at={order.statusChangedAt}
            />
          </dd>
        </div>
        <div>
          <dt>Party</dt>
          <dd>{order.partyName}</dd>
        </div>
        <div>
          <dt>Order date</dt>
          <dd>{fmtDay(order.date)}</dd>
        </div>
        <div>
          <dt>Delivery / Due date</dt>
          <dd>
            {order.dueDate ? fmtDay(order.dueDate) : "Not set"}
            {overdue && (
              <span className="ml-2 font-medium text-destructive">Overdue</span>
            )}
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
        {order.notes && (
          <div>
            <dt>Notes</dt>
            <dd className="whitespace-pre-wrap wrap-anywhere">{order.notes}</dd>
          </div>
        )}
      </dl>
      <section className="job-section">
        <h2 className="form-section-title">Order actions</h2>
        <div className="flex flex-wrap gap-2">
          {canManage && (
            <Button variant="outline" disabled={disabled} onClick={onEdit}>
              Edit order
            </Button>
          )}
          <Button variant="outline" disabled={busy} onClick={onHistory}>
            History
          </Button>
          {canManage && (
            <>
              {lines.some((line) => line.status === "open") && (
                <Button
                  variant="outline"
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
              )}
              {active && (
                <Button
                  variant="outline"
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
              )}
              {lines.some((line) => line.status !== "cancelled") &&
                (completed && active ? (
                  <>
                    <Button
                      variant="outline"
                      disabled={disabled}
                      onClick={() =>
                        start({
                          label: "Cancel remaining lines",
                          target: "order",
                          status: "cancelled",
                          cancelScope: "remaining",
                        })
                      }
                    >
                      Cancel remaining lines
                    </Button>
                    <Button
                      variant="outline"
                      disabled={disabled}
                      onClick={() =>
                        start({
                          label: "Cancel entire order",
                          target: "order",
                          status: "cancelled",
                          cancelScope: "all",
                        })
                      }
                    >
                      Cancel entire order
                    </Button>
                  </>
                ) : (
                  <Button
                    variant="outline"
                    disabled={disabled}
                    onClick={() =>
                      start({
                        label: "Cancel order",
                        target: "order",
                        status: "cancelled",
                        cancelScope: "all",
                      })
                    }
                  >
                    Cancel order
                  </Button>
                ))}
              {lines.some(
                (line) =>
                  line.status === "completed" || line.status === "cancelled",
              ) && (
                <Button
                  variant="outline"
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
              )}
              <Button
                variant="destructive"
                disabled={disabled}
                onClick={() => void remove()}
              >
                Delete order
              </Button>
            </>
          )}
        </div>
      </section>
      {pending && canManage && (
        <section className="job-section" aria-label={pending.label}>
          <h2 className="form-section-title">{pending.label}</h2>
          <Field>
            <FieldLabel htmlFor="order-status-reason">
              Reason (optional)
            </FieldLabel>
            <Textarea
              id="order-status-reason"
              maxLength={1000}
              value={reason}
              disabled={busy}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Optional note, e.g. delivered 97 kg and party closed order"
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            <LoadingButton loading={busy} disabled={conflict} onClick={submit}>
              {pending.label}
            </LoadingButton>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => setPending(null)}
            >
              Back
            </Button>
          </div>
        </section>
      )}
      <section className="job-section">
        <h2 className="form-section-title">Order lines</h2>
        {lines.map((line, index) => (
          <div className="job-batch" key={line.id}>
            <h3 className="font-medium">Item {index + 1}</h3>
            <dl className="job-facts">
              <div>
                <dt>Denier</dt>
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
                <dt>Target kg</dt>
                <dd>
                  {line.targetKg === null
                    ? "Not set"
                    : `~${fmtKg(line.targetKg)} kg`}
                </dd>
              </div>
              <div>
                <dt>Target cones</dt>
                <dd>
                  {line.targetCones === null
                    ? "Not set"
                    : `${line.targetCones} cones`}
                </dd>
              </div>
              {line.notes && (
                <div>
                  <dt>Line note</dt>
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
            {canManage && (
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
      {dialog}
    </WorkPage>
  );
}
