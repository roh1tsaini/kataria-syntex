import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import {
  formatOrderNumber,
  type OrderStatus,
} from "@kataria-syntex/shared/orders-core";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import { changeOrderStatus, fetchOrder } from "@/lib/business-api";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { orderPendingKg, orderPendingWarning } from "@/ui/lib/order-status";
import { LoadingButton } from "./loading-button";
import { Skeleton } from "./motion";
import { ScreenNotice } from "./screen-notice";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { SheetTopBar } from "./ui/sheet-top-bar";
import { Field, FieldLabel } from "./ui/field";
import { Textarea } from "./ui/textarea";

type StatusChoice = {
  key: string;
  status: OrderStatus;
  label: string;
  /** Cancellations need a scope and confirm as destructive actions. */
  cancelScope?: "remaining" | "all";
};

/**
 * Order-level transitions offered by the floating status sheet. The rules
 * match the server and the Orders register: a direct step needs the matching
 * line state, and cancelling needs a line that is not already cancelled.
 */
function statusChoices(order: OrderRecord): StatusChoice[] {
  const statuses = order.lines.map((line) => line.status);
  const hasOpen = statuses.includes("open");
  const hasActive = statuses.some(
    (status) => status === "open" || status === "in_progress",
  );
  const hasCompleted = statuses.includes("completed");
  const active = order.status === "open" || order.status === "in_progress";
  const choices: StatusChoice[] = [];
  if (order.status === "open" && hasOpen)
    choices.push({
      key: "in_progress",
      status: "in_progress",
      label: "Mark in progress",
    });
  if (active && hasActive)
    choices.push({
      key: "completed",
      status: "completed",
      label: "Complete order",
    });
  if (active && hasCompleted)
    choices.push({
      key: "remaining",
      status: "cancelled",
      label: "Cancel remaining lines",
      cancelScope: "remaining",
    });
  if (active && statuses.some((status) => status !== "cancelled"))
    choices.push({
      key: "all",
      status: "cancelled",
      label: hasCompleted ? "Cancel entire order" : "Cancel order",
      cancelScope: "all",
    });
  if (!active)
    choices.push({ key: "open", status: "open", label: "Reopen order" });
  return choices;
}

/** Transitions that skip the confirmation step, exactly like the register. */
function appliesDirectly(choice: StatusChoice) {
  return choice.status === "in_progress" || choice.status === "open";
}

function confirmation(order: OrderRecord, choice: StatusChoice) {
  if (choice.status === "completed")
    return {
      title: `Complete ${formatOrderNumber(order.number)}?`,
      description: `Open and in-progress lines for ${order.partyName} will be marked completed.`,
    };
  if (choice.cancelScope === "remaining")
    return {
      title: "Cancel remaining lines?",
      description: `Only the active lines for ${order.partyName} will be cancelled; completed lines stay as they are.`,
    };
  const hasCompleted = order.lines.some((line) => line.status === "completed");
  return {
    title: `Cancel ${formatOrderNumber(order.number)}?`,
    description: hasCompleted
      ? `All lines for ${order.partyName}, including completed lines, will be cancelled.`
      : `All active lines for ${order.partyName} will be cancelled.`,
  };
}

/**
 * `Change status` from a Home order card: one floating island that keeps the
 * board or list visible, then explains the consequence of a completion or
 * cancellation in the same island before writing.
 */
