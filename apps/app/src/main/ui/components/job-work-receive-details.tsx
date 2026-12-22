import {
  FileSpreadsheet,
  PackageCheck,
  PencilLine,
  RotateCcwClock,
  Trash,
} from "lucide-react";
import { Link } from "react-router-dom";
import { fmtCount, fmtDay, fmtKg, fmtInt } from "@kataria-syntex/shared/format";
import { financialYearLabel } from "@kataria-syntex/shared/print-format";
import {
  packingBoxTareBreakdown,
  packingBoxWeights,
} from "@kataria-syntex/shared/packing-challan-core";
import type { JobWorkReceiveRecord } from "@kataria-syntex/shared/packing-challan";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { KgValue, MutedValue } from "./detail-values";
import { MoreMenu, type MoreMenuItem } from "./more-menu";
import { ScreenNotice } from "./screen-notice";
import { TareBreakdownTrigger } from "./tare-controls";
import { WorkPage } from "./work-page";
import "@/ui/styles/job-work.css";

export function JobWorkReceiveDetails({
  record,
  lockedBoxIds,
  linkedSendSentKg,
  linkedSendCumulativeReceivedKg,
  onBack,
  onEdit,
  onHistory,
  onDelete,
}: {
  record: JobWorkReceiveRecord;
  lockedBoxIds: readonly string[];
  /** Total sent weight of the linked sends, when the detail response has it. */
  linkedSendSentKg?: number;
  /** Cumulative received weight across every live receive on those sends. */
  linkedSendCumulativeReceivedKg?: number;
  onBack: () => void;
  onEdit: () => void;
  onHistory: () => void;
  onDelete: (record: JobWorkReceiveRecord) => void;
}) {
  const financialYear = record.financialYear || financialYearLabel(record.date);
  const packedKg = record.packedKg ?? 0;
  const remainingKg = record.remainingToPackKg ?? record.totalGoodKg;
  const locked = new Set(lockedBoxIds);
  const sentKg = typeof linkedSendSentKg === "number" ? linkedSendSentKg : null;
  const cumulativeReceivedKg =
    typeof linkedSendCumulativeReceivedKg === "number"
      ? linkedSendCumulativeReceivedKg
      : null;
  const overReceiptNotice =
    record.sendLinks.length > 0 &&
    sentKg !== null &&
    cumulativeReceivedKg !== null &&
    cumulativeReceivedKg > sentKg
      ? `Received ${fmtKg(cumulativeReceivedKg)} kg across linked receives, above ${fmtKg(sentKg)} kg sent. Review linked receives or edit this entry.`
      : null;

  const moreItems: MoreMenuItem[] = [
    {
      id: "change-history",
      label: "Change history",
      icon: RotateCcwClock,
      onSelect: onHistory,
    },
  ];
  const packAction = record.alreadyPacked ? (
    <Button
      nativeButton={false}
      render={
        <Link
          to={`/challans?task=new&receiveId=${encodeURIComponent(record.id)}`}
        />
      }
    >
      <FileSpreadsheet aria-hidden="true" />
      Make challan
    </Button>
  ) : remainingKg > 0 ? (
    <Button
      nativeButton={false}
      render={<Link to={`/packing?task=new&receiveId=${record.id}`} />}
    >
      <PackageCheck aria-hidden="true" />
      Pack
    </Button>
  ) : null;
  const primary = (
    <Button variant="outline" onClick={onEdit}>
      <PencilLine aria-hidden="true" />
      Edit receive
    </Button>
  );
  const actions = (
    <>
      {packAction}
      <MoreMenu items={moreItems} label="More receive actions" />
      {primary}
    </>
  );

  return (
    <WorkPage
      id="job-work-receive-detail"
      width="compact"
      title={`${record.receiveNo} · ${record.jobWorkerName}`}
      description={`Received ${fmtDay(record.date)} · ${financialYear}`}
      onBack={onBack}
      actions={actions}
      actionsClassName="job-detail-footer"
    >
      {overReceiptNotice && (
        <ScreenNotice tone="warning">{overReceiptNotice}</ScreenNotice>
      )}
      <section className="ui-surface job-summary" aria-label="Receive summary">
        <div className="job-summary-head">
          <div className="job-summary-lead">
            <span className="job-summary-label">Good received</span>
            <div className="job-summary-figure">
              <span className="job-summary-value">
                {fmtKg(record.totalGoodKg)}{" "}
                <span className="receipt-weight-unit">kg</span>
              </span>
              <span className="job-summary-tail">
                · {fmtInt(record.totalRows)}{" "}
                {record.totalRows === 1 ? "row" : "rows"}
              </span>
              {record.alreadyPacked && (
                <Badge variant="success">Already packed</Badge>
              )}
            </div>
            <p className="text-(length:--text-meta) text-muted-foreground">
              Reject <KgValue kg={record.totalRejectKg} /> · Net{" "}
              <KgValue kg={record.totalNetKg} /> ·{" "}
              {fmtCount(record.totalCones, "cone", "cones")}
            </p>
          </div>
        </div>
        <dl className="job-facts">
          <div>
            <dt>Packed</dt>
            <dd>
              {packedKg > 0 ? (
                <KgValue kg={packedKg} />
              ) : (
                <MutedValue>Nothing yet</MutedValue>
              )}
            </dd>
          </div>
          <div>
            <dt>Remaining to pack</dt>
            <dd>
              {remainingKg > 0 ? (
                <KgValue kg={remainingKg} />
              ) : (
                <MutedValue>All packed</MutedValue>
              )}
            </dd>
          </div>
          <div>
            <dt>Worker challan no</dt>
            <dd>
              {record.workerChallanNo ? (
                record.workerChallanNo
              ) : (
                <MutedValue>Not recorded</MutedValue>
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
          <div>
            <dt>Linked sends</dt>
            <dd>
              {record.sendLinks.length === 0 ? (
                <MutedValue>No linked send</MutedValue>
              ) : (
                <span className="flex flex-wrap gap-x-(--space-inline) gap-y-(--space-unit)">
                  {record.sendLinks.map((link) => (
                    <Link
                      key={link.sendId}
                      to={`/job-work?tab=sent&record=${link.sendId}`}
                    >
                      {link.sendNo || "Send"}
                    </Link>
                  ))}
                </span>
              )}
            </dd>
          </div>
          <div>
            <dt>Tare items</dt>
            <dd>
              {record.tareItems.length > 0 ? (
                record.tareItems.map((item) => item.label).join(", ")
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

      <section className="job-section" aria-label="Received rows">
        <h2 className="job-detail-title">Rows</h2>
        {record.rows.map((row, index) => {
          const weights = packingBoxWeights(row, record.tareItems);
          const breakdown = packingBoxTareBreakdown(row, record.tareItems);
          const rowLabel = row.boxNo || `Row ${index + 1}`;
          const used = row.batchId ? locked.has(row.batchId) : false;
          return (
            <section
              className="job-batch"
              key={row.key}
              aria-label={row.boxNo ? `Box ${row.boxNo}` : `Row ${index + 1}`}
            >
              <div className="draft-row-head">
                <div className="draft-row-title">
                  <h3 className="form-section-title">
                    {row.boxNo || `Row ${index + 1}`}
                  </h3>
                  {row.isReject && (
                    <Badge variant="warning" className="status-badge">
                      Reject
                    </Badge>
                  )}
                  {used && (
                    <Badge variant="secondary" className="status-badge">
                      Used on a challan
                    </Badge>
                  )}
                </div>
              </div>
              <dl className="job-facts">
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
                    <TareBreakdownTrigger
                      breakdown={breakdown}
                      label={`Tare breakdown, ${rowLabel}`}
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
                {row.isReject && (
                  <div>
                    <dt>Reject note</dt>
                    <dd>
                      {row.rejectNote ? (
                        row.rejectNote
                      ) : (
                        <MutedValue>No note</MutedValue>
                      )}
                    </dd>
                  </div>
                )}
              </dl>
            </section>
          );
        })}
      </section>

      <div className="job-detail-danger">
        <Button variant="destructive-outline" onClick={() => onDelete(record)}>
          <Trash aria-hidden="true" />
          Delete receive
        </Button>
      </div>
    </WorkPage>
  );
}

export default JobWorkReceiveDetails;
