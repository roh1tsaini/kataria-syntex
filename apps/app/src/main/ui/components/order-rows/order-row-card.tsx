import { memo, useRef, type MouseEvent, type PointerEvent } from "react";
import type { OrderRowItem } from "@kataria-syntex/shared/job-work-flow";
import { Button } from "@/ui/components/ui/button";
import { Checkbox } from "@/ui/components/ui/checkbox";
import {
  RegisterActions,
  type RegisterAction,
} from "@/ui/components/register-card";
import {
  orderRowHeadline,
  orderRowIsOverdue,
  orderRowMetaFacts,
  orderRowPrimaryAction,
  orderRowStatusLine,
  orderRowSteps,
} from "./order-row-helpers";
import { primaryAllowed, type OrderRowAllowed } from "./order-row-menu";

const LONG_PRESS_MS = 450;
const LONG_PRESS_MOVE_PX = 8;

type SharedRowProps = {
  row: OrderRowItem;
  index: number;
  today: string;
  selected: boolean;
  selectionActive: boolean;
  allowed: OrderRowAllowed;
  /** Ticking rows only matters where a bulk action exists. */
  selectable: boolean;
  isLast: boolean;
  start?: number;
  measure?: (element: HTMLElement | null) => void;
  actions: readonly RegisterAction[];
  onToggleSelect: (row: OrderRowItem, index: number, shiftKey: boolean) => void;
  onLongPressSelect: (row: OrderRowItem, index: number) => void;
  onOpenOrder: (orderId: string) => void;
  onPrimaryAction: (row: OrderRowItem) => void;
  onContextMenu: (event: MouseEvent<HTMLElement>, row: OrderRowItem) => void;
};

/**
 * Compact single-line row (~64-72px) inside the bordered PC list (>= 1280px).
 * Column labels (Ordered, Sent, Returned, Delivered) appear once in the sticky
 * header above the list.
 */
export const OrderRowLine = memo(function OrderRowLine({
  row,
  index,
  today,
  selected,
  selectionActive,
  allowed,
  selectable,
  isLast,
  start,
  measure,
  actions,
  onToggleSelect,
  onOpenOrder,
  onPrimaryAction,
  onContextMenu,
}: Omit<SharedRowProps, "onLongPressSelect">) {
  const headline = orderRowHeadline(row);
  const meta = orderRowMetaFacts(row);
  const steps = orderRowSteps(row.progress);
  const status = orderRowStatusLine(row);
  const primary = orderRowPrimaryAction(row.stage);
  const overdue = orderRowIsOverdue(
    { dueDate: row.dueDate, stage: row.stage },
    today,
  );
  const rowLabel = `${headline}, ${meta.orderAndParty}`;
  const isCancelled = row.stage === "cancelled";

  const content = (
    <div
      className="order-row-line"
      data-row-id={row.id}
      data-stage={row.stage}
      data-selected={selected ? "true" : "false"}
      data-selection-active={selectionActive ? "true" : "false"}
      data-cancelled={isCancelled ? "true" : undefined}
      role="row"
      tabIndex={-1}
      aria-label={rowLabel}
      onContextMenu={(event) => onContextMenu(event, row)}
    >
      <div className="order-row-check-wrap" role="cell">
        {selectable && (
          <Checkbox
            checked={selected}
            aria-label={`Select ${rowLabel}`}
            onClick={(event) => {
              event.stopPropagation();
              if (event.shiftKey) {
                event.preventDefault();
                onToggleSelect(row, index, true);
              }
            }}
            onChange={() => onToggleSelect(row, index, false)}
          />
        )}
      </div>

      <div className="order-row-line-item" role="cell">
        <button
          type="button"
          className="order-row-title"
          data-opens-order={row.orderId}
          onClick={(event) => {
            event.stopPropagation();
            onOpenOrder(row.orderId);
          }}
        >
          {headline}
        </button>
        <p className="order-row-sub">{meta.orderAndParty}</p>
      </div>

      {steps.map((step) => (
        <div
          key={step.key}
          className="order-row-line-step"
          data-state={step.state}
          role="cell"
          aria-label={`${step.label}: ${step.value}${step.sub ? `, ${step.sub}` : ""}`}
        >
          <span className="order-row-line-step-value">{step.value}</span>
          {step.sub && (
            <span className="order-row-line-step-sub">{step.sub}</span>
          )}
        </div>
      ))}

      <div className="order-row-line-status" role="cell">
        <p className="order-row-now" data-tone={status.tone}>
          {status.main}
          {status.rejected && (
            <>
              {" · "}
              <span className="order-row-rejected">{status.rejected}</span>
            </>
          )}
        </p>
      </div>

      <div className="order-row-line-meta" role="cell">
        {meta.workerLabel && (
          <span className="order-row-worker">{meta.workerLabel}</span>
        )}
        {meta.dueLabel && (
          <span
            className="order-row-due"
            data-overdue={overdue ? "true" : undefined}
            title={overdue ? "Overdue" : undefined}
          >
            {meta.dueLabel}
            {overdue && <span className="sr-only"> (Overdue)</span>}
          </span>
        )}
      </div>

      <div
        className="order-row-line-actions"
        data-dimmed={selectionActive ? "true" : undefined}
        role="cell"
      >
        {primaryAllowed(primary.kind, allowed) && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="order-row-line-action-btn"
            aria-label={`${primary.label} for ${rowLabel}`}
            onClick={(event) => {
              event.stopPropagation();
              onPrimaryAction(row);
            }}
          >
            {primary.shortLabel}
          </Button>
        )}
        <RegisterActions record={rowLabel} actions={actions} />
      </div>
    </div>
  );

  return (
    <li
      className="order-rows-line-virtual-item"
      data-index={index}
      data-last={isLast ? "" : undefined}
      ref={measure}
      style={
        start !== undefined
          ? { transform: `translateY(${start}px)` }
          : undefined
      }
    >
      {content}
    </li>
  );
});

