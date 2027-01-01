import { memo, useId } from "react";
import { ChevronDown, Info } from "lucide-react";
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
import type { TareItemSnapshot } from "@kataria-syntex/shared/tare-item";
import { fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import { roundKg } from "@kataria-syntex/shared/weight";
import type { ChallanItemDraft } from "@/store/draft-workspaces";
import type { YarnGroup } from "@/ui/hooks/use-box-groups";
import { computeBoxMetrics, sumBoxMetrics } from "@/ui/lib/weight-field";
import { LotFact, ORDER_LOT_SPANS } from "./box-table-parts";
import { TextBar } from "./motion";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
import { Switch } from "./ui/switch";
import { YarnCard, type YarnCardProps } from "./yarn-card";
import "./challan-delivery.css";

/** One lot of a delivery challan, alone or for one order. */
export type DeliveryGroup = YarnGroup & {
  orderId: string | null;
  orderNo: string;
  partyName: string;
  /** Linked returned lot, or null when the yarn came from nowhere else. */
  lotId: string | null;
  /** Returned lots of the order, to pick one from. */
  returnedLots: JobWorkLotStateRecord[];
  /** The order's progress before this challan's edits. */
  progress: OrderRowProgress | null;
  /** What this challan already delivered when it was last saved. */
  priorThisChallan: { cones: number; netKg: number };
  /** The "Order completed" switch. Null follows the app's own suggestion. */
  finish: boolean | null;
};

type GroupProgressSummary = {
  primaryText: string;
  secondaryText: string | null;
  tone: "ok" | "neutral";
  overNote: string | null;
  suggest: SuggestFinishedAction;
  askText: string | null;
};

type SavedChallanGroup = {
  key: string;
  orderId: string | null;
  lotId: string | null;
  lotNo: string;
  denier: string;
  colorId: string | null;
  colorLabel: string;
  rows: ChallanItemDraft[];
};

const KG_EPSILON = 0.0005;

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

/** Smart starting cones count for the first box of an order card. */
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

const conesText = (count: number) =>
  `${fmtInt(count)} ${count === 1 ? "cone" : "cones"}`;

/** What a delivery is measured against: what is ready, else sent, else ordered. */
function deliveryGoal(
  progress: OrderRowProgress,
): { of: number; unit: "cones" | "kg"; word: string } | null {
  const { hasReturn, counted } = progress;
  const goals = [
    [hasReturn && counted, progress.goodCones, "cones", "ready"],
    [hasReturn && !counted, progress.sentCones, "cones", "sent"],
    [true, progress.orderedCones, "cones", "ordered"],
    [hasReturn && counted, progress.goodKg, "kg", "ready"],
    [hasReturn && !counted, progress.sentKg, "kg", "sent"],
    [true, progress.orderedKg, "kg", "ordered"],
  ] as const;
  for (const [fits, of, unit, word] of goals)
    if (fits && of) return { of, unit, word };
  return null;
}

/**
 * Adds up one yarn card: how far its order gets with it, a calm note when it is
 * more than there should be, and whether the order looks finished.
 */
export function groupProgressSummary(
  group: Pick<
    DeliveryGroup,
    "orderId" | "progress" | "priorThisChallan" | "boxes"
  >,
  tareItems: readonly TareItemSnapshot[],
): GroupProgressSummary {
  const { cones, netKg } = sumBoxMetrics(
    group.boxes.map((box) => computeBoxMetrics(box, tareItems)),
  );
  const boxCount = group.boxes.length;
  const plain: GroupProgressSummary = {
    primaryText: [
      `${fmtInt(boxCount)} ${boxCount === 1 ? "box" : "boxes"}`,
      cones > 0 && conesText(cones),
      `${fmtKg(netKg)} kg`,
    ]
      .filter(Boolean)
      .join(" · "),
    secondaryText: null,
    tone: "neutral",
    overNote: null,
    suggest: "keep",
    askText: null,
  };
  const base = group.progress;
  if (!group.orderId || !base) return plain;

  const prior = group.priorThisChallan;
  const deliveredCones = Math.max(0, base.deliveredCones - prior.cones + cones);
  const deliveredKg = roundKg(
    Math.max(0, base.deliveredKg - prior.netKg + netKg),
  );
  const uncounted = base.hasReturn && !base.counted;
  const suggest = suggestFinished({
    ...base,
    deliveredCones,
    deliveredKg,
    readyCones:
      uncounted && deliveredCones < base.sentCones
        ? null
        : Math.max(0, base.goodCones - deliveredCones),
    readyKg:
      uncounted && deliveredKg < base.sentKg - KG_EPSILON
        ? null
        : roundKg(Math.max(0, base.goodKg - deliveredKg)),
  });
  const askText =
    suggest !== "ask"
      ? null
      : base.sentCones > 0
        ? `Sent ${fmtInt(base.sentCones)}, delivering ${fmtInt(deliveredCones)}. Complete this order?`
        : `Sent ${fmtKg(base.sentKg)} kg, delivering ${fmtKg(deliveredKg)} kg. Complete this order?`;
  const goal = deliveryGoal(base);
  if (!goal) return { ...plain, suggest, askText };

  const byCones = goal.unit === "cones";
  const done = byCones ? deliveredCones : deliveredKg;
  const extra = roundKg(done - goal.of);
  const figure = (value: number) => (byCones ? fmtInt(value) : fmtKg(value));
  const unit = byCones ? "" : " kg";
  return {
    primaryText: `${figure(done)} of ${figure(goal.of)}${goal.word === "sent" && byCones ? "" : ` ${goal.unit}`} ${goal.word}`,
    secondaryText: byCones
      ? `${fmtKg(netKg)} kg`
      : cones > 0
        ? conesText(cones)
        : null,
    tone: extra === 0 ? "ok" : "neutral",
    overNote:
      extra > 0
        ? `${figure(extra)}${unit} more than the ${figure(goal.of)}${unit} ${goal.word}.`
        : null,
    suggest,
    askText,
  };
}

/** Whether saving this lot completes its order: as chosen, else as suggested. */
export function finishesOrder(
  group: DeliveryGroup,
  tareItems: readonly TareItemSnapshot[],
): boolean {
  return (
    group.orderId !== null &&
    (group.finish ??
      groupProgressSummary(group, tareItems).suggest === "finish")
  );
}

/** Groups saved challan rows that share the same order, lot and yarn. */
export function groupChallanRows(
  rows: readonly ChallanItemDraft[],
): SavedChallanGroup[] {
  const groups = new Map<string, SavedChallanGroup>();
  for (const row of rows) {
    const key = [
      row.orderId ?? "",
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
        lotId: row.lotId,
        lotNo: row.lotNo,
        denier: row.denier,
        colorId: row.colorId,
        colorLabel: row.colorLabel,
        rows: [],
      };
      groups.set(key, group);
    }
    group.rows.push(row);
  }
  return [...groups.values()];
}

