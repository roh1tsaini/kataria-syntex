import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  canWork,
  fmtDay,
  fmtKg,
  type JobSend,
  type JobVersion,
  type WorkerSendBalanceRecord,
} from "@kataria-syntex/shared";
import { friendlyError, useAuth } from "@kataria-syntex/app-core";
import {
  createJobChallanLink,
  fetchJobHistory,
  revokeJobChallanLink,
} from "@/lib/business-api";
import { printJobChallan, shareJobChallan } from "@/lib/job-challan";
import { copyText, whatsAppShare } from "@/lib/platform";
import { toast } from "@/ui/components/toast";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { WorkPage } from "./work-page";
import { Button } from "./ui/button";
import { ScreenNotice } from "./screen-notice";
import { RegisterFilterField } from "./register-controls";
import { LoadingButton } from "./loading-button";
import { WorkerResponsibilityPanel } from "./worker-responsibility-panel";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import "@/ui/styles/job-work.css";

export function JobWorkDetails({
  send,
  balance,
  onBack,
  onReceive,
  canReceive,
  onRefresh,
  initialCompletionReview = false,
}: {
  send: JobSend;
  balance: WorkerSendBalanceRecord;
  onBack: () => void;
  onReceive: () => void;
  canReceive: boolean;
  onRefresh: () => void;
  initialCompletionReview?: boolean;
}) {
  const [versions, setVersions] = useState<JobVersion[] | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [copyingLink, setCopyingLink] = useState(false);
  const [confirmingLink, setConfirmingLink] = useState(false);
  // Desktop only; the adapter returns null where WhatsApp sharing is absent.
  const shareOnWhatsApp = useMemo(() => whatsAppShare(), []);
  // The link and its printed QR are the job-work manager's to hand out and to
  // withdraw; everyone who may open this page sees the challan and prints it.
  const user = useAuth((state) => state.user);
  const canShareChallanLink = canWork(user, "job_work.manage");
  const { confirm, dialog } = useConfirm();
  const [completionPending, setCompletionPending] = useState(false);
  const [printError, setPrintError] = useState<string | null>(null);
  const [printRows, setPrintRows] = useState("summary");
  const quantities = balance.quantities;
  const locked = printing || completionPending;
  // An unresolved responsibility save holds the browser-history trap and blocks navigation.
  usePendingSaveGuard(completionPending);
  const requestBack = () => {
    if (locked) return;
    onBack();
  };
  const print = async () => {
    setPrinting(true);
    setPrintError(null);
    try {
      const { withQr } = await printJobChallan(send, printRows === "batches");
      if (!withQr)
        toast.warning("Challan printed without QR code", {
          description:
            "Could not make the share link. Print again to add a QR code.",
        });
    } catch (error) {
      setPrintError(friendlyError(error));
    } finally {
      setPrinting(false);
    }
  };
  const copyLink = async () => {
    if (copyingLink) return;
    setCopyingLink(true);
    try {
      const url = await createJobChallanLink(send.id);
      await copyText(url);
      toast.success("Link copied");
    } catch (error) {
      toast.error("Could not copy the link", {
        description: friendlyError(error, "Try again in a moment."),
      });
    } finally {
      setCopyingLink(false);
    }
  };
  const turnOffLink = async () => {
    // One confirmation at a time: a second click would queue another dialog.
    if (confirmingLink) return;
    setConfirmingLink(true);
    try {
      await confirm({
        title: "Turn off this challan link?",
        description:
          "The shared link and every printed QR code for this challan stop working at once. Anyone holding the old link sees that it is no longer available. The next print or Copy link makes a new link.",
        confirmLabel: "Turn off link",
        destructive: true,
        onConfirm: async () => {
          try {
            await revokeJobChallanLink(send.id);
          } catch (error) {
            toast.error("Could not turn off the link", {
              description: friendlyError(error, "Try again in a moment."),
            });
            throw error;
          }
          toast.success("Link turned off", {
            description:
              "Old links and their printed QR codes no longer work. The next print or Copy link makes a new link.",
          });
        },
      });
    } finally {
      setConfirmingLink(false);
    }
  };
  const share = async () => {
    if (!shareOnWhatsApp) return;
    setSharing(true);
    try {
      await toast.promise(
        shareJobChallan(shareOnWhatsApp, send, printRows === "batches"),
        {
          loading: "Preparing challan PDF",
          success: (challan) => ({
            title: "Challan ready in WhatsApp",
            description: challan.withQr
              ? "Open a chat, then press Attach PDF."
              : "Open a chat, then press Attach PDF. No QR code: the share link could not be made.",
          }),
          error: (error) => ({
            title: "Could not share on WhatsApp",
            description: friendlyError(
              error,
              "The challan PDF could not be prepared. Try again.",
            ),
          }),
        },
      );
    } catch {
      // The toast already shows the problem.
    } finally {
      setSharing(false);
    }
  };
  const history = async () => {
    setLoadingHistory(true);
    setHistoryError(null);
    try {
      setVersions((await fetchJobHistory(send.companyId, send.id)).versions);
    } catch (error) {
      setHistoryError(friendlyError(error));
    } finally {
      setLoadingHistory(false);
    }
  };
  return (
    <WorkPage
      id="job-send-details"
      width="standard"
      title={`${send.number} · ${send.workerName}`}
      description={`${fmtDay(send.date)} · ${send.ownerName}`}
      onBack={requestBack}
      backDisabled={locked}
    >
      <dl className="job-facts">
        <div>
          <dt>Source lot / denier</dt>
          <dd className="break-words">
            {send.lotNo ?? "No lot"} · {send.denier ?? "No denier"}
          </dd>
        </div>
        <div>
          <dt>Sent net / gross / tare</dt>
          <dd className="tabular-nums">
            {fmtKg(send.netKg)} / {fmtKg(send.grossKg)} / {fmtKg(send.lessKg)}{" "}
            kg
          </dd>
        </div>
        <div>
          <dt>Actual received net</dt>
          <dd className="tabular-nums">
            {quantities.receivedKg === null
              ? "Unknown total"
              : fmtKg(quantities.receivedKg) + " kg"}
          </dd>
          {quantities.unknownReturnCount > 0 && (
            <p className="text-xs text-muted-foreground tabular-nums">
              {fmtKg(quantities.receivedKnownNetKg)} kg measured ·{" "}
              {quantities.unknownReturnCount} unweighed or unattributed returns
            </p>
          )}
        </div>
        <div>
          <dt>Recorded pending</dt>
          <dd className="tabular-nums font-semibold">
            {quantities.pendingKg === null
              ? "Unknown"
              : fmtKg(quantities.pendingKg) + " kg"}
          </dd>
        </div>
        <div>
          <dt>Responsibility</dt>
          <dd>{quantities.closed ? "Closed" : "Open"}</dd>
        </div>
        <div>
          <dt>Cones / bags sent</dt>
          <dd>
            {send.cones ?? "Unknown"} / {send.bags}
          </dd>
        </div>
        <div>
          <dt>Comparable pending cones</dt>
          <dd>
            {balance.coneBalance.pendingCones ??
              "Counts not comparable or incomplete"}
          </dd>
        </div>
        {quantities.closed && (
          <div>
            <dt>Actual return difference</dt>
            <dd>
              {quantities.varianceKg === null
                ? "Unknown until return weights are recorded"
                : (quantities.varianceKg > 0 ? "+" : "") +
                  fmtKg(quantities.varianceKg) +
                  " kg"}
            </dd>
          </div>
        )}
      </dl>
      {send.remarks && (
        <p className="text-sm whitespace-pre-wrap wrap-anywhere">
          {send.remarks}
        </p>
      )}
      <section className="job-section">
        <h2 className="form-section-title">Planned cone groups</h2>
        {send.rows.map((row, index) => (
          <div className="job-batch" key={row.id}>
            <h3 className="font-medium">
              Group {index + 1} · {row.colorName ?? "Color not planned"}
            </h3>
            <p className="text-sm text-muted-foreground">
              {row.cones === null
                ? "Cone count unknown"
                : row.cones + " planned cones"}
            </p>
          </div>
        ))}
        <p className="text-sm text-muted-foreground">
          The measured send total does not establish separate group weights.
        </p>
      </section>
      <section className="job-section">
        <h2 className="form-section-title">Worker arrivals</h2>
        <p className="text-sm text-muted-foreground">
          Arrivals retain actual weights, original send links and separate
          matching and quality holds.
        </p>
        <Button
          variant="outline"
          nativeButton={false}
          render={<Link to="/receive-from-job-worker" />}
        >
          View worker arrivals
        </Button>
      </section>
      <WorkerResponsibilityPanel
        key={send.id + ":" + balance.revision}
        send={send}
        onChanged={onRefresh}
        onPendingChange={setCompletionPending}
        initialCompletionReview={initialCompletionReview}
      />
      <section className="job-section">
        <h2 className="form-section-title">Challan</h2>
        <RegisterFilterField
          label="Challan rows"
          value={printRows}
          onChange={setPrintRows}
          options={[
            { value: "summary", label: "One summary row" },
            { value: "batches", label: "Planned cone groups" },
          ]}
        />
        <div className="job-challan-actions">
          <LoadingButton
            loading={printing}
            variant="outline"
            onClick={() => {
              void print();
            }}
          >
            Print challan
          </LoadingButton>
          {shareOnWhatsApp && (
            <LoadingButton
              loading={sharing}
              variant="outline"
              onClick={() => {
                void share();
              }}
            >
              Share on WhatsApp
            </LoadingButton>
          )}
          {canShareChallanLink && (
            <LoadingButton
              loading={copyingLink}
              variant="outline"
              onClick={() => {
                void copyLink();
              }}
            >
              Copy link
            </LoadingButton>
          )}
          {canShareChallanLink && (
            <Button
              variant="destructive"
              disabled={confirmingLink}
              onClick={() => {
                void turnOffLink();
              }}
            >
              Turn off link
            </Button>
          )}
        </div>
        {printError && <ScreenNotice tone="error">{printError}</ScreenNotice>}
        {canShareChallanLink && (
          <p className="text-sm text-muted-foreground">
            Copy link shares a web page of this challan that always shows its
            latest saved details. The printed QR code opens the same page.
          </p>
        )}
      </section>
      <section className="job-section">
        <h2 className="form-section-title">Entry history</h2>
        <LoadingButton
          loading={loadingHistory}
          variant="outline"
          onClick={() => {
            void history();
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
              {version.kind === "create" ? "Issued" : "Amended"} ·{" "}
              {version.byName}
            </summary>
            <time
              className="text-xs text-muted-foreground"
              dateTime={version.at}
            >
              {new Date(version.at).toLocaleString()}
            </time>
            <dl className="job-facts">
              <div>
                <dt>Issued net weight</dt>
                <dd className="tabular-nums">{fmtKg(version.data.netKg)} kg</dd>
              </div>
              <div>
                <dt>Challan / date</dt>
                <dd className="break-words">
                  {version.data.number} · {fmtDay(version.data.date)}
                </dd>
              </div>
              <div>
                <dt>Company / worker</dt>
                <dd className="break-words">
                  {version.data.companyName} · {version.data.workerName}
                </dd>
              </div>
            </dl>
          </details>
        ))}
      </section>
      {canReceive && (
        <div className="work-page-actions">
          {!quantities.closed && (
            <Button disabled={locked} onClick={onReceive}>
              Receive yarn
            </Button>
          )}
          {quantities.closed && (
            <Button
              disabled={locked}
              nativeButton={false}
              render={
                <Link
                  to={`/receive-from-job-worker?send=${encodeURIComponent(send.id)}&recovered=1`}
                />
              }
            >
              Record recovered yarn
            </Button>
          )}
        </div>
      )}
      {dialog}
    </WorkPage>
  );
}
