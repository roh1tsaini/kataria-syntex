import { useCallback, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Printer } from "lucide-react";
import {
  canWork,
  fmtDay,
  fmtKg,
  type JobSend,
  type JobVersion,
  type WorkerSendBalanceRecord,
} from "@kataria-syntex/shared";
import { fmtDateTime, friendlyError, useAuth } from "@kataria-syntex/app-core";
import {
  createJobChallanLink,
  fetchJobHistory,
  revokeJobChallanLink,
} from "@/lib/business-api";
import { printJobChallan, shareJobChallan } from "@/lib/job-challan";
import { copyText } from "@/lib/platform";
import { toast } from "@/ui/components/toast";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useWhatsAppShare } from "@/ui/hooks/use-whatsapp-share";
import { WorkPage } from "./work-page";
import { Button } from "./ui/button";
import { Badge } from "./ui/badge";
import { ScreenNotice } from "./screen-notice";
import { RegisterFilterField } from "./register-controls";
import { LoadingButton } from "./loading-button";
import { MoreMenu, type MoreMenuItem } from "./more-menu";
import { DisclosureRow } from "./disclosure-row";
import { Skeleton } from "./motion";
import { WorkerResponsibilityPanel } from "./worker-responsibility-panel";
import { WorkerSendCompletePanel } from "./worker-send-complete-panel";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import "@/ui/styles/job-work.css";

