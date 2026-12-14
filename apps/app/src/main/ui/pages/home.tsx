import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { useLiveSearchParams } from "@/ui/hooks/use-live-search-params";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Building2, Plus } from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import { fmtKg } from "@kataria-syntex/shared/format";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import type { RawEntry } from "@kataria-syntex/shared/business";
import type { RawStockSummary } from "@kataria-syntex/shared/raw-stock";
import type { WorkerArrivalPage } from "@kataria-syntex/shared/worker-arrival";
import type { WorkerSendBalanceRecord } from "@kataria-syntex/shared/worker-send-balance";
import {
  overviewInitialQuery,
  overviewKeys,
  overviewLaneInfiniteQuery,
  toOverviewLaneSeed,
} from "@/lib/overview-queries";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import { useMasters } from "@/store/masters";
import { MetricStrip } from "@/ui/components/metric-strip";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { OrderStatusSheet } from "@/ui/components/order-status-sheet";
import { ProcessOverview } from "@/ui/components/process-overview";
import {
  ProcessOverviewTask,
  type OverviewTask,
} from "@/ui/components/process-overview-task";
import { RegisterCard } from "@/ui/components/register-card";
import { useRegisterView } from "@/ui/components/register-board";
import {
  RegisterServerEnd,
  RegisterServerStart,
} from "@/ui/components/register-server-end";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Button } from "@/ui/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { PagePrimaryAction } from "@/ui/components/page-primary-action";
import { ThinCreateDialog } from "@/ui/components/ui/picker";
import { reestablishSaveTrap } from "@/ui/lib/save-guard";
import {
  OVERLAY_SHEET_PARAM,
  WORK_LAYER_PARAM,
  createOverlaySheet,
  createWorkLayers,
  isWorkLayerId,
  useOverlaySheet,
  useWorkLayerMemory,
  useWorkLayers,
} from "@/ui/lib/work-layers";
import { fmtInt } from "@kataria-syntex/shared/format";

/**
 * Full-screen page layers replace Home. A floating sheet such as the order
 * status island lives in `?sheet=` instead, so it never counts as a layer.
 */
const overviewLayers = createWorkLayers<OverviewTask>(
  (part) => {
    const match = /^(check|send|receive|review|match):(.+)$/.exec(part);
    if (!match || !isWorkLayerId(match[2])) return null;
    return { kind: match[1] as OverviewTask["kind"], id: match[2] };
  },
  (layer) => `${layer.kind}:${layer.id}`,
);

/** Home reads no master rows in its overview, so every render shares one list. */
const EMPTY_MASTERS: MasterRecord[] = [];

/** The order status sheet deep-links as `?sheet=order_status:<id>`. */
const statusSheets = createOverlaySheet<{ id: string }>(
  (part) => {
    const match = /^order_status:(.+)$/.exec(part);
    if (!match || !isWorkLayerId(match[1])) return null;
    return { id: match[1] };
  },
  (sheet) => `order_status:${sheet.id}`,
);

