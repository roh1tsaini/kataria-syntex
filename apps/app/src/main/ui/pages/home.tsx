/**
 * Home: the board showing what needs doing now across three columns (Not sent,
 * With job worker, Ready to deliver). Shared search, filters and sort act on
 * all three columns together.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Building2, House, Lock, Plus } from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { listJobWorkLots } from "@kataria-syntex/app-core/job-work-flow";
import type { RegisterSort } from "@kataria-syntex/app-core/registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastError, toastSuccess } from "@kataria-syntex/app-core/toast";
import { ACCESS_AREAS, canView } from "@kataria-syntex/shared/access";
import type {
  OrderRowItem,
  OrderRowSortKey,
} from "@kataria-syntex/shared/job-work-flow";
import { changeOrderStatus, fetchOrder } from "@/lib/business-api";
import {
  homeLaneQuery,
  invalidateFlowQueries,
} from "@/lib/job-work-flow-queries";
import { masterListQuery } from "@/lib/masters-api";
import { appQueryClient, keepRowsWhen, registerAccountKey } from "@/lib/query";
import { useMasters } from "@/store/masters";
import { newChallanHref } from "@/ui/lib/challan-handoff";
import { loadingRows } from "@/ui/lib/loaded-shape";
import { ORDER_ROW_NOUN } from "@/ui/lib/register-nouns";
import { useAccess, useIsManager } from "@/ui/hooks/use-access";
import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useRestartState } from "@/ui/hooks/use-restart-state";
import { useSectionChipsScroll } from "@/ui/hooks/use-section-chips-scroll";
import { useConfirm } from "@/ui/components/confirm-dialog";
import {
  HOME_LANES,
  HomeLaneChipsSkeleton,
  HomeLanesSkeleton,
  homeLaneKey,
  useBoardThreeColumns,
  type HomeLaneId,
} from "@/ui/components/flow-skeletons";
import { useMarkReturned } from "@/ui/components/job-lots/return-sheet";
import { sectionsFor } from "@/ui/components/nav-config";
import {
  OrderReturnSheetHost,
  findOpenLotIdsForLines,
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
  ChipCount,
  PendingRegisterToolbar,
} from "@/ui/components/register-chrome";
import {
  RegisterFilterField,
  RegisterToolbar,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { toast } from "@/ui/components/toast";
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

const BOARD_SORT_OPTIONS: RegisterSortOption<OrderRowSortKey>[] = [
  {
    label: "Due date: earliest first",
    sort: { key: "due", direction: "asc" },
  },
  {
    label: "Due date: latest first",
    sort: { key: "due", direction: "desc" },
  },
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

export function HomePage() {
  const user = useAuth((state) => state.user);
  const accountKey = registerAccountKey(user);
  const companyId = useMasters((state) => state.activeCompanyId);
  const companies = useMasters((state) => state.companies);
  const companiesLoaded = useMasters((state) => state.companiesLoaded);
  const parties = useMasters((state) => state.parties);
  const qualities = useMasters((state) => state.qualities);
  const navigate = useNavigate();
  const phone = useFormFactor();
  const threeColumns = useBoardThreeColumns();
  const { confirm, dialog } = useConfirm();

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
    "/:sort",
    BOARD_SORT_OPTIONS[0].sort,
  );

  const [masterError, setMasterError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [returningRowId, setReturningRowId] = useState<string | null>(null);
  const [rowBusy, setRowBusy] = useState(false);
  const [returnLineIds, setReturnLineIds] = useState<string[] | null>(null);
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

  // Every column is a list of order rows with its count, which belong to
  // Orders. Each column's button needs Edit where that work happens.
  const enabled = Boolean(
    orders.view && user?.id && companyId && companiesLoaded,
  );
  const activeCompany = companyId ?? "";

  const toSendQuery = useInfiniteQuery({
    ...homeLaneQuery(accountKey, activeCompany, "to_send", boardFilters),
    enabled,
    placeholderData: keepRowsWhen(
      ([dataset, owner, firm, kind, queryCriteria]) =>
        dataset === "orders" &&
        owner === accountKey &&
        firm === activeCompany &&
        kind === "rows" &&
        typeof queryCriteria === "object" &&
        queryCriteria !== null &&
        (queryCriteria as { needs?: string }).needs === "to_send",
    ),
  });
  const atWorkerQuery = useInfiniteQuery({
    ...homeLaneQuery(accountKey, activeCompany, "at_worker", boardFilters),
    enabled,
    placeholderData: keepRowsWhen(
      ([dataset, owner, firm, kind, queryCriteria]) =>
        dataset === "orders" &&
        owner === accountKey &&
        firm === activeCompany &&
        kind === "rows" &&
        typeof queryCriteria === "object" &&
        queryCriteria !== null &&
        (queryCriteria as { needs?: string }).needs === "at_worker",
    ),
  });
  const readyQuery = useInfiniteQuery({
    ...homeLaneQuery(accountKey, activeCompany, "ready", boardFilters),
    enabled,
    placeholderData: keepRowsWhen(
      ([dataset, owner, firm, kind, queryCriteria]) =>
        dataset === "orders" &&
        owner === accountKey &&
        firm === activeCompany &&
        kind === "rows" &&
        typeof queryCriteria === "object" &&
        queryCriteria !== null &&
        (queryCriteria as { needs?: string }).needs === "ready",
    ),
  });

  const rowsOf = (
    data: { pages: readonly { rows: readonly OrderRowItem[] }[] } | undefined,
  ): OrderRowItem[] => {
    if (!data) return [];
    const seen = new Set<string>();
    const out: OrderRowItem[] = [];
    for (const page of data.pages) {
      for (const row of page.rows) {
        if (seen.has(row.id)) continue;
        seen.add(row.id);
        out.push(row);
      }
    }
    return out;
  };

  const toSendRows = useMemo(
    () => rowsOf(toSendQuery.data),
    [toSendQuery.data],
  );
  const atWorkerRows = useMemo(
    () => rowsOf(atWorkerQuery.data),
    [atWorkerQuery.data],
  );
  const readyRows = useMemo(() => rowsOf(readyQuery.data), [readyQuery.data]);

  const rowsByLane = useMemo(
    () => ({
      to_send: toSendRows,
      at_worker: atWorkerRows,
      ready: readyRows,
    }),
    [toSendRows, atWorkerRows, readyRows],
  );

  // Deduplicate selected rows so a part-sent row shown in two columns counts once.
  const selectedRows = useMemo(() => {
    if (selectedIds.size === 0) return [];
    const map = new Map<string, OrderRowItem>();
    for (const list of [toSendRows, atWorkerRows, readyRows]) {
      for (const row of list) {
        if (selectedIds.has(row.id) && !map.has(row.id)) {
          map.set(row.id, row);
        }
      }
    }
    return [...map.values()];
  }, [selectedIds, toSendRows, atWorkerRows, readyRows]);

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

  const handleMarkReturnedRow = useCallback(
    async (row: OrderRowItem) => {
      if (!companyId || returningRowId) return;
      setReturningRowId(row.id);
      try {
        const res = await listJobWorkLots({
          company: companyId,
          orderLine: row.id,
          state: "out",
          unassigned: false,
        });
        const lotIds = res.lots
          .filter((lot) => lot.state !== "returned")
          .map((lot) => lot.id);
        if (!lotIds.length) {
          navigate("/job-work");
          return;
        }
        await quickReturn.markReturned(lotIds, {
          label:
            lotIds.length === 1 && res.lots[0]?.lotNo
              ? `Lot ${res.lots[0].lotNo}`
              : undefined,
          onReturned: () => {
            clearSelection();
            refresh();
          },
        });
      } catch (error) {
        toast.error("Could not mark returned", {
          description: friendlyError(error),
        });
      } finally {
        setReturningRowId(null);
      }
    },
    [companyId, returningRowId, navigate, quickReturn, clearSelection, refresh],
  );

  const handleMarkReturnedLineIds = useCallback(
    async (lineIds: readonly string[], label?: string) => {
      if (!companyId || lineIds.length === 0 || quickReturn.isPending) return;
      try {
        const lotIds = await findOpenLotIdsForLines(companyId, lineIds);
        if (lotIds.length === 0) {
          toastError("No open lots found for those rows.");
          return;
        }
        await quickReturn.markReturned(lotIds, {
          label,
          onReturned: () => {
            clearSelection();
            refresh();
          },
        });
      } catch (cause) {
        toastError(friendlyError(cause, "Could not mark returned."));
      }
    },
    [companyId, quickReturn, clearSelection, refresh],
  );

  const handleMarkReturnedRows = useCallback(
    (targetRows: readonly OrderRowItem[]) => {
      if (targetRows.length === 0) return;
      const label =
        targetRows.length === 1 ? orderRowHeadline(targetRows[0]) : undefined;
      void handleMarkReturnedLineIds(
        targetRows.map((row) => row.id),
        label,
      );
    },
    [handleMarkReturnedLineIds],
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

  const applyLineStatus = useCallback(
    async (
      row: OrderRowItem,
      nextStatus: "open" | "completed" | "cancelled",
      successMessage: string,
    ) => {
      if (!companyId || rowBusy) return;
      setRowBusy(true);
      try {
        const latest = await fetchOrder(companyId, row.orderId);
        await changeOrderStatus(companyId, row.orderId, {
          target: "line",
          lineId: row.id,
          status: nextStatus,
          reason: null,
          revision: latest.revision,
        });
        toastSuccess(successMessage);
        refresh();
      } catch (cause) {
        toastError(friendlyError(cause, "Could not update order row."));
        refresh();
      } finally {
        setRowBusy(false);
      }
    },
    [companyId, rowBusy, refresh],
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
      onMarkReturned: (row: OrderRowItem) => void handleMarkReturnedRow(row),
      onReturnWithCount: (row: OrderRowItem) => setReturnLineIds([row.id]),
      onDeliver: (row: OrderRowItem) => handleDeliverRows([row]),
      onOpenOrder,
      onEditOrder,
      onFinishRow: (row: OrderRowItem) =>
        void applyLineStatus(
          row,
          "completed",
          `${orderRowHeadline(row)} finished.`,
        ),
      onReopenRow: (row: OrderRowItem) =>
        void applyLineStatus(row, "open", `${orderRowHeadline(row)} reopened.`),
      onCancelRow: (row: OrderRowItem) => {
        void confirm({
          title: `Cancel ${orderRowHeadline(row)}?`,
          description: `This row from ${row.partyName} (${row.orderNo}) will stop counting as ordered or pending. You can reopen it later.`,
          confirmLabel: "Cancel row",
          destructive: true,
          onConfirm: () =>
            applyLineStatus(
              row,
              "cancelled",
              `${orderRowHeadline(row)} cancelled.`,
            ),
        });
      },
    }),
    [
      handleSendRows,
      handleMarkReturnedRow,
      handleDeliverRows,
      onOpenOrder,
      onEditOrder,
      applyLineStatus,
      confirm,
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
      const list = rowsByLane[laneId];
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
    [rowsByLane],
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

  const lanes = useMemo<readonly HomeLaneData[]>(
    () => [
      {
        canAct: jobWork.edit,
        id: "to_send",
        title: "Not sent",
        count: toSendQuery.data?.pages[0]?.summary.toSendCount ?? 0,
        rows: toSendRows,
        loading: toSendQuery.isPending && !toSendQuery.data,
        error: toSendQuery.isError
          ? friendlyError(toSendQuery.error, "Could not load rows to send.")
          : null,
        onRetry: () => void toSendQuery.refetch(),
        emptyText: "Nothing waiting to send.",
        hasNextPage: toSendQuery.hasNextPage,
        isFetchingNextPage: toSendQuery.isFetchingNextPage,
        fetchNextPageError: toSendQuery.isFetchNextPageError
          ? (toSendQuery.error as Error)
          : null,
        onLoadMore: () => void toSendQuery.fetchNextPage(),
      },
      {
        canAct: jobWork.edit,
        id: "at_worker",
        title: "With job worker",
        count: atWorkerQuery.data?.pages[0]?.summary.atWorkerCount ?? 0,
        rows: atWorkerRows,
        loading: atWorkerQuery.isPending && !atWorkerQuery.data,
        error: atWorkerQuery.isError
          ? friendlyError(
              atWorkerQuery.error,
              "Could not load rows with job worker.",
            )
          : null,
        onRetry: () => void atWorkerQuery.refetch(),
        emptyText: "Nothing with job worker.",
        hasNextPage: atWorkerQuery.hasNextPage,
        isFetchingNextPage: atWorkerQuery.isFetchingNextPage,
        fetchNextPageError: atWorkerQuery.isFetchNextPageError
          ? (atWorkerQuery.error as Error)
          : null,
        onLoadMore: () => void atWorkerQuery.fetchNextPage(),
      },
      {
        canAct: challans.edit,
        id: "ready",
        title: "Ready to deliver",
        count: readyQuery.data?.pages[0]?.summary.readyCount ?? 0,
        rows: readyRows,
        loading: readyQuery.isPending && !readyQuery.data,
        error: readyQuery.isError
          ? friendlyError(
              readyQuery.error,
              "Could not load rows ready to deliver.",
            )
          : null,
        onRetry: () => void readyQuery.refetch(),
        emptyText: "Nothing ready to deliver.",
        hasNextPage: readyQuery.hasNextPage,
        isFetchingNextPage: readyQuery.isFetchingNextPage,
        fetchNextPageError: readyQuery.isFetchNextPageError
          ? (readyQuery.error as Error)
          : null,
        onLoadMore: () => void readyQuery.fetchNextPage(),
      },
    ],
    [
      toSendQuery,
      atWorkerQuery,
      readyQuery,
      toSendRows,
      atWorkerRows,
      readyRows,
      jobWork.edit,
      challans.edit,
    ],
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

  const activeFilters = useMemo(
    () => [
      ...(party
        ? [
            {
              key: "party",
              label: `Party: ${parties.find((p) => p.id === party)?.name ?? party}`,
              onRemove: () => setParty(""),
            },
          ]
        : []),
      ...(worker
        ? [
            {
              key: "worker",
              label: `Job worker: ${parties.find((p) => p.id === worker)?.name ?? worker}`,
              onRemove: () => setWorker(""),
            },
          ]
        : []),
      ...(denier
        ? [
            {
              key: "denier",
              label: `Denier: ${denier}`,
              onRemove: () => setDenier(""),
            },
          ]
        : []),
      ...(color
        ? [
            {
              key: "color",
              label: `Color: ${colors.find((c) => c.id === color)?.name ?? color}`,
              onRemove: () => setColor(""),
            },
          ]
        : []),
    ],
    [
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
    ],
  );

  const activeLaneUnfilteredTotal = (() => {
    if (threeColumns || !hasFilterCriteria || !accountKey || !activeCompany) {
      return undefined;
    }
    const cached = appQueryClient.getQueriesData<{
      pages?: readonly {
        summary: {
          toSendCount: number;
          atWorkerCount: number;
          readyCount: number;
        };
      }[];
    }>({ queryKey: ["orders", accountKey, activeCompany, "rows"] });
    for (const [key, data] of cached) {
      const qc = key[4] as
        | {
            needs?: string;
            party?: string;
            worker?: string;
            denier?: string;
            color?: string;
            q?: string;
          }
        | undefined;
      if (
        qc &&
        qc.needs === activeLane &&
        !qc.party &&
        !qc.worker &&
        !qc.denier &&
        !qc.color &&
        !qc.q
      ) {
        const s = data?.pages?.[0]?.summary;
        if (s) {
          return activeLane === "to_send"
            ? s.toSendCount
            : activeLane === "at_worker"
              ? s.atWorkerCount
              : s.readyCount;
        }
      }
    }
    return undefined;
  })();

  const noCompany = companiesLoaded && companies.length === 0;
  const anyLoading = lanes.some((lane) => lane.loading);
  const anyError = lanes.some((lane) => Boolean(lane.error));
  const allLoaded = lanes.every((lane) => !lane.loading);
  const totalCount = lanes.reduce((sum, lane) => sum + lane.count, 0);
  const activeLaneData =
    lanes.find((lane) => lane.id === activeLane) ?? lanes[0];
  const activeLaneRows = activeLaneData.rows;
  const chipsRef = useSectionChipsScroll(activeLane);

  const showBoard =
    !noAccess && !noCompany && orders.view && Boolean(companyId);
  const showPendingBoard =
    !noAccess && !noCompany && orders.view && !companyId && !companiesLoaded;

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
    <div
      ref={chipsRef}
      className="section-chips register-section-chips"
      role="group"
      aria-label="Board columns"
    >
      {HOME_LANES.map((def) => {
        const lane = lanes.find((item) => item.id === def.id);
        const count =
          lane && !lane.loading && !lane.error ? lane.count : undefined;
        return (
          <button
            key={def.id}
            type="button"
            className="section-chip"
            aria-pressed={activeLane === def.id}
            onClick={() => setActiveLane(def.id)}
          >
            <span>{def.title}</span>
            <ChipCount value={count} />
          </button>
        );
      })}
    </div>
  ) : undefined;

  return (
    <>
      <div className="work-page-host">
        <PageLayout
          width="wide"
          className={
            showBoard || showPendingBoard ? "home-board-layout" : undefined
          }
        >
          <PageHeader
            title="Home"
            action={
              noCompany &&
              manager && (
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
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setTick((value) => value + 1)}
                >
                  Try again
                </Button>
              }
            >
              {masterError}
            </ScreenNotice>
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
          ) : noCompany ? (
            <RegisterCard>
              <Empty className="register-empty">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Building2 aria-hidden />
                  </EmptyMedia>
                  <EmptyTitle>
                    {manager ? "Add a company first" : "No company yet"}
                  </EmptyTitle>
                  {!manager && (
                    <EmptyDescription>
                      An admin needs to add a company.
                    </EmptyDescription>
                  )}
                </EmptyHeader>
              </Empty>
            </RegisterCard>
          ) : !orders.view ? (
            <PageShortcuts />
          ) : !companyId ? (
            companiesLoaded ? (
              <ScreenNotice tone="info">Choose a company first.</ScreenNotice>
            ) : (
              <>
                <PendingRegisterToolbar
                  title="Home"
                  srOnlyTitle
                  searchLabel="Search order rows"
                  placeholder="Search party, order, denier, color"
                  sortLabel="Due date: earliest first"
                  sortChars={"Due date: earliest first".length}
                  hideCount={threeColumns}
                  lead={
                    !threeColumns ? (
                      <HomeLaneChipsSkeleton active={activeLane} />
                    ) : undefined
                  }
                  countEnd={
                    phone &&
                    selectable &&
                    loadingRows(homeLaneKey(activeLane), 3, 5) > 0 ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled
                      >
                        Select
                      </Button>
                    ) : undefined
                  }
                />
                <HomeLanesSkeleton
                  canAct={{
                    to_send: jobWork.edit,
                    at_worker: jobWork.edit,
                    ready: challans.edit,
                  }}
                  selectable={selectable}
                  activeLane={activeLane}
                  threeColumns={threeColumns}
                  start={{
                    addParty: masters.edit,
                    addDenier: masters.edit,
                    makeOrder: orders.edit,
                  }}
                />
              </>
            )
          ) : (
            <>
              <RegisterToolbar
                loading={anyLoading}
                error={anyError && !allLoaded}
                srOnlyTitle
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
                      ? activeLaneUnfilteredTotal
                      : activeLaneData.count
                    : allLoaded
                      ? totalCount
                      : undefined
                }
                noun={ORDER_ROW_NOUN}
                search={search}
                onSearchChange={setSearch}
                searchLabel="Search order rows"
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
                onMarkReturnedRow={(row) => void handleMarkReturnedRow(row)}
                onMarkReturnedRows={handleMarkReturnedRows}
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
      {companyId && returnLineIds && (
        <OrderReturnSheetHost
          companyId={companyId}
          orderLineIds={returnLineIds}
          onClose={() => setReturnLineIds(null)}
          onReturned={() => {
            setReturnLineIds(null);
            clearSelection();
            refresh();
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
                      onEditOrder(row.orderId);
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
      {dialog}
    </>
  );
}
