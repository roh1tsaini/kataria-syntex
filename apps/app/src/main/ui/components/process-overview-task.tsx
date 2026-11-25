import { useCallback, useEffect, useState } from "react";
import { ApiError, friendlyError, useAuth } from "@kataria-syntex/app-core";
import {
  canWork,
  type JobSource,
  type JobSend,
  type MasterRecord,
  type OrderRecord,
  type OrderStatus,
  formatOrderNumber,
  type RawEntry,
  type WorkerArrivalRecord,
  type WorkerSendBalanceRecord,
} from "@kataria-syntex/shared";
import {
  fetchWorkerArrival,
  fetchOrder,
  changeOrderStatus,
  listJobWork,
  listRawEntries,
  listWorkerSendBalances,
} from "@/lib/business-api";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import { masterListQuery } from "@/lib/register-queries";
import { useMasters } from "@/store/masters";
import { JobSendForm } from "./job-send-form";
import { JobWorkDetails } from "./job-work-details";
import { Skeleton } from "./motion";
import { RawStockPage } from "./raw-stock-page";
import { ScreenNotice } from "./screen-notice";
import { Button } from "./ui/button";
import { WorkPage } from "./work-page";
import { Textarea } from "./ui/textarea";
import { retainSaveGuard, releaseSaveGuard } from "@/ui/lib/save-guard";
import { WorkerArrivalForm } from "./worker-arrival-form";
import "@/ui/styles/job-work.css";

export type OverviewTask = {
  kind: "check" | "send" | "receive" | "review" | "match" | "order_status";
  id: string;
};

