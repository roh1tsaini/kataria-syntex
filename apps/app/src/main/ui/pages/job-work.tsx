import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Building2,
  ClipboardCheck,
  FileText,
  Truck,
} from "lucide-react";
import {
  canWork,
  fmtDay,
  fmtKg,
  jobPendingDays,
  type WorkerSendBalanceRecord,
  type JobSend,
  type JobWorkData,
  type MasterRecord,
} from "@kataria-syntex/shared";
import {
  friendlyError,
  toastError,
  useAuth,
  selectJobSends,
  type JobWorkFilters,
  type JobWorkSortKey,
  type RegisterSort,
} from "@kataria-syntex/app-core";
import { listJobWork, listWorkerSendBalances } from "@/lib/business-api";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import { masterListQuery } from "@/lib/register-queries";
import { useMasters } from "@/store/masters";
import { PageHeader } from "@/ui/components/page-header";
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
  RegisterRevealEnd,
  RegisterToolbar,
  RegisterVirtualSpacer,
  RegisterWindowRows,
  SortableHeading,
  useRegisterReveal,
  TABLE_ROW_ESTIMATE,
  useRegisterWindow,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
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

const SORT_OPTIONS: RegisterSortOption<JobWorkSortKey>[] = [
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
  { kind: "send" } | { kind: "detail"; id: string; review?: boolean };

/** Send-outs and send details open as dedicated work pages. */
const jobWorkLayers = createWorkLayers<JobWorkLayer>(
  (part) => {
    if (part === "send") return { kind: "send" };
    const match = /^(detail|review):(.+)$/.exec(part);
    return match && isWorkLayerId(match[2])
      ? { kind: "detail", id: match[2], review: match[1] === "review" }
      : null;
  },
  (layer) =>
    layer.kind === "send"
      ? "send"
      : `${layer.review ? "review" : "detail"}:${layer.id}`,
);

export function JobWorkPage() {
  const navigate = useNavigate();
  const user = useAuth((state) => state.user);
  const canManage = canWork(user, "job_work.manage");
  const activeCompanyId = useMasters((state) => state.activeCompanyId);
  const mastersLoaded = useMasters((state) => state.loaded);
  const accountId = user?.id;
  const accountKey = registerAccountKey(user);
  const [loadedData, setData] = useState<JobWorkData | null>(null);
  const [balances, setBalances] = useState<
    Record<string, WorkerSendBalanceRecord>
  >({});
  const [dataScope, setDataScope] = useState<string | null>(null);
  const scope = `${accountId ?? ""}:${activeCompanyId ?? ""}`;
  const data = dataScope === scope ? loadedData : null;
  const [masterRecords, setMasterRecords] = useState<MasterRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [search, setSearch] = useState("");
  const initialFilters: JobWorkFilters = {
    workerId: "",
    status: "all",
  };
  const [filters, setFilters] = useState(initialFilters);
  const [sort, setSort] = useState<RegisterSort<JobWorkSortKey>>({
    key: "date",
    direction: "desc",
  });
  const [params, setParams] = useSearchParams();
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

  useEffect(() => {
    let live = true;
    useMasters
      .getState()
      .load()
      .catch((err: unknown) => {
        if (live) setError(friendlyError(err));
      });
    return () => {
      live = false;
    };
  }, [tick, accountId]);
  const resetScope = useRef(activeCompanyId ? scope : null);
  useEffect(() => {
    const nextScope = activeCompanyId ? scope : null;
    const previous = resetScope.current;
    if (previous === nextScope) return;
    resetScope.current = nextScope;
    // The first company load belongs to the current page and its deep link.
    if (previous === null) return;
    setData(null);
    setBalances({});
    setSearch("");
    setFilters({
      workerId: "",
      status: "all",
    });
    // Switching company or account discards any open task pages.
    closeLayers(0);
  }, [activeCompanyId, scope, closeLayers]);
  // A layer whose send vanished from the refreshed list is dropped with a toast.
  useEffect(() => {
    if (data === null) return;
    const missing = layers.findIndex(
      (layer) =>
        layer.kind === "detail" &&
        !data.sends.some((send) => send.id === layer.id),
    );
    if (missing === -1) return;
    toastError("That send isn't available anymore.");
    closeLayers(missing);
  }, [data, layers, closeLayers]);
  useEffect(() => {
    if (!activeCompanyId || !accountKey) return;
    let live = true;
    const companyId = activeCompanyId;
    Promise.all([
      listJobWork(companyId).then(async (result) => ({
        result,
        latestBalances: await listWorkerSendBalances(
          companyId,
          result.sends.map((send) => send.id),
        ),
      })),
      appQueryClient.fetchQuery({
        ...masterListQuery(accountKey, "party"),
        staleTime: 0,
      }),
      appQueryClient.fetchQuery({
        ...masterListQuery(accountKey, "color"),
        staleTime: 0,
      }),
      appQueryClient.fetchQuery({
        ...masterListQuery(accountKey, "tare_item"),
        staleTime: 0,
      }),
    ])
      .then(([{ result, latestBalances }, parties, colors, tare]) => {
        if (
          !live ||
          useMasters.getState().activeCompanyId !== companyId ||
          useAuth.getState().user?.id !== accountId
        )
          return;
        setData(result);
        setBalances(latestBalances);
        setDataScope(`${accountId ?? ""}:${companyId}`);
        setMasterRecords([
          ...parties.records,
          ...colors.records,
          ...tare.records,
        ]);
        setError(null);
      })
      .catch((err: unknown) => {
        if (live) setError(friendlyError(err));
      });
    return () => {
      live = false;
    };
  }, [activeCompanyId, accountId, accountKey, tick]);
  const filtered = useMemo(
    () =>
      selectJobSends(
        filters.status === "all"
          ? (data?.sends ?? [])
          : (data?.sends ?? []).filter((send) => balances[send.id]),
        search,
        filters,
        sort,
        balances,
      ),
    [data, search, filters, sort, balances],
  );
  const viewKey = JSON.stringify({
    company: activeCompanyId,
    search,
    filters,
    sort,
  });
  const phone = useFormFactor();
  const presentation = view === "board" ? "board" : phone ? "cards" : "table";
  const reveal = useRegisterReveal(filtered, viewKey, presentation);
  const revealEnd = <RegisterRevealEnd {...reveal} />;
  const tableWindow = useRegisterWindow(
    reveal.rows,
    reveal.sentinelRef,
    TABLE_ROW_ESTIMATE,
    { enabled: presentation === "table" },
  );
  const cardsWindow = useRegisterWindow(reveal.rows, reveal.sentinelRef, 140, {
    enabled: presentation === "cards",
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
  const { counts, knownPendingKg, unweighedPending, openWorkers } =
    useMemo(() => {
      const counts = { open: 0, closed: 0, unknown: 0 };
      const workers = new Set<string>();
      let knownPendingKg = 0;
      let unweighedPending = 0;
      for (const send of filtered) {
        const column = columnFor(send);
        counts[column]++;
        if (column !== "open") continue;
        workers.add(send.workerId);
        const kg = pendingKg(send);
        if (kg === null) unweighedPending++;
        else knownPendingKg += kg;
      }
      return {
        counts,
        knownPendingKg,
        unweighedPending,
        openWorkers: workers.size,
      };
    }, [filtered, columnFor, pendingKg]);
  const unknownBalanceCount = counts.unknown;
  const clear = () => {
    setSearch("");
    setFilters({ workerId: "", status: "all" });
  };
  const receive = useCallback(
    (send: JobSend | null) => {
      if (!canWork(useAuth.getState().user, "job_work.manage")) return;
      navigate(
        `/receive-from-job-worker${send ? `?send=${encodeURIComponent(send.id)}` : ""}`,
      );
    },
    [navigate],
  );
  const acceptMaster = useCallback(
    (record: MasterRecord) =>
      setMasterRecords((current) => [
        ...current.filter((item) => item.id !== record.id),
        record,
      ]),
    [],
  );
  const saved = (send: JobSend) => {
    if (
      useAuth.getState().user?.id !== accountId ||
      useMasters.getState().activeCompanyId !== send.companyId
    )
      return;
    setData(null);
    setTick((value) => value + 1);
    // The send page submitted; land on the fresh details page for the send.
    replaceLayers([{ kind: "detail", id: send.id }]);
  };
  const action = () => {
    if (!canWork(useAuth.getState().user, "job_work.manage")) return;
    appendLayer({ kind: "send" });
  };
  const available = Boolean(data?.stock.length);
  const title = "Send to job worker";
  const label = "Send yarn";
  const ActionIcon = ArrowUpFromLine;
  const workerOptions = useMemo(
    () =>
      [
        ...new Map(
          (data?.sends ?? []).map((send) => [
            send.workerId,
            { value: send.workerId, label: send.workerName },
          ]),
        ).values(),
      ].sort((a, b) => a.label.localeCompare(b.label)),
    [data?.sends],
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
            <Badge variant="warning" className="status-badge">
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
      list.push({
        label: "Details",
        name: `Details ${send.number}`,
        icon: FileText,
        title: "View send details",
        onSelect: () => appendLayer({ kind: "detail", id: send.id }),
      });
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
        detail: `${fmtKg(send.netKg)} kg sent · ${send.lotNo ?? "No lot"} · ${send.denier ?? "No denier"} · ${send.ownerName}`,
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
  ) => {
    if (!error && (!mastersLoaded || activeCompanyId))
      return <WorkLayerSkeleton width={width} />;

    return (
      <WorkPage
        id={id}
        title={title}
        width={width}
        onBack={() => closeLayers(index)}
      >
        {error ? (
          <ScreenNotice
            tone="error"
            action={
              <Button
                variant="outline"
                onClick={() => setTick((value) => value + 1)}
              >
                Try again
              </Button>
            }
          >
            {error}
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
      layer.kind === "send" ? `send:${index}` : `detail:${layer.id}:${index}`;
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
      if (!activeCompanyId || !data)
        return (
          <div key={key} {...layerProps}>
            {loadingLayer("job-send", "Send to job worker", index, "form")}
          </div>
        );
      return (
        <div key={key} {...layerProps}>
          <JobSendForm
            key={`send-${activeCompanyId}`}
            companyId={activeCompanyId}
            stock={data.stock}
            masters={masterRecords}
            onBack={() => closeLayers(index)}
            onSaved={saved}
            onMaster={acceptMaster}
          />
        </div>
      );
    }
    const send =
      dataScope === scope
        ? (data?.sends.find((item) => item.id === layer.id) ?? null)
        : null;
    const balance = balances[layer.id];
    if (!send)
      return (
        <div key={key} {...layerProps}>
          {loadingLayer("job-send-details", "Send details", index, "standard")}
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
                  onClick={() => {
                    setTick((value) => value + 1);
                  }}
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
            setTick((value) => value + 1);
          }}
          onBack={() => closeLayers(index)}
          onReceive={() => receive(send)}
          canReceive={canManage && data !== null}
          initialCompletionReview={Boolean(layer.review)}
        />
      </div>
    );
  };
  const showLoading = useLoadingDelay(data === null && !error);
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
            title={title}
            titleRef={registerTitleRef}
            action={
              <>
                {canManage && (
                  <Button
                    shape="capsule"
                    className="page-primary-action"
                    disabled={!available}
                    onClick={action}
                    aria-label={label}
                  >
                    <ActionIcon aria-hidden />
                    <span>{label}</span>
                  </Button>
                )}
              </>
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
          {mastersLoaded && !activeCompanyId ? (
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
            (data !== null || showLoading) && (
              <>
                {(!data || data.sends.length > 0) && (
                  <MetricStrip
                    className="register-summary"
                    label="Job-work summary"
                    filtered={Boolean(search.trim() || chips.length)}
                    metrics={[
                      {
                        label:
                          unweighedPending || unknownBalanceCount
                            ? "Known pending"
                            : "Recorded pending",
                        value: data ? fmtKg(knownPendingKg) : undefined,
                        phoneValue: data
                          ? Math.round(knownPendingKg).toLocaleString("en-IN")
                          : undefined,
                        unit: "kg",
                        detail:
                          unweighedPending || unknownBalanceCount
                            ? `${unweighedPending + unknownBalanceCount} sends have unknown pending kg or balance`
                            : "From actual returns and explicit settlements",
                        hideDetailOnPhone: !(
                          unweighedPending || unknownBalanceCount
                        ),
                      },
                      {
                        label: unknownBalanceCount
                          ? "Known open send-outs"
                          : "Open send-outs",
                        value: data ? String(counts.open) : undefined,
                      },
                      {
                        label: unknownBalanceCount
                          ? "Workers with known open sends"
                          : "Workers with yarn",
                        value: data ? String(openWorkers) : undefined,
                      },
                    ]}
                  />
                )}
                <section className="register-section">
                  {!data ? (
                    <>
                      <RegisterToolbarSkeleton showViewControl />
                      <RegisterCard>
                        <RegisterRowsSkeleton
                          kind="sends"
                          view={view}
                          rows={3}
                          label="Loading send-outs"
                        />
                      </RegisterCard>
                    </>
                  ) : (
                    <>
                      <RegisterToolbar
                        title="Send-outs"
                        count={filtered.length}
                        total={data.sends.length}
                        search={search}
                        onSearchChange={setSearch}
                        searchLabel="Search job work"
                        placeholder="Search send-outs"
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
                            { value: "all", label: "All send-outs" },
                            { value: "pending", label: "Open" },
                            { value: "completed", label: "Closed" },
                          ]}
                        />
                      </RegisterToolbar>
                      <RegisterCard>
                        {!data.sends.length ? (
                          <Empty className="m-3 border-0 md:m-4">
                            <EmptyHeader>
                              <EmptyMedia variant="icon">
                                <Truck aria-hidden />
                              </EmptyMedia>
                              <EmptyTitle>No send-outs yet</EmptyTitle>
                              <EmptyDescription>
                                Send yarn from a raw receipt.
                              </EmptyDescription>
                            </EmptyHeader>
                            <EmptyContent>
                              {!data.stock.length ? (
                                <Button
                                  variant="outline"
                                  nativeButton={false}
                                  render={<Link to="/raw-material" />}
                                >
                                  Record raw material
                                </Button>
                              ) : canManage ? (
                                <Button onClick={action}>
                                  <ActionIcon aria-hidden />
                                  {label}
                                </Button>
                              ) : null}
                            </EmptyContent>
                          </Empty>
                        ) : !filtered.length ? (
                          <RegisterNoMatches onClear={clear} />
                        ) : (
                          <RegisterViewPanel view={view}>
                            {view === "board" ? (
                              <RegisterBoard
                                label="Job-work send-outs"
                                columns={
                                  unknownBalanceCount
                                    ? SEND_COLUMNS_WITH_UNKNOWN
                                    : SEND_COLUMNS
                                }
                                records={reveal.rows}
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
                                  const send = reveal.rows[virtualRow.index];
                                  return (
                                    <li
                                      className="receipt-card"
                                      key={send.id}
                                      data-index={virtualRow.index}
                                      data-last={
                                        virtualRow.index ===
                                        reveal.rows.length - 1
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
                                            <span className="receipt-weight-value">
                                              {pendingKg(send) === null
                                                ? "Unknown"
                                                : `${fmtKg(pendingKg(send) ?? 0)} kg`}
                                            </span>
                                            <span className="receipt-weight-unit">
                                              pending
                                            </span>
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
                                          send.lotNo ?? "No lot",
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
                                label="Job-work send-outs"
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
                                        Sent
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
                                        const send =
                                          reveal.rows[virtualRow.index];
                                        return (
                                          <tr
                                            key={send.id}
                                            data-index={virtualRow.index}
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
                                            <td className="register-col-actions text-right">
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
                          </RegisterViewPanel>
                        )}
                        {filtered.length > 0 &&
                          presentation !== "table" &&
                          revealEnd}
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
