/**
 * Pure mapping from saved packing and challan records (plus the firm and
 * party masters) into the typed view models the printed documents take.
 * Nothing here fetches or prints, so every rule is unit-testable.
 */
import { shadeText } from "@kataria-syntex/shared/challan-view";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import type {
  ChallanRecord,
  PackingRecord,
} from "@kataria-syntex/shared/packing-challan";
import {
  challanRowWeights,
  packingBoxWeights,
} from "@kataria-syntex/shared/packing-challan-core";
import type { CartonStickerView } from "./carton-sticker-html";
import type { DispatchReportView } from "./dispatch-report-html";
import {
  financialYearLabel,
  printBoxNo,
} from "@kataria-syntex/shared/print-format";

export {
  challanTitle,
  colorMap,
  deliveryChallanView,
  firmFromMaster,
  partyFromMaster,
  shadeText,
  type ChallanPrintSources,
} from "@kataria-syntex/shared/challan-view";

type ColorMaster = Extract<MasterRecord, { kind: "color" }>;
const collator = new Intl.Collator("en-IN", { numeric: true });

/**
 * One sticker per packed box, in box order. Reject boxes are not dispatched,
 * so they get no sticker. A missing party leaves the name line blank.
 */
export function cartonStickerViews(
  record: PackingRecord,
  sources: {
    firmName: string;
    party: { name: string } | null;
    colors: ReadonlyMap<string, ColorMaster>;
  },
): CartonStickerView[] {
  const shade = shadeText(record.colorId, record.colorLabel, sources.colors);
  const partyName = sources.party ? sources.party.name : null;
  const financialYear = record.financialYear || financialYearLabel(record.date);
  return record.boxes
    .filter((box) => !box.isReject)
    .map((box) => {
      const weights = packingBoxWeights(box, record.tubeGrams, record.boxGrams);
      return {
        firmName: sources.firmName,
        financialYear,
        partyName,
        boxNo: printBoxNo(box.boxNo),
        lotNo: record.lotNo,
        grossKg: weights.grossKg,
        lessKg: weights.lessKg,
        netKg: weights.netKg,
        denier: record.denier,
        shade,
        cheese: Number.isFinite(weights.cones) ? weights.cones : null,
      };
    });
}

/**
 * The dispatch record covers delivery challans only, oldest first, then by
 * challan number. The party line names the party when only one appears.
 */
export function dispatchReportView(
  records: readonly ChallanRecord[],
  sources: {
    firmName: string;
    from: string | undefined;
    to: string | undefined;
    printedAt: string;
    colors: ReadonlyMap<string, ColorMaster>;
  },
): DispatchReportView {
  const deliveries = records
    .filter((record) => record.challanType === "delivery")
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        collator.compare(a.challanNo, b.challanNo),
    );
  const parties = new Set(deliveries.map((record) => record.partyName));
  const first = deliveries[0]?.date ?? sources.from ?? "";
  const last = deliveries.at(-1)?.date ?? sources.to ?? "";
  return {
    firmName: sources.firmName,
    from: sources.from ?? first,
    to: sources.to ?? last,
    partyName: parties.size === 1 ? (deliveries[0]?.partyName ?? null) : null,
    printedAt: sources.printedAt,
    groups: deliveries.map((record) => ({
      date: record.date,
      challanNo: record.challanNo,
      partyName: record.partyName,
      remarks: record.remarks,
      rows: record.rows
        .filter((row) => !("isReject" in row && row.isReject === true))
        .map((row) => {
          const weights = challanRowWeights(row, record);
          return {
            boxNo: row.boxNo ? printBoxNo(row.boxNo) : "",
            bags: row.bags ? Number(row.bags) : null,
            lotNo: row.lotNo,
            grossKg: weights.grossKg,
            lessKg: weights.lessKg,
            netKg: weights.netKg,
            denier: row.denier,
            color: shadeText(row.colorId, row.colorLabel, sources.colors),
          };
        }),
    })),
  };
}
