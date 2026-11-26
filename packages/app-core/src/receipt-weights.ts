import { fmtKg, type RawEntry } from "@kataria-syntex/shared";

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
      : `${entry.bags.toLocaleString("en-IN")} ${entry.bags === 1 ? "bag" : "bags"}${
          entry.eachBagKg != null ? ` × ${fmtKg(entry.eachBagKg)} kg` : ""
        }`,
    entry.cones == null
      ? null
      : `${entry.cones.toLocaleString("en-IN")} ${entry.cones === 1 ? "cone" : "cones"}`,
    entry.boxes == null
      ? null
      : `${entry.boxes.toLocaleString("en-IN")} ${entry.boxes === 1 ? "box" : "boxes"}`,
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
