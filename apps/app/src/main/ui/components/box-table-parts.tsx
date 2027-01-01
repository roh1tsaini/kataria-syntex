import type { FocusEventHandler, ReactNode, Ref } from "react";
import { PencilLine, Plus } from "lucide-react";
import { cn } from "@/ui/lib/cn";
import { Button } from "./ui/button";
import "@/ui/styles/job-work.css";
import "./box-rows.css";

export type BoxColumn = {
  label: string;
  numeric?: boolean;
  /** A width of its own; the other columns share what is left. */
  size?: "serial" | "pack" | "denier" | "cones" | "weight" | "worker";
};

/** Counts the rows of the whole challan, on screen only. */
export const SERIAL_COLUMN: BoxColumn = { label: "Sr.", size: "serial" };

/** What a lot is, on one line: its number, then its denier and color. */
export function LotLine({
  lot,
  denier,
  color,
  edit,
}: {
  /** "Lot 12", or the list an order's lot is picked from. */
  lot: ReactNode;
  denier: ReactNode;
  color: ReactNode;
  /** Left out where nothing can be changed. */
  edit?: { label: string; disabled?: boolean; onClick?: () => void };
}) {
  return (
    <div className="lot-line" data-editable={edit ? "" : undefined}>
      {lot && <span className="lot-line-lot">{lot}</span>}{" "}
      {denier && <span className="lot-line-yarn">{denier}</span>}{" "}
      {color && <span className="lot-line-yarn">{color}</span>}
      {edit && (
        // Its press area is the whole line; see box-rows.css.
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          shape="circle"
          className="lot-line-edit"
          aria-label={edit.label}
          disabled={edit.disabled}
          onClick={edit.onClick}
        >
          <PencilLine aria-hidden />
        </Button>
      )}
    </div>
  );
}

/** The serial, box or bag, its number, cones, gross, packing tare, any tare total, and net. */
export function boxColumns(hasTareItems: boolean): BoxColumn[] {
  return [
    SERIAL_COLUMN,
    { label: "Box / Bag", size: "pack" },
    { label: "Box number" },
    { label: "Cones", numeric: true },
    { label: "Gross kg", numeric: true },
    { label: "Packing tare", numeric: true },
    ...(hasTareItems ? [{ label: "Total tare", numeric: true }] : []),
    { label: "Net kg", numeric: true },
  ];
}

/** One order in each row of the order form. */
export const ORDER_COLUMNS: readonly BoxColumn[] = [
  SERIAL_COLUMN,
  { label: "Denier / quality", size: "denier" },
  { label: "Color" },
  { label: "Cones", numeric: true, size: "cones" },
  { label: "Rough weight", numeric: true, size: "weight" },
  { label: "Job worker", size: "worker" },
];

/** Every lot of a challan: one card each, with clear space between them. */
export function LotCards({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="br-lots" role="group" aria-label={label}>
      {children}
    </div>
  );
}

/**
 * One lot's card: what the lot is, then the table of its boxes under a shaded
 * heading. Lots being filled in and saved ones share it. The lot stands outside
 * the table, so it follows none of its columns and never scrolls sideways.
 */
export function LotTable({
  label,
  columns,
  editable = false,
  header,
  foot,
  frameRef,
  frameProps,
  children,
}: {
  label?: string;
  columns: readonly BoxColumn[];
  /** Rows are typed in and can be removed, on the same columns in every card. */
  editable?: boolean;
  header?: ReactNode;
  foot?: ReactNode;
  frameRef?: Ref<HTMLDivElement>;
  frameProps?: {
    className?: string;
    onFocus?: FocusEventHandler<HTMLElement>;
    [attribute: `data-${string}`]: string;
  };
  children: ReactNode;
}) {
  const { className, ...attributes } = frameProps ?? {};
  return (
    <div
      {...attributes}
      ref={frameRef}
      role={editable ? "group" : undefined}
      aria-label={editable ? label : undefined}
      className={cn("br-frame", className)}
    >
      {header && <div className="br-lot-bar">{header}</div>}
      <div className="entry-table-frame">
        <div className="entry-table-wrap">
          <table
            className={cn(
              "entry-table",
              editable ? "br-table" : "br-saved-table",
            )}
            aria-label={editable ? undefined : label}
            data-tare={
              columns.some((column) => column.label === "Total tare")
                ? ""
                : undefined
            }
          >
            <colgroup>
              {columns.map((column) => (
                <col
                  key={column.label}
                  className={column.size && `br-col-${column.size}`}
                />
              ))}
              {editable && <col className="br-col-actions" />}
            </colgroup>
            <thead>
              <tr>
                {columns.map((column) => (
                  <th
                    key={column.label}
                    scope="col"
                    className={column.numeric ? "entry-th-num" : undefined}
                  >
                    {column.label}
                  </th>
                ))}
                {editable && (
                  <th scope="col" className="entry-th-actions">
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>{children}</tbody>
          </table>
        </div>
      </div>
      {foot && <div className="br-foot">{foot}</div>}
    </div>
  );
}

/** Adds a line at the foot of a table. Its plus stands on the first column. */
export function AddRowButton({
  label,
  invalid,
  disabled,
  onClick,
}: {
  /** Tells one lot's button from another's. */
  label?: string;
  invalid?: boolean;
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <Button
      type="button"
      variant="link"
      size="sm"
      className="br-add"
      aria-label={label ? `Add row, ${label}` : undefined}
      aria-invalid={invalid || undefined}
      disabled={disabled}
      onClick={onClick}
    >
      <Plus aria-hidden />
      Add row
    </Button>
  );
}
