import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Ban,
  Check,
  FileQuestionMark,
  PencilLine,
  ReceiptText,
  RotateCcw,
  Send,
  Trash,
  Undo2,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { fmtDay, fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import type { OrderStatus } from "@kataria-syntex/shared/orders-core";
import {
  computeOrderRowStage,
  orderRowNeeds,
  type OrderRowProgress,
} from "@kataria-syntex/shared/flow-core";
import { deleteOrder } from "@/lib/business-api";
import {
  OrderReopenedError,
  orderStatusLabel,
  saveOrderReason,
} from "@/lib/order-details-helpers";
import { orderEnvelopeQuery } from "@/lib/orders-queries";
import { registerAccountKey } from "@/lib/query";
import { newChallanHref } from "@/ui/lib/challan-handoff";
import { orderStatusBadgeVariant } from "@/ui/lib/order-status";
import { useAccess } from "@/ui/hooks/use-access";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { useConfirm } from "./confirm-dialog";
import { slashTitle } from "./heading-text";
import { useMarkReturned } from "./job-lots/return-sheet";
import { LoadingButton } from "./loading-button";
import { MoreMenu, type MoreMenuItem } from "./more-menu";
import {
  OrderReturnSheetHost,
  findOpenLotIdsForOrders,
} from "./order-board/lazy-return-sheet";
import {
  emptyOrderRowProgress,
  orderRowHeadline,
  orderRowPrimaryAction,
  orderRowStageLabel,
  orderRowStageTone,
} from "./order-board/order-row-helpers";
import { primaryAllowed } from "./order-board/order-row-menu";
import { OrderHistoryTable } from "./order-history/order-history";
import {
  NOT_COUNTED_LABEL,
  computeOrderRowLeft,
  type OrderHistoryRow,
} from "./order-history/order-history-format";
import {
  RecordFacts,
  RecordFigures,
  RecordSection,
  type RecordFact,
  type RecordFigure,
} from "./record-view";
import { ScreenNotice } from "./screen-notice";
import { toast } from "./toast";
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
  onBack: () => void;
  onEdit: () => void;
  onUpdated: (order: OrderRecord) => void;
  onDeleted: () => void;
  onReload: () => Promise<void>;
  onStatus: (order: OrderRecord, status: OrderStatus) => void;
  statusBusy: boolean;
  /** Opened by **Add reason** on the notice a closed order leaves. */
  addingReason: boolean;
  onReasonOpened: () => void;
};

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

function buildOrderFigure(
  label: string,
  cones: number | null,
  kg: number | null,
  options?: { danger?: boolean },
): RecordFigure {
  if (cones !== null && cones > 0) {
    return {
      label,
      value: fmtInt(cones),
      sub: kg !== null && kg > 0 ? `${fmtKg(kg)} kg` : undefined,
      tone: options?.danger ? "danger" : undefined,
    };
  }
  if (kg !== null && kg > 0) {
    return {
      label,
      value: fmtKg(kg),
      unit: "kg",
      tone: options?.danger ? "danger" : undefined,
    };
  }
  if (cones === null) {
    return { label, value: "-", tone: "muted" };
  }
  return { label, value: "0", tone: "muted" };
}

function buildGoodFigure(progress: OrderRowProgress): RecordFigure {
  if (!progress.counted) {
    if (progress.goodCones === 0 && progress.goodKg === 0) {
      return { label: "Good", value: NOT_COUNTED_LABEL, tone: "muted" };
    }
    if (progress.goodCones > 0) {
      return {
        label: "Good",
        value: fmtInt(progress.goodCones),
        sub: NOT_COUNTED_LABEL,
      };
    }
    return {
      label: "Good",
      value: fmtKg(progress.goodKg),
      unit: "kg",
      sub: NOT_COUNTED_LABEL,
    };
  }
  return buildOrderFigure("Good", progress.goodCones, progress.goodKg);
}

