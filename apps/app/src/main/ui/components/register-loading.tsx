import type { CSSProperties } from "react";
import type { ReactNode } from "react";
import { Check } from "lucide-react";
import type { MasterKind } from "@kataria-syntex/shared/master-kinds";
import { Button } from "@/ui/components/ui/button";
import { DotsButton } from "@/ui/components/dots-button";
import { Checkbox } from "@/ui/components/ui/checkbox";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { TextBar } from "@/ui/components/motion";
import {
  RegisterCardActions,
  RegisterCardHeader,
} from "@/ui/components/register-chrome";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { cn } from "@/ui/lib/cn";
import { loadedRowHeights, loadingRows } from "@/ui/lib/loaded-shape";
import "@/ui/styles/color-recipes.css";
import "@/ui/styles/masters.css";

export type RegisterKind =
  | "company"
  | "companyReadOnly"
  | "party"
  | "partyReadOnly"
  | "tareItem"
  | "tareItemReadOnly"
  | "mastersSimple"
  | "mastersSimpleReadOnly"
  | "recycle"
  | "orders"
  | "ordersReadOnly"
  | "workers"
  | "challan"
  | "challanDraft"
  | "users"
  | "lots"
  | "lotsReadOnly"
  | "lotsReturned";

/**
 * One column of a loading table: the loaded table's own label and cell
 * classes, and the lines its cell will hold. A bar stands on each line inside
 * the element that will carry the text, so a row is as tall as a loaded one.
 */
type LoadingColumn = {
  label: string;
  /** Classes the loaded head and body cells wear. */
  headClass?: string;
  cellClass?: string;
  cell: ReactNode;
  /**
   * The column's part of the table, or a fixed length. The loading table and
   * the loaded one read the same number, so no column ever moves.
   */
  width: number | string;
};

const second = (width: string) => (
  <div className="table-secondary">
    <TextBar className={width} />
  </div>
);

const facts = (width: string) => (
  <p className="receipt-details">
    <TextBar className={width} />
  </p>
);

/** The shape of a status badge while its word is unknown. */
export function LoadingBadge({ className = "w-16" }: { className?: string }) {
  return (
    <span className="flex h-[1lh] items-center">
      <TextBar className={cn("h-5 rounded-(--radius-capsule)", className)} />
    </span>
  );
}

const ACTIONS: LoadingColumn = {
  label: "Actions",
  width: "4.25rem",
  headClass: "register-col-actions text-right",
  cellClass: "register-col-actions",
  // One three-dot trigger, exactly as a loaded row renders it, disabled.
  cell: (
    <div className="register-row-actions">
      <LoadingMoreButton />
    </div>
  ),
};

const LOT_COLUMNS: readonly LoadingColumn[] = [
  {
    label: "Lot / Yarn",
    width: 21,
    cell: (
      <>
        <TextBar className="w-40" />
        {second("w-28")}
      </>
    ),
  },
  { label: "Job worker", width: 15, cell: <TextBar className="w-28" /> },
  {
    label: "Party / Order",
    width: 19,
    cell: (
      <div className="text-(length:--text-dense)">
        <TextBar className="w-36" />
      </div>
    ),
  },
  {
    label: "Sent vs back",
    width: 18,
    cell: (
      <>
        <TextBar className="w-28" />
        {second("w-24")}
      </>
    ),
  },
  {
    label: "Date",
    width: 15,
    headClass: "register-col-date",
    cellClass: "whitespace-nowrap",
    cell: <TextBar className="w-20" />,
  },
];

/**
 * The columns each loaded register table paints, label for label, so a
 * skeleton names, sizes and fills the columns its rows will land in. A loaded
 * table resolves its register kind back from these same labels.
 */
const COMPANY_COLUMNS: readonly LoadingColumn[] = [
  { label: "Name", width: 24, cell: <TextBar className="w-36" /> },
  { label: "Phone", width: 24, cell: <TextBar className="w-28" /> },
  { label: "Email", width: 27, cell: <TextBar className="w-36" /> },
  { label: "GST number", width: 25, cell: <TextBar className="w-28" /> },
];

