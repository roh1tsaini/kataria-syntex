import {
  fmtDay,
  fmtKg,
  workerArrivalDisplayNetKg,
  type WorkerArrivalRecord,
  type WorkerArrivalPage,
  type JobSend,
} from "@kataria-syntex/shared";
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
  const arrival = record.arrival;
  const net = workerArrivalDisplayNetKg(
    arrival.measurements.netKg,
    arrival.outputs.map((output) => output.measurements.netKg),
  );
  return (
    <WorkPage
      id="worker-arrival-details"
      width="compact"
      title={`Worker arrival · ${workerName}`}
      description={`${fmtDay(arrival.date)}${arrival.challanNo ? ` · ${arrival.challanNo}` : ""}`}
      onBack={onBack}
    >
      <dl className="job-facts">
        <div>
          <dt>Net received</dt>
          <dd>{net === null ? "Unknown" : `${fmtKg(net)} kg`}</dd>
        </div>
        <div>
          <dt>Original sends</dt>
          <dd>{arrivalMatchingLabel(record.matchingStatus)}</dd>
        </div>
      </dl>
      {arrival.outputs.map((output, index) => (
        <section
          className="job-batch"
          key={output.id}
          aria-label={`Arrival portion ${index + 1}`}
        >
          <h3 className="form-section-title">Portion {index + 1}</h3>
          <div className="flex flex-wrap gap-2">
            {output.recovered && (
              <Badge variant="outline">Missing-case allocation pending</Badge>
            )}
            <Badge variant="outline">
              {arrivalMatchingLabel(output.matchingStatus)}
            </Badge>
            <Badge variant="outline">
              {output.qcStatus === "failed"
                ? "Failed / keep separate"
                : output.qcStatus === "good"
                  ? "Good"
                  : "Quality not recorded"}
            </Badge>
          </div>
          <dl className="job-facts">
            <div>
              <dt>Actual portion net</dt>
              <dd>
                {output.measurements.netKg === null
                  ? "Unknown"
                  : `${fmtKg(output.measurements.netKg)} kg`}
              </dd>
            </div>
            <div>
              <dt>Cones / bags</dt>
              <dd>
                {output.cones ?? "Unknown"} / {output.bags ?? "Unknown"}
              </dd>
            </div>
            {output.measurements.grossKg !== null && (
              <div>
                <dt>Gross kg</dt>
                <dd>{fmtKg(output.measurements.grossKg)}</dd>
              </div>
            )}
            {output.measurements.tareKg !== null && (
              <div>
                <dt>Tare kg</dt>
                <dd>{fmtKg(output.measurements.tareKg)}</dd>
              </div>
            )}
            {output.lotNo && (
              <div>
                <dt>Lot no</dt>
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
            <p className="text-sm text-muted-foreground">
              This portion stays held until its original sends are matched.
            </p>
          )}
          {output.recovered && (
            <p className="text-sm text-muted-foreground">
              Recovered yarn; missing-case allocation is waiting for a manager.
              Stock can proceed after its original send, ownership, quality and
              quantity checks pass. No missing case or settlement has been
              changed automatically.
            </p>
          )}
          {output.sourceLinks.map((link) => {
            const send = sends.find((item) => item.id === link.sendId);
            return (
              <p className="text-sm" key={link.sendId}>
                {send?.number ?? "Original send"}
                {send ? ` · ${send.ownerName}` : ""}
                {link.netKg === null
                  ? " · Separate returned share unknown"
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
      {arrival.notes && (
        <p className="text-sm whitespace-pre-wrap wrap-anywhere">
          {arrival.notes}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Updated{" "}
        <time dateTime={record.updatedAt}>
          {new Date(record.updatedAt).toLocaleString()}
        </time>{" "}
        · Revision {record.revision}
      </p>
      {onEdit && (
        <div className="work-page-actions">
          <Button onClick={onEdit}>Match or update arrival</Button>
        </div>
      )}
    </WorkPage>
  );
}
