/**
 * History table for Order details: one chronological table of Ordered, Sent,
 * Returned, Rejected, Sent for re-dyeing, Lost and Delivered rows.
 */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "@kataria-syntex/app-core/api";
import {
  listJobWorkLots,
  readJobWorkRecord,
} from "@kataria-syntex/app-core/job-work-flow";
import { readOperationRecord } from "@kataria-syntex/app-core/operation-registers";
import { useAccess } from "@/ui/hooks/use-access";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { fmtDay, fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import { challanRowWeights } from "@kataria-syntex/shared/challan-core";
import { roundKg } from "@kataria-syntex/shared/weight";
import type { JobWorkLotStateRecord } from "@kataria-syntex/shared/job-work-flow";
import {
  orderEnvelopeSchema,
  type OrderLinkedRecord,
} from "@kataria-syntex/shared/orders";
import { registerAccountKey } from "@/lib/query";
import { canOpenHref } from "@/ui/lib/route-access";
import { TextBar } from "@/ui/components/motion";
import { RecordTable, type RecordColumn } from "@/ui/components/record-view";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Button } from "@/ui/components/ui/button";
import {
  buildOrderHistoryRows,
  type HistoryDeliveryItem,
  type HistoryTableRow,
  type OrderHistoryRow,
} from "./order-history-format";

function estimateHistoryRowCount(row: OrderHistoryRow): number {
  let count = 1;
  if (row.sentCones > 0 || row.sentKg > 0) count += 1;
  if (
    !row.counted ||
    row.goodCones > 0 ||
    row.goodKg > 0 ||
    row.rejectedOpenCones > 0
  ) {
    count += 1;
  }
  if (row.deliveredCones > 0 || row.deliveredKg > 0) count += 1;
  return count;
}

const HISTORY_SKELETON_COLUMNS: readonly RecordColumn<number>[] = [
  {
    key: "date",
    label: "Date",
    phone: "meta",
    cell: () => <TextBar className="w-20" />,
  },
  {
    key: "what",
    label: "What happened",
    phone: "lead",
    className: "whitespace-nowrap",
    cell: () => <TextBar className="w-24" />,
  },
  {
    key: "record",
    label: "Record",
    phone: "meta",
    cell: () => <TextBar className="w-16" />,
  },
  {
    key: "cones",
    label: "Cones",
    numeric: true,
    phone: "tail",
    phoneUnit: "cones",
    cell: () => <TextBar className="w-10" />,
  },
  {
    key: "weight",
    label: "Weight (kg)",
    numeric: true,
    phone: "meta",
    phoneUnit: "kg",
    cell: () => <TextBar className="w-14" />,
  },
  {
    key: "note",
    label: "Note",
    phone: "meta",
    cell: () => <TextBar className="w-28" />,
  },
];

export function OrderHistoryTableSkeleton({ rows = 3 }: { rows?: number }) {
  const items = Array.from({ length: Math.max(1, rows) }, (_, index) => index);
  return (
    <div role="status" aria-label="Loading history…">
      <div aria-hidden>
        <RecordTable
          label="Order history"
          columns={HISTORY_SKELETON_COLUMNS}
          rows={items}
          rowKey={(item) => item}
        />
      </div>
    </div>
  );
}

async function fetchOrderHistoryData(
  companyId: string,
  row: OrderHistoryRow,
  /** Which full records this person may open; the rest is never asked for. */
  may: { jobWork: boolean; challans: boolean },
  knownLinkedRecords?: readonly OrderLinkedRecord[],
  signal?: AbortSignal,
): Promise<{
  lots: JobWorkLotStateRecord[];
  forwardRedyes: JobWorkLotStateRecord[];
  deliveries: HistoryDeliveryItem[];
}> {
  const page = await listJobWorkLots(
    {
      company: companyId,
      order: row.id,
      state: "all",
      unassigned: false,
    },
    undefined,
    signal,
  );
  const baseLots = page.lots;

  // Hydrate full returns[] history from each job work record.
  const recordIds = may.jobWork
    ? [...new Set(baseLots.map((lot) => lot.recordId))]
    : [];
  const details = await Promise.all(
    recordIds.map((id) =>
      readJobWorkRecord(companyId, id, signal).catch(() => null),
    ),
  );
  const fullStateByLotId = new Map<string, JobWorkLotStateRecord>();
  for (const detail of details) {
    if (!detail) continue;
    for (const lotState of detail.lotStates) {
      fullStateByLotId.set(lotState.id, lotState);
    }
  }
  const lots = baseLots.map((lot) => fullStateByLotId.get(lot.id) ?? lot);

  // Load forward re-dye lots referencing any of this order's lots.
  const sourceIds = new Set(lots.map((lot) => lot.id));
  const hasRedye = lots.some((lot) => lot.redyedFromCones > 0);
  let forwardRedyes: JobWorkLotStateRecord[] = [];
  if (hasRedye && sourceIds.size > 0) {
    const allLotsPage = await listJobWorkLots(
      {
        company: companyId,
        redyeOf: [...sourceIds],
        state: "all",
        unassigned: false,
      },
      undefined,
      signal,
    ).catch(() => null);
    if (allLotsPage) {
      const candidates = allLotsPage.lots.filter(
        (lot) => !sourceIds.has(lot.id),
      );
      const forwardRecordIds = may.jobWork
        ? [...new Set(candidates.map((lot) => lot.recordId))]
        : [];
      const forwardDetails = await Promise.all(
        forwardRecordIds.map((id) =>
          readJobWorkRecord(companyId, id, signal).catch(() => null),
        ),
      );
      const forwardMap = new Map<string, JobWorkLotStateRecord>();
      for (const detail of forwardDetails) {
        if (!detail) continue;
        for (const lotState of detail.lotStates) {
          forwardMap.set(lotState.id, lotState);
        }
      }
      forwardRedyes = candidates.map((lot) => forwardMap.get(lot.id) ?? lot);
    }
  }

  // Load deliveries matching this order.
  const deliveries: HistoryDeliveryItem[] = [];
  let challanLinks: readonly OrderLinkedRecord[];
  if (!may.challans) {
    challanLinks = [];
  } else if (knownLinkedRecords) {
    challanLinks = knownLinkedRecords.filter((rec) => rec.kind === "challan");
  } else {
    const envelopeRaw = await api<unknown>(
      `/orders/${encodeURIComponent(row.id)}?company=${encodeURIComponent(companyId)}`,
      { signal },
    ).catch(() => null);
    const parsed = envelopeRaw
      ? orderEnvelopeSchema.safeParse(envelopeRaw)
      : null;
    challanLinks = parsed?.success
      ? (parsed.data.linkedRecords ?? []).filter(
          (rec) => rec.kind === "challan",
        )
      : [];
  }

  const challanDetails = await Promise.all(
    challanLinks.map((rec) =>
      readOperationRecord("challan", companyId, rec.id, signal).catch(
        () => null,
      ),
    ),
  );
  for (let i = 0; i < challanLinks.length; i++) {
    const link = challanLinks[i];
    const detail = challanDetails[i];
    if (!link || !detail) continue;
    const matchingRows = detail.record.rows.filter(
      (item) => item.orderId === row.id,
    );
    if (matchingRows.length === 0) continue;
    let cones = 0;
    let hasCones = false;
    let netKg = 0;
    for (const item of matchingRows) {
      const rowCones = Number(item.cones);
      if (item.cones && Number.isFinite(rowCones) && rowCones > 0) {
        hasCones = true;
        cones += Math.round(rowCones);
      }
      netKg += Math.max(
        0,
        challanRowWeights(item, detail.record.tareItems).netKg,
      );
    }
    deliveries.push({
      challanId: link.id,
      challanNo: detail.record.challanNo || link.number,
      date: detail.record.date,
      cones: hasCones ? cones : null,
      netKg: roundKg(netKg),
    });
  }

  return { lots, forwardRedyes, deliveries };
}

