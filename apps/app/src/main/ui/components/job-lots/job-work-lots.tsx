/** The lots of a job work challan: what starts them, and one card for each. */
import { memo, useId } from "react";
import { useQuery } from "@tanstack/react-query";
import { randomId } from "@kataria-syntex/app-core/id";
import { lotsFromOrderRows } from "@kataria-syntex/shared/flow-core";
import { fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import type {
  JobWorkAllocation,
  JobWorkLotInput,
  JobWorkRedyeRef,
  JobWorkRejectItem,
  OrderRowItem,
} from "@kataria-syntex/shared/job-work-flow";
import { pastConesQuery } from "@/lib/job-work-flow-queries";
import { Badge } from "@/ui/components/ui/badge";
import { YarnCard, type YarnCardProps } from "@/ui/components/yarn-card";
import { blankBox, type YarnGroup } from "@/ui/hooks/use-box-groups";
import type { RedyeSelection } from "@/ui/lib/challan-handoff";
import { computeBoxMetrics, sumBoxMetrics } from "@/ui/lib/weight-field";

type LotDraft = YarnGroup & {
  /** The saved lot. A new one has none. */
  id?: string;
  allocations: JobWorkAllocation[];
  redyeOf: JobWorkRedyeRef[];
  /** Yarn came back, or its rejects went out again: the lot has to stay. */
  locked: boolean;
};

/** One challan to fill in: a job worker and the lots for them. */
export type WorkerLots = {
  jobWorkerId: string | null;
  jobWorkerName: string;
  lots: LotDraft[];
};

export const blankLot = (from: Partial<LotDraft> = {}): LotDraft => ({
  key: randomId(),
  lotNo: "",
  denier: "",
  colorId: null,
  colorLabel: "",
  allocations: [],
  redyeOf: [],
  boxes: [blankBox()],
  locked: false,
  ...from,
});

export const savedLot = (lot: JobWorkLotInput, locked: boolean): LotDraft => ({
  ...blankLot(lot),
  key: lot.key || randomId(),
  boxes: lot.boxes.length
    ? lot.boxes.map((box) => ({ ...box, key: box.key || randomId() }))
    : [blankBox()],
  locked,
});

/** The cones a lot should hold, from its orders or its rejects. */
function targetCones({
  allocations,
  redyeOf,
}: Pick<LotDraft, "allocations" | "redyeOf">): number | null {
  const parts = redyeOf.length ? redyeOf : allocations;
  const known = parts.flatMap(({ cones }) => (cones === null ? [] : [cones]));
  return known.length ? known.reduce((sum, cones) => sum + cones, 0) : null;
}

/** Starts a lot's only box with the cones the whole lot needs. */
const startBoxes = (cones: number | null) => [
  blankBox({ cones: cones ? String(cones) : "" }),
];

/** One challan for each job worker of the ticked orders. */
export function lotsByWorker(rows: readonly OrderRowItem[]): WorkerLots[] {
  const byWorker = new Map<string | null, OrderRowItem[]>();
  for (const row of rows)
    byWorker.set(row.jobWorkerId, [
      ...(byWorker.get(row.jobWorkerId) ?? []),
      row,
    ]);
  return [...byWorker].map(([jobWorkerId, own]) => ({
    jobWorkerId,
    jobWorkerName: own[0]?.jobWorkerName ?? "",
    lots: lotsFromOrderRows(
      own.map((row) => ({
        orderId: row.id,
        orderNo: row.orderNo,
        partyName: row.partyName,
        denier: row.denier,
        colorId: row.colorId,
        colorLabel: row.colorName ?? "",
        jobWorkerId,
        targetCones: row.progress.toSendCones,
        targetKg: row.progress.toSendKg,
      })),
    ).map(({ denier, colorId, colorLabel, allocations, totalCones }) =>
      blankLot({
        denier,
        colorId,
        colorLabel,
        allocations,
        boxes: startBoxes(totalCones),
      }),
    ),
  }));
}

/** One challan that sends the chosen rejects out again, a lot for each yarn. */
export function lotsOfRejects(
  selections: readonly RedyeSelection[],
  rejects: readonly JobWorkRejectItem[],
): WorkerLots[] {
  const picked = selections.flatMap((selection) => {
    const item = rejects.find(
      (reject) => reject.lotId.toLowerCase() === selection.lotId.toLowerCase(),
    );
    return item
      ? [
          {
            item,
            cones: Math.max(1, Math.min(selection.cones, item.availableCones)),
          },
        ]
      : [];
  });
  const first = picked[0]?.item;
  if (!first) return [];
  const byYarn = new Map<string, typeof picked>();
  for (const entry of picked) {
    const yarn = `${entry.item.denier.trim().toLowerCase()}|${entry.item.colorId ?? ""}`;
    byYarn.set(yarn, [...(byYarn.get(yarn) ?? []), entry]);
  }
  return [
    {
      jobWorkerId: first.jobWorkerId,
      jobWorkerName: first.jobWorkerName,
      lots: [...byYarn.values()].map((entries) => {
        const { denier, colorId, colorLabel } = entries[0].item;
        const redyeOf = entries.map(({ item, cones }) => ({
          lotId: item.lotId,
          lotNo: item.lotNo,
          cones,
        }));
        return blankLot({
          denier,
          colorId,
          colorLabel,
          redyeOf,
          boxes: startBoxes(targetCones({ allocations: [], redyeOf })),
        });
      }),
    },
  ];
}

const conesText = (cones: number) =>
  `${fmtInt(cones)} ${cones === 1 ? "cone" : "cones"}`;

/** One lot of a job work challan, with the orders or rejects behind it. */
export const JobWorkLotCard = memo(function JobWorkLotCard({
  account,
  companyId,
  workerId,
  ...props
}: YarnCardProps<LotDraft> & {
  account: string | null;
  companyId: string;
  workerId: string | null;
}) {
  const { group: lot, index, phone, tareItems } = props;
  const conesListId = useId();
  // Cone counts this job worker was sent before, offered while typing.
  const { data: past } = useQuery({
    ...pastConesQuery(account, companyId, {
      denier: lot.denier.trim() || undefined,
      worker: workerId ?? undefined,
    }),
    enabled: Boolean(account && companyId),
  });
  const totals = sumBoxMetrics(
    lot.boxes.map((box) => computeBoxMetrics(box, tareItems)),
  );
  const weighed = lot.boxes.some((box) => box.grossKg.trim());
  const target = targetCones(lot);
  const count =
    target !== null
      ? `${fmtInt(totals.cones)} of ${conesText(target)}`
      : totals.cones > 0
        ? conesText(totals.cones)
        : "";
  return (
    <>
      <YarnCard
        {...props}
        name={`lot ${index + 1}`}
        boxLabel={`lot ${index + 1}`}
        weightRequired={false}
        conesListId={past?.cones.length ? conesListId : undefined}
        removable={props.removable && !lot.locked}
        badges={
          lot.redyeOf.length > 0 || lot.locked ? (
            <>
              {lot.redyeOf.length > 0 && (
                <Badge variant="warning">Re-dye</Badge>
              )}
              {lot.locked && (
                <Badge variant="info">Has returns or re-dye</Badge>
              )}
            </>
          ) : undefined
        }
        note={
          lot.allocations.length || lot.redyeOf.length ? (
            <div className="jw-lot-meta-list">
              {lot.allocations.map((order) => (
                <span key={order.orderId} className="jw-lot-meta-chip">
                  {order.partyName || "Order"} {order.orderNo}
                  {order.cones !== null && ` · ${conesText(order.cones)}`}
                </span>
              ))}
              {lot.redyeOf.map((from) => (
                <span key={from.lotId} className="jw-lot-meta-chip">
                  Re-dye from Lot {from.lotNo} · {conesText(from.cones)}
                </span>
              ))}
            </div>
          ) : undefined
        }
        footerStart={
          // A lone box already shows its own cones and weight on a PC.
          phone || target !== null || lot.boxes.length > 1 ? (
            <div className="dc-group-progress" role="status">
              {count && (
                <span
                  className="dc-progress-main"
                  data-tone={
                    target && totals.cones === target ? "ok" : undefined
                  }
                >
                  {count}
                </span>
              )}
              {weighed && (
                <span className="dc-progress-sub">
                  {fmtKg(totals.netKg)} kg
                </span>
              )}
            </div>
          ) : undefined
        }
      />
      {past?.cones.length ? (
        <datalist id={conesListId}>
          {past.cones.map((cones) => (
            <option key={cones} value={String(cones)} />
          ))}
        </datalist>
      ) : null}
    </>
  );
});