type TaskData =
  | { kind: "order_status"; order: OrderRecord }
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
      task.kind === "order_status"
        ? "orders.manage"
        : task.kind === "check"
          ? "receipts.manage"
          : "job_work.manage",
    ) &&
    (task.kind !== "send" ||
      canWork(user, "stock.view") ||
      canWork(user, "receipts.manage"));
  const [data, setData] = useState<TaskData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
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
      if (task.kind === "order_status") {
        const order = await fetchOrder(activeCompany, task.id, signal);
        if (order.companyId !== activeCompany)
          throw new TaskUnavailable(
            "This order is unavailable in the current company.",
          );
        return { kind: "order_status", order };
      }
      if (task.kind === "check") {
        const raw = await listRawEntries(activeCompany, signal);
        const entry = raw.entries.find((item) => item.id === task.id);
        if (!entry || !raw.stock[task.id]?.requiresCheck)
          throw new TaskUnavailable(
            "This receipt no longer needs a stock check. Return to the overview and refresh.",
          );
        return { kind: "check", entry };
      }
      if (task.kind === "send") {
        const [raw, jobs, parties, colors, tare] = await Promise.all([
          listRawEntries(activeCompany, signal),
          listJobWork(activeCompany, signal),
          readMasters("party"),
          readMasters("color"),
          readMasters("tare_item"),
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
      if (task.kind === "receive" || task.kind === "review") {
        const jobs = await listJobWork(activeCompany, signal);
        const send = jobs.sends.find(
          (item) => item.id === task.id && item.companyId === activeCompany,
        );
        if (!send)
          throw new TaskUnavailable(
            "That original send is unavailable. Return to the overview and refresh.",
          );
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
        const [parties, colors] = await Promise.all([
          readMasters("party"),
          readMasters("color"),
        ]);
        return {
          kind: "receive",
          sends: jobs.sends,
          send,
          masters: [...parties.records, ...colors.records],
        };
      }
      const [jobs, arrival, parties, colors] = await Promise.all([
        listJobWork(activeCompany, signal),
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
      request.abort();
    };
  }, [task.kind, task.id, companyId, accountId, accountKey, allowed, attempt]);

  if (!data || !allowed || !companyId) {
    const title =
      task.kind === "order_status"
        ? "Update order status"
        : task.kind === "send"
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
  if (data.kind === "order_status")
    return (
      <OrderStatusPage
        order={data.order}
        onBack={onBack}
        onDone={() => onSaved()}
      />
    );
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

function OrderStatusPage({
  order,
  onBack,
  onDone,
}: {
  order: OrderRecord;
  onBack: () => void;
  onDone: () => void;
}) {
  const [currentOrder, setCurrentOrder] = useState(order);
  const [revisionConflict, setRevisionConflict] = useState(false);
  order = currentOrder;
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selection, setSelection] = useState<{
    status: OrderStatus;
    label: string;
    cancelScope?: "remaining" | "all";
  } | null>(null);
  useEffect(() => {
    if (!saving) return;
    retainSaveGuard();
    return () => releaseSaveGuard();
  }, [saving]);
  const active = order.status === "open" || order.status === "in_progress";
  const hasCompleted = order.lines.some((line) => line.status === "completed");
  const actions: {
    status: OrderStatus;
    label: string;
    cancelScope?: "remaining" | "all";
  }[] = [];
  if (order.status === "open")
    actions.push({ status: "in_progress", label: "Mark in progress" });
  if (active) {
    actions.push({ status: "completed", label: "Complete order" });
    if (hasCompleted)
      actions.push({
        status: "cancelled",
        label: "Cancel remaining lines",
        cancelScope: "remaining",
      });
    actions.push({
      status: "cancelled",
      label: hasCompleted ? "Cancel entire order" : "Cancel order",
      cancelScope: "all",
    });
  }
  if (!active) actions.push({ status: "open", label: "Reopen order" });
  async function submit() {
    if (!selection || saving || revisionConflict) return;
    setSaving(true);
    setError(null);
    try {
      await changeOrderStatus(order.id, {
        target: "order",
        status: selection.status,
        revision: order.revision,
        reason: reason.trim() || null,
        ...(selection.cancelScope
          ? { cancelScope: selection.cancelScope }
          : {}),
      });
      onDone();
    } catch (failure) {
      if (
        failure instanceof ApiError &&
        failure.code === "order_revision_conflict"
      ) {
        setRevisionConflict(true);
        return;
      }
      setError(
        friendlyError(
          failure,
          "Could not confirm the update. Return to the overview and refresh the order before trying again.",
        ),
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <WorkPage
      id="overview-order-status"
      title="Update order status"
      description={`${formatOrderNumber(order.number)} · ${order.partyName}`}
      onBack={onBack}
      backDisabled={saving}
    >
      {revisionConflict && (
        <ScreenNotice
          tone="error"
          action={
            <Button
              variant="outline"
              size="sm"
              disabled={saving}
              onClick={() => {
                setSaving(true);
                void fetchOrder(order.companyId, order.id)
                  .then((latest) => {
                    setCurrentOrder(latest);
                    setSelection(null);
                    setReason("");
                    setError(null);
                    setRevisionConflict(false);
                  })
                  .catch((failure: unknown) => setError(friendlyError(failure)))
                  .finally(() => setSaving(false));
              }}
            >
              Reload order
            </Button>
          }
        >
          This order changed elsewhere. Reload it before trying again.
        </ScreenNotice>
      )}
      {error && <ScreenNotice tone="error">{error}</ScreenNotice>}
      <div className="flex flex-wrap gap-2">
        {actions.map((action) => (
          <Button
            key={action.label}
            variant={selection?.label === action.label ? "default" : "outline"}
            disabled={saving}
            onClick={() => setSelection(action)}
          >
            {action.label}
          </Button>
        ))}
      </div>
      {selection && (
        <>
          {(selection.status === "completed" ||
            selection.status === "cancelled") && (
            <label htmlFor="overview-order-reason">
              Reason (optional)
              <Textarea
                id="overview-order-reason"
                maxLength={1000}
                value={reason}
                disabled={saving}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
          )}
          <Button
            disabled={saving || revisionConflict}
            onClick={() => void submit()}
          >
            {saving ? "Saving…" : `Confirm ${selection.label.toLowerCase()}`}
          </Button>
        </>
      )}
    </WorkPage>
  );
}
