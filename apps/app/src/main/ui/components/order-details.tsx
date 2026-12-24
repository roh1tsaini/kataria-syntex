import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  Ban,
  Check,
  FileQuestionMark,
  FileSpreadsheet,
  RotateCcwClock,
  PencilLine,
  RotateCcw,
  Send,
  Trash,
  type LucideIcon,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { fmtDateTime } from "@kataria-syntex/app-core/format-date";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { fmtDay, fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import {
  emptyOrderProgress,
  formatOrderNumber,
  type OrderLinkedRecord,
  type OrderLinkedRecordKind,
  type OrderStatus,
} from "@kataria-syntex/shared/orders-core";
import {
  type OrderRecord,
  type OrderStatusAction,
} from "@kataria-syntex/shared/orders";
import { changeOrderStatus, deleteOrder, fetchOrder } from "@/lib/business-api";
import { orderEnvelopeQuery } from "@/lib/orders-queries";
import { registerAccountKey } from "@/lib/query";
import {
  orderPendingKg,
  orderPendingWarning,
  orderStatusBadgeVariant,
} from "@/ui/lib/order-status";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { useWideLayout } from "@/ui/hooks/use-form-factor";
import { useConfirm } from "./confirm-dialog";
import { MutedValue } from "./detail-values";
import { CloseButton } from "./icon-button";
import { LoadingButton } from "./loading-button";
import { MoreMenu, type MoreMenuItem } from "./more-menu";
import { ScreenNotice } from "./screen-notice";
import { toast } from "./toast";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "./ui/dialog";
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
import "@/ui/styles/order-details.css";

export type OrderCompletionReasonDraft = {
  orderId: string;
  previousOrder: OrderRecord;
};

/**
 * The reopen's first step landed but its second did not: the order now sits
 * at Open, so staff must hear that exact state, not a generic failure.
 */
export class OrderReopenedError extends Error {
  readonly orderId: string;
  constructor(orderId: string) {
    super(
      "Order was reopened to Open, but could not be moved back to In progress.",
    );
    this.name = "OrderReopenedError";
    this.orderId = orderId;
  }
}

/**
 * Reopens an order completed in one step back to its pre-completion line
 * statuses while keeping existing revision checks intact.
 */
export async function undoOrderCompletion(
  previousOrder: OrderRecord,
  savedOrder: OrderRecord,
): Promise<OrderRecord> {
  // Undo from the newest copy: another edit or device may have moved the
  // order on since the notice appeared, and an old revision would conflict.
  const completedOrder = await fetchOrder(savedOrder.companyId, savedOrder.id);
  if (completedOrder.status !== "completed") return completedOrder;
  const changedLines = previousOrder.lines.filter(
    (line) => line.status === "open" || line.status === "in_progress",
  );
  if (previousOrder.status === "open") {
    return changeOrderStatus(completedOrder.companyId, completedOrder.id, {
      target: "order",
      status: "open",
      revision: completedOrder.revision,
      reason: null,
    });
  }
  const [firstChanged] = changedLines;
  if (
    changedLines.length === previousOrder.lines.length &&
    changedLines.every((line) => line.status === "in_progress")
  ) {
    if (changedLines.length === 1 && firstChanged) {
      return changeOrderStatus(completedOrder.companyId, completedOrder.id, {
        target: "line",
        lineId: firstChanged.id,
        status: "in_progress",
        revision: completedOrder.revision,
        reason: null,
      });
    }
    const reopened = await changeOrderStatus(
      completedOrder.companyId,
      completedOrder.id,
      {
        target: "order",
        status: "open",
        revision: completedOrder.revision,
        reason: null,
      },
    );
    try {
      return await changeOrderStatus(reopened.companyId, reopened.id, {
        target: "order",
        status: "in_progress",
        revision: reopened.revision,
        reason: null,
      });
    } catch {
      throw new OrderReopenedError(reopened.id);
    }
  }
  let current = completedOrder;
  for (const line of changedLines) {
    current = await changeOrderStatus(current.companyId, current.id, {
      target: "line",
      lineId: line.id,
      status: line.status,
      revision: current.revision,
      reason: null,
    });
  }
  return current;
}

/**
 * Attaches a completion reason to an already-completed order using the
 * existing revision-checked status endpoint.
 */
export async function saveOrderCompletionReason(
  previousOrder: OrderRecord,
  completedOrder: OrderRecord,
  reasonText: string | null,
): Promise<OrderRecord> {
  const changedLines = previousOrder.lines.filter(
    (line) => line.status === "open" || line.status === "in_progress",
  );
  if (changedLines.length === 0) return completedOrder;
  let current = completedOrder;
  if (changedLines.length === previousOrder.lines.length) {
    current = await changeOrderStatus(current.companyId, current.id, {
      target: "order",
      status: "open",
      revision: current.revision,
      reason: null,
    });
  } else {
    for (const line of changedLines) {
      current = await changeOrderStatus(current.companyId, current.id, {
        target: "line",
        lineId: line.id,
        status: "open",
        revision: current.revision,
        reason: null,
      });
    }
  }
  return changeOrderStatus(current.companyId, current.id, {
    target: "order",
    status: "completed",
    revision: current.revision,
    reason: reasonText,
  });
}

type OrderDetailsPageProps = {
  order: OrderRecord;
  /** False while another layer sits above this one; the wide window closes. */
  visible?: boolean;
  onBack: () => void;
  onEdit: () => void;
  onHistory: () => void;
  onUpdated: (order: OrderRecord) => void;
  onDeleted: () => void;
  onReload: () => Promise<void>;
  initialReasonDraft?: OrderCompletionReasonDraft | null;
  onConsumeReasonDraft?: () => void;
  onUndoCompleted?: (
    previousOrder: OrderRecord,
    completedOrder: OrderRecord,
  ) => Promise<void>;
  onOpenReason?: (
    previousOrder: OrderRecord,
    completedOrder: OrderRecord,
  ) => void;
};

export function orderStatusLabel(status: OrderStatus): string {
  return {
    open: "Open",
    in_progress: "In progress",
    completed: "Completed",
    cancelled: "Cancelled",
  }[status];
}
const linkedRecordLabels: Record<OrderLinkedRecordKind, string> = {
  job_work_send: "Job work sent",
  job_work_receive: "Job work received",
  challan: "Challan",
};
/**
 * The page a linked movement opens. Challans stack their record pages in
 * `task`; job work opens the record on its own register tab.
 */
function orderLinkedRecordHref(record: OrderLinkedRecord): string {
  const id = encodeURIComponent(record.id);
  switch (record.kind) {
    case "job_work_send":
      return `/job-work?tab=sent&record=${id}`;
    case "job_work_receive":
      return `/job-work?tab=received&record=${id}`;
    case "challan":
      return `/challans?task=view:${id}`;
  }
}
/** A stored status token reads as a label: `pending_status` -> `Pending status`. */
function linkedRecordStatusLabel(status: string): string {
  const text = status.replace(/[_-]+/g, " ").trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : status;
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
            <FileQuestionMark aria-hidden />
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
    }
  | {
      label: string;
      target: "reason";
      previousOrder: OrderRecord;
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
  visible = true,
  onBack,
  onEdit,
  onHistory,
  onUpdated,
  onDeleted,
  onReload,
  initialReasonDraft = null,
  onConsumeReasonDraft,
  onUndoCompleted,
  onOpenReason,
}: OrderDetailsPageProps) {
  const wide = useWideLayout();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const dialogTitleRef = useRef<HTMLHeadingElement>(null);
  const descriptionId = useId();
  const restoreFocus = () => {
    const trigger = document.querySelector<HTMLElement>(
      `[aria-label^="Details for ${CSS.escape(formatOrderNumber(order.number))}"]`,
    );
    if (trigger?.isConnected && trigger.getClientRects().length > 0)
      return trigger;
    return document.getElementById("main-content") ?? false;
  };
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [reason, setReason] = useState("");
  const { confirm, dialog } = useConfirm();
  const pendingKg = orderPendingKg(order);
  const user = useAuth((state) => state.user);
  // The envelope's linked movements refresh with the order's revision, so a
  // status change or reload re-reads them instead of keeping a stale list.
  const linkedQuery = useQuery(
    orderEnvelopeQuery(
      registerAccountKey(user),
      order.companyId,
      order.id,
      order.revision,
    ),
  );
  usePendingSaveGuard(busy);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    if (!initialReasonDraft || initialReasonDraft.orderId !== order.id) return;
    if (order.status === "completed") {
      setReason(order.statusReason ?? "");
      setPending({
        label: "Add completion reason",
        target: "reason",
        previousOrder: initialReasonDraft.previousOrder,
      });
    }
    onConsumeReasonDraft?.();
  }, [
    initialReasonDraft,
    onConsumeReasonDraft,
    order.id,
    order.status,
    order.statusReason,
  ]);
  useEffect(() => {
    if (pending?.target !== "reason") return;
    const frame = requestAnimationFrame(() => {
      reasonRef.current?.focus({ preventScroll: true });
      reasonRef.current?.scrollIntoView({
        block: "nearest",
        behavior: "instant",
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [pending]);
  useEffect(() => {
    if (order.status !== "completed" && pending?.target === "reason") {
      setPending(null);
      setReason("");
    }
  }, [order.status, pending]);
  const report = (cause: unknown) => {
    if (cause instanceof ApiError && cause.code === "order_revision_conflict") {
      setConflict(true);
      setError(
        "This order changed elsewhere. Reload it before making changes.",
      );
    } else setError(friendlyError(cause));
  };
  const change = async (action: OrderStatusAction) => {
    if (busyRef.current || conflict) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const updated = await changeOrderStatus(
        order.companyId,
        order.id,
        action,
      );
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
  const undoNow = async (
    previousOrder: OrderRecord,
    completedOrder: OrderRecord,
  ) => {
    if (!mountedRef.current) {
      await onUndoCompleted?.(previousOrder, completedOrder);
      return;
    }
    if (busyRef.current || conflict) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const reverted = await undoOrderCompletion(previousOrder, completedOrder);
      setPending(null);
      setReason("");
      onUpdated(reverted);
      toast.success(
        `${formatOrderNumber(reverted.number)} marked ${orderStatusLabel(reverted.status).toLowerCase()}.`,
      );
    } catch (cause) {
      if (cause instanceof OrderReopenedError) {
        // The order really is at Open now; say so and reload to match.
        setError(cause.message);
        void onReload().catch(() => undefined);
      } else {
        report(cause);
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const completeOrderNow = async () => {
    if (busyRef.current || conflict) return;
    if (pendingKg > 0) {
      const approved = await confirm({
        title: `Complete ${formatOrderNumber(order.number)}?`,
        description: orderPendingWarning(pendingKg, "complete"),
        confirmLabel: "Complete order",
      });
      if (!approved || busyRef.current) return;
    }
    const previousOrder = order;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const updated = await changeOrderStatus(order.companyId, order.id, {
        target: "order",
        status: "completed",
        reason: null,
        revision: order.revision,
      });
      setPending(null);
      setReason("");
      onUpdated(updated);
      toast.success(`${formatOrderNumber(updated.number)} marked completed.`, {
        action: {
          label: "Undo",
          onClick: () => {
            void undoNow(previousOrder, updated);
          },
        },
        secondaryAction: {
          label: "Add reason",
          onClick: () => {
            if (mountedRef.current) {
              setReason(updated.statusReason ?? "");
              setPending({
                label: "Add completion reason",
                target: "reason",
                previousOrder,
              });
            } else {
              onOpenReason?.(previousOrder, updated);
            }
          },
        },
      });
    } catch (cause) {
      report(cause);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const start = (action: PendingAction) => {
    const warnsPending =
      action.target === "order" &&
      (action.status === "cancelled" || action.status === "completed") &&
      pendingKg > 0;
    if (warnsPending) {
      void confirm({
        title:
          action.status === "cancelled"
            ? `Cancel ${formatOrderNumber(order.number)}?`
            : `Complete ${formatOrderNumber(order.number)}?`,
        description: orderPendingWarning(
          pendingKg,
          action.status === "cancelled" ? "cancel" : "complete",
        ),
        confirmLabel: action.label,
        destructive: action.status === "cancelled",
      }).then((approved) => {
        if (!approved) return;
        setReason("");
        setPending(action);
      });
      return;
    }
    setReason("");
    setPending(action);
  };
  const submit = () => {
    if (!pending) return;
    if (pending.target === "reason") {
      const trimmed = reason.trim() || null;
      if (!trimmed && !order.statusReason) {
        setPending(null);
        setReason("");
        return;
      }
      if (busyRef.current || conflict) return;
      busyRef.current = true;
      setBusy(true);
      setError(null);
      void saveOrderCompletionReason(pending.previousOrder, order, trimmed)
        .then((updated) => {
          setPending(null);
          setReason("");
          onUpdated(updated);
          toast.success("Completion reason saved.");
        })
        .catch((cause) => {
          report(cause);
        })
        .finally(() => {
          busyRef.current = false;
          setBusy(false);
        });
      return;
    }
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
    if (busyRef.current || conflict) return;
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
      await deleteOrder(order.companyId, order.id, order.revision);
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
  const targetLines = lines.filter((line) => line.targetKg !== null);
  const totalTargetKg =
    targetLines.reduce(
      (sum, line) => sum + Math.round((line.targetKg ?? 0) * 1000),
      0,
    ) / 1000;
  const itemCountText = `${lines.length} ${lines.length === 1 ? "item" : "items"}`;
  // The lead figure is the whole order's target; the item count reads quieter
  // beside it and becomes the figure itself when no line has a kg target.
  const hasTarget = targetLines.length > 0;
  const latestLineChange = lines.reduce<{
    at: string;
    reason: string | null;
  } | null>((latest, line) => {
    if (!line.statusChangedAt) return latest;
    if (!latest) return { at: line.statusChangedAt, reason: line.statusReason };
    return Date.parse(line.statusChangedAt) > Date.parse(latest.at)
      ? { at: line.statusChangedAt, reason: line.statusReason }
      : latest;
  }, null);
  const statusChangedAt = order.statusChangedAt ?? latestLineChange?.at ?? null;
  const statusChangeReason =
    order.statusReason ??
    (order.statusChangedAt ? null : (latestLineChange?.reason ?? null));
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
  const progress = order.progress ?? emptyOrderProgress();
  // The flow reads in the order the work moves, and a stage that has not
  // started yet still holds its place so the strip never reshuffles.
  const progressStages = [
    { label: "Ordered", kg: progress.orderedKg, cones: progress.orderedCones },
    { label: "Sent", kg: progress.sentKg, cones: progress.sentCones },
    {
      label: "Received",
      kg: progress.receivedKg,
      cones: progress.receivedCones,
    },
    {
      label: "Dispatched",
      kg: progress.dispatchedKg,
      cones: progress.dispatchedCones,
    },
  ];
  // 1-tap handoffs open the next document's own form, so the order's primary
  // action keeps its place alone.
  const handoffs: { label: string; to: string; icon: LucideIcon }[] = [];
  const orderParam = encodeURIComponent(order.id);
  handoffs.push(
    {
      label: "Job Work Challan",
      to: `/job-work?tab=sent&task=new&orderId=${orderParam}`,
      icon: Send,
    },
    {
      label: "Make challan",
      to: `/challans?task=new&orderId=${orderParam}`,
      icon: FileSpreadsheet,
    },
  );
  const linkedRecords = linkedQuery.data?.linkedRecords ?? [];
  const multiLine = lines.length > 1;
  const hasCancellable = lines.some((line) => line.status !== "cancelled");
  const primary =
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
      <Button disabled={disabled} onClick={() => void completeOrderNow()}>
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
    );
  const moreItems: MoreMenuItem[] = [
    ...(active && primaryAction !== "completed"
      ? [
          {
            id: "complete-order",
            label: "Complete order",
            icon: Check,
            disabled,
            onSelect: () => {
              void completeOrderNow();
            },
          },
        ]
      : []),
    ...(canReopen && primaryAction !== "reopen"
      ? [
          {
            id: "reopen-order",
            label: "Reopen order",
            icon: RotateCcw,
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
    ...(primaryAction !== null
      ? [
          {
            id: "edit-order",
            label: "Edit order",
            icon: PencilLine,
            disabled,
            onSelect: onEdit,
          },
        ]
      : []),
    {
      id: "history",
      label: "Change history",
      icon: RotateCcwClock,
      disabled: busy,
      onSelect: onHistory,
    },
    ...(hasCancellable
      ? completed && active
        ? [
            {
              id: "cancel-remaining",
              label: "Cancel remaining lines",
              icon: Ban,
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
              icon: Ban,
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
              icon: Ban,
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
  const errorNotice = error ? (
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
  ) : null;
  const pendingSection = pending ? (
    <section
      className="ui-surface job-detail-section order-details-pending"
      aria-label={pending.label}
    >
      <h2 className="job-detail-title">{pending.label}</h2>
      {pending.target === "order" &&
        (pending.status === "cancelled" || pending.status === "completed") &&
        pendingKg > 0 && (
          <ScreenNotice tone="warning">
            {orderPendingWarning(
              pendingKg,
              pending.status === "cancelled" ? "cancel" : "complete",
            )}
          </ScreenNotice>
        )}
      <Field>
        <FieldLabel htmlFor="order-status-reason">Reason</FieldLabel>
        <Textarea
          ref={reasonRef}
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
          {pending.target === "reason" ? "Save reason" : pending.label}
        </LoadingButton>
      </div>
    </section>
  ) : null;
  const lineMoreItems = (
    line: OrderRecord["lines"][number],
    index: number,
  ): MoreMenuItem[] => {
    const items: MoreMenuItem[] = [];
    if (line.status === "open") {
      items.push({
        id: "in-progress",
        label: "Mark in progress",
        icon: RotateCcwClock,
        disabled,
        onSelect: () =>
          void change({
            target: "line",
            lineId: line.id,
            status: "in_progress",
            reason: null,
            revision: order.revision,
          }),
      });
    }
    if (line.status === "open" || line.status === "in_progress") {
      items.push({
        id: "complete",
        label: "Complete",
        icon: Check,
        disabled,
        onSelect: () =>
          start({
            label: `Complete item ${index + 1}`,
            target: "line",
            lineId: line.id,
            status: "completed",
          }),
      });
    }
    if (line.status !== "cancelled") {
      items.push({
        id: "cancel",
        label: "Cancel",
        icon: Ban,
        destructive: true,
        disabled,
        onSelect: () =>
          start({
            label: `Cancel item ${index + 1}`,
            target: "line",
            lineId: line.id,
            status: "cancelled",
          }),
      });
    }
    if (line.status === "completed" || line.status === "cancelled") {
      items.push({
        id: "reopen",
        label: "Reopen",
        icon: RotateCcw,
        disabled,
        onSelect: () =>
          void change({
            target: "line",
            lineId: line.id,
            status: "open",
            reason: null,
            revision: order.revision,
          }),
      });
    }
    return items;
  };
  if (wide) {
    if (!visible) return null;
    return (
      <Dialog
        open
        onOpenChange={(next) => {
          if (!next) onBack();
        }}
      >
        <DialogContent
          showCloseButton={false}
          className="settings-dialog order-details-dialog"
          data-work-page="order-details"
          aria-describedby={descriptionId}
          initialFocus={() => titleRef.current ?? dialogTitleRef.current}
          finalFocus={restoreFocus}
        >
          <header className="settings-dialog-header">
            <DialogTitle ref={dialogTitleRef} className="settings-dialog-title">
              Order
            </DialogTitle>
            <span className="settings-dialog-separator" aria-hidden="true">
              /
            </span>
            <h1
              ref={titleRef}
              tabIndex={-1}
              className="settings-dialog-section-title"
            >
              {order.partyName}
            </h1>
            <DialogClose
              render={
                <CloseButton
                  label="Close order"
                  className="settings-dialog-close"
                />
              }
            />
          </header>
          <div className="order-details-body">
            <section
              className="settings-dialog-pane order-details-pane"
              aria-label="Order details"
            >
              <p id={descriptionId} className="sr-only">
                {formatOrderNumber(order.number)}
              </p>
              {errorNotice}
              <section
                className="ui-surface job-summary order-details-summary"
                aria-label="Order summary"
              >
                <div className="job-summary-head">
                  <div className="job-summary-lead">
                    <span className="job-summary-label">Order target</span>
                    <div className="job-summary-figure">
                      <span className="job-summary-value">
                        {hasTarget ? (
                          <>
                            {fmtKg(totalTargetKg)}{" "}
                            <span className="receipt-weight-unit">kg</span>
                          </>
                        ) : (
                          itemCountText
                        )}
                      </span>
                      {hasTarget && (
                        <span className="job-summary-tail">
                          {" "}
                          · {itemCountText}
                        </span>
                      )}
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
                    {statusChangedAt && (
                      <p className="text-(length:--text-meta) text-muted-foreground wrap-anywhere">
                        {orderStatusLabel(order.status)}{" "}
                        <time dateTime={statusChangedAt}>
                          {fmtDateTime(statusChangedAt)}
                        </time>
                        {statusChangeReason ? ` · ${statusChangeReason}` : null}
                      </p>
                    )}
                  </div>
                </div>
              </section>
              <section
                className="order-details-section"
                aria-label="Order details"
              >
                <h2 className="order-details-section-title">Order details</h2>
                <div className="order-details-table-wrap">
                  <table className="order-details-table order-details-facts-table">
                    <tbody>
                      <tr>
                        <th scope="row">Order number</th>
                        <td className="tabular-nums">
                          {formatOrderNumber(order.number)}
                        </td>
                      </tr>
                      <tr>
                        <th scope="row">Order date</th>
                        <td>{fmtDay(order.date)}</td>
                      </tr>
                      <tr>
                        <th scope="row">Due / Delivery date</th>
                        <td
                          className={
                            order.dueDate ? undefined : "text-muted-foreground"
                          }
                        >
                          {order.dueDate
                            ? fmtDay(order.dueDate)
                            : "No due date"}
                        </td>
                      </tr>
                      {order.deliveryLocationAddress && (
                        <tr>
                          <th scope="row">Delivery address</th>
                          <td className="whitespace-pre-wrap wrap-anywhere">
                            {order.deliveryLocationAddress}
                          </td>
                        </tr>
                      )}
                      {order.statusReason && (
                        <tr>
                          <th scope="row">Status reason</th>
                          <td className="whitespace-pre-wrap wrap-anywhere">
                            {order.statusReason}
                          </td>
                        </tr>
                      )}
                      {order.notes && (
                        <tr>
                          <th scope="row">Notes</th>
                          <td className="whitespace-pre-wrap wrap-anywhere">
                            {order.notes}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
              <section
                className="order-details-section"
                aria-label="Order progress"
              >
                <h2 className="order-details-section-title">Order progress</h2>
                <div className="order-details-table-wrap">
                  <table className="order-details-table order-details-progress-table">
                    <thead>
                      <tr>
                        <th scope="col">Stage</th>
                        <th scope="col" className="order-details-num">
                          Weight (kg)
                        </th>
                        <th scope="col" className="order-details-num">
                          Cones
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {progressStages.map((stage) => (
                        <tr key={stage.label}>
                          <th scope="row">{stage.label}</th>
                          <td
                            className={
                              stage.kg === 0 && stage.cones === 0
                                ? "order-details-num tabular-nums text-muted-foreground"
                                : "order-details-num tabular-nums"
                            }
                          >
                            {fmtKg(stage.kg)}
                          </td>
                          <td
                            className={
                              stage.kg === 0 && stage.cones === 0
                                ? "order-details-num tabular-nums text-muted-foreground"
                                : "order-details-num tabular-nums"
                            }
                          >
                            {stage.cones > 0 ? fmtInt(stage.cones) : "-"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {handoffs.length > 0 && (
                  <div className="order-details-handoffs">
                    {handoffs.map(({ label, to, icon: Icon }) => (
                      <Button
                        key={label}
                        variant="outline"
                        nativeButton={false}
                        render={<Link to={to} />}
                      >
                        <Icon aria-hidden="true" />
                        {label}
                      </Button>
                    ))}
                  </div>
                )}
              </section>
              <section
                className="order-details-section"
                aria-label="Linked movements"
              >
                <h2 className="order-details-section-title">
                  Linked movements
                </h2>
                {linkedQuery.isPending ? (
                  <p className="order-details-empty">
                    Loading linked movements…
                  </p>
                ) : linkedQuery.isError ? (
                  <div className="order-details-empty-row">
                    <p className="order-details-empty">
                      Linked movements could not load.
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void linkedQuery.refetch()}
                    >
                      Try again
                    </Button>
                  </div>
                ) : linkedRecords.length === 0 ? (
                  <p className="order-details-empty">
                    No linked job work or challans yet.
                  </p>
                ) : (
                  <div className="order-details-table-wrap">
                    <table className="order-details-table order-details-linked-table">
                      <thead>
                        <tr>
                          <th scope="col">Record</th>
                          <th scope="col">Type</th>
                          <th scope="col">Status</th>
                          <th scope="col">Date</th>
                          <th scope="col">Party</th>
                          <th scope="col" className="order-details-num">
                            Net weight (kg)
                          </th>
                          <th scope="col" className="order-details-num">
                            Cones
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {linkedRecords.map((item) => (
                          <tr key={`${item.kind}-${item.id}`}>
                            <td>
                              <Link
                                className="record-link"
                                to={orderLinkedRecordHref(item)}
                                aria-label={`Open ${linkedRecordLabels[item.kind]} ${item.number}`}
                              >
                                {item.number}
                              </Link>
                            </td>
                            <td>{linkedRecordLabels[item.kind]}</td>
                            <td>
                              {item.status ? (
                                <Badge variant="secondary">
                                  {linkedRecordStatusLabel(item.status)}
                                </Badge>
                              ) : (
                                <MutedValue>-</MutedValue>
                              )}
                            </td>
                            <td>{fmtDay(item.date)}</td>
                            <td>
                              {item.partyName || <MutedValue>-</MutedValue>}
                            </td>
                            <td className="order-details-num tabular-nums">
                              {fmtKg(item.netKg)}
                            </td>
                            <td className="order-details-num tabular-nums">
                              {item.cones !== null && item.cones > 0
                                ? fmtInt(item.cones)
                                : "-"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
              {pendingSection}
              <section className="order-details-section" aria-label="Items">
                <h2 className="order-details-section-title">Items</h2>
                <div className="order-details-table-wrap">
                  <table className="order-details-table order-details-items-table">
                    <thead>
                      <tr>
                        <th scope="col" className="order-details-index">
                          #
                        </th>
                        <th scope="col">Denier / quality</th>
                        <th scope="col">Color</th>
                        <th scope="col">Job worker</th>
                        <th scope="col" className="order-details-num">
                          Target weight (kg)
                        </th>
                        <th scope="col" className="order-details-num">
                          Target cones
                        </th>
                        <th scope="col">Item note</th>
                        {multiLine && <th scope="col">Status</th>}
                        {multiLine && (
                          <th scope="col" className="order-details-actions-col">
                            <span className="sr-only">Actions</span>
                          </th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((line, index) => (
                        <tr key={line.id}>
                          <td className="order-details-index tabular-nums">
                            {index + 1}
                          </td>
                          <td>{line.denier}</td>
                          <td>
                            {line.colorId === null
                              ? "Undyed / Raw"
                              : (line.colorName ?? "")}
                          </td>
                          <td>
                            {line.jobWorkerId === null ? (
                              <MutedValue>Not set</MutedValue>
                            ) : (
                              (line.jobWorkerName ?? "")
                            )}
                          </td>
                          <td className="order-details-num tabular-nums">
                            {line.targetKg === null ? (
                              <MutedValue>Not set</MutedValue>
                            ) : (
                              fmtKg(line.targetKg)
                            )}
                          </td>
                          <td className="order-details-num tabular-nums">
                            {line.targetCones === null ? (
                              <MutedValue>Not set</MutedValue>
                            ) : (
                              fmtInt(line.targetCones)
                            )}
                          </td>
                          <td className="order-details-note">
                            {line.notes ? (
                              <span className="whitespace-pre-wrap wrap-anywhere">
                                {line.notes}
                              </span>
                            ) : (
                              <MutedValue>-</MutedValue>
                            )}
                          </td>
                          {multiLine && (
                            <td>
                              {line.status !== order.status ? (
                                <Status
                                  status={line.status}
                                  reason={line.statusReason}
                                  at={line.statusChangedAt}
                                />
                              ) : (
                                <MutedValue>-</MutedValue>
                              )}
                            </td>
                          )}
                          {multiLine && (
                            <td className="order-details-actions-col">
                              <MoreMenu
                                items={lineMoreItems(line, index)}
                                label={`More actions for item ${index + 1}`}
                                disabled={disabled}
                              />
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </section>
            <footer className="order-details-footer">
              <Button
                variant="destructive-outline"
                disabled={disabled}
                onClick={() => void remove()}
              >
                <Trash aria-hidden="true" />
                Delete order
              </Button>
              <div className="order-details-footer-actions">{actions}</div>
            </footer>
          </div>
          {dialog}
        </DialogContent>
      </Dialog>
    );
  }
  return (
    <WorkPage
      id="order-details"
      width="compact"
      title={order.partyName}
      description={formatOrderNumber(order.number)}
      onBack={onBack}
      backDisabled={busy}
      actions={actions}
      actionsClassName="job-detail-footer"
    >
      {errorNotice}
      <section className="ui-surface job-summary" aria-label="Order summary">
        <div className="job-summary-head">
          <div className="job-summary-lead">
            <span className="job-summary-label">Order target</span>
            <div className="job-summary-figure">
              <span className="job-summary-value">
                {hasTarget ? (
                  <>
                    {fmtKg(totalTargetKg)}{" "}
                    <span className="receipt-weight-unit">kg</span>
                  </>
                ) : (
                  itemCountText
                )}
              </span>
              {hasTarget && (
                <span className="job-summary-tail"> · {itemCountText}</span>
              )}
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
            {statusChangedAt && (
              <p className="text-(length:--text-meta) text-muted-foreground wrap-anywhere">
                {orderStatusLabel(order.status)}{" "}
                <time dateTime={statusChangedAt}>
                  {fmtDateTime(statusChangedAt)}
                </time>
                {statusChangeReason ? ` · ${statusChangeReason}` : null}
              </p>
            )}
          </div>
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
          {order.deliveryLocationAddress && (
            <div>
              <dt>Delivery address</dt>
              <dd>{order.deliveryLocationAddress}</dd>
            </div>
          )}
        </dl>
        {(order.statusReason || order.notes) && (
          <div className="job-remarks">
            {order.statusReason && (
              <div>
                <h3 className="job-fact-label">Status reason</h3>
                <p>{order.statusReason}</p>
              </div>
            )}
            {order.notes && (
              <div>
                <h3 className="job-fact-label">Notes</h3>
                <p>{order.notes}</p>
              </div>
            )}
          </div>
        )}
      </section>
      <section
        className="ui-surface job-detail-section"
        aria-label="Order progress"
      >
        <h2 className="job-detail-title">Order progress</h2>
        <dl className="job-facts">
          {progressStages.map((stage) => (
            <div key={stage.label}>
              <dt>{stage.label}</dt>
              <dd
                className={
                  stage.kg === 0 && stage.cones === 0
                    ? "text-muted-foreground"
                    : undefined
                }
              >
                {fmtKg(stage.kg)}{" "}
                <span className="receipt-weight-unit">
                  kg
                  {stage.cones > 0 ? ` · ${fmtInt(stage.cones)} cones` : ""}
                </span>
              </dd>
            </div>
          ))}
        </dl>
        {handoffs.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {handoffs.map(({ label, to, icon: Icon }) => (
              <Button
                key={label}
                variant="outline"
                nativeButton={false}
                render={<Link to={to} />}
              >
                <Icon aria-hidden="true" />
                {label}
              </Button>
            ))}
          </div>
        )}
      </section>
      <section
        className="ui-surface job-detail-section"
        aria-label="Linked movements"
      >
        <h2 className="job-detail-title">Linked movements</h2>
        {linkedQuery.isPending ? (
          <p className="job-detail-empty">Loading linked movements…</p>
        ) : linkedQuery.isError ? (
          <div className="grid justify-items-start gap-2">
            <p className="job-detail-empty">Linked movements could not load.</p>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void linkedQuery.refetch()}
            >
              Try again
            </Button>
          </div>
        ) : linkedRecords.length === 0 ? (
          <p className="job-detail-empty">
            No linked job work or challans yet.
          </p>
        ) : (
          <ul className="job-list">
            {linkedRecords.map((item) => (
              <li key={`${item.kind}-${item.id}`}>
                <div className="grid min-w-0 gap-1">
                  <span className="register-badges">
                    <Link
                      className="record-link"
                      to={orderLinkedRecordHref(item)}
                      aria-label={`Open ${linkedRecordLabels[item.kind]} ${item.number}`}
                    >
                      {item.number}
                    </Link>
                    <Badge variant="outline">
                      {linkedRecordLabels[item.kind]}
                    </Badge>
                    {item.status && (
                      <Badge variant="secondary">
                        {linkedRecordStatusLabel(item.status)}
                      </Badge>
                    )}
                  </span>
                  <span className="job-fact-note">
                    {[fmtDay(item.date), item.partyName]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </div>
                <span className="job-list-value">
                  {fmtKg(item.netKg)}{" "}
                  <span className="receipt-weight-unit">kg</span>
                  {item.cones !== null && item.cones > 0 && (
                    <span className="receipt-weight-unit">
                      · {fmtInt(item.cones)} cones
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      {pendingSection}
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
                    : (line.colorName ?? "")}
                </dd>
              </div>
              <div>
                <dt>Job worker</dt>
                <dd
                  className={
                    line.jobWorkerId === null
                      ? "text-muted-foreground"
                      : undefined
                  }
                >
                  {line.jobWorkerName ?? "Not set"}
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
              {line.status !== order.status && (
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
              )}
            </dl>
            {multiLine && (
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
                    variant="destructive-outline"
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
      <div className="job-detail-danger">
        <Button
          variant="destructive-outline"
          disabled={disabled}
          onClick={() => void remove()}
        >
          <Trash aria-hidden="true" />
          Delete order
        </Button>
      </div>
      {dialog}
    </WorkPage>
  );
}
