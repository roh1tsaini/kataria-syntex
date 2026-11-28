import {
  fmtDay,
  fmtKg,
  workerArrivalDisplayNetKg,
  type WorkerArrivalRecord,
  type WorkerArrivalPage,
  type JobSend,
} from "@kataria-syntex/shared";
import { fmtRelativeTime } from "@kataria-syntex/app-core";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { WorkPage } from "./work-page";
import { Button } from "./ui/button";
import { Badge } from "./ui/badge";
import "@/ui/styles/job-work.css";

export const arrivalMatchingLabel = (
  status: WorkerArrivalRecord["matchingStatus"],
) =>
  status === "matched"
    ? "Matched"
    : status === "partially_matched"
      ? "Partly matched"
      : "Needs matching";

/** Present a freshly read arrival in the register without guessing its status. */
export function arrivalRegisterRow(
  record: WorkerArrivalRecord,
): WorkerArrivalPage["arrivals"][number] {
  const { arrival } = record;
  return {
    id: arrival.id,
    companyId: arrival.companyId,
    workerId: arrival.workerId,
    date: arrival.date,
    challanNo: arrival.challanNo,
    ...(arrival.workerInvoiceNo
      ? { workerInvoiceNo: arrival.workerInvoiceNo }
      : {}),
    notes: arrival.notes,
    netKg: workerArrivalDisplayNetKg(
      arrival.measurements.netKg,
      arrival.outputs.map((output) => output.measurements.netKg),
    ),
    revision: record.revision,
    matchingStatus: record.matchingStatus,
    portionCount: arrival.outputs.length,
    pendingRecoveryPortionCount: arrival.outputs.filter(
      (output) => output.recovered,
    ).length,
    uncheckedPortionCount: arrival.outputs.filter(
      (output) => output.qcStatus === "unchecked",
    ).length,
    failedPortionCount: arrival.outputs.filter(
      (output) => output.qcStatus === "failed",
    ).length,
  };
}

