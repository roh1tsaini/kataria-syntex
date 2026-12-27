import { LoadingMoreButton } from "@/ui/components/register-loading";
import { Skeleton } from "@/ui/components/motion";
import { useCompactDesktopList } from "@/ui/hooks/use-compact-desktop-list";
import { ORDER_ROW_NEED_DEFS } from "./order-row-helpers";
import { OrderRowsHeader } from "./order-rows-header";
import "@/ui/styles/order-rows.css";

const STEPS = ["Ordered", "Sent", "Returned", "Delivered"] as const;
const ROWS = [0, 1, 2, 3] as const;

/** The Orders rows while they load, in the exact frame the loaded rows take:
 *  the bordered list at 1280px and up, separate cards below it. */
export function OrderRowsSkeleton() {
  const lines = useCompactDesktopList();
  if (lines) {
    return (
      <div
        className="order-rows-list-frame register-loading"
        role="status"
        aria-label="Loading orders…"
      >
        <OrderRowsHeader />
        {ROWS.map((row) => (
          <div
            key={row}
            className="order-row-line order-row-line-loading"
            aria-hidden
          >
            <span />
            <div className="order-row-line-item">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-40" />
            </div>
            {STEPS.map((step) => (
              <div
                key={step}
                className="order-row-line-step"
                data-state="empty"
              >
                <Skeleton className="h-4 w-8" />
              </div>
            ))}
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-4 w-20" />
            <div className="order-row-line-actions">
              <LoadingMoreButton />
            </div>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div
      className="order-rows-loading-cards register-loading"
      role="status"
      aria-label="Loading orders…"
    >
      {ROWS.map((row) => (
        <div key={row} className="order-row-card" aria-hidden>
          <div className="order-row-top">
            <div className="grid gap-(--space-1-5)">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-44" />
            </div>
            <LoadingMoreButton />
          </div>
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-40" />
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
        </span>
      ))}
    </div>
  );
}
