import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  listJobWorkLots,
  readJobWorkRecord,
} from "@kataria-syntex/app-core/job-work-flow";
import { readOperationRecord } from "@kataria-syntex/app-core/operation-registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { challanRowWeights } from "@kataria-syntex/shared/challan-core";
import { fmtDay, fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import type { OrderRowProgress } from "@kataria-syntex/shared/flow-core";
import type { JobWorkLotStateRecord } from "@kataria-syntex/shared/job-work-flow";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import { roundKg } from "@kataria-syntex/shared/weight";
import { orderEnvelopeQuery } from "@/lib/orders-queries";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import { OrderHistoryLoading } from "@/ui/components/record-loading";
import { RecordTable, type RecordColumn } from "@/ui/components/record-view";
import { LoadErrorNotice } from "@/ui/components/ui/load-error-notice";
import { useAccess } from "@/ui/hooks/use-access";
import { OPENED_FROM } from "@/ui/lib/opened-from";
import { canOpenHref } from "@/ui/lib/route-access";
import {
  buildOrderHistoryRows,
  type HistoryDeliveryItem,
  type HistoryTableRow,
} from "./order-history-format";

/** How many rows to wait with, so the table does not grow when they come. */
function expectedRows(progress: OrderRowProgress): number {
  return [
    true,
    progress.sentCones > 0 || progress.sentKg > 0,
    !progress.counted ||
      progress.goodCones > 0 ||
      progress.goodKg > 0 ||
      progress.rejectedOpenCones > 0,
    progress.deliveredCones > 0 || progress.deliveredKg > 0,
  ].filter(Boolean).length;
}

/** What one challan delivered for the order, or null when it cannot be read. */
async function readDelivery(
  companyId: string,
  orderId: string,
  challanId: string,
  signal: AbortSignal,
): Promise<HistoryDeliveryItem | null> {
  const read = await readOperationRecord(
    "challan",
    companyId,
    challanId,
    signal,
  ).catch(() => null);
  if (!read) return null;
  const { challanNo, date, tareItems } = read.record;
  const rows = read.record.rows.filter((row) => row.orderId === orderId);
  if (!rows.length) return null;
  const sum = (amount: (row: (typeof rows)[number]) => number) =>
    rows.reduce((total, row) => total + Math.max(0, amount(row)), 0);
  return {
    challanId,
    challanNo,
    date,
    cones: sum((row) => Math.round(Number(row.cones) || 0)) || null,
    netKg: roundKg(sum((row) => challanRowWeights(row, tareItems).netKg)),
  };
}

async function readHistory(
  account: string | null,
  { companyId, id, revision }: OrderRecord,
  /** Which full records this person may open; the rest is never asked for. */
  may: { jobWork: boolean; challans: boolean },
  signal: AbortSignal,
) {
  /** A lot in a list comes without its returns; its own record has them. */
  const readLots = async (
    filter: { order: string } | { redyeOf: string[] },
  ) => {
    const { lots } = await listJobWorkLots(
      { company: companyId, ...filter, state: "all", unassigned: false },
      undefined,
      signal,
    );
    if (!may.jobWork) return lots;
    const records = await Promise.all(
      [...new Set(lots.map((lot) => lot.recordId))].map((recordId) =>
        readJobWorkRecord(companyId, recordId, signal).catch(() => null),
      ),
    );
    const full = new Map(
      records.flatMap((record) =>
        (record?.lotStates ?? []).map((lot) => [lot.id, lot] as const),
      ),
    );
    return lots.map((lot) => full.get(lot.id) ?? lot);
  };
  const readAllLots = async (): Promise<JobWorkLotStateRecord[]> => {
    const lots = await readLots({ order: id });
    if (!lots.some((lot) => lot.redyedFromCones > 0)) return lots;
    const known = new Set(lots.map((lot) => lot.id));
    const redyed = await readLots({ redyeOf: [...known] });
    return [...lots, ...redyed.filter((lot) => !known.has(lot.id))];
  };
  const readLinked = async () => {
    const { linkedRecords = [] } = await appQueryClient.fetchQuery(
      orderEnvelopeQuery(account, companyId, id, revision),
    );
    const challans = may.challans
      ? linkedRecords.filter((record) => record.kind === "challan")
      : [];
    const deliveries = await Promise.all(
      challans.map((challan) =>
        readDelivery(companyId, id, challan.id, signal),
      ),
    );
    return {
      linkedRecords,
      deliveries: deliveries.filter((delivery) => delivery !== null),
    };
  };
  const [lots, linked] = await Promise.all([readAllLots(), readLinked()]);
  return { lots, ...linked };
}

/** Everything that happened to an order, oldest first, with its records. */
export function OrderHistoryTable({
  order,
  progress,
}: {
  order: OrderRecord;
  progress: OrderRowProgress;
}) {
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const { view: jobWork } = useAccess("job_work");
  const { view: challans } = useAccess("challans");
  const history = useQuery({
    queryKey: [
      "orders",
      account,
      order.companyId,
      "history",
      order.id,
      order.revision,
      jobWork,
      challans,
    ],
    enabled: account !== null,
    queryFn: ({ signal }) =>
      readHistory(account, order, { jobWork, challans }, signal),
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
        cell: (item) =>
          item.href && canOpenHref(user, item.href) ? (
            <Link className="record-link" to={item.href} state={OPENED_FROM}>
              {item.recordLabel}
            </Link>
          ) : (
            item.recordLabel
          ),
      },
      {
        key: "cones",
        label: "Cones",
        numeric: true,
        phone: "tail",
        phoneUnit: "cones",
        cell: (item) =>
          item.cones !== null && (
            <span className={item.danger ? "record-cell-danger" : undefined}>
              {fmtInt(item.cones)}
            </span>
          ),
      },
      {
        key: "weight",
        label: "Weight (kg)",
        numeric: true,
        phone: "meta",
        phoneUnit: "kg",
        cell: (item) => item.weightKg && fmtKg(item.weightKg),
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

  if (history.data)
    return (
      <RecordTable
        label="Order history"
        columns={columns}
        rows={buildOrderHistoryRows({ order, ...history.data })}
        rowKey={(item) => `${item.rank}:${item.id}`}
      />
    );
  if (history.isError)
    return (
      <LoadErrorNotice
        message="Could not load the history for this order."
        busy={history.isFetching}
        onRetry={() => void history.refetch()}
      />
    );
  return <OrderHistoryLoading rows={expectedRows(progress)} />;
}
