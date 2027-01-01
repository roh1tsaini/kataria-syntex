/** The lots of a delivery challan: blank, from an order, or as they were saved. */
import { randomId } from "@kataria-syntex/app-core/id";
import {
  listJobWorkLots,
  listOrderRows,
} from "@kataria-syntex/app-core/job-work-flow";
import type {
  JobWorkLotStateRecord,
  OrderRowItem,
} from "@kataria-syntex/shared/job-work-flow";
import type { TareItemSnapshot } from "@kataria-syntex/shared/tare-item";
import type { ChallanItemDraft } from "@/store/draft-workspaces";
import {
  defaultConesForOrderRow,
  groupChallanRows,
  pickDefaultReturnedLot,
  type DeliveryGroup,
} from "@/ui/components/challan-delivery-groups";
import { blankBox } from "@/ui/hooks/use-box-groups";
import { computeBoxMetrics, sumBoxMetrics } from "@/ui/lib/weight-field";

export function blankDeliveryGroup(): DeliveryGroup {
  return {
    key: randomId(),
    orderId: null,
    orderNo: "",
    partyName: "",
    denier: "",
    colorId: null,
    colorLabel: "",
    lotId: null,
    lotNo: "",
    returnedLots: [],
    progress: null,
    priorThisChallan: { cones: 0, netKg: 0 },
    finish: null,
    boxes: [blankBox()],
  };
}

/** Nothing was typed in it, so an order may take its place. */
export const isBlankGroup = (group: DeliveryGroup): boolean =>
  !group.orderId &&
  !group.lotId &&
  !group.denier.trim() &&
  !group.colorId &&
  !group.lotNo.trim() &&
  group.boxes.every(
    (box) =>
      !box.boxNo.trim() &&
      !box.cones.trim() &&
      !box.grossKg.trim() &&
      !box.packingTareKg.trim(),
  );

/** The lots of an order that are back, to deliver from. */
export async function returnedLotsOf(
  companyId: string,
  orderId: string,
  signal?: AbortSignal,
): Promise<JobWorkLotStateRecord[]> {
  const page = await listJobWorkLots(
    { company: companyId, order: orderId, state: "all", unassigned: false },
    undefined,
    signal,
  );
  return page.lots.filter((lot) => lot.hasReturn);
}

/** One order as a lot of the challan, on the returned lot with the most left. */
export async function groupFromOrderRow(
  companyId: string,
  row: OrderRowItem,
  signal?: AbortSignal,
): Promise<DeliveryGroup> {
  const returnedLots = await returnedLotsOf(companyId, row.id, signal);
  const lot = pickDefaultReturnedLot(returnedLots);
  return {
    ...blankDeliveryGroup(),
    orderId: row.id,
    orderNo: row.orderNo,
    partyName: row.partyName,
    denier: row.denier,
    colorId: row.colorId,
    colorLabel: row.colorId ? (row.colorName ?? "") : "",
    lotId: lot?.id ?? null,
    lotNo: lot?.lotNo ?? "",
    returnedLots,
    progress: row.progress,
    boxes: [blankBox({ cones: defaultConesForOrderRow(row) })],
  };
}

/** The saved rows of a challan or a draft, back in their lots. */
export function groupsFromSavedRows(
  rows: readonly ChallanItemDraft[],
  tareItems: readonly TareItemSnapshot[],
  /** The orders a saved challan completed; null for a draft. */
  finishOrderIds: readonly string[] | null,
): DeliveryGroup[] {
  const groups = groupChallanRows(rows).map((saved): DeliveryGroup => {
    const boxes = saved.rows.map((row) => ({
      key: row.key || randomId(),
      boxNo: row.boxNo,
      cones: row.cones,
      grossKg: row.grossKg,
      packingTareKg: row.packingTareKg,
      skipTareIds: row.skipTareIds,
      packType: row.packType,
      bags: row.bags,
    }));
    const { cones, netKg } = sumBoxMetrics(
      boxes.map((box) => computeBoxMetrics(box, tareItems)),
    );
    return {
      ...blankDeliveryGroup(),
      orderId: saved.orderId,
      denier: saved.denier,
      colorId: saved.colorId,
      colorLabel: saved.colorLabel,
      lotId: saved.lotId,
      lotNo: saved.lotNo,
      priorThisChallan: finishOrderIds
        ? { cones, netKg }
        : { cones: 0, netKg: 0 },
      finish:
        finishOrderIds && saved.orderId
          ? finishOrderIds.includes(saved.orderId)
          : null,
      boxes,
    };
  });
  return groups.length ? groups : [blankDeliveryGroup()];
}

/** Every order of a party, or only those with yarn ready to deliver. */
export async function fetchPartyOrderRows(
  companyId: string,
  partyId: string,
  needs: "ready" | undefined,
  signal?: AbortSignal,
): Promise<OrderRowItem[]> {
  const collected: OrderRowItem[] = [];
  let cursor: Parameters<typeof listOrderRows>[1] = undefined;
  for (let page = 0; page < 10; page += 1) {
    const result = await listOrderRows(
      {
        company: companyId,
        party: partyId,
        ...(needs ? { needs } : {}),
        sort: "date",
        direction: "desc",
      },
      cursor,
      signal,
    );
    collected.push(...result.rows);
    if (!result.next) break;
    cursor = result.next;
  }
  return collected;
}
