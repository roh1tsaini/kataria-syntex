import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import {
  ArrowDownToLine,
  Building2,
  FileText,
  Info,
  Link2,
} from "lucide-react";
import {
  canWork,
  fmtDay,
  fmtKg,
  type JobSend,
  type MasterRecord,
  type WorkerArrivalPage,
  type WorkerArrivalRecord,
} from "@kataria-syntex/shared";
import {
  friendlyError,
  toastError,
  useAuth,
  type RegisterSort,
} from "@kataria-syntex/app-core";
import {
  fetchWorkerArrival,
  listWorkerArrivals,
  listJobWork,
  listMasterRecords,
} from "@/lib/business-api";
import { useMasters } from "@/store/masters";
import { PageLayout } from "@/ui/components/page-layout";
import { PageHeader } from "@/ui/components/page-header";
import { nearestScrollContainer, WorkPage } from "@/ui/components/work-page";
import { WorkLayerSkeleton } from "@/ui/components/work-layer-skeleton";
import {
  RegisterActions,
  RegisterCard,
  RegisterCardActions,
  RegisterCardFacts,
  RegisterCardHeader,
  RegisterTable,
  RegisterToolbarSkeleton,
  type RegisterAction,
} from "@/ui/components/register-card";
import {
  RegisterNoMatches,
  RegisterToolbar,
  RegisterVirtualSpacer,
  RegisterWindowRows,
  TABLE_ROW_ESTIMATE,
  useRegisterWindow,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
import {
  RegisterBoard,
  RegisterViewControl,
  RegisterViewPanel,
  useRegisterView,
} from "@/ui/components/register-board";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { Button } from "@/ui/components/ui/button";
import { Badge } from "@/ui/components/ui/badge";
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyTitle,
  EmptyDescription,
  EmptyMedia,
} from "@/ui/components/ui/empty";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { RegisterRowsSkeleton } from "@/ui/components/register-loading";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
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
const arrivalColumn = (row: ArrivalRow) => row.matchingStatus;
type ArrivalSortKey = "date" | "workerName";

const SORT_OPTIONS: RegisterSortOption<ArrivalSortKey>[] = [
  { label: "Newest first", sort: { key: "date", direction: "desc" } },
  { label: "Oldest first", sort: { key: "date", direction: "asc" } },
  { label: "Worker: A to Z", sort: { key: "workerName", direction: "asc" } },
];

