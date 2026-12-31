import { useMemo, type ReactNode } from "react";
import { useQueries } from "@tanstack/react-query";
import { PencilLine, Printer, Trash } from "lucide-react";
import { Link } from "react-router-dom";
import { tareBreakdown } from "@kataria-syntex/shared/challan-core";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import type { OrderRowItem } from "@kataria-syntex/shared/job-work-flow";
import {
  financialYearDisplay,
  financialYearLabel,
} from "@kataria-syntex/shared/print-format";
import { fmtDay, fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import type { ChallanRecord } from "@kataria-syntex/shared/challan";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { useChallanTypes } from "@/lib/challan-types";
import { orderDetailQuery } from "@/lib/orders-queries";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import { useAccess } from "@/ui/hooks/use-access";
import { computeBoxMetrics, sumBoxMetrics } from "@/ui/lib/weight-field";
import {
  badgeForFinishedByChallan,
  groupChallanRows,
} from "./challan-delivery-groups";
import { slashTitle } from "./heading-text";
import { MoreMenu, type MoreMenuItem } from "./more-menu";
import { TextBar } from "./motion";
import {
  RecordFacts,
  RecordFigures,
  RecordSection,
  type RecordFact,
  type RecordFigure,
} from "./record-view";
import { SavedBoxTable } from "./saved-box-table";
import { TareWorking, tareItemText } from "./tare-controls";
import { Button } from "./ui/button";
import { WorkPage } from "./work-page";

type ChallanDetailsPageProps = {
  record: ChallanRecord;
  onBack: () => void;
  onEdit: () => void;
  onPrint: () => void;
  onPrintTriplicate: () => void;
  onDelete: (record: ChallanRecord) => void;
};

/**
 * Read-first challan view: figures, facts, then one neat table per lot with
 * empty columns hidden and the tare working popup kept intact.
 */
export function ChallanDetailsPage({
  record,
  onBack,
  onEdit,
  onPrint,
  onPrintTriplicate,
  onDelete,
}: ChallanDetailsPageProps) {
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const access = useAccess("challans");
  const ordersView = useAccess("orders").view;
  const typesQuery = useChallanTypes(record.companyId, record.date);
  const matchingType = typesQuery.data?.types.find(
    (item) => item.id === record.typeId,
  );
  const financialYear = record.financialYear || financialYearLabel(record.date);
  const showFinancialYear = Boolean(
    matchingType?.resetOnFinancialYear && financialYear,
  );

  const groups = useMemo(() => groupChallanRows(record.rows), [record.rows]);
  const finishedOrderSet = useMemo(
    () => new Set(record.finishOrderIds ?? []),
    [record.finishOrderIds],
  );
  const orderIds = useMemo(
    () => [
      ...new Set(
        record.rows.flatMap((row) => (row.orderId ? [row.orderId] : [])),
      ),
    ],
    [record.rows],
  );
  const singleOrderId =
    ordersView &&
    record.challanType !== "custom" &&
    orderIds.length === 1 &&
    groups.every((group) => group.orderId === orderIds[0])
      ? orderIds[0]
      : null;
  const showOrderInTables =
    ordersView &&
    record.challanType !== "custom" &&
    orderIds.length > 0 &&
    !singleOrderId;

  const cachedOrderNumbers = useMemo(() => {
    const map = new Map<string, string>();
    if (!ordersView || !account || !record.companyId) return map;
    for (const orderId of orderIds) {
      const detail = appQueryClient.getQueryData<OrderRecord>([
        "orders",
        account,
        record.companyId,
        "detail",
        orderId,
      ]);
      if (detail) map.set(orderId, detail.orderNo);
    }
    const listEntries = appQueryClient.getQueriesData<{
      pages?: { orders: OrderRecord[] }[];
    }>({ queryKey: ["orders", account, record.companyId, "list"] });
    for (const [, data] of listEntries) {
      for (const page of data?.pages ?? []) {
        for (const order of page.orders) {
          if (orderIds.includes(order.id) && !map.has(order.id)) {
            map.set(order.id, order.orderNo);
          }
        }
      }
    }
    const rowEntries = appQueryClient.getQueriesData<{
      pages?: { rows: OrderRowItem[] }[];
    }>({ queryKey: ["orders", account, record.companyId, "rows"] });
    for (const [, data] of rowEntries) {
      for (const page of data?.pages ?? []) {
        for (const row of page.rows) {
          if (orderIds.includes(row.id) && !map.has(row.id)) {
            map.set(row.id, row.orderNo);
          }
        }
      }
    }
    return map;
  }, [account, orderIds, ordersView, record.companyId]);

  const ordersQueryEnabled = Boolean(ordersView && account && record.companyId);
  const orderQueries = useQueries({
    queries: orderIds.map((orderId) => ({
      ...orderDetailQuery(account, record.companyId, orderId),
      enabled: ordersQueryEnabled && Boolean(orderId),
      staleTime: 60_000,
    })),
  });
  const orderLinkLabel = (orderId: string, fallback: string): ReactNode => {
    const idx = orderIds.indexOf(orderId);
    const loaded = idx >= 0 ? orderQueries[idx]?.data : undefined;
    if (loaded) return loaded.orderNo;
    const cached = cachedOrderNumbers.get(orderId);
    if (cached) return cached;
    if (ordersQueryEnabled && idx >= 0 && orderQueries[idx]?.isPending) {
      return <TextBar className="w-16" />;
    }
    return fallback;
  };

  const renderOrderBadge = (orderId: string) => {
    const isFinished = finishedOrderSet.has(orderId);
    return (
      <span className="inline-flex flex-wrap items-center gap-(--space-2)">
        <Link
          className="record-link"
          to={`/orders?task=detail:${encodeURIComponent(orderId)}`}
        >
          {orderLinkLabel(orderId, "Order")}
        </Link>
        {isFinished && badgeForFinishedByChallan()}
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
  const tareTotalKg = weightTotals.packingTareKg + weightTotals.itemsKg;
  const tareSub =
    weightTotals.packingTareKg > 0 && weightTotals.itemsKg > 0
      ? `Packing ${fmtKg(weightTotals.packingTareKg)} + items ${fmtKg(weightTotals.itemsKg)}`
      : undefined;

  const figures: RecordFigure[] = [
    {
      label: "Net weight",
      value: fmtKg(record.totalNetKg),
      unit: "kg",
      tone: record.totalNetKg === 0 ? "muted" : undefined,
    },
    {
      label: "Gross",
      value: fmtKg(record.totalGrossKg),
      unit: "kg",
      tone: record.totalGrossKg === 0 ? "muted" : undefined,
    },
    {
      label: "Tare",
      value: fmtKg(tareTotalKg),
      unit: "kg",
      sub: tareSub,
      tone: tareTotalKg === 0 ? "muted" : undefined,
    },
    {
      label: "Boxes",
      value: fmtInt(record.totalRows),
      tone: record.totalRows === 0 ? "muted" : undefined,
    },
    {
      label: "Cones",
      value: fmtInt(record.totalCones),
      tone: record.totalCones === 0 ? "muted" : undefined,
    },
  ];

  const facts: RecordFact[] = [
    { label: "Challan type", value: record.typeName },
    { label: "Date", value: fmtDay(record.date) },
    ...(showFinancialYear
      ? [
          {
            label: "Financial year",
            value: financialYearDisplay(financialYear),
          },
        ]
      : []),
    ...(singleOrderId
      ? [{ label: "Order", value: renderOrderBadge(singleOrderId) }]
      : []),
    ...(record.tareItems.length > 0
      ? [
          {
            label: "Tare items",
            value: record.tareItems.map(tareItemText).join(", "),
            wide: true,
          },
        ]
      : []),
    ...(record.deliveryLocationLabel
      ? [{ label: "Address", value: record.deliveryLocationLabel, wide: true }]
      : []),
    ...(record.remarks
      ? [{ label: "Remarks", value: record.remarks, wide: true }]
      : []),
  ];

  const moreItems: MoreMenuItem[] = [
    { id: "print", label: "Print", icon: Printer, onSelect: onPrint },
    {
      id: "print-triplicate",
      label: "Print 3 copies",
      icon: Printer,
      onSelect: onPrintTriplicate,
    },
  ];

  const actions = (
    <>
      <MoreMenu items={moreItems} label="More challan actions" />
      {access.edit && (
        <Button onClick={onEdit}>
          <PencilLine aria-hidden="true" />
          Edit challan
        </Button>
      )}
    </>
  );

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

  return (
    <WorkPage
      id="challan-detail"
      width="compact"
      view
      title={slashTitle(record.challanNo, record.partyName)}
      onBack={onBack}
      actions={actions}
      actionsClassName="job-detail-footer"
      danger={
        access.remove ? (
          <Button
            variant="destructive-outline"
            onClick={() => onDelete(record)}
          >
            <Trash aria-hidden="true" />
            Delete challan
          </Button>
        ) : undefined
      }
    >
      <RecordFigures label="Challan figures" figures={figures} />
      <RecordFacts facts={facts} />
      {record.challanType === "custom" ? (
        <RecordSection title="Items">{boxTables}</RecordSection>
      ) : (
        boxTables
      )}
    </WorkPage>
  );
}
