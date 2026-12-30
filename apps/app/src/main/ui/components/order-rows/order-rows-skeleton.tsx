import {
  EmptyLoading,
  LoadingBadge,
  LoadingMoreButton,
} from "@/ui/components/register-loading";
import { TextBar } from "@/ui/components/motion";
import { ChipCount, RegisterCard } from "@/ui/components/register-chrome";
import { Button } from "@/ui/components/ui/button";
import { Checkbox } from "@/ui/components/ui/checkbox";
import { useAccess } from "@/ui/hooks/use-access";
import { useCompactDesktopList } from "@/ui/hooks/use-compact-desktop-list";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useSectionChipsScroll } from "@/ui/hooks/use-section-chips-scroll";
import { loadingRows } from "@/ui/lib/loaded-shape";
import {
  ORDER_ROW_NEED_DEFS,
  type OrderRowNeedFilter,
} from "./order-row-helpers";
import { OrderRowsHeader, OrdersHeader } from "./order-rows-header";
import "@/ui/styles/order-rows.css";

const STEPS = ["Ordered", "Sent", "Returned", "Delivered"] as const;

/** The list each Orders view keeps its last row count under. */
export const ORDER_ROWS_LIST = "Order rows";
export const ORDERS_LIST = "Orders";

export function parseOrderRowNeed(value: string | null): OrderRowNeedFilter {
  return value && ORDER_ROW_NEED_DEFS.some((def) => def.id === value)
    ? (value as OrderRowNeedFilter)
    : "all_open";
}

export function orderRowsListKey(need: OrderRowNeedFilter): string {
  return need === "all_open" ? ORDER_ROWS_LIST : `Order rows ${need}`;
}

/** What the row's own button does is unknown until its stage is. */
function LoadingRowAction() {
  return (
    <Button type="button" size="sm" variant="outline" disabled>
      <TextBar className="w-12" />
    </Button>
  );
}

function StepLines() {
  return STEPS.map((step) => (
    <div key={step} className="order-row-line-step" data-state="empty">
      <span className="order-row-line-step-value">
        <TextBar className="w-9" />
      </span>
      <span className="order-row-line-step-sub">
        <TextBar className="w-10" />
      </span>
    </div>
  ));
}

