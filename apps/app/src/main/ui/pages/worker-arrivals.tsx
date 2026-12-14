import { useLiveSearchParams } from "@/ui/hooks/use-live-search-params";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useInfiniteQuery, useQueries, useQuery } from "@tanstack/react-query";
import { ArrowDownToLine, Building2, FileText, Link2 } from "lucide-react";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import type {
  WorkerArrivalPage,
  WorkerArrivalRecord,
} from "@kataria-syntex/shared/worker-arrival";
import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import type { RegisterSort } from "@kataria-syntex/app-core/registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastError } from "@kataria-syntex/app-core/toast";
import {
  appQueryClient,
  registerAccountKey,
  registerScopeKey,
} from "@/lib/query";
import { invalidateOverviewQueries } from "@/lib/overview-queries";
import {
  arrivalFormDependenciesQuery,
  workerArrivalDetailQuery,
  workerArrivalSourcesQuery,
  workerArrivalsPageQuery,
  workerSendQuery,
} from "@/lib/worker-arrivals-queries";
import { useMasters } from "@/store/masters";
import { PageLayout } from "@/ui/components/page-layout";
import { JobWorkTabs } from "@/ui/components/job-work-tabs";
import { PageHeader } from "@/ui/components/page-header";
import { PagePrimaryAction } from "@/ui/components/page-primary-action";
import { WorkPage } from "@/ui/components/work-page";
import { WorkLayerSkeleton } from "@/ui/components/work-layer-skeleton";
import {
  RegisterActions,
  RegisterCard,
  RegisterCardActions,
  RegisterCardFacts,
  RegisterCardHeader,
  RegisterTable,
  type RegisterAction,
} from "@/ui/components/register-card";
import {
  REGISTER_NO_MATCH_SEARCH,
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
import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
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
import { MetricStrip } from "@/ui/components/metric-strip";
import { RegisterRowsSkeleton } from "@/ui/components/register-loading";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
import {
  RegisterServerEnd,
  RegisterServerStart,
} from "@/ui/components/register-server-end";
import { WorkerArrivalForm } from "@/ui/components/worker-arrival-form";
import { toast } from "@/ui/components/toast";
import {
  WorkerArrivalDetails,
  arrivalMatchingLabel,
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
  { label: "Date: newest first", sort: { key: "date", direction: "desc" } },
  { label: "Date: oldest first", sort: { key: "date", direction: "asc" } },
  { label: "Worker: A to Z", sort: { key: "workerName", direction: "asc" } },
];

function mergeArrivals(...groups: readonly ArrivalRow[][]): ArrivalRow[] {
  const byId = new Map<string, ArrivalRow>();
  for (const row of groups.flat()) {
    const previous = byId.get(row.id);
    if (!previous || row.revision >= previous.revision) byId.set(row.id, row);
  }
  return [...byId.values()];
}

/** Resolve the original send and form picks only when a seeded task opens. */
function SeededArrival({
  account,
  companyId,
  sendId,
  recovered,
  onBack,
  onSaved,
  onAddAnotherSaved,
  onReload,
}: {
  account: string | null;
  companyId: string;
  sendId: string | null;
  recovered: boolean;
  onBack: () => void;
  onSaved: (id: string) => void;
  onAddAnotherSaved: (id: string) => void;
  onReload: (id: string) => void;
}) {
  const sendQuery = useQuery({
    ...workerSendQuery(account, companyId, sendId ?? ""),
    enabled: Boolean(account && sendId),
  });
  // The dependencies do not depend on the send result, so both loads run
  // in parallel instead of one waiting for the other to finish.
  const depsQuery = useQuery({
    ...arrivalFormDependenciesQuery(account, companyId),
    enabled: Boolean(account && companyId && sendId),
  });
  const notFound =
    !sendId ||
    (sendQuery.error instanceof ApiError && sendQuery.error.status === 404);
  if (notFound || sendQuery.isError)
    return (
      <WorkPage
        id="worker-arrival"
        width="form"
        title="Receive yarn"
        description={
          notFound
            ? "We could not open the original send."
            : "We could not load this arrival form."
        }
        onBack={onBack}
      >
        <ScreenNotice
          tone="error"
          action={
            sendId ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void sendQuery.refetch()}
              >
                Try again
              </Button>
            ) : undefined
          }
        >
          {notFound
            ? "That original send is unavailable. Go back and choose a send."
            : friendlyError(
                sendQuery.error,
                "We could not load this arrival form.",
              )}
        </ScreenNotice>
      </WorkPage>
    );
  if (depsQuery.isError)
    return (
      <WorkPage
        id="worker-arrival"
        width="form"
        title="Receive yarn"
        description="We could not load this arrival form."
        onBack={onBack}
      >
        <ScreenNotice
          tone="error"
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => void depsQuery.refetch()}
            >
              Try again
            </Button>
          }
        >
          {friendlyError(depsQuery.error)}
        </ScreenNotice>
      </WorkPage>
    );
  if (!sendQuery.data || !depsQuery.data)
    return (
      <WorkLayerSkeleton
        width="form"
        title="Receive from job worker"
        actionLabel="Save arrival"
        onBack={onBack}
      />
    );
  return (
    <WorkerArrivalForm
      companyId={companyId}
      sends={depsQuery.data.sends}
      masters={depsQuery.data.masters}
      initialSend={sendQuery.data}
      initialRecovered={recovered}
      record={null}
      onBack={onBack}
      onSaved={onSaved}
      onAddAnotherSaved={onAddAnotherSaved}
      onReload={onReload}
    />
  );
}

