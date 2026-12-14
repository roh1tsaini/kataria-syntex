import { useLayoutEffect, useRef, useState } from "react";
import {
  ArrowDownToLine,
  ArrowRightLeft,
  ArrowUpFromLine,
  Check,
  ClipboardCheck,
  Copy,
  Ellipsis,
  FileText,
  Layers,
  Link2,
  Link2Off,
  PencilLine,
  Plus,
  Printer,
  RotateCcw,
  RotateCcwClock,
  Scale,
  Trash,
  Truck,
  type LucideIcon,
} from "lucide-react";
import { registerDataCache } from "@kataria-syntex/app-core/data-caches";
import { Button } from "@/ui/components/ui/button";
import { Skeleton } from "@/ui/components/motion";
import {
  REGISTER_ACTION,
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

/**
 * The columns each loaded register table paints, label for label, so a
 * skeleton names and sizes the columns its rows will land in. A loaded table
 * resolves its register kind back from these same labels.
 */
const COLUMNS: Record<RegisterKind, readonly string[]> = {
  orders: ["Party / order", "Items / targets", "Dates", "Status", "Actions"],
  overview: ["Source / record", "Quantity", "Stage / status", "Actions"],
  raw: ["Sender", "Lot / denier", "Owner", "Date", "Net kg", "Actions"],
  sends: [
    "Worker / challan",
    "Lot / owner",
    "Sent on",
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
  packing: ["Lot / Shade", "Date", "Boxes / Cones", "Net kg", "Actions"],
  challan: [
    "Challan / Party",
    "Type / Date",
    "Items / Counts",
    "Net kg",
    "Actions",
  ],
};

/**
 * The column classes the loaded table paints on each of those columns, by
 * register kind and label, so every rule that sizes a loaded column sizes the
 * skeleton's column too. A column has no entry where its loaded cell carries
 * no class of its own.
 */
const COLUMN_CLASSES: Partial<Record<RegisterKind, Record<string, string>>> = {
  orders: {
    "Items / targets": "register-col-items",
    Dates: "register-col-date",
  },
  raw: {
    "Lot / denier": "register-col-lot",
    Owner: "register-col-owner",
    Date: "register-col-date",
  },
  sends: {
    "Lot / owner": "register-col-lot",
    "Sent on": "register-col-date",
  },
  arrivals: { Date: "register-col-date" },
  packing: { Date: "register-col-date" },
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

/** Every kind, for the reverse lookup below. */
const REGISTER_KINDS = Object.keys(COLUMNS) as RegisterKind[];

/**
 * The widths a register's loaded table painted for its columns, keyed by the
 * register kind and by the width of the table's own container. A register that
 * shows its loading frame again at that width reads them back, so the columns
 * hold until the rows land. Module scope is deliberate: the loaded table
 * unmounts when its skeleton returns, and the next skeleton mounts in a
 * different place in the tree.
 */
const columnWidths = new Map<RegisterKind, Map<number, readonly number[]>>();

/** Widths kept per register: one bucket per container width it has painted. */
const COLUMN_WIDTH_BUCKETS = 4;

/** The register a loaded table's own column labels name, or null. */
export function registerKindForColumns(
  labels: readonly string[],
): RegisterKind | null {
  const key = labels.join("\u0000");
  for (const kind of REGISTER_KINDS) {
    if (COLUMNS[kind].join("\u0000") === key) return kind;
  }
  return null;
}

/**
 * Keeps the column widths a register table painted at one container width. The
 * newest width is the last one kept, so a window that has been resized a few
 * times never grows the store past its bucket count.
 */
export function rememberRegisterColumnWidths(
  kind: RegisterKind,
  containerWidth: number,
  widths: readonly number[],
) {
  if (widths.length === 0) return;
  const bucket = Math.round(containerWidth);
  let buckets = columnWidths.get(kind);
  if (!buckets) {
    buckets = new Map();
    columnWidths.set(kind, buckets);
  }
  buckets.delete(bucket);
  buckets.set(bucket, widths);
  while (buckets.size > COLUMN_WIDTH_BUCKETS) {
    const oldest = buckets.keys().next().value;
    if (oldest === undefined) break;
    buckets.delete(oldest);
  }
}

/** The column widths a register painted at one container width, or null. */
export function registerColumnWidths(
  kind: RegisterKind,
  containerWidth: number,
): readonly number[] | null {
  return columnWidths.get(kind)?.get(Math.round(containerWidth)) ?? null;
}

/**
 * Forgets every stored width. A width belongs to the account and company whose
 * register painted it, so `invalidateDataCaches()` wipes it with the rows it
 * sized, and the shell clears it again on a company switch.
 */
export function clearRegisterColumnWidths() {
  columnWidths.clear();
}

registerDataCache(clearRegisterColumnWidths);

/** One row action a register renders, held as a disabled control until rows land. */
type RowActionPreview = { label: string; icon?: LucideIcon };

/**
 * The row action group every loaded row shows, with the labels and icons its
 * rows use, so the loading frame asks for the width the common rows need. A row
 * that adds an action of its own waits for the column widths a register has
 * already painted, which this module stores after the first load. The route
 * skeleton mounts before any page chunk loads, so the list lives beside the
 * skeleton's own column set instead of travelling from the pages.
 */
const ROW_ACTIONS: Record<RegisterKind, readonly RowActionPreview[]> = {
  orders: [
    { label: "Complete", icon: Check },
    { label: "Change status", icon: ArrowRightLeft },
    { label: "History", icon: RotateCcwClock },
  ],
  overview: [
    { label: "Receive", icon: ArrowDownToLine },
    { label: "Review", icon: ClipboardCheck },
  ],
  raw: [
    { label: "Send", icon: ArrowUpFromLine },
    { label: "Stock", icon: Scale },
    { label: "History", icon: RotateCcwClock },
  ],
  sends: [
    { label: "Receive", icon: ArrowDownToLine },
    { label: "Review", icon: ClipboardCheck },
  ],
  arrivals: [
    { label: "Match", icon: Link2 },
    { label: "View arrival", icon: FileText },
  ],
  masters: [{ label: "History", icon: RotateCcwClock }],
  colorRecipes: [
    { label: "Add recipe", icon: Plus },
    { label: "History", icon: RotateCcwClock },
  ],
  colorProgram: [{ label: "Record delivery", icon: Truck }],
  devices: [{ label: "Revoke" }],
  recycle: [{ label: "Restore", icon: RotateCcw }],
  pvc: [
    { label: "Ledger", icon: Layers },
    { label: "Edit", icon: PencilLine },
  ],
  packing: [
    { label: "Stickers", icon: Printer },
    { label: "History", icon: RotateCcwClock },
    { label: "Delete", icon: Trash },
  ],
  challan: [
    { label: "Print", icon: Printer },
    { label: "Print 3 copies", icon: Printer },
    { label: "Copy link", icon: Copy },
    { label: "Turn off link", icon: Link2Off },
    { label: "History", icon: RotateCcwClock },
    { label: "Delete", icon: Trash },
  ],
};

/**
 * One register action, real but disabled while its rows have not landed. A row
 * group states which of the two groups it paints, so the frame mirrors the
 * loaded row's choice through the same stylesheet rule.
 */
function LoadingActionButton({
  action,
  group,
}: {
  action: RowActionPreview;
  group?: "full" | "compact";
}) {
  const Icon = action.icon;
  return (
    <Button
      type="button"
      {...REGISTER_ACTION}
      className={group ? `register-row-action-${group}` : undefined}
      disabled
    >
      {Icon && <Icon aria-hidden />}
      {action.label}
    </Button>
  );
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
  const rowActions = ROW_ACTIONS[kind];
  const columnClasses = COLUMN_CLASSES[kind];
  const tableScrollRef = useRef<HTMLDivElement>(null);
  // A register that has painted its rows once keeps the widths those rows gave
  // its columns, so a skeleton shown again at the same container width holds
  // them while it waits. The read happens in this layout pass, never on a
  // scroll path, and a register whose rows have not painted yet has nothing
  // stored and keeps its own layout.
  const [columnWidths, setColumnWidths] = useState<readonly number[] | null>(
    null,
  );
  useLayoutEffect(() => {
    const scroller = tableScrollRef.current;
    if (!scroller) return;
    setColumnWidths(
      registerColumnWidths(kind, scroller.getBoundingClientRect().width),
    );
  }, [kind, phone, view]);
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
                {/* The card shows its real next action and its More menu,
                    disabled, so the footer holds the loaded width. */}
                <LoadingActionButton action={rowActions[0]} />
                {rowActions.length > 1 && (
                  <Button
                    type="button"
                    {...REGISTER_ACTION}
                    className="register-more-button"
                    disabled
                  >
                    <Ellipsis aria-hidden />
                  </Button>
                )}
              </RegisterCardActions>
            </div>
          ))}
        </div>
      ) : (
        <div ref={tableScrollRef} className="register-table-scroll" aria-hidden>
          <table
            className={cn(
              "data-table",
              kind === "raw" && "raw-material-table",
              (kind === "sends" || kind === "arrivals") && "job-table",
            )}
            // The stored widths are this table's own colgroup, so a fixed
            // layout hands each column exactly the width its rows painted.
            style={columnWidths ? { tableLayout: "fixed" } : undefined}
          >
            {columnWidths && (
              <colgroup>
                {columnWidths.map((width, index) => (
                  <col key={index} style={{ width: `${width}px` }} />
                ))}
              </colgroup>
            )}
            <thead>
              <tr>
                {columns.map((column) => (
                  <th
                    key={column}
                    scope="col"
                    className={cn(
                      columnClasses?.[column],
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
                        columnClasses?.[column],
                        column === "Owner" && "register-owner-cell",
                        column === "Actions" && "register-col-actions",
                        numericClass(column),
                      )}
                      data-actions={column === "Actions" ? "" : undefined}
                    >
                      {column === "Actions" ? (
                        // Both groups, exactly as a loaded row renders them:
                        // the stylesheet paints whichever group the table's
                        // container and the text size call for, so the column
                        // lands at the width the rows will keep.
                        <div className="register-row-actions">
                          {rowActions.map((action) => (
                            <LoadingActionButton
                              key={`full:${action.label}`}
                              action={action}
                              group="full"
                            />
                          ))}
                          <LoadingActionButton
                            key={`compact:${rowActions[0].label}`}
                            action={rowActions[0]}
                            group="compact"
                          />
                          {rowActions.length > 1 && (
                            <Button
                              type="button"
                              {...REGISTER_ACTION}
                              className="register-more-button"
                              disabled
                            >
                              <Ellipsis aria-hidden />
                            </Button>
                          )}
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
