import { useCallback, useEffect, useState } from "react";
import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import type { JobSource, JobSend } from "@kataria-syntex/shared/job-work";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import type { RawEntry } from "@kataria-syntex/shared/business";
import type { WorkerArrivalRecord } from "@kataria-syntex/shared/worker-arrival";
import type { WorkerSendBalanceRecord } from "@kataria-syntex/shared/worker-send-balance";
import {
  fetchJobSend,
  fetchJobStock,
  fetchRawReceipt,
  fetchWorkerArrival,
  listJobSendsPage,
  listWorkerSendBalances,
} from "@/lib/business-api";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import { masterListQuery } from "@/lib/register-queries";
import { useMasters } from "@/store/masters";
import { JobSendForm } from "./job-send-form";
import { JobSendHistoryPage } from "./job-send-history";
import { JobWorkDetails } from "./job-work-details";
import { Skeleton } from "./motion";
import { RawStockPage } from "./raw-stock-page";
import { ScreenNotice } from "./screen-notice";
import { Button } from "./ui/button";
import { WorkPage } from "./work-page";
import { WorkerArrivalForm } from "./worker-arrival-form";
import "@/ui/styles/job-work.css";

/** Page tasks restored from `task`; the order status sheet floats over Home. */
export type OverviewTask = {
  kind: "check" | "send" | "receive" | "review" | "match";
  id: string;
};

type TaskData =
  | { kind: "check"; entry: RawEntry }
  | {
      kind: "send";
      stock: JobSource[];
      source: JobSource;
      masters: MasterRecord[];
    }
  | {
      kind: "receive";
      sends: JobSend[];
      send: JobSend;
      masters: MasterRecord[];
    }
  | { kind: "review"; send: JobSend; balance: WorkerSendBalanceRecord }
  | {
      kind: "match";
      sends: JobSend[];
      record: WorkerArrivalRecord;
      masters: MasterRecord[];
    };

class TaskUnavailable extends Error {}