function ArrivalFormLayer({
  account,
  companyId,
  record,
  formKey,
  onBack,
  onSaved,
  onAddAnotherSaved,
  onReload,
}: {
  account: string | null;
  companyId: string;
  record: WorkerArrivalRecord | null;
  formKey: string;
  onBack: () => void;
  onSaved: (id: string) => void;
  onAddAnotherSaved?: (id: string) => void;
  onReload: (id: string) => void;
}) {
  const depsQuery = useQuery({
    ...arrivalFormDependenciesQuery(account, companyId),
    enabled: Boolean(account),
  });
  if (depsQuery.isError)
    return (
      <WorkPage
        id="worker-arrival"
        width="form"
        title={record ? "Worker arrival" : "Receive yarn"}
        description="We could not load this arrival form."
        onBack={onBack}
      >
        <ScreenNotice
          tone="error"
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => void depsQuery.refetch()}
            >
              Try again
            </Button>
          }
        >
          {friendlyError(depsQuery.error)}
        </ScreenNotice>
      </WorkPage>
    );
  // The arrival form's heading and save action are static per mode, so the
  // loading layer already shows them.
  if (!depsQuery.data)
    return (
      <WorkLayerSkeleton
        width="form"
        title={record ? "Update worker arrival" : "Receive from job worker"}
        actionLabel={record ? "Save changes" : "Save arrival"}
        onBack={onBack}
      />
    );
  return (
    <WorkerArrivalForm
      key={formKey}
      companyId={companyId}
      sends={depsQuery.data.sends}
      masters={depsQuery.data.masters}
      record={record}
      onBack={onBack}
      onSaved={onSaved}
      onAddAnotherSaved={onAddAnotherSaved}
      onReload={onReload}
    />
  );
}

function ArrivalDetailLayer({
  account,
  companyId,
  record,
  workerName,
  onBack,
  onEdit,
}: {
  account: string | null;
  companyId: string;
  record: WorkerArrivalRecord;
  workerName: string;
  onBack: () => void;
  onEdit?: () => void;
}) {
  const sendIds = useMemo(
    () => [...new Set(record.sources.map((source) => source.sendId))],
    [record.sources],
  );
  const sourcesQuery = useQuery(
    workerArrivalSourcesQuery(account, companyId, sendIds),
  );
  const sends = useMemo(
    () => sourcesQuery.data?.sends ?? [],
    [sourcesQuery.data],
  );
  return (
    <WorkerArrivalDetails
      record={record}
      sends={sends}
      workerName={sends[0]?.workerName ?? workerName}
      onBack={onBack}
      onEdit={onEdit}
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
        <Badge variant="secondary" className="status-badge">
          {row.uncheckedPortionCount === row.portionCount
            ? "QC not recorded"
            : `${row.uncheckedPortionCount} QC not recorded`}
        </Badge>
      )}
      {row.failedPortionCount === 0 &&
        row.uncheckedPortionCount === 0 &&
        row.portionCount > 0 && (
          <Badge variant="success" className="status-badge">
            QC passed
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
            aria-label={
              row.challanNo
                ? `Details for ${workerName} · ${row.challanNo}`
                : `Details for ${workerName}`
            }
            onClick={() => openDetail(row)}
          >
            {workerName}
          </button>
        </RegisterCardHeader>
        <RegisterCardFacts
          facts={[
            fmtDay(row.date),
            row.challanNo ?? "No challan",
            ...(row.workerInvoiceNo ? [`Inv ${row.workerInvoiceNo}`] : []),
          ]}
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
    <tr data-index={index} ref={measure} data-opens-record="">
      <td>
        <div className="min-w-0">
          <button
            type="button"
            className="record-link"
            aria-label={
              row.challanNo
                ? `Details for ${workerName} · ${row.challanNo}`
                : `Details for ${workerName}`
            }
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
            {row.workerInvoiceNo ? (
              <>
                {" · "}
                <span className="record-id">Inv {row.workerInvoiceNo}</span>
              </>
            ) : null}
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
      <td className="register-col-actions text-right" data-actions="">
        <div className="register-row-actions">
          <RegisterActions record={recordName} actions={actions} layout="row" />
        </div>
      </td>
    </tr>
  );
});

