import {
  memo,
  useCallback,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ClipboardList } from "lucide-react";
import type {
  OrderRowItem,
  OrderRowSortKey,
} from "@kataria-syntex/shared/job-work-flow";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import type { RegisterSort } from "@kataria-syntex/app-core/registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastError, toastSuccess } from "@kataria-syntex/app-core/toast";
import { changeOrderStatus, fetchOrder } from "@/lib/business-api";
import { masterListQuery } from "@/lib/masters-api";
import {
  invalidateFlowQueries,
  orderRowsQuery,
} from "@/lib/job-work-flow-queries";
import { useMasters } from "@/store/masters";
import { useRestartState } from "@/ui/hooks/use-restart-state";
import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { OrderRowsHeader } from "@/ui/components/order-rows/order-rows-header";
import {
  OrderRowsSkeleton,
  orderRowsListKey,
  parseOrderRowNeed,
} from "@/ui/components/order-rows/order-rows-skeleton";
import { loadingRows } from "@/ui/lib/loaded-shape";
import { useCompactDesktopList } from "@/ui/hooks/use-compact-desktop-list";
import { OPEN_ORDER_ROW_NOUN, ORDER_ROW_NOUN } from "@/ui/lib/register-nouns";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useSectionChipsScroll } from "@/ui/hooks/use-section-chips-scroll";
import { useConfirm } from "@/ui/components/confirm-dialog";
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
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import {
  RegisterFilterField,
  RegisterNoMatches,
  RegisterToolbar,
  useRegisterWindow,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
import { RegisterCard } from "@/ui/components/register-card";
import { ChipCount } from "@/ui/components/register-chrome";
import { RegisterServerEnd } from "@/ui/components/register-server-end";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { todayIso } from "@/ui/components/ui/date-field";
import { keepRowsWhen, registerAccountKey } from "@/lib/query";
import { useMarkReturned } from "@/ui/components/job-lots/return-sheet";
import { OrderRowCard, OrderRowLine } from "./order-row-card";
import { OrderRowContextMenu } from "./order-row-context-menu";
import {
  OrderReturnSheetHost,
  findOpenLotIdsForLines,
} from "./lazy-return-sheet";
import { OrderRowsSelectionBar } from "./order-rows-selection-bar";
import {
  ORDER_ROW_NEED_DEFS,
  groupRowsByJobWorker,
  orderRowHeadline,
  orderRowPrimaryAction,
  type OrderRowNeedFilter,
  type WorkerSendGroup,
} from "./order-row-helpers";
import { buildOrderRowActions, type OrderRowAllowed } from "./order-row-menu";
import { newChallanHref } from "@/ui/lib/challan-handoff";
import { useAccess } from "@/ui/hooks/use-access";
import "@/ui/styles/order-rows.css";

const ROW_SORT_OPTIONS: RegisterSortOption<OrderRowSortKey>[] = [
  { label: "Date: newest first", sort: { key: "date", direction: "desc" } },
  { label: "Date: oldest first", sort: { key: "date", direction: "asc" } },
  {
    label: "Due date: earliest first",
    sort: { key: "due", direction: "asc" },
  },
  {
    label: "Due date: latest first",
    sort: { key: "due", direction: "desc" },
  },
  { label: "Party: A to Z", sort: { key: "party", direction: "asc" } },
  { label: "Party: Z to A", sort: { key: "party", direction: "desc" } },
];

/** What each chip says when it holds nothing. */
const NEED_EMPTY: Record<OrderRowNeedFilter, string> = {
  all_open: "No open orders",
  to_send: "Nothing waiting to send",
  at_worker: "Nothing with job workers",
  ready: "Nothing ready to deliver",
  finished: "Nothing finished yet",
  cancelled: "Nothing cancelled",
};
const OrderRowsLineList = memo(function OrderRowsLineList({
  rows,
  windowKey,
  today,
  selectedIds,
  selectionActive,
  allowed,
  selectable,
  actionsFor,
  onToggleSelect,
  onOpenOrder,
  onPrimaryAction,
  onContextMenu,
  footer,
}: {
  rows: readonly OrderRowItem[];
  windowKey: string;
  today: string;
  selectedIds: ReadonlySet<string>;
  selectionActive: boolean;
  allowed: OrderRowAllowed;
  selectable: boolean;
  actionsFor: (row: OrderRowItem) => ReturnType<typeof buildOrderRowActions>;
  onToggleSelect: (row: OrderRowItem, index: number, shiftKey: boolean) => void;
  onOpenOrder: (orderId: string) => void;
  onPrimaryAction: (row: OrderRowItem) => void;
  onContextMenu: (event: MouseEvent<HTMLElement>, row: OrderRowItem) => void;
  footer: ReactNode;
}) {
  const listRef = useRef<HTMLUListElement | null>(null);
  const windowState = useRegisterWindow(rows, listRef, 72, {
    enabled: true,
    anchorIsList: true,
    windowKey,
  });
  const items = windowState.getVirtualItems();
  const totalHeight = windowState.getTotalSize();

  return (
    <div className="order-rows-list-frame" role="table" aria-label="Order rows">
      <OrderRowsHeader />
      <ul
        ref={listRef}
        className="order-rows-line-virtual-list"
        style={{ height: totalHeight }}
      >
        {items.map((virtualRow) => {
          const row = rows[virtualRow.index];
          if (!row) return null;
          return (
            <OrderRowLine
              key={row.id}
              row={row}
              index={virtualRow.index}
              today={today}
              selected={selectedIds.has(row.id)}
              selectionActive={selectionActive}
              allowed={allowed}
              selectable={selectable}
              isLast={virtualRow.index === rows.length - 1}
              start={virtualRow.start}
              measure={windowState.measureElement}
              actions={actionsFor(row)}
              onToggleSelect={onToggleSelect}
              onOpenOrder={onOpenOrder}
              onPrimaryAction={onPrimaryAction}
              onContextMenu={onContextMenu}
            />
          );
        })}
      </ul>
      {footer}
    </div>
  );
});

const OrderRowsVirtualList = memo(function OrderRowsVirtualList({
  rows,
  windowKey,
  today,
  selectedIds,
  selectionActive,
  allowed,
  selectable,
  phone,
  actionsFor,
  onToggleSelect,
  onLongPressSelect,
  onOpenOrder,
  onPrimaryAction,
  onContextMenu,
  footer,
}: {
  rows: readonly OrderRowItem[];
  windowKey: string;
  today: string;
  selectedIds: ReadonlySet<string>;
  selectionActive: boolean;
  allowed: OrderRowAllowed;
  selectable: boolean;
  phone: boolean;
  actionsFor: (row: OrderRowItem) => ReturnType<typeof buildOrderRowActions>;
  onToggleSelect: (row: OrderRowItem, index: number, shiftKey: boolean) => void;
  onLongPressSelect: (row: OrderRowItem, index: number) => void;
  onOpenOrder: (orderId: string) => void;
  onPrimaryAction: (row: OrderRowItem) => void;
  onContextMenu: (event: MouseEvent<HTMLElement>, row: OrderRowItem) => void;
  footer: ReactNode;
}) {
  const listRef = useRef<HTMLUListElement | null>(null);
  const windowState = useRegisterWindow(rows, listRef, phone ? 168 : 154, {
    enabled: true,
    anchorIsList: true,
    windowKey,
  });
  const items = windowState.getVirtualItems();
  const totalHeight = windowState.getTotalSize();

  return (
    <>
      <ul
        ref={listRef}
        className="order-rows-virtual-list"
        style={{ height: totalHeight }}
        aria-label="Order rows"
      >
        {items.map((virtualRow) => {
          const row = rows[virtualRow.index];
          if (!row) return null;
          return (
            <OrderRowCard
              key={row.id}
              row={row}
              index={virtualRow.index}
              today={today}
              selected={selectedIds.has(row.id)}
              selectionActive={selectionActive}
              allowed={allowed}
              selectable={selectable}
              phone={phone}
              isLast={virtualRow.index === rows.length - 1}
              start={virtualRow.start}
              measure={windowState.measureElement}
              actions={actionsFor(row)}
              onToggleSelect={onToggleSelect}
              onLongPressSelect={onLongPressSelect}
              onOpenOrder={onOpenOrder}
              onPrimaryAction={onPrimaryAction}
              onContextMenu={onContextMenu}
            />
          );
        })}
      </ul>
      {footer}
    </>
  );
});

export function OrderRowsView({
  companyId,
  viewControl,
  actions,
  onOpenOrder,
  onEditOrder,
  onRefreshOrders,
}: {
  companyId: string;
  viewControl: ReactNode;
  actions?: ReactNode;
  onOpenOrder: (orderId: string) => void;
  onEditOrder: (orderId: string) => void;
  onRefreshOrders: () => void;
}) {
  const navigate = useNavigate();
  const user = useAuth((s) => s.user);
  const accountId = registerAccountKey(user);
  const phone = useFormFactor();
  const compactDesktop = useCompactDesktopList();
  const parties = useMasters((s) => s.parties);
  const qualities = useMasters((s) => s.qualities);
  const colorQuery = useQuery({
    ...masterListQuery(accountId, "color"),
    enabled: Boolean(accountId),
  });
  const colors = useMemo(
    () => colorQuery.data?.records ?? [],
    [colorQuery.data],
  );
  const { confirm, dialog } = useConfirm();

  const [searchParams] = useSearchParams();
  const needParam = searchParams.get("needs");
  const urlNeed =
    needParam !== null &&
    ORDER_ROW_NEED_DEFS.some((def) => def.id === needParam)
      ? parseOrderRowNeed(needParam)
      : null;
  const [search, setSearch] = useRestartState("/orders:rows-search", "");
  const query = useDebouncedValue(search).trim();
  const [savedNeed, setSavedNeed] = useRestartState<OrderRowNeedFilter>(
    "/orders:need",
    urlNeed ?? "all_open",
  );
  // Keep the chip in sync with the address before paint and before fetching.
  const [activeNeedParam, setActiveNeedParam] = useState(needParam);
  // The address the page opened with is already the saved value's default, so
  // a chip kept over an update restart wins.
  const [overrideNeed, setOverrideNeed] = useState<OrderRowNeedFilter | null>(
    null,
  );
  if (needParam !== activeNeedParam) {
    setActiveNeedParam(needParam);
    setOverrideNeed(urlNeed);
    if (urlNeed) setSavedNeed(urlNeed);
  }
  const need = overrideNeed ?? savedNeed;
  const setNeed = useCallback(
    (next: OrderRowNeedFilter) => {
      setOverrideNeed(null);
      setSavedNeed(next);
    },
    [setSavedNeed],
  );
  const [party, setParty] = useRestartState("/orders:rows-party", "");
  const [worker, setWorker] = useRestartState("/orders:worker", "");
  const [denier, setDenier] = useRestartState("/orders:rows-denier", "");
  const [color, setColor] = useRestartState("/orders:color", "");
  const [sort, setSort] = useRestartState<RegisterSort<OrderRowSortKey>>(
    "/orders:rows-sort",
    ROW_SORT_OPTIONS[0].sort,
  );

  const selectionScopeKey = `${companyId}:${need}`;
  const [selectionScope, setSelectionScope] = useState(selectionScopeKey);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [phoneSelectMode, setPhoneSelectMode] = useState(false);
  if (selectionScope !== selectionScopeKey) {
    setSelectionScope(selectionScopeKey);
    setSelectedIds(new Set());
    setPhoneSelectMode(false);
  }
  const lastClicked = useRef<{ scope: string; index: number } | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    row: OrderRowItem;
  } | null>(null);
  const [returnLineIds, setReturnLineIds] = useState<string[] | null>(null);
  const [workerQueue, setWorkerQueue] = useState<{
    missingWorker: OrderRowItem[];
    groups: WorkerSendGroup[];
  } | null>(null);
  const [rowBusy, setRowBusy] = useState(false);
  const sentinelRef = useRef<HTMLDivElement>(null);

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

  const criteria = useMemo(
    () => ({
      company: companyId,
      needs: need === "all_open" ? undefined : need,
      party: party || undefined,
      worker: worker || undefined,
      denier: denier || undefined,
      color: color || undefined,
      q: query || undefined,
      sort: sort.key,
      direction: sort.direction,
    }),
    [companyId, need, party, worker, denier, color, query, sort],
  );
  const windowKey = JSON.stringify([accountId, criteria]);

  const register = useInfiniteQuery({
    ...orderRowsQuery(accountId, criteria),
    enabled: Boolean(accountId && companyId),
    placeholderData: keepRowsWhen(
      ([dataset, account, company, kind, queryCriteria]) =>
        dataset === "orders" &&
        account === accountId &&
        company === companyId &&
        kind === "rows" &&
        typeof queryCriteria === "object" &&
        queryCriteria !== null &&
        (queryCriteria as { needs?: string }).needs === criteria.needs,
    ),
  });

  const pages = register.data?.pages;
  const firstPage = pages?.[0];
  const rows = useMemo(
    () =>
      pages
        ? [
            ...new Map(
              pages.flatMap((page) => page.rows).map((row) => [row.id, row]),
            ).values(),
          ]
        : [],
    [pages],
  );

  const selectedRows = useMemo(
    () => rows.filter((row) => selectedIds.has(row.id)),
    [rows, selectedIds],
  );
  const selectionActive = phone
    ? phoneSelectMode || selectedIds.size > 0
    : selectedIds.size > 0;

  const hasFilterCriteria = Boolean(
    party || worker || denier || color || query,
  );
  const error =
    register.error && !register.isFetchNextPageError
      ? friendlyError(register.error)
      : null;

  const refresh = useCallback(() => {
    void invalidateFlowQueries(companyId);
    onRefreshOrders();
  }, [companyId, onRefreshOrders]);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
    setPhoneSelectMode(false);
    lastClicked.current = null;
  }, []);

  // The chosen chip is a place, not a filter, so clearing keeps it.
  const clearFilters = useCallback(() => {
    setParty("");
    setWorker("");
    setDenier("");
    setColor("");
  }, [setColor, setDenier, setParty, setWorker]);

  const clearAll = useCallback(() => {
    setSearch("");
    clearFilters();
  }, [clearFilters, setSearch]);

  const filters = useMemo(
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

  const summary = firstPage?.summary;
  const needCounts: Record<OrderRowNeedFilter, number> | null = summary
    ? {
        all_open: summary.activeCount,
        to_send: summary.toSendCount,
        at_worker: summary.atWorkerCount,
        ready: summary.readyCount,
        finished: summary.finishedCount,
        cancelled: summary.cancelledCount,
      }
    : null;

  const applyLineStatus = useCallback(
    async (
      row: OrderRowItem,
      nextStatus: "open" | "completed" | "cancelled",
      successMessage: string,
    ) => {
      if (rowBusy) return;
      setRowBusy(true);
      try {
        // Fetch latest revision right before mutating a row so concurrent edits
        // on the order never surprise the user with a stale revision error.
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
    [companyId, refresh, rowBusy],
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

  const quickReturn = useMarkReturned(companyId);
  const orders = useAccess("orders");
  const jobWork = useAccess("job_work");
  const challans = useAccess("challans");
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

  const handleMarkReturnedLineIds = useCallback(
    async (lineIds: readonly string[], label?: string) => {
      if (lineIds.length === 0 || quickReturn.isPending) return;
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
    [clearSelection, companyId, quickReturn, refresh],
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

  const handleReturnWithCount = useCallback((row: OrderRowItem) => {
    setReturnLineIds([row.id]);
  }, []);

  const handleFinishRow = useCallback(
    (row: OrderRowItem) => {
      void applyLineStatus(
        row,
        "completed",
        `${orderRowHeadline(row)} finished.`,
      );
    },
    [applyLineStatus],
  );

  const handleReopenRow = useCallback(
    (row: OrderRowItem) => {
      void applyLineStatus(row, "open", `${orderRowHeadline(row)} reopened.`);
    },
    [applyLineStatus],
  );

  const handleCancelRow = useCallback(
    (row: OrderRowItem) => {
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
    [applyLineStatus, confirm],
  );

  const actionHandlers = useMemo(
    () => ({
      onSend: (row: OrderRowItem) => handleSendRows([row]),
      onMarkReturned: (row: OrderRowItem) =>
        void handleMarkReturnedLineIds([row.id], orderRowHeadline(row)),
      onReturnWithCount: handleReturnWithCount,
      onDeliver: (row: OrderRowItem) => handleDeliverRows([row]),
      onOpenOrder,
      onEditOrder,
      onFinishRow: handleFinishRow,
      onReopenRow: handleReopenRow,
      onCancelRow: handleCancelRow,
    }),
    [
      handleCancelRow,
      handleDeliverRows,
      handleFinishRow,
      handleMarkReturnedLineIds,
      handleReopenRow,
      handleReturnWithCount,
      handleSendRows,
      onEditOrder,
      onOpenOrder,
    ],
  );

  const actionsFor = useCallback(
    (row: OrderRowItem) => buildOrderRowActions(row, actionHandlers, allowed),
    [actionHandlers, allowed],
  );

  const handlePrimaryAction = useCallback(
    (row: OrderRowItem) => {
      const action = orderRowPrimaryAction(row.stage);
      if (action.kind === "send") handleSendRows([row]);
      else if (action.kind === "return")
        void handleMarkReturnedLineIds([row.id], orderRowHeadline(row));
      else if (action.kind === "deliver") handleDeliverRows([row]);
      else handleReopenRow(row);
    },
    [
      handleDeliverRows,
      handleMarkReturnedLineIds,
      handleReopenRow,
      handleSendRows,
    ],
  );

  const handleToggleSelect = useCallback(
    (row: OrderRowItem, index: number, shiftKey: boolean) => {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        const last =
          lastClicked.current?.scope === selectionScopeKey
            ? lastClicked.current.index
            : null;
        if (shiftKey && last !== null) {
          const start = Math.min(last, index);
          const end = Math.max(last, index);
          for (let i = start; i <= end; i++) {
            const target = rows[i];
            if (target) next.add(target.id);
          }
        } else {
          if (next.has(row.id)) next.delete(row.id);
          else next.add(row.id);
        }
        return next;
      });
      lastClicked.current = { scope: selectionScopeKey, index };
    },
    [rows, selectionScopeKey],
  );

  const handleLongPressSelect = useCallback(
    (row: OrderRowItem, index: number) => {
      setPhoneSelectMode(true);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.add(row.id);
        return next;
      });
      lastClicked.current = { scope: selectionScopeKey, index };
    },
    [selectionScopeKey],
  );

  const handleContextMenu = useCallback(
    (event: MouseEvent<HTMLElement>, row: OrderRowItem) => {
      event.preventDefault();
      setContextMenu({ x: event.clientX, y: event.clientY, row });
    },
    [],
  );

  const today = todayIso();

  const footer = (
    <RegisterServerEnd
      sentinelRef={sentinelRef}
      active={register.hasNextPage && !register.isPlaceholderData}
      loading={register.isFetchingNextPage}
      error={register.isFetchNextPageError ? register.error : null}
      load={register.fetchNextPage}
      shown={rows.length}
      total={firstPage?.summary.count ?? 0}
    />
  );

  const activeListKey = orderRowsListKey(need);
  const chipsRef = useSectionChipsScroll(need);
  const selectButton =
    selectable &&
    (firstPage ? rows.length > 0 : !error && loadingRows(activeListKey) > 0) ? (
      <Button
        type="button"
        size="sm"
        variant={phoneSelectMode ? "default" : "outline"}
        className="orders-select-toggle"
        disabled={!firstPage}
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

  return (
    <section className="register-section">
      <RegisterToolbar
        loading={!firstPage && !error}
        error={Boolean(error && !firstPage)}
        srOnlyTitle
        title="Orders"
        list={activeListKey}
        count={summary ? summary.count : undefined}
        total={
          summary
            ? need === "all_open"
              ? summary.openTotal
              : hasFilterCriteria
                ? summary.total
                : summary.count
            : undefined
        }
        noun={need === "all_open" ? OPEN_ORDER_ROW_NOUN : ORDER_ROW_NOUN}
        lead={
          // Non-exclusive need filters stay one tap away on both phone and
          // wide because a row of 500 cones can be partly unsent, partly at a
          // job worker, and partly ready at the same time.
          <div
            ref={chipsRef}
            className="section-chips register-section-chips orders-stage-chips"
            role="group"
            aria-label="Order row filters"
          >
            {ORDER_ROW_NEED_DEFS.map((def) => {
              const count = needCounts?.[def.id];
              return (
                <button
                  key={def.id}
                  type="button"
                  className="section-chip"
                  aria-pressed={need === def.id}
                  onClick={() =>
                    setNeed(
                      need === def.id && def.id !== "all_open"
                        ? "all_open"
                        : def.id,
                    )
                  }
                >
                  <span>{def.label}</span>
                  <ChipCount value={count} />
                </button>
              );
            })}
          </div>
        }
        figures={
          phone && viewControl ? (
            <div className="orders-phone-top-row">
              {viewControl}
              {selectButton}
            </div>
          ) : undefined
        }
        search={search}
        onSearchChange={setSearch}
        searchLabel="Search order rows"
        placeholder="Search party, order, denier, color"
        sort={sort}
        sortOptions={ROW_SORT_OPTIONS}
        onSortChange={setSort}
        filters={filters}
        onClearFilters={clearFilters}
        onClearAll={clearAll}
        viewControl={phone ? undefined : viewControl}
        actions={actions}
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

      {error && !firstPage ? (
        <RegisterCard>
          <div className="m-3 md:m-4">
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
          </div>
        </RegisterCard>
      ) : !firstPage ? (
        <OrderRowsSkeleton view="rows" need={need} />
      ) : rows.length === 0 ? (
        <RegisterCard>
          {hasFilterCriteria ? (
            <RegisterNoMatches onClear={clearAll} />
          ) : (
            <Empty className="register-empty">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <ClipboardList aria-hidden />
                </EmptyMedia>
                <EmptyTitle>
                  {summary?.total === 0 ? "No orders yet" : NEED_EMPTY[need]}
                </EmptyTitle>
              </EmptyHeader>
            </Empty>
          )}
        </RegisterCard>
      ) : compactDesktop ? (
        <OrderRowsLineList
          rows={rows}
          windowKey={windowKey}
          today={today}
          selectedIds={selectedIds}
          selectionActive={selectionActive}
          allowed={allowed}
          selectable={selectable}
          actionsFor={actionsFor}
          onToggleSelect={handleToggleSelect}
          onOpenOrder={onOpenOrder}
          onPrimaryAction={handlePrimaryAction}
          onContextMenu={handleContextMenu}
          footer={footer}
        />
      ) : (
        <OrderRowsVirtualList
          rows={rows}
          windowKey={windowKey}
          today={today}
          selectedIds={selectedIds}
          selectionActive={selectionActive}
          allowed={allowed}
          selectable={selectable}
          phone={phone}
          actionsFor={actionsFor}
          onToggleSelect={handleToggleSelect}
          onLongPressSelect={handleLongPressSelect}
          onOpenOrder={onOpenOrder}
          onPrimaryAction={handlePrimaryAction}
          onContextMenu={handleContextMenu}
          footer={footer}
        />
      )}

      {selectedRows.length > 0 && (
        <div className="order-rows-spacer" aria-hidden />
      )}

      <OrderRowsSelectionBar
        selectedRows={selectedRows}
        allowed={allowed}
        onSend={() => handleSendRows(selectedRows)}
        onMarkReturned={() => handleMarkReturnedRows(selectedRows)}
        onDeliver={() => handleDeliverRows(selectedRows)}
        onClear={clearSelection}
      />

      {contextMenu && (
        <OrderRowContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          label={`Actions for ${orderRowHeadline(contextMenu.row)}`}
          actions={actionsFor(contextMenu.row)}
          onClose={() => setContextMenu(null)}
        />
      )}

      {quickReturn.sheet}

      {returnLineIds && (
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
    </section>
  );
}
