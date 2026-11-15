import { useEffect, useState } from "react";
import { friendlyError, useAuth } from "@kataria-syntex/app-core";
import {
  canWork,
  type JobSource,
  type JobSend,
  type MasterRecord,
  type RawEntry,
  type WorkerArrivalRecord,
  type WorkerSendBalanceRecord,
} from "@kataria-syntex/shared";
import {
  fetchWorkerArrival,
  listJobWork,
  listMasterRecords,
  listRawEntries,
  listWorkerSendBalances,
} from "@/lib/business-api";
import { useMasters } from "@/store/masters";
import { JobSendForm } from "./job-send-form";
import { JobWorkDetails } from "./job-work-details";
import { RawStockPage } from "./raw-stock-page";
import { ScreenNotice } from "./screen-notice";
import { Button } from "./ui/button";
import { WorkPage } from "./work-page";
import { WorkerArrivalForm } from "./worker-arrival-form";
import "@/ui/styles/job-work.css";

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
  useEffect(() => {
    let live = true;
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
    async function load(): Promise<TaskData> {
      if (task.kind === "check") {
        const raw = await listRawEntries(activeCompany);
        const entry = raw.entries.find((item) => item.id === task.id);
        if (!entry || !raw.stock[task.id]?.requiresCheck)
          throw new TaskUnavailable(
            "This receipt no longer needs a stock check. Return to the overview and refresh.",
          );
        return { kind: "check", entry };
      }
      if (task.kind === "send") {
        const [raw, jobs, parties, colors, tare] = await Promise.all([
          listRawEntries(activeCompany),
          listJobWork(activeCompany),
          listMasterRecords("party"),
          listMasterRecords("color"),
          listMasterRecords("tare_item"),
        ]);
        const summary = raw.stock[task.id];
        const sources = jobs.stock.filter(
          (source) => source.receiptId === task.id,
        );
        if (
          !raw.entries.some((entry) => entry.id === task.id) ||
          !summary ||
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
          stock: jobs.stock,
          source: sources[0],
          masters: [...parties.records, ...colors.records, ...tare.records],
        };
      }
      const jobs = await listJobWork(activeCompany);
      if (task.kind === "receive" || task.kind === "review") {
        const send = jobs.sends.find(
          (item) => item.id === task.id && item.companyId === activeCompany,
        );
        if (!send)
          throw new TaskUnavailable(
            "That original send is unavailable. Return to the overview and refresh.",
          );
        const balances = await listWorkerSendBalances(activeCompany, [send.id]);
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
        const [parties, colors] = await Promise.all([
          listMasterRecords("party"),
          listMasterRecords("color"),
        ]);
        return {
          kind: "receive",
          sends: jobs.sends,
          send,
          masters: [...parties.records, ...colors.records],
        };
      }
      const [arrival, parties, colors] = await Promise.all([
        fetchWorkerArrival(activeCompany, task.id),
        listMasterRecords("party"),
        listMasterRecords("color"),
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
        sends: jobs.sends,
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
    };
  }, [task.kind, task.id, companyId, accountId, allowed, attempt]);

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
          <p role="status">Loading current record…</p>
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
        onMaster={(record) =>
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
          )
        }
      />
    );
  if (data.kind === "review")
    return (
      <JobWorkDetails
        send={data.send}
        balance={data.balance}
        initialCompletionReview
        onBack={onBack}
        onRefresh={() => onSaved()}
        onReceive={() => {}}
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