type ArrivalListProps = {
  rows: readonly ArrivalRow[];
  windowKey: string;
  workerName: (id: string, display?: string) => string;
  recordName: (row: ArrivalRow) => string;
  openDetail: (row: ArrivalRow) => void;
  actionsFor: (row: ArrivalRow) => readonly RegisterAction[];
};

/** Owns the phone card virtualizer so scrolling never re-renders WorkerArrivalsPage chrome. */
const ArrivalCardList = memo(function ArrivalCardList({
  rows,
  windowKey,
  workerName,
  recordName,
  openDetail,
  actionsFor,
}: ArrivalListProps) {
  const listRef = useRef<HTMLUListElement | null>(null);
  const cardsWindow = useRegisterWindow(rows, listRef, 124, {
    enabled: true,
    anchorIsList: true,
    windowKey,
  });
  const cardsItems = cardsWindow.getVirtualItems();
  const cardsHeight = cardsWindow.getTotalSize();
  return (
    <ul
      ref={listRef}
      className="receipt-cards register-virtual-list"
      style={{ height: cardsHeight }}
    >
      {cardsItems.map((virtualRow) => {
        const row = rows[virtualRow.index];
        return (
          <ArrivalRegisterRow
            key={row.id}
            row={row}
            index={virtualRow.index}
            isLast={virtualRow.index === rows.length - 1}
            start={virtualRow.start}
            measure={cardsWindow.measureElement}
            workerName={workerName(row.workerId, row.workerName)}
            recordName={recordName(row)}
            openDetail={openDetail}
            actionsFor={actionsFor}
          />
        );
      })}
    </ul>
  );
});

/** Owns the wide table virtualizer so scrolling never re-renders WorkerArrivalsPage chrome. */
const ArrivalTableList = memo(function ArrivalTableList({
  rows,
  windowKey,
  tableCriteriaKey,
  workerName,
  recordName,
  openDetail,
  actionsFor,
  footer,
}: ArrivalListProps & {
  tableCriteriaKey: string;
  footer: ReactNode;
}) {
  const listRef = useRef<HTMLTableSectionElement | null>(null);
  const tableWindow = useRegisterWindow(rows, listRef, TABLE_ROW_ESTIMATE, {
    enabled: true,
    anchorIsList: true,
    windowKey,
  });
  const tableItems = tableWindow.getVirtualItems();
  const tableBottom =
    tableWindow.getTotalSize() - (tableItems.at(-1)?.end ?? 0);
  return (
    <RegisterTable
      label="Received yarn"
      criteriaKey={tableCriteriaKey}
      footer={footer}
    >
      <table className="data-table job-table">
        <thead>
          <tr>
            <th scope="col">Job worker / challan</th>
            <th scope="col" className="register-col-date">
              Date
            </th>
            <th scope="col" className="register-col-weight text-right">
              Net received
            </th>
            <th scope="col">Matching / quality</th>
            <th scope="col" className="register-col-actions text-right">
              Actions
            </th>
          </tr>
        </thead>
        <tbody ref={listRef}>
          <RegisterWindowRows
            items={tableItems}
            colSpan={5}
            renderRow={(virtualRow) => {
              const row = rows[virtualRow.index];
              return (
                <ArrivalRegisterRow
                  key={row.id}
                  row={row}
                  index={virtualRow.index}
                  isLast={virtualRow.index === rows.length - 1}
                  measure={tableWindow.measureElement}
                  workerName={workerName(row.workerId, row.workerName)}
                  recordName={recordName(row)}
                  openDetail={openDetail}
                  actionsFor={actionsFor}
                />
              );
            }}
          />
          <RegisterVirtualSpacer height={tableBottom} colSpan={5} />
        </tbody>
      </table>
    </RegisterTable>
  );
});

