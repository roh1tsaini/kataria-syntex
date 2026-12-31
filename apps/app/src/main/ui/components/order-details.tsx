import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Ban,
  Check,
  FileQuestionMark,
  ReceiptText,
  PencilLine,
  RotateCcw,
  Send,
  Trash,
  Undo2,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { fmtDateTime } from "@kataria-syntex/app-core/format-date";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { fmtDay, fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import {
  formatOrderNumber,
  type OrderLinkedRecord,
  type OrderLinkedRecordKind,
} from "@kataria-syntex/shared/orders-core";
import {
  type OrderRecord,
  type OrderStatusAction,
} from "@kataria-syntex/shared/orders";
import { changeOrderStatus, deleteOrder } from "@/lib/business-api";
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
import { HeadingText, slashTitle } from "./heading-text";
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
import { OrderLinkedRecordsSkeleton } from "./work-layer-skeleton";
import {
  computeOrderRowStage,
  type OrderRowProgress,
} from "@kataria-syntex/shared/flow-core";
import { invalidateFlowQueries } from "@/lib/job-work-flow-queries";
import { useMarkReturned } from "./job-lots/return-sheet";
import {
  OrderReturnSheetHost,
  findOpenLotIdsForLines,
} from "./order-board/lazy-return-sheet";
import {
  emptyOrderRowProgress,
  orderRowHeadline,
  orderRowPrimaryAction,
  orderRowStageLabel,
  orderRowStageTone,
  orderRowStatusLine,
} from "./order-board/order-row-helpers";
import { primaryAllowed } from "./order-board/order-row-menu";
import { OrderHistoryDialog } from "./order-history/order-history";
import {
  computeOrderRowLeft,
  computeOrderSummaryTotals,
  formatHistoryGood,
  formatHistoryQty,
  formatWeightDiff,
  type OrderHistoryRow,
} from "./order-history/order-history-format";
import { newChallanHref } from "@/ui/lib/challan-handoff";
import { todayIso } from "@/ui/lib/date-iso";
import { useAccess } from "@/ui/hooks/use-access";
import "@/ui/styles/job-work.css";
import "@/ui/styles/order-details.css";
import "@/ui/styles/order-rows.css";

import {
  OrderReopenedError,
  orderStatusLabel,
  saveOrderCompletionReason,
  undoOrderCompletion,
  type OrderCompletionReasonDraft,
} from "@/lib/order-details-helpers";

type OrderDetailsPageProps = {
  order: OrderRecord;
  /** False while another layer sits above this one; the wide window closes. */
  visible?: boolean;
  onBack: () => void;
  onEdit: () => void;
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

const linkedRecordLabels: Record<OrderLinkedRecordKind, string> = {
  job_work: "Job work",
  challan: "Challan",
};
/**
 * The page a linked movement opens. Both challans and job work stack their
 * record pages in `task`.
 */
function orderLinkedRecordHref(record: OrderLinkedRecord): string {
  const id = encodeURIComponent(record.id);
  switch (record.kind) {
    case "job_work":
      return `/job-work?task=view:${id}`;
    case "challan":
      return `/challans?task=view:${id}`;
  }
}
/** A stored status token reads as a label: `pending_status` -> `Pending status`. */
function linkedRecordStatusLabel(status: string): string {
  const text = status.replace(/[_-]+/g, " ").trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : status;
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
            It was deleted, or the link is old.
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
export function OrderDetailsPage({
  order,
  visible = true,
  onBack,
  onEdit,
  onUpdated,
  onDeleted,
  onReload,
  initialReasonDraft = null,
  onConsumeReasonDraft,
  onUndoCompleted,
  onOpenReason,
}: OrderDetailsPageProps) {
  const wide = useWideLayout();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const dialogTitleRef = useRef<HTMLHeadingElement>(null);
  const descriptionId = useId();
  const scrolled = useRef(0);
  const paneRef = useCallback((pane: HTMLElement | null) => {
    if (pane) pane.scrollTop = scrolled.current;
  }, []);
  const [returnLineIds, setReturnLineIds] = useState<string[] | null>(null);
  const [historyRow, setHistoryRow] = useState<OrderHistoryRow | null>(null);
  const quickReturn = useMarkReturned(order.companyId);
  const markLineReturned = async (line: OrderRecord["lines"][number]) => {
    if (quickReturn.isPending) return;
    try {
      const lotIds = await findOpenLotIdsForLines(order.companyId, [line.id]);
      if (lotIds.length === 0) {
        setError("No open lots found for this row.");
        return;
      }
      await quickReturn.markReturned(lotIds, {
        label: orderRowHeadline({
          colorId: line.colorId,
          colorName: line.colorName,
          denier: line.denier,
        }),
        onReturned: () => {
          void invalidateFlowQueries(order.companyId);
          void linkedQuery.refetch();
          void onReload().catch(() => undefined);
        },
      });
    } catch (cause) {
      setError(friendlyError(cause, "Could not mark returned."));
    }
  };
  const restoreFocus = () => {
    // The Rows view opens an order from a row title, the Orders view from its
    // Details button.
    const trigger = document.querySelector<HTMLElement>(
      `[data-opens-order="${CSS.escape(order.id)}"], [aria-label^="Details for ${CSS.escape(formatOrderNumber(order.number))}"]`,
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
  const orders = useAccess("orders");
  const jobWork = useAccess("job_work");
  const challans = useAccess("challans");
  const canViewRecord = (kind: OrderLinkedRecordKind) =>
    kind === "job_work" ? jobWork.view : challans.view;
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
        "It moves to the Recycle bin. Its number is never used again.",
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
  const active = lines.some((line) => line.status === "open");
  const completed = lines.some((line) => line.status === "completed");
  const canReopen = lines.some(
    (line) => line.status === "completed" || line.status === "cancelled",
  );
  const primaryAction = active ? "completed" : canReopen ? "reopen" : null;
  const today = todayIso();
  const overdue =
    order.dueDate !== null && order.dueDate < today && order.status === "open";
  const disabled = busy || conflict;
  const linkedOrder = linkedQuery.data?.order;
  const linkedLineById = new Map(
    (linkedOrder?.lines ?? []).map((item) => [item.id, item]),
  );
  const lineProgressOf = (
    line: OrderRecord["lines"][number],
  ): OrderRowProgress => {
    const fresh = linkedLineById.get(line.id)?.progress ?? line.progress;
    return fresh ?? emptyOrderRowProgress(line.targetCones, line.targetKg);
  };
  const lineWeightDiffOf = (
    line: OrderRecord["lines"][number],
  ): number | null => {
    const fresh = linkedLineById.get(line.id)?.weightDiffKg;
    if (fresh !== undefined) return fresh;
    return line.weightDiffKg ?? null;
  };
  const lineStageOf = (line: OrderRecord["lines"][number]) =>
    computeOrderRowStage(line.status, lineProgressOf(line));
  const summaryTotals = computeOrderSummaryTotals(
    lines.map((line) => ({
      status: line.status,
      targetCones: line.targetCones,
      targetKg: line.targetKg,
      progress: lineProgressOf(line),
      weightDiffKg: lineWeightDiffOf(line),
    })),
  );
  const linkedRecords = linkedQuery.data?.linkedRecords ?? [];
  const hasCancellable = lines.some((line) => line.status !== "cancelled");
  const primary =
    primaryAction === "completed" ? (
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
  const actions = orders.edit ? (
    <>
      <MoreMenu items={moreItems} label="More order actions" disabled={busy} />
      {primary}
    </>
  ) : undefined;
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
      <h2 className="section-title">{pending.label}</h2>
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
  const runRowPrimaryAction = (line: OrderRecord["lines"][number]) => {
    const stage = lineStageOf(line);
    const primaryStep = orderRowPrimaryAction(stage);
    if (primaryStep.kind === "send") {
      navigate(newChallanHref("job_work", { rowIds: [line.id] }));
      return;
    }
    if (primaryStep.kind === "return") {
      void markLineReturned(line);
      return;
    }
    if (primaryStep.kind === "deliver") {
      navigate(newChallanHref("delivery", { rowIds: [line.id] }));
      return;
    }
    void change({
      target: "line",
      lineId: line.id,
      status: "open",
      reason: null,
      revision: order.revision,
    });
  };

  const lineMoreItems = (
    line: OrderRecord["lines"][number],
    index: number,
  ): MoreMenuItem[] => {
    const items: MoreMenuItem[] = [];
    const lineProgress = lineProgressOf(line);
    const stage = lineStageOf(line);
    if (jobWork.edit && stage !== "cancelled" && stage !== "finished") {
      items.push({
        id: "send",
        label: "Send to job work",
        icon: Send,
        disabled,
        onSelect: () =>
          navigate(newChallanHref("job_work", { rowIds: [line.id] })),
      });
    }
    if (jobWork.edit && (stage === "at_worker" || lineProgress.hasOpenLot)) {
      items.push({
        id: "return",
        label: "Mark returned",
        icon: Undo2,
        disabled,
        onSelect: () => void markLineReturned(line),
      });
      items.push({
        id: "return-count",
        label: "Return with count",
        icon: Check,
        disabled,
        onSelect: () => setReturnLineIds([line.id]),
      });
    }
    if (challans.edit && stage !== "cancelled") {
      items.push({
        id: "deliver",
        label: "Make delivery challan",
        icon: ReceiptText,
        disabled,
        onSelect: () =>
          navigate(newChallanHref("delivery", { rowIds: [line.id] })),
      });
    }
    if (orders.edit && line.status === "open") {
      items.push({
        id: "finish",
        label: "Finish row",
        icon: Check,
        disabled,
        onSelect: () =>
          start({
            label: `Finish row ${index + 1}`,
            target: "line",
            lineId: line.id,
            status: "completed",
          }),
      });
      items.push({
        id: "cancel",
        label: "Cancel row",
        icon: Ban,
        destructive: true,
        disabled,
        onSelect: () =>
          start({
            label: `Cancel row ${index + 1}`,
            target: "line",
            lineId: line.id,
            status: "cancelled",
          }),
      });
    }
    if (
      orders.edit &&
      (line.status === "completed" || line.status === "cancelled")
    ) {
      items.push({
        id: "reopen",
        label: "Reopen row",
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

  const orderTitle = slashTitle(
    formatOrderNumber(order.number),
    order.partyName,
  );

  const renderFigures = (
    figures: {
      orderedCones: number | null;
      orderedKg: number | null;
      sentCones: number;
      sentKg: number;
      goodCones: number;
      goodKg: number;
      rejectedOpenCones: number;
      lostCones: number;
      lostKg: number;
      deliveredCones: number;
      deliveredKg: number;
      leftCones: number | null;
      leftKg: number | null;
      weightDiffKg: number | null;
      counted: boolean;
      hasReturn: boolean;
    },
    label: string,
  ) => {
    const ordered = formatHistoryQty(figures.orderedCones, figures.orderedKg);
    const sent = formatHistoryQty(figures.sentCones, figures.sentKg, {
      zeroAsDash: false,
    });
    const good = formatHistoryGood(figures);
    const lost = formatHistoryQty(
      figures.lostCones > 0 ? figures.lostCones : figures.lostKg > 0 ? null : 0,
      figures.lostKg > 0 ? figures.lostKg : null,
      { zeroAsDash: false },
    );
    const delivered = formatHistoryQty(
      figures.deliveredCones,
      figures.deliveredKg,
    );
    const left = formatHistoryQty(figures.leftCones, figures.leftKg);
    const weightDiff = formatWeightDiff(figures.weightDiffKg, {
      uncounted: figures.hasReturn && !figures.counted,
    });
    const items = [
      {
        label: "Ordered",
        primary: ordered.primary,
        secondary: ordered.secondary,
        muted: ordered.muted,
      },
      {
        label: "Sent",
        primary: sent.primary,
        secondary: sent.secondary,
        muted: sent.muted,
      },
      {
        label: "Good",
        primary: good.primary,
        secondary: good.secondary,
        muted: good.muted,
      },
      {
        label: "Rejected",
        primary: fmtInt(figures.rejectedOpenCones),
        secondary: null,
        muted: false,
        tone: figures.rejectedOpenCones > 0 ? ("reject" as const) : undefined,
      },
      {
        label: "Lost",
        primary: lost.primary,
        secondary: lost.secondary,
        muted: lost.muted,
        tone:
          figures.lostCones > 0 || figures.lostKg > 0
            ? ("lost" as const)
            : undefined,
      },
      {
        label: "Delivered",
        primary: delivered.primary,
        secondary: delivered.secondary,
        muted: delivered.muted,
      },
      {
        label: "Left",
        primary: left.primary,
        secondary: left.secondary,
        muted: left.muted,
      },
      {
        label: "Weight diff",
        primary: weightDiff.text,
        secondary: null,
        muted: weightDiff.muted,
      },
    ];
    return (
      <dl className="order-detail-figures" aria-label={label}>
        {items.map((item) => (
          <div key={item.label} className="order-detail-figure">
            <dt>{item.label}</dt>
            <dd>
              <span
                className="order-detail-figure-value"
                data-muted={item.muted ? "true" : undefined}
                data-tone={item.tone}
              >
                {item.primary}
              </span>
              {item.secondary && (
                <span className="order-detail-figure-sub">
                  {item.secondary}
                </span>
              )}
            </dd>
          </div>
        ))}
      </dl>
    );
  };

  const renderRowCards = () => (
    <div className="order-detail-row-list">
      {lines.map((line, index) => {
        const lineProgress = lineProgressOf(line);
        const weightDiffKg = lineWeightDiffOf(line);
        const stage = lineStageOf(line);
        const isCancelled = stage === "cancelled";
        const left = computeOrderRowLeft(
          line.status,
          line.targetCones,
          line.targetKg,
          lineProgress.deliveredCones,
          lineProgress.deliveredKg,
        );
        const statusLine = orderRowStatusLine({
          status: line.status,
          stage,
          jobWorkerName: line.jobWorkerName,
          progress: lineProgress,
        });
        const primaryStep = orderRowPrimaryAction(stage);
        const canPrimary = primaryAllowed(primaryStep.kind, {
          send: jobWork.edit,
          returns: jobWork.edit,
          deliver: challans.edit,
          edit: orders.edit,
        });
        const headline = orderRowHeadline({
          colorId: line.colorId,
          colorName: line.colorName,
          denier: line.denier,
        });
        const rowFigures = {
          orderedCones: isCancelled ? null : line.targetCones,
          orderedKg: isCancelled ? null : line.targetKg,
          sentCones: lineProgress.sentCones,
          sentKg: lineProgress.sentKg,
          goodCones: lineProgress.goodCones,
          goodKg: lineProgress.goodKg,
          rejectedOpenCones: lineProgress.rejectedOpenCones,
          lostCones: lineProgress.lostCones,
          lostKg: lineProgress.lostKg,
          deliveredCones: lineProgress.deliveredCones,
          deliveredKg: lineProgress.deliveredKg,
          leftCones: left.leftCones,
          leftKg: left.leftKg,
          weightDiffKg,
          counted: lineProgress.counted,
          hasReturn: lineProgress.hasReturn,
        };
        const openHistory = () =>
          setHistoryRow({
            id: line.id,
            orderId: order.id,
            date: order.date,
            refNo: formatOrderNumber(order.number),
            partyName: order.partyName,
            denier: line.denier,
            colorId: line.colorId,
            colorName: line.colorName,
            ...rowFigures,
            stage,
          });
        return (
          <article
            key={line.id}
            className="order-detail-row-card"
            data-cancelled={isCancelled ? "true" : undefined}
            data-stage={stage}
            aria-label={`Row ${index + 1}: ${headline}`}
          >
            <div className="order-row-top">
              <div className="order-row-identity">
                <div className="order-row-title-row">
                  <span className="text-(length:--text-body) font-semibold text-foreground">
                    {headline}
                  </span>
                  <Badge
                    variant={orderRowStageTone(stage)}
                    className="status-badge"
                    data-stage={stage}
                  >
                    {orderRowStageLabel(stage)}
                  </Badge>
                </div>
                {line.jobWorkerName && (
                  <p className="order-row-sub">{line.jobWorkerName}</p>
                )}
              </div>
              <div className="order-row-aside">
                <MoreMenu
                  items={lineMoreItems(line, index)}
                  label={`More actions for row ${index + 1}`}
                  disabled={disabled}
                />
              </div>
            </div>

            {renderFigures(rowFigures, `Figures for row ${index + 1}`)}

            <div className="order-row-foot">
              <p className="order-row-now" data-tone={statusLine.tone}>
                {/* The badge beside the title already says this word. */}
                {statusLine.main === orderRowStageLabel(stage)
                  ? null
                  : statusLine.main}
                {statusLine.rejected && (
                  <>
                    {" · "}
                    <span className="order-row-rejected">
                      {statusLine.rejected}
                    </span>
                  </>
                )}
              </p>
              <div className="order-row-foot-actions">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={openHistory}
                >
                  History
                </Button>
                {canPrimary && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={disabled}
                    onClick={() => runRowPrimaryAction(line)}
                  >
                    {primaryStep.label}
                  </Button>
                )}
              </div>
            </div>
            {line.status !== order.status &&
              (line.statusReason || line.statusChangedAt) && (
                <p className="text-(length:--text-meta) text-muted-foreground wrap-anywhere m-0">
                  {line.statusChangedAt && (
                    <time dateTime={line.statusChangedAt}>
                      {fmtDateTime(line.statusChangedAt)}
                    </time>
                  )}
                  {line.statusReason
                    ? `${line.statusChangedAt ? " · " : ""}${line.statusReason}`
                    : null}
                </p>
              )}
          </article>
        );
      })}
    </div>
  );

  const compactSummary = (
    <section
      className="order-detail-compact-summary"
      aria-label="Order summary"
    >
      <div className="order-detail-summary-top">
        <Badge
          variant={orderStatusBadgeVariant(order.status)}
          className="status-badge"
          data-status={order.status}
        >
          {orderStatusLabel(order.status)}
        </Badge>
        {statusChangedAt && (
          <span className="text-(length:--text-meta) text-muted-foreground wrap-anywhere">
            <time dateTime={statusChangedAt}>
              {fmtDateTime(statusChangedAt)}
            </time>
            {statusChangeReason ? ` · ${statusChangeReason}` : null}
          </span>
        )}
      </div>
      <dl className="order-detail-meta-grid">
        <div className="order-detail-meta-item">
          <dt>Date</dt>
          <dd className="tabular-nums">{fmtDay(order.date)}</dd>
        </div>
        {order.dueDate && (
          <div className="order-detail-meta-item">
            <dt>Due</dt>
            <dd
              className="order-row-due"
              data-overdue={overdue ? "true" : undefined}
            >
              {fmtDay(order.dueDate)}
              {overdue && <span className="sr-only"> (Overdue)</span>}
            </dd>
          </div>
        )}
        {order.deliveryLocationAddress && (
          <div className="order-detail-meta-item">
            <dt>Address</dt>
            <dd className="whitespace-pre-wrap wrap-anywhere">
              {order.deliveryLocationAddress}
            </dd>
          </div>
        )}
        {order.notes && (
          <div className="order-detail-meta-item">
            <dt>Notes</dt>
            <dd className="whitespace-pre-wrap wrap-anywhere">{order.notes}</dd>
          </div>
        )}
      </dl>
      {lines.some((line) => line.status !== "cancelled") && (
        <div className="order-detail-summary-totals">
          {renderFigures(summaryTotals, "Order totals")}
        </div>
      )}
    </section>
  );

  const returnSheetNode = (
    <>
      {quickReturn.sheet}
      {returnLineIds ? (
        <OrderReturnSheetHost
          companyId={order.companyId}
          orderLineIds={returnLineIds}
          onClose={() => setReturnLineIds(null)}
          onReturned={() => {
            setReturnLineIds(null);
            void invalidateFlowQueries(order.companyId);
            void linkedQuery.refetch();
            void onReload().catch(() => undefined);
          }}
        />
      ) : null}
      {historyRow ? (
        <OrderHistoryDialog
          companyId={order.companyId}
          row={historyRow}
          linkedRecords={linkedRecords}
          onClose={() => setHistoryRow(null)}
        />
      ) : null}
    </>
  );

  if (wide) {
    if (!visible) return null;
    return (
      <Dialog
        handoff="window"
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
            <DialogTitle ref={dialogTitleRef} className="sr-only">
              {orderTitle}
            </DialogTitle>
            <h1
              ref={titleRef}
              tabIndex={-1}
              className="settings-dialog-section-title"
            >
              <HeadingText text={orderTitle} />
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
              ref={paneRef}
              className="settings-dialog-pane order-details-pane"
              aria-label="Order details"
              onScroll={(event) => {
                scrolled.current = event.currentTarget.scrollTop;
              }}
            >
              <p id={descriptionId} className="sr-only">
                {orderTitle}
              </p>
              {errorNotice}
              {compactSummary}
              <section className="order-details-section" aria-label="Rows">
                <h2 className="section-title">Rows</h2>
                {renderRowCards()}
              </section>
              {pendingSection}
              <section
                className="order-details-section"
                aria-label="Linked lots and challans"
              >
                <h2 className="section-title">Linked lots and challans</h2>
                {linkedQuery.isPending ? (
                  <OrderLinkedRecordsSkeleton wide />
                ) : linkedQuery.isError ? (
                  <div className="order-details-empty-row">
                    <p className="order-details-empty">
                      Linked lots and challans could not load.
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
                    No linked job work lots or challans yet.
                  </p>
                ) : (
                  <div className="order-details-table-frame">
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
                                {canViewRecord(item.kind) ? (
                                  <Link
                                    className="record-link"
                                    to={orderLinkedRecordHref(item)}
                                    aria-label={`Open ${linkedRecordLabels[item.kind]} ${item.number}`}
                                  >
                                    {item.number}
                                  </Link>
                                ) : (
                                  item.number
                                )}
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
                  </div>
                )}
              </section>
            </section>
            {(orders.edit || orders.remove) && (
              <footer className="order-details-footer">
                {orders.remove && (
                  <Button
                    variant="destructive-outline"
                    disabled={disabled}
                    onClick={() => void remove()}
                  >
                    <Trash aria-hidden="true" />
                    Delete order
                  </Button>
                )}
                <div className="order-details-footer-actions">{actions}</div>
              </footer>
            )}
          </div>
          {returnSheetNode}
          {dialog}
        </DialogContent>
      </Dialog>
    );
  }
  return (
    <WorkPage
      id="order-details"
      width="compact"
      title={orderTitle}
      onBack={onBack}
      backDisabled={busy}
      actions={actions}
      actionsClassName="job-detail-footer"
    >
      {errorNotice}
      {compactSummary}
      <section className="job-section" aria-label="Rows">
        <h2 className="section-title">Rows</h2>
        {renderRowCards()}
      </section>
      {pendingSection}
      <section
        className="order-details-section"
        aria-label="Linked lots and challans"
      >
        <h2 className="section-title">Linked lots and challans</h2>
        <div className="order-detail-compact-summary">
          {linkedQuery.isPending ? (
            <OrderLinkedRecordsSkeleton wide={false} />
          ) : linkedQuery.isError ? (
            <div className="grid justify-items-start gap-2">
              <p className="job-detail-empty">
                Linked lots and challans could not load.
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
            <p className="job-detail-empty">
              No linked job work lots or challans yet.
            </p>
          ) : (
            <ul className="job-list">
              {linkedRecords.map((item) => (
                <li key={`${item.kind}-${item.id}`}>
                  <div className="grid min-w-0 gap-1">
                    <span className="register-badges">
                      {canViewRecord(item.kind) ? (
                        <Link
                          className="record-link"
                          to={orderLinkedRecordHref(item)}
                          aria-label={`Open ${linkedRecordLabels[item.kind]} ${item.number}`}
                        >
                          {item.number}
                        </Link>
                      ) : (
                        <span className="font-medium">{item.number}</span>
                      )}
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
        </div>
      </section>
      {orders.remove && (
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
      )}
      {returnSheetNode}
      {dialog}
    </WorkPage>
  );
}