const PARTY_COLUMNS: readonly LoadingColumn[] = [
  { label: "Name", width: 30, cell: <TextBar className="w-40" /> },
  { label: "Phone", width: 24, cell: <TextBar className="w-28" /> },
  { label: "GST number", width: 30, cell: <TextBar className="w-28" /> },
  {
    label: "Addresses",
    width: 16,
    headClass: "numeric text-right",
    cellClass: "text-right",
    cell: <TextBar className="w-8" />,
  },
];

const TARE_ITEM_COLUMNS: readonly LoadingColumn[] = [
  { label: "Name", width: 46, cell: <TextBar className="w-36" /> },
  {
    label: "Weight (kg)",
    width: 24,
    headClass: "numeric text-right",
    cellClass: "text-right",
    cell: <TextBar className="w-12" />,
  },
  { label: "Applies to", width: 30, cell: <TextBar className="w-20" /> },
];

const ORDER_COLUMNS: readonly LoadingColumn[] = [
  { label: "Order / Party", width: 34, cell: <TextBar className="w-44" /> },
  { label: "Yarn", width: 30, cell: <TextBar className="w-36" /> },
  { label: "Date", width: 18, cell: <TextBar className="w-20" /> },
  {
    label: "Ordered",
    width: 18,
    headClass: "text-right",
    cellClass: "text-right",
    cell: <TextBar className="w-14" />,
  },
];

const workerFigure = (label: string, width: number): LoadingColumn => ({
  label,
  width,
  headClass: "text-right",
  cellClass: "text-right",
  cell: <TextBar className="w-14" />,
});

const COLUMNS: Record<RegisterKind, readonly LoadingColumn[]> = {
  company: [...COMPANY_COLUMNS, ACTIONS],
  companyReadOnly: COMPANY_COLUMNS,
  party: [...PARTY_COLUMNS, ACTIONS],
  partyReadOnly: PARTY_COLUMNS,
  tareItem: [...TARE_ITEM_COLUMNS, ACTIONS],
  tareItemReadOnly: TARE_ITEM_COLUMNS,
  mastersSimple: [
    { label: "Name", width: 34, cell: <TextBar className="w-40" /> },
    ACTIONS,
  ],
  mastersSimpleReadOnly: [
    { label: "Name", width: 34, cell: <TextBar className="w-40" /> },
  ],
  recycle: [
    {
      label: "Record",
      width: 20,
      cell: (
        <>
          <p className="record-owner-name font-medium">
            <TextBar className="w-40" />
          </p>
          <p className="record-owner-name table-secondary">
            <TextBar className="w-64" />
          </p>
        </>
      ),
    },
    {
      label: "Deleted",
      width: 20,
      headClass: "w-36",
      cellClass: "text-(length:--text-dense)",
      cell: <TextBar className="w-20" />,
    },
    {
      label: "Listed until",
      width: 20,
      headClass: "w-40",
      cellClass: "text-(length:--text-dense)",
      cell: <TextBar className="w-20" />,
    },
    ACTIONS,
  ],
  orders: [...ORDER_COLUMNS, ACTIONS],
  ordersReadOnly: ORDER_COLUMNS,
  workers: [
    {
      label: "Job worker",
      width: 27,
      cell: (
        <>
          <TextBar className="w-36" />
          {second("w-24")}
        </>
      ),
    },
    workerFigure("Sent", 16),
    workerFigure("Good", 18),
    workerFigure("Rejected", 12),
    workerFigure("Lost", 11),
    workerFigure("Still there", 16),
  ],
  challan: [
    {
      label: "Challan / Party",
      width: 30,
      cell: (
        <>
          <TextBar className="w-44" />
          {second("w-36")}
        </>
      ),
    },
    {
      label: "Date",
      width: 18,
      cell: <TextBar className="w-20" />,
    },
    {
      label: "Boxes",
      width: 32,
      cell: (
        <>
          <div>
            <TextBar className="w-12" />
          </div>
          {facts("w-24")}
        </>
      ),
    },
    {
      label: "Net kg",
      width: 20,
      headClass: "numeric register-col-weight",
      cellClass: "text-right",
      cell: (
        <>
          <TextBar className="w-14" />
          {second("w-32")}
        </>
      ),
    },
    ACTIONS,
  ],
  challanDraft: [
    {
      label: "Party",
      width: 28,
      cell: (
        <>
          <TextBar className="w-44" />
          {second("w-36")}
        </>
      ),
    },
    {
      label: "Type / Date",
      width: 24,
      cell: (
        <>
          <div>
            <TextBar className="w-32" />
          </div>
          {facts("w-28")}
        </>
      ),
    },
    {
      label: "Boxes",
      width: 30,
      cell: (
        <>
          <div>
            <TextBar className="w-12" />
          </div>
          {facts("w-24")}
        </>
      ),
    },
    {
      label: "Net kg",
      width: 18,
      headClass: "numeric register-col-weight",
      cellClass: "text-right",
      cell: (
        <>
          <TextBar className="w-14" />
          {second("w-32")}
        </>
      ),
    },
    ACTIONS,
  ],
  users: [
    { label: "Name", width: 34, cell: <TextBar className="w-32" /> },
    { label: "Role", width: 14, cell: <TextBar className="w-16" /> },
    { label: "Phone or email", width: 28, cell: <TextBar className="w-28" /> },
    { label: "Status", width: 14, cell: <LoadingBadge /> },
    { label: "Last seen", width: 18, cell: <TextBar className="w-20" /> },
    ACTIONS,
  ],
  lots: [
    {
      label: "",
      width: "3.25rem",
      headClass: "w-10",
      cell: <Checkbox aria-label="Select" disabled />,
    },
    ...LOT_COLUMNS,
    {
      ...ACTIONS,
      width: "12.25rem",
      cell: (
        <div className="register-row-actions jw-row-actions-group">
          <Button
            type="button"
            variant="outline"
            size="xs"
            className="whitespace-nowrap shrink-0"
            disabled
          >
            <Check aria-hidden />
            Mark returned
          </Button>
          <LoadingMoreButton />
        </div>
      ),
    },
  ],
  lotsReadOnly: [...LOT_COLUMNS, ACTIONS],
  lotsReturned: [...LOT_COLUMNS, { ...ACTIONS, width: "12.25rem" }],
};