/** How many orders completed by the saved challan reopen on save. */
export function reopenCountForEdit(
  originalFinishOrderIds: readonly string[],
  finishOrderIds: readonly string[],
): number {
  return originalFinishOrderIds.filter((id) => !finishOrderIds.includes(id))
    .length;
}

export function reopenWarningText(
  count: number,
  mode: "edit" | "delete",
): string {
  const rowWord = count === 1 ? "order" : "orders";
  if (mode === "delete") {
    return count === 1
      ? "The entry moves to the Recycle bin. 1 order completed by this challan will be reopened."
      : `The entry moves to the Recycle bin. ${fmtInt(count)} orders completed by this challan will be reopened.`;
  }
  return count === 1
    ? "Saving will reopen 1 order that this challan completed."
    : `Saving will reopen ${fmtInt(count)} ${rowWord} that this challan completed.`;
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

/** "Order completed", with its question while the app is not sure. */
function FinishSwitch({
  checked,
  askText,
  disabled,
  onToggle,
}: {
  checked: boolean;
  askText: string | null;
  disabled: boolean;
  onToggle: (next: boolean) => void;
}) {
  const labelId = useId();
  const questionId = useId();
  const label = (
    <span id={labelId} className="dc-finish-label">
      Order completed
    </span>
  );
  return (
    <div className={askText ? "dc-finish-ask" : "dc-finish-inline"}>
      {askText ? (
        <div className="dc-finish-text">
          {label}
          <p id={questionId} className="dc-finish-question">
            {askText}
          </p>
        </div>
      ) : (
        label
      )}
      <Switch
        aria-labelledby={labelId}
        aria-describedby={askText ? questionId : undefined}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onToggle}
      />
    </div>
  );
}

