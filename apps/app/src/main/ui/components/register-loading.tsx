import { Skeleton } from "@/ui/components/motion";
import {
  RegisterCardActions,
  RegisterCardHeader,
} from "@/ui/components/register-card";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { cn } from "@/ui/lib/cn";
import "./register-board.css";

type RegisterKind =
  "orders" | "overview" | "raw" | "sends" | "arrivals" | "masters" | "recycle";

const COLUMNS: Record<RegisterKind, readonly string[]> = {
  orders: ["Order / Party", "Items / Targets", "Dates", "Status", "Actions"],
  overview: ["Source / record", "Quantity", "Stage / status", "Actions"],
  raw: ["Sender", "Lot / denier", "Owner", "Date", "Net kg", "Actions"],
  sends: [
    "Worker / challan",
    "Lot / owner",
    "Sent",
    "Sent kg",
    "Pending kg",
    "Actions",
  ],
  arrivals: [
    "Job worker / challan",
    "Date",
    "Net received",
    "Matching / quality",
    "Actions",
  ],
  masters: ["Name", "Details", "Actions"],
  recycle: ["Record", "Deleted", "Restore until", "Actions"],
};

const NUMERIC_COLUMNS = new Set([
  "Quantity",
  "Net kg",
  "Sent kg",
  "Pending kg",
  "Net received",
]);

