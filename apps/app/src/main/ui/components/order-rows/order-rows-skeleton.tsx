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
import { loadingRows } from "@/ui/lib/loaded-shape";
import { ORDER_ROW_NEED_DEFS } from "./order-row-helpers";
import { OrderRowsHeader, OrdersHeader } from "./order-rows-header";
import "@/ui/styles/order-rows.css";

const STEPS = ["Ordered", "Sent", "Returned", "Delivered"] as const;

/** The list each Orders view keeps its last row count under. */
export const ORDER_ROWS_LIST = "Order rows";
export const ORDERS_LIST = "Orders";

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
export function OrderRowsSkeleton({ view }: { view: "rows" | "orders" }) {
  const lines = useCompactDesktopList();
  const phone = useFormFactor();
  const { edit } = useAccess("orders");
  const rows = Array.from(
    { length: loadingRows(view === "rows" ? ORDER_ROWS_LIST : ORDERS_LIST) },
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
        data-actionless={view === "orders" && !edit ? "" : undefined}
      >
        {view === "rows" ? (
          <OrderRowsHeader />
        ) : (
          <OrdersHeader showActions={edit} />
        )}
        {rows.map((row) =>
          view === "rows" ? (
            <div
              key={row}
              className="order-row-line order-row-line-loading"
              aria-hidden
            >
              <div className="order-row-check-wrap">
                <Checkbox aria-label="Select" disabled />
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
                <LoadingRowAction />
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
              {edit && (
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
              {view === "rows" && !phone && (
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
              {view === "orders" && <LoadingBadge />}
              <LoadingMoreButton />
            </div>
          </div>
          <StepTiles />
          {view === "rows" && (
            <div className="order-row-foot">
              <p className="order-row-now">
                <TextBar className="w-28" />
              </p>
              <div className="order-row-foot-actions">
                <LoadingRowAction />
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/** The need chips before their counts arrive. */
export function PendingNeedChips() {
  return (
    <div className="orders-stage-chips">
      {ORDER_ROW_NEED_DEFS.map((def, index) => (
        <span
          key={def.id}
          className="section-chip"
          aria-current={index === 0 ? "page" : undefined}
        >
          {def.label}
          <ChipCount />
        </span>
      ))}
    </div>
  );
}
