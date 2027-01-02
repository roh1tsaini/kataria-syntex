/** What a challan says about its lots and orders, for the list and the form. */
import { fmtInt } from "@kataria-syntex/shared/format";

/** How many orders completed by the saved challan reopen on save. */
export function reopenCountForEdit(
  originalFinishOrderIds: readonly string[],
  finishOrderIds: readonly string[],
): number {
  return originalFinishOrderIds.filter((id) => !finishOrderIds.includes(id))
    .length;
}

export function reopenWarningText(
  count: number,
  mode: "edit" | "delete",
): string {
  const rowWord = count === 1 ? "order" : "orders";
  if (mode === "delete") {
    return count === 1
      ? "The entry moves to the Recycle bin. 1 order completed by this challan will be reopened."
      : `The entry moves to the Recycle bin. ${fmtInt(count)} orders completed by this challan will be reopened.`;
  }
  return count === 1
    ? "Saving will reopen 1 order that this challan completed."
    : `Saving will reopen ${fmtInt(count)} ${rowWord} that this challan completed.`;
}

/** The lots of a saved challan, in the line of its list. */
export function registerLotSummary(rows: readonly { lotNo: string }[]): string {
  const lots = [
    ...new Set(rows.map((row) => row.lotNo.trim()).filter(Boolean)),
  ];
  if (lots.length === 1) return `Lot ${lots[0]}`;
  if (lots.length === 2) return `Lots ${lots[0]}, ${lots[1]}`;
  if (lots.length > 2) return `${fmtInt(lots.length)} lots`;
  return "";
}
