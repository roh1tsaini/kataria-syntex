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

export type OrderRowActionHandlers = {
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
): RegisterAction[] {
  const rowName = `${row.colorId && row.colorName ? `${row.colorName} ` : ""}${row.denier} (${row.orderNo})`;
  const actions: RegisterAction[] = [];

  if (row.stage !== "cancelled" && row.stage !== "finished") {
    actions.push({
      label: "Send to job work",
      name: `Send ${rowName} to job work`,
      icon: Send,
      onSelect: () => handlers.onSend(row),
    });
  }
  if (row.progress.hasOpenLot || row.stage === "at_worker") {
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
  if (row.stage !== "cancelled") {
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
