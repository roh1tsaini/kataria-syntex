import {
  FileText,
  PencilLine,
  Printer,
  RotateCcwClock,
  Send,
  Trash,
} from "lucide-react";
import { Link } from "react-router-dom";
import { financialYearLabel } from "@kataria-syntex/shared/print-format";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import { packingBoxWeights } from "@kataria-syntex/shared/packing-challan-core";
import type { BoxAllocationStatus } from "@kataria-syntex/shared/packing-challan-core";
import type { PackingRecord } from "@kataria-syntex/shared/packing-challan";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { KgValue, MutedValue } from "./detail-values";
import { MoreMenu, type MoreMenuItem } from "./more-menu";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { WorkPage } from "./work-page";
import "@/ui/styles/draft-forms.css";
import "@/ui/styles/job-work.css";
import { fmtCount, fmtInt } from "@kataria-syntex/shared/format";

type PackingDetailsPageProps = {
  record: PackingRecord;
  /** Boxes already used in a challan or job send, from the shared edit lock. */
  lockedBoxIds: readonly string[];
  /** Live box statuses from the register row, keyed by batch id. */
  boxStatusesByBatchId?: ReadonlyMap<string, BoxAllocationStatus>;
  canManage: boolean;
  canSendToJobWork?: boolean;
  canMakeChallan?: boolean;
  onBack: () => void;
  onEdit: () => void;
  onStickers: () => void;
  onHistory: () => void;
  onDelete: (record: PackingRecord) => void;
};

const BOX_STATUS_LABELS: Record<BoxAllocationStatus["status"], string> = {
  available: "Available",
  sent_to_jw: "Sent to job worker",
  on_challan: "On challan",
  reject: "Reject",
};

function boxStatusBadge(status: BoxAllocationStatus) {
  const label = BOX_STATUS_LABELS[status.status];
  const badge = (
    <Badge
      variant={
        status.status === "reject"
          ? "warning"
          : status.status === "available"
            ? "outline"
            : "secondary"
      }
      className="status-badge"
    >
      {status.refNo ? `${label} · ${status.refNo}` : label}
    </Badge>
  );
  if (!status.refId || !status.refKind) return badge;
  const href =
    status.refKind === "job_work_send"
      ? `/job-work?tab=sent&record=${encodeURIComponent(status.refId)}`
      : `/challans?record=${encodeURIComponent(status.refId)}`;
  return (
    <Link className="record-link" to={href}>
      {badge}
    </Link>
  );
}

/**
 * The read-first packing page: the batch's total beside its box count, the
 * facts the entry actually holds, then one card per box. Printing and history
 * sit behind More; deleting waits alone at the end of the page.
 */
