/**
 * Home: the board showing what needs doing now across three columns (Not sent,
 * With job worker, Ready to deliver). Shared search, filters and sort act on
 * all three columns together.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { House, Lock, Plus } from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import type { RegisterSort } from "@kataria-syntex/app-core/registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastError } from "@kataria-syntex/app-core/toast";
import { ACCESS_AREAS, canView } from "@kataria-syntex/shared/access";
import type {
  OrderRowItem,
  OrderRowSortKey,
} from "@kataria-syntex/shared/job-work-flow";
import { fetchOrder } from "@/lib/business-api";
import {
  homeLaneQuery,
  invalidateFlowQueries,
  type HomeLaneFilters,
} from "@/lib/job-work-flow-queries";
import { masterListQuery } from "@/lib/masters-api";
import { keepRowsWhen, registerAccountKey } from "@/lib/query";
import { useMasters } from "@/store/masters";
import { newChallanHref } from "@/ui/lib/challan-handoff";
import { loadingRows } from "@/ui/lib/loaded-shape";
import { ORDER_ROW_NOUN } from "@/ui/lib/register-nouns";
import { useAccess, useIsManager } from "@/ui/hooks/use-access";
import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useRestartState } from "@/ui/hooks/use-restart-state";
import { HomeGreeting } from "@/ui/components/home-greeting";
import {
  homeLaneKey,
  useBoardThreeColumns,
  type HomeLaneId,
} from "@/ui/components/flow-skeletons";
import { useMarkReturned } from "@/ui/components/job-lots/return-sheet";
import { sectionsFor } from "@/ui/components/nav-config";
import {
  OrderReturnSheetHost,
  findOpenLotIdsForOrders,
} from "@/ui/components/order-board/lazy-return-sheet";
import {
  groupRowsByJobWorker,
  orderRowHeadline,
  type WorkerSendGroup,
} from "@/ui/components/order-board/order-row-helpers";
import {
  buildOrderRowActions,
  type OrderRowAllowed,
} from "@/ui/components/order-board/order-row-menu";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { PagePrimaryAction } from "@/ui/components/page-primary-action";
import {
  ProcessOverview,
  type HomeLaneData,
} from "@/ui/components/process-overview";
import { RegisterCard } from "@/ui/components/register-card";
import {
  RegisterFilterField,
  RegisterToolbar,
  type RegisterSortOption,
  CompanyNeeded,
} from "@/ui/components/register-controls";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { SectionChips } from "@/ui/components/register-sections";
import { LoadErrorNotice } from "@/ui/components/ui/load-error-notice";
import { useOrderStatus } from "@/ui/hooks/use-order-status";
import type { OrderStatus } from "@kataria-syntex/shared/orders-core";

const BOARD_SORT_OPTIONS: RegisterSortOption<OrderRowSortKey>[] = [
  { label: "Date: oldest first", sort: { key: "date", direction: "asc" } },
  { label: "Date: newest first", sort: { key: "date", direction: "desc" } },
  { label: "Party: A to Z", sort: { key: "party", direction: "asc" } },
  { label: "Party: Z to A", sort: { key: "party", direction: "desc" } },
];

function parseLaneParam(value: string | null): HomeLaneId | null {
  return value === "to_send" || value === "at_worker" || value === "ready"
    ? value
    : null;
}

/** Home without Orders: one button for each page the person may open. */
function PageShortcuts() {
  const user = useAuth((state) => state.user);
  const pages = sectionsFor(user)
    .flatMap((section) => section.items)
    .filter((item) => item.to !== "/");
  return (
    <RegisterCard>
      <Empty className="register-empty">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <House aria-hidden />
          </EmptyMedia>
          <EmptyTitle>Your pages</EmptyTitle>
        </EmptyHeader>
        <EmptyContent>
          <div className="flex flex-wrap justify-center gap-(--space-2)">
            {pages.map((item) => (
              <Button
                key={item.to}
                nativeButton={false}
                render={<Link to={item.to} />}
                variant="outline"
              >
                <item.icon aria-hidden />
                {item.label}
              </Button>
            ))}
          </div>
        </EmptyContent>
      </Empty>
    </RegisterCard>
  );
}

