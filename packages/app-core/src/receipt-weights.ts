import type { RawEntry } from "@kataria-syntex/shared/business";
import { fmtKg } from "@kataria-syntex/shared/format";

const COUNT_FORMAT = new Intl.NumberFormat("en-IN");

export function formatReceiptWeight(netKg: RawEntry["netKg"]): string {
  return netKg === null ? "Weight unknown" : `${fmtKg(netKg)} kg`;
}

export function formatReceiptCounts(
  entry: Pick<RawEntry, "bags" | "cones"> &
    Partial<Pick<RawEntry, "eachBagKg" | "boxes">>,
): string {
  return [
    entry.bags == null
      ? null
      : `${COUNT_FORMAT.format(entry.bags)} ${entry.bags === 1 ? "bag" : "bags"}${
          entry.eachBagKg != null ? ` × ${fmtKg(entry.eachBagKg)} kg` : ""
        }`,
    entry.cones == null
      ? null
      : `${COUNT_FORMAT.format(entry.cones)} ${entry.cones === 1 ? "cone" : "cones"}`,
    entry.boxes == null
      ? null
      : `${COUNT_FORMAT.format(entry.boxes)} ${entry.boxes === 1 ? "box" : "boxes"}`,
  ]
    .filter((value) => value !== null)
    .join(" · ");
}

/** Known receipt measurements and unweighed receipts are separate facts. */
export function summarizeReceiptWeights(
  entries: readonly Pick<RawEntry, "netKg">[],
) {
  let grams = 0;
  let unweighedCount = 0;
  for (const entry of entries) {
    if (entry.netKg === null) unweighedCount++;
    else grams += Math.round(entry.netKg * 1000);
  }
  return { knownKg: grams / 1000, unweighedCount };
}
