import { useLayoutEffect, useRef, useState } from "react";
import { Ellipsis } from "lucide-react";
import { registerDataCache } from "@kataria-syntex/app-core/data-caches";
import type { MasterKind } from "@kataria-syntex/shared/master-kinds";
import { Button } from "@/ui/components/ui/button";
import { Skeleton } from "@/ui/components/motion";
import {
  RegisterCardActions,
  RegisterCardHeader,
} from "@/ui/components/register-chrome";
import { RegisterBoardSkeleton } from "@/ui/components/register-board-skeleton";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { cn } from "@/ui/lib/cn";
export type RegisterKind =
  | "orders"
  | "overview"
  | "masters"
  | "mastersSimple"
  | "recycle"
  | "challan"
  | "jobWorkSend"
  | "jobWorkReceive";

/**
 * The columns each loaded register table paints, label for label, so a
 * skeleton names and sizes the columns its rows will land in. A loaded table
 * resolves its register kind back from these same labels.
 */
const JOB_WORK_SEND_COLUMNS = [
  "Challan / Job worker",
  "Pending",
  "Date",
  "Items / Cones",
  "Net kg",
  "Actions",
] as const;

const JOB_WORK_RECEIVE_COLUMNS = [
  "Receive / Job worker",
  "Date",
  "Items / Cones",
  "Good kg",
  "Actions",
] as const;

const COLUMNS: Record<RegisterKind, readonly string[]> = {
  orders: ["Party / order", "Items / targets", "Dates", "Status", "Actions"],
  overview: ["Source / record", "Quantity", "Stage / status", "Actions"],
  masters: ["Name", "Details", "Actions"],
  mastersSimple: ["Name", "Actions"],
  recycle: ["Record", "Deleted", "Restore until", "Actions"],
  challan: [
    "Challan / Party",
    "Type / Date",
    "Items / Counts",
    "Net kg",
    "Actions",
  ],
  jobWorkSend: JOB_WORK_SEND_COLUMNS,
  jobWorkReceive: JOB_WORK_RECEIVE_COLUMNS,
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
  jobWorkSend: { Date: "register-col-date" },
  jobWorkReceive: { Date: "register-col-date" },
};

/** Numeric columns right-align; `weight` ones also take the shared kg width. */
const NUMERIC_COLUMNS = new Map<string, "weight" | "value">([
  ["Quantity", "weight"],
  ["Net kg", "weight"],
  ["Good kg", "weight"],
]);

function numericClass(column: string) {
  const sizing = NUMERIC_COLUMNS.get(column);
  if (!sizing) return undefined;
  return sizing === "weight" ? "numeric register-col-weight" : "numeric";
}

/** Every kind, for the reverse lookup below. */
const REGISTER_KINDS = Object.keys(COLUMNS) as RegisterKind[];

/**
 * How one masters list paints its rows, read by the loaded page and by every
 * skeleton that stands for it so the two never drift. A list whose records
 * hold no facts (color, quality) paints no Details column on the wide table
 * and no details line on the phone card, so its skeleton kind is
 * `mastersSimple`. A simple list (color, quality, tare_item) leads its phone
 * card with the name beside the three-dot menu on the title row; company and
 * party keep the shared footer under their details line.
 */
export function masterListRowLayout(kind: MasterKind): {
  /** The wide table keeps a Details column and the phone card a details line. */
  hasDetails: boolean;
  /** The phone card leads with its name beside the three-dot menu. */
  titleRowMenu: boolean;
  /** The skeleton kind whose columns match the list's wide table. */
  skeletonKind: RegisterKind;
} {
  const hasDetails = kind !== "color" && kind !== "quality";
  return {
    hasDetails,
    titleRowMenu: kind !== "company" && kind !== "party",
    skeletonKind: hasDetails ? "masters" : "mastersSimple",
  };
}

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
function registerColumnWidths(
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

/**
 * The one control a loaded row's action cell holds, rendered disabled while
 * the rows have not landed: the same three-dot trigger the loaded row shows,
 * so the table column and the card foot hold the width the rows will keep.
 * Every action lives inside that menu now, so no labelled button placeholders
 * are needed at any width.
 */
export function LoadingMoreButton() {
  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      shape="circle"
      className="register-more-button"
      disabled
    >
      <Ellipsis aria-hidden />
    </Button>
  );
}

/**
 * Color recipes load in the same List or Grid presentation as the loaded
 * register, so the loading frame keeps the swatch, label and menu geometry.
 */
