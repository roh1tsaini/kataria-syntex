import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { useLiveSearchParams } from "@/ui/hooks/use-live-search-params";
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Building2, Plus } from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import { fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import type {
  ChallanRecord,
  PackingRecord,
} from "@kataria-syntex/shared/packing-challan";
import {
  overviewInitialQuery,
  overviewKeys,
  overviewLaneInfiniteQuery,
  toOverviewLaneSeed,
} from "@/lib/overview-queries";
import { lazyRoute } from "@/lib/lazy-route";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import { useMasters } from "@/store/masters";
import { MetricStrip } from "@/ui/components/metric-strip";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { PagePrimaryAction } from "@/ui/components/page-primary-action";
import { ProcessOverview } from "@/ui/components/process-overview";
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
import { reestablishSaveTrap } from "@/ui/lib/save-guard";
import {
  OVERLAY_SHEET_PARAM,
  createOverlaySheet,
  useOverlaySheet,
} from "@/ui/lib/work-layers";

const OrderStatusSheet = lazyRoute(() =>
  import("@/ui/components/order-status-sheet").then((module) => ({
    default: module.OrderStatusSheet,
  })),
);

/** The order status sheet deep-links as `?sheet=order_status:<id>`. */
const statusSheets = createOverlaySheet<{ id: string }>(
  (part) => {
    const match = /^order_status:(.+)$/.exec(part);
    if (!match) return null;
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
  const scope = `${user?.id ?? ""}:${companyId ?? ""}:${user?.role ?? ""}:${user?.permissionVersion ?? ""}:${user?.workRole?.id ?? ""}:${user?.workRole?.version ?? ""}`;
  const ordersAllowed =
    canWork(user, "orders.view") || canWork(user, "orders.manage");
  const jobWorkAllowed =
    canWork(user, "job_work.manage") || canWork(user, "stock.view");
  const packingAllowed =
    canWork(user, "stock.view") || canWork(user, "packing.manage");
  const challansAllowed =
    canWork(user, "stock.view") || canWork(user, "challans.manage");
  const canManageOrders = canWork(user, "orders.manage");
  const [masterError, setMasterError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [search, setSearch] = useState("");
  const deferredSearch = useDebouncedValue(search).trim();
  const [params, setParams] = useLiveSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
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
  // The status sheet floats over Home and keeps the board and list visible, so
  // it never hides the page it belongs to.
  const statusSheet = useMemo(
    () => statusSheets.parse(params.get(OVERLAY_SHEET_PARAM)),
    [params],
  );
  const [statusOrder, setStatusOrder] = useState<OrderRecord | null>(null);
  const { openSheet, closeSheet } = useOverlaySheet(
    statusSheets,
    setTaskParams,
  );
  const previousScope = useRef<string | null>(null);
  useEffect(() => {
    const nextScope = user?.id && companyId ? scope : null;
    if (previousScope.current === nextScope) return;
    const hadScope = previousScope.current !== null;
    previousScope.current = nextScope;
    if (!hadScope) return;
    setSearch("");
    setStatusOrder(null);
    // One update closes the previous scope's floating sheet, so it never
    // survives a company or account switch.
    setTaskParams((current) => statusSheets.withSheet(current, null), {
      replace: true,
    });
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
  const jobWorkLane = useInfiniteQuery({
    ...overviewLaneInfiniteQuery(
      accountKey,
      companyId,
      "job_work",
      deferredSearch,
    ),
    enabled: false,
    placeholderData: (previous, query) =>
      query?.queryKey[2] === companyId ? previous : undefined,
  });
  const packingLane = useInfiniteQuery({
    ...overviewLaneInfiniteQuery(
      accountKey,
      companyId,
      "packing",
      deferredSearch,
    ),
    enabled: false,
    placeholderData: (previous, query) =>
      query?.queryKey[2] === companyId ? previous : undefined,
  });
  const challansLane = useInfiniteQuery({
    ...overviewLaneInfiniteQuery(
      accountKey,
      companyId,
      "challans",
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
  const jobWorkPages = useMemo(() => {
    if (jobWorkLane.data?.pages.length) return jobWorkLane.data.pages;
    const seed = overview ? toOverviewLaneSeed("job_work", overview) : null;
    return seed ? [seed] : [];
  }, [jobWorkLane.data?.pages, overview]);
  const packingPages = useMemo(() => {
    if (packingLane.data?.pages.length) return packingLane.data.pages;
    const seed = overview ? toOverviewLaneSeed("packing", overview) : null;
    return seed ? [seed] : [];
  }, [packingLane.data?.pages, overview]);
  const challansPages = useMemo(() => {
    if (challansLane.data?.pages.length) return challansLane.data.pages;
    const seed = overview ? toOverviewLaneSeed("challans", overview) : null;
    return seed ? [seed] : [];
  }, [challansLane.data?.pages, overview]);

  const orderItems = useMemo(
    () => ordersPages.flatMap((page) => page.orders?.items ?? []),
    [ordersPages],
  );
  const jobWorkItems = useMemo(
    () => jobWorkPages.flatMap((page) => page.job_work?.records ?? []),
    [jobWorkPages],
  );
  const packingItems = useMemo<PackingRecord[]>(
    () => packingPages.flatMap((page) => page.packing?.records ?? []),
    [packingPages],
  );
  const challanItems = useMemo<ChallanRecord[]>(
    () => challansPages.flatMap((page) => page.challans?.records ?? []),
    [challansPages],
  );

  const company = companies.find((item) => item.id === companyId);
  const noCompany = loaded && companies.length === 0;
  const canAddCompany = noCompany && canWork(user, "masters.manage");

  // One notice per topic: a role that misses one source reads one line group,
  // and a bad load offers one Try again instead of one per failure.
  const deniedSources = [
    ...(ordersAllowed ? [] : ["Orders are unavailable with your access."]),
    ...(jobWorkAllowed ? [] : ["Job work is unavailable with your access."]),
    ...(packingAllowed ? [] : ["Packing is unavailable with your access."]),
    ...(challansAllowed ? [] : ["Challans are unavailable with your access."]),
  ];
  // A role covering no source at all reads the overview's own empty state
  // instead, so the same fact never appears twice on one screen.
  const accessNotes =
    !ordersAllowed && !jobWorkAllowed && !packingAllowed && !challansAllowed
      ? []
      : deniedSources;
  const overviewErrors = overviewError ? [overviewError] : [];

  const refresh = useCallback(() => {
    setTick((value) => value + 1);
    void appQueryClient.invalidateQueries({
      queryKey: overviewKeys.scoped(accountKey, companyId),
    });
  }, [accountKey, companyId]);

  // The lane results change identity on every render, so the loaders read
  // the latest lanes through a ref and keep one stable identity: the
  // auto-load observers key off the loader and must not recreate (and
  // re-fire) on every Home render.
  const laneControllers = [
    ...(ordersAllowed ? [ordersLane] : []),
    ...(jobWorkAllowed ? [jobWorkLane] : []),
    ...(packingAllowed ? [packingLane] : []),
    ...(challansAllowed ? [challansLane] : []),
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
    (jobWorkAllowed
      ? (jobWorkPages.at(-1)?.count ?? overview?.summary.jobWorkCount ?? 0)
      : 0) +
    (packingAllowed
      ? (packingPages.at(-1)?.count ?? overview?.summary.packingCount ?? 0)
      : 0) +
    (challansAllowed
      ? (challansPages.at(-1)?.count ?? overview?.summary.challansCount ?? 0)
      : 0);
  const shownCount =
    (ordersAllowed ? orderItems.length : 0) +
    (jobWorkAllowed ? jobWorkItems.length : 0) +
    (packingAllowed ? packingItems.length : 0) +
    (challansAllowed ? challanItems.length : 0);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const revealStart = (
    <RegisterServerStart
      active={
        hasPreviousPage && !initialQuery.isPlaceholderData && shownCount > 0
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
      active={hasNextPage && !initialQuery.isPlaceholderData}
      loading={isFetchingNextPage}
      error={fetchNextError}
      load={loadNext}
      shown={shownCount}
      total={totalMatching}
    />
  );
  const overviewCounts = useMemo(
    () => ({
      ...(ordersAllowed && overview?.summary.ordersCount !== null
        ? {
            orders:
              ordersPages.at(-1)?.count ?? overview?.summary.ordersCount ?? 0,
          }
        : {}),
      ...(jobWorkAllowed && overview?.summary.jobWorkCount !== null
        ? {
            job_work:
              jobWorkPages.at(-1)?.count ?? overview?.summary.jobWorkCount ?? 0,
          }
        : {}),
      ...(packingAllowed && overview?.summary.packingCount !== null
        ? {
            packing:
              packingPages.at(-1)?.count ?? overview?.summary.packingCount ?? 0,
          }
        : {}),
      ...(challansAllowed && overview?.summary.challansCount !== null
        ? {
            challans:
              challansPages.at(-1)?.count ??
              overview?.summary.challansCount ??
              0,
          }
        : {}),
    }),
    [
      ordersAllowed,
      jobWorkAllowed,
      packingAllowed,
      challansAllowed,
      overview?.summary.ordersCount,
      overview?.summary.jobWorkCount,
      overview?.summary.packingCount,
      overview?.summary.challansCount,
      ordersPages,
      jobWorkPages,
      packingPages,
      challansPages,
    ],
  );
  const summaryMetrics = useMemo(() => {
    const summary = overview?.summary;
    const overdue = summary?.jobWorkOverdueCount ?? 0;
    return [
      ...(ordersAllowed && summary?.ordersCount !== null
        ? [
            {
              label: "Active orders",
              singular: "Active order",
              value: summary ? fmtInt(summary.ordersCount ?? 0) : undefined,
            },
          ]
        : []),
      ...(jobWorkAllowed && summary?.jobWorkCount !== null
        ? [
            {
              label: "With job workers",
              singular: "Job work send",
              value: summary ? fmtInt(summary.jobWorkCount ?? 0) : undefined,
              detail: summary
                ? [
                    `${fmtKg(summary.jobWorkPendingKg ?? 0)} kg pending`,
                    overdue > 0 ? `${fmtInt(overdue)} overdue` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : undefined,
            },
          ]
        : []),
      ...(packingAllowed && summary?.packingAvailableBoxesCount !== null
        ? [
            {
              label: "Available packed stock",
              singular: "Available packed box",
              value: summary
                ? fmtInt(summary.packingAvailableBoxesCount ?? 0)
                : undefined,
              unit: summary
                ? summary.packingAvailableBoxesCount === 1
                  ? "box"
                  : "boxes"
                : undefined,
              detail: summary
                ? `${fmtKg(summary.packingAvailableNetKg ?? 0)} kg packed stock`
                : undefined,
            },
          ]
        : []),
      ...(challansAllowed && summary?.challansCount !== null
        ? [
            {
              label: "Challans",
              singular: "Challan",
              value: summary ? fmtInt(summary.challansCount ?? 0) : undefined,
              detail: summary
                ? `${fmtKg(summary.challansNetKg ?? 0)} kg on challans`
                : undefined,
            },
          ]
        : []),
    ];
  }, [
    overview?.summary,
    ordersAllowed,
    jobWorkAllowed,
    packingAllowed,
    challansAllowed,
  ]);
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
  const openTask = useCallback((to: string) => navigate(to), [navigate]);
  return (
    <>
      <div className="work-page-host">
        <PageLayout width="wide">
          <PageHeader
            title="Home"
            action={
              canAddCompany && (
                <PagePrimaryAction
                  onClick={() =>
                    navigate("/masters?list=company&task=form&select=1")
                  }
                  icon={<Plus aria-hidden />}
                  label="Add company"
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
                    Add your company to start recording orders, packing and
                    challans.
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
              {summaryMetrics.length > 0 && (
                <MetricStrip
                  className="register-summary home-summary"
                  label="Company process summary"
                  caption={company ? company.name : undefined}
                  pending={initialQuery.isPlaceholderData}
                  reserveNotes
                  metrics={summaryMetrics}
                />
              )}
              <ProcessOverview
                loading={initialQuery.isPending && !overview}
                ordersLoading={ordersAllowed && !overview && !overviewError}
                jobWorkLoading={jobWorkAllowed && !overview && !overviewError}
                packingLoading={packingAllowed && !overview && !overviewError}
                challansLoading={challansAllowed && !overview && !overviewError}
                orders={orderItems}
                jobWork={jobWorkItems}
                packing={packingItems}
                challans={challanItems}
                ordersAllowed={ordersAllowed}
                jobWorkAllowed={jobWorkAllowed}
                packingAllowed={packingAllowed}
                challansAllowed={challansAllowed}
                ordersReady={Boolean(overview?.orders)}
                jobWorkReady={Boolean(overview?.job_work)}
                packingReady={Boolean(overview?.packing)}
                challansReady={Boolean(overview?.challans)}
                canManageOrders={canManageOrders}
                counts={overviewCounts}
                totalCount={totalMatching}
                search={search}
                criteriaKey={deferredSearch}
                onSearch={setSearch}
                view={view}
                onView={setView}
                onOrderStatus={openOrderStatus}
                onOpenTask={openTask}
                moreActive={hasNextPage}
                sentinelRef={sentinelRef}
                revealStart={revealStart}
                revealEnd={revealEnd}
              />
            </>
          )}
        </PageLayout>
      </div>
      {statusSheet && (
        <Suspense fallback={null}>
          <OrderStatusSheet
            companyId={companyId}
            orderId={statusSheet.id}
            initialOrder={
              statusOrder?.id === statusSheet.id ? statusOrder : null
            }
            onClose={closeOrderStatus}
            onChanged={() => {
              refresh();
              closeOrderStatus();
            }}
          />
        </Suspense>
      )}
    </>
  );
}