/**
 * Compact card for phone (< 768px) and tablet/narrow PC (< 1280px).
 * Four steps ALWAYS stay on ONE horizontal line of four.
 */
export const OrderRowCard = memo(function OrderRowCard({
  row,
  index,
  today,
  selected,
  selectionActive,
  allowed,
  selectable,
  phone,
  isLast,
  start,
  measure,
  actions,
  onToggleSelect,
  onLongPressSelect,
  onOpenOrder,
  onPrimaryAction,
  onContextMenu,
}: SharedRowProps & { phone: boolean }) {
  const pressTimer = useRef<number | null>(null);
  const pressStart = useRef<{ x: number; y: number } | null>(null);
  const longPressed = useRef(false);

  const clearPress = () => {
    if (pressTimer.current !== null) {
      window.clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
    pressStart.current = null;
  };

  const handlePointerDown = (event: PointerEvent<HTMLElement>) => {
    if (!selectable || !phone || event.pointerType === "mouse") return;
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest("button, a, input, label, [role='checkbox']")
    ) {
      return;
    }
    longPressed.current = false;
    clearPress();
    pressStart.current = { x: event.clientX, y: event.clientY };
    pressTimer.current = window.setTimeout(() => {
      pressTimer.current = null;
      longPressed.current = true;
      onLongPressSelect(row, index);
    }, LONG_PRESS_MS);
  };

  const handlePointerMove = (event: PointerEvent<HTMLElement>) => {
    if (!pressStart.current) return;
    const dx = Math.abs(event.clientX - pressStart.current.x);
    const dy = Math.abs(event.clientY - pressStart.current.y);
    if (dx > LONG_PRESS_MOVE_PX || dy > LONG_PRESS_MOVE_PX) clearPress();
  };

  const headline = orderRowHeadline(row);
  const meta = orderRowMetaFacts(row);
  const steps = orderRowSteps(row.progress);
  const status = orderRowStatusLine(row);
  const primary = orderRowPrimaryAction(row.stage);
  const overdue = orderRowIsOverdue(
    { dueDate: row.dueDate, stage: row.stage },
    today,
  );
  const showCheckbox = selectable && (!phone || selectionActive || selected);
  const rowLabel = `${headline}, ${meta.orderAndParty}`;
  const isCancelled = row.stage === "cancelled";

  const content = (
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- Pointer and long-press shortcut for the focusable checkbox and title button.
    <article
      className="order-row-card"
      data-row-id={row.id}
      data-stage={row.stage}
      data-selected={selected ? "true" : "false"}
      data-selection-active={selectionActive ? "true" : "false"}
      data-cancelled={isCancelled ? "true" : undefined}
      aria-label={rowLabel}
      onContextMenu={(event) => {
        if (phone) return;
        onContextMenu(event, row);
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={clearPress}
      onPointerCancel={clearPress}
      onClick={() => {
        if (longPressed.current) {
          longPressed.current = false;
          return;
        }
        if (phone && selectionActive) {
          onToggleSelect(row, index, false);
        }
      }}
    >
      <div className="order-row-top">
        <div className="order-row-lead">
          {showCheckbox && (
            <span className="order-row-check-wrap">
              <Checkbox
                checked={selected}
                aria-label={`Select ${rowLabel}`}
                onClick={(event) => {
                  event.stopPropagation();
                  if (event.shiftKey) {
                    event.preventDefault();
                    onToggleSelect(row, index, true);
                  }
                }}
                onChange={() => onToggleSelect(row, index, false)}
              />
            </span>
          )}
          <div className="order-row-identity">
            <div className="order-row-title-row">
              <button
                type="button"
                className="order-row-title"
                data-opens-order={row.orderId}
                onClick={(event) => {
                  event.stopPropagation();
                  if (phone && selectionActive) {
                    onToggleSelect(row, index, false);
                    return;
                  }
                  onOpenOrder(row.orderId);
                }}
              >
                {headline}
              </button>
            </div>
            <p className="order-row-sub">
              {meta.orderAndParty}
              {phone && meta.workerLabel && (
                <>
                  {" · "}
                  <span className="order-row-worker">{meta.workerLabel}</span>
                </>
              )}
              {phone && meta.dueLabel && (
                <>
                  {" · "}
                  <span
                    className="order-row-due"
                    data-overdue={overdue ? "true" : undefined}
                    title={overdue ? "Overdue" : undefined}
                  >
                    Due {meta.dueLabel}
                    {overdue && <span className="sr-only"> (Overdue)</span>}
                  </span>
                </>
              )}
            </p>
          </div>
        </div>
        <div className="order-row-aside">
          {!phone && (meta.workerLabel || meta.dueLabel) && (
            <div className="order-row-meta">
              {meta.workerLabel && (
                <span className="order-row-worker">{meta.workerLabel}</span>
              )}
              {meta.dueLabel && (
                <span
                  className="order-row-due"
                  data-overdue={overdue ? "true" : undefined}
                  title={overdue ? "Overdue" : undefined}
                >
                  {meta.dueLabel}
                  {overdue && <span className="sr-only"> (Overdue)</span>}
                </span>
              )}
            </div>
          )}
          <RegisterActions record={rowLabel} actions={actions} />
        </div>
      </div>

      <div className="order-row-steps" aria-label="Row progress">
        {steps.map((step) => (
          <div
            key={step.key}
            className="order-row-step"
            data-state={step.state}
          >
            <div className="order-row-step-value-row">
              <span className="order-row-step-value">{step.value}</span>
              {step.sub && (
                <span className="order-row-step-sub">{step.sub}</span>
              )}
            </div>
            <span className="order-row-step-label">{step.label}</span>
          </div>
        ))}
      </div>

      <div className="order-row-foot">
        <p className="order-row-now" data-tone={status.tone}>
          {status.main}
          {status.rejected && (
            <>
              {" · "}
              <span className="order-row-rejected">{status.rejected}</span>
            </>
          )}
        </p>
        <div
          className="order-row-foot-actions"
          data-dimmed={selectionActive ? "true" : undefined}
        >
          {primaryAllowed(primary.kind, allowed) && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={(event) => {
                event.stopPropagation();
                onPrimaryAction(row);
              }}
            >
              {primary.label}
            </Button>
          )}
        </div>
      </div>
    </article>
  );

  return (
    <li
      className="order-rows-virtual-item"
      data-index={index}
      data-last={isLast ? "" : undefined}
      ref={measure}
      style={
        start !== undefined
          ? { transform: `translateY(${start}px)` }
          : undefined
      }
    >
      {content}
    </li>
  );
});