function StepTiles() {
  return (
    <div className="order-row-steps">
      {STEPS.map((step) => (
        <div key={step} className="order-row-step" data-state="empty">
          <div className="order-row-step-value-row">
            <span className="order-row-step-value">
              <TextBar className="w-9" />
            </span>
          </div>
          <span className="order-row-step-label">{step}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * Orders while it loads, in the exact frame the loaded list takes in the same
 * view: the bordered list where one-line rows fit, separate cards elsewhere.
 */
export function OrderRowsSkeleton({
  view,
  need = "all_open",
}: {
  view: "rows" | "orders";
  need?: OrderRowNeedFilter;
}) {
  const lines = useCompactDesktopList();
  const phone = useFormFactor();
  const { edit: ordersEdit } = useAccess("orders");
  const { edit: jobWorkEdit } = useAccess("job_work");
  const { edit: challansEdit } = useAccess("challans");
  const selectable = jobWorkEdit || challansEdit;
  const canAct =
    need === "to_send" || need === "at_worker"
      ? jobWorkEdit
      : need === "ready"
        ? challansEdit
        : need === "finished" || need === "cancelled"
          ? ordersEdit
          : jobWorkEdit || challansEdit;
  const rows = Array.from(
    {
      length: loadingRows(
        view === "rows" ? orderRowsListKey(need) : ORDERS_LIST,
      ),
    },
    (_, index) => index,
  );
  if (rows.length === 0) {
    return (
      <RegisterCard>
        <div
          className="register-loading"
          role="status"
          aria-label="Loading orders…"
        >
          <EmptyLoading />
        </div>
      </RegisterCard>
    );
  }
  if (lines) {
    return (
      <div
        className="order-rows-list-frame register-loading"
        role="status"
        aria-label="Loading orders…"
        data-actionless={view === "orders" && !ordersEdit ? "" : undefined}
      >
        {view === "rows" ? (
          <OrderRowsHeader />
        ) : (
          <OrdersHeader showActions={ordersEdit} />
        )}
        {rows.map((row) =>
          view === "rows" ? (
            <div
              key={row}
              className="order-row-line order-row-line-loading"
              aria-hidden
            >
              <div className="order-row-check-wrap">
                {selectable && <Checkbox aria-label="Select" disabled />}
              </div>
              <div className="order-row-line-item">
                <span className="order-row-title">
                  <TextBar className="w-32" />
                </span>
                <p className="order-row-sub">
                  <TextBar className="w-40" />
                </p>
              </div>
              <StepLines />
              <div className="order-row-line-status">
                <p className="order-row-now">
                  <TextBar className="w-28" />
                </p>
              </div>
              <div className="order-row-line-meta">
                <span>
                  <TextBar className="w-20" />
                </span>
                <span>
                  <TextBar className="w-16" />
                </span>
              </div>
              <div className="order-row-line-actions">
                {canAct && <LoadingRowAction />}
                <LoadingMoreButton />
              </div>
            </div>
          ) : (
            <div
              key={row}
              className="orders-full-line order-row-line-loading"
              aria-hidden
            >
              <div className="order-row-line-item">
                <span className="record-link">
                  <TextBar className="w-32" />
                </span>
                <p className="order-row-sub">
                  <TextBar className="w-24" />
                </p>
              </div>
              <StepLines />
              <div className="order-row-line-meta">
                <span>
                  <TextBar className="w-16" />
                </span>
                <span>
                  <TextBar className="w-16" />
                </span>
              </div>
              <div className="register-badges">
                <LoadingBadge />
              </div>
              {ordersEdit && (
                <div className="order-row-line-actions">
                  <LoadingMoreButton />
                </div>
              )}
            </div>
          ),
        )}
      </div>
    );
  }
  return (
    <div
      className="order-rows-loading-cards register-loading"
      role="status"
      aria-label="Loading orders…"
    >
      {rows.map((row) => (
        <div key={row} className="order-row-card" aria-hidden>
          <div className="order-row-top">
            <div className="order-row-lead">
              {view === "rows" && !phone && selectable && (
                <span className="order-row-check-wrap">
                  <Checkbox aria-label="Select" disabled />
                </span>
              )}
              <div className="order-row-identity">
                <div className="order-row-title-row">
                  <span
                    className={
                      view === "rows" ? "order-row-title" : "record-link"
                    }
                  >
                    <TextBar className="w-32" />
                  </span>
                </div>
                <p className="order-row-sub">
                  <TextBar className="w-44" />
                </p>
              </div>
            </div>
            <div className="order-row-aside">
              {view === "rows" && !phone && (
                <div className="order-row-meta">
                  <span>
                    <TextBar className="w-20" />
                  </span>
                  <span>
                    <TextBar className="w-16" />
                  </span>
                </div>
              )}
              {view === "orders" && <LoadingBadge />}
              {(view === "rows" || ordersEdit) && <LoadingMoreButton />}
            </div>
          </div>
          <StepTiles />
          {view === "rows" && (
            <div className="order-row-foot">
              <p className="order-row-now">
                <TextBar className="w-28" />
              </p>
              <div className="order-row-foot-actions">
                {canAct && <LoadingRowAction />}
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/** The need chips before their counts arrive. */
export function PendingNeedChips({
  active = "all_open",
}: {
  active?: OrderRowNeedFilter;
}) {
  const stripRef = useSectionChipsScroll(active);
  return (
    <div
      ref={stripRef}
      className="section-chips register-section-chips orders-stage-chips"
    >
      {ORDER_ROW_NEED_DEFS.map((def) => (
        <span
          key={def.id}
          className="section-chip"
          aria-current={def.id === active ? "page" : undefined}
        >
          {def.label}
          <ChipCount />
        </span>
      ))}
    </div>
  );
}
