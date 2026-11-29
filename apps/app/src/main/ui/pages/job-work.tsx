import { useLiveSearchParams } from "@/ui/hooks/use-live-search-params";
import {
  lazy,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useInfiniteQuery, useQueries, useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Building2,
  ClipboardCheck,
} from "lucide-react";
import {
  canWork,
  fmtDay,
  fmtKg,
  jobPendingDays,
  roundJobKg,
  type WorkerSendBalanceRecord,
  type JobSend,
  type JobSendSortKey,
  type JobSendStatusFilter,
  type MasterRecord,
} from "@kataria-syntex/shared";
import {
  ApiError,
  friendlyError,
  toastError,
  useAuth,
  type JobWorkFilters,
  type RegisterSort,
} from "@kataria-syntex/app-core";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import {
  jobSendDetailQuery,
  jobSendFormDependenciesQuery,
  jobSendsPageQuery,
} from "@/lib/job-sends-queries";
import { useMasters } from "@/store/masters";
import { JobWorkTabs } from "@/ui/components/job-work-tabs";
import { PageHeader } from "@/ui/components/page-header";
import { PagePrimaryAction } from "@/ui/components/page-primary-action";
import { PageLayout } from "@/ui/components/page-layout";
import { MetricStrip } from "@/ui/components/metric-strip";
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
  RegisterFilterField,
  RegisterNoMatches,
  RegisterToolbar,
  RegisterVirtualSpacer,
  RegisterWindowRows,
  SortableHeading,
  TABLE_ROW_ESTIMATE,
  useRegisterWindow,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
import {
  RegisterServerEnd,
  RegisterServerStart,
} from "@/ui/components/register-server-end";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { Button } from "@/ui/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { Badge } from "@/ui/components/ui/badge";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { RegisterRowsSkeleton } from "@/ui/components/register-loading";
import { useLoadingDelay } from "@/ui/hooks/use-loading-delay";
import { JobSendForm } from "@/ui/components/job-send-form";
import { JobWorkDetails } from "@/ui/components/job-work-details";
import {
  RegisterBoard,
  RegisterViewControl,
  RegisterViewPanel,
  useRegisterView,
  type BoardCardContent,
} from "@/ui/components/register-board";
import { todayIso } from "@/ui/components/ui/date-field";
import { WorkPage } from "@/ui/components/work-page";
import { WorkLayerSkeleton } from "@/ui/components/work-layer-skeleton";
import {
  WORK_LAYER_PARAM,
  createWorkLayers,
  isWorkLayerId,
  useWorkLayerMemory,
  useWorkLayers,
} from "@/ui/lib/work-layers";
import "@/ui/styles/job-work.css";

const SORT_OPTIONS: RegisterSortOption<JobSendSortKey>[] = [
  { label: "Newest first", sort: { key: "date", direction: "desc" } },
  { label: "Oldest first", sort: { key: "date", direction: "asc" } },
  { label: "Worker: A to Z", sort: { key: "workerName", direction: "asc" } },
  { label: "Most kg pending", sort: { key: "pendingKg", direction: "desc" } },
];
const SEND_COLUMNS = [
  { id: "open", label: "Open" },
  { id: "closed", label: "Closed" },
];
const SEND_COLUMNS_WITH_UNKNOWN = [
  ...SEND_COLUMNS,
  { id: "unknown", label: "Balance unknown" },
];
const sendName = (send: JobSend) => `${send.number} ${send.workerName}`;

type JobWorkLayer =
  | { kind: "send" }
  | { kind: "detail"; id: string; review?: boolean }
  | { kind: "history"; id: string };

const JobSendHistoryPage = lazy(() =>
  import("@/ui/components/job-send-history").then((module) => ({
    default: module.JobSendHistoryPage,
  })),
);

/** Sent yarn, send details and their change history open as work pages. */
const jobWorkLayers = createWorkLayers<JobWorkLayer>(
  (part) => {
    if (part === "send") return { kind: "send" };
    const match = /^(detail|review|history):(.+)$/.exec(part);
    if (!match || !isWorkLayerId(match[2])) return null;
    if (match[1] === "history") return { kind: "history", id: match[2] };
    return { kind: "detail", id: match[2], review: match[1] === "review" };
  },
  (layer) => {
    if (layer.kind === "send") return "send";
    if (layer.kind === "history") return `history:${layer.id}`;
    return `${layer.review ? "review" : "detail"}:${layer.id}`;
  },
);

