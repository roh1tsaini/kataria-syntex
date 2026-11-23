import { useCallback, useEffect, useRef, useState } from "react";
import {
  canWork,
  fmtDay,
  fmtKg,
  workerResponsibilityActionSchema,
  type JobSend,
  type MissingQuantity,
  type WorkerMissingCase,
  type WorkerResponsibilityAction,
  type WorkerResponsibilityEvent,
} from "@kataria-syntex/shared";
import {
  WorkerResponsibilitySaveController,
  friendlyError,
  useAuth,
  type WorkerResponsibilitySaveState,
} from "@kataria-syntex/app-core";
import {
  listWorkerResponsibility,
  listWorkerResponsibilityHistory,
} from "@/lib/business-api";
import { readWorkerActionContext } from "@/lib/worker-save-context";
import { JobField } from "./job-work-fields";
import { RegisterFilterField } from "./register-controls";
import { WorkerSendCompletePanel } from "./worker-send-complete-panel";
import { QueryMore } from "./query-more";
import { ScreenNotice } from "./screen-notice";
import { LoadingButton } from "./loading-button";
import { Skeleton } from "./motion";
import { Button } from "./ui/button";
import { DateField, todayIso } from "./ui/date-field";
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
function missingQuantityText(quantity: MissingQuantity): string {
  return `${quantity.netKg === null ? "kg unknown" : fmtKg(quantity.netKg) + " kg"} · ${quantity.cones === null ? "cones unknown" : quantity.cones + " cones"}`;
}
function changeLabel(event: WorkerResponsibilityEvent) {
  return labels[event.data.kind];
}