const workerCollator = new Intl.Collator("en-IN", {
  numeric: true,
  sensitivity: "base",
});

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
  if (result.status === "loading") return <WorkLayerSkeleton width="form" />;
  if (result.status === "error")
    return (
      <WorkPage
        id="worker-arrival"
        width="form"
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

const status = (
  row: WorkerArrivalPage["arrivals"][number],
  { board = false }: { board?: boolean } = {},
) => {
  const matchingVariant =
    row.matchingStatus === "matched"
      ? ("success" as const)
      : row.matchingStatus === "needs_matching"
        ? ("warning" as const)
        : ("default" as const);
  return (
    <div className="register-badges">
      {!board && (
        <Badge variant={matchingVariant} className="status-badge">
          {arrivalMatchingLabel(row.matchingStatus)}
        </Badge>
      )}
      {row.failedPortionCount > 0 && (
        <Badge variant="destructive" className="status-badge">
          {row.failedPortionCount} failed{" "}
          {row.failedPortionCount === 1 ? "portion" : "portions"}
        </Badge>
      )}
      {row.uncheckedPortionCount > 0 && (
        <Badge variant="warning" className="status-badge">
          {row.uncheckedPortionCount} awaiting QC
        </Badge>
      )}
      {row.failedPortionCount === 0 &&
        row.uncheckedPortionCount === 0 &&
        row.portionCount > 0 && (
          <Badge variant="success" className="status-badge">
            QC passed
          </Badge>
        )}
      {row.pendingRecoveryPortionCount > 0 && (
        <Badge variant="default" className="status-badge">
          {row.pendingRecoveryPortionCount} recovered{" "}
          {row.pendingRecoveryPortionCount === 1 ? "portion" : "portions"}{" "}
          awaiting allocation
        </Badge>
      )}
    </div>
  );
};

const ArrivalRegisterRow = memo(function ArrivalRegisterRow({
  row,
  index,
  isLast,
  start,
  measure,
  workerName,
  recordName,
  openDetail,
  actionsFor,
}: {
  row: ArrivalRow;
  index: number;
  isLast: boolean;
  start?: number;
  measure: (element: HTMLElement | null) => void;
  workerName: string;
  recordName: string;
  openDetail: (row: ArrivalRow) => void;
  actionsFor: (row: ArrivalRow) => readonly RegisterAction[];
}) {
  const actions = actionsFor(row);
  if (start !== undefined) {
    return (
      <li
        className="receipt-card"
        data-index={index}
        data-last={isLast ? "" : undefined}
        ref={measure}
        style={{
          transform: `translateY(${start}px)`,
        }}
      >
        <RegisterCardHeader
          quantity={
            <div className="receipt-weight">
              <span className="receipt-weight-value">
                {row.netKg === null ? "Unknown" : `${fmtKg(row.netKg)} kg`}
              </span>
              <p className="receipt-weight-stock">received</p>
            </div>
          }
        >
          <button
            type="button"
            className="receipt-title text-left"
            onClick={() => openDetail(row)}
          >
            {workerName}
          </button>
        </RegisterCardHeader>
        <RegisterCardFacts
          facts={[fmtDay(row.date), row.challanNo ?? "No challan"]}
        />
        <RegisterCardActions status={status(row)}>
          <RegisterActions
            record={recordName}
            actions={actions}
            layout="card"
          />
        </RegisterCardActions>
      </li>
    );
  }
  return (
    <tr data-index={index} ref={measure}>
      <td>
        <div className="min-w-0">
          <button
            type="button"
            className="record-link"
            onClick={() => openDetail(row)}
          >
            {workerName}
          </button>
          <div className="table-secondary">
            {row.challanNo ? (
              <span className="record-id">{row.challanNo}</span>
            ) : (
              "No challan"
            )}
          </div>
        </div>
      </td>
      <td className="text-(length:--text-body) whitespace-nowrap tabular-nums text-muted-foreground">
        {fmtDay(row.date)}
      </td>
      <td className="text-right text-(length:--text-body) font-semibold tabular-nums text-foreground">
        {row.netKg === null ? "Unknown" : `${fmtKg(row.netKg)} kg`}
      </td>
      <td>{status(row)}</td>
      <td className="register-col-actions text-right">
        <div className="register-row-actions">
          <RegisterActions record={recordName} actions={actions} layout="row" />
        </div>
      </td>
    </tr>
  );
});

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
  const phone = useFormFactor();
  const rootRef = useRef<HTMLDivElement>(null);
  const registerTitleRef = useRef<HTMLHeadingElement>(null);
  const [page, setPage] = useState<WorkerArrivalPage | null>(null);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<RegisterSort<ArrivalSortKey>>({
    key: "date",
    direction: "desc",
  });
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
    if (!companyId) {
      return;
    }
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
  const retry = () => {
    if (!companyId) {
      void useMasters
        .getState()
        .load()
        .catch((failure: unknown) => setError(friendlyError(failure)));
    }
    setTick((value) => value + 1);
  };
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
  const workerNameById = useMemo(() => {
    const names = new Map<string, string>();
    for (const send of sends)
      if (!names.has(send.workerId)) names.set(send.workerId, send.workerName);
    for (let i = masters.length - 1; i >= 0; i--)
      names.set(masters[i].id, masters[i].name);
    return names;
  }, [masters, sends]);
  const workerName = useCallback(
    (id: string) => workerNameById.get(id) ?? "Worker unavailable",
    [workerNameById],
  );
  const searchQuery = useDeferredValue(search);
  const hasSearch = Boolean(searchQuery.trim());
  const searchById = useMemo(() => {
    const text = new Map<string, string>();
    if (hasSearch)
      for (const row of page?.arrivals ?? []) {
        text.set(
          row.id,
          [
            workerName(row.workerId),
            row.challanNo,
            row.notes,
            row.id,
            arrivalMatchingLabel(row.matchingStatus),
          ]
            .join(" ")
            .toLocaleLowerCase(),
        );
      }
    return text;
  }, [hasSearch, page?.arrivals, workerName]);
  const sortedArrivals = useMemo(
    () =>
      [...(page?.arrivals ?? [])].sort((left, right) => {
        const order =
          sort.key === "date"
            ? left.date.localeCompare(right.date)
            : workerCollator.compare(
                workerName(left.workerId),
                workerName(right.workerId),
              );
        return sort.direction === "asc" ? order : -order;
      }),
    [page?.arrivals, sort, workerName],
  );
  const arrivals = useMemo(() => {
    const words = searchQuery
      .trim()
      .toLocaleLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    if (!words.length) return sortedArrivals;
    return sortedArrivals.filter((row) => {
      const text = searchById.get(row.id) ?? "";
      return words.every((word) => text.includes(word));
    });
  }, [searchQuery, searchById, sortedArrivals]);
  const arrivalCount = page?.arrivals.length ?? 0;
  const viewControl = (
    <RegisterViewControl value={registerView} onChange={setView} />
  );
  const openDetail = useCallback(
    (row: ArrivalRow) => {
      appendLayer({ kind: "detail", id: row.id });
    },
    [appendLayer],
  );
  const match = useCallback(
    (row: ArrivalRow) => {
      if (!canManage || row.matchingStatus === "matched") return;
      setRecord(null);
      setRecordError(null);
      appendLayer({ kind: "edit", id: row.id });
    },
    [appendLayer, canManage],
  );
  const recordName = useCallback(
    (row: ArrivalRow) =>
      `${workerName(row.workerId)} · ${row.challanNo || fmtDay(row.date)} · ${row.id}`,
    [workerName],
  );
  const movesFor = useCallback(
    (row: ArrivalRow) =>
      canManage && row.matchingStatus !== "matched"
        ? [
            {
              targetId: "matched",
              label: "Match arrival",
              onMove: () => match(row),
            },
          ]
        : [],
    [canManage, match],
  );
  const actionsFor = useCallback(
    (row: ArrivalRow): RegisterAction[] => {
      const list: RegisterAction[] = [];
      if (canManage && row.matchingStatus !== "matched") {
        list.push({
          label: "Match",
          name: `Match arrival ${recordName(row)}`,
          icon: Link2,
          onSelect: () => match(row),
        });
      }
      list.push({
        label: "View arrival",
        name: `View arrival ${row.id}`,
        icon: FileText,
        onSelect: () => openDetail(row),
      });
      return list;
    },
    [canManage, match, openDetail, recordName],
  );
  const renderBoardCard = useCallback(
    (row: ArrivalRow) => ({
      title: (
        <button
          type="button"
          className="record-link"
          onClick={() => openDetail(row)}
        >
          {workerName(row.workerId)}
        </button>
      ),
      titleText: workerName(row.workerId),
      meta: `${fmtDay(row.date)} · ${row.challanNo ?? "No challan"}`,
      quantity: row.netKg === null ? "Unknown" : `${fmtKg(row.netKg)} kg`,
      status: status(row, { board: true }),
    }),
    [openDetail, workerName],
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
          <WorkLayerSkeleton width="form" />
        </div>
      );
    if (layer.kind === "new" || layer.kind === "seeded") {
      if ((!companyId || !visible) && error)
        return (
          <div key={key} {...layerProps}>
            <WorkPage
              id="worker-arrival"
              width="form"
              title="Receive yarn"
              description="We could not load this arrival form."
              onBack={() => closeLayers(index)}
            >
              <ScreenNotice
                tone="error"
                action={
                  <Button variant="outline" size="sm" onClick={retry}>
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
            <WorkLayerSkeleton width="form" />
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
    if ((!companyId || !visible) && error)
      return (
        <div key={key} {...layerProps}>
          <WorkPage
            id="worker-arrival"
            width={layer.kind === "edit" ? "form" : "compact"}
            title="Worker arrival"
            description="We could not load this arrival."
            onBack={() => closeLayers(index)}
          >
            <ScreenNotice
              tone="error"
              action={
                <Button variant="outline" size="sm" onClick={retry}>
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
          <WorkLayerSkeleton
            width={layer.kind === "edit" ? "form" : "standard"}
          />
        </div>
      );
    if (recordError)
      return (
        <div key={key} {...layerProps}>
          <WorkPage
            id="worker-arrival"
            width={layer.kind === "edit" ? "form" : "compact"}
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
          <WorkLayerSkeleton
            width={layer.kind === "edit" ? "form" : "compact"}
          />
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
  const windowSentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (
      phone ||
      registerView !== "list" ||
      !page?.nextCursor ||
      moreError ||
      layers.length > 0
    )
      return;
    const scroller = nearestScrollContainer(windowSentinel.current);
    if (!scroller) return;
    const onScroll = () => {
      if (
        scroller.scrollTop + scroller.clientHeight >=
        scroller.scrollHeight - 1
      )
        void loadMore();
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => scroller.removeEventListener("scroll", onScroll);
  }, [
    phone,
    registerView,
    page?.nextCursor,
    moreError,
    layers.length,
    loadMore,
    visible,
  ]);
  const tableWindow = useRegisterWindow(
    arrivals,
    windowSentinel,
    TABLE_ROW_ESTIMATE,
    { enabled: registerView === "list" && !phone },
  );
  const cardsWindow = useRegisterWindow(arrivals, windowSentinel, 124, {
    enabled: registerView === "list" && phone,
  });
  const tableItems = tableWindow.getVirtualItems();
  const cardsItems = cardsWindow.getVirtualItems();
  const tableBottom =
    tableWindow.getTotalSize() - (tableItems.at(-1)?.end ?? 0);
  const arrivalsFooter = (
    <>
      <div ref={windowSentinel} aria-hidden="true" />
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
        active={Boolean(page?.nextCursor) && !moreError && layers.length === 0}
        loading={loadingMore}
        load={loadMore}
        loadingLabel="arrivals"
      />
    </>
  );
  return (
    <>
      <div
        ref={rootRef}
        hidden={layers.length > 0}
        inert={layers.length > 0}
        className="work-page-host"
      >
        <PageLayout>
          <PageHeader
            title="Receive from job worker"
            titleRef={registerTitleRef}
            action={
              <>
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
              </>
            }
          />
          {error && (
            <ScreenNotice
              tone="error"
              action={
                <Button variant="outline" size="sm" onClick={retry}>
                  Try again
                </Button>
              }
            >
              {error}
            </ScreenNotice>
          )}
          {!companyId ? (
            <RegisterCard>
              <Empty className="m-3 border-0 md:m-4">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Building2 aria-hidden />
                  </EmptyMedia>
                  <EmptyTitle>Add a company first</EmptyTitle>
                  <EmptyDescription>
                    Worker arrivals belong to a company.
                  </EmptyDescription>
                </EmptyHeader>
                {canWork(user, "masters.manage") && (
                  <EmptyContent>
                    <Button
                      nativeButton={false}
                      render={<Link to="/masters?list=company" />}
                    >
                      Add company
                    </Button>
                  </EmptyContent>
                )}
              </Empty>
            </RegisterCard>
          ) : !visible ? (
            !error && (
              <DelayedSkeleton>
                <section className="register-section" aria-busy="true">
                  <RegisterToolbarSkeleton
                    showFilters={false}
                    showViewControl
                  />
                  <RegisterCard>
                    <RegisterRowsSkeleton
                      kind="arrivals"
                      view={registerView}
                      rows={3}
                      label="Loading worker arrivals"
                    />
                  </RegisterCard>
                </section>
              </DelayedSkeleton>
            )
          ) : (
            <section className="register-section">
              {arrivalCount > 0 && (
                <RegisterToolbar
                  title="Worker arrivals"
                  count={arrivals.length}
                  total={arrivalCount}
                  search={search}
                  onSearchChange={setSearch}
                  searchLabel="Search worker arrivals"
                  placeholder="Search arrivals"
                  sort={sort}
                  sortOptions={SORT_OPTIONS}
                  onSortChange={setSort}
                  filters={[]}
                  onClearFilters={() => undefined}
                  onClearAll={() => setSearch("")}
                  viewControl={viewControl}
                />
              )}
              {page?.nextCursor && (
                <div className="register-note" role="note">
                  <Info aria-hidden />
                  <p>More arrivals load as you scroll.</p>
                </div>
              )}
              <RegisterCard>
                {!arrivalCount ? (
                  <Empty className="m-3 border-0 md:m-4">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <ArrowDownToLine aria-hidden />
                      </EmptyMedia>
                      <EmptyTitle>No worker arrivals yet</EmptyTitle>
                      <EmptyDescription>
                        Record yarn returned by a job worker.
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                ) : !arrivals.length ? (
                  <RegisterNoMatches onClear={() => setSearch("")} />
                ) : (
                  <RegisterViewPanel view={registerView}>
                    {registerView === "board" ? (
                      <RegisterBoard
                        label="Worker arrivals board"
                        columns={ARRIVAL_COLUMNS}
                        records={arrivals}
                        columnFor={arrivalColumn}
                        recordName={recordName}
                        actionsFor={actionsFor}
                        dragMovesFor={movesFor}
                        renderCard={renderBoardCard}
                      />
                    ) : phone ? (
                      <ul
                        className="receipt-cards register-virtual-list"
                        style={{ height: cardsWindow.getTotalSize() }}
                      >
                        {cardsItems.map((virtualRow) => {
                          const row = arrivals[virtualRow.index];
                          return (
                            <ArrivalRegisterRow
                              key={row.id}
                              row={row}
                              index={virtualRow.index}
                              isLast={virtualRow.index === arrivals.length - 1}
                              start={virtualRow.start}
                              measure={cardsWindow.measureElement}
                              workerName={workerName(row.workerId)}
                              recordName={recordName(row)}
                              openDetail={openDetail}
                              actionsFor={actionsFor}
                            />
                          );
                        })}
                      </ul>
                    ) : (
                      <RegisterTable
                        label="Worker arrivals"
                        criteriaKey={JSON.stringify([scope, searchQuery, sort])}
                        footer={arrivalsFooter}
                      >
                        <table className="data-table job-table">
                          <thead>
                            <tr>
                              <th scope="col">Job worker / challan</th>
                              <th scope="col" className="register-col-date">
                                Date
                              </th>
                              <th
                                scope="col"
                                className="register-col-weight text-right"
                              >
                                Net received
                              </th>
                              <th scope="col">Matching / quality</th>
                              <th
                                scope="col"
                                className="register-col-actions text-right"
                              >
                                Actions
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            <RegisterWindowRows
                              items={tableItems}
                              colSpan={5}
                              renderRow={(virtualRow) => {
                                const row = arrivals[virtualRow.index];
                                return (
                                  <ArrivalRegisterRow
                                    key={row.id}
                                    row={row}
                                    index={virtualRow.index}
                                    isLast={
                                      virtualRow.index === arrivals.length - 1
                                    }
                                    measure={tableWindow.measureElement}
                                    workerName={workerName(row.workerId)}
                                    recordName={recordName(row)}
                                    openDetail={openDetail}
                                    actionsFor={actionsFor}
                                  />
                                );
                              }}
                            />
                            <RegisterVirtualSpacer
                              height={tableBottom}
                              colSpan={5}
                            />
                          </tbody>
                        </table>
                      </RegisterTable>
                    )}
                  </RegisterViewPanel>
                )}
                {(phone || registerView === "board" || !arrivals.length) &&
                  arrivalsFooter}
              </RegisterCard>
            </section>
          )}
        </PageLayout>
      </div>
      {layers.map(renderLayer)}
    </>
  );
}