const LANES: Record<
  HomeLaneId,
  {
    title: string;
    total: "toSendCount" | "atWorkerCount" | "readyCount";
    empty: string;
    failed: string;
  }
> = {
  to_send: {
    title: "Not sent",
    total: "toSendCount",
    empty: "Nothing waiting to send.",
    failed: "Could not load orders to send.",
  },
  at_worker: {
    title: "With job worker",
    total: "atWorkerCount",
    empty: "Nothing with a job worker.",
    failed: "Could not load orders with a job worker.",
  },
  ready: {
    title: "Ready to deliver",
    total: "readyCount",
    empty: "Nothing ready to deliver.",
    failed: "Could not load orders ready to deliver.",
  },
};

/** One column of the board, read for the filters all three share. */
function useHomeLane(
  id: HomeLaneId,
  account: string | null,
  companyId: string,
  filters: HomeLaneFilters,
  enabled: boolean,
  canAct: boolean,
): HomeLaneData {
  const query = useInfiniteQuery({
    ...homeLaneQuery(account, companyId, id, filters),
    enabled,
    placeholderData: keepRowsWhen(
      ([dataset, owner, firm, kind, criteria]) =>
        dataset === "orders" &&
        owner === account &&
        firm === companyId &&
        kind === "rows" &&
        typeof criteria === "object" &&
        criteria !== null &&
        (criteria as { needs?: string }).needs === id,
    ),
  });
  const { data, error, isPending, hasNextPage, isFetchingNextPage } = query;
  const { isFetchNextPageError, fetchNextPage, refetch } = query;
  return useMemo(() => {
    const { title, total, empty, failed } = LANES[id];
    const rows = new Map(
      data?.pages.flatMap((page) => page.rows).map((row) => [row.id, row]),
    );
    return {
      id,
      title,
      canAct,
      count: data?.pages[0]?.summary?.[total] ?? 0,
      rows: [...rows.values()],
      loading: isPending,
      // A next page that fails keeps the cards and says so at their end.
      error:
        error && !isFetchNextPageError ? friendlyError(error, failed) : null,
      onRetry: () => void refetch(),
      emptyText: empty,
      hasNextPage,
      isFetchingNextPage,
      fetchNextPageError: isFetchNextPageError ? error : null,
      onLoadMore: fetchNextPage,
    };
  }, [
    id,
    canAct,
    data,
    error,
    isPending,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    fetchNextPage,
    refetch,
  ]);
}

