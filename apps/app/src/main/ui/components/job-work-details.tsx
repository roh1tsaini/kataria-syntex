import { useState } from "react";
import {
  fmtDay,
  fmtKg,
  pendingJobKg,
  type JobSend,
  type JobVersion,
} from "@kataria-syntex/shared";
import { friendlyError } from "@kataria-syntex/app-core";
import { fetchJobHistory } from "@/lib/business-api";
import { printJobChallan } from "@/lib/job-challan";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Button } from "./ui/button";
import { DialogIconButton } from "./icon-button";
import { ScreenNotice } from "./screen-notice";
import { RegisterFilterField } from "./register-controls";
import { LoadingButton } from "./loading-button";

export function JobWorkDetails({
  send,
  onClose,
  onReceive,
  canReceive,
}: {
  send: JobSend;
  onClose: () => void;
  onReceive: () => void;
  canReceive: boolean;
}) {
  const [versions, setVersions] = useState<JobVersion[] | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [printError, setPrintError] = useState<string | null>(null);
  const [printRows, setPrintRows] = useState("batches");
  const pendingKg = pendingJobKg(send);
  const print = async () => {
    setPrinting(true);
    setPrintError(null);
    try {
      await printJobChallan(send, printRows === "batches");
    } catch (err) {
      setPrintError(
        err instanceof Error
          ? err.message
          : "Could not open printing. Try again.",
      );
    } finally {
      setPrinting(false);
    }
  };
  const loadHistory = async () => {
    setLoadingHistory(true);
    setHistoryError(null);
    try {
      setVersions((await fetchJobHistory(send.companyId, send.id)).versions);
    } catch (err) {
      setHistoryError(friendlyError(err));
    } finally {
      setLoadingHistory(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !printing) onClose();
      }}
    >
      <DialogContent
        presentation="form"
        showCloseButton={false}
        className="job-dialog gap-0 overflow-hidden p-0"
      >
        <DialogHeader className="receipt-form-header">
          <div className="receipt-form-heading">
            <DialogTitle>
              {send.number} · {send.workerName}
            </DialogTitle>
            <DialogDescription>
              {fmtDay(send.date)} ·{" "}
              {pendingKg > 0
                ? "Yarn remains with this worker."
                : "All sent yarn has been received."}
            </DialogDescription>
          </div>
          <DialogIconButton
            className="receipt-form-close"
            disabled={printing}
          />
        </DialogHeader>
        <div className="job-form-content min-h-0 flex-1 overflow-y-auto">
          <dl className="job-facts">
            <div>
              <dt>Source lot / denier</dt>
              <dd>
                {send.lotNo ?? "No lot"} · {send.denier ?? "No denier"}
              </dd>
            </div>
            <div>
              <dt>Owner</dt>
              <dd>{send.ownerName}</dd>
            </div>
            <div>
              <dt>Sent net / gross / less</dt>
              <dd>
                {fmtKg(send.netKg)} / {fmtKg(send.grossKg)} /{" "}
                {fmtKg(send.lessKg)} kg
              </dd>
            </div>
            <div>
              <dt>Remaining sent weight</dt>
              <dd>{fmtKg(pendingKg)} kg</dd>
            </div>
            <div>
              <dt>Cones / bags sent</dt>
              <dd>
                {send.cones ?? "Not known"} / {send.bags}
              </dd>
            </div>
            <div>
              <dt>Return weight basis</dt>
              <dd>
                {send.kgBasis === "unknown"
                  ? "Basis unknown"
                  : send.kgBasis === "includes_tubes"
                    ? "Includes tubes"
                    : "Net yarn"}
              </dd>
            </div>
          </dl>
          {send.remarks && <p className="text-sm">{send.remarks}</p>}
          <section className="job-section">
            <h2 className="font-medium">Dye batches</h2>
            {send.rows.map((row, index) => (
              <div className="job-batch" key={row.id}>
                <h3 className="font-medium">
                  Batch {index + 1} · {row.colorName ?? "Color not planned"}
                </h3>
                <p className="text-sm text-muted-foreground">
                  {fmtKg(row.kg)} kg sent
                  {row.cones === null ? "" : ` · ${row.cones} cones`} ·{" "}
                  {row.bags} bags
                </p>
                <p className="text-sm">
                  {fmtKg(row.kg - row.coveredKg)} kg sent-weight portion pending
                  {row.cones === null
                    ? ""
                    : ` · ${row.cones - row.receivedCones} cones`}
                </p>
              </div>
            ))}
          </section>
          <section className="job-section">
            <h2 className="font-medium">Receipts ({send.receipts.length})</h2>
            {send.receipts.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No returns recorded yet.
              </p>
            ) : (
              send.receipts.map((receipt) => (
                <article className="job-batch" key={receipt.id}>
                  <h3 className="font-medium">
                    {fmtDay(receipt.date)}
                    {receipt.challanNo ? ` · ${receipt.challanNo}` : ""}
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Recorded by {receipt.byName}
                  </p>
                  {receipt.rows.map((row) => (
                    <div className="job-return-row" key={row.batchId}>
                      <p>
                        Batch{" "}
                        {send.rows.findIndex(
                          (source) => source.id === row.sendRowId,
                        ) + 1}{" "}
                        · {row.colorName ?? "Color not supplied"}
                        {row.lotNo ? ` · Lot ${row.lotNo}` : ""}
                      </p>
                      <p>
                        {row.cones === null
                          ? "Cones not supplied"
                          : `${row.cones} cones`}{" "}
                        · {fmtKg(row.coveredKg)} kg sent-weight portion covered
                      </p>
                      <p>
                        {row.returnedKg === null
                          ? `${fmtKg(row.stockKg)} kg carried forward · Weight not supplied`
                          : `${fmtKg(row.returnedKg)} kg returned · ${send.kgBasis === "unknown" ? "Basis unknown" : send.kgBasis === "includes_tubes" && (!send.tubeTare || row.cones === null) ? "Tube tare unknown" : `${fmtKg(row.stockKg)} kg net stock`}`}
                      </p>
                      {row.colorChanged && (
                        <p className="text-warning">
                          Returned color differs from plan.
                        </p>
                      )}
                    </div>
                  ))}
                </article>
              ))
            )}
          </section>
          <section className="job-section">
            <h2 className="font-medium">Challan</h2>
            <RegisterFilterField
              label="Challan rows"
              value={printRows}
              onChange={setPrintRows}
              options={[
                { value: "batches", label: "One row per dye batch" },
                { value: "summary", label: "One summary row" },
              ]}
            />
            <p className="text-sm text-muted-foreground">
              A5 Original and Duplicate. Choose a printer or Save as PDF in the
              print dialog.
            </p>
            {printError && (
              <ScreenNotice tone="error">{printError}</ScreenNotice>
            )}
            <LoadingButton
              variant="outline"
              loading={printing}
              onClick={() => {
                void print();
              }}
            >
              Print / Save PDF
            </LoadingButton>
          </section>
          <section className="job-section">
            <h2 className="font-medium">Entry history</h2>
            <LoadingButton
              loading={loadingHistory}
              variant="outline"
              onClick={() => {
                void loadHistory();
              }}
            >
              {versions ? "Refresh history" : "View history"}
            </LoadingButton>
            {historyError && (
              <ScreenNotice tone="error">{historyError}</ScreenNotice>
            )}
            {versions?.map((version) => (
              <details className="job-batch" key={version.version}>
                <summary>
                  Version {version.version} ·{" "}
                  {version.kind === "create" ? "Issued" : "Receipt recorded"} ·{" "}
                  {version.byName}
                </summary>
                <p className="text-xs text-muted-foreground">
                  {new Date(version.at).toLocaleString("en-IN")}
                </p>
                <p className="text-sm">
                  {version.data.receipts.length} receipts ·{" "}
                  {fmtKg(pendingJobKg(version.data))} kg sent-weight portion
                  pending
                </p>
                <dl className="job-facts">
                  <div>
                    <dt>Company / worker</dt>
                    <dd>
                      {version.data.companyName} · {version.data.workerName}
                    </dd>
                  </div>
                  <div>
                    <dt>Challan / date</dt>
                    <dd>
                      {version.data.number} · {fmtDay(version.data.date)}
                    </dd>
                  </div>
                  <div>
                    <dt>Owner / source lot</dt>
                    <dd>
                      {version.data.ownerName} ·{" "}
                      {version.data.lotNo ?? "No lot"}
                    </dd>
                  </div>
                  <div>
                    <dt>Issued net weight</dt>
                    <dd>{fmtKg(version.data.netKg)} kg</dd>
                  </div>
                  <div>
                    <dt>Gross / less</dt>
                    <dd>
                      {fmtKg(version.data.grossKg)} /{" "}
                      {fmtKg(version.data.lessKg)} kg
                    </dd>
                  </div>
                  <div>
                    <dt>Yarn / denier</dt>
                    <dd>
                      {version.data.material === "soft"
                        ? "Soft yarn"
                        : "Raw yarn"}{" "}
                      · {version.data.denier ?? "No denier"}
                    </dd>
                  </div>
                  <div>
                    <dt>Cones / bags</dt>
                    <dd>
                      {version.data.cones ?? "Not supplied"} /{" "}
                      {version.data.bags}
                    </dd>
                  </div>
                  <div>
                    <dt>Copied tube tare</dt>
                    <dd>
                      {version.data.tubeTare
                        ? `${version.data.tubeTare.name} · ${version.data.tubeTare.grams} g`
                        : "Not supplied"}
                    </dd>
                  </div>
                  <div>
                    <dt>Copied bag tare</dt>
                    <dd>
                      {version.data.bagTare
                        ? `${version.data.bagTare.name} · ${version.data.bagTare.grams} g`
                        : "Not supplied"}
                    </dd>
                  </div>
                </dl>
                {version.data.remarks && (
                  <p className="text-sm">{version.data.remarks}</p>
                )}
                {version.data.rows.map((row, index) => (
                  <p className="text-sm" key={row.id}>
                    Batch {index + 1} · {row.colorName ?? "No color"} ·{" "}
                    {fmtKg(row.kg - row.coveredKg)} kg pending
                  </p>
                ))}
                {version.data.receipts.map((receipt) => (
                  <div className="job-return-row" key={receipt.id}>
                    <p>
                      {fmtDay(receipt.date)} ·{" "}
                      {receipt.challanNo ?? "No worker challan"} ·{" "}
                      {receipt.byName}
                    </p>
                    {receipt.rows.map((row) => (
                      <p key={row.batchId}>
                        {row.colorName ?? "Color not supplied"} ·{" "}
                        {row.lotNo ?? "No worker lot"} ·{" "}
                        {row.cones === null
                          ? "Cones not supplied"
                          : `${row.cones} cones`}{" "}
                        · {fmtKg(row.coveredKg)} kg sent-weight portion covered
                        ·{" "}
                        {row.returnedKg === null
                          ? "Weight not supplied"
                          : `${fmtKg(row.returnedKg)} kg returned`}{" "}
                        · {fmtKg(row.stockKg)} kg stock
                        {row.colorChanged ? " · Color differs from plan" : ""}
                      </p>
                    ))}
                  </div>
                ))}
              </details>
            ))}
          </section>
        </div>
        <DialogFooter
          presentation="form"
          className="m-0 flex-wrap rounded-none"
        >
          <Button variant="outline" onClick={onClose} disabled={printing}>
            Close
          </Button>
          {pendingKg > 0 && (
            <Button disabled={!canReceive || printing} onClick={onReceive}>
              Receive yarn
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
