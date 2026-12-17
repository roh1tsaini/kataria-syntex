import {
  Copy,
  Link2Off,
  PencilLine,
  Printer,
  RotateCcwClock,
  Trash,
} from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { challanRowWeights } from "@kataria-syntex/shared/packing-challan-core";
import { financialYearLabel } from "@kataria-syntex/shared/print-format";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import type { ChallanRecord } from "@kataria-syntex/shared/packing-challan";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { KgValue, MutedValue } from "./detail-values";
import { MoreMenu, type MoreMenuItem } from "./more-menu";
import { Button } from "./ui/button";
import { WorkPage } from "./work-page";
import "@/ui/styles/job-work.css";
import { fmtInt } from "@kataria-syntex/shared/format";

type ChallanDetailsPageProps = {
  record: ChallanRecord;
  /** The masthead the printed document and the register row use. */
  typeTitle: string;
  canManage: boolean;
  onBack: () => void;
  onEdit: () => void;
  onPrint: () => void;
  onPrintTriplicate: () => void;
  onCopyLink: () => void;
  onTurnOffLink: () => void;
  onHistory: () => void;
  onDelete: (record: ChallanRecord) => void;
};

/**
 * The read-first challan page: the document's net weight beside its row count,
 * the dispatch facts it actually holds, then one card per delivered row. The
 * print and link actions sit behind More; deleting waits alone at the end.
 */
