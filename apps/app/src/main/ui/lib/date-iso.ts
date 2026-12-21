/**
 * Today's local calendar date as `YYYY-MM-DD`. UTC conversion is deliberately
 * avoided because it can move the date across a timezone boundary.
 */
export function todayIso(): string {
  const date = new Date();
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
