import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Link } from "react-router-dom";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import {
  workerResponsibilityActionSchema,
  type WorkerMissingCase,
  type WorkerResponsibilityAction,
  type WorkerResponsibilityEvent,
} from "@kataria-syntex/shared/worker-responsibility";
import type { JobSend } from "@kataria-syntex/shared/job-work";
import type { MissingQuantity } from "@kataria-syntex/shared/worker-missing";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { fmtDateTime } from "@kataria-syntex/app-core/format-date";
import { randomId } from "@kataria-syntex/app-core/id";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import {
  WorkerResponsibilitySaveController,
  type WorkerResponsibilitySaveState,
} from "@kataria-syntex/app-core/worker-responsibility-save";
import {
  listWorkerResponsibility,
  listWorkerResponsibilityHistory,
} from "@/lib/business-api";
import { readWorkerActionContext } from "@/lib/worker-save-context";
import { JobField } from "./job-work-fields";
import { RegisterFilterField } from "./register-controls";
import { QueryMore } from "./query-more";
import { ScreenNotice } from "./screen-notice";
import { LoadingButton } from "./loading-button";
import { Skeleton } from "./motion";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { DateField, todayIso } from "./ui/date-field";
import { DisclosureGroup, DisclosureRow } from "./disclosure-row";
import "@/ui/styles/job-work.css";

type Page = Awaited<ReturnType<typeof listWorkerResponsibility>>;
type History = Awaited<ReturnType<typeof listWorkerResponsibilityHistory>>;
type Mode = WorkerResponsibilityAction["kind"];
const labels: Record<Mode, string> = {
  declare: "Record missing yarn",
  settle: "Settle missing yarn",
  reopen: "Reopen missing responsibility",
  physical_complete: "Nothing remains there",
  reopen_send: "Reopen worker balance",
};
/** Module scope: the field sheet re-maps its options whenever the array
 *  identity changes, so a fresh literal per render rebuilt every row. */
const CONE_RELATION_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "unknown", label: "Not known" },
  { value: "same", label: "Same physical cones" },
  { value: "changed", label: "Rewound or different cones" },
];
function missingQuantityText(quantity: MissingQuantity): string {
  const weight =
    quantity.netKg === null ? "Unknown kg" : `${fmtKg(quantity.netKg)} kg`;
  const cones =
    quantity.cones === null ? "unknown cones" : `${quantity.cones} cones`;
  return `${weight} · ${cones}`;
}
function changeLabel(event: WorkerResponsibilityEvent) {
  return labels[event.data.kind];
}