export function OrderStatusSheet({
  companyId,
  orderId,
  initialOrder,
  returnFocus,
  onClose,
  onChanged,
}: {
  companyId: string | null;
  orderId: string;
  /** The record behind the row that opened the sheet; a deep link loads it. */
  initialOrder: OrderRecord | null;
  /** The card control that opened the sheet, so closing returns to it. */
  returnFocus?: HTMLElement | null;
  onClose: () => void;
  onChanged: (order: OrderRecord) => void;
}) {
  const reasonId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const phone = useFormFactor();
  const [order, setOrder] = useState<OrderRecord | null>(initialOrder);
  const [choice, setChoice] = useState<StatusChoice | null>(null);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  usePendingSaveGuard(saving);

  useEffect(() => {
    if (order || !companyId) return;
    const request = new AbortController();
    let live = true;
    void fetchOrder(companyId, orderId, request.signal)
      .then((record) => {
        if (live) setOrder(record);
      })
      .catch((failure: unknown) => {
        if (live)
          setError(friendlyError(failure, "Could not open this order."));
      });
    return () => {
      live = false;
      request.abort();
    };
  }, [companyId, orderId, order]);

  const submit = useCallback(
    async (next: StatusChoice) => {
      if (!order || saving || conflict) return;
      setSaving(true);
      setError(null);
      try {
        const updated = await changeOrderStatus(order.companyId, order.id, {
          target: "order",
          status: next.status,
          revision: order.revision,
          reason: reason.trim() || null,
          ...(next.cancelScope ? { cancelScope: next.cancelScope } : {}),
        });
        onChanged(updated);
      } catch (failure) {
        if (
          failure instanceof ApiError &&
          failure.code === "order_revision_conflict"
        ) {
          setConflict(true);
          return;
        }
        setError(
          friendlyError(failure, "Could not update this order. Try again."),
        );
      } finally {
        setSaving(false);
      }
    },
    [conflict, onChanged, order, reason, saving],
  );

  const reload = useCallback(() => {
    if (!companyId) return;
    setSaving(true);
    void fetchOrder(companyId, orderId)
      .then((latest) => {
        setOrder(latest);
        setChoice(null);
        setReason("");
        setError(null);
        setConflict(false);
      })
      .catch((failure: unknown) => setError(friendlyError(failure)))
      .finally(() => setSaving(false));
  }, [companyId, orderId]);

  // A step that swaps the choices for a confirmation unmounts the focused
  // option, so land on the heading instead of letting focus fall away.
  useEffect(() => {
    if (phone) titleRef.current?.focus({ preventScroll: true });
  }, [phone, choice]);

  const choices = order ? statusChoices(order) : [];
  const copy = order && choice ? confirmation(order, choice) : null;
  const pendingKg = order ? orderPendingKg(order) : 0;
  const pendingAction =
    choice?.status === "completed"
      ? "complete"
      : choice?.status === "cancelled"
        ? "cancel"
        : null;
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !saving) onClose();
      }}
    >
      <DialogContent
        presentation="form"
        className="ui-compact-dialog"
        showCloseButton={!phone}
        // Start on the heading, never on the bar's Close.
        initialFocus={phone ? titleRef : undefined}
        finalFocus={
          returnFocus
            ? () => (returnFocus.isConnected ? returnFocus : false)
            : undefined
        }
      >
        {phone ? (
          <SheetTopBar
            titleRef={titleRef}
            title={copy?.title ?? "Update order status"}
            hint={
              copy
                ? undefined
                : order
                  ? `${formatOrderNumber(order.number)} · ${order.partyName}`
                  : "Loading the current order…"
            }
            back={
              choice
                ? {
                    label: "Back to status choices",
                    onClick: () => setChoice(null),
                    disabled: saving,
                    chevron: true,
                  }
                : { label: "Close", onClick: onClose, disabled: saving }
            }
            action={
              choice
                ? {
                    label:
                      choice.status === "completed" ? "Complete" : choice.label,
                    onClick: () => void submit(choice),
                    loading: saving,
                    disabled: conflict,
                    variant: choice.cancelScope
                      ? "destructive-solid"
                      : "default",
                  }
                : undefined
            }
          />
        ) : (
          <DialogHeader>
            <DialogTitle>{copy?.title ?? "Update order status"}</DialogTitle>
            <DialogDescription>
              {copy?.description ??
                (order
                  ? `${formatOrderNumber(order.number)} · ${order.partyName}`
                  : "Loading the current order…")}
            </DialogDescription>
          </DialogHeader>
        )}
        {conflict && (
          <ScreenNotice
            tone="error"
            action={
              <Button
                variant="outline"
                size="sm"
                disabled={saving}
                onClick={reload}
              >
                Reload order
              </Button>
            }
          >
            This order changed elsewhere. Reload it before trying again.
          </ScreenNotice>
        )}
        {error && <ScreenNotice tone="error">{error}</ScreenNotice>}
        {order ? (
          choice && copy ? (
            <>
              {phone && (
                <DialogDescription>{copy.description}</DialogDescription>
              )}
              {pendingAction && pendingKg > 0 && (
                <ScreenNotice tone="warning">
                  {orderPendingWarning(pendingKg, pendingAction)}
                </ScreenNotice>
              )}
              <Field>
                <FieldLabel htmlFor={reasonId}>Reason</FieldLabel>
                <Textarea
                  id={reasonId}
                  maxLength={1000}
                  value={reason}
                  disabled={saving}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="e.g. delivered 97 kg and party closed order"
                />
              </Field>
              {!phone && (
                <DialogFooter>
                  <Button
                    variant="outline"
                    disabled={saving}
                    onClick={() => setChoice(null)}
                  >
                    Cancel
                  </Button>
                  <LoadingButton
                    variant={
                      choice.cancelScope ? "destructive-solid" : "default"
                    }
                    loading={saving}
                    disabled={conflict}
                    onClick={() => void submit(choice)}
                  >
                    {choice.status === "completed" ? "Complete" : choice.label}
                  </LoadingButton>
                </DialogFooter>
              )}
            </>
          ) : (
            <div className="action-sheet-options">
              {choices.length === 0 && (
                <p className="text-(length:--text-body) text-muted-foreground">
                  No status changes are available for this order.
                </p>
              )}
              {choices.map((option) => (
                <Button
                  key={option.key}
                  type="button"
                  variant={
                    option.cancelScope ? "destructive-outline" : "outline"
                  }
                  disabled={saving || conflict}
                  onClick={() =>
                    appliesDirectly(option)
                      ? void submit(option)
                      : setChoice(option)
                  }
                >
                  {option.label}
                </Button>
              ))}
            </div>
          )
        ) : (
          !error && (
            // On phone the top bar already announces the loading state in its
            // own live status line, so the skeleton is hidden from readers
            // there and stays a plain status on wide, where the description
            // is not a live region.
            <div
              role={phone ? undefined : "status"}
              aria-hidden={phone ? "true" : undefined}
              className="flex flex-col gap-3"
            >
              {!phone && (
                <span className="sr-only">Loading the current order…</span>
              )}
              {[0, 1].map((row) => (
                <Skeleton
                  key={row}
                  className="h-(--row-h-menu) w-full rounded-(--radius-control)"
                />
              ))}
            </div>
          )
        )}
      </DialogContent>
    </Dialog>
  );
}
