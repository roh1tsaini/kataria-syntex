import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowUpFromLine, Clock, RefreshCw, Truck } from "lucide-react";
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
  RegisterCard,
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
  useRegisterWindow,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { Button } from "@/ui/components/ui/button";
import { Badge } from "@/ui/components/ui/badge";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Skeleton } from "@/ui/components/motion";
import { JobSendForm } from "@/ui/components/job-send-form";
import { JobWorkDetails } from "@/ui/components/job-work-details";
import {
  RegisterBoard,
  RegisterMoveButton,
  RegisterViewControl,
  useRegisterView,
} from "@/ui/components/register-board";
import { WorkPage } from "@/ui/components/work-page";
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
  const resetScope = useRef(`${accountId}:${activeCompanyId}`);
  useEffect(() => {
    const scope = `${accountId}:${activeCompanyId}`;
    if (resetScope.current === scope) return;
    resetScope.current = scope;
    setData(null);
    setBalances({});
    setSearch("");
    setFilters({
      workerId: "",
      status: "all",
    });
    // Switching company or account discards any open task pages.
    closeLayers(0);
  }, [activeCompanyId, accountId, closeLayers]);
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
    if (!activeCompanyId || !mastersLoaded) return;
    let live = true;
    const companyId = activeCompanyId;
    Promise.all([
      listJobWork(companyId),
      listMasterRecords("party"),
      listMasterRecords("color"),
      listMasterRecords("tare_item"),
    ])
      .then(async ([result, parties, colors, tare]) => {
        const latestBalances = await listWorkerSendBalances(
          companyId,
          result.sends.map((send) => send.id),
        );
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
  const reveal = useRegisterReveal(filtered, viewKey);
  const tableWindow = useRegisterWindow(reveal.rows, reveal.sentinelRef, 56);
  const cardsWindow = useRegisterWindow(reveal.rows, reveal.sentinelRef, 132);
  const tableItems = tableWindow.getVirtualItems();
  const tableBottom = tableItems.length
    ? tableWindow.getTotalSize() - tableItems[tableItems.length - 1].end
    : 0;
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
          <Badge variant="outline" className="text-warning">
            Overdue
          </Badge>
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
  const actions = (send: JobSend, includeMove = true) => (
    <div className="job-row-actions">
      <Button
        size="sm"
        variant="outline"
        onClick={() => appendLayer({ kind: "detail", id: send.id })}
        aria-label={`Details ${send.number}`}
      >
        Details
      </Button>
      {canManage && isOpen(send) && (
        <Button
          size="sm"
          onClick={() => receive(send)}
          aria-label={`Receive ${send.number}`}
        >
          Receive
        </Button>
      )}
      {includeMove && (
        <RegisterMoveButton
          name={`${send.number} ${send.workerName}`}
          moves={movesFor(send)}
        />
      )}
    </div>
  );
  const loadingLayer = (id: string, title: string, index: number) => (
    <WorkPage id={id} title={title} onBack={() => closeLayers(index)}>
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
      ) : mastersLoaded && !activeCompanyId ? (
        <ScreenNotice tone="info">
          Choose a company before opening job work.
        </ScreenNotice>
      ) : (
        <p role="status">Loading current job work…</p>
      )}
    </WorkPage>
  );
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
          {loadingLayer("job-send-details", "Send details", index)}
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
                    setData(null);
                    setTick((value) => value + 1);
                  }}
                >
                  Refresh
                </Button>
              }
            >
              This send's balance is unavailable. Refresh to view its details.
            </ScreenNotice>
          </WorkPage>
        </div>
      );
    return (
      <div key={key} {...layerProps}>
        <JobWorkDetails
          key={`${send.id}-${balance.revision}`}
          send={send}
          balance={balance}
          onRefresh={() => {
            setData(null);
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
            description="Issue a challan and track yarn sent from your factory."
            titleRef={registerTitleRef}
            action={
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Refresh job work"
                  onClick={() => {
                    setData(null);
                    setTick((value) => value + 1);
                  }}
                >
                  <RefreshCw aria-hidden />
                </Button>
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
            <>
              <MetricStrip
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
                          new Set(pending.map((send) => send.workerId)).size,
                        )
                      : undefined,
                  },
                ]}
              />
              <RegisterCard>
                {!data ? (
                  <div role="status" aria-label="Loading job work">
                    <RegisterToolbarSkeleton />
                    {[0, 1, 2].map((i) => (
                      <div className="p-5" key={i}>
                        <Skeleton className="h-10 w-full" />
                      </div>
                    ))}
                  </div>
                ) : (
                  <>
                    <RegisterToolbar
                      title="Send-outs"
                      count={filtered.length}
                      total={data.sends.length}
                      search={search}
                      onSearchChange={setSearch}
                      searchLabel="Search job work"
                      placeholder="Search worker, challan, lot, owner or color…"
                      sort={sort}
                      sortOptions={SORT_OPTIONS}
                      onSortChange={setSort}
                      filters={chips}
                      onClearFilters={() =>
                        setFilters({ workerId: "", status: "all" })
                      }
                      onClearAll={clear}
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
                    <RegisterViewControl value={view} onChange={setView} />
                    {!data.sends.length ? (
                      <div className="job-empty">
                        <Truck
                          className="size-8 text-muted-foreground"
                          aria-hidden
                        />
                        <h2 className="font-heading text-lg font-semibold">
                          No send-outs yet
                        </h2>
                        <p>
                          Send yarn from a raw receipt to start tracking job
                          work.
                        </p>
                        {!data.stock.length && (
                          <Button
                            variant="outline"
                            render={<Link to="/raw-material" />}
                          >
                            Record raw material
                          </Button>
                        )}
                      </div>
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
                                ? [{ id: "unknown", label: "Balance unknown" }]
                                : []),
                            ]}
                            records={reveal.rows}
                            counts={{
                              open: filtered.filter((send) => isOpen(send))
                                .length,
                              closed: filtered.filter(
                                (send) =>
                                  balances[send.id]?.quantities.closed === true,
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
                            recordName={(send) =>
                              `${send.number} ${send.workerName}`
                            }
                            movesFor={movesFor}
                            renderCard={(send) => (
                              <>
                                <p className="font-medium">{send.workerName}</p>
                                <p className="text-sm text-muted-foreground">
                                  {send.number} · {fmtDay(send.date)}
                                </p>
                                <p className="text-sm">
                                  {send.lotNo ?? "No lot"} ·{" "}
                                  {send.denier ?? "No denier"}
                                </p>
                                <p className="text-sm text-muted-foreground">
                                  {send.ownerName} · {fmtKg(send.netKg)} kg sent
                                </p>
                                <p className="text-sm">
                                  {pendingKg(send) === null
                                    ? "Pending kg unknown"
                                    : `${fmtKg(pendingKg(send) ?? 0)} kg pending`}
                                </p>
                                {status(send)}
                                {actions(send, false)}
                              </>
                            )}
                          />
                        ) : !phone ? (
                          <div className="job-wide">
                            <RegisterTable label="Job-work send-outs">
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
                                    <th>Lot / owner</th>
                                    <SortableHeading
                                      column="date"
                                      sort={sort}
                                      onSortChange={setSort}
                                    >
                                      Sent
                                    </SortableHeading>
                                    <th className="numeric">Sent kg</th>
                                    <SortableHeading
                                      column="pendingKg"
                                      sort={sort}
                                      onSortChange={setSort}
                                      numeric
                                    >
                                      Pending kg
                                    </SortableHeading>
                                    <th>
                                      <span className="sr-only">Actions</span>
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
                                            <p className="font-medium">
                                              {send.workerName}
                                            </p>
                                            <p className="text-xs text-muted-foreground">
                                              {send.number}
                                            </p>
                                            {status(send)}
                                          </td>
                                          <td>
                                            <p>
                                              {send.lotNo ?? "No lot"} ·{" "}
                                              {send.denier ?? "No denier"}
                                            </p>
                                            <p className="text-xs text-muted-foreground">
                                              {send.ownerName}
                                            </p>
                                          </td>
                                          <td>{fmtDay(send.date)}</td>
                                          <td className="numeric">
                                            {fmtKg(send.netKg)}
                                          </td>
                                          <td className="numeric font-medium">
                                            {pendingKg(send) === null
                                              ? "Unknown"
                                              : fmtKg(pendingKg(send) ?? 0)}
                                          </td>
                                          <td>{actions(send)}</td>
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
                          </div>
                        ) : (
                          <div
                            className="job-phone register-virtual-list"
                            style={{ height: cardsWindow.getTotalSize() }}
                          >
                            {cardsItems.map((virtualRow) => {
                              const send = reveal.rows[virtualRow.index];
                              return (
                                <article
                                  className="receipt-card"
                                  key={send.id}
                                  data-index={virtualRow.index}
                                  ref={cardsWindow.measureElement}
                                  style={{
                                    transform: `translateY(${virtualRow.start}px)`,
                                  }}
                                >
                                  <div className="flex flex-wrap justify-between gap-2">
                                    <h2 className="min-w-0 font-medium wrap-anywhere">
                                      {send.workerName}
                                    </h2>
                                    <span className="text-sm tabular-nums">
                                      {pendingKg(send) === null
                                        ? "Pending kg unknown"
                                        : `${fmtKg(pendingKg(send) ?? 0)} kg pending`}
                                    </span>
                                  </div>
                                  <p className="text-sm text-muted-foreground">
                                    {send.number} · {fmtDay(send.date)}
                                  </p>
                                  <p className="text-sm">
                                    {send.lotNo ?? "No lot"} ·{" "}
                                    {send.denier ?? "No denier"}
                                  </p>
                                  <p className="text-sm text-muted-foreground">
                                    {send.ownerName} · {fmtKg(send.netKg)} kg
                                    sent
                                  </p>
                                  {status(send)}
                                  {actions(send)}
                                </article>
                              );
                            })}
                          </div>
                        )}
                      </>
                    )}
                    {filtered.length > 0 && (
                      <RegisterRevealEnd
                        shown={reveal.shown}
                        total={reveal.total}
                        allShown={reveal.allShown}
                        sentinelRef={reveal.sentinelRef}
                      />
                    )}
                  </>
                )}
              </RegisterCard>
            </>
          )}
        </PageLayout>
      </div>
      {layers.map(renderLayer)}
    </>
  );
}
