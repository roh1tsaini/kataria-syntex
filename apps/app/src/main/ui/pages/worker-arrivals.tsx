import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { ArrowDownToLine, RefreshCw } from "lucide-react";
import {
  canWork,
  fmtDay,
  fmtKg,
  type JobSend,
  type MasterRecord,
  type WorkerArrivalPage,
  type WorkerArrivalRecord,
} from "@kataria-syntex/shared";
import { friendlyError, toastError, useAuth } from "@kataria-syntex/app-core";
import {
  fetchWorkerArrival,
  listWorkerArrivals,
  listJobWork,
  listMasterRecords,
} from "@/lib/business-api";
import { useMasters } from "@/store/masters";
import { PageLayout } from "@/ui/components/page-layout";
import { PageHeader } from "@/ui/components/page-header";
import { WorkPage } from "@/ui/components/work-page";
import { WorkLayerSkeleton } from "@/ui/components/work-layer-skeleton";
import { RegisterCard, RegisterTable } from "@/ui/components/register-card";
import {
  RegisterBoard,
  RegisterViewControl,
  useRegisterView,
} from "@/ui/components/register-board";
import { Button } from "@/ui/components/ui/button";
import { Badge } from "@/ui/components/ui/badge";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Skeleton } from "@/ui/components/motion";
import { QueryMore } from "@/ui/components/query-more";
import { WorkerArrivalForm } from "@/ui/components/worker-arrival-form";
import {
  WorkerArrivalDetails,
  arrivalMatchingLabel,
  arrivalRegisterRow,
} from "@/ui/components/worker-arrival-details";
import {
  WORK_LAYER_PARAM,
  createWorkLayers,
  isWorkLayerId,
  useWorkLayerMemory,
  useWorkLayers,
} from "@/ui/lib/work-layers";
import { reestablishSaveTrap } from "@/ui/lib/save-guard";
import "@/ui/styles/job-work.css";

type ArrivalLayer =
  | { kind: "new" }
  | { kind: "seeded"; sendId: string | null; recovered: boolean }
  | { kind: "detail"; id: string }
  | { kind: "edit"; id: string };

/** Arrival creation, details and editing open as dedicated work pages. */
const arrivalLayers = createWorkLayers<ArrivalLayer>(
  (part) => {
    if (part === "new") return { kind: "new" };
    if (part.startsWith("new:send:")) {
      const pieces = part.split(":");
      const valid =
        (pieces.length === 3 ||
          (pieces.length === 4 && pieces[3] === "recovered")) &&
        isWorkLayerId(pieces[2] ?? "");
      return {
        kind: "seeded",
        sendId: valid ? pieces[2] : null,
        recovered: pieces[3] === "recovered",
      };
    }
    const match = /^(detail|edit):(.+)$/.exec(part);
    return match && isWorkLayerId(match[2])
      ? { kind: match[1] as "detail" | "edit", id: match[2] }
      : null;
  },
  (layer) => {
    if (layer.kind === "new") return "new";
    if (layer.kind === "seeded")
      return `new:send:${layer.sendId ?? "!invalid"}${layer.recovered ? ":recovered" : ""}`;
    return `${layer.kind}:${layer.id}`;
  },
);

const ARRIVAL_COLUMNS = [
  { id: "needs_matching", label: "Needs matching" },
  { id: "partially_matched", label: "Partly matched" },
  { id: "matched", label: "Matched" },
];

type ArrivalRow = WorkerArrivalPage["arrivals"][number];

function mergeArrivals(...groups: readonly ArrivalRow[][]): ArrivalRow[] {
  const byId = new Map<string, ArrivalRow>();
  for (const row of groups.flat()) {
    const previous = byId.get(row.id);
    if (!previous || row.revision >= previous.revision) byId.set(row.id, row);
  }
  return [...byId.values()].sort(
    (left, right) =>
      right.date.localeCompare(left.date) || right.id.localeCompare(left.id),
  );
}

