import { memo, useId, useMemo, useState } from "react";
import { ChevronDown, Info, Trash } from "lucide-react";
import {
  challanTareBreakdown,
  type ChallanTareBreakdown,
} from "@kataria-syntex/shared/challan-core";
import {
  orderRowNeeds,
  suggestFinished,
  type OrderRowProgress,
  type SuggestFinishedAction,
} from "@kataria-syntex/shared/flow-core";
import type {
  JobWorkLotStateRecord,
  OrderRowItem,
} from "@kataria-syntex/shared/job-work-flow";
import {
  TARE_APPLIES_TO_LABELS,
  type TareItemSnapshot,
} from "@kataria-syntex/shared/challan";
import { fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import {
  formatKgInput,
  isTooPreciseWeight,
  roundKg,
  weightPrecisionError,
} from "@kataria-syntex/shared/weight";
import { parseNumberField } from "@/store/draft-workspaces";
import { BoxRows, type BoxRowItem } from "./box-rows";
import { TareBreakdownTrigger } from "./tare-controls";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { Dialog, DialogContent } from "./ui/dialog";
import { Field, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";
import { PickerField, type PickerOption } from "./ui/picker";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "./ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
import { SheetTopBar } from "./ui/sheet-top-bar";
import "./challan-delivery.css";

export type DeliveryBoxDraft = {
  key: string;
  boxNo: string;
  cones: string;
  grossKg: string;
  baseTareKg: string;
  /** Null uses the header tare formula; a string is a direct override. */
  lessKg: string | null;
  /** Preserved when editing records or drafts that already had bags. */
  bags: string;
};

export type DeliveryBoxErrors = {
  grossKg?: string;
  cones?: string;
  lessKg?: string;
  baseTareKg?: string;
  netKg?: string;
};

export type DeliveryGroup = {
  key: string;
  orderId: string | null;
  orderLineId: string | null;
  orderNo: string;
  partyName: string;
  denier: string;
  colorId: string | null;
  colorLabel: string;
  /** Linked returned lot id, or null for standalone/direct deliveries. */
  lotId: string | null;
  /** Typed lot number (blank uses the linked lot's number or auto LOT). */
  lotNo: string;
  /** Returned lots loaded for this order row (only populated when linked). */
  returnedLots: JobWorkLotStateRecord[];
  /** Order row progress snapshot before this challan's current edits. */
  progress: OrderRowProgress | null;
  /** Cones and net kg previously saved on this challan (edit mode only). */
  priorThisChallan: { cones: number; netKg: number };
  /** Current "Row finished" switch state. */
  finishRow: boolean;
  /** True once the user toggled the switch by hand (or loaded on edit). */
  finishManual: boolean;
  boxes: DeliveryBoxDraft[];
};

export type GroupProgressSummary = {
  primaryText: string;
  secondaryText: string | null;
  tone: "ok" | "neutral";
  overNote: string | null;
  progressAfter: OrderRowProgress | null;
  suggest: SuggestFinishedAction;
  askText: string | null;
};

export type SavedChallanGroup = {
  key: string;
  orderId: string | null;
  orderLineId: string | null;
  lotId: string | null;
  lotNo: string;
  denier: string;
  colorId: string | null;
  colorLabel: string;
  rows: readonly {
    key: string;
    boxNo: string;
    lotNo: string;
    denier: string;
    colorId: string | null;
    colorLabel: string;
    bags: string;
    cones: string;
    grossKg: string;
    baseTareKg: string;
    lessKg: string | null;
    orderId: string | null;
    orderLineId: string | null;
    lotId: string | null;
  }[];
};

const KG_EPSILON = 0.0005;

export function typedKg(text: string): number | null {
  if (isTooPreciseWeight(text)) return null;
  const value = parseNumberField(text);
  return value === null || Number.isNaN(value) ? null : roundKg(value);
}

export function computeBoxMetrics(
  box: DeliveryBoxDraft,
  tareItems: readonly TareItemSnapshot[],
): {
  cones: number;
  grossKg: number | null;
  lessKg: number;
  netKg: number | null;
  negativeNet: boolean;
  breakdown: ChallanTareBreakdown;
} {
  const rawCones = parseNumberField(box.cones);
  const cones =
    rawCones !== null && Number.isInteger(rawCones) && rawCones >= 0
      ? rawCones
      : 0;
  const grossKg = typedKg(box.grossKg);
  let lessKg: string | null = null;
  if (box.lessKg !== null) {
    if (!box.lessKg.trim()) {
      lessKg = "";
    } else {
      const typed = typedKg(box.lessKg);
      lessKg = typed === null ? "" : String(typed);
    }
  }
  const breakdown = challanTareBreakdown(
    {
      cones: box.cones,
      grossKg: grossKg === null ? "0" : String(grossKg),
      baseTareKg: box.baseTareKg,
      lessKg,
    },
    tareItems,
  );
  const netKg = grossKg !== null ? breakdown.netKg : null;
  return {
    cones,
    grossKg,
    lessKg: breakdown.lessKg,
    netKg,
    negativeNet: netKg !== null && netKg < 0,
    breakdown,
  };
}

export function validateDeliveryBox(
  box: DeliveryBoxDraft,
  tareItems: readonly TareItemSnapshot[],
): DeliveryBoxErrors {
  const issues: DeliveryBoxErrors = {};
  const metrics = computeBoxMetrics(box, tareItems);
  const rawCones = parseNumberField(box.cones);
  if (rawCones !== null && (!Number.isInteger(rawCones) || rawCones < 0)) {
    issues.cones = "Enter a whole number of cones.";
  }
  if (isTooPreciseWeight(box.grossKg)) {
    issues.grossKg = weightPrecisionError();
  } else if (metrics.grossKg === null || metrics.grossKg <= 0) {
    issues.grossKg = "Enter a weight above zero.";
  }
  if (isTooPreciseWeight(box.baseTareKg)) {
    issues.baseTareKg = weightPrecisionError();
  } else {
    const rawBase = parseNumberField(box.baseTareKg);
    if (rawBase !== null && (Number.isNaN(rawBase) || rawBase < 0)) {
      issues.baseTareKg = "Enter zero or a valid base tare weight.";
    }
  }
  if (box.lessKg !== null) {
    if (isTooPreciseWeight(box.lessKg)) {
      issues.lessKg = weightPrecisionError();
    } else {
      const rawLess = parseNumberField(box.lessKg);
      if (rawLess !== null && (Number.isNaN(rawLess) || rawLess < 0)) {
        issues.lessKg = "Enter zero or a valid tare weight.";
      }
    }
  }
  if (metrics.netKg !== null && metrics.netKg <= 0) {
    issues.netKg = "Net weight must be above zero.";
  }
  return issues;
}

/** Picks the returned lot with yarn left to deliver (counted good cones first). */
export function pickDefaultReturnedLot(
  lots: readonly JobWorkLotStateRecord[],
): JobWorkLotStateRecord | null {
  const returned = lots.filter((lot) => lot.hasReturn);
  if (!returned.length) return null;
  const availableQty = (lot: JobWorkLotStateRecord): number => {
    if (lot.goodCones !== null) return lot.goodCones;
    if (lot.returnedCones !== null) return lot.returnedCones;
    if (lot.sentCones !== null) return lot.sentCones;
    if (lot.goodKg !== null) return lot.goodKg;
    if (lot.returnedKg !== null) return lot.returnedKg;
    if (lot.sentKg !== null) return lot.sentKg;
    return 0;
  };
  const withYarn = returned.filter((lot) => availableQty(lot) > 0);
  if (!withYarn.length) return returned[0] ?? null;
  const counted = withYarn.filter((lot) => lot.counted);
  const pool = counted.length ? counted : withYarn;
  const sorted = [...pool].sort(
    (a, b) => availableQty(b) - availableQty(a) || b.date.localeCompare(a.date),
  );
  return sorted[0] ?? null;
}

/** Smart starting cones count for the first box of an order row card. */
export function defaultConesForOrderRow(
  row: Pick<OrderRowItem, "progress">,
): string {
  const p = row.progress;
  let target = 0;
  if (p.readyCones !== null && p.readyCones > 0) {
    target = p.readyCones;
  } else if (p.hasReturn && !p.counted && p.sentCones > 0) {
    target = Math.max(0, p.sentCones - p.deliveredCones);
  } else if (p.orderedCones !== null && p.orderedCones > 0) {
    target = Math.max(0, p.orderedCones - p.deliveredCones);
  }
  return target > 0 ? String(Math.round(target)) : "";
}

/** Shared readiness rule (flow contract Section 9). */
export function isOrderRowReady(
  row: Pick<OrderRowItem, "status" | "progress">,
): boolean {
  return orderRowNeeds(row.status, row.progress).ready;
}

/**
 * Sums boxes in one yarn card, computes live ready/sent progress text, calm
 * over-delivery note, and `suggestFinished` recommendation.
 */
export function groupProgressSummary(
  group: Pick<
    DeliveryGroup,
    "orderLineId" | "progress" | "priorThisChallan" | "boxes"
  >,
  tareItems: readonly TareItemSnapshot[],
): GroupProgressSummary {
  let thisCones = 0;
  let thisKg = 0;
  for (const box of group.boxes) {
    const m = computeBoxMetrics(box, tareItems);
    thisCones += m.cones;
    if (m.netKg !== null && m.netKg > 0) {
      thisKg += m.netKg;
    }
  }
  thisKg = roundKg(thisKg);

  const boxCount = group.boxes.length;
  const fallbackParts: string[] = [
    `${fmtInt(boxCount)} ${boxCount === 1 ? "box" : "boxes"}`,
  ];
  if (thisCones > 0) {
    fallbackParts.push(
      `${fmtInt(thisCones)} ${thisCones === 1 ? "cone" : "cones"}`,
    );
  }
  fallbackParts.push(`${fmtKg(thisKg)} kg`);

  if (!group.orderLineId || !group.progress) {
    return {
      primaryText: fallbackParts.join(" · "),
      secondaryText: null,
      tone: "neutral",
      overNote: null,
      progressAfter: null,
      suggest: "keep",
      askText: null,
    };
  }

  const base = group.progress;
  const deliveredConesAfter = Math.max(
    0,
    Math.round(base.deliveredCones - group.priorThisChallan.cones + thisCones),
  );
  const deliveredKgAfter = roundKg(
    Math.max(0, base.deliveredKg - group.priorThisChallan.netKg + thisKg),
  );
  const uncountedShortCones =
    !base.counted &&
    base.hasReturn &&
    base.sentCones > 0 &&
    deliveredConesAfter < base.sentCones;
  const uncountedShortKg =
    !base.counted &&
    base.hasReturn &&
    base.sentKg > 0 &&
    deliveredKgAfter < base.sentKg - KG_EPSILON;
  const progressAfter: OrderRowProgress = {
    ...base,
    deliveredCones: deliveredConesAfter,
    deliveredKg: deliveredKgAfter,
    readyCones: uncountedShortCones
      ? null
      : Math.max(0, Math.round(base.goodCones - deliveredConesAfter)),
    readyKg: uncountedShortKg
      ? null
      : roundKg(Math.max(0, base.goodKg - deliveredKgAfter)),
  };
  const suggest = suggestFinished(progressAfter);

  let primaryText = fallbackParts.join(" · ");
  let secondaryText: string | null = `${fmtKg(thisKg)} kg`;
  let tone: "ok" | "neutral" = "neutral";
  let overNote: string | null = null;
  let askText: string | null = null;

  if (base.hasReturn && base.counted && base.goodCones > 0) {
    primaryText = `${fmtInt(deliveredConesAfter)} of ${fmtInt(base.goodCones)} cones ready`;
    if (deliveredConesAfter === base.goodCones) tone = "ok";
    if (deliveredConesAfter > base.goodCones) {
      const extra = deliveredConesAfter - base.goodCones;
      overNote = `${fmtInt(extra)} more than the ${fmtInt(base.goodCones)} ready.`;
    }
  } else if (base.hasReturn && !base.counted && base.sentCones > 0) {
    primaryText = `${fmtInt(deliveredConesAfter)} of ${fmtInt(base.sentCones)} sent`;
    if (deliveredConesAfter === base.sentCones) tone = "ok";
    if (deliveredConesAfter > base.sentCones) {
      const extra = deliveredConesAfter - base.sentCones;
      overNote = `${fmtInt(extra)} more than the ${fmtInt(base.sentCones)} sent.`;
    }
  } else if (base.orderedCones !== null && base.orderedCones > 0) {
    primaryText = `${fmtInt(deliveredConesAfter)} of ${fmtInt(base.orderedCones)} cones ordered`;
    if (deliveredConesAfter === base.orderedCones) tone = "ok";
    if (deliveredConesAfter > base.orderedCones) {
      const extra = deliveredConesAfter - base.orderedCones;
      overNote = `${fmtInt(extra)} more than the ${fmtInt(base.orderedCones)} ordered.`;
    }
  } else if (base.hasReturn && base.counted && base.goodKg > 0) {
    primaryText = `${fmtKg(deliveredKgAfter)} of ${fmtKg(base.goodKg)} kg ready`;
    secondaryText =
      thisCones > 0
        ? `${fmtInt(thisCones)} ${thisCones === 1 ? "cone" : "cones"}`
        : null;
    if (Math.abs(deliveredKgAfter - base.goodKg) <= KG_EPSILON) tone = "ok";
    if (deliveredKgAfter > base.goodKg + KG_EPSILON) {
      const extra = roundKg(deliveredKgAfter - base.goodKg);
      overNote = `${fmtKg(extra)} kg more than the ${fmtKg(base.goodKg)} kg ready.`;
    }
  } else if (base.hasReturn && !base.counted && base.sentKg > 0) {
    primaryText = `${fmtKg(deliveredKgAfter)} of ${fmtKg(base.sentKg)} kg sent`;
    secondaryText =
      thisCones > 0
        ? `${fmtInt(thisCones)} ${thisCones === 1 ? "cone" : "cones"}`
        : null;
    if (Math.abs(deliveredKgAfter - base.sentKg) <= KG_EPSILON) tone = "ok";
    if (deliveredKgAfter > base.sentKg + KG_EPSILON) {
      const extra = roundKg(deliveredKgAfter - base.sentKg);
      overNote = `${fmtKg(extra)} kg more than the ${fmtKg(base.sentKg)} kg sent.`;
    }
  } else if (base.orderedKg !== null && base.orderedKg > 0) {
    primaryText = `${fmtKg(deliveredKgAfter)} of ${fmtKg(base.orderedKg)} kg ordered`;
    secondaryText =
      thisCones > 0
        ? `${fmtInt(thisCones)} ${thisCones === 1 ? "cone" : "cones"}`
        : null;
    if (Math.abs(deliveredKgAfter - base.orderedKg) <= KG_EPSILON) tone = "ok";
    if (deliveredKgAfter > base.orderedKg + KG_EPSILON) {
      const extra = roundKg(deliveredKgAfter - base.orderedKg);
      overNote = `${fmtKg(extra)} kg more than the ${fmtKg(base.orderedKg)} kg ordered.`;
    }
  }

  if (suggest === "ask") {
    if (base.sentCones > 0) {
      askText = `Sent ${fmtInt(base.sentCones)}, delivering ${fmtInt(deliveredConesAfter)}. Finish this row?`;
    } else if (base.sentKg > 0) {
      askText = `Sent ${fmtKg(base.sentKg)} kg, delivering ${fmtKg(deliveredKgAfter)} kg. Finish this row?`;
    }
  }

  return {
    primaryText,
    secondaryText,
    tone,
    overNote,
    progressAfter,
    suggest,
    askText,
  };
}

/** Groups saved challan rows that share the same order row, lot and yarn. */
export function groupChallanRows(
  rows: SavedChallanGroup["rows"],
): SavedChallanGroup[] {
  const groups = new Map<string, SavedChallanGroup>();
  for (const row of rows) {
    const key = [
      row.orderLineId ?? "",
      row.lotId ?? "",
      row.lotNo.trim().toLowerCase(),
      row.denier.trim().toLowerCase(),
      row.colorId ?? "",
    ].join("|");
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        orderId: row.orderId,
        orderLineId: row.orderLineId,
        lotId: row.lotId,
        lotNo: row.lotNo,
        denier: row.denier,
        colorId: row.colorId,
        colorLabel: row.colorLabel,
        rows: [],
      };
      groups.set(key, group);
    }
    (group.rows as SavedChallanGroup["rows"][number][]).push(row);
  }
  return [...groups.values()];
}