export function WorkerResponsibilityPanel({
  send,
  onChanged,
  onPendingChange,
  initialCompletionReview = false,
}: {
  send: JobSend;
  onChanged: () => void;
  onPendingChange: (pending: boolean) => void;
  initialCompletionReview?: boolean;
}) {
  const user = useAuth((state) => state.user);
  const canManage = canWork(user, "job_work.manage");
  const canSettle = canWork(user, "job_work.settle");
  const [page, setPage] = useState<Page | null>(null);
  const [history, setHistory] = useState<History | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [mode, setMode] = useState<Mode | null>(null);
  const [draftCaseId, setDraftCaseId] = useState(() => crypto.randomUUID());
  const [selected, setSelected] = useState<WorkerMissingCase | null>(null);
  const [net, setNet] = useState("");
  const [cones, setCones] = useState("");
  const [all, setAll] = useState(false);
  const [relation, setRelation] = useState("unknown");
  const [date, setDate] = useState(todayIso());
  const [invalidDate, setInvalidDate] = useState(false);
  const [notes, setNotes] = useState("");
  const [inputError, setInputError] = useState<string | null>(null);
  const [save, setSave] = useState<WorkerResponsibilitySaveState>({
    status: "idle",
  });
  const controller = useRef<WorkerResponsibilitySaveController | null>(null);
  const finished = useRef(false);
  const title = useRef<HTMLHeadingElement>(null);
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
    if (mode) title.current?.focus();
  }, [mode, selected]);

  const choose = (
    next: Mode | null,
    record: WorkerMissingCase | null = null,
  ) => {
    controller.current?.dispose();
    controller.current = null;
    setSave({ status: "idle" });
    finished.current = false;
    setInputError(null);
    setMode(next);
    if (next === "declare") setDraftCaseId(crypto.randomUUID());
    setSelected(record);
    setNet("");
    setCones("");
    setAll(false);
    setNotes("");
    setRelation("unknown");
  };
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
    if (mode === "declare" && invalidDate) {
      setInputError("Enter a valid missing date.");
      return;
    }
    const quantity = {
      netKg: net.trim() === "" ? null : Number(net),
      cones: cones.trim() === "" ? null : Number(cones),
    };
    if (
      (mode === "declare" ||
        (!all && (mode === "settle" || mode === "reopen"))) &&
      ((net.trim() !== "" && !/^\d+(?:\.\d{1,3})?$/.test(net.trim())) ||
        (cones.trim() !== "" && !/^\d+$/.test(cones.trim())))
    ) {
      setInputError(
        "Enter nonnegative kg with up to 3 decimals and whole cone counts. Leave unknown quantities blank.",
      );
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
      setInputError(
        "Check the date and quantities. Use whole cone counts and kg with up to 3 decimals.",
      );
      return;
    }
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
        setPage((current) =>
          current
            ? {
                ...result,
                cases: [
                  ...current.cases,
                  ...result.cases.filter(
                    (row) => !current.cases.some((old) => old.id === row.id),
                  ),
                ],
              }
            : result,
        );
    } catch (failure) {
      if (sequence === request.current) setMoreError(friendlyError(failure));
    } finally {
      if (sequence === request.current) setMoreBusy(false);
    }
  };
  const loadHistory = async (append = false) => {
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
        setHistory((current) =>
          append && current
            ? {
                ...result,
                events: [
                  ...current.events,
                  ...result.events.filter(
                    (event) =>
                      !current.events.some((old) => old.id === event.id),
                  ),
                ],
              }
            : result,
        );
    } catch (failure) {
      if (sequence === request.current) setHistoryError(friendlyError(failure));
    } finally {
      if (sequence === request.current) setHistoryBusy(false);
    }
  };

  return (
    <section className="job-section" aria-label="Worker responsibility">
      <h2 className="form-section-title">Missing yarn and responsibility</h2>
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
              Retry
            </Button>
          }
        >
          {error}
        </ScreenNotice>
      )}
      {!page && !error && (
        <div role="status" className="job-batch">
          <span className="sr-only">Loading worker responsibility…</span>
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
            <ScreenNotice tone="info">
              Open missing-yarn responsibility must be settled or recovered
              before this send can close. Review the cases below.
            </ScreenNotice>
          )}
          <p className="text-sm">
            {page.balance.physicalCompleteAt
              ? "Nothing physically remains at the worker."
              : "Physical completion has not been confirmed."}{" "}
            {page.hasOpenCases
              ? "Missing responsibility remains open."
              : page.balance.quantities.closed
                ? "Responsibility is closed."
                : "Responsibility is open."}
          </p>
          <p className="text-sm text-muted-foreground">
            Settlements release responsibility; they do not add returned yarn or
            stock.
          </p>
          {page.cases.length === 0 && (
            <p className="text-sm text-muted-foreground">
              No missing yarn recorded for this send.
            </p>
          )}
          {page.cases.map((record, index) => (
            <article
              className="job-batch"
              key={record.id}
              aria-label={`Missing case ${index + 1}`}
            >
              <h3 className="form-section-title">
                {fmtDay(record.date)} ·{" "}
                {record.state.open.empty
                  ? "No open responsibility"
                  : "Responsibility open"}
              </h3>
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
                  <dt>Recovered assigned to this case</dt>
                  <dd>{missingQuantityText(record.state.actualRecovered)}</dd>
                </div>
              </dl>
              {record.notes && (
                <p className="text-sm whitespace-pre-wrap wrap-anywhere">
                  {record.notes}
                </p>
              )}
              {canSettle && !mode && (
                <div className="flex flex-wrap gap-2">
                  {!record.state.open.empty && (
                    <Button
                      variant="outline"
                      onClick={() => choose("settle", record)}
                    >
                      Settle this case
                    </Button>
                  )}
                  {!record.state.settled.empty && (
                    <Button
                      variant="outline"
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
                  Retry cases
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
          {!mode && (
            <div className="flex flex-wrap gap-2">
              {canManage && !page.balance.quantities.closed && (
                <Button variant="outline" onClick={() => choose("declare")}>
                  Record missing yarn
                </Button>
              )}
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
            </div>
          )}
          {mode && (
            <form
              className="job-batch"
              onSubmit={(event) => {
                event.preventDefault();
                submit();
              }}
            >
              <h3 className="form-section-title" ref={title} tabIndex={-1}>
                {labels[mode]}
              </h3>
              <p className="text-sm text-muted-foreground">
                {mode === "declare"
                  ? "Record what is missing. Leave quantities blank when unknown; the case stays open until explicitly settled or recovered."
                  : mode === "settle"
                    ? "Release only the agreed missing quantity. The rest remains open."
                    : mode === "reopen"
                      ? "Make the worker responsible again for the chosen settled quantity. Earlier evidence stays recorded."
                      : mode === "physical_complete"
                        ? "Confirm that no material physically remains there. Any open missing cases keep responsibility open."
                        : "Confirm that material can remain with this worker again. Earlier returns and settlements stay recorded."}
              </p>
              {selected && (
                <p className="text-sm">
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
                      onChange={setDate}
                      onInvalidChange={setInvalidDate}
                    />
                    <RegisterFilterField
                      label="Missing cones compared with sent cones"
                      value={relation}
                      onChange={setRelation}
                      options={[
                        { value: "unknown", label: "Not known" },
                        { value: "same", label: "Same physical cones" },
                        {
                          value: "changed",
                          label: "Rewound or different cones",
                        },
                      ]}
                    />
                  </div>
                )}
                {(mode === "settle" || mode === "reopen") && (
                  <label className="job-check">
                    <input
                      type="checkbox"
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
                      label="Missing net kg (optional)"
                      value={net}
                      onChange={setNet}
                      numeric
                    />
                    <JobField
                      label="Missing cones (optional)"
                      value={cones}
                      onChange={setCones}
                      numeric
                    />
                  </div>
                )}
                <JobField
                  label="Reason / notes (optional)"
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
              <div className="flex flex-wrap gap-2">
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
                      Cancel action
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
          {!mode &&
            canManage &&
            !page.hasOpenCases &&
            !page.balance.quantities.closed && (
              <WorkerSendCompletePanel
                companyId={send.companyId}
                sendId={send.id}
                balance={page.balance}
                onComplete={onChanged}
                onPendingChange={onPendingChange}
                initialReview={initialCompletionReview}
              />
            )}
          <div className="job-batch">
            <h3 className="form-section-title">Responsibility history</h3>
            <p className="text-sm text-muted-foreground">
              These records remain available separately from entry history.
            </p>
            {!history && (
              <LoadingButton
                variant="outline"
                loading={historyBusy}
                onClick={() => {
                  void loadHistory();
                }}
              >
                View responsibility history
              </LoadingButton>
            )}
            {history?.events.length === 0 && (
              <p className="text-sm">No responsibility changes recorded.</p>
            )}
            {history && history.events.length > 0 && (
              <div className="divide-y divide-border border-t border-border">
                {history.events.map((event) => (
                  <details key={event.id}>
                    <summary>
                      {changeLabel(event)} ·{" "}
                      {new Date(event.at).toLocaleString()}
                    </summary>
                    <div className="grid gap-1 pt-1 pb-3">
                      <p className="text-(length:--text-meta) text-muted-foreground wrap-anywhere">
                        Recorded by {event.userId}
                      </p>
                      {event.data.before && (
                        <p className="text-(length:--text-body)">
                          Before: open{" "}
                          {missingQuantityText(event.data.before.state.open)} ·
                          settled{" "}
                          {missingQuantityText(event.data.before.state.settled)}
                        </p>
                      )}
                      {event.data.after && (
                        <p className="text-(length:--text-body)">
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
                    </div>
                  </details>
                ))}
              </div>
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
                    Retry history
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
        </>
      )}
    </section>
  );
}
