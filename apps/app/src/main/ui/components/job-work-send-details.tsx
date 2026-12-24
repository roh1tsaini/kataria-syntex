import {
  ArrowLeftRight,
  CheckCircle2,
  PencilLine,
  Printer,
  RotateCcw,
  RotateCcwClock,
  Trash,
} from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { fmtDay, fmtKg, fmtInt } from "@kataria-syntex/shared/format";
import { financialYearLabel } from "@kataria-syntex/shared/print-format";
import {
  directRowWeights,
  roundKg3,
} from "@kataria-syntex/shared/challan-core";
import type { JobWorkSendRecord } from "@kataria-syntex/shared/challan";
import { useCloseJobWorkSend } from "@/lib/operation-queries";
import { useConfirm } from "./confirm-dialog";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { KgValue, MutedValue } from "./detail-values";
import { MoreMenu, type MoreMenuItem } from "./more-menu";
import { toast } from "./toast";
import { WorkPage } from "./work-page";
import { printJobWorkSendSlip } from "./job-work-send-form";
import "@/ui/styles/job-work.css";

/** The one pending badge every send list and detail shows. */
export function sendStatus(record: JobWorkSendRecord): {
  label: string;
  variant: "info" | "warning" | "success" | "secondary";
} {
  if (record.closedManually) return { label: "Closed", variant: "secondary" };
  if (record.pendingStatus === "completed")
    return { label: "Received", variant: "success" };
  if (record.pendingStatus === "partial")
    return { label: "Partial", variant: "warning" };
  return { label: "Pending", variant: "info" };
}

export function jobWorkSendPendingKg(record: JobWorkSendRecord): number {
  return roundKg3(
    Math.max(
      0,
      record.totalNetKg -
        ((record.receivedGoodKg ?? 0) + (record.receivedRejectKg ?? 0)),
    ),
  );
}

export function jobWorkSendPendingWarning(
  pendingKg: number,
  closing: boolean,
): string {
  return `${fmtKg(pendingKg)} kg is still pending. You can still ${closing ? "close" : "reopen"} this Job Work Challan.`;
}

