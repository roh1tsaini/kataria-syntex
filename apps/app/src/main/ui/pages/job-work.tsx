import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Clock,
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
import {
  listJobWork,
  listMasterRecords,
  listWorkerSendBalances,
} from "@/lib/business-api";
import { useMasters } from "@/store/masters";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { MetricStrip } from "@/ui/components/metric-strip";
import {
  REGISTER_ACTION,
  RegisterCard,
  RegisterCardActions,
  RegisterCardFacts,
  RegisterCardHeader,
  RegisterTable,
  RegisterToolbarSkeleton,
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
  RegisterMoveButton,
  RegisterViewControl,
  useRegisterView,
} from "@/ui/components/register-board";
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
  const accountId = useAuth((state) => state.user?.id);
  const mastersLoaded = useMasters((state) => state.loaded);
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
    if (!activeCompanyId || !mastersLoaded) {
      return;
    }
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
      listMasterRecords("party"),
      listMasterRecords("color"),
      listMasterRecords("tare_item"),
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
  }, [activeCompanyId, accountId, mastersLoaded, tick]);
  const filtered = useMemo(
    () =>
      selectJobSends(
        data?.sends ?? [],
        search,
        { ...filters, status: "all" },
        sort,
        balances,
      ).filter(
        (send) =>
          filters.status === "all" ||
          (balances[send.id] &&
            (filters.status === "pending"
              ? !balances[send.id].quantities.closed
              : balances[send.id].quantities.closed)),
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
  );
  const cardsWindow = useRegisterWindow(reveal.rows, reveal.sentinelRef, 140);
  const tableItems = tableWindow.getVirtualItems();
  const tableBottom =
    tableWindow.getTotalSize() - (tableItems.at(-1)?.end ?? 0);
  const cardsItems = cardsWindow.getVirtualItems();
  const pendingKg = (send: JobSend) =>
    balances[send.id]?.quantities.pendingKg ?? null;
  const isOpen = (send: JobSend) =>
    balances[send.id]?.quantities.closed === false;
  const pending = filtered.filter(isOpen);
  const unknownBalanceCount = filtered.filter(
    (send) => !balances[send.id],
  ).length;
  const unweighedPending = pending.filter(
    (send) => pendingKg(send) === null,
  ).length;
  const clear = () => {
    setSearch("");
    setFilters({ workerId: "", status: "all" });
  };
  const receive = (send: JobSend | null) => {
    if (!canWork(useAuth.getState().user, "job_work.manage")) return;
    navigate(
      `/receive-from-job-worker${send ? `?send=${encodeURIComponent(send.id)}` : ""}`,
    );
  };
  const acceptMaster = (record: MasterRecord) =>
    setMasterRecords((current) => [
      ...current.filter((item) => item.id !== record.id),
      record,
    ]);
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
  const workerOptions = [
    ...new Map(
      (data?.sends ?? []).map((send) => [
        send.workerId,
        { value: send.workerId, label: send.workerName },
      ]),
    ).values(),
  ].sort((a, b) => a.label.localeCompare(b.label));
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
  const status = (send: JobSend) => {
    const balance = balances[send.id];
    const pending = isOpen(send);
    const days = jobPendingDays(send.date);
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline">
          {!balance
            ? "Balance unknown"
            : pending
              ? `${days} ${days === 1 ? "day" : "days"} pending`
              : "Responsibility closed"}
        </Badge>
        {pending && send.alertDays !== null && days > send.alertDays && (
          <Badge variant="warning">Overdue</Badge>
        )}
      </div>
    );
  };
  const movesFor = (send: JobSend) =>
    canManage && isOpen(send) && (balances[send.id]?.revision ?? 0) > 0
      ? [
          {
            targetId: "closed",
            label: "Review completion",
            onMove: () =>
              appendLayer({ kind: "detail", id: send.id, review: true }),
          },
        ]
      : [];
  const sendName = (send: JobSend) => `${send.number} ${send.workerName}`;
  const sendActions = (send: JobSend) => (
    <>
      <Button
        {...REGISTER_ACTION}
        onClick={() => appendLayer({ kind: "detail", id: send.id })}
        aria-label={`Details ${send.number}`}
        title="View send details"
      >
        <FileText className="size-4" aria-hidden />
        Details
      </Button>
      {canManage && isOpen(send) && (
        <Button
          {...REGISTER_ACTION}
          onClick={() => receive(send)}
          aria-label={`Receive ${send.number}`}
          title="Receive yarn against this send"
        >
          <ArrowDownToLine className="size-4" aria-hidden />
          Receive
        </Button>
      )}
    </>
  );
  const listActions = (send: JobSend) => (
    <>
      <RegisterMoveButton name={sendName(send)} moves={movesFor(send)} />
      {sendActions(send)}
    </>
  );
  const loadingLayer = (
    id: string,
    title: string,
    index: number,
    width: "compact" | "standard" = "compact",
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
            {loadingLayer("job-send", "Send to job worker", index)}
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
            <ScreenNotice
              tone="info"
              action={
                canWork(user, "masters.manage") ? (
                  <Button
                    render={<Link to="/masters?list=company" />}
                    variant="outline"
                  >
                    Add company
                  </Button>
                ) : undefined
              }
            >
              Add a company before recording job work.
            </ScreenNotice>
          ) : (
            (data !== null || showLoading) && (
              <>
                {(!data || data.sends.length > 0) && (
                  <MetricStrip
                    className="register-summary"
                    label="Job-work summary"
                    metrics={[
                      {
                        label:
                          unweighedPending || unknownBalanceCount
                            ? "Known pending"
                            : "Recorded pending",
                        value: data
                          ? fmtKg(
                              pending.reduce(
                                (sum, send) => sum + (pendingKg(send) ?? 0),
                                0,
                              ),
                            )
                          : undefined,
                        unit: "kg",
                        detail:
                          unweighedPending || unknownBalanceCount
                            ? `${unweighedPending + unknownBalanceCount} sends have unknown pending kg or balance`
                            : "From actual returns and explicit settlements",
                        icon: Truck,
                      },
                      {
                        label: unknownBalanceCount
                          ? "Known open send-outs"
                          : "Open send-outs",
                        value: data ? String(pending.length) : undefined,
                        icon: Clock,
                      },
                      {
                        label: unknownBalanceCount
                          ? "Workers with known open sends"
                          : "Workers with yarn",
                        value: data
                          ? String(
                              new Set(pending.map((send) => send.workerId))
                                .size,
                            )
                          : undefined,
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
                          <Empty>
                            <EmptyHeader>
                              <EmptyMedia variant="icon">
                                <Truck aria-hidden />
                              </EmptyMedia>
                              <EmptyTitle>No send-outs yet</EmptyTitle>
                              <EmptyDescription>
                                Send yarn from a raw receipt.
                              </EmptyDescription>
                            </EmptyHeader>
                            {!data.stock.length && (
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
                        ) : !filtered.length ? (
                          <RegisterNoMatches onClear={clear} />
                        ) : (
                          <>
                            {view === "board" ? (
                              <RegisterBoard
                                label="Job-work send-outs"
                                columns={[
                                  { id: "open", label: "Open" },
                                  { id: "closed", label: "Closed" },
                                  ...(unknownBalanceCount
                                    ? [
                                        {
                                          id: "unknown",
                                          label: "Balance unknown",
                                        },
                                      ]
                                    : []),
                                ]}
                                records={reveal.rows}
                                counts={{
                                  open: filtered.filter((send) => isOpen(send))
                                    .length,
                                  closed: filtered.filter(
                                    (send) =>
                                      balances[send.id]?.quantities.closed ===
                                      true,
                                  ).length,
                                  unknown: unknownBalanceCount,
                                }}
                                columnFor={(send) =>
                                  !balances[send.id]
                                    ? "unknown"
                                    : isOpen(send)
                                      ? "open"
                                      : "closed"
                                }
                                recordName={sendName}
                                movesFor={movesFor}
                                renderActions={sendActions}
                                renderCard={(send) => ({
                                  title: send.workerName,
                                  titleText: send.workerName,
                                  meta: `${send.number} · ${fmtDay(send.date)}`,
                                  quantity:
                                    pendingKg(send) === null
                                      ? "Pending kg unknown"
                                      : `${fmtKg(pendingKg(send) ?? 0)} kg pending`,
                                  detail: `${fmtKg(send.netKg)} kg sent · ${send.lotNo ?? "No lot"} · ${send.denier ?? "No denier"} · ${send.ownerName}`,
                                  status: status(send),
                                })}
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
                                        <h2 className="receipt-title">
                                          {send.workerName}
                                        </h2>
                                      </RegisterCardHeader>
                                      <RegisterCardFacts
                                        facts={[
                                          fmtDay(send.date),
                                          send.lotNo ?? "No lot",
                                          send.denier ?? "No denier",
                                          send.number,
                                          send.ownerName,
                                        ]}
                                      />
                                      <RegisterCardActions
                                        status={status(send)}
                                      >
                                        {listActions(send)}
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
                                                <p className="font-medium wrap-anywhere">
                                                  {send.workerName}
                                                </p>
                                                <div className="table-secondary">
                                                  {send.number}
                                                </div>
                                                <div className="mt-1">
                                                  {status(send)}
                                                </div>
                                              </div>
                                            </td>
                                            <td>
                                              <div className="min-w-0">
                                                <p className="font-normal text-foreground">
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
                                            <td className="text-sm whitespace-nowrap tabular-nums text-muted-foreground">
                                              {fmtDay(send.date)}
                                            </td>
                                            <td className="text-right text-sm font-semibold tabular-nums text-foreground">
                                              {fmtKg(send.netKg)}
                                            </td>
                                            <td className="text-right text-sm font-semibold tabular-nums text-foreground">
                                              {pendingKg(send) === null
                                                ? "Unknown"
                                                : fmtKg(pendingKg(send) ?? 0)}
                                            </td>
                                            <td className="register-col-actions text-right">
                                              <div className="register-row-actions">
                                                {listActions(send)}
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
                          </>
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