export function PackingDetailsPage({
  record,
  lockedBoxIds,
  boxStatusesByBatchId,
  canManage,
  canSendToJobWork = false,
  canMakeChallan = false,
  onBack,
  onEdit,
  onStickers,
  onHistory,
  onDelete,
}: PackingDetailsPageProps) {
  const phone = useFormFactor();
  const title = record.lotNo || "Packing entry";
  const financialYear = record.financialYear || financialYearLabel(record.date);
  // Stickers print per packed box, so an all-reject entry offers none.
  const printable = record.boxes.some((box) => !box.isReject);
  const statusFor = (
    box: PackingRecord["boxes"][number],
  ): BoxAllocationStatus => {
    const known = boxStatusesByBatchId?.get(box.batchId);
    const locked = lockedBoxIds.includes(box.batchId);
    // A lock is fresher than a register row that still says available.
    if (known && !(locked && known.status === "available")) return known;
    if (box.isReject)
      return { status: "reject", refId: null, refNo: null, refKind: null };
    if (locked)
      return { status: "on_challan", refId: null, refNo: null, refKind: null };
    return { status: "available", refId: null, refNo: null, refKind: null };
  };
  let availableBoxes = 0;
  let availableNetKg = 0;
  for (const box of record.boxes) {
    if (statusFor(box).status !== "available") continue;
    availableBoxes += 1;
    availableNetKg += packingBoxWeights(
      box,
      record.tubeGrams,
      record.boxGrams,
    ).netKg;
  }
  const moreItems: MoreMenuItem[] = [
    ...(printable
      ? [
          {
            id: "stickers",
            label: "Print stickers",
            icon: Printer,
            onSelect: onStickers,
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
  // One filled primary per screen: Send to job worker when it can go,
  // otherwise Make challan, otherwise Edit packing. Every other action steps
  // back to the outline style beside the more menu.
  const canSend = canSendToJobWork && availableBoxes > 0;
  const canChallan = canMakeChallan && availableBoxes > 0;
  const primary = canManage ? (
    <Button
      variant={canSend || canChallan ? "outline" : "default"}
      onClick={onEdit}
    >
      <PencilLine aria-hidden="true" />
      Edit packing
    </Button>
  ) : null;
  const actions = (
    <>
      <MoreMenu items={moreItems} label="More packing actions" />
      {primary}
    </>
  );
  return (
    <WorkPage
      id="packing-detail"
      width="compact"
      title={title}
      description={`Packed ${fmtDay(record.date)} · ${financialYear}`}
      onBack={onBack}
    >
      <section className="ui-surface job-summary" aria-label="Packing summary">
        <div className="job-summary-head">
          <div className="job-summary-lead">
            <span className="job-summary-label">Total net</span>
            <div className="job-summary-figure">
              <span className="job-summary-value">
                {fmtKg(record.totalNetKg)}{" "}
                <span className="receipt-weight-unit">kg</span>
              </span>
              <span className="job-summary-tail">
                · {fmtCount(record.totalBoxes, "box", "boxes")}
              </span>
              {record.rejectBoxes > 0 && (
                <Badge variant="warning" className="status-badge">
                  {fmtCount(record.rejectBoxes, "reject", "rejects")}
                </Badge>
              )}
            </div>
            <p className="text-(length:--text-meta) text-muted-foreground">
              Gross <KgValue kg={record.totalGrossKg} /> · Tare{" "}
              <KgValue kg={record.totalLessKg} />
            </p>
          </div>
          {!phone && <div className="job-summary-actions">{actions}</div>}
        </div>
        <dl className="job-facts">
          <div>
            <dt>Customer</dt>
            <dd>
              {record.customerName ? (
                record.customerName
              ) : (
                <MutedValue>None</MutedValue>
              )}
            </dd>
          </div>
          <div>
            <dt>Shade</dt>
            <dd>
              {record.colorLabel ? (
                record.colorLabel
              ) : (
                <MutedValue>Undyed / Raw</MutedValue>
              )}
            </dd>
          </div>
          <div>
            <dt>Denier / quality</dt>
            <dd>
              {record.denier ? (
                record.denier
              ) : (
                <MutedValue>Not recorded</MutedValue>
              )}
            </dd>
          </div>
          <div>
            <dt>Total cones</dt>
            <dd>{fmtInt(record.totalCones)}</dd>
          </div>
          <div>
            <dt>Available</dt>
            <dd>
              {availableBoxes} {availableBoxes === 1 ? "box" : "boxes"} ·{" "}
              {fmtKg(availableNetKg)} kg
            </dd>
          </div>
          <div>
            <dt>Tube tare</dt>
            <dd>
              {record.tubeTareLabel ? (
                record.tubeTareLabel
              ) : (
                <MutedValue>None</MutedValue>
              )}
            </dd>
          </div>
          <div>
            <dt>Box tare</dt>
            <dd>
              {record.boxTareLabel ? (
                record.boxTareLabel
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
      {availableBoxes > 0 && (canSendToJobWork || canMakeChallan) && (
        <div className="flex flex-wrap items-center gap-(--space-inline)">
          {canSendToJobWork && (
            <Button
              nativeButton={false}
              render={
                <Link
                  to={`/job-work?tab=sent&task=new&packingId=${encodeURIComponent(record.id)}`}
                />
              }
            >
              <Send aria-hidden="true" />
              Send to job worker
            </Button>
          )}
          {canMakeChallan && (
            <Button
              variant={canSend ? "outline" : "default"}
              nativeButton={false}
              render={
                <Link
                  to={`/challans?task=new&packingId=${encodeURIComponent(record.id)}`}
                />
              }
            >
              <FileText aria-hidden="true" />
              Make challan
            </Button>
          )}
        </div>
      )}
      <section className="job-section" aria-label="Boxes">
        <h2 className="job-detail-title">Boxes</h2>
        {record.boxes.map((box, index) => {
          const weights = packingBoxWeights(
            box,
            record.tubeGrams,
            record.boxGrams,
          );
          const boxTitle = box.boxNo.trim() || `Box ${index + 1}`;
          const status = statusFor(box);
          return (
            <section className="job-batch" key={box.key} aria-label={boxTitle}>
              <div className="draft-row-head">
                <div className="draft-row-title">
                  <h3 className="form-section-title">{boxTitle}</h3>
                  {boxStatusBadge(status)}
                </div>
              </div>
              <dl className="job-facts">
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
                <div>
                  <dt>Cones</dt>
                  <dd>{fmtInt(weights.cones)}</dd>
                </div>
                {box.rejectNote.trim() && (
                  <div>
                    <dt>Reject note</dt>
                    <dd>{box.rejectNote}</dd>
                  </div>
                )}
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
            Delete packing
          </Button>
        </div>
      )}
      {phone && (primary || moreItems.length > 0) && (
        <div className="work-page-actions job-detail-footer">{actions}</div>
      )}
    </WorkPage>
  );
}
