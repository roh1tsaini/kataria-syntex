import { useCallback, useRef, useState } from "react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { toastError } from "@kataria-syntex/app-core/toast";
import type { OrderStatus } from "@kataria-syntex/shared/orders-core";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import { changeOrderStatus } from "@/lib/business-api";
import { orderStatusLabel, undoOrderStatus } from "@/lib/order-details-helpers";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { toast } from "@/ui/components/toast";
import { orderPendingKg, orderPendingWarning } from "@/ui/lib/order-status";

/**
 * Completing, reopening and cancelling an order, the same from the board, the
 * list and the opened order: weight still pending is asked about first, and a
 * closed order offers Undo.
 */
export function useOrderStatus({
  onChanged,
  onFailed,
  onAddReason,
}: {
  onChanged: (order: OrderRecord) => void;
  /** The order may have moved on elsewhere, so the page reads it again. */
  onFailed: () => void;
  onAddReason?: (order: OrderRecord) => void;
}) {
  const { confirm, dialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const run = useCallback(
    async (change: () => Promise<OrderRecord>) => {
      if (busyRef.current) return null;
      busyRef.current = true;
      setBusy(true);
      try {
        const updated = await change();
        onChanged(updated);
        return updated;
      } catch (failure) {
        toastError(friendlyError(failure, "Could not update the order."));
        onFailed();
        return null;
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [onChanged, onFailed],
  );

  const undo = useCallback(
    async (closed: OrderRecord) => {
      const order = await run(() => undoOrderStatus(closed));
      if (order)
        toast.success(
          `${order.orderNo} marked ${orderStatusLabel(order.status).toLowerCase()}`,
        );
    },
    [run],
  );

  const apply = useCallback(
    async (order: OrderRecord, status: OrderStatus) => {
      const updated = await run(() =>
        changeOrderStatus(order.companyId, order.id, {
          status,
          revision: order.revision,
          reason: null,
        }),
      );
      if (!updated) return;
      toast.success(
        `${updated.orderNo} marked ${orderStatusLabel(status).toLowerCase()}`,
        order.status === "open"
          ? {
              action: { label: "Undo", onClick: () => void undo(updated) },
              secondaryAction: onAddReason && {
                label: "Add reason",
                onClick: () => onAddReason(updated),
              },
            }
          : undefined,
      );
    },
    [onAddReason, run, undo],
  );

  const change = useCallback(
    (order: OrderRecord, status: OrderStatus) => {
      const pendingKg = orderPendingKg(order);
      if (status === "open" || (status === "completed" && pendingKg === 0)) {
        void apply(order, status);
        return;
      }
      const cancelling = status === "cancelled";
      const verb = cancelling ? "cancel" : "complete";
      void confirm({
        title: `${cancelling ? "Cancel" : "Complete"} ${order.orderNo}?`,
        description: [
          cancelling &&
            `${order.orderNo} for ${order.partyName} will be cancelled.`,
          pendingKg > 0 && orderPendingWarning(pendingKg, verb),
        ]
          .filter(Boolean)
          .join(" "),
        confirmLabel: cancelling ? "Cancel order" : "Complete order",
        destructive: cancelling,
        onConfirm: () => apply(order, status),
      });
    },
    [apply, confirm],
  );

  return { change, busy, dialog };
}