export function OrderDetailsPage({
  order,
  onBack,
  onEdit,
  onUpdated,
  onDeleted,
  onReload,
  onStatus,
  statusBusy,
  addingReason,
  onReasonOpened,
}: OrderDetailsPageProps) {
  const navigate = useNavigate();
  const [saving, setBusy] = useState(false);
  const busy = saving || statusBusy;
  const busyRef = useRef(false);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const [returnOrderIds, setReturnOrderIds] = useState<string[] | null>(null);
  const quickReturn = useMarkReturned(order.companyId);

  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [reasonOpen, setReasonOpen] = useState(false);
  const [reason, setReason] = useState("");
  const { confirm, dialog } = useConfirm();
  const user = useAuth((state) => state.user);
  const orders = useAccess("orders");
  const jobWork = useAccess("job_work");
  const challans = useAccess("challans");

  // Linked records and fresh progress refresh with the order's revision.
  const linkedQuery = useQuery(
    orderEnvelopeQuery(
      registerAccountKey(user),
      order.companyId,
      order.id,
      order.revision,
    ),
  );
  const freshOrder = linkedQuery.data?.order ?? order;
  const progress: OrderRowProgress =
    freshOrder.progress ??
    emptyOrderRowProgress(freshOrder.targetCones, freshOrder.targetKg);
  const weightDiffKg = freshOrder.weightDiffKg ?? null;
  const stage =
    freshOrder.stage ?? computeOrderRowStage(freshOrder.status, progress);

  usePendingSaveGuard(saving);
  useEffect(() => {
    if (!addingReason || order.status === "open") return;
    setReason(order.statusReason ?? "");
    setReasonOpen(true);
    onReasonOpened();
  }, [addingReason, onReasonOpened, order.status, order.statusReason]);
  useEffect(() => {
    if (!reasonOpen) return;
    const frame = requestAnimationFrame(() => {
      reasonRef.current?.focus({ preventScroll: true });
      reasonRef.current?.scrollIntoView({
        block: "nearest",
        behavior: "instant",
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [reasonOpen]);
  if (reasonOpen && order.status === "open") setReasonOpen(false);

  const markOrderReturned = async () => {
    if (quickReturn.isPending) return;
    try {
      const lotIds = await findOpenLotIdsForOrders(order.companyId, [order.id]);
      if (lotIds.length === 0) {
        setError("No open lots found for this order.");
        return;
      }
      await quickReturn.markReturned(lotIds, {
        label: orderRowHeadline(freshOrder),
      });
    } catch (cause) {
      setError(friendlyError(cause, "Could not mark returned."));
    }
  };

  const report = (cause: unknown) => {
    if (cause instanceof ApiError && cause.code === "order_revision_conflict") {
      setConflict(true);
      setError(
        "This order changed elsewhere. Reload it before making changes.",
      );
    } else setError(friendlyError(cause));
  };

  const saveReason = async () => {
    const text = reason.trim() || null;
    if (!text && !order.statusReason) {
      setReasonOpen(false);
      return;
    }
    if (busyRef.current || conflict) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      onUpdated(await saveOrderReason(order, text));
      setReasonOpen(false);
      toast.success("Reason saved");
    } catch (cause) {
      if (cause instanceof OrderReopenedError) {
        setReasonOpen(false);
        setError(cause.message);
        void onReload().catch(() => undefined);
      } else report(cause);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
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
      await deleteOrder(order.companyId, order.id, freshOrder.revision);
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
      setReasonOpen(false);
    } catch (cause) {
      setError(friendlyError(cause));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const reasonTitle = `Add ${order.status === "cancelled" ? "cancellation" : "completion"} reason`;
  const disabled = busy || conflict;
  const linkedRecords = linkedQuery.data?.linkedRecords ?? [];
  const isOpen = freshOrder.status === "open";
  const isCancelled = freshOrder.status === "cancelled";

  const needs = orderRowNeeds(freshOrder.status, progress);
  const hasNextStep = needs.toSend || needs.atWorker || needs.ready;
  const primaryStep = orderRowPrimaryAction(stage);
  const canPrimaryStep =
    isOpen &&
    hasNextStep &&
    primaryAllowed(primaryStep.kind, {
      send: jobWork.edit,
      returns: jobWork.edit,
      deliver: challans.edit,
      edit: orders.edit,
    });

  const runPrimaryStep = () => {
    if (primaryStep.kind === "send") {
      navigate(newChallanHref("job_work", { rowIds: [order.id] }));
      return;
    }
    if (primaryStep.kind === "return") {
      void markOrderReturned();
      return;
    }
    if (primaryStep.kind === "deliver") {
      navigate(newChallanHref("delivery", { rowIds: [order.id] }));
      return;
    }
    onStatus(freshOrder, "open");
  };

  const primary = canPrimaryStep ? (
    <Button disabled={disabled} onClick={runPrimaryStep}>
      {primaryStep.kind === "send" && <Send aria-hidden />}
      {primaryStep.kind === "return" && <Undo2 aria-hidden />}
      {primaryStep.kind === "deliver" && <ReceiptText aria-hidden />}
      {primaryStep.label}
    </Button>
  ) : !orders.edit ? null : isOpen ? (
    <Button
      disabled={disabled}
      onClick={() => onStatus(freshOrder, "completed")}
    >
      <Check aria-hidden />
      Complete order
    </Button>
  ) : (
    <Button disabled={disabled} onClick={() => onStatus(freshOrder, "open")}>
      <RotateCcw aria-hidden />
      Reopen order
    </Button>
  );

  const primaryKind = canPrimaryStep ? primaryStep.kind : null;

  const moreItems: MoreMenuItem[] = [
    ...(jobWork.edit && isOpen && primaryKind !== "send"
      ? [
          {
            id: "send",
            label: "Send to job work",
            icon: Send,
            disabled,
            onSelect: () =>
              navigate(newChallanHref("job_work", { rowIds: [order.id] })),
          },
        ]
      : []),
    ...(jobWork.edit && (stage === "at_worker" || progress.hasOpenLot)
      ? [
          ...(primaryKind !== "return"
            ? [
                {
                  id: "return",
                  label: "Mark returned",
                  icon: Undo2,
                  disabled,
                  onSelect: () => void markOrderReturned(),
                },
              ]
            : []),
          {
            id: "return-count",
            label: "Return with count",
            icon: Check,
            disabled,
            onSelect: () => setReturnOrderIds([order.id]),
          },
        ]
      : []),
    ...(challans.edit && !isCancelled && primaryKind !== "deliver"
      ? [
          {
            id: "deliver",
            label: "Make delivery challan",
            icon: ReceiptText,
            disabled,
            onSelect: () =>
              navigate(newChallanHref("delivery", { rowIds: [order.id] })),
          },
        ]
      : []),
    ...(orders.edit && isOpen && primaryKind !== null
      ? [
          {
            id: "complete-order",
            label: "Complete order",
            icon: Check,
            disabled,
            onSelect: () => onStatus(freshOrder, "completed"),
          },
        ]
      : []),
    ...(orders.edit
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
    ...(orders.edit && !isCancelled
      ? [
          {
            id: "cancel-order",
            label: "Cancel order",
            icon: Ban,
            destructive: true,
            disabled,
            onSelect: () => onStatus(freshOrder, "cancelled"),
          },
        ]
      : []),
  ];

  const actions =
    primary || moreItems.length > 0 ? (
      <>
        {moreItems.length > 0 && (
          <MoreMenu
            items={moreItems}
            label="More order actions"
            disabled={busy}
          />
        )}
        {primary}
      </>
    ) : undefined;

  const left = computeOrderRowLeft(
    freshOrder.status,
    freshOrder.targetCones,
    freshOrder.targetKg,
    progress.deliveredCones,
    progress.deliveredKg,
  );

  const figures: RecordFigure[] = [
    buildOrderFigure("Ordered", freshOrder.targetCones, freshOrder.targetKg),
    buildOrderFigure("Sent", progress.sentCones, progress.sentKg),
    buildGoodFigure(progress),
    buildOrderFigure("Rejected", progress.rejectedOpenCones, null, {
      danger: progress.rejectedOpenCones > 0,
    }),
    buildOrderFigure("Lost", progress.lostCones, progress.lostKg, {
      danger: progress.lostCones > 0 || progress.lostKg > 0,
    }),
    buildOrderFigure(
      "Delivered",
      progress.deliveredCones,
      progress.deliveredKg,
    ),
    buildOrderFigure("Left", left.leftCones, left.leftKg),
  ];

  const facts: RecordFact[] = [
    {
      label: "Status",
      value: isOpen ? (
        <Badge
          variant={orderRowStageTone(stage)}
          data-status={freshOrder.status}
          data-stage={stage}
        >
          {orderRowStageLabel(stage)}
        </Badge>
      ) : (
        <Badge
          variant={orderStatusBadgeVariant(freshOrder.status)}
          data-status={freshOrder.status}
        >
          {orderStatusLabel(freshOrder.status)}
        </Badge>
      ),
    },
    { label: "Order date", value: fmtDay(freshOrder.date) },
    ...(freshOrder.denier
      ? [{ label: "Denier", value: freshOrder.denier }]
      : []),
    ...(freshOrder.colorId && freshOrder.colorName
      ? [{ label: "Color", value: freshOrder.colorName }]
      : []),
    ...(freshOrder.jobWorkerName
      ? [{ label: "Job worker", value: freshOrder.jobWorkerName }]
      : []),
    ...(weightDiffKg !== null && Math.abs(weightDiffKg) > 0.0005
      ? [{ label: "Weight difference", value: `${fmtKg(weightDiffKg)} kg` }]
      : []),
    ...(freshOrder.statusReason
      ? [
          {
            label: isCancelled ? "Cancellation reason" : "Completion reason",
            value: freshOrder.statusReason,
            wide: true,
          },
        ]
      : []),
    ...(freshOrder.deliveryLocationAddress
      ? [
          {
            label: "Address",
            value: freshOrder.deliveryLocationAddress,
            wide: true,
          },
        ]
      : []),
    ...(freshOrder.notes
      ? [{ label: "Note", value: freshOrder.notes, wide: true }]
      : []),
  ];

  const historyRow: OrderHistoryRow = {
    id: freshOrder.id,
    date: freshOrder.date,
    denier: freshOrder.denier,
    colorId: freshOrder.colorId,
    colorName: freshOrder.colorName,
    jobWorkerName: freshOrder.jobWorkerName,
    orderedCones: isCancelled ? null : freshOrder.targetCones,
    orderedKg: isCancelled ? null : freshOrder.targetKg,
    sentCones: progress.sentCones,
    sentKg: progress.sentKg,
    goodCones: progress.goodCones,
    goodKg: progress.goodKg,
    rejectedOpenCones: progress.rejectedOpenCones,
    lostCones: progress.lostCones,
    lostKg: progress.lostKg,
    deliveredCones: progress.deliveredCones,
    deliveredKg: progress.deliveredKg,
    leftCones: left.leftCones,
    leftKg: left.leftKg,
    weightDiffKg,
    counted: progress.counted,
    hasReturn: progress.hasReturn,
    stage,
  };

  return (
    <WorkPage
      id="order-details"
      width="compact"
      view
      title={slashTitle(freshOrder.orderNo, freshOrder.partyName)}
      onBack={onBack}
      backDisabled={busy}
      actions={actions}
      actionsClassName="job-detail-footer"
      danger={
        orders.remove ? (
          <Button
            variant="destructive-outline"
            disabled={disabled}
            onClick={() => void remove()}
          >
            <Trash aria-hidden />
            Delete order
          </Button>
        ) : undefined
      }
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

      {!isCancelled && (
        <RecordFigures label="Order figures" figures={figures} />
      )}

      <RecordFacts facts={facts} />

      {reasonOpen && (
        <section
          className="record-card grid gap-(--space-3) p-(--space-grid)"
          aria-label={reasonTitle}
        >
          <h2 className="section-title">{reasonTitle}</h2>
          <Field>
            <FieldLabel htmlFor="order-status-reason">Reason</FieldLabel>
            <Textarea
              ref={reasonRef}
              id="order-status-reason"
              maxLength={1000}
              value={reason}
              disabled={busy}
              onChange={(event) => setReason(event.target.value)}
            />
          </Field>
          <div className="job-inline-actions">
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => setReasonOpen(false)}
            >
              Cancel
            </Button>
            <LoadingButton
              loading={saving}
              disabled={conflict}
              onClick={() => void saveReason()}
            >
              Save reason
            </LoadingButton>
          </div>
        </section>
      )}

      <RecordSection title="History">
        <OrderHistoryTable
          companyId={freshOrder.companyId}
          revision={freshOrder.revision}
          row={historyRow}
          linkedRecords={linkedQuery.data ? linkedRecords : undefined}
          linkedLoading={linkedQuery.isPending}
        />
      </RecordSection>

      {quickReturn.sheet}
      {returnOrderIds ? (
        <OrderReturnSheetHost
          companyId={order.companyId}
          orderIds={returnOrderIds}
          onClose={() => setReturnOrderIds(null)}
          onReturned={() => setReturnOrderIds(null)}
        />
      ) : null}
      {dialog}
    </WorkPage>
  );
}
