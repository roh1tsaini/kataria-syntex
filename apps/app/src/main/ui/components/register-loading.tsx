import { useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Check, Ellipsis } from "lucide-react";
import type { MasterKind } from "@kataria-syntex/shared/master-kinds";
import { Button } from "@/ui/components/ui/button";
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
import { loadedColumnWidths, loadingRows } from "@/ui/lib/loaded-shape";
import "@/ui/styles/color-recipes.css";
import "@/ui/styles/masters.css";

export type RegisterKind =
  | "masters"
  | "mastersSimple"
  | "recycle"
  | "challan"
  | "users"
  | "lots"
  | "lotsReadOnly";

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
    cell: (
      <>
        <TextBar className="w-40" />
        {second("w-28")}
      </>
    ),
  },
  { label: "Job worker", cell: <TextBar className="w-28" /> },
  {
    label: "Party / Order",
    cell: (
      <div className="text-(length:--text-dense)">
        <TextBar className="w-36" />
      </div>
    ),
  },
  {
    label: "Sent vs back",
    cell: (
      <>
        <TextBar className="w-28" />
        {second("w-24")}
      </>
    ),
  },
  {
    label: "Date",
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
const COLUMNS: Record<RegisterKind, readonly LoadingColumn[]> = {
  masters: [
    { label: "Name", cell: <TextBar className="w-40" /> },
    {
      label: "Details",
      cellClass: "text-(length:--text-dense)",
      cell: <TextBar className="w-72" />,
    },
    ACTIONS,
  ],
  mastersSimple: [
    { label: "Name", cell: <TextBar className="w-40" /> },
    ACTIONS,
  ],
  recycle: [
    {
      label: "Record",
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
      headClass: "w-36",
      cellClass: "text-(length:--text-dense)",
      cell: <TextBar className="w-20" />,
    },
    {
      label: "Listed until",
      headClass: "w-40",
      cellClass: "text-(length:--text-dense)",
      cell: <TextBar className="w-20" />,
    },
    ACTIONS,
  ],
  challan: [
    { label: "Challan / Party", cell: <TextBar className="w-44" /> },
    {
      label: "Type / Date",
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
      label: "Items / Counts",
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
    { label: "Name", cell: <TextBar className="w-32" /> },
    { label: "Role", cell: <TextBar className="w-16" /> },
    { label: "Phone or email", cell: <TextBar className="w-28" /> },
    { label: "Status", cell: <LoadingBadge /> },
    { label: "Last seen", cell: <TextBar className="w-20" /> },
    ACTIONS,
  ],
  lots: [
    {
      label: "",
      headClass: "w-10",
      cell: <Checkbox aria-label="Select" disabled />,
    },
    ...LOT_COLUMNS,
    {
      ...ACTIONS,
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
};

/** Every kind, for the reverse lookup below. */
const REGISTER_KINDS = Object.keys(COLUMNS) as RegisterKind[];

/**
 * How one masters list paints its rows, read by the loaded page and by every
 * skeleton that stands for it so the two never drift. A list whose records
 * hold no facts (color, quality) paints no Details column on the wide table
 * and no details line on the phone card, so its skeleton kind is
 * `mastersSimple`.
 */
export function masterListRowLayout(kind: MasterKind): {
  /** The wide table keeps a Details column and the phone card a details line. */
  hasDetails: boolean;
  /** The skeleton kind whose columns match the list's wide table. */
  skeletonKind: RegisterKind;
} {
  const hasDetails = kind !== "color" && kind !== "quality";
  return {
    hasDetails,
    skeletonKind: hasDetails ? "masters" : "mastersSimple",
  };
}

/** The register a loaded table's own column labels name, or null. */
export function registerKindForColumns(
  labels: readonly string[],
): RegisterKind | null {
  const key = labels.join("\u0000");
  for (const kind of REGISTER_KINDS) {
    if (COLUMNS[kind].map(({ label }) => label).join("\u0000") === key)
      return kind;
  }
  return null;
}

/**
 * The one control a loaded row's action cell holds, rendered disabled while
 * the rows have not landed: the same three-dot trigger the loaded row shows,
 * so the table column and the card foot hold the width the rows will keep.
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
}: {
  view?: "list" | "grid";
  label?: string;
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
                    <LoadingMoreButton />
                  </div>
                </div>
                <p className="color-recipe-tile-note">
                  <TextBar className="w-4/5" />
                </p>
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
    case "masters":
    case "mastersSimple": {
      const info = kind === "masters" && (
        <p className="master-card-info">
          <TextBar className="w-2/3" />
        </p>
      );
      return (
        <div className="receipt-card-head">
          <div className="receipt-card-head-text">
            {cardTitle("w-40")}
            {info}
          </div>
          <div className="receipt-card-head-actions">
            <LoadingMoreButton />
          </div>
        </div>
      );
    }
    case "lots":
    case "lotsReadOnly":
      return (
        <>
          <RegisterCardHeader quantity={cardWeight}>
            <div className="flex items-start gap-(--space-2)">
              {kind === "lots" && <Checkbox aria-label="Select" disabled />}
              {cardTitle("w-36")}
            </div>
          </RegisterCardHeader>
          {facts("w-11/12")}
          <RegisterCardActions status={<span aria-hidden />}>
            {kind === "lots" && (
              <Button type="button" variant="outline" size="sm" disabled>
                Mark returned
              </Button>
            )}
            <LoadingMoreButton />
          </RegisterCardActions>
        </>
      );
    case "challan":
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
  const tableScrollRef = useRef<HTMLDivElement>(null);
  // A table that has painted its rows once keeps the widths those rows gave
  // its columns, so its next loading frame holds them. The read happens in
  // this layout pass, never on a scroll path.
  const [columnWidths, setColumnWidths] = useState<readonly number[] | null>(
    null,
  );
  useLayoutEffect(() => {
    const scroller = tableScrollRef.current;
    if (!scroller) return;
    setColumnWidths(
      loadedColumnWidths(
        kind,
        Math.round(scroller.getBoundingClientRect().width),
      ),
    );
  }, [kind, phone]);
  return (
    <div role="status" aria-label={label} className="register-loading">
      <span className="sr-only">{label}</span>
      {rows === 0 ? (
        <EmptyLoading />
      ) : phone ? (
        <div aria-hidden>
          {indexes(rows).map((row) => (
            <div key={row} className="receipt-card register-loading-card">
              <LoadingCard kind={kind} />
            </div>
          ))}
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
                <tr key={row}>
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
