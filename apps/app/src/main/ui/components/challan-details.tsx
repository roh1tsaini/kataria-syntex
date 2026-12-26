import { PencilLine, Printer, Trash } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  challanRowWeights,
  challanTareBreakdown,
} from "@kataria-syntex/shared/challan-core";
import {
  financialYearDisplay,
  financialYearLabel,
} from "@kataria-syntex/shared/print-format";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import type { ChallanRecord } from "@kataria-syntex/shared/challan";
import { KgValue, MutedValue } from "./detail-values";
import { MoreMenu, type MoreMenuItem } from "./more-menu";
import { TareBreakdownTrigger } from "./tare-controls";
import { Button } from "./ui/button";
import { WorkPage } from "./work-page";
import { useWorkTabLabel } from "@/ui/lib/work-tab-label";
import "@/ui/styles/job-work.css";
import "@/ui/styles/draft-forms.css";
import { fmtInt } from "@kataria-syntex/shared/format";

type ChallanDetailsPageProps = {
  record: ChallanRecord;
  /** The masthead the printed document and the register row use. */
  typeTitle: string;
  onBack: () => void;
  onEdit: () => void;
  onPrint: () => void;
  onPrintTriplicate: () => void;
  onDelete: (record: ChallanRecord) => void;
};

/**
 * The read-first challan page: the document's net weight beside its row count,
 * the dispatch facts it actually holds, then one card per delivered row. The
 * print actions sit behind More; deleting waits alone at the end.
 */
export function ChallanDetailsPage({
  record,
  typeTitle,
  onBack,
  onEdit,
  onPrint,
  onPrintTriplicate,
  onDelete,
}: ChallanDetailsPageProps) {
  const financialYear = record.financialYear || financialYearLabel(record.date);
  useWorkTabLabel(
    record.challanType === "custom" ? "Custom challan" : "Delivery challan",
  );
  const facts: { label: string; value: ReactNode }[] = [
    ...(record.challanType !== "custom" && record.orderId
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
    ...(record.deliveryLocationTitle || record.deliveryLocationLabel
      ? [
          {
            label: "Address",
            value: (
              <span className="whitespace-pre-wrap wrap-anywhere">
                {record.deliveryLocationTitle && (
                  <strong className="font-medium">
                    {record.deliveryLocationTitle}
                  </strong>
                )}
                {record.deliveryLocationTitle &&
                  record.deliveryLocationLabel &&
                  "\n"}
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
      {primary}
    </>
  );
  return (
    <WorkPage
      id="challan-detail"
      width="compact"
      title={`${record.challanNo} · ${record.partyName}`}
      description={`${typeTitle} · ${fmtDay(record.date)} · ${financialYearDisplay(financialYear)}`}
      onBack={onBack}
      actions={actions}
      actionsClassName="job-detail-footer"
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
      <section className="job-section" aria-label="Items">
        <h2 className="job-detail-title">Items</h2>
        {record.rows.map((row, index) => {
          const weights = challanRowWeights(row, record.tareItems);
          const breakdown = challanTareBreakdown(row, record.tareItems);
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
                      <MutedValue>Undyed</MutedValue>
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
                    <TareBreakdownTrigger
                      breakdown={breakdown}
                      label={`Tare breakdown, ${itemTitle}`}
                    >
                      <KgValue kg={weights.lessKg} />
                    </TareBreakdownTrigger>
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
      <div className="job-detail-danger">
        <Button variant="destructive-outline" onClick={() => onDelete(record)}>
          <Trash aria-hidden="true" />
          Delete challan
        </Button>
      </div>
    </WorkPage>
  );
}
