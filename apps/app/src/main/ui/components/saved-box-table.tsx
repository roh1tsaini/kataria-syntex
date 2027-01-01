import type { ReactNode } from "react";
import type { PackType } from "@kataria-syntex/shared/challan-core";
import { MutedValue } from "./detail-values";
import {
  LotCards,
  LotLine,
  LotTable,
  SERIAL_COLUMN,
  type BoxColumn,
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
  if (flags.box) columns.push({ label: "Box number" });
  if (flags.bags) columns.push({ label: "Bags", numeric: true });
  if (flags.cones) columns.push({ label: "Cones", numeric: true });
  if (flags.gross) columns.push({ label: "Gross kg", numeric: true });
  if (flags.tare) columns.push({ label: "Tare kg", numeric: true });
  if (flags.net) columns.push({ label: "Net kg", numeric: true });
  return [SERIAL_COLUMN, ...columns];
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
    /** Its place among the rows of the whole record, as on paper. */
    serial: number;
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

function lotTitle(group: SavedBoxGroup): string {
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
  const flags = columnFlags ?? savedBoxColumnFlags(groups);
  const columns = savedBoxColumns(flags);

  return (
    <LotCards label={label}>
      {groups.map((group) => {
        const title = hideLotHead ? "" : lotTitle(group);
        const order = hideLotHead || !showOrder ? undefined : group.order;
        return (
          <LotTable
            key={group.key}
            label={title || label}
            columns={columns}
            header={
              title || order ? (
                <>
                  <LotLine
                    lot={group.lotNo.trim() && `Lot ${group.lotNo.trim()}`}
                    denier={group.denier}
                    color={group.color}
                  />
                  {order && <span className="br-lot-order">{order}</span>}
                </>
              ) : undefined
            }
          >
            {group.boxes.map((box) => (
              <tr key={box.key}>
                <td className="br-serial">{box.serial}</td>
                {flags.box && (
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
          </LotTable>
        );
      })}
    </LotCards>
  );
}