export function HomePage() {
  const user = useAuth((state) => state.user);
  const accountKey = registerAccountKey(user);
  const companyId = useMasters((state) => state.activeCompanyId);
  const companiesLoaded = useMasters((state) => state.companiesLoaded);
  const parties = useMasters((state) => state.parties);
  const qualities = useMasters((state) => state.qualities);
  const navigate = useNavigate();
  const phone = useFormFactor();
  const threeColumns = useBoardThreeColumns();

  const orders = useAccess("orders");
  const jobWork = useAccess("job_work");
  const challans = useAccess("challans");
  const masters = useAccess("masters");
  const manager = useIsManager();
  const noAccess = useAuth(
    ({ user: me }) =>
      me !== null && !ACCESS_AREAS.some((area) => canView(me, area)),
  );

  const colorQuery = useQuery({
    ...masterListQuery(accountKey, "color"),
    enabled: Boolean(accountKey && orders.view),
  });
  const colors = useMemo(
    () => colorQuery.data?.records ?? [],
    [colorQuery.data],
  );

  const [searchParams] = useSearchParams();
  const laneParam = searchParams.get("lane");
  const urlLane = parseLaneParam(laneParam);
  const [savedLane, setSavedLane] = useRestartState<HomeLaneId>(
    "/:lane",
    urlLane ?? "to_send",
  );
  const [activeLaneParam, setActiveLaneParam] = useState(laneParam);
  const [overrideLane, setOverrideLane] = useState<HomeLaneId | null>(null);
  if (laneParam !== activeLaneParam) {
    setActiveLaneParam(laneParam);
    setOverrideLane(urlLane);
    if (urlLane) setSavedLane(urlLane);
  }
  const activeLane = overrideLane ?? savedLane;
  const setActiveLane = useCallback(
    (next: HomeLaneId) => {
      setOverrideLane(null);
      setSavedLane(next);
    },
    [setSavedLane],
  );

  const [search, setSearch] = useRestartState("/:search", "");
  const query = useDebouncedValue(search).trim();
  const [party, setParty] = useRestartState("/:party", "");
  const [worker, setWorker] = useRestartState("/:worker", "");
  const [denier, setDenier] = useRestartState("/:denier", "");
  const [color, setColor] = useRestartState("/:color", "");
  const [sort, setSort] = useRestartState<RegisterSort<OrderRowSortKey>>(
    "/:order-by",
    BOARD_SORT_OPTIONS[0].sort,
  );

  const [masterError, setMasterError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [returningRowId, setReturningRowId] = useState<string | null>(null);
  const [returnOrderIds, setReturnOrderIds] = useState<string[] | null>(null);
  const [workerQueue, setWorkerQueue] = useState<{
    missingWorker: OrderRowItem[];
    groups: WorkerSendGroup[];
  } | null>(null);

  const [selectionCompany, setSelectionCompany] = useState(companyId ?? "");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [phoneSelectMode, setPhoneSelectMode] = useState(false);
  if (selectionCompany !== (companyId ?? "")) {
    setSelectionCompany(companyId ?? "");
    setSelectedIds(new Set());
    setPhoneSelectMode(false);
  }
  const lastClicked = useRef<{ laneId: HomeLaneId; index: number } | null>(
    null,
  );

  const quickReturn = useMarkReturned(companyId ?? "");

  useEffect(() => {
    let live = true;
    setMasterError(null);
    void useMasters
      .getState()
      .load()
      .catch((failure: unknown) => {
        if (live) {
          setMasterError(
            friendlyError(failure, "Could not load your companies."),
          );
        }
      });
    return () => {
      live = false;
    };
  }, [user?.id, tick]);

  const boardFilters = useMemo(
    () => ({
      party: party || undefined,
      worker: worker || undefined,
      denier: denier || undefined,
      color: color || undefined,
      q: query || undefined,
      sort: sort.key,
      direction: sort.direction,
    }),
    [party, worker, denier, color, query, sort],
  );
  const criteriaKey = JSON.stringify([companyId ?? "", boardFilters]);
  const hasFilterCriteria = Boolean(
    party || worker || denier || color || query,
  );

  // Every column is a list of orders with its count, which belong to
  // Orders. Each column's button needs Edit where that work happens.
  const enabled = Boolean(
    orders.view && user?.id && companyId && companiesLoaded,
  );
  const activeCompany = companyId ?? "";

  const toSend = useHomeLane(
    "to_send",
    accountKey,
    activeCompany,
    boardFilters,
    enabled,
    jobWork.edit,
  );
  const atWorker = useHomeLane(
    "at_worker",
    accountKey,
    activeCompany,
    boardFilters,
    enabled,
    jobWork.edit,
  );
  const ready = useHomeLane(
    "ready",
    accountKey,
    activeCompany,
    boardFilters,
    enabled,
    challans.edit,
  );
  const lanes = useMemo(
    () => [toSend, atWorker, ready],
    [toSend, atWorker, ready],
  );

  // A part-sent order stands in two columns and counts once.
  const selectedRows = useMemo(
    () => [
      ...new Map(
        lanes
          .flatMap((lane) => lane.rows)
          .filter((row) => selectedIds.has(row.id))
          .map((row) => [row.id, row]),
      ).values(),
    ],
    [lanes, selectedIds],
  );

  const selectionActive = phone
    ? phoneSelectMode || selectedIds.size > 0
    : selectedIds.size > 0;

  const allowed = useMemo<OrderRowAllowed>(
    () => ({
      send: jobWork.edit,
      returns: jobWork.edit,
      deliver: challans.edit,
      edit: orders.edit,
    }),
    [jobWork.edit, challans.edit, orders.edit],
  );
  const selectable = allowed.send || allowed.returns || allowed.deliver;

  const refresh = useCallback(() => {
    if (!companyId) return;
    void invalidateFlowQueries(companyId);
  }, [companyId]);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
    setPhoneSelectMode(false);
    lastClicked.current = null;
  }, []);

  const clearFilters = useCallback(() => {
    setParty("");
    setWorker("");
    setDenier("");
    setColor("");
  }, [setParty, setWorker, setDenier, setColor]);

  const clearAll = useCallback(() => {
    setSearch("");
    clearFilters();
  }, [setSearch, clearFilters]);

  const { markReturned, isPending: returning } = quickReturn;
  const markRowsReturned = useCallback(
    async (rows: readonly OrderRowItem[]) => {
      if (!companyId || !rows.length || returningRowId || returning) return;
      setReturningRowId(rows[0].id);
      try {
        const lotIds = await findOpenLotIdsForOrders(
          companyId,
          rows.map((row) => row.id),
        );
        if (!lotIds.length) {
          toastError(
            rows.length === 1
              ? "No open lot for this order"
              : "No open lots for these orders",
          );
          refresh();
          return;
        }
        await markReturned(lotIds, {
          label: rows.length === 1 ? orderRowHeadline(rows[0]) : undefined,
          onReturned: clearSelection,
        });
      } catch (cause) {
        toastError("Could not mark returned", friendlyError(cause));
      } finally {
        setReturningRowId(null);
      }
    },
    [
      clearSelection,
      companyId,
      markReturned,
      refresh,
      returning,
      returningRowId,
    ],
  );

  const handleSendRows = useCallback(
    (targetRows: readonly OrderRowItem[]) => {
      if (targetRows.length === 0) return;
      const { missingWorker, groups } = groupRowsByJobWorker(targetRows);
      if (missingWorker.length > 0 || groups.length > 1) {
        setWorkerQueue({ missingWorker, groups });
        return;
      }
      navigate(
        newChallanHref("job_work", { rowIds: targetRows.map((row) => row.id) }),
      );
    },
    [navigate],
  );

  const handleDeliverRows = useCallback(
    (targetRows: readonly OrderRowItem[]) => {
      if (targetRows.length === 0) return;
      navigate(
        newChallanHref("delivery", { rowIds: targetRows.map((row) => row.id) }),
      );
    },
    [navigate],
  );

  const orderStatus = useOrderStatus({ onChanged: refresh, onFailed: refresh });
  const changeStatus = orderStatus.change;
  // A card holds no revision, so the order is read before it is changed.
  const changeRowStatus = useCallback(
    async (row: OrderRowItem, status: OrderStatus) => {
      if (!companyId) return;
      try {
        changeStatus(await fetchOrder(companyId, row.id), status);
      } catch (cause) {
        toastError(friendlyError(cause, "Could not update the order."));
      }
    },
    [changeStatus, companyId],
  );

  const onOpenOrder = useCallback(
    (orderId: string) => {
      navigate(`/orders?task=detail:${encodeURIComponent(orderId)}`);
    },
    [navigate],
  );

  const onEditOrder = useCallback(
    (orderId: string) => {
      navigate(`/orders?task=edit:${encodeURIComponent(orderId)}`);
    },
    [navigate],
  );

  const actionHandlers = useMemo(
    () => ({
      onSend: (row: OrderRowItem) => handleSendRows([row]),
      onMarkReturned: (row: OrderRowItem) => void markRowsReturned([row]),
      onReturnWithCount: (row: OrderRowItem) => setReturnOrderIds([row.id]),
      onDeliver: (row: OrderRowItem) => handleDeliverRows([row]),
      onOpenOrder,
      onEditOrder,
      onStatus: (row: OrderRowItem, status: OrderStatus) =>
        void changeRowStatus(row, status),
    }),
    [
      changeRowStatus,
      handleSendRows,
      handleDeliverRows,
      markRowsReturned,
      onOpenOrder,
      onEditOrder,
    ],
  );

  const actionsFor = useCallback(
    (row: OrderRowItem) => buildOrderRowActions(row, actionHandlers, allowed),
    [actionHandlers, allowed],
  );

  const handleToggleSelect = useCallback(
    (
      laneId: HomeLaneId,
      row: OrderRowItem,
      index: number,
      shiftKey: boolean,
    ) => {
      const list = lanes.find((lane) => lane.id === laneId)?.rows ?? [];
      setSelectedIds((prev) => {
        const next = new Set(prev);
        const last =
          lastClicked.current?.laneId === laneId
            ? lastClicked.current.index
            : null;
        if (shiftKey && last !== null) {
          const start = Math.min(last, index);
          const end = Math.max(last, index);
          for (let i = start; i <= end; i++) {
            const target = list[i];
            if (target) next.add(target.id);
          }
        } else {
          if (next.has(row.id)) next.delete(row.id);
          else next.add(row.id);
        }
        return next;
      });
      lastClicked.current = { laneId, index };
    },
    [lanes],
  );

  const handleLongPressSelect = useCallback(
    (laneId: HomeLaneId, row: OrderRowItem, index: number) => {
      setPhoneSelectMode(true);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.add(row.id);
        return next;
      });
      lastClicked.current = { laneId, index };
    },
    [],
  );

  const partyOptions = useMemo(
    () => [
      { value: "", label: "All parties" },
      ...parties.map(({ id, name }) => ({ value: id, label: name })),
    ],
    [parties],
  );
  const workerOptions = useMemo(
    () => [
      { value: "", label: "All job workers" },
      ...parties.map(({ id, name }) => ({ value: id, label: name })),
    ],
    [parties],
  );
  const denierOptions = useMemo(
    () => [
      { value: "", label: "All deniers" },
      ...qualities.map(({ name }) => ({ value: name, label: name })),
    ],
    [qualities],
  );
  const colorOptions = useMemo(
    () => [
      { value: "", label: "All colors" },
      ...colors.map(({ id, name }) => ({ value: id, label: name })),
    ],
    [colors],
  );

  const activeFilters = useMemo(() => {
    const named = (list: readonly { id: string; name: string }[], id: string) =>
      list.find((item) => item.id === id)?.name ?? id;
    return [
      {
        label: "Party",
        value: party && named(parties, party),
        clear: setParty,
      },
      {
        label: "Job worker",
        value: worker && named(parties, worker),
        clear: setWorker,
      },
      { label: "Denier", value: denier, clear: setDenier },
      { label: "Color", value: color && named(colors, color), clear: setColor },
    ]
      .filter(({ value }) => value)
      .map(({ label, value, clear }) => ({
        key: label,
        label: `${label}: ${value}`,
        onRemove: () => clear(""),
      }));
  }, [
    party,
    parties,
    worker,
    denier,
    color,
    colors,
    setParty,
    setWorker,
    setDenier,
    setColor,
  ]);

  const anyLoading = lanes.some((lane) => lane.loading);
  const anyError = lanes.some((lane) => Boolean(lane.error));
  const allLoaded = lanes.every((lane) => !lane.loading);
  const totalCount = lanes.reduce((sum, lane) => sum + lane.count, 0);
  const activeLaneData =
    lanes.find((lane) => lane.id === activeLane) ?? lanes[0];
  const activeLaneRows = activeLaneData.rows;
  // While a filter stands, the line still says how many orders it picks from.
  const scope = `${accountKey ?? ""}|${activeCompany}`;
  const [unfiltered, setUnfiltered] = useState<{
    scope: string;
    counts: readonly number[];
  } | null>(null);
  const laneCounts = lanes.map((lane) => lane.count);
  if (
    allLoaded &&
    !anyError &&
    !hasFilterCriteria &&
    (unfiltered?.scope !== scope ||
      laneCounts.some((count, index) => count !== unfiltered.counts[index]))
  )
    setUnfiltered({ scope, counts: laneCounts });
  const unfilteredCounts =
    unfiltered?.scope === scope ? unfiltered.counts : undefined;

  const showBoard = !noAccess && orders.view && Boolean(companyId);

  const selectButton =
    selectable &&
    phone &&
    (allLoaded
      ? activeLaneRows.length > 0
      : !anyError && loadingRows(homeLaneKey(activeLane), 3, 5) > 0) ? (
      <Button
        type="button"
        size="sm"
        variant={phoneSelectMode ? "default" : "outline"}
        disabled={!allLoaded}
        onClick={() => {
          if (phoneSelectMode) {
            clearSelection();
          } else {
            setPhoneSelectMode(true);
          }
        }}
      >
        {phoneSelectMode ? "Done" : "Select"}
      </Button>
    ) : null;

  const laneChips = !threeColumns ? (
    <SectionChips
      label="Board columns"
      value={activeLane}
      onChange={setActiveLane}
      chips={lanes.map(({ id, title, loading, error, count }) => ({
        id,
        label: title,
        count: loading || error ? undefined : count,
      }))}
    />
  ) : undefined;

  return (
    <>
      <div className="work-page-host">
        <PageLayout
          width="wide"
          className={showBoard ? "home-board-layout" : undefined}
        >
          <PageHeader
            title="Home"
            action={
              !companyId &&
              !noAccess &&
              manager && (
                <PagePrimaryAction
                  onClick={() =>
                    navigate("/masters?list=company&task=new&select=1")
                  }
                  icon={<Plus aria-hidden />}
                  label="Add company"
                />
              )
            }
          />
          <HomeGreeting />
          {masterError && (
            <LoadErrorNotice
              message={masterError}
              busy={false}
              onRetry={() => setTick((value) => value + 1)}
            />
          )}
          {noAccess ? (
            <RegisterCard>
              <Empty className="register-empty">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Lock aria-hidden />
                  </EmptyMedia>
                  <EmptyTitle>Welcome, {user?.name}</EmptyTitle>
                  <EmptyDescription>
                    An admin needs to give you access. Ask them, then your pages
                    appear here.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            </RegisterCard>
          ) : !companyId ? (
            <CompanyNeeded />
          ) : !orders.view ? (
            <PageShortcuts />
          ) : (
            <>
              <RegisterToolbar
                loading={anyLoading}
                error={anyError && !allLoaded}
                title="Home"
                rememberShape={false}
                hideCount={threeColumns}
                count={
                  threeColumns
                    ? allLoaded
                      ? totalCount
                      : undefined
                    : !activeLaneData.loading && !activeLaneData.error
                      ? activeLaneData.count
                      : undefined
                }
                total={
                  !threeColumns
                    ? hasFilterCriteria
                      ? unfilteredCounts?.[lanes.indexOf(activeLaneData)]
                      : activeLaneData.count
                    : allLoaded
                      ? totalCount
                      : undefined
                }
                noun={ORDER_ROW_NOUN}
                search={search}
                onSearchChange={setSearch}
                searchLabel="Search orders"
                placeholder="Search party, order, denier, color"
                sort={sort}
                sortOptions={BOARD_SORT_OPTIONS}
                onSortChange={setSort}
                filters={activeFilters}
                onClearFilters={clearFilters}
                onClearAll={clearAll}
                lead={laneChips}
                countEnd={selectButton}
              >
                <RegisterFilterField
                  label="Party"
                  value={party}
                  options={partyOptions}
                  onChange={setParty}
                />
                <RegisterFilterField
                  label="Job worker"
                  value={worker}
                  options={workerOptions}
                  onChange={setWorker}
                />
                <RegisterFilterField
                  label="Denier"
                  value={denier}
                  options={denierOptions}
                  onChange={setDenier}
                />
                <RegisterFilterField
                  label="Color"
                  value={color}
                  options={colorOptions}
                  onChange={setColor}
                />
              </RegisterToolbar>
              <ProcessOverview
                lanes={lanes}
                activeLane={activeLane}
                threeColumns={threeColumns}
                phone={phone}
                criteriaKey={criteriaKey}
                hasFilterCriteria={hasFilterCriteria}
                onClearAll={clearAll}
                allowed={allowed}
                selectable={selectable}
                selectedIds={selectedIds}
                selectedRows={selectedRows}
                selectionActive={selectionActive}
                start={{
                  addParty: masters.edit,
                  addDenier: masters.edit,
                  makeOrder: orders.edit,
                }}
                returningRowId={returningRowId}
                actionsFor={actionsFor}
                onMarkReturnedRow={(row) => void markRowsReturned([row])}
                onMarkReturnedRows={(rows) => void markRowsReturned(rows)}
                onSendRows={handleSendRows}
                onDeliverRows={handleDeliverRows}
                onToggleSelect={handleToggleSelect}
                onLongPressSelect={handleLongPressSelect}
                onClearSelection={clearSelection}
              />
            </>
          )}
        </PageLayout>
      </div>
      {quickReturn.sheet}
      {companyId && returnOrderIds && (
        <OrderReturnSheetHost
          companyId={companyId}
          orderIds={returnOrderIds}
          onClose={() => setReturnOrderIds(null)}
          onReturned={() => {
            setReturnOrderIds(null);
            clearSelection();
          }}
        />
      )}
      <Dialog
        open={workerQueue !== null}
        onOpenChange={(next) => {
          if (!next) setWorkerQueue(null);
        }}
      >
        <DialogContent className="ui-compact-dialog">
          <DialogHeader>
            <DialogTitle>
              {workerQueue?.missingWorker.length
                ? "Assign job workers first"
                : `Send in ${workerQueue?.groups.length ?? 0} challans`}
            </DialogTitle>
            <DialogDescription>
              {workerQueue?.missingWorker.length
                ? allowed.edit
                  ? "Some ticked rows do not have a job worker yet. Edit those orders to pick a job worker, then send them together."
                  : "Some ticked rows do not have a job worker yet. Someone who can edit orders needs to pick one first."
                : "One Job Work Challan opens per job worker."}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            {workerQueue?.missingWorker.map((row) => (
              <div
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-(--radius-control) border border-border bg-card px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="text-(length:--text-body) font-medium">
                    {orderRowHeadline(row)}
                  </p>
                  <p className="text-(length:--text-meta) text-muted-foreground">
                    {row.partyName} · {row.orderNo}
                  </p>
                </div>
                {allowed.edit && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setWorkerQueue(null);
                      onEditOrder(row.id);
                    }}
                  >
                    Edit order
                  </Button>
                )}
              </div>
            ))}
            {workerQueue?.groups.map((group, idx) => (
              <div
                key={group.workerId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-(--radius-control) border border-border bg-card px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="text-(length:--text-body) font-medium">
                    {idx + 1} of {workerQueue.groups.length}: {group.workerName}
                  </p>
                  <p className="text-(length:--text-meta) text-muted-foreground">
                    {group.rows.length}{" "}
                    {group.rows.length === 1 ? "row" : "rows"}
                  </p>
                </div>
                <Button
                  size="sm"
                  onClick={() => {
                    setWorkerQueue(null);
                    navigate(
                      newChallanHref("job_work", {
                        rowIds: group.rows.map((r) => r.id),
                      }),
                    );
                  }}
                >
                  Open challan {idx + 1}
                </Button>
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setWorkerQueue(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {orderStatus.dialog}
    </>
  );
}