/** Each restored task resolves its original record again under the current access. */
export function ProcessOverviewTask({
  task,
  companyId,
  onBack,
  onChanged,
  onSaved,
}: {
  task: OverviewTask;
  companyId: string | null;
  onBack: () => void;
  onChanged: () => void;
  onSaved: (arrivalId?: string) => void;
}) {
  const user = useAuth((state) => state.user);
  const accountId = user?.id;
  const accountKey = registerAccountKey(user);
  const allowed =
    canWork(
      user,
      task.kind === "check" ? "receipts.manage" : "job_work.manage",
    ) &&
    (task.kind !== "send" ||
      canWork(user, "stock.view") ||
      canWork(user, "receipts.manage"));
  const [data, setData] = useState<TaskData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // A review task covers its own Change history page: the send page already
  // owns this task, so the history opens over it rather than as a layer.
  const [sendHistory, setSendHistory] = useState(false);
  const acceptMaster = useCallback((record: MasterRecord) => {
    setData((current) =>
      current?.kind === "send"
        ? {
            ...current,
            masters: [
              ...current.masters.filter((item) => item.id !== record.id),
              record,
            ],
          }
        : current,
    );
  }, []);
  useEffect(() => {
    let live = true;
    const request = new AbortController();
    const { signal } = request;
    setData(null);
    setError(null);
    if (!companyId || !accountId || !allowed) {
      setError(
        "This action is unavailable with your current access or company.",
      );
      return () => {
        live = false;
      };
    }
    const activeCompany = companyId;
    const readMasters = (kind: "party" | "color" | "tare_item") =>
      appQueryClient.fetchQuery({
        ...masterListQuery(accountKey, kind),
        staleTime: 0,
      });
    async function load(): Promise<TaskData> {
      if (task.kind === "check") {
        let detail;
        try {
          detail = await fetchRawReceipt(activeCompany, task.id, signal);
        } catch (err) {
          if (err instanceof ApiError && err.status === 404) {
            throw new TaskUnavailable(
              "This receipt no longer needs a stock check. Return to the overview and refresh.",
            );
          }
          throw err;
        }
        if (!detail.stock.requiresCheck)
          throw new TaskUnavailable(
            "This receipt no longer needs a stock check. Return to the overview and refresh.",
          );
        return { kind: "check", entry: detail.entry };
      }
      if (task.kind === "send") {
        let detail;
        let stock: JobSource[];
        let parties;
        let colors;
        let tare;
        try {
          [detail, stock, parties, colors, tare] = await Promise.all([
            fetchRawReceipt(activeCompany, task.id, signal),
            fetchJobStock(activeCompany, signal),
            readMasters("party"),
            readMasters("color"),
            readMasters("tare_item"),
          ]);
        } catch (err) {
          if (err instanceof ApiError && err.status === 404) {
            throw new TaskUnavailable(
              "This receipt is no longer available to send. Return to the overview and refresh its stock.",
            );
          }
          throw err;
        }
        const summary = detail.stock;
        const sources = stock.filter((source) => source.receiptId === task.id);
        if (
          summary.requiresCheck ||
          summary.allMaterialMoved ||
          summary.availableKg === 0 ||
          sources.length !== 1 ||
          sources[0].availableKg === 0
        )
          throw new TaskUnavailable(
            "This receipt is no longer available to send. Return to the overview and refresh its stock.",
          );
        return {
          kind: "send",
          stock,
          source: sources[0],
          masters: [...parties.records, ...colors.records, ...tare.records],
        };
      }
      if (task.kind === "receive" || task.kind === "review") {
        let send: JobSend;
        try {
          send = await fetchJobSend(activeCompany, task.id, signal);
        } catch (err) {
          if (err instanceof ApiError && err.status === 404) {
            throw new TaskUnavailable(
              "That original send is unavailable. Return to the overview and refresh.",
            );
          }
          throw err;
        }
        const balances = await listWorkerSendBalances(
          activeCompany,
          [send.id],
          signal,
        );
        const balance = balances[send.id];
        if (
          !balance ||
          balance.quantities.closed ||
          (task.kind === "review" && balance.revision < 1)
        )
          throw new TaskUnavailable(
            "This send's open responsibility is unavailable. Return to the overview and refresh.",
          );
        if (task.kind === "review") return { kind: "review", send, balance };
        const [sendsPage, parties, colors] = await Promise.all([
          listJobSendsPage(
            {
              company: activeCompany,
              status: "pending",
              sort: "date",
              direction: "desc",
            },
            undefined,
            signal,
          ),
          readMasters("party"),
          readMasters("color"),
        ]);
        const sends = [
          send,
          ...sendsPage.sends.filter((item) => item.id !== send.id),
        ];
        return {
          kind: "receive",
          sends,
          send,
          masters: [...parties.records, ...colors.records],
        };
      }
      const [sendsPage, arrival, parties, colors] = await Promise.all([
        listJobSendsPage(
          {
            company: activeCompany,
            status: "pending",
            sort: "date",
            direction: "desc",
          },
          undefined,
          signal,
        ),
        fetchWorkerArrival(activeCompany, task.id, signal),
        readMasters("party"),
        readMasters("color"),
      ]);
      if (
        arrival.record.arrival.companyId !== activeCompany ||
        arrival.record.matchingStatus === "matched"
      )
        throw new TaskUnavailable(
          "This arrival no longer needs matching. Return to the overview and refresh.",
        );
      return {
        kind: "match",
        sends: sendsPage.sends,
        record: arrival.record,
        masters: [...parties.records, ...colors.records],
      };
    }
    void load()
      .then((result) => {
        if (
          live &&
          useMasters.getState().activeCompanyId === activeCompany &&
          useAuth.getState().user?.id === accountId
        )
          setData(result);
      })
      .catch((failure: unknown) => {
        if (live)
          setError(
            failure instanceof TaskUnavailable
              ? failure.message
              : friendlyError(failure, "Could not open this work."),
          );
      });
    return () => {
      live = false;
      request.abort();
    };
  }, [task.kind, task.id, companyId, accountId, accountKey, allowed, attempt]);

  if (!data || !allowed || !companyId) {
    const title =
      task.kind === "send"
        ? "Send to job worker"
        : task.kind === "check"
          ? "Check stock"
          : task.kind === "review"
            ? "Review completion"
            : "Receive yarn";
    return (
      <WorkPage id="overview-task-loading" title={title} onBack={onBack}>
        {error ? (
          <ScreenNotice
            tone="error"
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => setAttempt((value) => value + 1)}
              >
                Try again
              </Button>
            }
          >
            {error}
          </ScreenNotice>
        ) : (
          <div role="status" className="work-loading-fields">
            <span className="sr-only">Loading current record…</span>
            {[0, 1, 2].map((field) => (
              <div key={field} className="space-y-2">
                <Skeleton className="h-4 w-28 max-w-full" />
                <Skeleton className="h-(--control-h) w-full rounded-(--radius-control)" />
              </div>
            ))}
          </div>
        )}
      </WorkPage>
    );
  }
  if (data.kind === "check")
    return (
      <RawStockPage
        entry={data.entry}
        initialCheck
        onBack={onBack}
        onChanged={onChanged}
      />
    );
  if (data.kind === "send")
    return (
      <JobSendForm
        companyId={companyId}
        stock={data.stock}
        masters={data.masters}
        initialSourceId={data.source.id}
        onBack={onBack}
        onSaved={() => onSaved()}
        onMaster={acceptMaster}
      />
    );
  if (data.kind === "review")
    return sendHistory ? (
      <JobSendHistoryPage
        send={data.send}
        onBack={() => setSendHistory(false)}
      />
    ) : (
      <JobWorkDetails
        send={data.send}
        balance={data.balance}
        initialCompletionReview
        onBack={onBack}
        onRefresh={() => onSaved()}
        onReceive={() => {}}
        onHistory={() => setSendHistory(true)}
        canReceive={false}
      />
    );
  return (
    <WorkerArrivalForm
      companyId={companyId}
      sends={data.sends}
      masters={data.masters}
      initialSend={data.kind === "receive" ? data.send : null}
      record={data.kind === "match" ? data.record : null}
      onBack={onBack}
      onSaved={(id) => onSaved(id)}
      onReload={() => setAttempt((value) => value + 1)}
    />
  );
}