/**
 * How one masters list paints its rows, read by the loaded page and by every
 * skeleton that stands for it so the two never drift. A list whose records
 * hold no facts (color, quality) paints no Details column on the wide table
 * and no details line on the phone card, so its skeleton kind is
 * `mastersSimple`.
 */
export function masterListRowLayout(
  kind: MasterKind,
  showActions = true,
): {
  /** The phone card carries a details line below the name. */
  hasDetails: boolean;
  /** The skeleton kind whose columns match the list's wide table. */
  skeletonKind: RegisterKind;
} {
  switch (kind) {
    case "company":
      return {
        hasDetails: true,
        skeletonKind: showActions ? "company" : "companyReadOnly",
      };
    case "party":
      return {
        hasDetails: true,
        skeletonKind: showActions ? "party" : "partyReadOnly",
      };
    case "tare_item":
      return {
        hasDetails: true,
        skeletonKind: showActions ? "tareItem" : "tareItemReadOnly",
      };
    case "color":
    case "quality":
      return {
        hasDetails: false,
        skeletonKind: showActions ? "mastersSimple" : "mastersSimpleReadOnly",
      };
  }
}

/** The narrowest a table gets before it scrolls sideways, in rem. */
const TABLE_MIN: Partial<Record<RegisterKind, number>> = {
  company: 43,
  companyReadOnly: 39,
  party: 44,
  partyReadOnly: 40,
  tareItem: 32,
  tareItemReadOnly: 28,
  orders: 42,
  ordersReadOnly: 38,
  workers: 44,
  challan: 42,
  challanDraft: 42,
  recycle: 42,
  users: 42,
  lots: 52,
  lotsReadOnly: 46,
  lotsReturned: 52,
};

/** What a register table wears so its columns follow `RegisterColumns`. */
export function registerTableStyle(kind: RegisterKind): CSSProperties {
  return {
    tableLayout: "fixed",
    minWidth: `calc(${TABLE_MIN[kind] ?? 28}rem * var(--text-scale))`,
  };
}

export function registerColumnCount(kind: RegisterKind): number {
  return COLUMNS[kind].length;
}