export function JobWorkPage() {
  const navigate = useNavigate();
  const user = useAuth((state) => state.user);
  const canManage = canWork(user, "job_work.manage");
  const activeCompanyId = useMasters((state) => state.activeCompanyId);
  const mastersLoaded = useMasters((state) => state.loaded);
  const companiesLoaded = useMasters((state) => state.companiesLoaded);
  const accountId = user?.id;
  const accountKey = registerAccountKey(user);
  const [mastersError, setMastersError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const searchQuery = useDeferredValue(search);
  const initialFilters: JobWorkFilters = {
    workerId: "",
    status: "all",
  };
  const [filters, setFilters] = useState(initialFilters);
  const [sort, setSort] = useState<RegisterSort<JobSendSortKey>>({
    key: "date",
    direction: "desc",
  });
  const [params, setParams] = useLiveSearchParams();
  const { view, setView } = useRegisterView();
  const rootRef = useRef<HTMLDivElement>(null);
  const registerTitleRef = useRef<HTMLHeadingElement>(null);
  // The task stack is derived from the URL: browser/Android Back walks the
  // open pages, and a reload restores them.
  const layers = useMemo(
    () => jobWorkLayers.parse(params.get(WORK_LAYER_PARAM)),
    [params],
  );
  const { appendLayer, closeLayers, replaceLayers } = useWorkLayers(
    jobWorkLayers,
    setParams,
  );
  useWorkLayerMemory(rootRef, layers.length);

  const loadMasters = useCallback(async () => {
    try {
      await useMasters.getState().load();
      setMastersError(null);
    } catch (err: unknown) {
      setMastersError(friendlyError(err));
    }
  }, []);

  useEffect(() => {
    void loadMasters();
  }, [accountId, loadMasters]);

  const scope = `${accountId ?? ""}:${activeCompanyId ?? ""}`;
  const resetScope = useRef(activeCompanyId ? scope : null);
  useEffect(() => {
    const nextScope = activeCompanyId ? scope : null;
    const previous = resetScope.current;
    if (previous === nextScope) return;
    resetScope.current = nextScope;
    // The first company load belongs to the current page and its deep link.
    if (previous === null) return;
    setSearch("");
    setFilters({
      workerId: "",
      status: "all",
    });
    setSort({ key: "date", direction: "desc" });
    // Switching company or account discards any open task pages.
    closeLayers(0);
  }, [activeCompanyId, scope, closeLayers]);

  const criteria = useMemo(
    () => ({
      company: activeCompanyId ?? "",
      q: searchQuery.trim().slice(0, 1000) || undefined,
      workerId: filters.workerId || undefined,
      status: filters.status as JobSendStatusFilter,
      sort: sort.key,
      direction: sort.direction,
    }),
    [
      activeCompanyId,
      searchQuery,
      filters.workerId,
      filters.status,
      sort.key,
      sort.direction,
    ],
  );
  const register = useInfiniteQuery({
    ...jobSendsPageQuery(accountKey, criteria),
    enabled: accountKey !== null && activeCompanyId !== null,
    placeholderData: (previous, q) =>
      q?.queryKey[1] === accountKey && q.queryKey[2] === activeCompanyId
        ? previous
        : undefined,
  });
  const pages = register.data?.pages;
  const firstPage = pages?.[0]?.page;
  const summary = firstPage?.summary;
  const sends = useMemo(
    () =>
      pages
        ? [
            ...new Map(
              pages.flatMap((entry) => entry.page.sends).map((s) => [s.id, s]),
            ).values(),
          ]
        : null,
    [pages],
  );
  const balances = useMemo<Record<string, WorkerSendBalanceRecord>>(() => {
    if (!pages) return {};
    return Object.assign({}, ...pages.map((entry) => entry.balances));
  }, [pages]);
  const [cachedWorkers, setCachedWorkers] = useState<{
    key: string;
    workers: { id: string; name: string }[];
  } | null>(null);
  const workerFacetKey = `${accountKey ?? ""}:${activeCompanyId ?? ""}`;
  const pageWorkers = pages?.find((entry) => entry.page.workers)?.page.workers;
  if (
    pageWorkers &&
    (cachedWorkers?.key !== workerFacetKey ||
      cachedWorkers.workers !== pageWorkers)
  ) {
    setCachedWorkers({ key: workerFacetKey, workers: pageWorkers });
  }
  const activeWorkers =
    pageWorkers ??
    (cachedWorkers?.key === workerFacetKey ? cachedWorkers.workers : undefined);

  const hasSendLayer = layers.some((layer) => layer.kind === "send");
  const formDeps = useQuery({
    ...jobSendFormDependenciesQuery(accountKey, activeCompanyId),
    enabled: accountKey !== null && activeCompanyId !== null && hasSendLayer,
  });
  const detailIds = [
    ...new Set(
      layers.flatMap((layer) =>
        layer.kind === "detail" || layer.kind === "history" ? [layer.id] : [],
      ),
    ),
  ];
  const detailQueries = useQueries({
    queries: detailIds.map((id) => ({
      ...jobSendDetailQuery(accountKey, activeCompanyId, id),
      enabled: accountKey !== null && activeCompanyId !== null,
    })),
  });
  const detailById = new Map(
    detailIds.map((id, index) => [id, detailQueries[index]]),
  );
  const missingDetailIndex = layers.findIndex((layer) => {
    if (layer.kind !== "detail") return false;
    const error = detailById.get(layer.id)?.error;
    return error instanceof ApiError && error.status === 404;
  });
  useEffect(() => {
    if (missingDetailIndex === -1) return;
    toastError("That send isn't available anymore.");
    closeLayers(missingDetailIndex);
  }, [missingDetailIndex, closeLayers]);

  const error =
    register.error && !register.isFetchNextPageError
      ? friendlyError(register.error)
      : mastersError;

  const refresh = useCallback(() => {
    setMastersError(null);
    void loadMasters();
    if (accountKey && activeCompanyId) {
      void appQueryClient.invalidateQueries({
        queryKey: ["job-sends", accountKey, activeCompanyId],
      });
    }
  }, [accountKey, activeCompanyId, loadMasters]);

  const rows = sends ?? [];
  const viewKey = JSON.stringify(
    jobSendsPageQuery(accountKey, criteria).queryKey,
  );
  const phone = useFormFactor();
  const presentation = view === "board" ? "board" : phone ? "cards" : "table";
  const sentinelRef = useRef<HTMLDivElement>(null);
  const revealStart = (
    <RegisterServerStart
      active={
        register.hasPreviousPage &&
        !register.isPlaceholderData &&
        layers.length === 0
      }
      loading={register.isFetchingPreviousPage}
      error={register.isFetchPreviousPageError ? register.error : null}
      load={register.fetchPreviousPage}
      version={rows.length}
    />
  );
  const revealEnd = (
    <RegisterServerEnd
      sentinelRef={sentinelRef}
      active={
        register.hasNextPage &&
        !register.isPlaceholderData &&
        layers.length === 0
      }
      loading={register.isFetchingNextPage}
      error={register.isFetchNextPageError ? register.error : null}
      load={register.fetchNextPage}
      shown={rows.length}
      total={summary?.count ?? 0}
    />
  );
  const tableWindow = useRegisterWindow(rows, sentinelRef, TABLE_ROW_ESTIMATE, {
    enabled: presentation === "table",
    windowKey: viewKey,
  });
  const cardsWindow = useRegisterWindow(rows, sentinelRef, 140, {
    enabled: presentation === "cards",
    windowKey: viewKey,
  });
  const tableItems = tableWindow.getVirtualItems();
  const tableBottom =
    tableWindow.getTotalSize() - (tableItems.at(-1)?.end ?? 0);
  const cardsItems = cardsWindow.getVirtualItems();
  const pendingKg = useCallback(
    (send: JobSend) => balances[send.id]?.quantities.pendingKg ?? null,
    [balances],
  );
  const columnFor = useCallback(
    (send: JobSend) => {
      const balance = balances[send.id];
      return !balance
        ? "unknown"
        : balance.quantities.closed
          ? "closed"
          : "open";
    },
    [balances],
  );
  const missingBalanceCount = useMemo(() => {
    if (!sends) return 0;
    return sends.reduce(
      (total, send) => total + (balances[send.id] ? 0 : 1),
      0,
    );
  }, [sends, balances]);
  const counts = useMemo(
    () => ({
      open: Math.max(0, (summary?.openCount ?? 0) - missingBalanceCount),
      closed: summary?.closedCount ?? 0,
      unknown: missingBalanceCount,
    }),
    [summary, missingBalanceCount],
  );
  const knownPendingKg = roundJobKg(summary?.knownPendingKg ?? 0);
  const unweighedPending = summary?.unweighedPending ?? 0;
  const openWorkers = summary?.openWorkers ?? 0;
  const unknownBalanceCount = unweighedPending + missingBalanceCount;
  const clear = () => {
    setSearch("");
    setFilters({ workerId: "", status: "all" });
  };
  const receive = useCallback(
    (send: JobSend | null) => {
      if (!canWork(useAuth.getState().user, "job_work.manage")) return;
      navigate(
        `/job-work/received${send ? `?send=${encodeURIComponent(send.id)}` : ""}`,
      );
    },
    [navigate],
  );
  const acceptMaster = useCallback(
    (record: MasterRecord) => {
      if (!accountKey || !activeCompanyId) return;
      appQueryClient.setQueryData<{
        stock: Awaited<
          ReturnType<typeof import("@/lib/business-api").fetchJobStock>
        >;
        masters: MasterRecord[];
      }>(["job-sends", accountKey, activeCompanyId, "form-deps"], (current) =>
        current
          ? {
              ...current,
              masters: [
                ...current.masters.filter((item) => item.id !== record.id),
                record,
              ],
            }
          : current,
      );
    },
    [accountKey, activeCompanyId],
  );
  const saved = (send: JobSend) => {
    if (
      useAuth.getState().user?.id !== accountId ||
      useMasters.getState().activeCompanyId !== send.companyId
    )
      return;
    if (accountKey) {
      void appQueryClient.invalidateQueries({
        queryKey: ["job-sends", accountKey, send.companyId],
      });
    }
    // The send page submitted; land on the fresh details page for the send.
    replaceLayers([{ kind: "detail", id: send.id }]);
  };
  const action = () => {
    if (!canWork(useAuth.getState().user, "job_work.manage")) return;
    appendLayer({ kind: "send" });
  };
  const available = Boolean(summary?.hasAvailableStock);
  const title = "Send to job worker";
  const label = "Send yarn";
  const ActionIcon = ArrowUpFromLine;
  const workerOptions = useMemo(
    () =>
      (activeWorkers ?? []).map((worker) => ({
        value: worker.id,
        label: worker.name,
      })),
    [activeWorkers],
  );
  const chips = [
    ...(filters.workerId
      ? [
          {
            key: "worker",
            label:
              workerOptions.find((row) => row.value === filters.workerId)
                ?.label ?? "Worker",
            onRemove: () => setFilters((value) => ({ ...value, workerId: "" })),
          },
        ]
      : []),
    ...(filters.status !== "all"
      ? [
          {
            key: "status",
            label: filters.status === "pending" ? "Open" : "Closed",
            onRemove: () =>
              setFilters((value) => ({ ...value, status: "all" })),
          },
        ]
      : []),
  ];
  const today = todayIso();
  const status = useCallback(
    (send: JobSend, { board = false }: { board?: boolean } = {}) => {
      const balance = balances[send.id];
      const pending = balance?.quantities.closed === false;
      const days = jobPendingDays(send.date, new Date(`${today}T00:00:00`));
      const isOverdue =
        pending && send.alertDays !== null && days > send.alertDays;
      if (board && balance?.quantities.closed) return null;
      return (
        <div className="register-badges">
          {(!board || pending || !balance) && (
            <Badge
              variant={!balance ? "secondary" : pending ? "default" : "success"}
              className="status-badge"
            >
              {!balance
                ? "Balance unknown"
                : pending
                  ? `${days} ${days === 1 ? "day" : "days"} pending`
                  : "Responsibility closed"}
            </Badge>
          )}
          {isOverdue && (
            <Badge variant="destructive" className="status-badge">
              Overdue
            </Badge>
          )}
        </div>
      );
    },
    [balances, today],
  );
  const movesFor = useCallback(
    (send: JobSend) =>
      canManage &&
      columnFor(send) === "open" &&
      (balances[send.id]?.revision ?? 0) > 0
        ? [
            {
              targetId: "closed",
              label: "Review completion",
              onMove: () =>
                appendLayer({ kind: "detail", id: send.id, review: true }),
            },
          ]
        : [],
    [canManage, columnFor, balances, appendLayer],
  );
  const sendActionsList = useCallback(
    (send: JobSend): RegisterAction[] => {
      const list: RegisterAction[] = [];
      if (canManage && columnFor(send) === "open") {
        list.push({
          label: "Receive",
          name: `Receive ${send.number}`,
          icon: ArrowDownToLine,
          title: "Receive yarn against this send",
          onSelect: () => receive(send),
        });
        if ((balances[send.id]?.revision ?? 0) > 0) {
          list.push({
            label: "Review",
            name: `Review ${send.number}`,
            icon: ClipboardCheck,
            title: "Review completion",
            onSelect: () =>
              appendLayer({ kind: "detail", id: send.id, review: true }),
          });
        }
      }
      return list;
    },
    [appendLayer, balances, canManage, columnFor, receive],
  );
  const openDetail = useCallback(
    (send: JobSend) => appendLayer({ kind: "detail", id: send.id }),
    [appendLayer],
  );
  const renderBoardCard = useCallback(
    (send: JobSend): BoardCardContent => {
      const pending = pendingKg(send);
      return {
        title: (
          <button
            type="button"
            className="record-link"
            onClick={() => openDetail(send)}
          >
            {send.workerName}
          </button>
        ),
        titleText: send.workerName,
        meta: `${send.number} · ${fmtDay(send.date)}`,
        quantity:
          pending === null
            ? "Pending kg unknown"
            : `${fmtKg(pending)} kg pending`,
        detail: `${fmtKg(send.netKg)} kg sent · ${send.lotNo ? `Lot ${send.lotNo}` : "No lot"} · ${send.denier ?? "No denier"} · ${send.ownerName}`,
        status: status(send, { board: true }),
      };
    },
    [openDetail, pendingKg, status],
  );
  const loadingLayer = (
    id: string,
    title: string,
    index: number,
    width: "form" | "standard",
    layerError?: unknown,
    retry?: () => void,
  ) => {
    const message = layerError ? friendlyError(layerError) : error;
    if (!message && (!mastersLoaded || activeCompanyId))
      return <WorkLayerSkeleton width={width} />;

    return (
      <WorkPage
        id={id}
        title={title}
        width={width}
        onBack={() => closeLayers(index)}
      >
        {message ? (
          <ScreenNotice
            tone="error"
            action={
              <Button variant="outline" size="sm" onClick={retry ?? refresh}>
                Try again
              </Button>
            }
          >
            {message}
          </ScreenNotice>
        ) : (
          <ScreenNotice tone="info">
            Choose a company before opening job work.
          </ScreenNotice>
        )}
      </WorkPage>
    );
  };
  const renderLayer = (layer: JobWorkLayer, index: number) => {
    const top = index === layers.length - 1;
    const key =
      layer.kind === "send"
        ? `send:${index}`
        : `${layer.kind}:${layer.id}:${index}`;
    const layerProps = {
      hidden: !top,
      inert: !top,
      "data-work-layer": index,
      className: "work-page-layer",
    };
    if (layer.kind === "send") {
      if (!canManage)
        return (
          <div key={key} {...layerProps}>
            <WorkPage
              id="job-send"
              width="form"
              title="Send to job worker"
              onBack={() => closeLayers(index)}
            >
              <ScreenNotice tone="error">
                Sending yarn is not available with your current access.
              </ScreenNotice>
            </WorkPage>
          </div>
        );
      if (!activeCompanyId || !formDeps.data)
        return (
          <div key={key} {...layerProps}>
            {loadingLayer(
              "job-send",
              "Send to job worker",
              index,
              "form",
              formDeps.error,
              () => void formDeps.refetch(),
            )}
          </div>
        );
      return (
        <div key={key} {...layerProps}>
          <JobSendForm
            key={`send-${activeCompanyId}`}
            companyId={activeCompanyId}
            stock={formDeps.data.stock}
            masters={formDeps.data.masters}
            onBack={() => closeLayers(index)}
            onSaved={saved}
            onMaster={acceptMaster}
          />
        </div>
      );
    }
    const detailQuery = detailById.get(layer.id);
    const send = detailQuery?.data?.send;
    const balance = detailQuery?.data?.balance;
    if (!send)
      return (
        <div key={key} {...layerProps}>
          {loadingLayer(
            "job-send-details",
            "Send details",
            index,
            "standard",
            detailQuery?.error,
            () => void detailQuery?.refetch(),
          )}
        </div>
      );
    if (layer.kind === "history")
      return (
        <div key={key} {...layerProps}>
          <Suspense fallback={<WorkLayerSkeleton width="compact" />}>
            <JobSendHistoryPage send={send} onBack={() => closeLayers(index)} />
          </Suspense>
        </div>
      );
    if (!balance)
      return (
        <div key={key} {...layerProps}>
          <WorkPage
            id="job-send-details"
            title={`${send.number} · ${send.workerName}`}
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
              This send&apos;s balance is unavailable. Try again to view its
              details.
            </ScreenNotice>
          </WorkPage>
        </div>
      );
    return (
      <div key={key} {...layerProps}>
        <JobWorkDetails
          key={send.id}
          send={send}
          balance={balance}
          onRefresh={() => {
            void detailQuery?.refetch();
            refresh();
          }}
          onBack={() => closeLayers(index)}
          onReceive={() => receive(send)}
          onHistory={() => appendLayer({ kind: "history", id: send.id })}
          canReceive={canManage}
          initialCompletionReview={Boolean(layer.review)}
        />
      </div>
    );
  };
  const showLoading = useLoadingDelay(sends === null && !error);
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
                    disabled={!available}
                    onClick={action}
                    icon={<ActionIcon aria-hidden />}
                    label={label}
                  />
                )}
              </>
            }
          />
          <JobWorkTabs active="Sent" />
          {error && (
            <ScreenNotice
              tone="error"
              action={
                <Button variant="outline" size="sm" onClick={refresh}>
                  Try again
                </Button>
              }
            >
              {error}
            </ScreenNotice>
          )}
          {companiesLoaded && !activeCompanyId ? (
            <RegisterCard>
              <Empty className="m-3 border-0 md:m-4">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Building2 aria-hidden />
                  </EmptyMedia>
                  <EmptyTitle>Add a company first</EmptyTitle>
                  <EmptyDescription>
                    Job work belongs to a company.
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
          ) : (
            (sends !== null || showLoading) && (
              <>
                {(!summary || summary.total > 0) && (
                  <MetricStrip
                    className="register-summary"
                    label="Job-work summary"
                    filtered={Boolean(search.trim() || chips.length)}
                    pending={register.isPlaceholderData}
                    metrics={[
                      {
                        label:
                          unweighedPending || unknownBalanceCount
                            ? "Known pending"
                            : "Recorded pending",
                        value: summary ? fmtKg(knownPendingKg) : undefined,
                        unit: "kg",
                        detail:
                          unweighedPending || unknownBalanceCount
                            ? `${unweighedPending + unknownBalanceCount} sends have unknown pending kg or balance`
                            : "From returns and settlements",
                        explain: !(unweighedPending || unknownBalanceCount),
                      },
                      {
                        label: unknownBalanceCount
                          ? "Known open sends"
                          : "Open sends",
                        singular: unknownBalanceCount
                          ? "Known open send"
                          : "Open send",
                        value: summary ? String(counts.open) : undefined,
                      },
                      {
                        label: unknownBalanceCount
                          ? "Workers with known open sends"
                          : "Workers with yarn",
                        singular: unknownBalanceCount
                          ? "Worker with known open send"
                          : "Worker with yarn",
                        value: summary ? String(openWorkers) : undefined,
                      },
                    ]}
                  />
                )}
                <section className="register-section">
                  {!sends ? (
                    <>
                      <RegisterToolbarSkeleton showViewControl />
                      <RegisterCard>
                        <RegisterRowsSkeleton
                          kind="sends"
                          view={view}
                          rows={3}
                          label="Loading sent yarn"
                        />
                      </RegisterCard>
                    </>
                  ) : (
                    <>
                      <RegisterToolbar
                        title="Sent yarn"
                        count={summary?.count}
                        total={summary?.total}
                        search={search}
                        onSearchChange={setSearch}
                        searchLabel="Search job work"
                        placeholder="Search sent yarn"
                        sort={sort}
                        sortOptions={SORT_OPTIONS}
                        onSortChange={setSort}
                        filters={chips}
                        onClearFilters={() =>
                          setFilters({ workerId: "", status: "all" })
                        }
                        onClearAll={clear}
                        viewControl={
                          <RegisterViewControl
                            value={view}
                            onChange={setView}
                          />
                        }
                      >
                        <RegisterFilterField
                          label="Worker"
                          value={filters.workerId}
                          onChange={(workerId) =>
                            setFilters((current) => ({ ...current, workerId }))
                          }
                          options={[
                            { value: "", label: "All workers" },
                            ...workerOptions,
                          ]}
                        />
                        <RegisterFilterField
                          label="Status"
                          value={filters.status}
                          onChange={(status) =>
                            setFilters((current) => ({ ...current, status }))
                          }
                          options={[
                            { value: "all", label: "All sends" },
                            { value: "pending", label: "Open" },
                            { value: "completed", label: "Closed" },
                          ]}
                        />
                      </RegisterToolbar>
                      <RegisterCard>
                        {!summary?.total ? (
                          <Empty className="m-3 border-0 md:m-4">
                            <EmptyHeader>
                              <EmptyMedia variant="icon">
                                <ArrowUpFromLine aria-hidden />
                              </EmptyMedia>
                              <EmptyTitle>No sends yet</EmptyTitle>
                              <EmptyDescription>
                                Send yarn from a raw receipt.
                              </EmptyDescription>
                            </EmptyHeader>
                            {!summary?.hasAvailableStock && (
                              <EmptyContent>
                                <Button
                                  variant="outline"
                                  nativeButton={false}
                                  render={<Link to="/raw-material" />}
                                >
                                  Record raw material
                                </Button>
                              </EmptyContent>
                            )}
                          </Empty>
                        ) : !rows.length ? (
                          <RegisterNoMatches onClear={clear} />
                        ) : (
                          <RegisterViewPanel view={view}>
                            {revealStart}
                            {view === "board" ? (
                              <RegisterBoard
                                label="Job-work sends"
                                columns={
                                  missingBalanceCount > 0
                                    ? SEND_COLUMNS_WITH_UNKNOWN
                                    : SEND_COLUMNS
                                }
                                records={rows}
                                counts={counts}
                                columnFor={columnFor}
                                recordName={sendName}
                                actionsFor={sendActionsList}
                                dragMovesFor={movesFor}
                                renderCard={renderBoardCard}
                              />
                            ) : phone ? (
                              <ul
                                className="receipt-cards register-virtual-list"
                                style={{ height: cardsWindow.getTotalSize() }}
                              >
                                {cardsItems.map((virtualRow) => {
                                  const send = rows[virtualRow.index];
                                  return (
                                    <li
                                      className="receipt-card"
                                      key={send.id}
                                      data-index={virtualRow.index}
                                      data-last={
                                        virtualRow.index === rows.length - 1
                                          ? ""
                                          : undefined
                                      }
                                      ref={cardsWindow.measureElement}
                                      style={{
                                        transform: `translateY(${virtualRow.start}px)`,
                                      }}
                                    >
                                      <RegisterCardHeader
                                        quantity={
                                          <div className="receipt-weight">
                                            <p className="receipt-weight-value">
                                              <span className="receipt-weight-number">
                                                {pendingKg(send) === null
                                                  ? "Unknown"
                                                  : fmtKg(
                                                      pendingKg(send) ?? 0,
                                                    )}{" "}
                                                <span className="receipt-weight-unit">
                                                  {pendingKg(send) === null
                                                    ? "pending"
                                                    : "kg pending"}
                                                </span>
                                              </span>
                                            </p>
                                            <p className="receipt-weight-stock">
                                              {fmtKg(send.netKg)} kg sent
                                            </p>
                                          </div>
                                        }
                                      >
                                        <button
                                          type="button"
                                          className="receipt-title text-left"
                                          onClick={() => openDetail(send)}
                                        >
                                          {send.workerName}
                                        </button>
                                      </RegisterCardHeader>
                                      <RegisterCardFacts
                                        facts={[
                                          send.number,
                                          fmtDay(send.date),
                                          send.lotNo
                                            ? `Lot ${send.lotNo}`
                                            : "No lot",
                                          send.denier ?? "No denier",
                                          send.ownerName,
                                        ]}
                                      />
                                      <RegisterCardActions
                                        status={status(send)}
                                      >
                                        <RegisterActions
                                          record={sendName(send)}
                                          actions={sendActionsList(send)}
                                          layout="card"
                                        />
                                      </RegisterCardActions>
                                    </li>
                                  );
                                })}
                              </ul>
                            ) : (
                              <RegisterTable
                                label="Job-work sends"
                                criteriaKey={viewKey}
                                footer={revealEnd}
                              >
                                <table className="data-table job-table">
                                  <thead>
                                    <tr>
                                      <SortableHeading
                                        column="workerName"
                                        sort={sort}
                                        onSortChange={setSort}
                                      >
                                        Worker / challan
                                      </SortableHeading>
                                      <th
                                        scope="col"
                                        className="register-col-lot"
                                      >
                                        Lot / owner
                                      </th>
                                      <SortableHeading
                                        column="date"
                                        sort={sort}
                                        onSortChange={setSort}
                                        className="register-col-date"
                                      >
                                        Sent on
                                      </SortableHeading>
                                      <th
                                        scope="col"
                                        className="register-col-weight text-right"
                                      >
                                        Sent kg
                                      </th>
                                      <SortableHeading
                                        column="pendingKg"
                                        sort={sort}
                                        onSortChange={setSort}
                                        numeric
                                        className="register-col-weight text-right"
                                      >
                                        Pending kg
                                      </SortableHeading>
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
                                      colSpan={6}
                                      renderRow={(virtualRow) => {
                                        const send = rows[virtualRow.index];
                                        return (
                                          <tr
                                            key={send.id}
                                            data-index={virtualRow.index}
                                            data-opens-record=""
                                            ref={tableWindow.measureElement}
                                          >
                                            <td>
                                              <div className="min-w-0">
                                                <button
                                                  type="button"
                                                  className="record-link"
                                                  onClick={() =>
                                                    openDetail(send)
                                                  }
                                                >
                                                  {send.workerName}
                                                </button>
                                                <div className="table-secondary">
                                                  <span className="record-id">
                                                    {send.number}
                                                  </span>
                                                </div>
                                                <div className="mt-1">
                                                  {status(send)}
                                                </div>
                                              </div>
                                            </td>
                                            <td>
                                              <div className="min-w-0">
                                                <p className="record-id font-normal text-foreground">
                                                  {send.lotNo ?? "No lot"}
                                                </p>
                                                {send.denier && (
                                                  <p className="table-secondary">
                                                    {send.denier}
                                                  </p>
                                                )}
                                                <p className="table-secondary">
                                                  {send.ownerName}
                                                </p>
                                              </div>
                                            </td>
                                            <td className="text-(length:--text-body) whitespace-nowrap tabular-nums text-muted-foreground">
                                              {fmtDay(send.date)}
                                            </td>
                                            <td className="text-right text-(length:--text-body) font-semibold tabular-nums text-foreground">
                                              {fmtKg(send.netKg)}
                                            </td>
                                            <td className="text-right text-(length:--text-body) font-semibold tabular-nums text-foreground">
                                              {pendingKg(send) === null
                                                ? "Unknown"
                                                : fmtKg(pendingKg(send) ?? 0)}
                                            </td>
                                            <td
                                              className="register-col-actions text-right"
                                              data-actions=""
                                            >
                                              <div className="register-row-actions">
                                                <RegisterActions
                                                  record={sendName(send)}
                                                  actions={sendActionsList(
                                                    send,
                                                  )}
                                                  layout="row"
                                                />
                                              </div>
                                            </td>
                                          </tr>
                                        );
                                      }}
                                    />
                                    <RegisterVirtualSpacer
                                      height={tableBottom}
                                      colSpan={6}
                                    />
                                  </tbody>
                                </table>
                              </RegisterTable>
                            )}
                            {presentation !== "table" && revealEnd}
                          </RegisterViewPanel>
                        )}
                      </RegisterCard>
                    </>
                  )}
                </section>
              </>
            )
          )}
        </PageLayout>
      </div>
      {layers.map(renderLayer)}
    </>
  );
}
