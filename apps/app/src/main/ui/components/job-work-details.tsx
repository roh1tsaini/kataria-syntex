import { useCallback, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Printer } from "lucide-react";
import {
  canWork,
  fmtDay,
  fmtKg,
  jobSendAllowanceDifferenceKg,
  jobSendExpectedReturnKg,
  normalizeQualityKey,
  roundJobKg,
  type JobSend,
  type JobVersion,
  type WorkerSendBalanceRecord,
} from "@kataria-syntex/shared";
import { fmtDateTime, friendlyError, useAuth } from "@kataria-syntex/app-core";
import {
  createJobChallanLink,
  fetchJobHistory,
  revokeJobChallanLink,
  upsertWorkerQualityOpening,
} from "@/lib/business-api";
import { workerQualityLedgerQuery } from "@/lib/job-sends-queries";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import { Input } from "./ui/input";
import { Field, FieldError, FieldLabel } from "./ui/field";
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

/** Shared Opening / Out / Returned / Closing breakdown for mobile ledger cards. */
function renderLedgerFacts(row: {
  openingKg: number;
  outKg: number;
  returnedKg: number;
  closingKg: number;
}) {
  return (
    <dl className="job-facts">
      <div>
        <dt>Opening</dt>
        <dd>{fmtKg(row.openingKg)} kg</dd>
      </div>
      <div>
        <dt>Out</dt>
        <dd>{fmtKg(row.outKg)} kg</dd>
      </div>
      <div>
        <dt>Returned</dt>
        <dd>{fmtKg(row.returnedKg)} kg</dd>
      </div>
      <div>
        <dt>Closing</dt>
        <dd className="font-semibold">{fmtKg(row.closingKg)} kg</dd>
      </div>
    </dl>
  );
}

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
  const accountKey = registerAccountKey(user);
  const canManage = canWork(user, "job_work.manage");
  const { confirm, dialog } = useConfirm();
  const [openingEditQuality, setOpeningEditQuality] = useState<string | null>(
    null,
  );
  const [openingInput, setOpeningInput] = useState("");
  const [savingOpening, setSavingOpening] = useState(false);
  const [openingError, setOpeningError] = useState<string | null>(null);
  const ledgerQuery = useQuery({
    ...workerQualityLedgerQuery(accountKey, send.companyId, send.workerId),
    enabled: Boolean(accountKey),
  });
  const saveOpeningBalance = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!openingEditQuality || savingOpening) return;
    const numeric = Number(openingInput);
    if (!openingInput.trim() || !Number.isFinite(numeric)) {
      setOpeningError("Enter a valid opening weight in kg (may be negative).");
      return;
    }
    setSavingOpening(true);
    setOpeningError(null);
    try {
      await upsertWorkerQualityOpening({
        companyId: send.companyId,
        workerId: send.workerId,
        quality: openingEditQuality,
        openingKg: roundJobKg(numeric),
      });
      await appQueryClient.invalidateQueries({
        queryKey: [
          "job-work",
          accountKey,
          send.companyId,
          "worker-ledger",
          send.workerId,
        ],
      });
      toast.success("Opening balance updated");
      setOpeningEditQuality(null);
      setOpeningInput("");
    } catch (error) {
      setOpeningError(friendlyError(error));
    } finally {
      setSavingOpening(false);
    }
  };
  const [responsibilityPending, setResponsibilityPending] = useState(false);
  const [completionPending, setCompletionPending] = useState(false);
  const [completionReview, setCompletionReview] = useState(
    initialCompletionReview,
  );
  const [hasOpenCases, setHasOpenCases] = useState<boolean | null>(null);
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
            to={`/job-work/received?send=${encodeURIComponent(send.id)}&recovered=1`}
          />
        }
      >
        Receive yarn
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
    canManage &&
    hasOpenCases === false &&
    !quantities.closed &&
    balance.revision >= 1;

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
            <span className="job-summary-label">Weight sent</span>
            <span className="job-summary-value">{fmtKg(send.netKg)} kg</span>
          </div>
          <Badge
            variant={quantities.closed ? "success" : "default"}
            className="status-badge"
          >
            {quantities.closed ? "Closed" : "Open"}
          </Badge>
          {!phone && <div className="job-summary-actions">{actions}</div>}
        </div>
        <dl className="job-facts">
          <div>
            <dt>Yarn source</dt>
            <dd>
              {send.lotNo ?? "No lot"} · {send.denier ?? "No denier"}
            </dd>
          </div>
          <div>
            <dt>Pending at worker</dt>
            <dd>{kgOrUnknown(quantities.pendingKg)}</dd>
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
          {send.allowanceKg != null && send.allowanceKg > 0 && (
            <div>
              <dt>Expected return (+{fmtKg(send.allowanceKg)} kg allowance)</dt>
              <dd>
                {fmtKg(jobSendExpectedReturnKg(send.netKg, send.allowanceKg))}{" "}
                kg
              </dd>
            </div>
          )}
          {quantities.closed && (
            <div>
              <dt>Return difference</dt>
              <dd>
                {quantities.varianceKg === null
                  ? "Unknown"
                  : (quantities.varianceKg > 0 ? "+" : "") +
                    fmtKg(quantities.varianceKg) +
                    " kg"}
                {quantities.varianceKg !== null &&
                  send.allowanceKg != null &&
                  send.allowanceKg > 0 && (
                    <span className="job-fact-note block">
                      {jobSendAllowanceDifferenceKg(
                        quantities.receivedKnownNetKg,
                        send.netKg,
                        send.allowanceKg,
                      ) === 0
                        ? "Matches expected allowance target"
                        : `Target difference: ${jobSendAllowanceDifferenceKg(quantities.receivedKnownNetKg, send.netKg, send.allowanceKg) > 0 ? "+" : ""}${fmtKg(jobSendAllowanceDifferenceKg(quantities.receivedKnownNetKg, send.netKg, send.allowanceKg))} kg`}
                    </span>
                  )}
              </dd>
            </div>
          )}
        </dl>
        {!quantities.closed &&
          send.allowanceKg != null &&
          send.allowanceKg > 0 &&
          quantities.receivedKg !== null &&
          quantities.receivedKg > send.netKg &&
          quantities.receivedKg <=
            jobSendExpectedReturnKg(send.netKg, send.allowanceKg) && (
            <p className="text-(length:--text-meta) text-muted-foreground">
              Extra {fmtKg(roundJobKg(quantities.receivedKg - send.netKg))} kg
              returned is within the +{fmtKg(send.allowanceKg)} kg send
              allowance.
            </p>
          )}
        {send.remarks && (
          <div className="job-remarks">
            <h3 className="job-fact-label">Remarks</h3>
            <p>{send.remarks}</p>
          </div>
        )}
      </section>

      {/* Collapsed groups sit on one card like every other section. */}
      <section
        className="ui-surface job-detail-disclosures"
        aria-label="More send details"
      >
        <DisclosureRow summary="Packaging tare and cone counts">
          <dl className="job-facts">
            <div>
              <dt>Gross and tare</dt>
              <dd>
                {fmtKg(send.grossKg)} kg gross · {fmtKg(send.lessKg)} kg tare
              </dd>
            </div>
            <div>
              <dt>Cones and bags sent</dt>
              <dd>
                {send.cones === null ? "Unknown cones" : `${send.cones} cones`}{" "}
                · {send.bags} bags
              </dd>
            </div>
            <div>
              <dt>Pending cones</dt>
              <dd>{balance.coneBalance.pendingCones ?? "Not comparable"}</dd>
            </div>
          </dl>
        </DisclosureRow>
        <DisclosureRow summary="Planned color groups">
          <ul className="job-list">
            {send.rows.map((row, index) => (
              <li key={row.id}>
                <span className="job-list-name">
                  Group {index + 1} · {row.colorName ?? "Color not planned"}
                  {row.deliveryPartyName ? ` · ${row.deliveryPartyName}` : ""}
                  {row.brokerName ? ` (Broker: ${row.brokerName})` : ""}
                </span>
                <span className="job-list-value">
                  {row.cones === null ? "Unknown cones" : `${row.cones} cones`}
                  {row.plannedKg != null
                    ? ` · ${fmtKg(row.plannedKg)} kg plan`
                    : ""}
                </span>
              </li>
            ))}
          </ul>
        </DisclosureRow>
      </section>

      <section
        className="ui-surface job-detail-section"
        aria-label="Worker quality balance"
      >
        <div className="job-detail-head">
          <h2 className="job-detail-title">
            Quality balance · {send.workerName}
          </h2>
          {canManage && !openingEditQuality && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                const defaultQuality = normalizeQualityKey(send.denier);
                const existing = ledgerQuery.data?.rows.find(
                  (row) => row.quality === defaultQuality,
                );
                setOpeningEditQuality(defaultQuality);
                setOpeningInput(existing ? String(existing.openingKg) : "0");
                setOpeningError(null);
              }}
            >
              Set opening weight
            </Button>
          )}
        </div>
        <p className="text-(length:--text-meta) text-muted-foreground">
          Opening + Out − Returned = Closing (negative closing indicates
          over-returned yarn).
        </p>
        {openingEditQuality && (
          <form
            className="job-ledger-opening"
            onSubmit={(event) => void saveOpeningBalance(event)}
          >
            <div className="job-field-grid">
              <Field>
                <FieldLabel htmlFor="ledger-opening-quality">
                  Quality
                </FieldLabel>
                <Input
                  id="ledger-opening-quality"
                  value={openingEditQuality}
                  onChange={(event) =>
                    setOpeningEditQuality(event.target.value)
                  }
                  maxLength={60}
                />
              </Field>
              <Field data-invalid={Boolean(openingError)}>
                <FieldLabel htmlFor="ledger-opening-kg">Opening kg</FieldLabel>
                <Input
                  id="ledger-opening-kg"
                  inputMode="decimal"
                  className="tabular-nums"
                  value={openingInput}
                  onChange={(event) => setOpeningInput(event.target.value)}
                  placeholder="0"
                />
                {openingError && <FieldError>{openingError}</FieldError>}
              </Field>
            </div>
            <div className="job-challan-actions">
              <LoadingButton type="submit" size="sm" loading={savingOpening}>
                Save opening
              </LoadingButton>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={savingOpening}
                onClick={() => {
                  setOpeningEditQuality(null);
                  setOpeningError(null);
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        )}
        {ledgerQuery.isLoading ? (
          <div role="status" className="job-list-skeleton">
            <Skeleton className="h-5 w-48 max-w-full" />
            <Skeleton className="h-5 w-60 max-w-full" />
          </div>
        ) : ledgerQuery.error ? (
          <ScreenNotice
            tone="error"
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => void ledgerQuery.refetch()}
              >
                Try again
              </Button>
            }
          >
            {friendlyError(ledgerQuery.error)}
          </ScreenNotice>
        ) : !ledgerQuery.data || ledgerQuery.data.rows.length === 0 ? (
          <p className="job-detail-empty">
            No quality ledger activity recorded for this worker yet.
          </p>
        ) : phone ? (
          <ul className="job-rows">
            {ledgerQuery.data.rows.map((row) => (
              <li key={row.quality} className="job-case-item">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-foreground">
                    {row.quality}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {row.quality === normalizeQualityKey(send.denier) && (
                      <Badge variant="outline" className="status-badge">
                        This send
                      </Badge>
                    )}
                    {row.overReturned && (
                      <Badge variant="secondary" className="status-badge">
                        Over-returned
                      </Badge>
                    )}
                  </div>
                </div>
                {renderLedgerFacts(row)}
              </li>
            ))}
            {ledgerQuery.data.rows.length > 1 && (
              <li className="job-case-item">
                <span className="font-semibold text-foreground">Total</span>
                {renderLedgerFacts(ledgerQuery.data.totals)}
              </li>
            )}
          </ul>
        ) : (
          <div className="table-wrap">
            <table className="data-table job-ledger-table">
              <thead>
                <tr>
                  <th scope="col">Quality</th>
                  <th scope="col" className="text-right">
                    Opening
                  </th>
                  <th scope="col" className="text-right">
                    Out
                  </th>
                  <th scope="col" className="text-right">
                    Returned
                  </th>
                  <th scope="col" className="text-right">
                    Closing
                  </th>
                </tr>
              </thead>
              <tbody>
                {ledgerQuery.data.rows.map((row) => (
                  <tr key={row.quality}>
                    <td>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-foreground">
                          {row.quality}
                        </span>
                        {row.quality === normalizeQualityKey(send.denier) && (
                          <Badge variant="outline" className="status-badge">
                            This send
                          </Badge>
                        )}
                        {row.overReturned && (
                          <Badge variant="secondary" className="status-badge">
                            Over-returned
                          </Badge>
                        )}
                      </div>
                    </td>
                    <td className="text-right tabular-nums">
                      {fmtKg(row.openingKg)} kg
                    </td>
                    <td className="text-right tabular-nums">
                      {fmtKg(row.outKg)} kg
                    </td>
                    <td className="text-right tabular-nums">
                      {fmtKg(row.returnedKg)} kg
                    </td>
                    <td className="text-right font-semibold tabular-nums">
                      {fmtKg(row.closingKg)} kg
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">Total</th>
                  <td className="text-right font-medium tabular-nums">
                    {fmtKg(ledgerQuery.data.totals.openingKg)} kg
                  </td>
                  <td className="text-right font-medium tabular-nums">
                    {fmtKg(ledgerQuery.data.totals.outKg)} kg
                  </td>
                  <td className="text-right font-medium tabular-nums">
                    {fmtKg(ledgerQuery.data.totals.returnedKg)} kg
                  </td>
                  <td className="text-right font-semibold tabular-nums">
                    {fmtKg(ledgerQuery.data.totals.closingKg)} kg
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>

      <section className="ui-surface job-detail-section">
        <div className="job-detail-head">
          <h2 className="job-detail-title">Arrivals</h2>
          <Button
            variant="secondary"
            size="sm"
            disabled={locked}
            nativeButton={false}
            render={<Link to="/job-work/received" />}
          >
            View arrivals
          </Button>
        </div>
        <p className="job-detail-line">
          {quantities.receivedKg === null
            ? "Received weight unknown"
            : `${fmtKg(quantities.receivedKg)} kg received`}
        </p>
      </section>

      <WorkerResponsibilityPanel
        key={send.id + ":" + balance.revision}
        send={send}
        onChanged={onRefresh}
        onPendingChange={setResponsibilityPending}
        onOpenCasesChange={setHasOpenCases}
        completionReview={showCompletion && completionReview}
        completion={
          showCompletion ? (
            <WorkerSendCompletePanel
              companyId={send.companyId}
              sendId={send.id}
              balance={balance}
              onComplete={onRefresh}
              onPendingChange={setCompletionPending}
              review={completionReview}
              onReviewChange={setCompletionReview}
            />
          ) : null
        }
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
              variant="destructive-outline"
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
                  Try again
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
