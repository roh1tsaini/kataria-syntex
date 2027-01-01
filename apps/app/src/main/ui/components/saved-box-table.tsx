import type { ReactNode } from "react";
import type { PackType } from "@kataria-syntex/shared/challan-core";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { MutedValue } from "./detail-values";
import {
  LotCards,
  LotFact,
  LotHead,
  SavedLotTable,
  type BoxColumn,
  type LotCell,
} from "./box-table-parts";

export type SavedBoxColumnFlags = {
  box: boolean;
  bags: boolean;
  cones: boolean;
  gross: boolean;
  tare: boolean;
  net: boolean;
};

/** The columns of a saved challan before its boxes are known. */
const USUAL_COLUMNS: SavedBoxColumnFlags = {
  box: true,
  bags: false,
  cones: true,
  gross: true,
  tare: true,
  net: true,
};

export function savedBoxColumns(flags = USUAL_COLUMNS): BoxColumn[] {
  const columns: BoxColumn[] = [];
  if (flags.box) columns.push({ label: "Box" });
  if (flags.bags) columns.push({ label: "Bags", numeric: true });
  if (flags.cones) columns.push({ label: "Cones", numeric: true });
  if (flags.gross) columns.push({ label: "Gross (kg)", numeric: true });
  if (flags.tare) columns.push({ label: "Tare (kg)", numeric: true });
  if (flags.net) columns.push({ label: "Net (kg)", numeric: true });
  if (!columns.length) columns.push({ label: "Box" });
  return columns;
}

export type SavedBoxGroup = {
  key: string;
  lotNo: string;
  denier: string;
  color: string;
  /** Order link (and badge), shown when lots do not all share one order. */
  order?: ReactNode;
  boxes: readonly {
    key: string;
    boxNo: string;
    packType: PackType;
    bags?: string;
    cones: string;
    gross: ReactNode;
    tare: ReactNode;
    net: ReactNode;
  }[];
};

const isBlank = (value: ReactNode) =>
  value === "" || value === null || value === undefined;

const orDash = (value: ReactNode) =>
  isBlank(value) ? <MutedValue>-</MutedValue> : value;

export function savedBoxColumnFlags(
  groups: readonly SavedBoxGroup[],
): SavedBoxColumnFlags {
  const has = (pick: (box: SavedBoxGroup["boxes"][number]) => ReactNode) =>
    groups.some((group) => group.boxes.some((box) => !isBlank(pick(box))));
  return {
    box: has((box) => box.boxNo),
    bags: has((box) => box.bags),
    cones: has((box) => box.cones),
    gross: has((box) => box.gross),
    tare: has((box) => box.tare),
    net: has((box) => box.net),
  };
}

function lotHeaderCells(
  group: SavedBoxGroup,
  columnCount: number,
  showOrder: boolean,
): { cells: LotCell[]; note?: ReactNode } {
  const items = [
    {
      key: "lot",
      content: <LotFact label="Lot">{orDash(group.lotNo)}</LotFact>,
    },
    {
      key: "denier",
      content: <LotFact label="Denier">{orDash(group.denier)}</LotFact>,
    },
    {
      key: "color",
      content: <LotFact label="Color">{orDash(group.color)}</LotFact>,
    },
  ];
  // The order stands beside them when there is a column for it, else below.
  const order = showOrder ? group.order : undefined;
  const inline = Boolean(order) && columnCount > items.length;
  if (inline)
    items.push({
      key: "order",
      content: <LotFact label="Order">{order}</LotFact>,
    });
  const note = inline ? undefined : order;

  const spare = columnCount - items.length;
  if (spare < 0)
    return {
      cells: [
        {
          key: "summary",
          span: columnCount,
          content: (
            <div className="br-saved-lot-inline">
              {items.map((item) => (
                <div key={item.key}>{item.content}</div>
              ))}
            </div>
          ),
        },
      ],
      note,
    };

  const denierSpan = inline ? Math.max(1, spare) : Math.min(2, 1 + spare);
  return {
    cells: items.map((item, index) => ({
      ...item,
      // The last detail takes the columns that are left.
      span:
        index === items.length - 1
          ? undefined
          : item.key === "denier"
            ? denierSpan
            : 1,
    })),
    note,
  };
}

function phoneLotTitle(group: SavedBoxGroup): string {
  const { lotNo, denier, color } = group;
  return [lotNo.trim() && `Lot ${lotNo.trim()}`, denier.trim(), color.trim()]
    .filter(Boolean)
    .join(" · ");
}

/**
 * Every saved box of a challan or job work record, grouped by lot inside one
 * card per lot on both wide and phone layouts. Columns empty for the whole
 * record are hidden, and units live in the column headings.
 */
export function SavedBoxTable({
  label,
  groups,
  showOrder = false,
  hideLotHead = false,
  columnFlags,
}: {
  label: string;
  groups: readonly SavedBoxGroup[];
  showOrder?: boolean;
  hideLotHead?: boolean;
  /** Override computed visibility so multiple tables of one record share columns. */
  columnFlags?: SavedBoxColumnFlags;
}) {
  const phone = useFormFactor();
  const flags = columnFlags ?? savedBoxColumnFlags(groups);
  const columns = savedBoxColumns(flags);
  const showBoxCol = columns[0]?.label === "Box";

  const headRow = (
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
    </tr>
  );

  return (
    <LotCards label={label}>
      {groups.map((group) => {
        const useInlineHead = hideLotHead || phone;
        const phoneTitle = phone && !hideLotHead ? phoneLotTitle(group) : "";
        const lotMeta =
          !hideLotHead && !phone
            ? lotHeaderCells(group, columns.length, showOrder)
            : null;
        return (
          <SavedLotTable
            key={group.key}
            label={hideLotHead ? label : phoneTitle || label}
            header={
              phone &&
              !hideLotHead &&
              (phoneTitle || (showOrder && group.order)) ? (
                <div className="br-saved-lot-bar">
                  {phoneTitle && (
                    <span className="br-saved-lot-title">{phoneTitle}</span>
                  )}
                  {showOrder && group.order && (
                    <span className="br-saved-lot-order">{group.order}</span>
                  )}
                </div>
              ) : undefined
            }
            head={useInlineHead ? headRow : undefined}
          >
            {lotMeta && (
              <LotHead
                columns={columns}
                cells={lotMeta.cells}
                note={lotMeta.note}
              />
            )}
            {group.boxes.map((box) => (
              <tr key={box.key}>
                {showBoxCol && (
                  <td>
                    {box.boxNo && box.packType === "bag"
                      ? `Bag ${box.boxNo}`
                      : orDash(box.boxNo)}
                  </td>
                )}
                {flags.bags && <td className="br-num">{orDash(box.bags)}</td>}
                {flags.cones && <td className="br-num">{orDash(box.cones)}</td>}
                {flags.gross && <td className="br-num">{orDash(box.gross)}</td>}
                {flags.tare && <td className="br-num">{orDash(box.tare)}</td>}
                {flags.net && (
                  <td className="br-num br-strong">{orDash(box.net)}</td>
                )}
              </tr>
            ))}
          </SavedLotTable>
        );
      })}
    </LotCards>
  );
}