const kgOrUnknown = (kg: number | null) =>
  kg === null ? "Unknown" : `${fmtKg(kg)} kg`;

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
  const phone = useFormFactor();
  const [versions, setVersions] = useState<JobVersion[] | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const historyRef = useRef<HTMLElement>(null);
  const [printing, setPrinting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [copyingLink, setCopyingLink] = useState(false);
  const [confirmingLink, setConfirmingLink] = useState(false);
  // Desktop only; null where WhatsApp sharing is absent. A share opens or
  // selects the WhatsApp work tab and keeps this tab open beside it.
  const shareOnWhatsApp = useWhatsAppShare();
  // The link and its printed QR are the job-work manager's to hand out and to
  // withdraw; everyone who may open this page sees the challan and prints it.
  const user = useAuth((state) => state.user);
  const canManage = canWork(user, "job_work.manage");
  const { confirm, dialog } = useConfirm();
  const [responsibilityPending, setResponsibilityPending] = useState(false);
  const [completionPending, setCompletionPending] = useState(false);
  const [hasOpenCases, setHasOpenCases] = useState<boolean | null>(null);
  const [panelItems, setPanelItems] = useState<MoreMenuItem[]>([]);
  const [printError, setPrintError] = useState<string | null>(null);
  const [printRows, setPrintRows] = useState("summary");
  const quantities = balance.quantities;
  const locked = printing || responsibilityPending || completionPending;
  // An unresolved responsibility save holds the browser-history trap and blocks navigation.
  usePendingSaveGuard(responsibilityPending || completionPending);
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
          description: "Print again to add the QR code.",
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
          "The shared link and every printed QR code stop working at once. The next print or Copy link makes a new link.",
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
          toast.success("Link turned off");
        },
      });
    } finally {
      setConfirmingLink(false);
    }
  };
  const share = async () => {
    if (!shareOnWhatsApp) return;
    setSharing(true);
    // One notification: the loading notice turns into the result, or closes
    // quietly when a newer share or a workspace reset replaced this one.
    const notice = toast.loading("Preparing challan PDF");
    try {
      const shared = await shareOnWhatsApp((whatsApp) =>
        shareJobChallan(whatsApp, send, printRows === "batches"),
      );
      if (shared.outcome === "cancelled") {
        toast.dismiss(notice);
        return;
      }
      const steps =
        shared.outcome === "waiting"
          ? "Select the WhatsApp tab when ready, open a chat, then press Attach PDF."
          : "Open a chat, then press Attach PDF.";
      toast.success("Challan ready in WhatsApp", {
        id: notice,
        description: shared.result.withQr
          ? steps
          : `${steps} No QR code: the share link could not be made.`,
      });
    } catch (error) {
      toast.error("Could not share on WhatsApp", {
        id: notice,
        description: friendlyError(
          error,
          "The challan PDF could not be prepared. Try again.",
        ),
      });
    } finally {
      setSharing(false);
    }
  };
  const loadHistory = useCallback(async () => {
    setHistoryOpen(true);
    setLoadingHistory(true);
    setHistoryError(null);
    requestAnimationFrame(() =>
      historyRef.current?.scrollIntoView({ block: "start" }),
    );
    try {
      setVersions((await fetchJobHistory(send.companyId, send.id)).versions);
    } catch (error) {
      setHistoryError(friendlyError(error));
    } finally {
      setLoadingHistory(false);
    }
  }, [send.companyId, send.id]);

  const moreItems: MoreMenuItem[] = [
    ...panelItems,
    {
      id: "entry-history",
      label: "Entry history",
      onSelect: () => void loadHistory(),
    },
  ];
  const primary = canReceive ? (
    quantities.closed ? (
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
    ) : (
      <Button disabled={locked} onClick={onReceive}>
        Receive yarn
      </Button>
    )
  ) : null;
  const actions = (
    <>
      <MoreMenu items={moreItems} disabled={locked} />
      {primary}
    </>
  );
  const showCompletion =
    canManage && hasOpenCases === false && !quantities.closed;

  return (
    <WorkPage
      id="job-send-details"
      width="compact"
      title={`${send.number} · ${send.workerName}`}
      description={`${fmtDay(send.date)} · ${send.ownerName}`}
      onBack={requestBack}
      backDisabled={locked}
    >
      <section className="ui-surface job-summary" aria-label="Send summary">
        <div className="job-summary-head">
          <div className="job-summary-lead">
            <span className="job-summary-label">Pending at worker</span>
            <span className="job-summary-value">
              {kgOrUnknown(quantities.pendingKg)}
            </span>
          </div>
          <Badge variant={quantities.closed ? "success" : "secondary"}>
            {quantities.closed ? "Closed" : "Open"}
          </Badge>
          {!phone && <div className="job-summary-actions">{actions}</div>}
        </div>
        <dl className="job-facts">
          <div>
            <dt>Sent net</dt>
            <dd>{fmtKg(send.netKg)} kg</dd>
            <p className="job-fact-note">
              {fmtKg(send.grossKg)} gross · {fmtKg(send.lessKg)} tare
            </p>
          </div>
          <div>
            <dt>Received net</dt>
            <dd>{kgOrUnknown(quantities.receivedKg)}</dd>
            {quantities.unknownReturnCount > 0 && (
              <p className="job-fact-note">
                {fmtKg(quantities.receivedKnownNetKg)} kg weighed ·{" "}
                {quantities.unknownReturnCount} not weighed
              </p>
            )}
          </div>
          <div>
            <dt>Cones and bags sent</dt>
            <dd>
              {send.cones === null ? "Unknown cones" : `${send.cones} cones`} ·{" "}
              {send.bags} bags
            </dd>
          </div>
          <div>
            <dt>Pending cones</dt>
            <dd>{balance.coneBalance.pendingCones ?? "Not comparable"}</dd>
          </div>
          <div>
            <dt>Lot and denier</dt>
            <dd>
              {send.lotNo ?? "No lot"} · {send.denier ?? "No denier"}
            </dd>
          </div>
          {quantities.closed && (
            <div>
              <dt>Return difference</dt>
              <dd>
                {quantities.varianceKg === null
                  ? "Unknown"
                  : (quantities.varianceKg > 0 ? "+" : "") +
                    fmtKg(quantities.varianceKg) +
                    " kg"}
              </dd>
            </div>
          )}
        </dl>
        {send.remarks && (
          <div className="job-remarks">
            <h3 className="job-fact-label">Remarks</h3>
            <p>{send.remarks}</p>
          </div>
        )}
      </section>

      <section className="ui-surface job-detail-section">
        <h2 className="job-detail-title">Cone groups</h2>
        <ul className="job-list">
          {send.rows.map((row, index) => (
            <li key={row.id}>
              <span className="job-list-name">
                Group {index + 1} · {row.colorName ?? "Color not planned"}
              </span>
              <span className="job-list-value">
                {row.cones === null ? "Unknown cones" : `${row.cones} cones`}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="ui-surface job-detail-section">
        <div className="job-detail-head">
          <h2 className="job-detail-title">Arrivals</h2>
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            render={<Link to="/receive-from-job-worker" />}
          >
            View arrivals
          </Button>
        </div>
        <p className="job-detail-line">
          {quantities.receivedKg === null
            ? "Received weight unknown"
            : `${fmtKg(quantities.receivedKg)} kg received`}
        </p>
        {showCompletion && (
          <WorkerSendCompletePanel
            companyId={send.companyId}
            sendId={send.id}
            balance={balance}
            onComplete={onRefresh}
            onPendingChange={setCompletionPending}
            initialReview={initialCompletionReview}
          />
        )}
      </section>

      <WorkerResponsibilityPanel
        key={send.id + ":" + balance.revision}
        send={send}
        onChanged={onRefresh}
        onPendingChange={setResponsibilityPending}
        onOpenCasesChange={setHasOpenCases}
        onMenuItemsChange={setPanelItems}
        initialCompletionReview={initialCompletionReview}
      />

      <section className="ui-surface job-detail-section">
        <h2 className="job-detail-title">Challan</h2>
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
            <Printer aria-hidden />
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
          {canManage && (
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
          {canManage && (
            <Button
              variant="outline"
              className="text-destructive"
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
      </section>

      {historyOpen && (
        <section
          ref={historyRef}
          className="ui-surface job-detail-section"
          aria-busy={loadingHistory}
        >
          <div className="job-detail-head">
            <h2 className="job-detail-title">Entry history</h2>
            <Button
              variant="ghost"
              size="sm"
              disabled={loadingHistory}
              onClick={() => setHistoryOpen(false)}
            >
              Hide
            </Button>
          </div>
          {historyError && (
            <ScreenNotice
              tone="error"
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void loadHistory()}
                >
                  Retry
                </Button>
              }
            >
              {historyError}
            </ScreenNotice>
          )}
          {loadingHistory && !versions && (
            <div role="status" className="job-list-skeleton">
              <span className="sr-only">Loading entry history</span>
              <Skeleton className="h-5 w-56 max-w-full" />
              <Skeleton className="h-5 w-44 max-w-full" />
            </div>
          )}
          {versions && (
            <div className="job-rows">
              {versions.map((version) => (
                <DisclosureRow
                  key={version.version}
                  summary={
                    <>
                      Version {version.version} ·{" "}
                      {version.kind === "create" ? "Issued" : "Amended"} ·{" "}
                      {version.byName}
                    </>
                  }
                >
                  <time className="job-fact-note" dateTime={version.at}>
                    {fmtDateTime(version.at)}
                  </time>
                  <dl className="job-facts">
                    <div>
                      <dt>Issued net</dt>
                      <dd>{fmtKg(version.data.netKg)} kg</dd>
                    </div>
                    <div>
                      <dt>Challan and date</dt>
                      <dd>
                        {version.data.number} · {fmtDay(version.data.date)}
                      </dd>
                    </div>
                    <div>
                      <dt>Company and worker</dt>
                      <dd>
                        {version.data.companyName} · {version.data.workerName}
                      </dd>
                    </div>
                  </dl>
                </DisclosureRow>
              ))}
            </div>
          )}
        </section>
      )}

      {phone && (primary || moreItems.length > 0) && (
        <div className="work-page-actions job-detail-footer">{actions}</div>
      )}
      {dialog}
    </WorkPage>
  );
}