export function ColorRecipeGridSkeleton({
  rows = 6,
  view = "list",
  label = "Loading color recipes…",
}: {
  rows?: number;
  view?: "list" | "grid";
  label?: string;
}) {
  return (
    <div role="status" aria-label={label} className="register-loading">
      <span className="sr-only">{label}</span>
      <div
        aria-hidden
        className={
          view === "grid"
            ? "grid grid-cols-2 gap-x-(--space-1) gap-y-(--space-2) px-(--space-3) py-(--space-1) md:grid-cols-4 md:px-(--space-4) xl:grid-cols-5"
            : "flex flex-col px-(--space-2) py-(--space-1)"
        }
      >
        {Array.from({ length: rows }, (_, index) =>
          view === "grid" ? (
            <div key={index} className="flex min-w-0 flex-col p-(--space-1)">
              <Skeleton className="aspect-[5/4] w-full rounded-(--shape-md)" />
              <div className="mt-(--space-2) flex items-start justify-between gap-(--space-2)">
                <div className="flex min-w-0 flex-1 flex-col gap-(--space-0-5)">
                  <Skeleton className="h-[calc(var(--text-meta)*1.3)] w-12" />
                  <Skeleton className="h-[calc(var(--text-body)*1.3)] w-24 max-w-full" />
                </div>
                <Skeleton
                  className="size-(--control-h) shrink-0"
                  shape="circle"
                />
              </div>
              <Skeleton className="mt-(--space-1-5) h-[calc(var(--text-meta)*2.8)] w-4/5" />
            </div>
          ) : (
            <div
              key={index}
              className="flex items-center gap-(--space-3) border-b border-border px-(--space-1) py-(--space-3) last:border-0 md:gap-(--space-4) md:px-(--space-2)"
            >
              <Skeleton className="h-[72px] w-[76px] shrink-0 rounded-(--radius-control) md:h-[80px] md:w-[120px]" />
              <div className="flex min-w-0 flex-1 flex-col gap-(--space-1)">
                <div className="flex items-center justify-between gap-(--space-2)">
                  <div className="flex min-w-0 flex-1 flex-col gap-(--space-0-5) md:flex-row md:items-baseline md:gap-(--space-3)">
                    <Skeleton className="h-[calc(var(--text-meta)*1.3)] w-12" />
                    <Skeleton className="h-[calc(var(--text-body)*1.3)] w-24 max-w-full" />
                  </div>
                  <Skeleton
                    className="size-(--control-h) shrink-0"
                    shape="circle"
                  />
                </div>
                <Skeleton className="h-[calc(var(--text-meta)*1.4)] w-4/5" />
              </div>
            </div>
          ),
        )}
      </div>
    </div>
  );
}

/** Route and data loading share the same table, card and board geometry. */
export function RegisterRowsSkeleton({
  kind,
  view = "list",
  rows = 4,
  label = "Loading records…",
  boardColumns,
  cardMenu = "footer",
  cardDetails = true,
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
  /**
   * Where the phone card skeleton puts its three-dot trigger: the shared
   * footer row under the details line (default), or the title row beside the
   * name, matching a loaded simple card that leads with its name next to the
   * menu.
   */
  cardMenu?: "footer" | "title";
  /**
   * Whether the phone card skeleton keeps its details line. A list whose
   * records hold no facts paints no details line, so its skeleton drops the
   * bar too and the swap never changes the card's height.
   */
  cardDetails?: boolean;
}) {
  const phone = useFormFactor();
  const columns = COLUMNS[kind];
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
    kind === "challan" || kind === "jobWorkSend" || kind === "jobWorkReceive";
  const hasStatus =
    kind === "orders" ||
    kind === "recycle" ||
    kind === "jobWorkSend" ||
    kind === "jobWorkReceive";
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
          {Array.from({ length: rows }, (_, row) =>
            cardMenu === "title" ? (
              /* A simple loaded card leads with its name beside the menu on
                 the title row, so the skeleton wears the same head row. */
              <div key={row} className="receipt-card register-loading-card">
                <div className="receipt-card-head">
                  <div className="receipt-card-head-text">
                    <Skeleton className="receipt-title h-[1lh] w-40 max-w-full" />
                    {cardDetails && (
                      <div className="receipt-details">
                        <div className="flex h-[1lh] items-center">
                          <Skeleton className="h-2.5 w-2/3" />
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="receipt-card-head-actions">
                    {/* The head holds its one three-dot trigger, disabled, so
                        the row keeps the loaded width. */}
                    <LoadingMoreButton />
                  </div>
                </div>
              </div>
            ) : (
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
                {cardDetails && (
                  <div className="receipt-details">
                    <div className="flex h-[1lh] items-center">
                      <Skeleton className="h-2.5 w-2/3" />
                    </div>
                  </div>
                )}
                <RegisterCardActions
                  status={
                    hasStatus ? (
                      <Skeleton shape="text" className="h-5 w-16" />
                    ) : undefined
                  }
                >
                  {/* The card foot holds its one three-dot trigger, disabled,
                      so the footer keeps the loaded width. */}
                  <LoadingMoreButton />
                </RegisterCardActions>
              </div>
            ),
          )}
        </div>
      ) : (
        <div ref={tableScrollRef} className="register-table-scroll" aria-hidden>
          <table
            className="data-table"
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
                        column === "Actions" && "register-col-actions",
                        numericClass(column),
                      )}
                      data-actions={column === "Actions" ? "" : undefined}
                    >
                      {column === "Actions" ? (
                        // One three-dot trigger, exactly as a loaded row
                        // renders it, disabled, so the column lands at the
                        // width the rows will keep.
                        <div className="register-row-actions">
                          <LoadingMoreButton />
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