export function WorkerResponsibilityPanel({
  send,
  onChanged,
  onPendingChange,
  onOpenCasesChange,
  completion,
  completionReview = false,
  initialCompletionReview = false,
}: {
  send: JobSend;
  onChanged: () => void;
  onPendingChange: (pending: boolean) => void;
  onOpenCasesChange?: (hasOpenCases: boolean) => void;
  completion?: ReactNode;
  completionReview?: boolean;
  initialCompletionReview?: boolean;
}) {
  const user = useAuth((state) => state.user);
  const canManage = canWork(user, "job_work.manage");
  const canSettle = canWork(user, "job_work.settle");
  const [page, setPage] = useState<Page | null>(null);
  const [history, setHistory] = useState<History | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [mode, setMode] = useState<Mode | null>(null);
  const [draftCaseId, setDraftCaseId] = useState(() => randomId());
  const [selected, setSelected] = useState<WorkerMissingCase | null>(null);
  const [net, setNet] = useState("");
  const [cones, setCones] = useState("");
  const [all, setAll] = useState(false);
  const [relation, setRelation] = useState("unknown");
  const [date, setDate] = useState(todayIso);
  const [invalidDate, setInvalidDate] = useState(false);
  const [notes, setNotes] = useState("");
  const [inputError, setInputError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{
    date?: string;
    net?: string;
    cones?: string;
  }>({});
  const [save, setSave] = useState<WorkerResponsibilitySaveState>({
    status: "idle",
  });
  const controller = useRef<WorkerResponsibilitySaveController | null>(null);
  const finished = useRef(false);
  const title = useRef<HTMLHeadingElement>(null);
  const historyRef = useRef<HTMLDivElement>(null);
  const request = useRef(0);
  const busy = save.status === "saving" || save.status === "checking";
  const locked =
    busy || save.status === "uncertain" || save.status === "committed";
  const stale =
    save.status === "invalidated" ||
    (save.status === "rejected" && save.freshInputRequired);

  const load = useCallback(async () => {
    const sequence = ++request.current;
    setError(null);
    try {
      const result = await listWorkerResponsibility(send.companyId, send.id);
      if (request.current === sequence) setPage(result);
    } catch (failure) {
      if (request.current === sequence) setError(friendlyError(failure));
    }
  }, [send.companyId, send.id]);
  useEffect(() => {
    void load();
    return () => {
      request.current += 1;
      controller.current?.dispose();
      controller.current = null;
    };
  }, [load]);
  useEffect(() => {
    onPendingChange(locked);
    return () => onPendingChange(false);
  }, [locked, onPendingChange]);
  useEffect(() => {
    if (page) onOpenCasesChange?.(page.hasOpenCases);
  }, [page, onOpenCasesChange]);
  useEffect(() => {
    if (mode) {
      title.current?.scrollIntoView({ block: "nearest" });
      title.current?.focus({ preventScroll: true });
    }
  }, [mode, selected]);

  const choose = useCallback(
    (next: Mode | null, record: WorkerMissingCase | null = null) => {
      controller.current?.dispose();
      controller.current = null;
      setSave({ status: "idle" });
      finished.current = false;
      setInputError(null);
      setFieldErrors({});
      setMode(next);
      if (next === "declare") setDraftCaseId(randomId());
      setSelected(record);
      setNet("");
      setCones("");
      setAll(false);
      setNotes("");
      setRelation("unknown");
    },
    [],
  );

  const loadHistory = useCallback(
    async (append = false) => {
      setHistoryOpen(true);
      if (!append)
        requestAnimationFrame(() =>
          historyRef.current?.scrollIntoView({ block: "nearest" }),
        );
      if (historyBusy) return;
      setHistoryBusy(true);
      setHistoryError(null);
      const sequence = request.current;
      try {
        const result = await listWorkerResponsibilityHistory(
          send.companyId,
          send.id,
          append ? (history?.next ?? undefined) : undefined,
        );
        if (sequence === request.current)
          setHistory((current) => {
            if (!append || !current) return result;
            const existing = new Set(current.events.map((event) => event.id));
            return {
              ...result,
              events: [
                ...current.events,
                ...result.events.filter((event) => !existing.has(event.id)),
              ],
            };
          });
      } catch (failure) {
        if (sequence === request.current)
          setHistoryError(friendlyError(failure));
      } finally {
        if (sequence === request.current) setHistoryBusy(false);
      }
    },
    [history?.next, historyBusy, send.companyId, send.id],
  );

  const run = async (
    action: (value: WorkerResponsibilitySaveController) => Promise<unknown>,
  ) => {
    if (!controller.current) {
      const permission =
        mode === "settle" || mode === "reopen" || mode === "reopen_send"
          ? "job_work.settle"
          : "job_work.manage";
      controller.current = new WorkerResponsibilitySaveController({
        readCurrentContext: () => readWorkerActionContext(permission),
      });
    }
    const current = controller.current;
    try {
      const pending = action(current);
      setSave(current.getState());
      await pending;
      if (controller.current !== current) return;
      const result = current.getState();
      setSave(result);
      if (result.status === "committed" && !finished.current) {
        finished.current = true;
        onChanged();
      }
    } catch (failure) {
      if (controller.current === current) {
        setInputError(friendlyError(failure));
        setSave(current.getState());
      }
    }
  };
  const submit = () => {
    if (!page || !mode) return;
    const nextFieldErrors: { date?: string; net?: string; cones?: string } = {};
    if (mode === "declare" && invalidDate) {
      nextFieldErrors.date = "Enter a valid missing date.";
    }
    const quantity = {
      netKg: net.trim() === "" ? null : Number(net),
      cones: cones.trim() === "" ? null : Number(cones),
    };
    const needsQuantities =
      mode === "declare" || (!all && (mode === "settle" || mode === "reopen"));
    if (needsQuantities) {
      if (net.trim() !== "" && !/^\d+(?:\.\d{1,3})?$/.test(net.trim()))
        nextFieldErrors.net = "Enter kg with up to 3 decimals.";
      if (cones.trim() !== "" && !/^\d+$/.test(cones.trim()))
        nextFieldErrors.cones = "Enter a whole number of cones.";
    }
    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      setInputError(null);
      return;
    }
    const base = {
      kind: mode,
      companyId: send.companyId,
      sendId: send.id,
      expectedBalanceRevision: page.balance.revision,
      notes: notes.trim() || null,
    };
    const input = workerResponsibilityActionSchema.safeParse(
      mode === "declare"
        ? {
            ...base,
            caseId: draftCaseId,
            date,
            quantity,
            coneRelation: relation,
          }
        : mode === "settle" || mode === "reopen"
          ? {
              ...base,
              caseId: selected?.id,
              expectedCaseRevision: selected?.revision,
              quantity: all ? "all" : quantity,
            }
          : base,
    );
    if (!input.success) {
      setFieldErrors({});
      setInputError(
        "Check the date and quantities. Use whole cone counts and kg with up to 3 decimals.",
      );
      return;
    }
    setFieldErrors({});
    setInputError(null);
    void run((value) => value.submit(input.data));
  };
  const more = async () => {
    if (!page?.nextId || moreBusy) return;
    setMoreBusy(true);
    setMoreError(null);
    const sequence = request.current;
    try {
      const result = await listWorkerResponsibility(
        send.companyId,
        send.id,
        page.nextId,
      );
      if (sequence === request.current)
        setPage((current) => {
          if (!current) return result;
          const existing = new Set(current.cases.map((row) => row.id));
          return {
            ...result,
            cases: [
              ...current.cases,
              ...result.cases.filter((row) => !existing.has(row.id)),
            ],
          };
        });
    } catch (failure) {
      if (sequence === request.current) setMoreError(friendlyError(failure));
    } finally {
      if (sequence === request.current) setMoreBusy(false);
    }
  };

  return (
    <section
      className="ui-surface job-detail-section"
      aria-label="Close or report missing"
    >
      <div className="job-detail-head">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="job-detail-title">Close or report missing</h2>
          {page?.balance.physicalCompleteAt && (
            <Badge variant="secondary" className="status-badge">
              Nothing remains there
            </Badge>
          )}
        </div>
        {page &&
          !mode &&
          !completionReview &&
          canManage &&
          !page.balance.quantities.closed && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => choose("declare")}
            >
              Record missing yarn
            </Button>
          )}
      </div>
      <p className="text-(length:--text-meta) text-muted-foreground">
        For month-end quality shortages and gain yarn reconciliation, open{" "}
        <Link
          className="underline text-foreground"
          to="/job-work/reconciliation"
        >
          Monthly reconciliation
        </Link>
        .
      </p>
      {error && (
        <ScreenNotice
          tone="error"
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                void load();
              }}
            >
              Try again
            </Button>
          }
        >
          {error}
        </ScreenNotice>
      )}
      {!page && !error && (
        <div role="status" className="job-list-skeleton">
          <span className="sr-only">Loading missing yarn…</span>
          <Skeleton className="h-5 w-48 max-w-full" />
          <div className="job-facts">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        </div>
      )}
      {page && (
        <>
          {initialCompletionReview && page.hasOpenCases && (
            <ScreenNotice tone="warning">
              Settle or recover open missing yarn before closing this send.
            </ScreenNotice>
          )}
          {page.cases.length === 0 && !mode && (
            <p className="job-detail-empty">
              No missing yarn recorded for this send.
            </p>
          )}
          {page.cases.map((record, index) => (
            <article
              className="job-case-item"
              key={record.id}
              aria-label={`Missing case ${index + 1}`}
            >
              <div className="job-detail-head">
                <h3 className="form-section-title">{fmtDay(record.date)}</h3>
                <Badge
                  variant={record.state.open.empty ? "success" : "warning"}
                  className="status-badge"
                >
                  {record.state.open.empty ? "Resolved" : "Open"}
                </Badge>
              </div>
              <dl className="job-facts">
                <div>
                  <dt>Reported missing</dt>
                  <dd>{missingQuantityText(record.state.reported)}</dd>
                </div>
                <div>
                  <dt>Still open</dt>
                  <dd>{missingQuantityText(record.state.open)}</dd>
                </div>
                <div>
                  <dt>Still settled</dt>
                  <dd>{missingQuantityText(record.state.settled)}</dd>
                </div>
                <div>
                  <dt>Recovered</dt>
                  <dd>{missingQuantityText(record.state.actualRecovered)}</dd>
                </div>
              </dl>
              {record.notes && (
                <p className="text-(length:--text-body) whitespace-pre-wrap wrap-anywhere">
                  {record.notes}
                </p>
              )}
              {canSettle && !mode && !completionReview && (
                <div className="flex flex-wrap gap-2">
                  {!record.state.open.empty && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => choose("settle", record)}
                    >
                      Settle this case
                    </Button>
                  )}
                  {!record.state.settled.empty && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => choose("reopen", record)}
                    >
                      Reopen part of this case
                    </Button>
                  )}
                </div>
              )}
            </article>
          ))}
          {moreError && (
            <ScreenNotice
              tone="error"
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    void more();
                  }}
                >
                  Try again
                </Button>
              }
            >
              {moreError}
            </ScreenNotice>
          )}
          <QueryMore
            active={Boolean(page.nextId) && !moreError && !mode}
            loading={moreBusy}
            load={more}
            loadingLabel="missing cases"
          />
          {!mode && completion}
          {!mode && !completionReview && (
            <div className="flex flex-wrap gap-2">
              {canManage &&
                page.cases.length > 0 &&
                !page.balance.physicalCompleteAt && (
                  <Button
                    variant="outline"
                    onClick={() => choose("physical_complete")}
                  >
                    Nothing remains there
                  </Button>
                )}
              {canSettle && page.balance.physicalCompleteAt && (
                <Button variant="outline" onClick={() => choose("reopen_send")}>
                  Reopen worker balance
                </Button>
              )}
              {!historyOpen && (
                <LoadingButton
                  variant="outline"
                  loading={historyBusy}
                  onClick={() => void loadHistory(false)}
                >
                  Responsibility history
                </LoadingButton>
              )}
            </div>
          )}
          {mode && (
            <form
              className="job-inline-form"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                submit();
              }}
            >
              <h3 className="form-section-title" ref={title} tabIndex={-1}>
                {labels[mode]}
              </h3>
              {selected && (
                <p className="text-(length:--text-body) tabular-nums">
                  Available to {mode === "reopen" ? "reopen" : "settle"}:{" "}
                  {missingQuantityText(
                    mode === "reopen"
                      ? selected.state.settled
                      : selected.state.open,
                  )}
                </p>
              )}
              <fieldset
                disabled={locked || Boolean(stale)}
                className="grid gap-4"
              >
                {mode === "declare" && (
                  <div className="job-field-grid">
                    <DateField
                      label="Missing date"
                      value={date}
                      onChange={(next) => {
                        setDate(next);
                        setFieldErrors((current) => ({
                          ...current,
                          date: undefined,
                        }));
                      }}
                      error={fieldErrors.date}
                      onInvalidChange={setInvalidDate}
                    />
                    <RegisterFilterField
                      label="Cone tracking"
                      value={relation}
                      onChange={setRelation}
                      options={CONE_RELATION_OPTIONS}
                    />
                  </div>
                )}
                {(mode === "settle" || mode === "reopen") && (
                  <label className="job-check">
                    <Checkbox
                      checked={all}
                      onChange={(event) => setAll(event.target.checked)}
                    />
                    {mode === "settle"
                      ? "Settle the whole remaining case"
                      : "Reopen all still-settled material"}
                  </label>
                )}
                {(mode === "declare" ||
                  ((mode === "settle" || mode === "reopen") && !all)) && (
                  <div className="job-field-grid">
                    <JobField
                      label="Missing net kg"
                      value={net}
                      onChange={(value) => {
                        setNet(value);
                        setFieldErrors((current) => ({
                          ...current,
                          net: undefined,
                        }));
                      }}
                      error={fieldErrors.net}
                      numeric
                    />
                    <JobField
                      label="Missing cones"
                      value={cones}
                      onChange={(value) => {
                        setCones(value);
                        setFieldErrors((current) => ({
                          ...current,
                          cones: undefined,
                        }));
                      }}
                      error={fieldErrors.cones}
                      numeric
                    />
                  </div>
                )}
                <JobField
                  label="Reason / notes"
                  value={notes}
                  onChange={setNotes}
                  maxLength={1000}
                />
              </fieldset>
              {inputError && (
                <ScreenNotice tone="error">{inputError}</ScreenNotice>
              )}
              {(save.status === "uncertain" || save.status === "rejected") && (
                <ScreenNotice tone="error">{save.error.message}</ScreenNotice>
              )}
              {save.status === "invalidated" && (
                <ScreenNotice tone="error">
                  Your session, company or permissions changed. Reload before
                  continuing.
                </ScreenNotice>
              )}
              <div className="job-inline-actions">
                {save.status === "uncertain" ? (
                  <>
                    <Button
                      variant="outline"
                      onClick={() => {
                        void run((value) => value.check());
                      }}
                    >
                      Check save status
                    </Button>
                    <Button
                      variant="outline"
                      disabled={Boolean(save.retryBlocked)}
                      onClick={() => {
                        void run((value) => value.retry());
                      }}
                    >
                      Retry original save
                    </Button>
                  </>
                ) : stale ? (
                  <Button onClick={onChanged}>Reload current send</Button>
                ) : (
                  <>
                    <Button
                      variant="outline"
                      disabled={locked}
                      onClick={() => choose(null)}
                    >
                      Cancel
                    </Button>
                    <LoadingButton
                      type="submit"
                      loading={busy}
                      disabled={locked}
                    >
                      {labels[mode]}
                    </LoadingButton>
                  </>
                )}
              </div>
            </form>
          )}
          {historyOpen && (
            <div
              ref={historyRef}
              className="job-case-item"
              aria-busy={historyBusy}
            >
              <div className="job-detail-head">
                <h3 className="form-section-title">Responsibility history</h3>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={historyBusy}
                  onClick={() => setHistoryOpen(false)}
                >
                  Hide
                </Button>
              </div>
              {historyBusy && !history && (
                <div role="status" className="job-list-skeleton">
                  <span className="sr-only">
                    Loading responsibility history…
                  </span>
                  <Skeleton className="h-5 w-52 max-w-full" />
                  <Skeleton className="h-5 w-40 max-w-full" />
                </div>
              )}
              {history?.events.length === 0 && (
                <p className="job-detail-empty">
                  No responsibility changes recorded.
                </p>
              )}
              {history && history.events.length > 0 && (
                <DisclosureGroup className="job-rows">
                  {history.events.map((event) => (
                    <DisclosureRow
                      key={event.id}
                      summary={
                        <>
                          {changeLabel(event)} · {fmtDateTime(event.at)}
                        </>
                      }
                    >
                      <p className="text-(length:--text-meta) text-muted-foreground wrap-anywhere">
                        Recorded by {event.userId}
                      </p>
                      {event.data.before && (
                        <p className="text-(length:--text-body) tabular-nums">
                          Before: open{" "}
                          {missingQuantityText(event.data.before.state.open)} ·
                          settled{" "}
                          {missingQuantityText(event.data.before.state.settled)}
                        </p>
                      )}
                      {event.data.after && (
                        <p className="text-(length:--text-body) tabular-nums">
                          After: open{" "}
                          {missingQuantityText(event.data.after.state.open)} ·
                          settled{" "}
                          {missingQuantityText(event.data.after.state.settled)}
                        </p>
                      )}
                      {event.data.notes && (
                        <p className="text-(length:--text-body) whitespace-pre-wrap wrap-anywhere">
                          {event.data.notes}
                        </p>
                      )}
                    </DisclosureRow>
                  ))}
                </DisclosureGroup>
              )}
              {historyError && (
                <ScreenNotice
                  tone="error"
                  action={
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        void loadHistory(Boolean(history));
                      }}
                    >
                      Try again
                    </Button>
                  }
                >
                  {historyError}
                </ScreenNotice>
              )}
              <QueryMore
                active={Boolean(history?.next) && !historyError}
                loading={historyBusy}
                load={() => loadHistory(true)}
                loadingLabel="responsibility history"
              />
            </div>
          )}
        </>
      )}
    </section>
  );
}