/** Resolve the original send again for each opened or restored seeded task. */
function SeededArrival({
  companyId,
  sendId,
  recovered,
  masters,
  onBack,
  onSaved,
  onReload,
}: {
  companyId: string;
  sendId: string | null;
  recovered: boolean;
  masters: MasterRecord[];
  onBack: () => void;
  onSaved: (id: string) => void;
  onReload: (id: string) => void;
}) {
  const [result, setResult] = useState<
    | { status: "loading" }
    | { status: "error"; message: string }
    | { status: "ready"; send: JobSend; sends: JobSend[] }
  >({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    if (!sendId) {
      setResult({
        status: "error",
        message:
          "That original send is unavailable. Go back and choose a send.",
      });
      return;
    }
    setResult({ status: "loading" });
    listJobWork(companyId)
      .then(({ sends }) => {
        if (!live) return;
        const send = sends.find(
          (item) => item.id === sendId && item.companyId === companyId,
        );
        setResult(
          send
            ? { status: "ready", send, sends }
            : {
                status: "error",
                message:
                  "That original send is unavailable. Go back and choose a send.",
              },
        );
      })
      .catch((failure: unknown) => {
        if (live)
          setResult({ status: "error", message: friendlyError(failure) });
      });
    return () => {
      live = false;
    };
  }, [companyId, sendId, attempt]);
  if (result.status === "loading") return <WorkLayerSkeleton />;
  if (result.status === "error")
    return (
      <WorkPage
        id="worker-arrival"
        title="Receive yarn"
        description="We could not open the original send."
        onBack={onBack}
      >
        <ScreenNotice
          tone="error"
          action={
            sendId ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setAttempt((value) => value + 1)}
              >
                Try again
              </Button>
            ) : undefined
          }
        >
          {result.message}
        </ScreenNotice>
      </WorkPage>
    );
  return (
    <WorkerArrivalForm
      companyId={companyId}
      sends={result.sends}
      masters={masters}
      initialSend={result.send}
      initialRecovered={recovered}
      record={null}
      onBack={onBack}
      onSaved={onSaved}
      onReload={onReload}
    />
  );
}

