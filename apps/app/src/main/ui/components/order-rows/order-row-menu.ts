import {
  Ban,
  Check,
  ExternalLink,
  FileSpreadsheet,
  PencilLine,
  RotateCcw,
  Send,
  Undo2,
} from "lucide-react";
import type { OrderRowItem } from "@kataria-syntex/shared/job-work-flow";
import type { RegisterAction } from "@/ui/components/register-card";

/** What this person may do to order rows: sending and returns belong to Job
 *  work, delivery to Challans, and everything else to Orders. */
export type OrderRowAllowed = {
  send: boolean;
  returns: boolean;
  deliver: boolean;
  edit: boolean;
};

/** Whether a row's primary button may be offered. */
export function primaryAllowed(
  kind: "send" | "return" | "deliver" | "reopen",
  allowed: OrderRowAllowed,
): boolean {
  if (kind === "send") return allowed.send;
  if (kind === "return") return allowed.returns;
  if (kind === "deliver") return allowed.deliver;
  return allowed.edit;
}

type OrderRowActionHandlers = {
  onSend: (row: OrderRowItem) => void;
  onMarkReturned: (row: OrderRowItem) => void;
  onReturnWithCount: (row: OrderRowItem) => void;
  onDeliver: (row: OrderRowItem) => void;
  onOpenOrder: (orderId: string) => void;
  onEditOrder: (orderId: string) => void;
  onFinishRow: (row: OrderRowItem) => void;
  onReopenRow: (row: OrderRowItem) => void;
  onCancelRow: (row: OrderRowItem) => void;
};

/**
 * One unified list of row actions shared by the three-dot menu (phone and PC)
 * and the right-click context menu (PC).
 */
export function buildOrderRowActions(
  row: OrderRowItem,
  handlers: OrderRowActionHandlers,
  allowed: OrderRowAllowed,
): RegisterAction[] {
  const rowName = `${row.colorId && row.colorName ? `${row.colorName} ` : ""}${row.denier} (${row.orderNo})`;
  const actions: RegisterAction[] = [];

  if (allowed.send && row.stage !== "cancelled" && row.stage !== "finished") {
    actions.push({
      label: "Send to job work",
      name: `Send ${rowName} to job work`,
      icon: Send,
      onSelect: () => handlers.onSend(row),
    });
  }
  if (
    allowed.returns &&
    (row.progress.hasOpenLot || row.stage === "at_worker")
  ) {
    actions.push({
      label: "Mark returned",
      name: `Mark ${rowName} returned`,
      icon: Undo2,
      onSelect: () => handlers.onMarkReturned(row),
    });
    actions.push({
      label: "Return with count",
      name: `Return ${rowName} with count`,
      icon: Check,
      onSelect: () => handlers.onReturnWithCount(row),
    });
  }
  if (allowed.deliver && row.stage !== "cancelled") {
    actions.push({
      label: "Make delivery challan",
      name: `Make delivery challan for ${rowName}`,
      icon: FileSpreadsheet,
      onSelect: () => handlers.onDeliver(row),
    });
  }

  actions.push({
    label: "Open order",
    name: `Open ${row.orderNo} for ${row.partyName}`,
    icon: ExternalLink,
    onSelect: () => handlers.onOpenOrder(row.orderId),
  });
  if (!allowed.edit) return actions;
  actions.push({
    label: "Edit order",
    name: `Edit ${row.orderNo} for ${row.partyName}`,
    icon: PencilLine,
    onSelect: () => handlers.onEditOrder(row.orderId),
  });

  if (row.stage === "finished" || row.stage === "cancelled") {
    actions.push({
      label: "Reopen row",
      name: `Reopen ${rowName}`,
      icon: RotateCcw,
      onSelect: () => handlers.onReopenRow(row),
    });
  } else {
    actions.push({
      label: "Finish row",
      name: `Finish ${rowName}`,
      icon: Check,
      onSelect: () => handlers.onFinishRow(row),
    });
  }

  if (row.stage !== "cancelled") {
    actions.push({
      label: "Cancel row",
      name: `Cancel ${rowName}`,
      icon: Ban,
      destructive: true,
      onSelect: () => handlers.onCancelRow(row),
    });
  }

  return actions;
}