export function OrderHistoryTable({
  companyId,
  revision,
  row,
  linkedRecords,
  linkedLoading = false,
}: {
  companyId: string;
  revision: number;
  row: OrderHistoryRow;
  linkedRecords?: readonly OrderLinkedRecord[];
  linkedLoading?: boolean;
}) {
  const account = useAuth((state) => registerAccountKey(state.user));
  const user = useAuth((state) => state.user);
  const { view: jobWork } = useAccess("job_work");
  const { view: challans } = useAccess("challans");
  const historyQuery = useQuery({
    queryKey: [
      "orders",
      account,
      companyId,
      "history",
      row.id,
      revision,
      jobWork,
      challans,
      linkedRecords ? linkedRecords.map((rec) => rec.id).join(",") : "pending",
    ],
    enabled: Boolean(account && companyId && !linkedLoading),
    queryFn: ({ signal }) =>
      fetchOrderHistoryData(
        companyId,
        row,
        { jobWork, challans },
        linkedRecords,
        signal,
      ),
  });

  const columns = useMemo<readonly RecordColumn<HistoryTableRow>[]>(
    () => [
      {
        key: "date",
        label: "Date",
        phone: "meta",
        className: "whitespace-nowrap tabular-nums",
        cell: (item) => fmtDay(item.date),
      },
      {
        key: "what",
        label: "What happened",
        phone: "lead",
        className: "whitespace-nowrap",
        cell: (item) => item.what,
      },
      {
        key: "record",
        label: "Record",
        phone: "meta",
        className: "whitespace-nowrap tabular-nums",
        cell: (item) => {
          if (!item.recordLabel) return "";
          if (item.href && canOpenHref(user, item.href)) {
            return (
              <Link className="record-link" to={item.href}>
                {item.recordLabel}
              </Link>
            );
          }
          return item.recordLabel;
        },
      },
      {
        key: "cones",
        label: "Cones",
        numeric: true,
        phone: "tail",
        phoneUnit: "cones",
        cell: (item) => {
          if (item.cones === null) return "";
          return item.danger ? (
            <span className="record-cell-danger">{fmtInt(item.cones)}</span>
          ) : (
            fmtInt(item.cones)
          );
        },
      },
      {
        key: "weight",
        label: "Weight (kg)",
        numeric: true,
        phone: "meta",
        phoneUnit: "kg",
        cell: (item) =>
          item.weightKg !== null && item.weightKg > 0
            ? fmtKg(item.weightKg)
            : "",
      },
      {
        key: "note",
        label: "Note",
        phone: "meta",
        cell: (item) => item.note,
      },
    ],
    [user],
  );

  if (linkedLoading || historyQuery.isLoading) {
    return <OrderHistoryTableSkeleton rows={estimateHistoryRowCount(row)} />;
  }

  if (historyQuery.isError) {
    return (
      <ScreenNotice
        tone="error"
        action={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void historyQuery.refetch()}
          >
            Try again
          </Button>
        }
      >
        Could not load the history for this order.
      </ScreenNotice>
    );
  }

  const events = historyQuery.data
    ? buildOrderHistoryRows({
        row,
        lots: historyQuery.data.lots,
        forwardRedyes: historyQuery.data.forwardRedyes,
        deliveries: historyQuery.data.deliveries,
        linkedRecords,
      })
    : [];

  return (
    <RecordTable
      label="Order history"
      columns={columns}
      rows={events}
      rowKey={(item) => item.id}
    />
  );
}
