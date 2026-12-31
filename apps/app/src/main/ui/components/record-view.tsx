import { useId, type Key, type ReactNode } from "react";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { cn } from "@/ui/lib/cn";
import "./record-view.css";

/**
 * How a saved record reads, the same for every kind: its facts in straight
 * columns, its figures in one row, then one table for each list it holds. The
 * window's title already names the record, so nothing here repeats it.
 */

export type RecordFact = {
  label: string;
  /** Leave a fact out of the list when it has no value. */
  value: ReactNode;
  /** Takes the whole row: an address, a note, printed terms. */
  wide?: boolean;
  /** Long unbroken text, such as an email: the whole row on a phone. */
  long?: boolean;
};

export function RecordFacts({ facts }: { facts: readonly RecordFact[] }) {
  if (!facts.length) return null;
  return (
    <dl className="record-card record-facts">
      {facts.map((fact) => (
        <div
          key={fact.label}
          data-wide={fact.wide || undefined}
          data-long={fact.long || undefined}
        >
          <dt>{fact.label}</dt>
          <dd>{fact.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export type RecordFigure = {
  label: string;
  value: ReactNode;
  unit?: string;
  /** A second measure of the same thing, such as the weight under the cones. */
  sub?: ReactNode;
  tone?: "danger" | "muted";
};

/** The numbers that matter, each under its own label on one shared line. */
export function RecordFigures({
  label,
  figures,
}: {
  label: string;
  figures: readonly RecordFigure[];
}) {
  return (
    <dl className="record-card record-figures" aria-label={label}>
      {figures.map((figure) => (
        <div key={figure.label} data-tone={figure.tone}>
          <dt>{figure.label}</dt>
          <dd>
            <span className="record-figure-value">
              {figure.value}
              {figure.unit && (
                <span className="record-figure-unit"> {figure.unit}</span>
              )}
            </span>
            {figure.sub && (
              <span className="record-figure-sub">{figure.sub}</span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function RecordSection({
  title,
  aside,
  children,
}: {
  title: string;
  /** One short fact or button at the end of the heading's line. */
  aside?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="record-section" aria-labelledby={id}>
      <div className="record-section-head">
        <h2 id={id} className="section-title">
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export type RecordColumn<Row> = {
  key: string;
  label: string;
  /** Keep the column label for screen readers only (e.g. row actions). */
  srOnlyLabel?: boolean;
  cell: (row: Row) => ReactNode;
  /** Numbers stand at the end of their column, under their heading. */
  numeric?: boolean;
  /**
   * Where the cell goes on a phone, which has no room for columns: the name at
   * the start of the first line, the figure at its end, the line below, or
   * row actions at the bottom end.
   */
  phone?: "lead" | "tail" | "meta" | "actions" | "hide";
  /** Follows the number on a phone, where no heading names it: `70 cones`. */
  phoneUnit?: string;
  className?: string;
};

/** Words such as "Not counted" already stand on their own. */
function withUnit<Row>(column: RecordColumn<Row>, cell: ReactNode): ReactNode {
  if (!column.phoneUnit || cell === "" || cell === null || cell === undefined)
    return cell;
  return (
    <>
      {cell} {column.phoneUnit}
    </>
  );
}

/** One list inside a record: a table on a PC, two-line rows on a phone. */
export function RecordTable<Row>({
  label,
  columns,
  rows,
  rowKey,
  empty,
  foot,
}: {
  label: string;
  columns: readonly RecordColumn<Row>[];
  rows: readonly Row[];
  rowKey: (row: Row) => Key;
  /** Said in place of the table when the record has none. */
  empty?: string;
  /** Totals, one cell for each column that has one. */
  foot?: Readonly<Record<string, ReactNode>>;
}) {
  const phone = useFormFactor();
  if (!rows.length)
    return empty ? <p className="record-empty">{empty}</p> : null;
  if (phone) {
    const at = (place: RecordColumn<Row>["phone"]) =>
      columns.filter((column) => (column.phone ?? "meta") === place);
    return (
      <ul className="record-card record-rows" aria-label={label}>
        {rows.map((row) => {
          const meta = at("meta").flatMap((column) => {
            const cell = column.cell(row);
            return cell === null || cell === undefined || cell === ""
              ? []
              : [{ column, cell }];
          });
          const actions = at("actions").flatMap((column) => {
            const cell = column.cell(row);
            return cell === null || cell === undefined || cell === ""
              ? []
              : [{ column, cell }];
          });
          return (
            <li key={rowKey(row)}>
              <span className="record-row-lead">
                {at("lead").map((column) => (
                  <span key={column.key}>{column.cell(row)}</span>
                ))}
              </span>
              <span className="record-row-tail">
                {at("tail").map((column) => (
                  <span key={column.key}>
                    {withUnit(column, column.cell(row))}
                  </span>
                ))}
              </span>
              {meta.length > 0 && (
                <span className="record-row-meta">
                  {meta.map(({ column, cell }) => (
                    <span key={column.key}>
                      {column.numeric && !column.phoneUnit && (
                        <span className="record-row-label">
                          {column.label}{" "}
                        </span>
                      )}
                      {withUnit(column, cell)}
                    </span>
                  ))}
                </span>
              )}
              {actions.length > 0 && (
                <span className="record-row-actions">
                  {actions.map(({ column, cell }) => (
                    <span key={column.key}>{cell}</span>
                  ))}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    <div className="record-card record-table-frame">
      <table className="record-table" aria-label={label}>
        {/* A lone column says nothing its section heading does not. */}
        <thead
          className={cn(
            columns.every((column) => column.srOnlyLabel) && "sr-only",
          )}
        >
          <tr>
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={cn(column.className)}
                data-numeric={column.numeric || undefined}
              >
                {column.srOnlyLabel ? (
                  <span className="sr-only">{column.label}</span>
                ) : (
                  column.label
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)}>
              {columns.map((column) => {
                const cell = column.cell(row);
                const blank =
                  cell === null || cell === undefined || cell === "";
                return (
                  <td
                    key={column.key}
                    className={cn(column.className)}
                    data-numeric={column.numeric || undefined}
                    data-blank={blank || undefined}
                  >
                    {blank ? "-" : cell}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
        {foot && (
          <tfoot>
            <tr>
              {columns.map((column) => (
                <td
                  key={column.key}
                  className={cn(column.className)}
                  data-numeric={column.numeric || undefined}
                >
                  {foot[column.key]}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
