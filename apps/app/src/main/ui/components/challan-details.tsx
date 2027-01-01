import { useMemo } from "react";
import { useQueries } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { tareBreakdown, rowsByLot } from "@kataria-syntex/shared/challan-core";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import type { ChallanRecord } from "@kataria-syntex/shared/challan";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import type { PaperRecord } from "@/lib/challan-paper";
import { usePrintedYear } from "@/lib/challan-types";
import { orderDetailQuery } from "@/lib/orders-queries";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import { useAccess } from "@/ui/hooks/use-access";
import { computeBoxMetrics, sumBoxMetrics } from "@/ui/lib/weight-field";
import {
  badgeForFinishedByChallan,
  groupChallanRows,
} from "./challan-delivery-groups";
import { ChallanPaperPage } from "./challan-paper-page";
import { slashTitle } from "./heading-text";
import { TextBar } from "./motion";
import {
  RecordFacts,
  RecordFigures,
  RecordSection,
  weightFigures,
} from "./record-view";
import { SavedBoxTable } from "./saved-box-table";
import { TareWorking, tareItemText } from "./tare-controls";

type KnownOrder = { id: string; orderNo: string };

type ChallanDetailsPageProps = {
  record: ChallanRecord;
  onBack: () => void;
  onEdit: () => void;
  onDelete: (record: ChallanRecord) => void;
};

/**
 * A saved challan: its paper first, and behind "Details" the record itself:
 * figures, facts, then one neat table per lot with empty columns hidden.
 */
export function ChallanDetailsPage({
  record,
  onBack,
  onEdit,
  onDelete,
}: ChallanDetailsPageProps) {
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const access = useAccess("challans");
  const ordersView = useAccess("orders").view;
  const year = usePrintedYear(record.companyId, record);

  const byLot = useMemo(() => rowsByLot(record.rows), [record.rows]);
  const groups = useMemo(() => groupChallanRows(byLot), [byLot]);
  const orderIds = useMemo(
    () => [
      ...new Set(
        record.rows.flatMap((row) => (row.orderId ? [row.orderId] : [])),
      ),
    ],
    [record.rows],
  );
  const showOrders =
    ordersView && record.challanType !== "custom" && orderIds.length > 0;
  const singleOrderId =
    showOrders && groups.every((group) => group.orderId === orderIds[0])
      ? orderIds[0]
      : null;
  const showOrderInTables = showOrders && !singleOrderId;

  /** Order numbers the order lists already hold. */
  const knownNumbers = useMemo(() => {
    const lists = appQueryClient.getQueriesData<{
      pages?: { orders?: KnownOrder[]; rows?: KnownOrder[] }[];
    }>({ queryKey: ["orders", account, record.companyId] });
    return new Map(
      lists
        .flatMap(([, data]) => data?.pages ?? [])
        .flatMap((page) => page.orders ?? page.rows ?? [])
        .map((order) => [order.id, order.orderNo]),
    );
  }, [account, record.companyId]);
  const orderQueries = useQueries({
    queries: orderIds.map((orderId) => ({
      ...orderDetailQuery(account, record.companyId, orderId),
      enabled: showOrders && account !== null,
    })),
  });

  const renderOrderBadge = (orderId: string) => {
    const query = orderQueries[orderIds.indexOf(orderId)];
    const number = query?.data?.orderNo ?? knownNumbers.get(orderId);
    return (
      <span className="inline-flex flex-wrap items-center gap-(--space-2)">
        <Link
          className="record-link"
          to={`/orders?task=detail:${encodeURIComponent(orderId)}`}
        >
          {number ??
            (query?.isPending ? <TextBar className="w-16" /> : "Order")}
        </Link>
        {record.finishOrderIds.includes(orderId) && badgeForFinishedByChallan()}
      </span>
    );
  };

  const weightTotals = useMemo(
    () =>
      sumBoxMetrics(
        record.rows.map((row) => computeBoxMetrics(row, record.tareItems)),
      ),
    [record],
  );
  const facts = [
    { label: "Challan type", value: record.typeName },
    { label: "Date", value: fmtDay(record.date) },
    { label: "Financial year", value: year },
    { label: "Order", value: singleOrderId && renderOrderBadge(singleOrderId) },
    {
      label: "Tare items",
      value: record.tareItems.map(tareItemText).join(", "),
      wide: true,
    },
    { label: "Address", value: record.deliveryLocationLabel, wide: true },
    { label: "Remarks", value: record.remarks, wide: true },
  ];

  const tableLabel = record.challanType === "custom" ? "Items" : "Yarn";
  const boxTables = (
    <SavedBoxTable
      label={tableLabel}
      showOrder={showOrderInTables}
      groups={groups.map((group) => ({
        key: group.key,
        lotNo: group.lotNo,
        denier: group.denier,
        color: group.colorLabel,
        order:
          showOrderInTables && group.orderId
            ? renderOrderBadge(group.orderId)
            : undefined,
        boxes: group.rows.map((row) => {
          const weights = tareBreakdown(row, record.tareItems);
          return {
            key: row.key,
            serial: byLot.indexOf(row) + 1,
            boxNo: row.boxNo,
            packType: row.packType,
            bags: row.bags,
            cones: row.cones,
            gross: fmtKg(weights.grossKg),
            tare: (
              <TareWorking
                breakdown={weights}
                label={`Total tare, box ${row.boxNo || row.key}`}
              />
            ),
            net: fmtKg(weights.netKg),
          };
        }),
      }))}
    />
  );

  const paperRecord = useMemo<PaperRecord>(
    () => ({ kind: "challan", ...record }),
    [record],
  );

  return (
    <ChallanPaperPage
      id="challan-detail"
      record={paperRecord}
      title={slashTitle(record.challanNo, record.partyName)}
      onBack={onBack}
      moreLabel="More challan actions"
      edit={
        access.edit ? { label: "Edit challan", onClick: onEdit } : undefined
      }
      remove={
        access.remove
          ? { label: "Delete challan", onClick: () => onDelete(record) }
          : undefined
      }
      details={
        <>
          <RecordFigures
            label="Challan figures"
            figures={weightFigures({
              ...weightTotals,
              netKg: record.totalNetKg,
              grossKg: record.totalGrossKg,
              boxes: record.totalRows,
              cones: record.totalCones,
            })}
          />
          <RecordFacts facts={facts} />
          {record.challanType === "custom" ? (
            <RecordSection title="Items">{boxTables}</RecordSection>
          ) : (
            boxTables
          )}
        </>
      }
    />
  );
}