/** The column widths of a register, for its loading table and its loaded one. */
export function RegisterColumns({ kind }: { kind: RegisterKind }) {
  const columns = COLUMNS[kind];
  const parts = columns.reduce(
    (sum, { width }) => (typeof width === "number" ? sum + width : sum),
    0,
  );
  return (
    <colgroup>
      {columns.map(({ label, width }) => (
        <col
          key={label}
          style={{
            width:
              typeof width === "number" ? `${(width / parts) * 100}%` : width,
          }}
        />
      ))}
    </colgroup>
  );
}

/**
 * The one control a loaded row's action cell holds, rendered disabled while
 * the rows have not landed: the same three-dot trigger the loaded row shows,
 * so the table column and the card foot hold the width the rows will keep.
 */
export function LoadingMoreButton() {
  return (
    <DotsButton
      place="row"

      className="register-more-button"
      disabled
    />
  );
}

/**
 * The empty block's own box while a list that held nothing last time loads
 * again, so the message lands in the space already kept for it.
 */
export function EmptyLoading() {
  return (
    <Empty
      // Not an answer yet, so nothing that looks for the empty state finds it.
      data-slot="empty-loading"
      className="register-empty"
      aria-hidden
    >
      <EmptyHeader>
        <EmptyMedia variant="icon" />
        <EmptyTitle>
          <TextBar className="w-36" />
        </EmptyTitle>
      </EmptyHeader>
    </Empty>
  );
}

const indexes = (count: number) => Array.from({ length: count }, (_, i) => i);

/**
 * Color recipes load in the same List or Grid presentation as the loaded
 * register, on the loaded record's own classes.
 */