export function JobWorkSendDetails({
  record,
  onBack,
  onEdit,
  onHistory,
  onDelete,
}: {
  record: JobWorkSendRecord;
  onBack: () => void;
  onEdit: () => void;
  onHistory: () => void;
  onDelete: (record: JobWorkSendRecord) => void;
}) {
  const navigate = useNavigate();
  const closeSend = useCloseJobWorkSend(record.companyId);
  const { confirm, dialog } = useConfirm();
  const status = sendStatus(record);
  const financialYear = record.financialYear || financialYearLabel(record.date);
  const receivedGood = record.receivedGoodKg ?? 0;
  const receivedReject = record.receivedRejectKg ?? 0;
  const pendingKg = jobWorkSendPendingKg(record);

  const print = () => {
    void printJobWorkSendSlip(record).catch((error: unknown) =>
      toast.error("Could not print the Job Work Challan", {
        description: friendlyError(error),
      }),
    );
  };

  const applyClosed = (closing: boolean) =>
    closeSend
      .mutateAsync({
        id: record.id,
        input: { revision: record.revision, closed: closing },
      })
      .then(() => {
        toast.success(
          closing ? "Job Work Challan closed" : "Job Work Challan reopened",
          {
            description: closing
              ? "It stops asking for pending returns."
              : "It asks for pending returns again.",
          },
        );
      })
      .catch((error: unknown) => {
        toast.error("Could not update the Job Work Challan", {
          description: friendlyError(error),
        });
        throw error;
      });

  const toggleClosed = () => {
    const closing = !record.closedManually;
    if (pendingKg <= 0) {
      void applyClosed(closing).catch(() => undefined);
      return;
    }
    void confirm({
      title: `${closing ? "Close" : "Reopen"} ${record.sendNo}?`,
      description: jobWorkSendPendingWarning(pendingKg, closing),
      confirmLabel: closing
        ? "Close Job Work Challan"
        : "Reopen Job Work Challan",
      onConfirm: () => applyClosed(closing),
    });
  };

  const moreItems: MoreMenuItem[] = [
    {
      id: "receive-back",
      label: "Receive back",
      icon: ArrowLeftRight,
      onSelect: () =>
        navigate(`/job-work?tab=received&task=new&sendId=${record.id}`),
    },
    {
      id: "print",
      label: "Print Job Work Challan",
      icon: Printer,
      onSelect: print,
    },
    {
      id: "close",
      label: record.closedManually
        ? "Reopen Job Work Challan"
        : "Close Job Work Challan",
      icon: record.closedManually ? RotateCcw : CheckCircle2,
      onSelect: toggleClosed,
      disabled: closeSend.isPending,
    },
    {
      id: "change-history",
      label: "Change history",
      icon: RotateCcwClock,
      onSelect: onHistory,
    },
  ];
  const primary = (
    <Button onClick={onEdit}>
      <PencilLine aria-hidden="true" />
      Edit Job Work Challan
    </Button>
  );
  const actions = (
    <>
      <MoreMenu items={moreItems} label="More Job Work Challan actions" />
      {primary}
    </>
  );

  return (
    <WorkPage
      id="job-work-send-detail"
      width="compact"
      title={`${record.sendNo} · ${record.jobWorkerName}`}
      description={`Sent ${fmtDay(record.date)} · ${financialYear}`}
      onBack={onBack}
      actions={actions}
      actionsClassName="job-detail-footer"
    >
      <section className="ui-surface job-summary" aria-label="Send summary">
        <div className="job-summary-head">
          <div className="job-summary-lead">
            <span className="job-summary-label">Net sent</span>
            <div className="job-summary-figure">
              <span className="job-summary-value">
                {fmtKg(record.totalNetKg)}{" "}
                <span className="receipt-weight-unit">kg</span>
              </span>
              <span className="job-summary-tail">
                · {fmtInt(record.totalRows)}{" "}
                {record.totalRows === 1 ? "row" : "rows"}
              </span>
              <Badge variant={status.variant}>{status.label}</Badge>
            </div>
            <p className="text-(length:--text-meta) text-muted-foreground">
              Gross <KgValue kg={record.totalGrossKg} /> · Tare{" "}
              <KgValue kg={record.totalLessKg} /> · {fmtInt(record.totalCones)}{" "}
              cones
            </p>
          </div>
        </div>
        <dl className="job-facts">
          <div>
            <dt>Received good</dt>
            <dd>
              <KgValue kg={receivedGood} />
            </dd>
          </div>
          <div>
            <dt>Received reject</dt>
            <dd>
              {receivedReject > 0 ? (
                <KgValue kg={receivedReject} />
              ) : (
                <MutedValue>None</MutedValue>
              )}
            </dd>
          </div>
          <div>
            <dt>Pending</dt>
            <dd>
              {pendingKg > 0 ? (
                <KgValue kg={pendingKg} />
              ) : (
                <MutedValue>Nothing pending</MutedValue>
              )}
            </dd>
          </div>
          <div>
            <dt>Order</dt>
            <dd>
              {record.orderId ? (
                <Link to={`/orders?task=detail:${record.orderId}`}>
                  {record.orderNo || "Open order"}
                </Link>
              ) : record.orderNo ? (
                record.orderNo
              ) : (
                <MutedValue>No order</MutedValue>
              )}
            </dd>
          </div>
          {record.deliveryLocationLabel && (
            <div>
              <dt>Delivery address</dt>
              <dd className="whitespace-pre-wrap wrap-anywhere">
                {record.deliveryLocationLabel}
              </dd>
            </div>
          )}
          <div>
            <dt>Received cones</dt>
            <dd>
              {(record.receivedCones ?? 0) > 0 ? (
                fmtInt(record.receivedCones ?? 0)
              ) : (
                <MutedValue>None</MutedValue>
              )}
            </dd>
          </div>
        </dl>
        {record.remarks && (
          <div className="job-remarks">
            <h3 className="job-fact-label">Remarks</h3>
            <p>{record.remarks}</p>
          </div>
        )}
      </section>

      <section className="job-section" aria-label="Sent rows">
        <h2 className="job-detail-title">Rows</h2>
        {record.rows.map((row, index) => {
          const weights = directRowWeights(row.grossKg, row.lessKg);
          return (
            <section
              className="job-batch"
              key={row.key}
              aria-label={`Row ${index + 1}`}
            >
              <div className="draft-row-head">
                <h3 className="form-section-title">Row {index + 1}</h3>
              </div>
              <dl className="job-facts">
                <div>
                  <dt>Box no</dt>
                  <dd>
                    {row.boxNo ? row.boxNo : <MutedValue>No box</MutedValue>}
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

      <div className="job-detail-danger">
        <Button variant="destructive-outline" onClick={() => onDelete(record)}>
          <Trash aria-hidden="true" />
          Delete Job Work Challan
        </Button>
      </div>
      {dialog}
    </WorkPage>
  );
}
