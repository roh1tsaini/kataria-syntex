import type { ReactNode } from "react";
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
  const showNote = groups.some((group) => group.note);
  return (
    <div className="entry-table-frame">
      <div className="entry-table-wrap">
        <table className="entry-table br-saved-table" aria-label={label}>
          <thead>
            <tr>
              <th scope="col">Lot</th>
              <th scope="col">Denier</th>
              <th scope="col">Color</th>
              {showNote && <th scope="col">Order</th>}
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
              {group.boxes.map((box, index) => (
                <tr key={box.key}>
                  {index === 0 ? (
                    <>
                      <td className="br-strong">{orDash(group.lotNo)}</td>
                      <td className="br-strong">{orDash(group.denier)}</td>
                      <td className="br-strong">{orDash(group.color)}</td>
                      {showNote && <td>{orDash(group.note)}</td>}
                    </>
                  ) : (
                    <td colSpan={showNote ? 4 : 3} />
                  )}
                  <td>{orDash(box.boxNo)}</td>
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