const NO_ROWS: readonly OrderRowItem[] = [];

/** Picker of ready orders; folds to one line once rows are already picked. */
export const ReadyOrderRowsPicker = memo(function ReadyOrderRowsPicker({
  partyName,
  readyRows = NO_ROWS,
  otherOpenRows,
  selectedLineIds,
  loading,
  collapsed,
  expanded,
  showOtherOpen,
  onExpand,
  onShowOtherOpen,
  onToggleRow,
}: {
  partyName: string;
  readyRows?: readonly OrderRowItem[];
  otherOpenRows: readonly OrderRowItem[];
  selectedLineIds: ReadonlySet<string>;
  loading: boolean;
  /** True when at least one order is already in the challan. */
  collapsed: boolean;
  expanded: boolean;
  showOtherOpen: boolean;
  onExpand: (expanded: boolean) => void;
  onShowOtherOpen: (show: boolean) => void;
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
    const summaryLabel = `Add more from ${partyName} (${
      unselectedReadyCount > 0
        ? `${fmtInt(unselectedReadyCount)} ready`
        : `${fmtInt(unselectedOtherCount)} open`
    })`;
    return (
      <button
        type="button"
        className="dc-ready-collapsed"
        onClick={() => onExpand(true)}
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
    <section className="dc-ready-panel" aria-label={`Orders for ${partyName}`}>
      <div className="dc-ready-head">
        <h3 className="sub-title">
          {loading || readyRows.length > 0
            ? `Ready orders for ${partyName}`
            : `Open orders for ${partyName}`}
        </h3>
        <div className="flex flex-wrap items-center gap-(--space-1)">
          {(otherOpenRows.length > 0 || showOtherOpen) && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onShowOtherOpen(!showOtherOpen)}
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
              onClick={() => onExpand(false)}
            >
              Hide
            </Button>
          )}
        </div>
      </div>
      {loading ? (
        <ul
          className="dc-ready-list"
          role="status"
          aria-label="Loading orders…"
        >
          {[0, 1].map((index) => (
            <li key={index} aria-hidden>
              <div className="dc-ready-item">
                <Checkbox checked={false} disabled onChange={() => undefined} />
                <span className="dc-ready-item-text">
                  <span className="dc-ready-item-title">
                    <TextBar className="w-36" />
                  </span>
                  <span className="dc-ready-item-meta">
                    <TextBar className="w-48" />
                  </span>
                </span>
              </div>
            </li>
          ))}
        </ul>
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
});

/** The lot of an order: picked from its returned lots when there are several. */
function OrderLot({
  group,
  autoLot,
  disabled,
  name,
  edits,
}: Pick<
  YarnCardProps<DeliveryGroup>,
  "group" | "autoLot" | "disabled" | "edits"
> & {
  name: string;
}) {
  const items = group.returnedLots.map((lot) => ({
    value: lot.id,
    label: lotOptionLabel(lot),
  }));
  if (items.length < 2) return <>{group.lotNo || autoLot || "Auto"}</>;
  return (
    <div className="dc-lot-select-wrap">
      <Select
        items={items}
        value={group.lotId ?? ""}
        disabled={disabled}
        onValueChange={(value) => {
          const picked = group.returnedLots.find((lot) => lot.id === value);
          if (picked)
            edits.patchGroup(group.key, {
              lotId: picked.id,
              lotNo: picked.lotNo,
            });
        }}
        sheetTitle="Choose lot"
      >
        <SelectTrigger layout="field" aria-label={`Lot for ${name}`}>
          <SelectValue placeholder="Choose lot" />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** One yarn card of a delivery challan: typed by hand, or fixed by an order. */
export const DeliveryGroupCard = memo(function DeliveryGroupCard(
  props: YarnCardProps<DeliveryGroup>,
) {
  const { group, index, phone, disabled, tareItems, autoLot, edits } = props;
  const summary = groupProgressSummary(group, tareItems);
  const ofOrder = group.orderId !== null;
  const finished = finishesOrder(group, tareItems);
  const askText = finished ? null : summary.askText;
  const title =
    [group.denier.trim(), group.colorLabel.trim()]
      .filter(Boolean)
      .join(" · ") || "New yarn";
  const ordered = group.progress?.orderedCones
    ? `${fmtInt(group.progress.orderedCones)} cones ordered`
    : group.progress?.orderedKg
      ? `${fmtKg(group.progress.orderedKg)} kg ordered`
      : "";
  const note = ofOrder
    ? [group.partyName, group.orderNo, ordered].filter(Boolean).join(" · ")
    : "";
  const severalLots = group.returnedLots.length > 1;
  const finish = ofOrder && (
    <FinishSwitch
      checked={finished}
      askText={askText}
      disabled={disabled}
      onToggle={(next) => edits.patchGroup(group.key, { finish: next })}
    />
  );
  const lot = (
    <OrderLot
      group={group}
      autoLot={autoLot}
      disabled={disabled}
      name={title}
      edits={edits}
    />
  );
  return (
    <YarnCard
      {...props}
      name={`${title} ${index + 1}`}
      boxLabel={title}
      weightRequired
      title={
        ofOrder ? (
          <>
            <h3 className="dc-group-title">{title}</h3>
            {severalLots ? (
              lot
            ) : (
              <p className="dc-group-sub">
                Lot {group.lotNo || autoLot || "auto"}
              </p>
            )}
            {note && <p className="dc-group-sub">{note}</p>}
          </>
        ) : undefined
      }
      cells={
        ofOrder
          ? [
              {
                key: "lot",
                span: ORDER_LOT_SPANS.lot,
                content: <LotFact label="Lot">{lot}</LotFact>,
              },
              {
                key: "denier",
                span: ORDER_LOT_SPANS.denier,
                content: <LotFact label="Denier">{group.denier}</LotFact>,
              },
              {
                key: "color",
                content: (
                  <LotFact label="Color">{group.colorLabel || "-"}</LotFact>
                ),
              },
            ]
          : undefined
      }
      note={note || undefined}
      footerStart={
        // A lone box already shows its own figures on a PC.
        phone || ofOrder || group.boxes.length > 1 ? (
          <div className="dc-foot-status">
            <div className="dc-group-progress" aria-live="polite">
              <span className="dc-progress-main" data-tone={summary.tone}>
                {summary.primaryText}
              </span>
              {summary.secondaryText && (
                <span className="dc-progress-sub">{summary.secondaryText}</span>
              )}
            </div>
            {!askText && finish}
          </div>
        ) : undefined
      }
      footerNote={
        summary.overNote || askText ? (
          <>
            {summary.overNote && (
              <p className="dc-over-note" role="status">
                <Info aria-hidden />
                {summary.overNote}
              </p>
            )}
            {askText && finish}
          </>
        ) : undefined
      }
    />
  );
});

/** Small helper to format saved lot summary for the register list. */
export function registerLotSummary(rows: readonly { lotNo: string }[]): string {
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
      Order completed
    </Badge>
  );
}
