import type { ReactNode } from "react";
import type { PackType } from "@kataria-syntex/shared/challan-core";
import { MutedValue } from "./detail-values";
import {
  LotCards,
  LotFact,
  LotHead,
  SavedLotTable,
  type BoxColumn,
} from "./box-table-parts";

export function savedBoxColumns(showBags = false): BoxColumn[] {
  return [
    { label: "Box" },
    ...(showBags ? [{ label: "Bags", numeric: true }] : []),
    { label: "Cones", numeric: true },
    { label: "Gross kg", numeric: true },
    { label: "Tare kg", numeric: true },
    { label: "Net kg", numeric: true },
  ];
}

type SavedBoxGroup = {
  key: string;
  lotNo: string;
  denier: string;
  color: string;
  /** Order links, badges and the like, shown once for the lot. */
  note?: ReactNode;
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

const orDash = (value: ReactNode) =>
  value === "" || value === null || value === undefined ? (
    <MutedValue>-</MutedValue>
  ) : (
    value
  );

/** Every saved box of a challan in one compact table, grouped by lot (wide). */
export function SavedBoxTable({
  label,
  groups,
}: {
  label: string;
  groups: readonly SavedBoxGroup[];
}) {
  const showBags = groups.some((group) => group.boxes.some((box) => box.bags));
  const columns = savedBoxColumns(showBags);
  return (
    <LotCards label={label}>
      {groups.map((group) => (
        <SavedLotTable key={group.key}>
          <LotHead
            columns={columns}
            cells={[
              {
                key: "lot",
                span: 1,
                content: <LotFact label="Lot">{orDash(group.lotNo)}</LotFact>,
              },
              {
                key: "denier",
                span: 2,
                content: (
                  <LotFact label="Denier">{orDash(group.denier)}</LotFact>
                ),
              },
              {
                key: "color",
                content: <LotFact label="Color">{orDash(group.color)}</LotFact>,
              },
            ]}
            note={group.note}
          />
          {group.boxes.map((box) => (
            <tr key={box.key}>
              <td>
                {box.boxNo && box.packType === "bag"
                  ? `Bag ${box.boxNo}`
                  : orDash(box.boxNo)}
              </td>
              {showBags && <td className="br-num">{orDash(box.bags)}</td>}
              <td className="br-num">{orDash(box.cones)}</td>
              <td className="br-num">{orDash(box.gross)}</td>
              <td className="br-num">{orDash(box.tare)}</td>
              <td className="br-num br-strong">{orDash(box.net)}</td>
            </tr>
          ))}
        </SavedLotTable>
      ))}
    </LotCards>
  );
}
