import { Skeleton } from "@/ui/components/motion";
import {
  RegisterCardActions,
  RegisterCardHeader,
} from "@/ui/components/register-chrome";
import { RegisterBoardSkeleton } from "@/ui/components/register-board-skeleton";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { cn } from "@/ui/lib/cn";
// The wide sends and arrivals placeholder renders the real `.job-table`, so
// its column rules load with the skeleton instead of after the data swap.
import "@/ui/styles/job-work.css";

export type RegisterKind =
  | "orders"
  | "overview"
  | "raw"
  | "sends"
  | "arrivals"
  | "masters"
  | "colorRecipes"
  | "colorProgram"
  | "devices"
  | "recycle"
  | "pvc"
  | "packing"
  | "challan";

const COLUMNS: Record<RegisterKind, readonly string[]> = {
  orders: ["Order / party", "Items / targets", "Dates", "Status", "Actions"],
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
  colorRecipes: ["Color / shade", "Party", "Saved recipes", "Actions"],
  colorProgram: [
    "Shade / quality",
    "Delivery party / broker",
    "Worker / date",
    "Planned kg",
    "Delivered kg",
    "Pending kg",
    "Actions",
  ],
  devices: ["Device", "Last active", "Actions"],
  recycle: ["Record", "Deleted", "Restore until", "Actions"],
  pvc: [
    "Supplier",
    "Tube size",
    "Pieces / bag",
    "Weight / tube kg",
    "Allowance",
    "Balance kg",
    "Actions",
  ],
  packing: ["Lot / shade", "Date", "Boxes / cones", "Net kg", "Actions"],
  challan: [
    "Challan / party",
    "Type / date",
    "Items / counts",
    "Net kg",
    "Actions",
  ],
};

/** Numeric columns right-align; `weight` ones also take the shared kg width. */
const NUMERIC_COLUMNS = new Map<string, "weight" | "value">([
  ["Quantity", "weight"],
  ["Net kg", "weight"],
  ["Sent kg", "weight"],
  ["Pending kg", "weight"],
  ["Net received", "weight"],
  ["Planned kg", "weight"],
  ["Delivered kg", "weight"],
  // PVC figures size to their own values; the loaded table sets no kg width.
  ["Pieces / bag", "value"],
  ["Weight / tube kg", "value"],
  ["Allowance", "value"],
  ["Balance kg", "value"],
]);

function numericClass(column: string) {
  const sizing = NUMERIC_COLUMNS.get(column);
  if (!sizing) return undefined;
  return sizing === "weight" ? "numeric register-col-weight" : "numeric";
}

/** Route and data loading share the same table, card and board geometry. */
export function RegisterRowsSkeleton({
  kind,
  view = "list",
  rows = 4,
  label = "Loading records…",
  boardColumns,
}: {
  kind: RegisterKind;
  view?: "list" | "board";
  rows?: number;
  label?: string;
  /**
   * Exact loaded board column count when the caller knows it, such as a
   * permission-filtered overview; the board skeleton otherwise uses its
   * per-kind default.
   */
  boardColumns?: number;
}) {
  const phone = useFormFactor();
  const columns = COLUMNS[kind];
  const actionCount =
    kind === "raw"
      ? 3
      : kind === "sends" || kind === "pvc" || kind === "colorRecipes"
        ? 2
        : kind === "packing"
          ? 3
          : kind === "challan"
            ? 6
            : 1;
  const hasWeight =
    kind === "raw" ||
    kind === "sends" ||
    kind === "arrivals" ||
    kind === "colorProgram" ||
    kind === "pvc" ||
    kind === "packing" ||
    kind === "challan";
  return (
    <div role="status" aria-label={label} className="register-loading">
      <span className="sr-only">{label}</span>
      {view === "board" ? (
        <RegisterBoardSkeleton
          kind={kind}
          phone={phone}
          columns={boardColumns}
        />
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
                {(kind === "raw" || kind === "sends" || kind === "pvc") && (
                  <div className="flex h-[1lh] items-center">
                    <Skeleton className="h-2.5 w-1/3" />
                  </div>
                )}
              </div>
              <RegisterCardActions
                status={
                  kind === "sends" ||
                  kind === "arrivals" ||
                  kind === "orders" ||
                  kind === "colorProgram" ? (
                    <Skeleton className="h-5 w-16" />
                  ) : undefined
                }
              >
                <Skeleton shape="pill" className="h-(--touch-min) w-24" />
                {actionCount > 1 && (
                  <Skeleton shape="pill" className="size-(--touch-min)" />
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
                      column === "Owner" && "register-owner-cell",
                      column === "Actions" && "register-col-actions text-right",
                      numericClass(column),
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
                        column === "Owner" && "register-owner-cell",
                        column === "Actions" && "register-col-actions",
                        numericClass(column),
                      )}
                      data-actions={column === "Actions" ? "" : undefined}
                    >
                      {column === "Actions" ? (
                        <div className="register-row-actions">
                          {Array.from({ length: actionCount }, (_, action) => (
                            <Skeleton
                              key={action}
                              shape="pill"
                              className="h-(--control-h-sm) min-h-(--touch-min) w-16"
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
