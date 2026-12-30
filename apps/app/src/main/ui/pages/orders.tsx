import { useRestartState } from "@/ui/hooks/use-restart-state";
import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { OrdersModeSwitch } from "@/ui/components/order-rows/orders-mode-switch";
import { useCompactDesktopList } from "@/ui/hooks/use-compact-desktop-list";
import { useIdlePreload } from "@/ui/hooks/use-idle-preload";
import { ORDER_NOUN } from "@/ui/lib/register-nouns";
import { useLiveSearchParams } from "@/ui/hooks/use-live-search-params";
import {
  memo,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeftRight,
  Building2,
  Check,
  ClipboardList,
  Plus,
  RotateCcw,
} from "lucide-react";
import {
  useInfiniteQuery,
  useQueries,
  type InfiniteData,
} from "@tanstack/react-query";
import { fmtDay, fmtInt } from "@kataria-syntex/shared/format";
import {
  formatOrderNumber,
  type OrderStatus,
} from "@kataria-syntex/shared/orders-core";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import type { OrderRowItem } from "@kataria-syntex/shared/job-work-flow";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import type { RegisterSort } from "@kataria-syntex/app-core/registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastError, toastSuccess } from "@kataria-syntex/app-core/toast";
import { lazyRoute } from "@/lib/lazy-route";
import { appQueryClient, keepRowsWhen, registerAccountKey } from "@/lib/query";
import { changeOrderStatus } from "@/lib/business-api";
import { invalidateFlowQueries } from "@/lib/job-work-flow-queries";
import { orderDetailQuery, ordersPageQuery } from "@/lib/orders-queries";
import { useMasters } from "@/store/masters";
import {
  orderPendingKg,
  orderPendingWarning,
  orderStatusBadgeVariant,
} from "@/ui/lib/order-status";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { LoadingButton } from "@/ui/components/loading-button";
import { PageLayout } from "@/ui/components/page-layout";
import { PageHeader } from "@/ui/components/page-header";
import { PagePrimaryAction } from "@/ui/components/page-primary-action";
import { useAccess, useIsManager } from "@/ui/hooks/use-access";
import { toast } from "@/ui/components/toast";
import { MetricStrip } from "@/ui/components/metric-strip";
import {
  OrderReopenedError,
  orderLoadFailure,
  orderStatusLabel,
  undoOrderCompletion,
  type OrderCompletionReasonDraft,
} from "@/lib/order-details-helpers";
import { LazyLoadBoundary } from "@/ui/components/ui/lazy-boundary";
import {
  RegisterActions,
  RegisterCard,
  type RegisterAction,
} from "@/ui/components/register-card";
import {
  RegisterFilterField,
  RegisterNoMatches,
  RegisterToolbar,
  useRegisterWindow,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
import {
  RegisterSectionChips,
  type RegisterSection,
} from "@/ui/components/register-sections";
import { OrderRowsSkeleton } from "@/ui/components/order-rows/order-rows-skeleton";
import { OrdersHeader } from "@/ui/components/order-rows/order-rows-header";
import {
  RegisterServerEnd,
  RegisterServerStart,
} from "@/ui/components/register-server-end";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { FieldActionSheet } from "@/ui/components/ui/action-sheet";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/ui/components/ui/alert-dialog";
import { Button } from "@/ui/components/ui/button";
import { Badge } from "@/ui/components/ui/badge";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import {
  FormLayerSkeleton,
  OrderDetailsPhoneSkeleton,
  OrderDetailsWindowSkeleton,
  WorkLayerSkeleton,
} from "@/ui/components/work-layer-skeleton";
import { WorkLayerStack } from "@/ui/components/work-layer-stack";
import { WorkPage } from "@/ui/components/work-page";
import { todayIso } from "@/ui/components/ui/date-field";
import { useFormFactor, useWideLayout } from "@/ui/hooks/use-form-factor";
import { useRowFocusRecovery } from "@/ui/hooks/use-row-focus-recovery";
import {
  createWorkLayers,
  isWorkLayerId,
  useWorkLayers,
  WORK_LAYER_PARAM,
} from "@/ui/lib/work-layers";
import { useWorkTabLabel } from "@/ui/lib/work-tab-label";
import { OrderRowsView } from "@/ui/components/order-rows/order-rows-view";
import { orderSummarySteps } from "@/ui/components/order-rows/order-row-helpers";
import { useOrdersMode } from "@/ui/components/order-rows/use-orders-mode";
import "@/ui/styles/order-rows.css";

const loadOrderForm = () =>
  import("@/ui/components/order-form").then((module) => ({
    default: module.OrderForm,
  }));
const OrderForm = lazyRoute(loadOrderForm);
const preloadOrderForm = () => {
  void OrderForm.preload().catch(() => {});
};
const loadOrderDetails = () => import("@/ui/components/order-details");
const OrderDetailsPage = lazyRoute(() =>
  loadOrderDetails().then((module) => ({ default: module.OrderDetailsPage })),
);
const OrderNotAvailablePage = lazyRoute(() =>
  loadOrderDetails().then((module) => ({
    default: module.OrderNotAvailablePage,
  })),
);
const preloadOrderDetails = () => {
  void OrderDetailsPage.preload().catch(() => {});
};
const ORDER_LAYERS = [OrderForm, OrderDetailsPage];

type Layer = { kind: "new" } | { kind: "detail" | "edit"; id: string };

const stack = createWorkLayers<Layer>(
  (part) => {
    if (part === "new") return { kind: "new" };
    const match = /^(detail|edit):(.+)$/.exec(part);
    return match && isWorkLayerId(match[2])
      ? { kind: match[1] as "detail" | "edit", id: match[2] }
      : null;
  },
  (layer) => (layer.kind === "new" ? "new" : `${layer.kind}:${layer.id}`),
);

const ORDER_STATUS_DEFS = [
  { id: "open", label: "Open" },
  { id: "completed", label: "Completed" },
  { id: "cancelled", label: "Cancelled" },
] as const;

const STATUS_OPTIONS: readonly {
  value: OrderStatus | "";
  label: string;
}[] = [
  { value: "", label: "All" },
  ...ORDER_STATUS_DEFS.map((item) => ({
    value: item.id,
    label: item.label,
  })),
];

const orderName = (row: OrderRecord) => formatOrderNumber(row.number);

function orderItemsMeta(order: OrderRecord): string {
  const count = order.lines.filter(
    (line) => line.status !== "cancelled",
  ).length;
  if (count === 0) return order.lines.length > 0 ? "All cancelled" : "No rows";
  return `${fmtInt(count)} ${count === 1 ? "row" : "rows"}`;
}

type SortKey = "date" | "due" | "party" | "number";
const sortOptions: RegisterSortOption<SortKey>[] = [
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
  { label: "Order number: A to Z", sort: { key: "number", direction: "asc" } },
  { label: "Order number: Z to A", sort: { key: "number", direction: "desc" } },
];

function canTransitionOrder(order: OrderRecord, target: OrderStatus): boolean {
  if (target === "completed")
    return order.lines.some((line) => line.status === "open");
  if (target === "cancelled")
    return order.lines.some((line) => line.status !== "cancelled");
  return order.lines.some(
    (line) => line.status === "completed" || line.status === "cancelled",
  );
}

function unsupportedOrderDropReason(target: OrderStatus): string {
  if (target === "completed") return "Only open orders can be completed.";
  if (target === "cancelled") return "This order is already cancelled.";
  return "Only orders with completed or cancelled lines can be reopened.";
}

function transitionActionLabel(target: OrderStatus): string {
  if (target === "completed") return "Complete order";
  if (target === "cancelled") return "Cancel order";
  return "Reopen order";
}

function OrderStatusBadge({ status }: { status: OrderStatus }) {
  return (
    <Badge
      variant={orderStatusBadgeVariant(status)}
      className="status-badge"
      data-status={status}
    >
      {orderStatusLabel(status)}
    </Badge>
  );
}

const OrderRegisterRow = memo(function OrderRegisterRow({
  row,
  index,
  isLast,
  start,
  measure,
  link,
  actionsFor,
  overdue,
}: {
  row: OrderRecord;
  index: number;
  isLast: boolean;
  start?: number;
  measure: (element: HTMLElement | null) => void;
  link: (row: OrderRecord) => ReactNode;
  actionsFor: (row: OrderRecord) => readonly RegisterAction[];
  overdue: (row: OrderRecord) => boolean;
}) {
  const actions = actionsFor(row);
  const steps = orderSummarySteps(row);
  const isOverdue = overdue(row);
  const isCancelled = row.status === "cancelled";
  const itemsMeta = orderItemsMeta(row);
  if (start !== undefined) {
    return (
      <li
        className="order-rows-virtual-item"
        data-index={index}
        data-last={isLast ? "" : undefined}
        ref={measure}
        style={{
          transform: `translateY(${start}px)`,
        }}
      >
        <article
          className="order-row-card"
          data-status={row.status}
          data-cancelled={isCancelled ? "true" : undefined}
        >
          <div className="order-row-top">
            <div className="order-row-identity">
              <div className="order-row-title-row">{link(row)}</div>
              <p className="order-row-sub">
                <span className="record-id">{orderName(row)}</span>
                {" · "}
                {itemsMeta}
                {" · "}
                {fmtDay(row.date)}
                {row.dueDate && (
                  <>
                    {" · "}
                    <span
                      className="order-row-due"
                      data-overdue={isOverdue ? "true" : undefined}
                    >
                      Due {fmtDay(row.dueDate)}
                      {isOverdue && <span className="sr-only"> (Overdue)</span>}
                    </span>
                  </>
                )}
              </p>
            </div>
            <div className="order-row-aside">
              <OrderStatusBadge status={row.status} />
              <RegisterActions record={orderName(row)} actions={actions} />
            </div>
          </div>
          <div className="order-row-steps" aria-label="Order progress">
            {steps.map((step) => (
              <div
                key={step.key}
                className="order-row-step"
                data-state={step.state}
              >
                <div className="order-row-step-value-row">
                  <span className="order-row-step-value">{step.value}</span>
                  {step.sub && (
                    <span className="order-row-step-sub">{step.sub}</span>
                  )}
                </div>
                <span className="order-row-step-label">{step.label}</span>
              </div>
            ))}
          </div>
        </article>
      </li>
    );
  }
  return (
    <li
      className="order-rows-line-virtual-item"
      data-index={index}
      data-last={isLast ? "" : undefined}
      ref={measure}
    >
      <div
        className="orders-full-line"
        data-status={row.status}
        data-cancelled={isCancelled ? "true" : undefined}
        data-opens-record=""
        role="row"
      >
        <div className="order-row-line-item" role="cell">
          {link(row)}
          <p className="order-row-sub">
            <span className="record-id">{orderName(row)}</span>
            {" · "}
            {itemsMeta}
          </p>
        </div>
        {steps.map((step) => (
          <div
            key={step.key}
            className="order-row-line-step"
            data-state={step.state}
            role="cell"
            aria-label={`${step.label}: ${step.value}${step.sub ? `, ${step.sub}` : ""}`}
          >
            <span className="order-row-line-step-value">{step.value}</span>
            {step.sub && (
              <span className="order-row-line-step-sub">{step.sub}</span>
            )}
          </div>
        ))}
        <div className="order-row-line-meta" role="cell">
          <span className="tabular-nums">{fmtDay(row.date)}</span>
          {row.dueDate && (
            <span
              className="order-row-due"
              data-overdue={isOverdue ? "true" : undefined}
              title={isOverdue ? "Overdue" : undefined}
            >
              {fmtDay(row.dueDate)}
              {isOverdue && <span className="sr-only"> (Overdue)</span>}
            </span>
          )}
        </div>
        <div className="register-badges" role="cell">
          <OrderStatusBadge status={row.status} />
        </div>
        <div className="order-row-line-actions" data-actions="" role="cell">
          <RegisterActions record={orderName(row)} actions={actions} />
        </div>
      </div>
    </li>
  );
});

const OrdersCardList = memo(function OrdersCardList({
  rows,
  windowKey,
  link,
  actionsFor,
  overdue,
  footer,
}: {
  rows: readonly OrderRecord[];
  windowKey: string;
  link: (row: OrderRecord) => ReactNode;
  actionsFor: (row: OrderRecord) => readonly RegisterAction[];
  overdue: (row: OrderRecord) => boolean;
  footer: ReactNode;
}) {
  const listRef = useRef<HTMLUListElement | null>(null);
  const cardsWindow = useRegisterWindow(rows, listRef, 126, {
    enabled: true,
    anchorIsList: true,
    windowKey,
  });
  const cardsItems = cardsWindow.getVirtualItems();
  const cardsHeight = cardsWindow.getTotalSize();
  return (
    <>
      <ul
        ref={listRef}
        className="order-rows-virtual-list"
        style={{ height: cardsHeight }}
        aria-label="Orders"
      >
        {cardsItems.map((virtualRow) => {
          const row = rows[virtualRow.index];
          return (
            <OrderRegisterRow
              key={row.id}
              row={row}
              index={virtualRow.index}
              isLast={virtualRow.index === rows.length - 1}
              start={virtualRow.start}
              measure={cardsWindow.measureElement}
              link={link}
              actionsFor={actionsFor}
              overdue={overdue}
            />
          );
        })}
      </ul>
      {footer}
    </>
  );
});

const OrdersTableList = memo(function OrdersTableList({
  rows,
  windowKey,
  link,
  showActions,
  actionsFor,
  overdue,
  footer,
}: {
  rows: readonly OrderRecord[];
  windowKey: string;
  tableCriteriaKey: string;
  sort: RegisterSort<SortKey>;
  onSortChange: (next: RegisterSort<SortKey>) => void;
  link: (row: OrderRecord) => ReactNode;
  showActions: boolean;
  actionsFor: (row: OrderRecord) => readonly RegisterAction[];
  overdue: (row: OrderRecord) => boolean;
  footer: ReactNode;
}) {
  const listRef = useRef<HTMLUListElement | null>(null);
  const listWindow = useRegisterWindow(rows, listRef, 68, {
    enabled: true,
    anchorIsList: true,
    windowKey,
  });
  const items = listWindow.getVirtualItems();
  const totalHeight = listWindow.getTotalSize();
  return (
    <div
      className="order-rows-list-frame"
      role="table"
      aria-label="Orders"
      data-actionless={showActions ? undefined : ""}
    >
      <OrdersHeader showActions={showActions} />
      <ul
        ref={listRef}
        className="order-rows-line-virtual-list"
        style={{ height: totalHeight }}
      >
        {items.map((virtualRow) => {
          const row = rows[virtualRow.index];
          if (!row) return null;
          return (
            <li
              key={row.id}
              className="order-rows-line-virtual-item"
              data-index={virtualRow.index}
              data-last={virtualRow.index === rows.length - 1 ? "" : undefined}
              ref={listWindow.measureElement}
              style={{ transform: `translateY(${virtualRow.start}px)` }}
            >
              <div
                className="orders-full-line"
                data-status={row.status}
                data-cancelled={row.status === "cancelled" ? "true" : undefined}
                data-opens-record=""
                role="row"
              >
                <div className="order-row-line-item" role="cell">
                  {link(row)}
                  <p className="order-row-sub">
                    <span className="record-id">{orderName(row)}</span>
                    {" · "}
                    {orderItemsMeta(row)}
                  </p>
                </div>
                {orderSummarySteps(row).map((step) => (
                  <div
                    key={step.key}
                    className="order-row-line-step"
                    data-state={step.state}
                    role="cell"
                    aria-label={`${step.label}: ${step.value}${step.sub ? `, ${step.sub}` : ""}`}
                  >
                    <span className="order-row-line-step-value">
                      {step.value}
                    </span>
                    {step.sub && (
                      <span className="order-row-line-step-sub">
                        {step.sub}
                      </span>
                    )}
                  </div>
                ))}
                <div className="order-row-line-meta" role="cell">
                  <span className="tabular-nums">{fmtDay(row.date)}</span>
                  {row.dueDate && (
                    <span
                      className="order-row-due"
                      data-overdue={overdue(row) ? "true" : undefined}
                      title={overdue(row) ? "Overdue" : undefined}
                    >
                      Due {fmtDay(row.dueDate)}
                      {overdue(row) && (
                        <span className="sr-only"> (Overdue)</span>
                      )}
                    </span>
                  )}
                </div>
                <div className="register-badges" role="cell">
                  <OrderStatusBadge status={row.status} />
                </div>
                {showActions && (
                  <div
                    className="order-row-line-actions"
                    data-actions=""
                    role="cell"
                  >
                    <RegisterActions
                      record={orderName(row)}
                      actions={actionsFor(row)}
                    />
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {footer}
    </div>
  );
});

export function OrdersPage() {
  const user = useAuth((s) => s.user);
  const companyId = useMasters((s) => s.activeCompanyId);
  const companiesLoaded = useMasters((s) => s.companiesLoaded);
  const companies = useMasters((s) => s.companies);
  const parties = useMasters((s) => s.parties);
  const qualities = useMasters((s) => s.qualities);
  const partyOptions = useMemo(
    () => [
      { value: "", label: "All parties" },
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
  const [params, setParams] = useLiveSearchParams();
  const layers = useMemo(
    () => stack.parse(params.get(WORK_LAYER_PARAM)),
    [params],
  );
  const { appendLayer, closeLayers, replaceLayers } = useWorkLayers(
    stack,
    setParams,
  );
  const suppressLayerFocusRef = useRef<() => boolean>(() => false);
  const suppressLayerFocus = useCallback(
    () => suppressLayerFocusRef.current(),
    [],
  );
  const { mode, setMode } = useOrdersMode();
  useIdlePreload(ORDER_LAYERS);
  const canEdit = useAccess("orders").edit;
  const manager = useIsManager();
  const phone = useFormFactor();
  const compactDesktop = useCompactDesktopList();
  const wide = useWideLayout();
  const { confirm, dialog } = useConfirm();
  const [search, setSearch] = useRestartState("/orders:search", "");
  const query = useDebouncedValue(search).trim();
  const [status, setStatus] = useRestartState("/orders:status", "");
  const [party, setParty] = useRestartState("/orders:party", "");
  const [denier, setDenier] = useRestartState("/orders:denier", "");
  const [sort, setSort] = useRestartState<RegisterSort<SortKey>>(
    "/orders:sort",
    sortOptions[0].sort,
  );
  const [mastersError, setMastersError] = useState<string | null>(null);
  const [statusPickerOrder, setStatusPickerOrder] =
    useState<OrderRecord | null>(null);
  const [cancelScopeOrder, setCancelScopeOrder] = useState<OrderRecord | null>(
    null,
  );
  const [cancelBusy, setCancelBusy] = useState<"remaining" | "all" | null>(
    null,
  );
  const [reasonDraft, setReasonDraft] =
    useState<OrderCompletionReasonDraft | null>(null);
  const consumeReasonDraft = useCallback(() => setReasonDraft(null), []);
  const statusBusyRef = useRef(false);

  useEffect(() => {
    void useMasters
      .getState()
      .load()
      .then(() => setMastersError(null))
      .catch((e: unknown) => setMastersError(friendlyError(e)));
  }, []);

  const hasFilterCriteria = Boolean(status || party || denier || query);
  const criteria = useMemo(
    () => ({
      companyId: companyId ?? "",
      status: (status || undefined) as OrderStatus | undefined,
      partyId: party || undefined,
      denier: denier || undefined,
      q: query || undefined,
      sort: sort.key,
      direction: sort.direction,
    }),
    [companyId, status, party, denier, query, sort],
  );
  const criteriaKey = JSON.stringify(criteria);
  const accountId = registerAccountKey(user);
  const windowKey = JSON.stringify([accountId, criteriaKey]);

  const register = useInfiniteQuery({
    ...ordersPageQuery(accountId, criteria),
    enabled: Boolean(accountId && companyId && mode === "orders"),
    placeholderData: keepRowsWhen(
      ([dataset, owner, firm, kind]) =>
        dataset === "orders" &&
        owner === accountId &&
        firm === companyId &&
        kind === "list",
    ),
  });
  const pages = register.data?.pages;
  const firstPage = pages?.[0];
  const companyTotal = (() => {
    if (!accountId || !companyId) return undefined;
    if (!hasFilterCriteria && firstPage && !register.isPlaceholderData)
      return firstPage.summary.totalMatching;
    const cached = appQueryClient.getQueriesData<
      InfiniteData<{ summary: { totalMatching: number } }>
    >({
      queryKey: ["orders", accountId, companyId, "list"],
    });
    for (const [key, data] of cached) {
      const queryCriteria = key[4] as
        | { status?: string; partyId?: string; denier?: string; q?: string }
        | undefined;
      if (
        queryCriteria &&
        !queryCriteria.status &&
        !queryCriteria.partyId &&
        !queryCriteria.denier &&
        !queryCriteria.q
      ) {
        const value = data?.pages[0]?.summary.totalMatching;
        if (value !== undefined) return value;
      }
    }
    return undefined;
  })();
  const error =
    register.error &&
    !register.isFetchNextPageError &&
    !register.isFetchPreviousPageError
      ? friendlyError(register.error)
      : mastersError;

  const detailIds = useMemo(
    () => [
      ...new Set(
        layers.flatMap((layer) => (layer.kind === "new" ? [] : [layer.id])),
      ),
    ],
    [layers],
  );
  const detailQueries = useQueries({
    queries: detailIds.map((id) => {
      let listed: OrderRecord | undefined;
      if (!register.isPlaceholderData) {
        for (const page of pages ?? []) {
          const found = page.orders.find((order) => order.id === id);
          if (found) {
            listed = found;
            break;
          }
        }
      }
      return {
        ...orderDetailQuery(accountId, companyId, id),
        enabled: Boolean(accountId && companyId),
        initialData: listed,
        initialDataUpdatedAt: listed ? 0 : undefined,
      };
    }),
  });
  const detailById = useMemo(
    () => new Map(detailIds.map((id, index) => [id, detailQueries[index]])),
    [detailIds, detailQueries],
  );
  const topLayer = layers[layers.length - 1];
  const topDetail =
    topLayer && topLayer.kind !== "new"
      ? detailById.get(topLayer.id)?.data
      : undefined;
  const topRecord = topDetail?.companyId === companyId ? topDetail : undefined;
  useWorkTabLabel(
    topLayer?.kind === "detail" && topRecord
      ? `Order ${formatOrderNumber(topRecord.number)}`
      : null,
  );

  const refresh = useCallback(() => {
    if (!companyId) {
      void useMasters
        .getState()
        .load()
        .then(() => setMastersError(null))
        .catch((e: unknown) => setMastersError(friendlyError(e)));
      return;
    }
    void (async () => {
      await appQueryClient.cancelQueries({
        queryKey: ["orders", accountId, companyId],
      });
      await appQueryClient.invalidateQueries({
        queryKey: ["orders", accountId, companyId],
      });
      void invalidateFlowQueries(companyId);
    })();
  }, [accountId, companyId]);

  const cacheOrder = useCallback(
    (order: OrderRecord) => {
      appQueryClient.setQueryData(
        orderDetailQuery(accountId, companyId, order.id).queryKey,
        order,
      );
    },
    [accountId, companyId],
  );

  const saved = (order: OrderRecord) => {
    cacheOrder(order);
    replaceLayers([{ kind: "detail", id: order.id }]);
    refresh();
  };

  const recoverRowFocusRef = useRef<(id: string) => void>(() => undefined);

  const undoCompletedOrder = useCallback(
    async (previousOrder: OrderRecord, completedOrder: OrderRecord) => {
      if (statusBusyRef.current) return;
      statusBusyRef.current = true;
      try {
        const reverted = await undoOrderCompletion(
          previousOrder,
          completedOrder,
        );
        cacheOrder(reverted);
        if (status && reverted.status !== status)
          recoverRowFocusRef.current(reverted.id);
        toastSuccess(
          `${formatOrderNumber(reverted.number)} marked ${orderStatusLabel(reverted.status).toLowerCase()}.`,
        );
        refresh();
      } catch (failure) {
        toastError(
          failure instanceof OrderReopenedError
            ? failure.message
            : friendlyError(failure, "Could not reopen order."),
        );
        refresh();
      } finally {
        statusBusyRef.current = false;
      }
    },
    [cacheOrder, refresh, status],
  );

  const openCompletionReason = useCallback(
    (previousOrder: OrderRecord, completedOrder: OrderRecord) => {
      cacheOrder(completedOrder);
      setReasonDraft({ orderId: completedOrder.id, previousOrder });
      const top = layers[layers.length - 1];
      if (top?.kind !== "detail" || top.id !== completedOrder.id) {
        appendLayer({ kind: "detail", id: completedOrder.id });
      }
    },
    [appendLayer, cacheOrder, layers],
  );

  const applyOrderStatus = useCallback(
    async (
      order: OrderRecord,
      target: OrderStatus,
      cancelScope?: "remaining" | "all",
    ) => {
      if (statusBusyRef.current) return;
      statusBusyRef.current = true;
      try {
        const updated = await changeOrderStatus(order.companyId, order.id, {
          target: "order",
          status: target,
          revision: order.revision,
          reason: null,
          ...(cancelScope ? { cancelScope } : {}),
        });
        cacheOrder(updated);
        if (status && target !== status) recoverRowFocusRef.current(order.id);
        if (target === "completed") {
          toast.success(
            `${formatOrderNumber(updated.number)} marked completed.`,
            {
              action: {
                label: "Undo",
                onClick: () => {
                  void undoCompletedOrder(order, updated);
                },
              },
              secondaryAction: {
                label: "Add reason",
                onClick: () => {
                  openCompletionReason(order, updated);
                },
              },
            },
          );
        } else {
          toastSuccess(
            `${formatOrderNumber(updated.number)} marked ${orderStatusLabel(updated.status).toLowerCase()}.`,
          );
        }
        refresh();
      } catch (failure) {
        toastError(friendlyError(failure, "Could not update order status."));
        refresh();
        throw failure;
      } finally {
        statusBusyRef.current = false;
      }
    },
    [cacheOrder, openCompletionReason, refresh, status, undoCompletedOrder],
  );

  const requestStatusChange = useCallback(
    (order: OrderRecord, target: OrderStatus) => {
      if (!canTransitionOrder(order, target)) {
        toastError(unsupportedOrderDropReason(target));
        return;
      }
      const orderNo = formatOrderNumber(order.number);
      const pendingKg = orderPendingKg(order);
      if (target === "open") {
        void applyOrderStatus(order, target).catch(() => undefined);
        return;
      }
      if (target === "completed") {
        if (pendingKg > 0) {
          void confirm({
            title: `Complete ${orderNo}?`,
            description: orderPendingWarning(pendingKg, "complete"),
            confirmLabel: "Complete order",
            onConfirm: () => applyOrderStatus(order, target),
          });
          return;
        }
        void applyOrderStatus(order, target).catch(() => undefined);
        return;
      }
      const hasCompleted = order.lines.some(
        (line) => line.status === "completed",
      );
      const hasActive = order.lines.some((line) => line.status === "open");
      if (hasCompleted && hasActive) {
        setCancelScopeOrder(order);
        return;
      }
      const description = hasCompleted
        ? `All lines for ${order.partyName}, including completed lines, will be cancelled.`
        : `All active lines for ${order.partyName} will be cancelled.`;
      void confirm({
        title: `Cancel ${orderNo}?`,
        description:
          pendingKg > 0
            ? `${description} ${orderPendingWarning(pendingKg, "cancel")}`
            : description,
        confirmLabel: "Cancel order",
        destructive: true,
        onConfirm: () => applyOrderStatus(order, "cancelled", "all"),
      });
    },
    [applyOrderStatus, confirm],
  );

  const clear = useCallback(() => {
    setSearch("");
    setStatus("");
    setParty("");
    setDenier("");
  }, [setDenier, setParty, setSearch, setStatus]);
  const clearFilters = useCallback(() => {
    setStatus("");
    setParty("");
    setDenier("");
  }, [setDenier, setParty, setStatus]);
  const filters = useMemo(
    () => [
      ...(status && !phone
        ? [
            {
              key: "status",
              label: `Status: ${orderStatusLabel(status as OrderStatus)}`,
              onRemove: () => setStatus(""),
            },
          ]
        : []),
      ...(party
        ? [
            {
              key: "party",
              label: `Party: ${parties.find((p) => p.id === party)?.name ?? party}`,
              onRemove: () => setParty(""),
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
    ],
    [status, phone, party, parties, denier, setStatus, setParty, setDenier],
  );

  const rows = useMemo(
    () =>
      pages
        ? [
            ...new Map(
              pages.flatMap((item) => item.orders).map((o) => [o.id, o]),
            ).values(),
          ]
        : [],
    [pages],
  );

  const sections = useMemo<RegisterSection[]>(() => {
    const counts = firstPage
      ? {
          open: firstPage.summary.openCount,
          completed: firstPage.summary.completedCount,
          cancelled: firstPage.summary.cancelledCount,
        }
      : null;
    return ORDER_STATUS_DEFS.map((item) => ({
      id: item.id,
      label: item.label,
      count: counts?.[item.id],
    }));
  }, [firstPage]);
  const sectionTotal = firstPage
    ? firstPage.summary.openCount +
      firstPage.summary.completedCount +
      firstPage.summary.cancelledCount
    : undefined;

  const registerSectionRef = useRef<HTMLElement>(null);
  const { recoverRowFocus, hasPendingRowFocus } = useRowFocusRecovery(
    rows,
    registerSectionRef,
    { paused: layers.length > 0 },
  );
  suppressLayerFocusRef.current = hasPendingRowFocus;
  recoverRowFocusRef.current = recoverRowFocus;
  const windowSentinel = useRef<HTMLDivElement>(null);
  const tableCriteriaKey = useMemo(
    () => JSON.stringify([criteria, sort]),
    [criteria, sort],
  );

  const metrics = useMemo(
    () => [
      {
        label: "Open",
        value: firstPage
          ? fmtInt(firstPage.summary.openCount)
          : error
            ? "-"
            : undefined,
      },
      {
        label: "Completed",
        value: firstPage
          ? fmtInt(firstPage.summary.completedCount)
          : error
            ? "-"
            : undefined,
      },
      {
        label: "Cancelled",
        value: firstPage
          ? fmtInt(firstPage.summary.cancelledCount)
          : error
            ? "-"
            : undefined,
      },
    ],
    [firstPage, error],
  );

  const open = useCallback(
    (id: string) => appendLayer({ kind: "detail", id }),
    [appendLayer],
  );
  const editOrder = useCallback(
    (id: string) => appendLayer({ kind: "edit", id }),
    [appendLayer],
  );
  const startNewOrder = useCallback(
    () => appendLayer({ kind: "new" }),
    [appendLayer],
  );

  const today = todayIso();
  const overdue = useCallback(
    (row: OrderRecord) =>
      Boolean(row.dueDate) &&
      (row.dueDate ?? "") < today &&
      row.status === "open",
    [today],
  );

  const link = useCallback(
    (row: OrderRecord) => (
      <button
        type="button"
        className="record-link"
        aria-label={`Details for ${formatOrderNumber(row.number)} · ${row.partyName}`}
        onPointerEnter={preloadOrderDetails}
        onFocus={preloadOrderDetails}
        onClick={() => open(row.id)}
      >
        {row.partyName}
      </button>
    ),
    [open],
  );

  const actionsFor = useCallback(
    (row: OrderRecord): RegisterAction[] => {
      const num = formatOrderNumber(row.number);
      const list: RegisterAction[] = [];
      if (!canEdit) return list;
      if (row.status === "completed" || row.status === "cancelled") {
        if (canTransitionOrder(row, "open")) {
          list.push({
            label: "Reopen",
            name: `Reopen ${num}`,
            icon: RotateCcw,
            onSelect: () => requestStatusChange(row, "open"),
          });
        }
      } else {
        if (canTransitionOrder(row, "completed")) {
          list.push({
            label: "Complete",
            name: `Complete ${num}`,
            icon: Check,
            onSelect: () => requestStatusChange(row, "completed"),
          });
        }
        list.push({
          label: "Change status",
          name: `Change status for ${num}`,
          icon: ArrowLeftRight,
          onSelect: () => setStatusPickerOrder(row),
        });
      }
      return list;
    },
    [requestStatusChange, canEdit],
  );

  const pickerTransitions = useMemo(() => {
    if (!statusPickerOrder) return [];
    return ORDER_STATUS_DEFS.filter(
      (item) =>
        item.id !== statusPickerOrder.status &&
        canTransitionOrder(statusPickerOrder, item.id),
    );
  }, [statusPickerOrder]);

  const statusPickerTitle = statusPickerOrder
    ? `Change status · ${formatOrderNumber(statusPickerOrder.number)}`
    : "Change status";
  const statusPickerOptions = statusPickerOrder ? (
    <div className="action-sheet-options">
      {pickerTransitions.map((item) => (
        <Button
          key={item.id}
          type="button"
          variant={item.id === "cancelled" ? "destructive-outline" : "outline"}
          onClick={() => {
            const target = statusPickerOrder;
            setStatusPickerOrder(null);
            requestStatusChange(target, item.id);
          }}
        >
          {transitionActionLabel(item.id)}
        </Button>
      ))}
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          const id = statusPickerOrder.id;
          setStatusPickerOrder(null);
          open(id);
        }}
      >
        Open order details
      </Button>
    </div>
  ) : null;

  const listHeader = (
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
  const footer = (
    <RegisterServerEnd
      sentinelRef={windowSentinel}
      active={
        register.hasNextPage &&
        !register.isPlaceholderData &&
        layers.length === 0
      }
      loading={register.isFetchingNextPage}
      error={register.isFetchNextPageError ? register.error : null}
      load={register.fetchNextPage}
      shown={rows.length}
      total={firstPage?.summary.totalMatching ?? 0}
    />
  );

  const viewSwitch = <OrdersModeSwitch value={mode} onChange={setMode} />;

  return (
    <>
      <WorkLayerStack
        suppressFocus={suppressLayerFocus}
        layers={layers.map((layer, index) => {
          const visible = index === layers.length - 1;
          const back = () => closeLayers(index);
          if (layer.kind === "new")
            return {
              key: `new-${index}`,
              content: (
                <>
                  {!companyId && error ? (
                    <WorkPage id="order-error" title="New order" onBack={back}>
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
                    </WorkPage>
                  ) : !companyId ? (
                    <FormLayerSkeleton
                      form="order"
                      title="New order"
                      onBack={back}
                    />
                  ) : (
                    <LazyLoadBoundary
                      fallback={
                        <WorkPage
                          id="order-form-error"
                          width="standard"
                          title="New order"
                          onBack={back}
                        >
                          <ScreenNotice
                            tone="error"
                            action={
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={back}
                              >
                                Close
                              </Button>
                            }
                          >
                            This page could not load. Close it and try again.
                          </ScreenNotice>
                        </WorkPage>
                      }
                    >
                      <Suspense
                        fallback={
                          <FormLayerSkeleton
                            form="order"
                            title="New order"
                            onBack={back}
                          />
                        }
                      >
                        <OrderForm
                          companyId={companyId}
                          order={null}
                          onBack={back}
                          onSaved={saved}
                        />
                      </Suspense>
                    </LazyLoadBoundary>
                  )}
                </>
              ),
            };
          const detail = detailById.get(layer.id);
          const detailData = detail?.data;
          const record =
            detailData?.companyId === companyId ? detailData : undefined;
          const named = record ?? rows.find((row) => row.id === layer.id);
          let cachedRowMatch: { orderNo: string; partyName: string } | null =
            null;
          if (!named && accountId && companyId) {
            const rowEntries = appQueryClient.getQueriesData<{
              pages?: { rows: OrderRowItem[] }[];
            }>({ queryKey: ["orders", accountId, companyId, "rows"] });
            for (const [, data] of rowEntries) {
              for (const page of data?.pages ?? []) {
                const match = page.rows.find(
                  (item) => item.orderId === layer.id,
                );
                if (match) {
                  cachedRowMatch = {
                    orderNo: match.orderNo,
                    partyName: match.partyName,
                  };
                  break;
                }
              }
              if (cachedRowMatch) break;
            }
          }
          const orderNoLabel = named
            ? formatOrderNumber(named.number)
            : cachedRowMatch?.orderNo;
          const rowTitle = named
            ? `${formatOrderNumber(named.number)} · ${named.partyName}`
            : cachedRowMatch
              ? `${cachedRowMatch.orderNo} · ${cachedRowMatch.partyName}`
              : undefined;
          const editTitle = orderNoLabel ? `Edit ${orderNoLabel}` : undefined;
          const recordFailure = detail?.error
            ? orderLoadFailure(detail.error)
            : null;
          const recordMissing = recordFailure?.kind === "missing";
          const recordError =
            recordFailure?.kind === "error" ? recordFailure.message : null;
          return {
            key: `${layer.kind}-${layer.id}-${index}`,
            content: (
              <>
                {!companyId && error && visible ? (
                  <WorkPage id="order-error" title="Order" onBack={back}>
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
                  </WorkPage>
                ) : recordMissing && visible ? (
                  <LazyLoadBoundary
                    fallback={
                      <WorkPage
                        id="order-error"
                        width="compact"
                        title="Order"
                        onBack={back}
                      >
                        <ScreenNotice
                          tone="error"
                          action={
                            <Button variant="outline" size="sm" onClick={back}>
                              Close
                            </Button>
                          }
                        >
                          This page could not load. Close it and try again.
                        </ScreenNotice>
                      </WorkPage>
                    }
                  >
                    <Suspense
                      fallback={
                        <WorkLayerSkeleton
                          width="compact"
                          title="Order"
                          onBack={back}
                        />
                      }
                    >
                      <OrderNotAvailablePage onBack={back} />
                    </Suspense>
                  </LazyLoadBoundary>
                ) : recordError && visible ? (
                  <WorkPage id="order-error" title="Order" onBack={back}>
                    <ScreenNotice
                      tone="error"
                      action={
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void detail?.refetch()}
                        >
                          Try again
                        </Button>
                      }
                    >
                      {recordError}
                    </ScreenNotice>
                  </WorkPage>
                ) : !record || !companyId ? (
                  layer.kind === "detail" ? (
                    wide ? (
                      <OrderDetailsWindowSkeleton title={rowTitle} />
                    ) : (
                      <OrderDetailsPhoneSkeleton
                        title={rowTitle}
                        onBack={back}
                      />
                    )
                  ) : (
                    <FormLayerSkeleton
                      form="order"
                      title={editTitle}
                      editing
                      onBack={back}
                    />
                  )
                ) : layer.kind === "detail" ? (
                  <LazyLoadBoundary
                    fallback={
                      <WorkPage
                        id="order-error"
                        width="compact"
                        title="Order"
                        onBack={back}
                      >
                        <ScreenNotice
                          tone="error"
                          action={
                            <Button variant="outline" size="sm" onClick={back}>
                              Close
                            </Button>
                          }
                        >
                          This page could not load. Close it and try again.
                        </ScreenNotice>
                      </WorkPage>
                    }
                  >
                    <Suspense
                      fallback={
                        wide ? (
                          <OrderDetailsWindowSkeleton title={rowTitle} />
                        ) : (
                          <OrderDetailsPhoneSkeleton
                            title={rowTitle}
                            onBack={back}
                          />
                        )
                      }
                    >
                      <OrderDetailsPage
                        order={record}
                        visible={visible}
                        onBack={back}
                        onEdit={() =>
                          appendLayer({ kind: "edit", id: layer.id })
                        }
                        onUpdated={(order) => {
                          cacheOrder(order);
                          refresh();
                        }}
                        initialReasonDraft={
                          reasonDraft?.orderId === record.id
                            ? reasonDraft
                            : null
                        }
                        onConsumeReasonDraft={consumeReasonDraft}
                        onUndoCompleted={undoCompletedOrder}
                        onOpenReason={openCompletionReason}
                        onDeleted={() => {
                          recoverRowFocus(layer.id);
                          appQueryClient.removeQueries({
                            queryKey: orderDetailQuery(
                              accountId,
                              companyId,
                              layer.id,
                            ).queryKey,
                          });
                          closeLayers(0);
                          refresh();
                        }}
                        onReload={async () => {
                          await detail?.refetch();
                        }}
                      />
                    </Suspense>
                  </LazyLoadBoundary>
                ) : (
                  <LazyLoadBoundary
                    fallback={
                      <WorkPage
                        id="order-error"
                        width="standard"
                        title="Order"
                        onBack={back}
                      >
                        <ScreenNotice
                          tone="error"
                          action={
                            <Button variant="outline" size="sm" onClick={back}>
                              Close
                            </Button>
                          }
                        >
                          This page could not load. Close it and try again.
                        </ScreenNotice>
                      </WorkPage>
                    }
                  >
                    <Suspense
                      fallback={
                        <FormLayerSkeleton
                          form="order"
                          title={editTitle}
                          editing
                          onBack={back}
                        />
                      }
                    >
                      <OrderForm
                        companyId={companyId}
                        order={record}
                        onBack={back}
                        onReloaded={cacheOrder}
                        onSaved={saved}
                      />
                    </Suspense>
                  </LazyLoadBoundary>
                )}
              </>
            ),
          };
        })}
      >
        <PageLayout>
          <PageHeader
            title="Orders"
            action={
              canEdit && (
                <PagePrimaryAction
                  disabled={!companyId}
                  onClick={startNewOrder}
                  onPointerEnter={preloadOrderForm}
                  onFocus={preloadOrderForm}
                  icon={<Plus aria-hidden />}
                  label="New order"
                />
              )
            }
          />
          {companiesLoaded && companies.length === 0 ? (
            <RegisterCard>
              <Empty className="register-empty">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Building2 aria-hidden />
                  </EmptyMedia>
                  <EmptyTitle>Add a company first</EmptyTitle>
                  {!manager && (
                    <EmptyDescription>
                      An admin needs to add a company.
                    </EmptyDescription>
                  )}
                </EmptyHeader>
                {manager && (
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
          ) : !companyId ? (
            companiesLoaded ? (
              <ScreenNotice tone="info">Choose a company first.</ScreenNotice>
            ) : (
              <OrderRowsSkeleton view={mode} />
            )
          ) : (
            <>
              {phone && mode === "orders" && <div>{viewSwitch}</div>}
              {mode === "rows" ? (
                <OrderRowsView
                  companyId={companyId}
                  viewControl={viewSwitch}
                  onOpenOrder={open}
                  onEditOrder={editOrder}
                  onRefreshOrders={refresh}
                />
              ) : (
                <>
                  {error && firstPage && (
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
                  <MetricStrip
                    className="register-summary"
                    label="Order summary"
                    filtered={hasFilterCriteria}
                    pending={register.isPlaceholderData}
                    metrics={metrics}
                  />
                  <section
                    ref={registerSectionRef}
                    className="register-section"
                  >
                    <RegisterToolbar
                      loading={!firstPage && !error}
                      error={Boolean(error && !firstPage)}
                      srOnlyTitle
                      title="Orders"
                      count={
                        firstPage ? firstPage.summary.totalMatching : undefined
                      }
                      total={
                        firstPage
                          ? (companyTotal ??
                            (hasFilterCriteria
                              ? undefined
                              : firstPage.summary.totalMatching))
                          : undefined
                      }
                      search={search}
                      onSearchChange={setSearch}
                      searchLabel="Search orders"
                      placeholder="Search orders"
                      sort={sort}
                      sortOptions={sortOptions}
                      onSortChange={setSort}
                      filters={filters}
                      onClearFilters={clearFilters}
                      onClearAll={clear}
                      viewControl={phone ? undefined : viewSwitch}
                      noun={ORDER_NOUN}
                      lead={
                        phone && (
                          <RegisterSectionChips
                            label="Order sections"
                            sections={sections}
                            value={status || "all"}
                            onChange={(next) =>
                              setStatus(next === "all" ? "" : next)
                            }
                            allCount={sectionTotal}
                          />
                        )
                      }
                    >
                      {!phone && (
                        <RegisterFilterField
                          label="Status"
                          value={status}
                          options={STATUS_OPTIONS}
                          onChange={setStatus}
                        />
                      )}
                      <RegisterFilterField
                        label="Party"
                        value={party}
                        options={partyOptions}
                        onChange={setParty}
                      />
                      <RegisterFilterField
                        label="Denier"
                        value={denier}
                        options={denierOptions}
                        onChange={setDenier}
                      />
                    </RegisterToolbar>
                    {error && !firstPage ? (
                      <RegisterCard>
                        <div className="m-3 md:m-4">
                          <ScreenNotice
                            tone="error"
                            action={
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={refresh}
                              >
                                Try again
                              </Button>
                            }
                          >
                            {error}
                          </ScreenNotice>
                        </div>
                      </RegisterCard>
                    ) : !firstPage ? (
                      <OrderRowsSkeleton view="orders" />
                    ) : firstPage && rows.length === 0 ? (
                      <RegisterCard>
                        {filters.length || status || search ? (
                          <RegisterNoMatches onClear={clear} />
                        ) : (
                          <Empty className="register-empty">
                            <EmptyHeader>
                              <EmptyMedia variant="icon">
                                <ClipboardList aria-hidden />
                              </EmptyMedia>
                              <EmptyTitle>No orders yet</EmptyTitle>
                            </EmptyHeader>
                          </Empty>
                        )}
                      </RegisterCard>
                    ) : (
                      <>
                        {listHeader}
                        {!compactDesktop ? (
                          <OrdersCardList
                            rows={rows}
                            windowKey={windowKey}
                            link={link}
                            actionsFor={actionsFor}
                            overdue={overdue}
                            footer={footer}
                          />
                        ) : (
                          <OrdersTableList
                            rows={rows}
                            windowKey={windowKey}
                            tableCriteriaKey={tableCriteriaKey}
                            sort={sort}
                            onSortChange={setSort}
                            link={link}
                            showActions={canEdit}
                            actionsFor={actionsFor}
                            overdue={overdue}
                            footer={footer}
                          />
                        )}
                      </>
                    )}
                  </section>
                </>
              )}
            </>
          )}
          {dialog}
          {phone ? (
            <FieldActionSheet
              open={statusPickerOrder !== null}
              onOpenChange={(next) => {
                if (!next) setStatusPickerOrder(null);
              }}
              title={statusPickerTitle}
            >
              {statusPickerOptions}
            </FieldActionSheet>
          ) : (
            <Dialog
              open={statusPickerOrder !== null}
              onOpenChange={(next) => {
                if (!next) setStatusPickerOrder(null);
              }}
            >
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>{statusPickerTitle}</DialogTitle>
                </DialogHeader>
                {statusPickerOptions}
              </DialogContent>
            </Dialog>
          )}
          <AlertDialog
            open={cancelScopeOrder !== null}
            onOpenChange={(next) => {
              if (!next && cancelBusy === null) setCancelScopeOrder(null);
            }}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  Cancel{" "}
                  {cancelScopeOrder
                    ? formatOrderNumber(cancelScopeOrder.number)
                    : "order"}
                  ?
                </AlertDialogTitle>
                <AlertDialogDescription>
                  Some lines are already completed. Cancel only the remaining
                  active lines (keeping completed lines), or cancel the entire
                  order.
                  {cancelScopeOrder && orderPendingKg(cancelScopeOrder) > 0
                    ? ` ${orderPendingWarning(orderPendingKg(cancelScopeOrder), "cancel")}`
                    : ""}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel
                  disabled={cancelBusy !== null}
                  onClick={() => setCancelScopeOrder(null)}
                >
                  Keep order
                </AlertDialogCancel>
                <LoadingButton
                  variant="destructive-outline"
                  loading={cancelBusy === "remaining"}
                  disabled={cancelBusy !== null && cancelBusy !== "remaining"}
                  onClick={() => {
                    if (!cancelScopeOrder) return;
                    setCancelBusy("remaining");
                    void applyOrderStatus(
                      cancelScopeOrder,
                      "cancelled",
                      "remaining",
                    )
                      .then(() => setCancelScopeOrder(null))
                      .catch(() => undefined)
                      .finally(() => setCancelBusy(null));
                  }}
                >
                  Cancel remaining lines
                </LoadingButton>
                <LoadingButton
                  variant="destructive-solid"
                  loading={cancelBusy === "all"}
                  disabled={cancelBusy !== null && cancelBusy !== "all"}
                  onClick={() => {
                    if (!cancelScopeOrder) return;
                    setCancelBusy("all");
                    void applyOrderStatus(cancelScopeOrder, "cancelled", "all")
                      .then(() => setCancelScopeOrder(null))
                      .catch(() => undefined)
                      .finally(() => setCancelBusy(null));
                  }}
                >
                  Cancel entire order
                </LoadingButton>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </PageLayout>
      </WorkLayerStack>
    </>
  );
}
