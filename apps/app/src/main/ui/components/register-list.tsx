import { memo, useRef, type ReactNode } from "react";
import { RegisterTable } from "./register-card";
import {
  RegisterVirtualSpacer,
  RegisterWindowRows,
  TABLE_ROW_ESTIMATE,
  useRegisterWindow,
} from "./register-controls";
import {
  RegisterColumns,
  registerColumnCount,
  registerTableStyle,
  type RegisterKind,
} from "./register-loading";

type Row = { id: string };

type ListProps<T extends Row> = {
  rows: readonly T[];
  /** Changes with the criteria, so a new list starts at its first row. */
  windowKey: string;
  /** The name its loading frame goes by, to remember its rows' heights. */
  list: string;
  /** One row's content. Keep it stable: rows render again when it changes. */
  render: (row: T) => ReactNode;
  footer?: ReactNode;
};

/** Scrolling moves the window around a row without rendering the row again. */
const RowContent = memo(function RowContent({
  row,
  render,
}: {
  row: Row;
  render: (row: never) => ReactNode;
}) {
  return render(row as never);
});

/** The phone's list of cards, of which only the ones near the screen mount. */
function CardList<T extends Row>({
  rows,
  windowKey,
  list,
  render,
  footer,
  estimate,
  label,
}: ListProps<T> & { estimate: number; label?: string }) {
  const listRef = useRef<HTMLUListElement>(null);
  const cards = useRegisterWindow(rows, listRef, estimate, {
    windowKey,
    list,
  });
  return (
    <>
      <ul
        ref={listRef}
        aria-label={label}
        className="receipt-cards register-virtual-list"
        style={{ height: cards.getTotalSize() }}
      >
        {cards.getVirtualItems().map(({ index, start }) => {
          const row = rows[index];
          if (!row) return null;
          return (
            <li
              key={row.id}
              data-index={index}
              data-last={index === rows.length - 1 ? "" : undefined}
              ref={cards.measureElement}
              className="receipt-card"
              style={{ transform: `translateY(${start}px)` }}
            >
              <RowContent row={row} render={render} />
            </li>
          );
        })}
      </ul>
      {footer}
    </>
  );
}

/** The PC's table. `head` holds the heading cells, `render` one row's cells. */
function TableList<T extends Row>({
  rows,
  windowKey,
  list,
  render,
  footer,
  kind,
  label,
  head,
}: ListProps<T> & { kind: RegisterKind; label: string; head: ReactNode }) {
  const listRef = useRef<HTMLTableSectionElement>(null);
  const table = useRegisterWindow(rows, listRef, TABLE_ROW_ESTIMATE, {
    windowKey,
    list,
  });
  const items = table.getVirtualItems();
  const colSpan = registerColumnCount(kind);
  return (
    <RegisterTable label={label} criteriaKey={windowKey} footer={footer}>
      <table className="data-table" style={registerTableStyle(kind)}>
        <RegisterColumns kind={kind} />
        <thead>
          <tr>{head}</tr>
        </thead>
        <tbody ref={listRef}>
          <RegisterWindowRows
            items={items}
            colSpan={colSpan}
            renderRow={({ index }) => {
              const row = rows[index];
              if (!row) return null;
              return (
                <tr
                  key={row.id}
                  data-index={index}
                  data-opens-record=""
                  data-last={index === rows.length - 1 ? "" : undefined}
                  ref={table.measureElement}
                >
                  <RowContent row={row} render={render} />
                </tr>
              );
            }}
          />
          <RegisterVirtualSpacer
            height={table.getTotalSize() - (items.at(-1)?.end ?? 0)}
            colSpan={colSpan}
          />
        </tbody>
      </table>
    </RegisterTable>
  );
}

export const RegisterCardList = memo(CardList) as typeof CardList;
export const RegisterTableList = memo(TableList) as typeof TableList;