export function ColorRecipeGridSkeleton({
  view = "list",
  label = "Loading color recipes…",
  showActions = true,
}: {
  view?: "list" | "grid";
  label?: string;
  showActions?: boolean;
}) {
  const rows = loadingRows("Color recipes", 6, view === "grid" ? 10 : 8);
  return (
    <div role="status" aria-label={label} className="register-loading">
      <span className="sr-only">{label}</span>
      {rows === 0 ? (
        <EmptyLoading />
      ) : (
        <div aria-hidden className="color-recipe-grid" data-view={view}>
          <div className="color-recipe-grid-row" data-loading={view}>
            {indexes(rows).map((index) => (
              <div key={index} className="color-recipe-tile" data-static="true">
                <div className="color-recipe-tile-swatch-frame">
                  <span className="color-recipe-tile-swatch-empty" />
                </div>
                <div className="color-recipe-tile-body">
                  <div className="color-recipe-tile-head">
                    <div className="color-recipe-tile-title">
                      <span className="color-recipe-tile-denier">
                        <TextBar className="w-12" />
                      </span>
                      <span className="color-recipe-tile-color">
                        <TextBar className="w-24" />
                      </span>
                    </div>
                    <div className="color-recipe-tile-actions">
                      {showActions && <LoadingMoreButton />}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const cardTitle = (width: string) => (
  <p className="receipt-title">
    <TextBar className={width} />
  </p>
);

/** One figure, with the line under it only where every card has one. */
const cardCones = (
  <div className="receipt-weight">
    <span className="receipt-weight-value">
      <TextBar className="w-16" />
    </span>
  </div>
);

const cardWeight = (
  <div className="receipt-weight">
    <span className="receipt-weight-value">
      <TextBar className="w-14" />
    </span>
    <p className="receipt-weight-stock">
      <TextBar className="w-10" />
    </p>
  </div>
);

/** One phone card of each register, on the loaded card's own parts. */
function LoadingCard({ kind }: { kind: RegisterKind }) {
  switch (kind) {
    case "company":
    case "companyReadOnly":
    case "party":
    case "partyReadOnly":
    case "tareItem":
    case "tareItemReadOnly":
    case "mastersSimple":
    case "mastersSimpleReadOnly": {
      const hasDetails =
        kind !== "mastersSimple" && kind !== "mastersSimpleReadOnly";
      const showActions =
        kind === "company" ||
        kind === "party" ||
        kind === "tareItem" ||
        kind === "mastersSimple";
      const info = hasDetails && (
        <p className="receipt-details">
          <TextBar className="w-2/3" />
        </p>
      );
      return (
        <div className="receipt-card-head">
          <div className="receipt-card-head-text">
            {cardTitle("w-40")}
            {info}
          </div>
          {showActions && (
            <div className="receipt-card-head-actions">
              <LoadingMoreButton />
            </div>
          )}
        </div>
      );
    }
    case "lots":
    case "lotsReadOnly":
    case "lotsReturned": {
      const selectable = kind === "lots";
      return (
        <>
          <RegisterCardHeader quantity={cardCones}>
            <div className="flex items-start gap-(--space-2)">
              {selectable && <Checkbox aria-label="Select" disabled />}
              {cardTitle("w-36")}
            </div>
          </RegisterCardHeader>
          {facts("w-11/12")}
          <RegisterCardActions status={<span aria-hidden />}>
            {selectable && (
              <Button type="button" variant="outline" size="sm" disabled>
                Mark returned
              </Button>
            )}
            <LoadingMoreButton />
          </RegisterCardActions>
        </>
      );
    }
    case "workers":
      return (
        <>
          <RegisterCardHeader quantity={cardWeight}>
            {cardTitle("w-32")}
          </RegisterCardHeader>
          {facts("w-3/4")}
        </>
      );
    case "orders":
    case "ordersReadOnly":
      return (
        <>
          <RegisterCardHeader quantity={cardCones}>
            {cardTitle("w-40")}
          </RegisterCardHeader>
          {facts("w-3/4")}
          {kind === "orders" && (
            <RegisterCardActions>
              <LoadingMoreButton />
            </RegisterCardActions>
          )}
        </>
      );
    case "challan":
    case "challanDraft":
      return (
        <>
          <RegisterCardHeader quantity={cardWeight}>
            {cardTitle("w-44")}
          </RegisterCardHeader>
          {facts("w-11/12")}
          <RegisterCardActions>
            <LoadingMoreButton />
          </RegisterCardActions>
        </>
      );
    case "recycle":
      return (
        <>
          <RegisterCardHeader>{cardTitle("w-40")}</RegisterCardHeader>
          {facts("w-11/12")}
          <RegisterCardActions
            status={
              <span className="text-(length:--text-meta)">
                <TextBar className="w-32" />
              </span>
            }
          >
            <LoadingMoreButton />
          </RegisterCardActions>
        </>
      );
    case "users":
      return (
        <>
          <RegisterCardHeader>{cardTitle("w-32")}</RegisterCardHeader>
          {facts("w-3/4")}
          <RegisterCardActions status={<LoadingBadge />}>
            <LoadingMoreButton />
          </RegisterCardActions>
        </>
      );
  }
}

/**
 * A register's rows while they load, on the loaded table's columns or the
 * loaded phone card. Route and data loading share it, so one frame stands from
 * the first paint until the rows land.
 */
export function RegisterRowsSkeleton({
  kind,
  list,
  label = "Loading records…",
}: {
  kind: RegisterKind;
  /** The register's title: it finds how many rows the list held last time. */
  list: string;
  label?: string;
}) {
  const phone = useFormFactor();
  const columns = COLUMNS[kind];
  const rows = loadingRows(list);
  const heights = loadedRowHeights(list, phone);
  return (
    <div role="status" aria-label={label} className="register-loading">
      <span className="sr-only">{label}</span>
      {rows === 0 ? (
        <EmptyLoading />
      ) : phone ? (
        <div aria-hidden>
          {indexes(rows).map((row) => (
            <div
              key={row}
              className="receipt-card register-loading-card"
              style={{ minHeight: heights[row] }}
            >
              <LoadingCard kind={kind} />
            </div>
          ))}
        </div>
      ) : (
        <div className="register-table-scroll" aria-hidden>
          <table className="data-table" style={registerTableStyle(kind)}>
            <RegisterColumns kind={kind} />
            <thead>
              <tr>
                {columns.map((column) => (
                  <th
                    key={column.label}
                    scope="col"
                    className={column.headClass}
                  >
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {indexes(rows).map((row) => (
                <tr key={row} style={{ height: heights[row] }}>
                  {columns.map((column) => (
                    <td
                      key={column.label}
                      className={column.cellClass}
                      data-actions={
                        column.label === ACTIONS.label ? "" : undefined
                      }
                    >
                      {column.cell}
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