export function WorkerArrivalsPage() {
  const user = useAuth((state) => state.user);
  const companyId = useMasters((state) => state.activeCompanyId);
  const canManage = canWork(user, "job_work.manage");
  const scope = `${user?.id ?? ""}:${companyId ?? ""}:${user?.permissionVersion ?? ""}:${user?.workRole?.version ?? ""}`;
  const current = useRef(scope);
  current.current = scope;
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const taskNavigation = useRef({ setParams, state: location.state });
  taskNavigation.current = { setParams, state: location.state };
  const setTaskParams = useCallback(
    (
      next: URLSearchParams | ((current: URLSearchParams) => URLSearchParams),
      options?: { replace?: boolean },
    ) =>
      taskNavigation.current.setParams(next, {
        ...options,
        state: taskNavigation.current.state,
        preventScrollReset: true,
      }),
    [],
  );
  const { view: registerView, setView } = useRegisterView();
  const rootRef = useRef<HTMLDivElement>(null);
  const registerTitleRef = useRef<HTMLHeadingElement>(null);
  const [page, setPage] = useState<WorkerArrivalPage | null>(null);
  const [sends, setSends] = useState<JobSend[]>([]);
  const [masters, setMasterRecords] = useState<MasterRecord[]>([]);
  const [record, setRecord] = useState<WorkerArrivalRecord | null>(null);
  const [recordError, setRecordError] = useState<string | null>(null);
  const recordsInFlight = useRef(new Set<string>());
  const pendingSavedId = useRef<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const moreInFlight = useRef(false);
  const loadGeneration = useRef(0);
  const [tick, setTick] = useState(0);
  const [loadedScope, setLoadedScope] = useState<string | null>(null);
  const visible = loadedScope === scope;
  // The task stack is derived from the URL: browser/Android Back walks the
  // open pages, and a reload restores them.
  const layers = useMemo(
    () => arrivalLayers.parse(params.get(WORK_LAYER_PARAM)),
    [params],
  );
  const { appendLayer, closeLayers, replaceLayers } = useWorkLayers(
    arrivalLayers,
    setTaskParams,
  );
  useWorkLayerMemory(rootRef, layers.length);
  const lastLoad = useRef({ scope, tick });
  const hadCompanyScope = useRef(Boolean(companyId));
  useEffect(() => {
    void useMasters
      .getState()
      .load()
      .catch((failure: unknown) => setError(friendlyError(failure)));
  }, []);
  useEffect(() => {
    let live = true;
    loadGeneration.current += 1;
    if (lastLoad.current.scope !== scope) {
      setPage(null);
      setRecord(null);
      setRecordError(null);
      pendingSavedId.current = null;
      setLoadedScope(null);
      setMoreError(null);
      // Account, company or role changed; open task pages do not survive it.
      if (hadCompanyScope.current) closeLayers(0);
    }
    if (companyId) hadCompanyScope.current = true;
    lastLoad.current = { scope, tick };
    setError(null);
    if (!companyId) return;
    Promise.all([
      listWorkerArrivals(companyId),
      listJobWork(companyId),
      listMasterRecords("party"),
      listMasterRecords("color"),
    ])
      .then(([arrivals, jobs, parties, colors]) => {
        if (!live || current.current !== scope) return;
        setPage(arrivals);
        setMoreError(null);
        setSends(jobs.sends);
        setMasterRecords([...parties.records, ...colors.records]);
        setLoadedScope(scope);
      })
      .catch((failure: unknown) => {
        if (live && current.current === scope) setError(friendlyError(failure));
      });
    return () => {
      live = false;
    };
  }, [companyId, scope, tick, closeLayers]);
  const requestedSend = params.get("send");
  useEffect(() => {
    if (requestedSend === null || (!visible && !error)) return;
    // Deep links open the seeded form; without the manage permission there is nothing to open.
    if (!canManage) {
      setTaskParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          next.delete("send");
          next.delete("recovered");
          return next;
        },
        { replace: true },
      );
      reestablishSaveTrap();
      return;
    }
    setTaskParams(
      (previous) => {
        if (!previous.has("send")) return previous;
        const next = new URLSearchParams(previous);
        const sendId = next.get("send") ?? "";
        const recovered = next.get("recovered") === "1";
        next.delete("send");
        next.delete("recovered");
        return arrivalLayers.withLayers(next, [
          ...arrivalLayers.parse(next.get(WORK_LAYER_PARAM)),
          {
            kind: "seeded",
            sendId: isWorkLayerId(sendId) ? sendId : null,
            recovered,
          },
        ]);
      },
      { replace: true },
    );
    reestablishSaveTrap();
  }, [requestedSend, canManage, setTaskParams, visible, error]);
  const loadRecord = useCallback(
    async (id: string) => {
      if (!companyId) return;
      const captured = scope;
      const requestKey = `${captured}:${id}`;
      if (recordsInFlight.current.has(requestKey)) return;
      recordsInFlight.current.add(requestKey);
      setRecordError(null);
      try {
        const next = await fetchWorkerArrival(companyId, id);
        if (current.current !== captured) return;
        setRecord(next.record);
        const includeSaved = pendingSavedId.current === id;
        setPage((previous) => {
          if (
            !previous ||
            (!includeSaved && !previous.arrivals.some((row) => row.id === id))
          )
            return previous;
          return {
            ...previous,
            arrivals: mergeArrivals(previous.arrivals, [
              arrivalRegisterRow(next.record),
            ]),
          };
        });
        if (includeSaved) pendingSavedId.current = null;
      } catch (failure) {
        if (current.current === captured)
          setRecordError(friendlyError(failure));
      } finally {
        recordsInFlight.current.delete(requestKey);
      }
    },
    [companyId, scope],
  );
  // The detail/edit page the user sees, if any, is derived from the stack.
  const recordLayerId = useMemo(() => {
    for (let index = layers.length - 1; index >= 0; index -= 1) {
      const layer = layers[index];
      if (layer.kind === "detail" || layer.kind === "edit") return layer.id;
    }
    return null;
  }, [layers]);
  useEffect(() => {
    if (!recordLayerId) setRecord(null);
  }, [recordLayerId]);
  useEffect(() => {
    if (!visible || !recordLayerId) return;
    if (record?.arrival.id === recordLayerId) return;
    void loadRecord(recordLayerId);
  }, [visible, recordLayerId, record, loadRecord]);
  // Editing needs the manage permission; a stale edit layer is dropped.
  useEffect(() => {
    if (canManage) return;
    const firstEdit = layers.findIndex((layer) => layer.kind !== "detail");
    if (firstEdit === -1) return;
    toastError("This arrival action is not available with your role.");
    closeLayers(firstEdit);
  }, [canManage, layers, closeLayers]);
  const loadMore = useCallback(async () => {
    if (!companyId || !page?.nextCursor || moreInFlight.current) return;
    const captured = scope;
    const generation = loadGeneration.current;
    moreInFlight.current = true;
    setLoadingMore(true);
    try {
      const next = await listWorkerArrivals(companyId, page.nextCursor);
      if (current.current !== captured || loadGeneration.current !== generation)
        return;
      setPage((previous) =>
        previous
          ? {
              arrivals: mergeArrivals(previous.arrivals, next.arrivals),
              nextCursor: next.nextCursor,
            }
          : next,
      );
      setMoreError(null);
    } catch (failure) {
      if (current.current === captured && loadGeneration.current === generation)
        setMoreError(friendlyError(failure));
    } finally {
      moreInFlight.current = false;
      setLoadingMore(false);
    }
  }, [companyId, page?.nextCursor, scope]);
  const saved = (id: string) => {
    // The save landed; land on its details page. Back returns to the register.
    pendingSavedId.current = id;
    setRecord(null);
    setRecordError(null);
    replaceLayers([{ kind: "detail", id }]);
    void loadRecord(id);
  };
  const workerName = (id: string) =>
    masters.find((master) => master.id === id)?.name ??
    sends.find((send) => send.workerId === id)?.workerName ??
    "Worker unavailable";
  const view = (row: WorkerArrivalPage["arrivals"][number]) => (
    <Button
      variant="outline"
      size="sm"
      onClick={() => {
        appendLayer({ kind: "detail", id: row.id });
      }}
      aria-label={`View arrival ${row.id}`}
    >
      View arrival
    </Button>
  );
  const match = (row: ArrivalRow) => {
    if (!canManage || row.matchingStatus === "matched") return;
    setRecord(null);
    setRecordError(null);
    appendLayer({ kind: "edit", id: row.id });
  };
  const recordName = (row: ArrivalRow) =>
    `${workerName(row.workerId)} · ${row.challanNo || fmtDay(row.date)} · ${row.id}`;
  const movesFor = (row: ArrivalRow) =>
    canManage && row.matchingStatus !== "matched"
      ? [
          {
            targetId: "matched",
            label: "Match arrival",
            onMove: () => match(row),
          },
        ]
      : [];
  const listActions = (row: ArrivalRow) => (
    <div className="flex flex-wrap gap-2">
      {view(row)}
      {canManage && row.matchingStatus !== "matched" && (
        <Button
          variant="outline"
          size="sm"
          aria-label={`Move ${recordName(row)}`}
          onClick={() => match(row)}
        >
          Move
        </Button>
      )}
    </div>
  );
  const renderLayer = (layer: ArrivalLayer, index: number) => {
    const top = index === layers.length - 1;
    const key =
      layer.kind === "new" || layer.kind === "seeded"
        ? `${layer.kind}:${layer.kind === "seeded" ? `${layer.sendId}:${layer.recovered}` : ""}:${index}`
        : `${layer.kind}:${layer.id}:${index}`;
    const layerProps = {
      hidden: !top,
      inert: !top,
      "data-work-layer": index,
      className: "work-page-layer",
    };
    if (!canManage && layer.kind !== "detail")
      return (
        <div key={key} {...layerProps}>
          <WorkLayerSkeleton />
        </div>
      );
    if (layer.kind === "new" || layer.kind === "seeded") {
      if (companyId && !visible && error)
        return (
          <div key={key} {...layerProps}>
            <WorkPage
              id="worker-arrival"
              title="Receive yarn"
              description="We could not load this arrival form."
              onBack={() => closeLayers(index)}
            >
              <ScreenNotice
                tone="error"
                action={
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setTick((value) => value + 1)}
                  >
                    Try again
                  </Button>
                }
              >
                {error}
              </ScreenNotice>
            </WorkPage>
          </div>
        );
      if (!companyId || !visible)
        return (
          <div key={key} {...layerProps}>
            <WorkLayerSkeleton />
          </div>
        );
      return (
        <div key={key} {...layerProps}>
          {layer.kind === "seeded" ? (
            <SeededArrival
              key={`${scope}:seed:${layer.sendId}:${layer.recovered}`}
              companyId={companyId}
              sendId={layer.sendId}
              recovered={layer.recovered}
              masters={masters}
              onBack={() => closeLayers(index)}
              onSaved={(id) => {
                void saved(id);
              }}
              onReload={(id) => {
                void loadRecord(id);
              }}
            />
          ) : (
            <WorkerArrivalForm
              key={`${scope}:new`}
              companyId={companyId}
              sends={sends}
              masters={masters}
              record={null}
              onBack={() => closeLayers(index)}
              onSaved={(id) => {
                void saved(id);
              }}
              onReload={(id) => {
                void loadRecord(id);
              }}
            />
          )}
        </div>
      );
    }
    if (!companyId || !visible)
      return (
        <div key={key} {...layerProps}>
          <WorkLayerSkeleton width="standard" />
        </div>
      );
    if (recordError)
      return (
        <div key={key} {...layerProps}>
          <WorkPage
            id="worker-arrival"
            width="compact"
            title="Worker arrival"
            description="We could not load this arrival."
            onBack={() => closeLayers(index)}
          >
            <ScreenNotice
              tone="error"
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void loadRecord(layer.id)}
                >
                  Try again
                </Button>
              }
            >
              {recordError}
            </ScreenNotice>
          </WorkPage>
        </div>
      );
    if (!record || record.arrival.id !== layer.id)
      return (
        <div key={key} {...layerProps}>
          <WorkLayerSkeleton />
        </div>
      );
    if (layer.kind === "edit")
      return (
        <div key={key} {...layerProps}>
          <WorkerArrivalForm
            key={`${scope}:edit:${record.arrival.id}:${record.revision}`}
            companyId={companyId}
            sends={sends}
            masters={masters}
            record={record}
            onBack={() => closeLayers(index)}
            onSaved={(id) => {
              void saved(id);
            }}
            onReload={(id) => {
              void loadRecord(id);
            }}
          />
        </div>
      );
    return (
      <div key={key} {...layerProps}>
        <WorkerArrivalDetails
          record={record}
          sends={sends}
          workerName={workerName(record.arrival.workerId)}
          onBack={() => closeLayers(index)}
          onEdit={
            canManage
              ? () => appendLayer({ kind: "edit", id: layer.id })
              : undefined
          }
        />
      </div>
    );
  };
  const status = (row: WorkerArrivalPage["arrivals"][number]) => (
    <div className="flex flex-wrap gap-2">
      <Badge variant="outline">
        {arrivalMatchingLabel(row.matchingStatus)}
      </Badge>
      {row.failedPortionCount > 0 && (
        <Badge variant="outline">
          {row.failedPortionCount} failed{" "}
          {row.failedPortionCount === 1 ? "portion" : "portions"}
        </Badge>
      )}
      {row.pendingRecoveryPortionCount > 0 && (
        <Badge variant="outline">
          {row.pendingRecoveryPortionCount} recovered{" "}
          {row.pendingRecoveryPortionCount === 1 ? "portion" : "portions"}{" "}
          awaiting allocation
        </Badge>
      )}
    </div>
  );
  return (
    <>
      <div
        ref={rootRef}
        hidden={layers.length > 0}
        inert={layers.length > 0}
        className="work-page-host"
      >
        <PageLayout width="wide">
          <PageHeader
            title="Receive from job worker"
            description="See what arrived and which portions still need matching."
            titleRef={registerTitleRef}
            action={
              <div className="flex gap-2">
                <Button
                  size="icon"
                  variant="outline"
                  aria-label="Refresh worker arrivals"
                  onClick={() => setTick((value) => value + 1)}
                >
                  <RefreshCw aria-hidden />
                </Button>
                {canManage && (
                  <Button
                    shape="capsule"
                    className="page-primary-action"
                    disabled={!companyId || !visible}
                    aria-label="Receive yarn"
                    onClick={() => {
                      setRecord(null);
                      appendLayer({ kind: "new" });
                    }}
                  >
                    <ArrowDownToLine aria-hidden />
                    <span>Receive yarn</span>
                  </Button>
                )}
              </div>
            }
          />
          {error && (
            <ScreenNotice
              tone="error"
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setTick((value) => value + 1)}
                >
                  Try again
                </Button>
              }
            >
              {error}
            </ScreenNotice>
          )}
          {!companyId ? (
            <ScreenNotice tone="info">
              Choose an own firm to see worker arrivals.
            </ScreenNotice>
          ) : !visible ? (
            <div
              role="status"
              aria-label="Loading worker arrivals"
              className="grid gap-3"
            >
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-20 w-full" />
            </div>
          ) : (
            <RegisterCard>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
                <RegisterViewControl value={registerView} onChange={setView} />
                {page?.nextCursor && (
                  <span className="text-sm text-muted-foreground">
                    Showing loaded arrivals.
                  </span>
                )}
              </div>
              {registerView === "board" ? (
                <RegisterBoard
                  label="Worker arrivals board"
                  columns={ARRIVAL_COLUMNS}
                  records={page?.arrivals ?? []}
                  columnFor={(row) => row.matchingStatus}
                  recordName={recordName}
                  movesFor={movesFor}
                  renderCard={(row) => (
                    <>
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <span className="font-medium">
                          {workerName(row.workerId)}
                        </span>
                        <span>
                          {row.netKg === null
                            ? "Unknown"
                            : `${fmtKg(row.netKg)} kg`}
                        </span>
                      </div>
                      <p className="text-sm text-muted-foreground">
                        {fmtDay(row.date)}
                        {row.challanNo ? ` · ${row.challanNo}` : ""}
                      </p>
                      {status(row)}
                      {view(row)}
                    </>
                  )}
                />
              ) : !page?.arrivals.length ? (
                <div className="p-5 text-sm text-muted-foreground">
                  No worker arrivals recorded yet.
                </div>
              ) : (
                <>
                  <div className="job-wide">
                    <RegisterTable label="Worker arrivals">
                      <table className="data-table job-table">
                        <thead>
                          <tr>
                            <th>Date</th>
                            <th>Job worker / challan</th>
                            <th>Net received</th>
                            <th>Matching / quality</th>
                            <th>
                              <span className="sr-only">Actions</span>
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {page.arrivals.map((row) => (
                            <tr key={row.id}>
                              <td>{fmtDay(row.date)}</td>
                              <td>
                                {workerName(row.workerId)}
                                {row.challanNo && (
                                  <span className="block text-xs text-muted-foreground">
                                    {row.challanNo}
                                  </span>
                                )}
                              </td>
                              <td>
                                {row.netKg === null
                                  ? "Unknown"
                                  : `${fmtKg(row.netKg)} kg`}
                              </td>
                              <td>{status(row)}</td>
                              <td>{listActions(row)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </RegisterTable>
                  </div>
                  <div className="job-phone">
                    {page.arrivals.map((row) => (
                      <article className="receipt-card" key={row.id}>
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <h2 className="font-medium">
                            {workerName(row.workerId)}
                          </h2>
                          <span>
                            {row.netKg === null
                              ? "Unknown"
                              : `${fmtKg(row.netKg)} kg`}
                          </span>
                        </div>
                        <p className="text-sm text-muted-foreground">
                          {fmtDay(row.date)}
                          {row.challanNo ? ` · ${row.challanNo}` : ""}
                        </p>
                        {status(row)}
                        {listActions(row)}
                      </article>
                    ))}
                  </div>
                </>
              )}
              {moreError && page?.nextCursor && (
                <ScreenNotice
                  tone="error"
                  action={
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void loadMore()}
                      disabled={loadingMore}
                    >
                      Retry loading arrivals
                    </Button>
                  }
                >
                  {moreError}
                </ScreenNotice>
              )}
              <QueryMore
                active={
                  Boolean(page?.nextCursor) && !moreError && layers.length === 0
                }
                loading={loadingMore}
                load={loadMore}
                loadingLabel="arrivals"
              />
            </RegisterCard>
          )}
        </PageLayout>
      </div>
      {layers.map(renderLayer)}
    </>
  );
}