export function ChallanDetailsPage({
  record,
  typeTitle,
  canManage,
  onBack,
  onEdit,
  onPrint,
  onPrintTriplicate,
  onCopyLink,
  onTurnOffLink,
  onHistory,
  onDelete,
}: ChallanDetailsPageProps) {
  const phone = useFormFactor();
  const financialYear = record.financialYear || financialYearLabel(record.date);
  const facts: { label: string; value: ReactNode }[] = [
    ...(record.orderId
      ? [
          {
            label: "Order",
            value: (
              <Link
                className="record-link"
                to={`/orders?task=detail:${encodeURIComponent(record.orderId)}`}
              >
                {record.orderNo || "Open order"}
              </Link>
            ),
          },
        ]
      : []),
    ...(record.deliveryLocationLabel
      ? [{ label: "Delivery location", value: record.deliveryLocationLabel }]
      : []),
    ...(record.consigneeName
      ? [
          {
            label: "Consignee",
            value: record.consigneeAddress
              ? `${record.consigneeName} · ${record.consigneeAddress}`
              : record.consigneeName,
          },
        ]
      : []),
    ...(record.through ? [{ label: "Through", value: record.through }] : []),
    ...(record.broker ? [{ label: "Broker", value: record.broker }] : []),
    ...(record.vehicleNo
      ? [{ label: "Vehicle number", value: record.vehicleNo }]
      : []),
    ...(record.driver ? [{ label: "Driver", value: record.driver }] : []),
    ...(record.ppRrMrNo
      ? [{ label: "P/P / R.R / M.R. No.", value: record.ppRrMrNo }]
      : []),
    ...(record.lrNo ? [{ label: "L.R. No.", value: record.lrNo }] : []),
    ...(record.ewayBillNo
      ? [{ label: "E-way bill no", value: record.ewayBillNo }]
      : []),
    ...(record.buyersOrderNo
      ? [{ label: "Buyer's order number", value: record.buyersOrderNo }]
      : []),
    ...(record.invoiceNo
      ? [{ label: "Invoice number", value: record.invoiceNo }]
      : []),
    ...(record.hsnCode ? [{ label: "HSN code", value: record.hsnCode }] : []),
  ];
  const moreItems: MoreMenuItem[] = [
    { id: "print", label: "Print", icon: Printer, onSelect: onPrint },
    {
      id: "print-triplicate",
      label: "Print 3 copies",
      icon: Printer,
      onSelect: onPrintTriplicate,
    },
    ...(canManage
      ? [
          {
            id: "copy-link",
            label: "Copy link",
            icon: Copy,
            onSelect: onCopyLink,
          },
          {
            id: "turn-off-link",
            label: "Turn off link",
            icon: Link2Off,
            destructive: true,
            onSelect: onTurnOffLink,
          },
        ]
      : []),
    {
      id: "change-history",
      label: "Change history",
      icon: RotateCcwClock,
      onSelect: onHistory,
    },
  ];
  const primary = canManage ? (
    <Button onClick={onEdit}>
      <PencilLine aria-hidden="true" />
      Edit challan
    </Button>
  ) : null;
  const actions = (
    <>
      <MoreMenu items={moreItems} label="More challan actions" />
      {primary}
    </>
  );
  return (
    <WorkPage
      id="challan-detail"
      width="compact"
      title={`${record.challanNo} · ${record.partyName}`}
      description={`${typeTitle} · ${fmtDay(record.date)} · ${financialYear}`}
      onBack={onBack}
    >
      <section className="ui-surface job-summary" aria-label="Challan summary">
        <div className="job-summary-head">
          <div className="job-summary-lead">
            <span className="job-summary-label">Total net</span>
            <div className="job-summary-figure">
              <span className="job-summary-value">
                {fmtKg(record.totalNetKg)}{" "}
                <span className="receipt-weight-unit">kg</span>
              </span>
              <span className="job-summary-tail">
                · {fmtInt(record.totalRows)}{" "}
                {record.totalRows === 1 ? "row" : "rows"}
              </span>
            </div>
            <p className="text-(length:--text-meta) text-muted-foreground">
              Gross <KgValue kg={record.totalGrossKg} /> · Tare{" "}
              <KgValue kg={record.totalLessKg} />
            </p>
          </div>
          {!phone && <div className="job-summary-actions">{actions}</div>}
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
          <p className="job-detail-empty">
            No transport or reference details recorded.
          </p>
        )}
        {record.remarks && (
          <div className="job-remarks">
            <h3 className="job-fact-label">Remarks</h3>
            <p>{record.remarks}</p>
          </div>
        )}
      </section>
      <section className="job-section" aria-label="Items">
        <h2 className="job-detail-title">Items</h2>
        {record.rows.map((row, index) => {
          const weights = challanRowWeights(row);
          const itemTitle = `Item ${index + 1}`;
          return (
            <section className="job-batch" key={row.key} aria-label={itemTitle}>
              <h3 className="form-section-title">{itemTitle}</h3>
              <dl className="job-facts">
                <div>
                  <dt>Box no</dt>
                  <dd>
                    {row.boxNo ? (
                      row.boxNo
                    ) : row.sourceBatchId ? (
                      <MutedValue>Loose lot</MutedValue>
                    ) : (
                      <MutedValue>Not recorded</MutedValue>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Lot no</dt>
                  <dd>
                    {row.lotNo ? row.lotNo : <MutedValue>No lot</MutedValue>}
                  </dd>
                </div>
                <div>
                  <dt>Denier / quality</dt>
                  <dd>
                    {row.denier ? (
                      row.denier
                    ) : (
                      <MutedValue>Not recorded</MutedValue>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Color</dt>
                  <dd>
                    {row.colorLabel ? (
                      row.colorLabel
                    ) : (
                      <MutedValue>Undyed / Raw</MutedValue>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Bags</dt>
                  <dd>{row.bags ? row.bags : <MutedValue>None</MutedValue>}</dd>
                </div>
                <div>
                  <dt>Cones</dt>
                  <dd>
                    {row.cones ? row.cones : <MutedValue>None</MutedValue>}
                  </dd>
                </div>
                <div>
                  <dt>Gross weight</dt>
                  <dd>
                    <KgValue kg={weights.grossKg} />
                  </dd>
                </div>
                <div>
                  <dt>Tare weight</dt>
                  <dd>
                    <KgValue kg={weights.lessKg} />
                  </dd>
                </div>
                <div>
                  <dt>Net weight</dt>
                  <dd>
                    <KgValue kg={weights.netKg} />
                  </dd>
                </div>
              </dl>
            </section>
          );
        })}
      </section>
      {canManage && (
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
      {phone && (primary || moreItems.length > 0) && (
        <div className="work-page-actions job-detail-footer">{actions}</div>
      )}
    </WorkPage>
  );
}
