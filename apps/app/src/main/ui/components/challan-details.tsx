import { slashTitle } from "@/ui/components/heading-text";
import { useMemo, type ReactNode } from "react";
import { useQueries } from "@tanstack/react-query";
import { PencilLine, Printer, Trash } from "lucide-react";
import { Link } from "react-router-dom";
import { tareBreakdown } from "@kataria-syntex/shared/challan-core";
import { formatOrderNumber } from "@kataria-syntex/shared/orders-core";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import type { OrderRowItem } from "@kataria-syntex/shared/job-work-flow";
import {
  financialYearDisplay,
  financialYearLabel,
} from "@kataria-syntex/shared/print-format";
import { fmtDay, fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import type { ChallanRecord } from "@kataria-syntex/shared/challan";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { orderDetailQuery } from "@/lib/orders-queries";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import {
  badgeForFinishedByChallan,
  groupChallanRows,
} from "./challan-delivery-groups";
import { KgValue, MutedValue } from "./detail-values";
import { useAccess } from "@/ui/hooks/use-access";
import { MoreMenu, type MoreMenuItem } from "./more-menu";
import { TextBar } from "./motion";
import { SavedBoxTable } from "./saved-box-table";
import { TareWorking, tareItemText, totalTareText } from "./tare-controls";
import { computeBoxMetrics, sumBoxMetrics } from "@/ui/lib/weight-field";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { WorkPage } from "./work-page";
import { useWorkTabLabel } from "@/ui/lib/work-tab-label";
import "@/ui/styles/job-work.css";
import "@/ui/styles/draft-forms.css";
import "./challan-delivery.css";

type ChallanDetailsPageProps = {
  record: ChallanRecord;
  onBack: () => void;
  onEdit: () => void;
  onPrint: () => void;
  onPrintTriplicate: () => void;
  onDelete: (record: ChallanRecord) => void;
};

/**
 * Read-first challan detail page: net weight summary, dispatch facts, then
 * one card per lot/order group listing its weighed boxes.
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
  const phone = useFormFactor();
  const access = useAccess("challans");
  // Order numbers come from the order records, which need the Orders page.
  const ordersView = useAccess("orders").view;
  const financialYear = record.financialYear || financialYearLabel(record.date);
  useWorkTabLabel(record.typeName);

  const groups = useMemo(() => groupChallanRows(record.rows), [record.rows]);
  const finishedLineSet = useMemo(
    () => new Set(record.finishLineIds ?? []),
    [record.finishLineIds],
  );
  const orderIds = useMemo(
    () => [
      ...new Set(
        record.rows.flatMap((row) => (row.orderId ? [row.orderId] : [])),
      ),
    ],
    [record.rows],
  );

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
      if (detail) map.set(orderId, formatOrderNumber(detail.number));
    }
    const listEntries = appQueryClient.getQueriesData<{
      pages?: { orders: OrderRecord[] }[];
    }>({ queryKey: ["orders", account, record.companyId, "list"] });
    for (const [, data] of listEntries) {
      for (const page of data?.pages ?? []) {
        for (const order of page.orders) {
          if (orderIds.includes(order.id) && !map.has(order.id)) {
            map.set(order.id, formatOrderNumber(order.number));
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
          if (orderIds.includes(row.orderId) && !map.has(row.orderId)) {
            map.set(row.orderId, row.orderNo);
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
    if (loaded) return formatOrderNumber(loaded.number);
    const cached = cachedOrderNumbers.get(orderId);
    if (cached) return cached;
    if (ordersQueryEnabled && idx >= 0 && orderQueries[idx]?.isPending) {
      return <TextBar className="w-16" />;
    }
    return fallback;
  };

  const facts: { label: string; value: ReactNode }[] = [
    ...(record.tareItems.length > 0
      ? [
          {
            label: "Tare items",
            value: record.tareItems.map(tareItemText).join(", "),
          },
        ]
      : []),
    ...(ordersView && record.challanType !== "custom" && orderIds.length > 0
      ? [
          {
            label: orderIds.length === 1 ? "Order" : "Orders",
            value: (
              <span className="flex flex-wrap gap-x-1 gap-y-1">
                {orderIds.map((orderId, idx) => (
                  <span key={orderId}>
                    <Link
                      className="record-link"
                      to={`/orders?task=detail:${encodeURIComponent(orderId)}`}
                    >
                      {orderLinkLabel(
                        orderId,
                        orderIds.length === 1
                          ? "Open order"
                          : `Order ${idx + 1}`,
                      )}
                    </Link>
                    {idx < orderIds.length - 1 ? ", " : null}
                  </span>
                ))}
              </span>
            ),
          },
        ]
      : []),
    ...(record.deliveryLocationLabel
      ? [
          {
            label: "Address",
            value: (
              <span className="whitespace-pre-wrap wrap-anywhere">
                {record.deliveryLocationLabel}
              </span>
            ),
          },
        ]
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
  const primary = (
    <Button onClick={onEdit}>
      <PencilLine aria-hidden="true" />
      Edit challan
    </Button>
  );
  const actions = (
    <>
      <MoreMenu items={moreItems} label="More challan actions" />
      {access.edit && primary}
    </>
  );

  const weightTotals = useMemo(
    () =>
      sumBoxMetrics(
        record.rows.map((row) => computeBoxMetrics(row, record.tareItems)),
      ),
    [record],
  );
  const summaryTailParts = [
    `${fmtInt(record.totalRows)} ${record.totalRows === 1 ? "box" : "boxes"}`,
  ];
  if (record.totalCones > 0) {
    summaryTailParts.push(
      `${fmtInt(record.totalCones)} ${record.totalCones === 1 ? "cone" : "cones"}`,
    );
  }

  return (
    <WorkPage
      id="challan-detail"
      width="compact"
      title={slashTitle(record.challanNo, record.partyName)}
      description={`${record.typeName} · ${fmtDay(record.date)} · ${financialYearDisplay(financialYear)}`}
      onBack={onBack}
      actions={actions}
      actionsClassName="job-detail-footer"
    >
      <section
        className="ui-surface job-summary dc-summary-card"
        aria-label="Challan summary"
      >
        <div className="job-summary-head">
          <div className="job-summary-lead">
            <span className="job-summary-label">Total net</span>
            <div className="job-summary-figure">
              <span className="job-summary-value">
                {fmtKg(record.totalNetKg)}{" "}
                <span className="receipt-weight-unit">kg</span>
              </span>
              <span className="job-summary-tail">
                · {summaryTailParts.join(" · ")}
              </span>
            </div>
            <p className="text-(length:--text-meta) text-muted-foreground">
              Gross <KgValue kg={record.totalGrossKg} /> · Tare{" "}
              {totalTareText(weightTotals)} kg
            </p>
          </div>
        </div>
        {facts.length > 0 ? (
          <dl className="job-facts">
            {facts.map((fact) => (
              <div key={fact.label}>
                <dt>{fact.label}</dt>
                <dd>{fact.value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="job-detail-empty">No reference details recorded.</p>
        )}
        {record.remarks && (
          <div className="job-remarks">
            <h3 className="job-fact-label">Remarks</h3>
            <p>{record.remarks}</p>
          </div>
        )}
      </section>

      <section className="job-section" aria-label="Yarn">
        <h2 className="section-title">
          {record.challanType === "custom" ? "Items" : "Yarn"}
        </h2>
        {!phone ? (
          <SavedBoxTable
            label={record.challanType === "custom" ? "Items" : "Yarn"}
            groups={groups.map((group) => {
              const isFinished = Boolean(
                group.orderLineId && finishedLineSet.has(group.orderLineId),
              );
              return {
                key: group.key,
                lotNo: group.lotNo,
                denier: group.denier,
                color: group.colorLabel,
                note:
                  ordersView && group.orderId ? (
                    <span className="flex flex-wrap items-center gap-(--space-2)">
                      <Link
                        className="record-link"
                        to={`/orders?task=detail:${encodeURIComponent(group.orderId)}`}
                      >
                        {orderLinkLabel(group.orderId, "Order")}
                      </Link>
                      {isFinished && badgeForFinishedByChallan()}
                    </span>
                  ) : undefined,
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
              };
            })}
          />
        ) : (
          groups.map((group, index) => {
            const titleText = [group.denier, group.colorLabel]
              .filter(Boolean)
              .join(" · ");
            const showBags = group.rows.some((row) => Boolean(row.bags));
            const orderLabel = group.orderId
              ? orderLinkLabel(group.orderId, "Order")
              : null;
            const isFinished = Boolean(
              group.orderLineId && finishedLineSet.has(group.orderLineId),
            );
            const groupTitle = titleText || `Yarn ${index + 1}`;
            return (
              <section
                className="job-batch"
                key={group.key}
                aria-label={groupTitle}
              >
                <div className="dc-detail-group-head">
                  <h3 className="sub-title">{groupTitle}</h3>
                  <div className="dc-detail-badges">
                    {group.lotNo && (
                      <Badge variant="secondary">Lot {group.lotNo}</Badge>
                    )}
                    {ordersView && group.orderId && (
                      <Link
                        className="record-link text-(length:--text-dense)"
                        to={`/orders?task=detail:${encodeURIComponent(group.orderId)}`}
                      >
                        {orderLabel}
                      </Link>
                    )}
                    {isFinished && badgeForFinishedByChallan()}
                  </div>
                </div>

                <div className="dc-detail-table-wrap">
                  <table className="dc-detail-table">
                    <thead>
                      <tr>
                        <th scope="col">Box</th>
                        {showBags && <th scope="col">Bags</th>}
                        <th scope="col">Cones</th>
                        <th scope="col">Gross</th>
                        <th scope="col">Tare</th>
                        <th scope="col">Net</th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.rows.map((row) => {
                        const weights = tareBreakdown(row, record.tareItems);
                        return (
                          <tr key={row.key}>
                            <td>
                              {row.boxNo ? (
                                `${row.packType === "bag" ? "Bag " : ""}${row.boxNo}`
                              ) : (
                                <MutedValue>-</MutedValue>
                              )}
                            </td>
                            {showBags && (
                              <td>
                                {row.bags ? (
                                  row.bags
                                ) : (
                                  <MutedValue>-</MutedValue>
                                )}
                              </td>
                            )}
                            <td>
                              {row.cones ? (
                                row.cones
                              ) : (
                                <MutedValue>-</MutedValue>
                              )}
                            </td>
                            <td>{fmtKg(weights.grossKg)}</td>
                            <td>
                              <TareWorking
                                breakdown={weights}
                                label={`Total tare, box ${row.boxNo || row.key}`}
                              />
                            </td>
                            <td className="font-semibold text-foreground">
                              {fmtKg(weights.netKg)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="dc-detail-unit-note">Weights in kg.</p>
              </section>
            );
          })
        )}
      </section>

      {access.remove && (
        <div className="job-detail-danger">
          <Button
            variant="destructive-outline"
            onClick={() => onDelete(record)}
          >
            <Trash aria-hidden="true" />
            Delete challan
          </Button>
        </div>
      )}
    </WorkPage>
  );
}
