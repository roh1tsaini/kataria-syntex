import type { ReactNode } from "react";
import type { PackType } from "@kataria-syntex/shared/challan-core";
import { MutedValue } from "./detail-values";
import "@/ui/styles/job-work.css";
import "./box-rows.css";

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
  const columns = showBags ? 6 : 5;
  return (
    <div className="entry-table-frame">
      <div className="entry-table-wrap">
        <table className="entry-table br-saved-table" aria-label={label}>
          <thead>
            <tr>
              <th scope="col">Box</th>
              {showBags && (
                <th scope="col" className="entry-th-num">
                  Bags
                </th>
              )}
              <th scope="col" className="entry-th-num">
                Cones
              </th>
              <th scope="col" className="entry-th-num">
                Gross kg
              </th>
              <th scope="col" className="entry-th-num">
                Tare kg
              </th>
              <th scope="col" className="entry-th-num">
                Net kg
              </th>
            </tr>
          </thead>
          {groups.map((group) => (
            <tbody key={group.key}>
              <tr className="entry-row-sub br-lot-row">
                <td colSpan={columns}>
                  <div className="br-lot">
                    <span className="br-lot-fact">
                      <span>Lot</span> {orDash(group.lotNo)}
                    </span>
                    <span className="br-lot-fact">
                      <span>Denier</span> {orDash(group.denier)}
                    </span>
                    <span className="br-lot-fact">
                      <span>Color</span> {orDash(group.color)}
                    </span>
                    {group.note}
                  </div>
                </td>
              </tr>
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
            </tbody>
          ))}
        </table>
      </div>
    </div>
  );
}