export function WorkerArrivalsPage() {
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const companyId = useMasters((state) => state.activeCompanyId);
  const mastersLoaded = useMasters((state) => state.loaded);
  const parties = useMasters((state) => state.parties);
  const canManage = canWork(user, "job_work.manage");
  const scope = registerScopeKey(account, companyId);
  const [params, setParams] = useLiveSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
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
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<RegisterSort<ArrivalSortKey>>({
    key: "date",
    direction: "desc",
  });
  const searchQuery = useDebouncedValue(search);
  const criteria = useMemo(
    () => ({
      q: searchQuery.trim().slice(0, 1000) || undefined,
      sort: sort.key === "date" ? ("date" as const) : ("worker" as const),
      direction: sort.direction,
    }),
    [searchQuery, sort],
  );
  const windowKey = useMemo(
    () => JSON.stringify([scope, criteria]),
    [scope, criteria],
  );
  const tableCriteriaKey = useMemo(
    () => JSON.stringify([scope, searchQuery, sort]),
    [scope, searchQuery, sort],
  );
  const [mastersError, setMastersError] = useState<string | null>(null);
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
  const lastScope = useRef(scope);
  const hadCompanyScope = useRef(Boolean(companyId));
  useEffect(() => {
    void useMasters
      .getState()
      .load()
      .then(() => setMastersError(null))
      .catch((failure: unknown) => setMastersError(friendlyError(failure)));
  }, []);
  useEffect(() => {
    if (lastScope.current !== scope) {
      lastScope.current = scope;
      // Account, company or role changed; open task pages do not survive it.
      if (hadCompanyScope.current) closeLayers(0);
    }
    if (companyId) hadCompanyScope.current = true;
  }, [companyId, scope, closeLayers]);
  const register = useInfiniteQuery({
    ...workerArrivalsPageQuery(account, companyId, criteria),
    enabled: Boolean(account && companyId),
    placeholderData: (previous, nextQuery) =>
      nextQuery?.queryKey[1] === account && nextQuery?.queryKey[2] === companyId
        ? previous
        : undefined,
  });
  const pages = register.data?.pages;
  const firstPage = pages?.[0];
  const arrivals = useMemo(
    () => (pages ? mergeArrivals(...pages.map((item) => item.arrivals)) : []),
    [pages],
  );
  const arrivalCount = firstPage?.totalMatching ?? arrivals.length;
  const companyTotal = firstPage?.total ?? arrivalCount;
  const summary = firstPage?.summary;
  const toMatch = summary
    ? summary.needsMatchingCount + summary.partlyMatchedCount
    : undefined;
  const error =
    mastersError ??
    (register.error &&
    !register.isFetchNextPageError &&
    !register.isFetchPreviousPageError
      ? friendlyError(register.error)
      : null);
  const detailIds = useMemo(
    () => [
      ...new Set(
        layers.flatMap((layer) =>
          layer.kind === "detail" || layer.kind === "edit" ? [layer.id] : [],
        ),
      ),
    ],
    [layers],
  );
  const detailQueries = useQueries({
    queries: detailIds.map((id) => ({
      ...workerArrivalDetailQuery(account, companyId, id),
      enabled: Boolean(account && companyId),
    })),
  });
  const detailById = useMemo(
    () => new Map(detailIds.map((id, index) => [id, detailQueries[index]])),
    [detailIds, detailQueries],
  );
  const retry = () => {
    if (!companyId) {
      void useMasters
        .getState()
        .load()
        .then(() => setMastersError(null))
        .catch((failure: unknown) => setMastersError(friendlyError(failure)));
      return;
    }
    void (async () => {
      await appQueryClient.cancelQueries({
        queryKey: ["worker-arrivals", account, companyId],
      });
      await appQueryClient.invalidateQueries({
        queryKey: ["worker-arrivals", account, companyId],
      });
      void invalidateOverviewQueries(account, companyId);
    })();
  };
  const requestedSend = params.get("send");
  useEffect(() => {
    if (
      requestedSend === null ||
      (!companyId && !mastersLoaded && !mastersError)
    )
      return;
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
  }, [
    requestedSend,
    canManage,
    setTaskParams,
    companyId,
    mastersLoaded,
    mastersError,
  ]);
  const loadRecord = useCallback(
    (id: string) => {
      if (!companyId || !account) return;
      void appQueryClient.invalidateQueries({
        queryKey: workerArrivalDetailQuery(account, companyId, id).queryKey,
      });
      // Reload follows a save the app could not confirm, so Home's counts may
      // be behind that same write.
      void invalidateOverviewQueries(account, companyId);
    },
    [account, companyId],
  );
  // Editing needs the manage permission; a stale edit layer is dropped.
  useEffect(() => {
    if (canManage) return;
    const firstEdit = layers.findIndex((layer) => layer.kind !== "detail");
    if (firstEdit === -1) return;
    toastError("This arrival action is not available with your role.");
    closeLayers(firstEdit);
  }, [canManage, layers, closeLayers]);
  const invalidateArrivalQueries = (id: string) => {
    if (account && companyId) {
      // The send-choice picker nests under this prefix ("send-choices"), so
      // it refreshes with every arrival save that closes or creates a send.
      void appQueryClient.invalidateQueries({
        queryKey: ["worker-arrivals", account, companyId],
      });
      void appQueryClient.invalidateQueries({
        queryKey: workerArrivalDetailQuery(account, companyId, id).queryKey,
      });
      void appQueryClient.invalidateQueries({
        queryKey: arrivalFormDependenciesQuery(account, companyId).queryKey,
      });
      void invalidateOverviewQueries(account, companyId);
    }
  };
  const savedNew = (id: string, layerIndex: number) => {
    // A newly saved arrival returns to the Received register with a View action.
    closeLayers(layerIndex);
    invalidateArrivalQueries(id);
    const activeCompany = companyId;
    toast.success("Arrival saved", {
      action: {
        label: "View",
        onClick: () => {
          if (useMasters.getState().activeCompanyId !== activeCompany) return;
          if (mountedRef.current) {
            appendLayer({ kind: "detail", id });
          } else {
            void navigate(
              `/job-work/received?${WORK_LAYER_PARAM}=${encodeURIComponent(`detail:${id}`)}`,
            );
          }
        },
      },
    });
  };
  const addedAnother = (id: string) => {
    invalidateArrivalQueries(id);
    toast.success("Arrival saved");
  };
  const savedEdit = (id: string) => {
    // An edited arrival returns to its details page. Back returns to the register.
    replaceLayers([{ kind: "detail", id }]);
    invalidateArrivalQueries(id);
  };
  const workerNameById = useMemo(
    () => new Map(parties.map((party) => [party.id, party.name])),
    [parties],
  );
  const workerName = useCallback(
    (id: string, display?: string) =>
      display ?? workerNameById.get(id) ?? "Worker unavailable",
    [workerNameById],
  );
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
      appendLayer({ kind: "edit", id: row.id });
    },
    [appendLayer, canManage],
  );
  const recordName = useCallback(
    (row: ArrivalRow) =>
      `${workerName(row.workerId, row.workerName)} · ${row.challanNo || fmtDay(row.date)} · ${row.id}`,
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
          aria-label={
            row.challanNo
              ? `Details for ${workerName(row.workerId, row.workerName)} · ${row.challanNo}`
              : `Details for ${workerName(row.workerId, row.workerName)}`
          }
          onClick={() => openDetail(row)}
        >
          {workerName(row.workerId, row.workerName)}
        </button>
      ),
      titleText: workerName(row.workerId, row.workerName),
      meta: [
        fmtDay(row.date),
        row.challanNo ?? "No challan",
        row.workerInvoiceNo ? `Inv ${row.workerInvoiceNo}` : null,
      ]
        .filter(Boolean)
        .join(" · "),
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
          {/* The layer never opens for this access, so only its static
              heading shows; no save action pretends a form will load. */}
          <WorkLayerSkeleton
            width="form"
            title={
              layer.kind === "edit"
                ? "Update worker arrival"
                : "Receive from job worker"
            }
            onBack={() => closeLayers(index)}
          />
        </div>
      );
    if (layer.kind === "new" || layer.kind === "seeded") {
      if (!companyId && mastersError)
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
                {mastersError}
              </ScreenNotice>
            </WorkPage>
          </div>
        );
      if (!companyId)
        return (
          <div key={key} {...layerProps}>
            <WorkLayerSkeleton
              width="form"
              title="Receive from job worker"
              actionLabel="Save arrival"
              onBack={() => closeLayers(index)}
            />
          </div>
        );
      return (
        <div key={key} {...layerProps}>
          {layer.kind === "seeded" ? (
            <SeededArrival
              key={`${scope}:seed:${layer.sendId}:${layer.recovered}`}
              account={account}
              companyId={companyId}
              sendId={layer.sendId}
              recovered={layer.recovered}
              onBack={() => closeLayers(index)}
              onSaved={(id) => savedNew(id, index)}
              onAddAnotherSaved={addedAnother}
              onReload={(id) => {
                void loadRecord(id);
              }}
            />
          ) : (
            <ArrivalFormLayer
              account={account}
              companyId={companyId}
              formKey={`${scope}:new`}
              record={null}
              onBack={() => closeLayers(index)}
              onSaved={(id) => savedNew(id, index)}
              onAddAnotherSaved={addedAnother}
              onReload={(id) => {
                void loadRecord(id);
              }}
            />
          )}
        </div>
      );
    }
    if (!companyId && mastersError)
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
              {mastersError}
            </ScreenNotice>
          </WorkPage>
        </div>
      );
    if (!companyId)
      return (
        <div key={key} {...layerProps}>
          <WorkLayerSkeleton
            width={layer.kind === "edit" ? "form" : "compact"}
            hasDescription={layer.kind !== "edit"}
            title={layer.kind === "edit" ? "Update worker arrival" : undefined}
            actionLabel={layer.kind === "edit" ? "Save changes" : undefined}
            onBack={() => closeLayers(index)}
          />
        </div>
      );
    const detailQuery = detailById.get(layer.id);
    const record =
      detailQuery?.data?.record.arrival.companyId === companyId
        ? detailQuery.data.record
        : undefined;
    const recordError = detailQuery?.error
      ? friendlyError(detailQuery.error)
      : null;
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
                  onClick={() => void detailQuery?.refetch()}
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
            hasDescription={layer.kind !== "edit"}
            title={layer.kind === "edit" ? "Update worker arrival" : undefined}
            actionLabel={layer.kind === "edit" ? "Save changes" : undefined}
            onBack={() => closeLayers(index)}
          />
        </div>
      );
    if (layer.kind === "edit")
      return (
        <div key={key} {...layerProps}>
          <ArrivalFormLayer
            account={account}
            companyId={companyId}
            formKey={`${scope}:edit:${record.arrival.id}:${record.revision}`}
            record={record}
            onBack={() => closeLayers(index)}
            onSaved={savedEdit}
            onReload={(id) => {
              void loadRecord(id);
            }}
          />
        </div>
      );
    const rowMatch = arrivals.find((item) => item.id === record.arrival.id);
    return (
      <div key={key} {...layerProps}>
        <ArrivalDetailLayer
          account={account}
          companyId={companyId}
          record={record}
          workerName={workerName(record.arrival.workerId, rowMatch?.workerName)}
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
  const listVisible = layers.length === 0;
  const listHeader = (
    <RegisterServerStart
      active={
        register.hasPreviousPage && !register.isPlaceholderData && listVisible
      }
      loading={register.isFetchingPreviousPage}
      error={register.isFetchPreviousPageError ? register.error : null}
      load={register.fetchPreviousPage}
      version={arrivals.length}
    />
  );
  const arrivalsFooter = (
    <RegisterServerEnd
      sentinelRef={windowSentinel}
      active={
        register.hasNextPage && !register.isPlaceholderData && listVisible
      }
      loading={register.isFetchingNextPage}
      error={register.isFetchNextPageError ? register.error : null}
      load={register.fetchNextPage}
      shown={arrivals.length}
      total={arrivalCount}
    />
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
            title="Job work"
            titleRef={registerTitleRef}
            action={
              <>
                {canManage && (
                  <PagePrimaryAction
                    disabled={!companyId}
                    onClick={() => {
                      appendLayer({ kind: "new" });
                    }}
                    icon={<ArrowDownToLine aria-hidden />}
                    label="Receive yarn"
                  />
                )}
              </>
            }
          />
          <JobWorkTabs active="Received" />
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
          {companyId && !error && (
            <MetricStrip
              className="register-summary"
              label="Received summary"
              filtered={Boolean(search.trim())}
              pending={register.isPlaceholderData}
              reserveNotes
              metrics={[
                {
                  label:
                    summary && summary.unweighedCount > 0
                      ? "Known received"
                      : "Received",
                  value: summary ? fmtKg(summary.netKg) : undefined,
                  unit: "kg",
                  detail:
                    summary && summary.unweighedCount > 0
                      ? `${summary.unweighedCount} ${summary.unweighedCount === 1 ? "received entry has" : "received entries have"} no weight yet`
                      : undefined,
                },
                {
                  label: "Entries",
                  singular: "Entry",
                  value: summary ? String(summary.totalMatching) : undefined,
                },
                {
                  label: "Still to match",
                  value: toMatch === undefined ? undefined : String(toMatch),
                },
              ]}
            />
          )}
          {!companyId ? (
            <RegisterCard>
              <Empty className="register-empty">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Building2 aria-hidden />
                  </EmptyMedia>
                  <EmptyTitle>Add a company first</EmptyTitle>
                  <EmptyDescription>
                    Received yarn belongs to a company.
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
          ) : !firstPage && error ? null : (
            <section className="register-section">
              <RegisterToolbar
                loading={!firstPage}
                title="Received entries"
                count={arrivalCount}
                total={companyTotal}
                search={search}
                onSearchChange={setSearch}
                searchLabel="Search received yarn"
                placeholder="Search received yarn"
                sort={sort}
                sortOptions={SORT_OPTIONS}
                onSortChange={setSort}
                filters={[]}
                onClearFilters={() => undefined}
                onClearAll={() => setSearch("")}
                viewControl={viewControl}
              />
              <RegisterCard>
                {!firstPage ? (
                  <DelayedSkeleton
                    reserve={
                      <div className="register-loading-reserve" aria-hidden />
                    }
                  >
                    <RegisterRowsSkeleton
                      kind="arrivals"
                      view={registerView}
                      rows={3}
                      label="Loading received yarn…"
                    />
                  </DelayedSkeleton>
                ) : !companyTotal && !search.trim() ? (
                  <Empty className="register-empty">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <ArrowDownToLine aria-hidden />
                      </EmptyMedia>
                      <EmptyTitle>No yarn received yet</EmptyTitle>
                      <EmptyDescription>
                        Yarn returned by job workers appears here.
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                ) : !arrivals.length ? (
                  <RegisterNoMatches
                    description={REGISTER_NO_MATCH_SEARCH}
                    onClear={() => setSearch("")}
                  />
                ) : (
                  <RegisterViewPanel view={registerView}>
                    {listHeader}
                    {registerView === "board" ? (
                      <RegisterBoard
                        label="Received yarn board"
                        columns={ARRIVAL_COLUMNS}
                        records={arrivals}
                        columnFor={arrivalColumn}
                        recordName={recordName}
                        actionsFor={actionsFor}
                        dragMovesFor={movesFor}
                        renderCard={renderBoardCard}
                      />
                    ) : phone ? (
                      <ArrivalCardList
                        rows={arrivals}
                        windowKey={windowKey}
                        workerName={workerName}
                        recordName={recordName}
                        openDetail={openDetail}
                        actionsFor={actionsFor}
                      />
                    ) : (
                      <ArrivalTableList
                        rows={arrivals}
                        windowKey={windowKey}
                        tableCriteriaKey={tableCriteriaKey}
                        workerName={workerName}
                        recordName={recordName}
                        openDetail={openDetail}
                        actionsFor={actionsFor}
                        footer={arrivalsFooter}
                      />
                    )}
                  </RegisterViewPanel>
                )}
                {(phone || registerView === "board") &&
                  arrivals.length > 0 &&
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
