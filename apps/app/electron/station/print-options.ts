import type { WebContentsPrintOptions } from "electron";
import {
  placeOnSheet,
  SHEETS,
  type SheetSize,
  type StationJob,
  type StationPrinter,
} from "@kataria-syntex/shared/printing-core";

/** The sizes Electron knows by name; the others go by their measure. */
const NAMED = {
  a3: "A3",
  a4: "A4",
  a5: "A5",
  letter: "Letter",
  legal: "Legal",
} as const;
const isNamed = (size: SheetSize): size is keyof typeof NAMED => size in NAMED;

/** A job as Chromium's print settings. */
export function printOptionsFor(
  { document, options }: StationJob,
  printer: StationPrinter,
): WebContentsPrintOptions & { deviceName: string } {
  const { copies, sheet, twoSided, color } = options;
  const { landscape } = placeOnSheet(document, sheet);
  return {
    deviceName: printer.name,
    copies,
    collate: true,
    landscape,
    pageSize: isNamed(sheet)
      ? NAMED[sheet]
      : {
          width: SHEETS[sheet].width * 1_000,
          height: SHEETS[sheet].height * 1_000,
        },
    // Left out, the printer entry's own setting stands.
    ...(twoSided === null
      ? {}
      : {
          duplexMode: !twoSided
            ? ("simplex" as const)
            : landscape
              ? ("shortEdge" as const)
              : ("longEdge" as const),
        }),
    // Chromium always sets color, so the entry's own setting is repeated.
    color: color ?? printer.color ?? true,
  };
}