/** How many order rows finished by the saved challan will reopen on save. */
export function reopenCountForEdit(
  originalFinishLineIds: readonly string[],
  groups: readonly Pick<DeliveryGroup, "orderLineId" | "finishRow">[],
): number {
  if (!originalFinishLineIds.length) return 0;
  const kept = new Set(
    groups.flatMap((group) =>
      group.orderLineId && group.finishRow ? [group.orderLineId] : [],
    ),
  );
  return originalFinishLineIds.filter((id) => !kept.has(id)).length;
}

export function reopenWarningText(
  count: number,
  mode: "edit" | "delete",
): string {
  const rowWord = count === 1 ? "order row" : "order rows";
  if (mode === "delete") {
    return count === 1
      ? "The entry moves to the Recycle bin. 1 order row finished by this challan will be reopened."
      : `The entry moves to the Recycle bin. ${fmtInt(count)} order rows finished by this challan will be reopened.`;
  }
  return count === 1
    ? "Saving will reopen 1 order row that this challan finished."
    : `Saving will reopen ${fmtInt(count)} ${rowWord} that this challan finished.`;
}

function lotOptionLabel(lot: JobWorkLotStateRecord): string {
  const base = lot.lotNo ? `Lot ${lot.lotNo}` : "Lot";
  if (!lot.counted) return `${base} · uncounted`;
  if (lot.goodCones !== null) {
    return `${base} · ${fmtInt(lot.goodCones)} cones`;
  }
  if (lot.goodKg !== null) {
    return `${base} · ${fmtKg(lot.goodKg)} kg`;
  }
  return base;
}