export function WorkerArrivalDetails({
  record,
  sends,
  workerName,
  onBack,
  onEdit,
}: {
  record: WorkerArrivalRecord;
  sends: JobSend[];
  workerName: string;
  onBack: () => void;
  onEdit?: () => void;
}) {
  const phone = useFormFactor();
  const arrival = record.arrival;
  const net = workerArrivalDisplayNetKg(
    arrival.measurements.netKg,
    arrival.outputs.map((output) => output.measurements.netKg),
  );
  const edited = fmtRelativeTime(record.updatedAt, { freshLabel: "just now" });
  const matchingVariant =
    record.matchingStatus === "matched"
      ? ("success" as const)
      : record.matchingStatus === "needs_matching"
        ? ("warning" as const)
        : ("default" as const);
  const primary = onEdit ? (
    <Button onClick={onEdit}>Match or update arrival</Button>
  ) : null;
  return (
    <WorkPage
      id="worker-arrival-details"
      width="compact"
      title={`Worker arrival · ${workerName}`}
      description={[
        fmtDay(arrival.date),
        arrival.challanNo ? `Challan ${arrival.challanNo}` : null,
        arrival.workerInvoiceNo ? `Inv ${arrival.workerInvoiceNo}` : null,
      ]
        .filter(Boolean)
        .join(" · ")}
      onBack={onBack}
    >
      <section className="ui-surface job-summary" aria-label="Arrival summary">
        <div className="job-summary-head">
          <div className="job-summary-lead">
            <span className="job-summary-label">Net received</span>
            <div className="job-summary-figure">
              <span
                className={
                  net === null
                    ? "job-summary-value text-muted-foreground"
                    : "job-summary-value"
                }
              >
                {net === null ? (
                  "Unknown"
                ) : (
                  <>
                    {fmtKg(net)} <span className="receipt-weight-unit">kg</span>
                  </>
                )}
              </span>
              <Badge variant={matchingVariant} className="status-badge">
                {arrivalMatchingLabel(record.matchingStatus)}
              </Badge>
            </div>
          </div>
          {!phone && primary && (
            <div className="job-summary-actions">{primary}</div>
          )}
        </div>
        <dl className="job-facts">
          <div>
            <dt>Arrival date</dt>
            <dd>{fmtDay(arrival.date)}</dd>
          </div>
          <div>
            <dt>Worker challan</dt>
            <dd
              className={
                arrival.challanNo ? undefined : "text-muted-foreground"
              }
            >
              {arrival.challanNo || "No challan"}
            </dd>
          </div>
          <div>
            <dt>Portions</dt>
            <dd>{arrival.outputs.length}</dd>
          </div>
          {arrival.workerInvoiceNo && (
            <div>
              <dt>Worker invoice no</dt>
              <dd className="record-id">{arrival.workerInvoiceNo}</dd>
            </div>
          )}
        </dl>
        {arrival.notes && (
          <div className="job-remarks">
            <h3 className="job-fact-label">Notes</h3>
            <p>{arrival.notes}</p>
          </div>
        )}
      </section>
      {arrival.outputs.map((output, index) => (
        <section
          className="job-batch"
          key={output.id}
          aria-label={`Arrival portion ${index + 1}`}
        >
          <h3 className="job-detail-title">Portion {index + 1}</h3>
          <div className="flex flex-wrap gap-2">
            <Badge variant="outline" className="status-badge">
              {arrivalMatchingLabel(output.matchingStatus)}
            </Badge>
            <Badge
              variant={
                output.qcStatus === "failed"
                  ? "destructive"
                  : output.qcStatus === "good"
                    ? "success"
                    : "secondary"
              }
              className="status-badge"
            >
              {output.qcStatus === "failed"
                ? "Failed / keep separate"
                : output.qcStatus === "good"
                  ? "Good"
                  : "QC not recorded"}
            </Badge>
          </div>
          <dl className="job-facts">
            <div>
              <dt>Actual portion net</dt>
              <dd
                className={
                  output.measurements.netKg === null
                    ? "text-muted-foreground"
                    : undefined
                }
              >
                {output.measurements.netKg === null
                  ? "Unknown"
                  : `${fmtKg(output.measurements.netKg)} kg`}
              </dd>
            </div>
            <div>
              <dt>Cones</dt>
              <dd
                className={
                  output.cones === null ? "text-muted-foreground" : undefined
                }
              >
                {output.cones === null ? "Unknown" : output.cones}
              </dd>
            </div>
            <div>
              <dt>Bags</dt>
              <dd
                className={
                  output.bags === null ? "text-muted-foreground" : undefined
                }
              >
                {output.bags === null ? "Unknown" : output.bags}
              </dd>
            </div>
            {output.measurements.grossKg !== null && (
              <div>
                <dt>Gross</dt>
                <dd>{fmtKg(output.measurements.grossKg)} kg</dd>
              </div>
            )}
            {output.measurements.tareKg !== null && (
              <div>
                <dt>Tare</dt>
                <dd>{fmtKg(output.measurements.tareKg)} kg</dd>
              </div>
            )}
            {output.lotNo && (
              <div>
                <dt>Lot number</dt>
                <dd>{output.lotNo}</dd>
              </div>
            )}
            {output.denier && (
              <div>
                <dt>Denier</dt>
                <dd>{output.denier}</dd>
              </div>
            )}
          </dl>
          {output.matchingStatus === "needs_matching" && (
            <p className="text-(length:--text-body) text-muted-foreground">
              This portion stays held until its original sends are matched.
            </p>
          )}
          {output.recovered && (
            <p className="text-(length:--text-body) text-muted-foreground">
              Recovered missing yarn.
            </p>
          )}
          {output.gainKg !== null && output.gainKg !== undefined && (
            <p className="text-(length:--text-body) text-muted-foreground tabular-nums">
              Gain yarn: {fmtKg(output.gainKg)} kg (quantity only)
            </p>
          )}
          {output.sourceLinks.map((link) => {
            const send = sends.find((item) => item.id === link.sendId);
            return (
              <p className="text-(length:--text-body)" key={link.sendId}>
                {send?.number ?? "Original send"}
                {send ? ` · ${send.ownerName}` : ""}
                {link.netKg === null
                  ? " · Share of return not split"
                  : ` · ${fmtKg(link.netKg)} kg returned share`}
                {link.coneRelation === "same"
                  ? " · Same physical cones"
                  : link.coneRelation === "changed"
                    ? " · Rewound / different cones"
                    : ""}
              </p>
            );
          })}
        </section>
      ))}
      <p className="text-(length:--text-meta) text-muted-foreground">
        Last edited{" "}
        <time dateTime={record.updatedAt} title={edited.exact}>
          {edited.text}
        </time>
      </p>
      {phone && primary && (
        <div className="work-page-actions job-detail-footer">{primary}</div>
      )}
    </WorkPage>
  );
}
