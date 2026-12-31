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

const DEFAULT_SAVED_COLUMNS: SavedBoxColumnFlags = {
  box: true,
  bags: false,
  cones: true,
  gross: true,
  tare: true,
  net: true,
};

export function savedBoxColumns(
  flags: SavedBoxColumnFlags = DEFAULT_SAVED_COLUMNS,
): BoxColumn[] {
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
  const base: { key: string; content: ReactNode }[] = [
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
  const withOrder =
    showOrder && group.order
      ? [
          ...base,
          {
            key: "order",
            content: <LotFact label="Order">{group.order}</LotFact>,
          },
        ]
      : base;

  const canFitOrderInline =
    showOrder && group.order && columnCount >= withOrder.length;
  const items = canFitOrderInline ? withOrder : base;
  const note =
    showOrder && group.order && !canFitOrderInline ? group.order : undefined;

  if (columnCount < items.length) {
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
  }

  const spare = columnCount - items.length;
  const spans = items.map(() => 1);
  if (spare > 0) {
    if (items.length === 3) {
      spans[1] += Math.min(1, spare);
      spans[2] += Math.max(0, spare - 1);
    } else if (items.length === 4) {
      spans[3] += Math.min(1, spare);
      if (spare > 1) spans[1] += spare - 1;
    }
  }
  return {
    cells: items.map((item, idx) => ({
      key: item.key,
      span: idx === items.length - 1 ? undefined : spans[idx],
      content: item.content,
    })),
    note,
  };
}

function phoneLotTitle(group: SavedBoxGroup): string {
  const parts: string[] = [];
  if (group.lotNo.trim()) parts.push(`Lot ${group.lotNo.trim()}`);
  if (group.denier.trim()) parts.push(group.denier.trim());
  if (group.color.trim()) parts.push(group.color.trim());
  return parts.join(" · ");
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
  const fallbackBox = !columns.some((col) => col.label !== "Box");
  const showBoxCol = flags.box || fallbackBox;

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