/** Route and data loading share the same table, card and board geometry. */
export function RegisterRowsSkeleton({
  kind,
  view = "list",
  rows = 4,
  label = "Loading records",
  simpleMaster = false,
}: {
  kind: RegisterKind;
  view?: "list" | "board";
  rows?: number;
  label?: string;
  simpleMaster?: boolean;
}) {
  const phone = useFormFactor();
  const columns = simpleMaster ? ["Name", "Actions"] : COLUMNS[kind];
  const actionCount = kind === "raw" ? 3 : kind === "sends" ? 2 : 1;
  const hasWeight = kind === "raw" || kind === "sends" || kind === "arrivals";
  return (
    <div role="status" aria-label={label} className="register-loading">
      <span className="sr-only">{label}</span>
      {view === "board" ? (
        phone ? (
          <div aria-hidden>
            <div className="register-board-tabs">
              {(kind === "orders" || kind === "overview"
                ? [0, 1, 2, 3]
                : [0, 1, 2]
              ).map((tab) => (
                <Skeleton
                  key={tab}
                  className="h-(--touch-min) w-24 shrink-0 rounded-full"
                />
              ))}
            </div>
            <div className="register-loading-board">
              <div className="register-board-column register-loading-column">
                <div className="register-board-heading">
                  <div className="register-board-heading-main">
                    <Skeleton className="h-[1lh] w-32 max-w-full" />
                    <Skeleton className="h-4 w-6 shrink-0" />
                  </div>
                </div>
                {[0, 1].map((row) => (
                  <div key={row} className="register-board-item">
                    <div className="register-board-card">
                      <div className="register-board-record">
                        <Skeleton className="h-[1lh] w-36 max-w-full" />
                        <Skeleton className="h-3 w-24 max-w-full" />
                        <Skeleton className="mt-1 h-[1lh] w-28 max-w-full" />
                        <div className="register-board-foot">
                          <Skeleton className="h-5 w-16 rounded-(--shape-sm)" />
                          <Skeleton className="ms-auto h-(--touch-min) w-20 rounded-full" />
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="register-loading-board" aria-hidden>
            {(kind === "orders" || kind === "overview"
              ? [0, 1, 2, 3]
              : [0, 1, 2]
            ).map((column) => (
              <div
                key={column}
                className="register-board-column register-loading-column"
              >
                <div className="register-board-heading">
                  <div className="register-board-heading-main">
                    <Skeleton className="h-[1lh] w-32 max-w-full" />
                    <Skeleton className="h-4 w-6 shrink-0" />
                  </div>
                </div>
                {[0, 1].map((row) => (
                  <div key={row} className="register-board-item">
                    <div className="register-board-card">
                      <div className="register-board-record">
                        <Skeleton className="h-[1lh] w-36 max-w-full" />
                        <Skeleton className="h-3 w-24 max-w-full" />
                        <Skeleton className="mt-1 h-[1lh] w-28 max-w-full" />
                        <div className="register-board-foot">
                          <Skeleton className="h-5 w-16 rounded-(--shape-sm)" />
                          <Skeleton className="ms-auto h-(--board-action-h) w-16 rounded-full" />
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        )
      ) : phone ? (
        <div aria-hidden>
          {Array.from({ length: rows }, (_, row) => (
            <div key={row} className="receipt-card register-loading-card">
              <RegisterCardHeader
                quantity={
                  hasWeight ? (
                    <>
                      <Skeleton className="ml-auto h-[1lh] w-20 max-w-full" />
                      <Skeleton className="receipt-weight-stock h-[1lh] w-28 max-w-full" />
                    </>
                  ) : undefined
                }
              >
                <Skeleton className="receipt-title h-[1lh] w-40 max-w-full" />
              </RegisterCardHeader>
              <div className="receipt-details">
                <div className="flex h-[1lh] items-center">
                  <Skeleton className="h-2.5 w-2/3" />
                </div>
                {(kind === "raw" || kind === "sends") && (
                  <div className="flex h-[1lh] items-center">
                    <Skeleton className="h-2.5 w-1/3" />
                  </div>
                )}
              </div>
              <RegisterCardActions
                status={
                  kind === "sends" ||
                  kind === "arrivals" ||
                  kind === "orders" ? (
                    <Skeleton className="h-5 w-16 rounded-(--shape-sm)" />
                  ) : undefined
                }
              >
                <Skeleton className="h-(--touch-min) w-24 rounded-full" />
                {actionCount > 1 && (
                  <Skeleton className="size-(--touch-min) rounded-full" />
                )}
              </RegisterCardActions>
            </div>
          ))}
        </div>
      ) : (
        <div className="register-table-scroll" aria-hidden>
          <table
            className={cn(
              "data-table",
              kind === "raw" && "raw-material-table",
              (kind === "sends" || kind === "arrivals") && "job-table",
            )}
          >
            <thead>
              <tr>
                {columns.map((column) => (
                  <th
                    key={column}
                    scope="col"
                    className={cn(
                      column === "Owner" && "hidden xl:table-cell",
                      column === "Actions" && "register-col-actions text-right",
                      NUMERIC_COLUMNS.has(column) &&
                        "numeric register-col-weight",
                    )}
                  >
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: rows }, (_, row) => (
                <tr key={row}>
                  {columns.map((column, index) => (
                    <td
                      key={column}
                      className={cn(
                        column === "Owner" && "hidden xl:table-cell",
                        column === "Actions" && "register-col-actions",
                        NUMERIC_COLUMNS.has(column) &&
                          "numeric register-col-weight",
                      )}
                    >
                      {column === "Actions" ? (
                        <div className="register-row-actions">
                          {Array.from({ length: actionCount }, (_, action) => (
                            <Skeleton
                              key={action}
                              className="h-(--control-h-sm) min-h-(--touch-min) w-16 rounded-full"
                            />
                          ))}
                        </div>
                      ) : (
                        // Bars sit inside real text-line boxes, so rows measure
                        // exactly like loaded ones: one 21px line, plus the
                        // 12px secondary line under the identity column.
                        <div>
                          <div className="flex h-[1lh] items-center">
                            <Skeleton
                              className={cn(
                                "h-3.5 max-w-full",
                                index === 0 ? "w-36" : "w-20",
                                NUMERIC_COLUMNS.has(column) && "ml-auto",
                              )}
                            />
                          </div>
                          {index === 0 && (
                            <div className="mt-(--space-0-5) flex h-[calc(var(--text-meta)*1.25)] items-center">
                              <Skeleton className="h-2.5 w-24 max-w-full" />
                            </div>
                          )}
                        </div>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
