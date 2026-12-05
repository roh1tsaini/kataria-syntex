import { PencilLine, Printer, RotateCcwClock, Trash } from "lucide-react";
import { financialYearLabel } from "@kataria-syntex/shared/print-format";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import { packingBoxWeights } from "@kataria-syntex/shared/packing-challan-core";
import type { PackingRecord } from "@kataria-syntex/shared/packing-challan";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { KgValue, MutedValue } from "./detail-values";
import { MoreMenu, type MoreMenuItem } from "./more-menu";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { WorkPage } from "./work-page";
import "@/ui/styles/draft-forms.css";
import "@/ui/styles/job-work.css";
import { fmtInt } from "@kataria-syntex/shared/format";

function countText(count: number, one: string, many: string) {
  return `${fmtInt(count)} ${count === 1 ? one : many}`;
}

type PackingDetailsPageProps = {
  record: PackingRecord;
  /** Boxes already used in a challan or job send, from the shared edit lock. */
  lockedBoxIds: readonly string[];
  canManage: boolean;
  onBack: () => void;
  onEdit: () => void;
  onStickers: () => void;
  onHistory: () => void;
  onDelete: (record: PackingRecord) => void;
};

/**
 * The read-first packing page: the batch's total beside its box count, the
 * facts the entry actually holds, then one card per box. Printing and history
 * sit behind More; deleting waits alone at the end of the page.
 */
export function PackingDetailsPage({
  record,
  lockedBoxIds,
  canManage,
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
  const primary = canManage ? (
    <Button onClick={onEdit}>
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
                · {countText(record.totalBoxes, "box", "boxes")}
              </span>
              {record.rejectBoxes > 0 && (
                <Badge variant="warning" className="status-badge">
                  {countText(record.rejectBoxes, "reject", "rejects")}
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
      <section className="job-section" aria-label="Boxes">
        <h2 className="job-detail-title">Boxes</h2>
        {record.boxes.map((box, index) => {
          const weights = packingBoxWeights(
            box,
            record.tubeGrams,
            record.boxGrams,
          );
          const boxTitle = box.boxNo.trim() || `Box ${index + 1}`;
          return (
            <section className="job-batch" key={box.key} aria-label={boxTitle}>
              <div className="draft-row-head">
                <div className="draft-row-title">
                  <h3 className="form-section-title">{boxTitle}</h3>
                  {lockedBoxIds.includes(box.batchId) && (
                    <Badge variant="secondary" className="status-badge">
                      Used in challan
                    </Badge>
                  )}
                  {box.isReject && (
                    <Badge variant="warning" className="status-badge">
                      Reject
                    </Badge>
                  )}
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