/** Quiet one-line totals summary placed under the last yarn card. */
export function quietTotalsLine(totals: {
  totalBoxes: number;
  totalCones: number;
  totalNetKg: number;
}): string {
  const parts: string[] = [
    `${fmtInt(totals.totalBoxes)} ${totals.totalBoxes === 1 ? "box" : "boxes"}`,
  ];
  if (totals.totalCones > 0) {
    parts.push(
      `${fmtInt(totals.totalCones)} ${totals.totalCones === 1 ? "cone" : "cones"}`,
    );
  }
  parts.push(`${fmtKg(totals.totalNetKg)} kg`);
  return parts.join(", ");
}

/** Compact inline Tare items button placed beside the Yarn section title. */
export function TareItemsButton({
  options,
  selected,
  phone,
  disabled = false,
  onChangeItems,
}: {
  options: readonly TareItemSnapshot[];
  selected: readonly TareItemSnapshot[];
  phone: boolean;
  disabled?: boolean;
  onChangeItems: (next: TareItemSnapshot[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const rows = useMemo(() => {
    const list = [...options];
    for (const item of selected) {
      if (!list.some((option) => option.id === item.id)) list.push(item);
    }
    return list;
  }, [options, selected]);

  if (rows.length === 0) return null;

  const label =
    selected.length === 0
      ? "Tare items"
      : `Tare items (${fmtInt(selected.length)})`;
  const toggle = (item: TareItemSnapshot) => {
    const picked = selected.some((entry) => entry.id === item.id);
    onChangeItems(
      picked
        ? selected.filter((entry) => entry.id !== item.id)
        : [...selected, item],
    );
  };
  const trigger = (
    <Button
      type="button"
      variant={selected.length > 0 ? "outline" : "ghost"}
      size="sm"
      disabled={disabled}
      aria-haspopup={phone ? "dialog" : undefined}
      aria-expanded={phone ? open : undefined}
      onClick={phone ? () => setOpen(true) : undefined}
    >
      {label}
      <ChevronDown aria-hidden />
    </Button>
  );
  const list = (
    <ul className="draft-pick-list">
      {rows.map((item) => (
        <li key={item.id}>
          <label className="draft-pick-row">
            <Checkbox
              checked={selected.some((entry) => entry.id === item.id)}
              disabled={disabled}
              onChange={() => toggle(item)}
            />
            <span className="draft-pick-text">
              <span className="draft-pick-name">
                {`${item.label} · ${fmtKg(item.weightKg)} kg · ${TARE_APPLIES_TO_LABELS[item.appliesTo]}`}
              </span>
            </span>
          </label>
        </li>
      ))}
    </ul>
  );
  const clearButton =
    selected.length > 0 ? (
      <div className="draft-pick-actions">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => onChangeItems([])}
        >
          Clear
        </Button>
      </div>
    ) : null;

  if (phone) {
    return (
      <>
        {trigger}
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent
            presentation="form"
            showCloseButton={false}
            className="row-sheet"
          >
            <SheetTopBar
              title="Tare items"
              back={{ label: "Close", onClick: () => setOpen(false) }}
              action={{ label: "Done", onClick: () => setOpen(false) }}
            />
            <div className="row-sheet-body">
              <div className="row-sheet-fields ring-room">
                {list}
                {clearButton}
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </>
    );
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={trigger} />
      <PopoverContent
        align="end"
        collisionPadding={12}
        className="draft-pick-popover"
      >
        <PopoverTitle className="sr-only">Tare items</PopoverTitle>
        {list}
        {clearButton}
      </PopoverContent>
    </Popover>
  );
}

/** Accessible "Row finished" switch; plain inline unless in the ask state. */
export function FinishRowSwitch({
  checked,
  askText,
  disabled,
  onToggle,
}: {
  checked: boolean;
  askText: string | null;
  disabled?: boolean;
  onToggle: (next: boolean) => void;
}) {
  const labelId = useId();
  const questionId = useId();
  const showAsk = Boolean(askText) && !checked;
  if (showAsk && askText) {
    return (
      <div className="dc-finish-ask">
        <div className="dc-finish-text">
          <span id={labelId} className="dc-finish-label">
            Row finished
          </span>
          <p id={questionId} className="dc-finish-question">
            {askText}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          className="dc-switch"
          aria-checked={checked}
          aria-labelledby={labelId}
          aria-describedby={questionId}
          disabled={disabled}
          onClick={() => onToggle(!checked)}
        >
          <span className="dc-switch-thumb" aria-hidden="true" />
        </button>
      </div>
    );
  }
  return (
    <div className="dc-finish-inline">
      <span id={labelId} className="dc-finish-label">
        Row finished
      </span>
      <button
        type="button"
        role="switch"
        className="dc-switch"
        aria-checked={checked}
        aria-labelledby={labelId}
        disabled={disabled}
        onClick={() => onToggle(!checked)}
      >
        <span className="dc-switch-thumb" aria-hidden="true" />
      </button>
    </div>
  );
}

/** Picker of ready order rows; folds to one line once rows are already picked. */
export function ReadyOrderRowsPicker({
  partyName,
  readyRows,
  otherOpenRows,
  selectedLineIds,
  loading,
  collapsed,
  expanded,
  showOtherOpen,
  onToggleExpanded,
  onToggleShowOtherOpen,
  onToggleRow,
}: {
  partyName: string;
  readyRows: readonly OrderRowItem[];
  otherOpenRows: readonly OrderRowItem[];
  selectedLineIds: ReadonlySet<string>;
  loading: boolean;
  /** True when at least one order row is already in the challan. */
  collapsed: boolean;
  expanded: boolean;
  showOtherOpen: boolean;
  onToggleExpanded: () => void;
  onToggleShowOtherOpen: () => void;
  onToggleRow: (row: OrderRowItem) => void;
}) {
  const unselectedReadyCount = readyRows.filter(
    (row) => !selectedLineIds.has(row.id),
  ).length;
  const unselectedOtherCount = otherOpenRows.filter(
    (row) => !selectedLineIds.has(row.id),
  ).length;

  if (!loading && readyRows.length === 0 && otherOpenRows.length === 0) {
    return null;
  }

  if (collapsed && !expanded) {
    if (unselectedReadyCount === 0 && unselectedOtherCount === 0) return null;
    const summaryLabel =
      unselectedReadyCount > 0
        ? `Add more from ${partyName} (${fmtInt(unselectedReadyCount)} ready)`
        : `Add more from ${partyName} (${fmtInt(unselectedOtherCount)} open)`;
    return (
      <button
        type="button"
        className="dc-ready-collapsed"
        onClick={onToggleExpanded}
      >
        <ChevronDown className="size-4" aria-hidden />
        {summaryLabel}
      </button>
    );
  }

  const visibleRows = showOtherOpen
    ? [...readyRows, ...otherOpenRows]
    : readyRows;

  return (
    <section
      className="dc-ready-panel"
      aria-label={`Order rows for ${partyName}`}
    >
      <div className="dc-ready-head">
        <h3 className="dc-ready-title">
          {readyRows.length > 0
            ? `Ready order rows for ${partyName}`
            : `Open order rows for ${partyName}`}
        </h3>
        <div className="flex flex-wrap items-center gap-(--space-1)">
          {(otherOpenRows.length > 0 || showOtherOpen) && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onToggleShowOtherOpen}
            >
              {showOtherOpen
                ? "Show ready only"
                : `Show other open${otherOpenRows.length > 0 ? ` (${fmtInt(otherOpenRows.length)})` : ""}`}
            </Button>
          )}
          {collapsed && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onToggleExpanded}
            >
              Hide
            </Button>
          )}
        </div>
      </div>
      {loading ? (
        <p className="dc-group-sub">Loading order rows…</p>
      ) : visibleRows.length === 0 ? (
        <p className="dc-group-sub">
          No returned rows ready yet. You can add yarn without an order or show
          other open rows.
        </p>
      ) : (
        <ul className="dc-ready-list">
          {visibleRows.map((row) => {
            const selected = selectedLineIds.has(row.id);
            const p = row.progress;
            const ready = isOrderRowReady(row);
            const qtyParts: string[] = [];
            if (p.readyCones !== null && p.readyCones > 0) {
              qtyParts.push(
                `${fmtInt(p.readyCones)} of ${fmtInt(p.goodCones)} cones ready`,
              );
            } else if (p.hasReturn && !p.counted && p.sentCones > 0) {
              qtyParts.push(`${fmtInt(p.sentCones)} sent (not counted)`);
            } else if (p.readyKg !== null && p.readyKg > KG_EPSILON) {
              qtyParts.push(`${fmtKg(p.readyKg)} kg ready`);
            } else if (p.orderedCones !== null && p.orderedCones > 0) {
              qtyParts.push(`${fmtInt(p.orderedCones)} cones ordered`);
            } else if (p.orderedKg !== null && p.orderedKg > 0) {
              qtyParts.push(`${fmtKg(p.orderedKg)} kg ordered`);
            }
            const meta = [
              row.orderNo,
              ready
                ? "Ready"
                : row.stage === "at_worker"
                  ? "At job worker"
                  : "Not sent",
              ...qtyParts,
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <li key={row.id}>
                <label
                  className="dc-ready-item"
                  data-selected={selected ? "true" : undefined}
                >
                  <Checkbox
                    checked={selected}
                    onChange={() => onToggleRow(row)}
                  />
                  <span className="dc-ready-item-text">
                    <span className="dc-ready-item-title">
                      {row.denier}
                      {row.colorName ? ` · ${row.colorName}` : ""}
                    </span>
                    <span className="dc-ready-item-meta">{meta}</span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

type DeliveryGroupCardProps = {
  group: DeliveryGroup;
  groupIndex: number;
  canRemoveGroup: boolean;
  phone: boolean;
  locked: boolean;
  qualityOptions: PickerOption[];
  colorOptions: PickerOption[];
  tareItems: readonly TareItemSnapshot[];
  boxErrors: Record<string, DeliveryBoxErrors>;
  groupDenierError?: string;
  previewLotNo: string | null;
  previewBoxNos: readonly string[];
  onPatchGroup: (groupKey: string, change: Partial<DeliveryGroup>) => void;
  onRemoveGroup: (groupKey: string) => void;
  onPatchBox: (
    groupKey: string,
    boxKey: string,
    change: Partial<DeliveryBoxDraft>,
  ) => void;
  onAddBox: (groupKey: string) => void;
  onRemoveBox: (groupKey: string, boxKey: string) => void;
  onToggleFinish: (groupKey: string, next: boolean) => void;
};

export const DeliveryGroupCard = memo(function DeliveryGroupCard({
  group,
  groupIndex,
  canRemoveGroup,
  phone,
  locked,
  qualityOptions,
  colorOptions,
  tareItems,
  boxErrors,
  groupDenierError,
  previewLotNo,
  previewBoxNos,
  onPatchGroup,
  onRemoveGroup,
  onPatchBox,
  onAddBox,
  onRemoveBox,
  onToggleFinish,
}: DeliveryGroupCardProps) {
  const isOrderGroup = Boolean(group.orderLineId);
  const summary = groupProgressSummary(group, tareItems);
  const lotFieldId = useId();
  const yarnName = [group.denier.trim(), group.colorLabel.trim()]
    .filter(Boolean)
    .join(" · ");
  const titleText = yarnName || "New yarn";
  const subParts: string[] = [];
  if (isOrderGroup) {
    if (group.partyName) subParts.push(group.partyName);
    if (group.orderNo) subParts.push(group.orderNo);
    if (group.progress?.orderedCones) {
      subParts.push(`${fmtInt(group.progress.orderedCones)} cones ordered`);
    } else if (group.progress?.orderedKg) {
      subParts.push(`${fmtKg(group.progress.orderedKg)} kg ordered`);
    }
  }
  const hasMultipleReturnedLots = group.returnedLots.length > 1;
  const lotSelectItems = group.returnedLots.map((lot) => ({
    value: lot.id,
    label: lotOptionLabel(lot),
  }));

  const showTareSlot =
    tareItems.length > 0 ||
    group.boxes.some((box) => {
      const m = computeBoxMetrics(box, tareItems);
      return (
        (m.breakdown.mode === "direct" &&
          (m.breakdown.lessKg > 0 || m.breakdown.formulaLessKg > 0)) ||
        (m.breakdown.mode === "formula" &&
          (m.breakdown.items.length > 0 || m.breakdown.baseTareKg > 0))
      );
    });

  const boxRowItems: BoxRowItem[] = group.boxes.map((box, boxIndex) => {
    const metrics = computeBoxMetrics(box, tareItems);
    const errors = boxErrors[box.key] ?? {};
    const tareValue =
      box.lessKg !== null
        ? box.lessKg
        : metrics.breakdown.mode === "formula" &&
            metrics.breakdown.formulaLessKg > 0
          ? formatKgInput(metrics.breakdown.formulaLessKg)
          : "";
    const isAutoTare =
      box.lessKg === null &&
      metrics.breakdown.mode === "formula" &&
      metrics.breakdown.formulaLessKg > 0;
    const boxLabel = `${titleText}, box ${boxIndex + 1}`;
    return {
      key: box.key,
      boxNo: box.boxNo,
      cones: box.cones,
      grossKg: box.grossKg,
      tareKg: tareValue,
      tareAuto: isAutoTare,
      netKg: metrics.netKg,
      errors: {
        cones: errors.cones,
        grossKg: errors.grossKg,
        tareKg: errors.lessKg,
        netKg: errors.netKg,
      },
      tareSlot: showTareSlot ? (
        <TareBreakdownTrigger
          breakdown={metrics.breakdown}
          label={`Tare breakdown, ${boxLabel}`}
          onResetFormula={
            metrics.breakdown.mode === "direct" &&
            metrics.breakdown.formulaLessKg > 0
              ? () => onPatchBox(group.key, box.key, { lessKg: null })
              : undefined
          }
        />
      ) : undefined,
    };
  });

  const showAskBox = Boolean(summary.askText) && !group.finishRow;

  const footerStart = (
    <div className="dc-foot-status">
      <div className="dc-group-progress" aria-live="polite">
        <span className="dc-progress-main" data-tone={summary.tone}>
          {summary.primaryText}
        </span>
        {summary.secondaryText && (
          <span className="dc-progress-sub">{summary.secondaryText}</span>
        )}
      </div>
      {isOrderGroup && !showAskBox && (
        <FinishRowSwitch
          checked={group.finishRow}
          askText={null}
          disabled={locked}
          onToggle={(next) => onToggleFinish(group.key, next)}
        />
      )}
    </div>
  );

  const footerNote =
    summary.overNote || (isOrderGroup && showAskBox) ? (
      <>
        {summary.overNote && (
          <p className="dc-over-note" role="status">
            <Info aria-hidden />
            {summary.overNote}
          </p>
        )}
        {isOrderGroup && showAskBox && (
          <FinishRowSwitch
            checked={group.finishRow}
            askText={summary.askText}
            disabled={locked}
            onToggle={(next) => onToggleFinish(group.key, next)}
          />
        )}
      </>
    ) : undefined;

  const lotNode = hasMultipleReturnedLots ? (
    <div className="dc-lot-select-wrap">
      <Select
        items={lotSelectItems}
        value={group.lotId ?? ""}
        onValueChange={(value) => {
          if (typeof value !== "string") return;
          const picked = group.returnedLots.find((lot) => lot.id === value);
          if (!picked) return;
          onPatchGroup(group.key, {
            lotId: picked.id,
            lotNo: picked.lotNo,
          });
        }}
        sheetTitle="Choose lot"
      >
        <SelectTrigger layout="field" aria-label={`Lot for ${titleText}`}>
          <SelectValue placeholder="Choose lot" />
        </SelectTrigger>
        <SelectContent>
          {lotSelectItems.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  ) : (
    <span className="dc-lot-pill">
      {group.lotNo
        ? `Lot ${group.lotNo}`
        : previewLotNo
          ? `Lot ${previewLotNo}`
          : "Auto lot"}
    </span>
  );
  const denierField = (
    <PickerField
      label="Denier"
      accessibleLabel={`Denier, ${titleText} ${groupIndex + 1}`}
      value={group.denier || null}
      options={qualityOptions}
      placeholder="Choose denier"
      error={groupDenierError}
      required
      onChange={(denier) => onPatchGroup(group.key, { denier: denier ?? "" })}
    />
  );
  const colorField = (
    <PickerField
      label="Color"
      accessibleLabel={`Color, ${titleText} ${groupIndex + 1}`}
      value={group.colorId}
      options={colorOptions}
      placeholder="Choose color"
      optional
      clearLabel="None"
      onChange={(colorId) =>
        onPatchGroup(group.key, {
          colorId,
          colorLabel: colorId
            ? (colorOptions.find((opt) => opt.id === colorId)?.name ?? "")
            : "",
        })
      }
    />
  );
  const lotInput = (
    <Input
      id={lotFieldId}
      aria-label={`Lot, ${titleText} ${groupIndex + 1}`}
      value={group.lotNo}
      placeholder={previewLotNo ?? "Auto"}
      maxLength={60}
      className="tabular-nums dc-input-auto"
      onChange={(event) =>
        onPatchGroup(group.key, { lotNo: event.target.value })
      }
    />
  );
  const boxRows = (
    <BoxRows
      groupId={group.key}
      groupLabel={titleText}
      rows={boxRowItems}
      boxPreviews={previewBoxNos}
      phone={phone}
      disabled={locked}
      grossRequired
      showTareSlot={showTareSlot}
      onChange={(boxKey, change) => {
        const patch: Partial<DeliveryBoxDraft> = {};
        if ("boxNo" in change) patch.boxNo = change.boxNo;
        if ("cones" in change) patch.cones = change.cones;
        if ("grossKg" in change) patch.grossKg = change.grossKg;
        if ("tareKg" in change) patch.lessKg = change.tareKg;
        onPatchBox(group.key, boxKey, patch);
      }}
      onAdd={() => onAddBox(group.key)}
      onRemove={(boxKey) => onRemoveBox(group.key, boxKey)}
      footerNote={footerNote}
      footerStart={
        phone ? (
          footerStart
        ) : isOrderGroup || group.boxes.length > 1 ? (
          <>
            {subParts.length > 0 && <span>{subParts.join(" · ")}</span>}
            {footerStart}
          </>
        ) : undefined
      }
      lead={
        isOrderGroup ? (
          <>
            <td>{lotNode}</td>
            <td>
              <span className="br-static">{group.denier}</span>
            </td>
            <td>
              <span className="br-static">{group.colorLabel || "-"}</span>
            </td>
          </>
        ) : (
          <>
            <td>{lotInput}</td>
            <td>{denierField}</td>
            <td>{colorField}</td>
          </>
        )
      }
      groupProps={{
        className: "dc-group-card",
        "data-group-key": group.key,
      }}
      onRemoveGroup={
        canRemoveGroup ? () => onRemoveGroup(group.key) : undefined
      }
    />
  );

  if (!phone) return boxRows;

  return (
    <section
      className="dc-group-card"
      data-group-key={group.key}
      aria-label={yarnName || `New yarn ${groupIndex + 1}`}
    >
      <div className="dc-group-head">
        <div className="dc-group-identity">
          <h3 className="dc-group-title">{titleText}</h3>
          {subParts.length > 0 && (
            <p className="dc-group-sub">{subParts.join(" · ")}</p>
          )}
        </div>
        <div className="dc-group-head-end">
          {isOrderGroup && lotNode}
          {canRemoveGroup && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              shape="circle"
              disabled={locked}
              aria-label={`Remove ${titleText}`}
              onClick={() => onRemoveGroup(group.key)}
            >
              <Trash aria-hidden />
            </Button>
          )}
        </div>
      </div>

      {!isOrderGroup && (
        <div className="dc-group-fields">
          {denierField}
          {colorField}
          <Field>
            <FieldLabel htmlFor={lotFieldId}>Lot</FieldLabel>
            {lotInput}
          </Field>
        </div>
      )}

      {boxRows}
    </section>
  );
});

/** Small helper to format saved lot summary for the register list. */
export function registerLotSummary(
  rows: readonly { lotNo: string; cones: string; bags: string }[],
): string {
  const lots = [
    ...new Set(rows.map((row) => row.lotNo.trim()).filter(Boolean)),
  ];
  if (lots.length === 1) return `Lot ${lots[0]}`;
  if (lots.length === 2) return `Lots ${lots[0]}, ${lots[1]}`;
  if (lots.length > 2) return `${fmtInt(lots.length)} lots`;
  return "";
}

export function badgeForFinishedByChallan() {
  return (
    <Badge variant="success" className="shrink-0">
      Row finished
    </Badge>
  );
}
