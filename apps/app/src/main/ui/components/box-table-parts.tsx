import type { ReactNode, Ref } from "react";
import { cn } from "@/ui/lib/cn";
import "@/ui/styles/job-work.css";
import "./box-rows.css";

export type BoxColumn = { label: string; numeric?: boolean };

/** One lot detail and how many of the table's columns it stands over. Without a
 *  span it takes every column that is left, so the last detail ends with them. */
export type LotCell = { key: string; span?: number; content: ReactNode };

/** A detail that is only read: its name above it, like a field's label. */
export function LotFact({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="br-lot-fact">
      <span className="br-lot-label">{label}</span>{" "}
      <span className="br-lot-value">{children}</span>
    </div>
  );
}

/**
 * What opens every lot of a box table: its own details on the table's columns,
 * then the headings of the boxes right above them. Each lot carries its
 * headings, so no heading ever stands over another kind of field.
 */
export function LotHead({
  columns,
  cells,
  note,
  end,
}: {
  columns: readonly BoxColumn[];
  cells: readonly LotCell[];
  /** Order links and badges, on their own line under the details. */
  note?: ReactNode;
  /** The buttons column, on a table that has one. */
  end?: { content?: ReactNode };
}) {
  const used = cells.reduce((sum, cell) => sum + (cell.span ?? 0), 0);
  const width = columns.length + (end ? 1 : 0);
  return (
    <>
      <tr className="entry-row-sub br-lot-row">
        {cells.map((cell) => (
          <td key={cell.key} colSpan={cell.span ?? columns.length - used}>
            {cell.content}
          </td>
        ))}
        {end && <td className="entry-cell-actions">{end.content}</td>}
      </tr>
      {note && (
        <tr className="entry-row-sub br-lot-row br-lot-note-row">
          <td colSpan={width}>
            <div className="br-meta">{note}</div>
          </td>
        </tr>
      )}
      <tr className="br-head-row">
        {columns.map((column) => (
          <th
            key={column.label}
            scope="col"
            className={column.numeric ? "entry-th-num" : undefined}
          >
            {column.label}
          </th>
        ))}
        {end && (
          <th scope="col" className="entry-th-actions">
            <span className="sr-only">Actions</span>
          </th>
        )}
      </tr>
    </>
  );
}

/** Box or bag, number, cones, gross, packing tare, any tare total, and net. */
export function boxColumns(hasTareItems: boolean): BoxColumn[] {
  return [
    { label: "Box / Bag" },
    { label: "Number" },
    { label: "Cones", numeric: true },
    { label: "Gross kg", numeric: true },
    { label: "Packing tare", numeric: true },
    ...(hasTareItems ? [{ label: "Total tare", numeric: true }] : []),
    { label: "Net kg", numeric: true },
  ];
}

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

/** One lot being filled in. Every lot's card has the same fixed columns. */
export function LotTable({
  label,
  hasTareItems,
  frameRef,
  frameProps,
  children,
}: {
  label?: string;
  hasTareItems: boolean;
  frameRef?: Ref<HTMLDivElement>;
  frameProps?: { className?: string; [attribute: `data-${string}`]: string };
  children: ReactNode;
}) {
  const { className, ...attributes } = frameProps ?? {};
  return (
    <div
      {...attributes}
      ref={frameRef}
      role="group"
      aria-label={label}
      className={cn("entry-table-frame", className)}
    >
      <div className="entry-table-wrap">
        <table className="entry-table br-table">
          <colgroup>
            {boxColumns(hasTareItems).map((column, index) => (
              <col
                key={column.label}
                className={index === 0 ? "br-col-pack" : undefined}
              />
            ))}
            <col className="br-col-actions" />
          </colgroup>
          <tbody>{children}</tbody>
        </table>
      </div>
    </div>
  );
}

/** One saved lot, read only. Shares the record-card frame on phone and PC. */
export function SavedLotTable({
  label,
  header,
  head,
  children,
}: {
  label?: string;
  /** Compact lot heading line rendered inside the card frame on phone. */
  header?: ReactNode;
  /** Optional `<thead>` rows when the lot heading is already outside the table. */
  head?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="entry-table-frame br-saved-frame">
      {header}
      <div className="entry-table-wrap br-saved-wrap">
        <table className="entry-table br-saved-table" aria-label={label}>
          {head && <thead>{head}</thead>}
          <tbody>{children}</tbody>
        </table>
      </div>
    </div>
  );
}

/** A typed lot number needs one column, and the color takes the rest. */
export const TYPED_LOT_SPANS = { lot: 1, denier: 2 } as const;
/** An order's lot is picked from a list, which needs more room. */
export const ORDER_LOT_SPANS = { lot: 2, denier: 2 } as const;