export function HomePage() {
  const user = useAuth((state) => state.user);
  const accountKey = registerAccountKey(user);
  const companyId = useMasters((state) => state.activeCompanyId);
  const companies = useMasters((state) => state.companies);
  const loaded = useMasters((state) => state.loaded);
  const companiesLoaded = useMasters((state) => state.companiesLoaded);
  const addCompany = useMasters((state) => state.addCompany);
  const scope = `${user?.id ?? ""}:${companyId ?? ""}:${user?.role ?? ""}:${user?.permissionVersion ?? ""}:${user?.workRole?.id ?? ""}:${user?.workRole?.version ?? ""}`;
  const rawAllowed =
    canWork(user, "stock.view") || canWork(user, "receipts.manage");
  const jobAllowed =
    canWork(user, "stock.view") ||
    canWork(user, "job_work.manage") ||
    canWork(user, "job_work.settle");
  const ordersAllowed =
    canWork(user, "orders.view") || canWork(user, "orders.manage");
  const canManageOrders = canWork(user, "orders.manage");
  const canManageJobs = canWork(user, "job_work.manage");
  const [masterError, setMasterError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [search, setSearch] = useState("");
  const deferredSearch = useDebouncedValue(search).trim();
  const [companyOpen, setCompanyOpen] = useState(false);
  const navigate = useNavigate();
  const [params, setParams] = useLiveSearchParams();
  const location = useLocation();
  const setTaskParams = useCallback(
    (
      next: URLSearchParams | ((current: URLSearchParams) => URLSearchParams),
      options?: { replace?: boolean },
    ) =>
      setParams(next, {
        ...options,
        state: location.state,
        preventScrollReset: true,
      }),
    [setParams, location.state],
  );
  const { view, setView } = useRegisterView("board");
  const layers = useMemo(
    () => overviewLayers.parse(params.get(WORK_LAYER_PARAM)),
    [params],
  );
  // The status sheet floats over Home and keeps the board and list visible, so
  // it never hides the page it belongs to.
  const statusSheet = useMemo(
    () => statusSheets.parse(params.get(OVERLAY_SHEET_PARAM)),
    [params],
  );
  const [statusOrder, setStatusOrder] = useState<OrderRecord | null>(null);
  const { appendLayer, closeLayers } = useWorkLayers(
    overviewLayers,
    setTaskParams,
  );
  const { openSheet, closeSheet } = useOverlaySheet(
    statusSheets,
    setTaskParams,
  );
  const rootRef = useRef<HTMLDivElement>(null);
  useWorkLayerMemory(rootRef, layers.length);
  const previousScope = useRef<string | null>(null);
  useEffect(() => {
    const nextScope = user?.id && companyId ? scope : null;
    if (previousScope.current === nextScope) return;
    const hadScope = previousScope.current !== null;
    previousScope.current = nextScope;
    if (!hadScope) return;
    setSearch("");
    setStatusOrder(null);
    // One update closes the previous scope's page layers and its floating
    // sheet together, so neither survives a company or account switch.
    setTaskParams(
      (current) =>
        statusSheets.withSheet(overviewLayers.withLayers(current, []), null),
      { replace: true },
    );
    reestablishSaveTrap();
  }, [scope, companyId, user?.id, setTaskParams]);

  useEffect(() => {
    let live = true;
    setMasterError(null);
    void useMasters
      .getState()
      .load()
      .catch((failure: unknown) => {
        if (live)
          setMasterError(
            friendlyError(failure, "Could not load your companies."),
          );
      });
    return () => {
      live = false;
    };
  }, [user?.id, tick]);

  const initialQuery = useQuery({
    ...overviewInitialQuery(accountKey, companyId, deferredSearch),
    // The overview only needs the company list and its active company, not
    // the parties and qualities that load after them.
    enabled: Boolean(user?.id && companyId && companiesLoaded),
    placeholderData: (previous, query) =>
      query?.queryKey[2] === companyId ? previous : undefined,
  });

  const ordersLane = useInfiniteQuery({
    ...overviewLaneInfiniteQuery(
      accountKey,
      companyId,
      "orders",
      deferredSearch,
    ),
    enabled: false,
    placeholderData: (previous, query) =>
      query?.queryKey[2] === companyId ? previous : undefined,
  });
  const stockLane = useInfiniteQuery({
    ...overviewLaneInfiniteQuery(
      accountKey,
      companyId,
      "stock",
      deferredSearch,
    ),
    enabled: false,
    placeholderData: (previous, query) =>
      query?.queryKey[2] === companyId ? previous : undefined,
  });
  const jobLane = useInfiniteQuery({
    ...overviewLaneInfiniteQuery(accountKey, companyId, "job", deferredSearch),
    enabled: false,
    placeholderData: (previous, query) =>
      query?.queryKey[2] === companyId ? previous : undefined,
  });
  const returnsLane = useInfiniteQuery({
    ...overviewLaneInfiniteQuery(
      accountKey,
      companyId,
      "returns",
      deferredSearch,
    ),
    enabled: false,
    placeholderData: (previous, query) =>
      query?.queryKey[2] === companyId ? previous : undefined,
  });

  const overview = initialQuery.data;
  const overviewError = initialQuery.error
    ? friendlyError(initialQuery.error, "Could not load the process overview.")
    : null;

  const ordersPages = useMemo(() => {
    if (ordersLane.data?.pages.length) return ordersLane.data.pages;
    const seed = overview ? toOverviewLaneSeed("orders", overview) : null;
    return seed ? [seed] : [];
  }, [ordersLane.data?.pages, overview]);
  const stockPages = useMemo(() => {
    if (stockLane.data?.pages.length) return stockLane.data.pages;
    const seed = overview ? toOverviewLaneSeed("stock", overview) : null;
    return seed ? [seed] : [];
  }, [stockLane.data?.pages, overview]);
  const jobPages = useMemo(() => {
    if (jobLane.data?.pages.length) return jobLane.data.pages;
    const seed = overview ? toOverviewLaneSeed("job", overview) : null;
    return seed ? [seed] : [];
  }, [jobLane.data?.pages, overview]);
  const returnsPages = useMemo(() => {
    if (returnsLane.data?.pages.length) return returnsLane.data.pages;
    const seed = overview ? toOverviewLaneSeed("returns", overview) : null;
    return seed ? [seed] : [];
  }, [returnsLane.data?.pages, overview]);

  const orderItems = useMemo(
    () => ordersPages.flatMap((page) => page.orders?.items ?? []),
    [ordersPages],
  );
  const rawEntries = useMemo<RawEntry[]>(
    () => stockPages.flatMap((page) => page.raw?.entries ?? []),
    [stockPages],
  );
  const rawStock = useMemo<Record<string, RawStockSummary>>(() => {
    const merged: Record<string, RawStockSummary> = {};
    for (const page of stockPages) {
      if (page.raw) Object.assign(merged, page.raw.stock);
    }
    return merged;
  }, [stockPages]);
  const rawInvalid = useMemo(
    () =>
      Boolean(
        rawAllowed &&
        overview?.raw &&
        rawEntries.some((entry) => !rawStock[entry.id]),
      ),
    [rawAllowed, overview?.raw, rawEntries, rawStock],
  );
  const sends = useMemo(
    () => jobPages.flatMap((page) => page.job?.sends ?? []),
    [jobPages],
  );
  const balances = useMemo<Record<string, WorkerSendBalanceRecord>>(() => {
    const merged: Record<string, WorkerSendBalanceRecord> = {};
    for (const page of jobPages) {
      if (page.job) Object.assign(merged, page.job.balances);
    }
    return merged;
  }, [jobPages]);
  const arrivals = useMemo<WorkerArrivalPage["arrivals"]>(
    () => returnsPages.flatMap((page) => page.returns?.arrivals ?? []),
    [returnsPages],
  );
  const workerNames = useMemo<Record<string, string>>(() => {
    const merged: Record<string, string> = {};
    for (const page of returnsPages) {
      if (page.returns) Object.assign(merged, page.returns.workerNames);
    }
    return merged;
  }, [returnsPages]);

  const company = companies.find((item) => item.id === companyId);
  const noCompany = loaded && companies.length === 0;
  const canCreate = canWork(
    user,
    noCompany ? "masters.manage" : "receipts.manage",
  );
  const rawSummary = rawInvalid ? null : (overview?.summary.raw ?? null);

  // One notice per topic: a role that misses one source reads one line group,
  // and a bad load offers one Try again instead of one per failure.
  const deniedSources = [
    ...(ordersAllowed ? [] : ["Orders are unavailable with your access."]),
    ...(rawAllowed
      ? []
      : ["Receipts and factory stock are unavailable with your access."]),
    ...(jobAllowed
      ? []
      : ["Job work and returns are unavailable with your access."]),
  ];
  // A role covering no source at all reads the overview's own empty state
  // instead, so the same fact never appears twice on one screen.
  const accessNotes =
    !ordersAllowed && !rawAllowed && !jobAllowed ? [] : deniedSources;
  const overviewErrors = [
    ...(overviewError ? [overviewError] : []),
    ...(rawInvalid ? ["Could not load receipts and stock."] : []),
    ...((overview?.summary.missingBalances ?? 0) > 0
      ? [
          "Some worker balances are unavailable. Their pending amounts and actions remain unavailable until refreshed.",
        ]
      : []),
  ];

  const refresh = useCallback(() => {
    setTick((value) => value + 1);
    void appQueryClient.invalidateQueries({
      queryKey: overviewKeys.scoped(accountKey, companyId),
    });
    // Overview tasks save sends and arrivals whose picks the arrival form
    // reads; keep its send choices from serving the pre-save list.
    if (accountKey && companyId) {
      void appQueryClient.invalidateQueries({
        queryKey: ["worker-arrivals", accountKey, companyId, "send-choices"],
      });
    }
  }, [accountKey, companyId]);

  // The lane results change identity on every render, so the loaders read
  // the latest lanes through a ref and keep one stable identity: the
  // auto-load observers key off the loader and must not recreate (and
  // re-fire) on every Home render.
  const laneControllers = [
    ...(ordersAllowed ? [ordersLane] : []),
    ...(rawAllowed && !rawInvalid ? [stockLane] : []),
    ...(jobAllowed ? [jobLane, returnsLane] : []),
  ];
  const lanesRef = useRef(laneControllers);
  lanesRef.current = laneControllers;
  const hasNextPage = laneControllers.some((q) => q.hasNextPage);
  const isFetchingNextPage = laneControllers.some((q) => q.isFetchingNextPage);
  const fetchNextError =
    laneControllers.find((q) => q.isFetchNextPageError)?.error ?? null;
  const loadNext = useCallback(async () => {
    const lanes = lanesRef.current;
    const target =
      lanes.find((q) => q.isFetchNextPageError) ??
      lanes.find((q) => q.hasNextPage);
    if (target) await target.fetchNextPage();
  }, []);

  const hasPreviousPage = laneControllers.some((q) => q.hasPreviousPage);
  const isFetchingPreviousPage = laneControllers.some(
    (q) => q.isFetchingPreviousPage,
  );
  const fetchPreviousError =
    laneControllers.find((q) => q.isFetchPreviousPageError)?.error ?? null;
  const loadPrevious = useCallback(async () => {
    const lanes = lanesRef.current;
    const target =
      lanes.find((q) => q.isFetchPreviousPageError) ??
      lanes.find((q) => q.hasPreviousPage);
    if (target) await target.fetchPreviousPage();
  }, []);

  const totalMatching =
    (ordersAllowed
      ? (ordersPages.at(-1)?.count ?? overview?.summary.ordersCount ?? 0)
      : 0) +
    (rawAllowed && !rawInvalid
      ? (stockPages.at(-1)?.count ?? rawSummary?.actionable ?? 0)
      : 0) +
    (jobAllowed
      ? (jobPages.at(-1)?.count ?? overview?.summary.jobCount ?? 0)
      : 0) +
    (jobAllowed
      ? (returnsPages.at(-1)?.count ?? overview?.summary.returnsCount ?? 0)
      : 0);
  const shownCount =
    (ordersAllowed ? orderItems.length : 0) +
    (rawAllowed && !rawInvalid ? rawEntries.length : 0) +
    (jobAllowed ? sends.length + arrivals.length : 0);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const revealStart = (
    <RegisterServerStart
      active={
        hasPreviousPage &&
        !initialQuery.isPlaceholderData &&
        shownCount > 0 &&
        layers.length === 0
      }
      loading={isFetchingPreviousPage}
      error={fetchPreviousError}
      load={loadPrevious}
      version={shownCount}
    />
  );
  const revealEnd = (
    <RegisterServerEnd
      sentinelRef={sentinelRef}
      active={
        hasNextPage && !initialQuery.isPlaceholderData && layers.length === 0
      }
      loading={isFetchingNextPage}
      error={fetchNextError}
      load={loadNext}
      shown={shownCount}
      total={totalMatching}
    />
  );
  // Typing in the overview search re-renders this page, so the data handed to
  // the overview keeps its identity until the figures themselves change.
  const overviewRaw = useMemo(
    () =>
      rawAllowed && !rawInvalid && overview?.raw
        ? { entries: rawEntries, stock: rawStock }
        : null,
    [rawAllowed, rawInvalid, overview?.raw, rawEntries, rawStock],
  );
  const overviewCounts = useMemo(
    () => ({
      ...(ordersAllowed && overview?.summary.ordersCount !== null
        ? {
            orders:
              ordersPages.at(-1)?.count ?? overview?.summary.ordersCount ?? 0,
          }
        : {}),
      ...(rawAllowed && !rawInvalid && rawSummary
        ? { stock: stockPages.at(-1)?.count ?? rawSummary.actionable }
        : {}),
      ...(jobAllowed && overview?.summary.jobCount !== null
        ? {
            job: jobPages.at(-1)?.count ?? overview?.summary.jobCount ?? 0,
          }
        : {}),
      ...(jobAllowed && overview?.summary.returnsCount !== null
        ? {
            returns:
              returnsPages.at(-1)?.count ?? overview?.summary.returnsCount ?? 0,
          }
        : {}),
    }),
    [
      ordersAllowed,
      rawAllowed,
      rawInvalid,
      jobAllowed,
      overview?.summary.ordersCount,
      overview?.summary.jobCount,
      overview?.summary.returnsCount,
      ordersPages,
      stockPages,
      jobPages,
      returnsPages,
      rawSummary,
    ],
  );
  const rawMetrics = useMemo(
    () => [
      {
        label: rawSummary?.unweighedCount ? "Known received" : "Total received",
        value: rawSummary ? fmtKg(rawSummary.knownKg) : undefined,
        unit: "kg",
        detail: rawSummary?.unweighedCount
          ? `${rawSummary.unweighedCount} ${rawSummary.unweighedCount === 1 ? "receipt has" : "receipts have"} unknown weight.`
          : undefined,
      },
      {
        label: "Receipts",
        singular: "Receipt",
        value: rawSummary ? fmtInt(rawSummary.total) : undefined,
      },
      {
        label: "Senders",
        singular: "Sender",
        value: rawSummary ? fmtInt(rawSummary.supplierCount) : undefined,
      },
    ],
    [rawSummary],
  );
  const openOrderStatus = useCallback(
    (order: OrderRecord) => {
      setStatusOrder(order);
      openSheet({ id: order.id });
    },
    [openSheet],
  );
  const closeOrderStatus = useCallback(() => {
    setStatusOrder(null);
    closeSheet();
  }, [closeSheet]);
  const createEntry = () => {
    if (
      !canWork(
        useAuth.getState().user,
        noCompany ? "masters.manage" : "receipts.manage",
      )
    )
      return;
    if (noCompany) setCompanyOpen(true);
    else navigate("/raw-material?task=receipt.new");
  };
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
            title="Overview"
            action={
              /* The action mounts from the first frame: a wide tabbed header
                 holds nothing but the clipped heading without it, so waiting
                 for the masters load collapsed the header and then jumped it
                 back. `HomeSkeleton` draws this same action while booting, and
                 the button waits for the masters instead. */
              canCreate && (
                <PagePrimaryAction
                  disabled={!loaded}
                  onClick={createEntry}
                  icon={<Plus aria-hidden />}
                  label={noCompany ? "Add company" : "New receipt"}
                />
              )
            }
          />
          {masterError && (
            <ScreenNotice
              tone="error"
              action={
                <Button variant="outline" size="sm" onClick={refresh}>
                  Try again
                </Button>
              }
            >
              {masterError}
            </ScreenNotice>
          )}
          {noCompany ? (
            <RegisterCard>
              <Empty className="register-empty">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Building2 aria-hidden />
                  </EmptyMedia>
                  <EmptyTitle>Add a company first</EmptyTitle>
                  <EmptyDescription>
                    Add your company to start recording incoming yarn and work.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            </RegisterCard>
          ) : !companyId ? (
            loaded && (
              <ScreenNotice tone="info">
                Choose a company to see its process overview.
              </ScreenNotice>
            )
          ) : (
            <>
              {accessNotes.length > 0 && (
                <ScreenNotice tone="info">{accessNotes.join(" ")}</ScreenNotice>
              )}
              {overviewErrors.length > 0 && (
                <ScreenNotice
                  tone="error"
                  action={
                    <Button variant="outline" size="sm" onClick={refresh}>
                      Try again
                    </Button>
                  }
                >
                  {overviewErrors.join(" ")}
                </ScreenNotice>
              )}
              {rawAllowed && !rawInvalid && !overviewError && (
                <MetricStrip
                  className="register-summary"
                  label="Company raw material summary"
                  caption="Raw material receipts"
                  pending={initialQuery.isPlaceholderData}
                  reserveNotes
                  metrics={rawMetrics}
                />
              )}
              <ProcessOverview
                loading={initialQuery.isPending && !overview}
                ordersLoading={ordersAllowed && !overview && !overviewError}
                rawLoading={rawAllowed && !overview && !overviewError}
                jobLoading={jobAllowed && !overview && !overviewError}
                arrivalLoading={jobAllowed && !overview && !overviewError}
                orders={orderItems}
                ordersAllowed={ordersAllowed}
                ordersReady={Boolean(overview?.orders)}
                canManageOrders={canManageOrders}
                raw={overviewRaw}
                sends={sends}
                balances={balances}
                arrivals={arrivals}
                masters={EMPTY_MASTERS}
                workerNames={workerNames}
                rawAllowed={rawAllowed}
                jobAllowed={jobAllowed}
                rawReady={Boolean(overview?.raw) && !rawInvalid}
                rawHasReceipts={(rawSummary?.total ?? 0) > 0}
                counts={overviewCounts}
                totalCount={totalMatching}
                canCheck={canWork(user, "receipts.manage")}
                canSend={rawAllowed && canManageJobs && Boolean(overview?.job)}
                canReceive={canManageJobs && Boolean(overview?.job)}
                search={search}
                criteriaKey={deferredSearch}
                onSearch={setSearch}
                view={view}
                onView={setView}
                onTask={appendLayer}
                onOrderStatus={openOrderStatus}
                moreActive={hasNextPage}
                sentinelRef={sentinelRef}
                revealStart={revealStart}
                revealEnd={revealEnd}
              />
            </>
          )}
          <ThinCreateDialog
            open={companyOpen}
            onOpenChange={setCompanyOpen}
            title="Add company"
            onSubmit={async (name) => {
              await addCompany(name);
              setCompanyOpen(false);
            }}
          />
        </PageLayout>
      </div>
      {layers.map((layer, index) => (
        <div
          key={`${scope}:${layer.kind}:${layer.id}:${index}`}
          hidden={index !== layers.length - 1}
          inert={index !== layers.length - 1}
          className="work-page-layer"
          data-work-layer={index}
        >
          <ProcessOverviewTask
            task={layer}
            companyId={companyId}
            onBack={() => closeLayers(index)}
            onChanged={refresh}
            onSaved={() => {
              refresh();
              closeLayers(index);
            }}
          />
        </div>
      ))}
      {statusSheet && (
        <OrderStatusSheet
          companyId={companyId}
          orderId={statusSheet.id}
          initialOrder={statusOrder?.id === statusSheet.id ? statusOrder : null}
          onClose={closeOrderStatus}
          onChanged={() => {
            refresh();
            closeOrderStatus();
          }}
        />
      )}
    </>
  );
}
