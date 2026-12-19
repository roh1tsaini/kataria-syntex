import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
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
  ArrowRightLeft,
  Building2,
  Check,
  ClipboardList,
  RotateCcwClock,
  Plus,
  RotateCcw,
} from "lucide-react";
import { useInfiniteQuery, useQueries } from "@tanstack/react-query";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import {
  formatOrderNumber,
  type OrderStatus,
} from "@kataria-syntex/shared/orders-core";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import type { RegisterSort } from "@kataria-syntex/app-core/registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastError, toastSuccess } from "@kataria-syntex/app-core/toast";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import { changeOrderStatus } from "@/lib/business-api";
import { orderDetailQuery, ordersPageQuery } from "@/lib/orders-queries";
import { invalidateOverviewQueries } from "@/lib/overview-queries";
import { useMasters } from "@/store/masters";
import {
  orderLineSummary,
  orderStatusBadgeVariant,
} from "@/ui/lib/order-status";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { LoadingButton } from "@/ui/components/loading-button";
import { PageLayout } from "@/ui/components/page-layout";
import { PageHeader } from "@/ui/components/page-header";
import { PagePrimaryAction } from "@/ui/components/page-primary-action";
import { toast } from "@/ui/components/toast";
import { MetricStrip } from "@/ui/components/metric-strip";
import { OrderForm } from "@/ui/components/order-form";
import {
  OrderDetailsPage,
  OrderNotAvailablePage,
  OrderReopenedError,
  orderLoadFailure,
  orderStatusLabel,
  undoOrderCompletion,
  type OrderCompletionReasonDraft,
} from "@/ui/components/order-details";
import { fmtInt } from "@kataria-syntex/shared/format";
import { lazyRoute } from "@/lib/lazy-route";
const OrderHistoryPage = lazyRoute(() =>
  import("@/ui/components/order-history").then((module) => ({
    default: module.OrderHistoryPage,
  })),
);
import {
  RegisterActions,
  RegisterCard,
  RegisterCardActions,
  RegisterTable,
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
  RegisterBoard,
  RegisterViewControl,
  RegisterViewPanel,
  useRegisterView,
} from "@/ui/components/register-board";
import {
  RegisterSectionChips,
  type RegisterSection,
} from "@/ui/components/register-sections";
import { RegisterRowsSkeleton } from "@/ui/components/register-loading";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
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
import { WorkLayerSkeleton } from "@/ui/components/work-layer-skeleton";
import { WorkPage } from "@/ui/components/work-page";
import { todayIso } from "@/ui/components/ui/date-field";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useRowFocusRecovery } from "@/ui/hooks/use-row-focus-recovery";
import {
  createWorkLayers,
  isWorkLayerId,
  useWorkLayerMemory,
  useWorkLayers,
  WORK_LAYER_PARAM,
} from "@/ui/lib/work-layers";

type Layer =
  { kind: "new" } | { kind: "detail" | "edit" | "history"; id: string };

const stack = createWorkLayers<Layer>(
  (part) => {
    if (part === "new") return { kind: "new" };
    const match = /^(detail|edit|history):(.+)$/.exec(part);
    return match && isWorkLayerId(match[2])
      ? { kind: match[1] as "detail" | "edit" | "history", id: match[2] }
      : null;
  },
  (layer) => (layer.kind === "new" ? "new" : `${layer.kind}:${layer.id}`),
);

const columns = [
  { id: "open", label: "Open" },
  { id: "in_progress", label: "In progress" },
  { id: "completed", label: "Completed" },
  { id: "cancelled", label: "Cancelled" },
] as const;

/** One immutable status filter list: the filter sheet re-maps its rows
 *  whenever the option array changes identity. */
const STATUS_OPTIONS: readonly {
  value: OrderStatus | "";
  label: string;
}[] = [
  { value: "", label: "All" },
  ...columns.map((column) => ({ value: column.id, label: column.label })),
];

const orderColumn = (row: OrderRecord) => row.status;
const orderName = (row: OrderRecord) => formatOrderNumber(row.number);

/**
 * One compact line of the stages an order has actually reached, so a row says
 * `Sent 12 kg · Packed 10 kg` only once something moved downstream. A stage
 * with cones but no kilograms reads in cones instead of a bare zero.
 */
function orderProgressSummary(row: OrderRecord): string | null {
  const progress = row.progress;
  if (!progress) return null;
  const stages: readonly [string, number, number][] = [
    ["Sent", progress.sentKg, progress.sentCones],
    ["Received", progress.receivedKg, progress.receivedCones],
    ["Packed", progress.packedKg, progress.packedCones],
    ["Dispatched", progress.dispatchedKg, progress.dispatchedCones],
  ];
  const parts = stages
    .filter(([, kg, cones]) => kg > 0 || cones > 0)
    .map(([label, kg, cones]) =>
      kg > 0
        ? `${label} ${fmtKg(kg)}\u00A0kg`
        : `${label} ${fmtInt(cones)}\u00A0cones`,
    );
  // A non-breaking space keeps each dot with the fact before it, so a wrapped
  // line starts with the next stage instead of a lone separator.
  return parts.length > 0 ? parts.join("\u00A0· ") : null;
}

type SortKey = "date" | "due" | "party" | "number";
/* Both directions of every sort key, so toggling a column header always finds
 * the label the picker has to show. */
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

/** Matches server order-level transition rules in spec.md Orders. */
function canTransitionOrder(order: OrderRecord, target: OrderStatus): boolean {
  if (target === "in_progress")
    return order.lines.some((line) => line.status === "open");
  if (target === "completed")
    return order.lines.some(
      (line) => line.status === "open" || line.status === "in_progress",
    );
  if (target === "cancelled")
    return order.lines.some((line) => line.status !== "cancelled");
  return order.lines.some(
    (line) => line.status === "completed" || line.status === "cancelled",
  );
}

function unsupportedOrderDropReason(target: OrderStatus): string {
  if (target === "in_progress")
    return "Only orders with open lines can move to In progress.";
  if (target === "completed")
    return "Only open or in-progress orders can be completed.";
  if (target === "cancelled") return "This order is already cancelled.";
  return "Only orders with completed or cancelled lines can be reopened.";
}

function transitionActionLabel(target: OrderStatus): string {
  if (target === "in_progress") return "Mark in progress";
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
  const progress = orderProgressSummary(row);
  if (start !== undefined) {
    return (
      <li
        className="receipt-card"
        data-index={index}
        data-last={isLast ? "" : undefined}
        ref={measure}
        style={{
          transform: `translateY(${start}px)`,
        }}
      >
        <div className="register-record">
          <div className="register-record-identity">
            <div className="receipt-identity">{link(row)}</div>
            <p className="register-record-secondary">
              <span className="record-id">{orderName(row)}</span> ·{" "}
              {fmtDay(row.date)} ·{" "}
              {row.dueDate ? `Due ${fmtDay(row.dueDate)}` : "No due date"}
            </p>
          </div>
          <p className="register-record-summary">{orderLineSummary(row)}</p>
          {progress && (
            <p className="text-(length:--text-meta) text-muted-foreground tabular-nums">
              {progress}
            </p>
          )}
        </div>
        <RegisterCardActions
          status={
            <>
              <OrderStatusBadge status={row.status} />
              {overdue(row) && (
                <Badge variant="destructive" className="status-badge">
                  Overdue
                </Badge>
              )}
            </>
          }
        >
          <RegisterActions
            record={orderName(row)}
            actions={actions}
            layout="card"
          />
        </RegisterCardActions>
      </li>
    );
  }
  return (
    <tr data-index={index} ref={measure} data-opens-record="">
      <td>
        {link(row)}
        <p className="table-secondary">
          <span className="record-id">{orderName(row)}</span>
        </p>
      </td>
      <td className="register-col-items">
        <p className="text-foreground">{orderLineSummary(row)}</p>
        {progress && <p className="table-secondary tabular-nums">{progress}</p>}
      </td>
      <td className="register-col-date tabular-nums whitespace-nowrap">
        <p>{fmtDay(row.date)}</p>
        <p className="table-secondary">
          {row.dueDate ? `Due ${fmtDay(row.dueDate)}` : "No due date"}
        </p>
      </td>
      <td>
        <div className="register-badges">
          <OrderStatusBadge status={row.status} />
          {overdue(row) && (
            <Badge variant="destructive" className="status-badge">
              Overdue
            </Badge>
          )}
        </div>
      </td>
      <td className="register-col-actions" data-actions="">
        <div className="register-row-actions">
          <RegisterActions
            record={orderName(row)}
            actions={actions}
            layout="row"
          />
        </div>
      </td>
    </tr>
  );
});

/** Owns the phone card virtualizer so scrolling never re-renders OrdersPage chrome. */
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
  const cardsWindow = useRegisterWindow(rows, listRef, 150, {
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
        className="receipt-cards register-virtual-list"
        style={{ height: cardsHeight }}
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

/** Owns the wide table virtualizer so scrolling never re-renders OrdersPage chrome. */
const OrdersTableList = memo(function OrdersTableList({
  rows,
  windowKey,
  tableCriteriaKey,
  sort,
  onSortChange,
  link,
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
  actionsFor: (row: OrderRecord) => readonly RegisterAction[];
  overdue: (row: OrderRecord) => boolean;
  footer: ReactNode;
}) {
  const listRef = useRef<HTMLTableSectionElement | null>(null);
  const tableWindow = useRegisterWindow(rows, listRef, TABLE_ROW_ESTIMATE, {
    enabled: true,
    anchorIsList: true,
    windowKey,
  });
  const tableItems = tableWindow.getVirtualItems();
  const tableBottom =
    tableWindow.getTotalSize() - (tableItems.at(-1)?.end ?? 0);
  return (
    <RegisterTable
      label="Orders"
      criteriaKey={tableCriteriaKey}
      footer={footer}
    >
      <table className="data-table">
        <thead>
          <tr>
            <SortableHeading
              column="party"
              sort={sort}
              onSortChange={onSortChange}
            >
              Party / order
            </SortableHeading>
            <th scope="col">Items / targets</th>
            <SortableHeading
              column="date"
              sort={sort}
              onSortChange={onSortChange}
              className="register-col-date"
            >
              Dates
            </SortableHeading>
            <th scope="col">Status</th>
            <th scope="col" className="register-col-actions text-right">
              Actions
            </th>
          </tr>
        </thead>
        <tbody ref={listRef}>
          <RegisterWindowRows
            items={tableItems}
            colSpan={5}
            renderRow={(virtualRow) => {
              const row = rows[virtualRow.index];
              return (
                <OrderRegisterRow
                  key={row.id}
                  row={row}
                  index={virtualRow.index}
                  isLast={virtualRow.index === rows.length - 1}
                  measure={tableWindow.measureElement}
                  link={link}
                  actionsFor={actionsFor}
                  overdue={overdue}
                />
              );
            }}
          />
          <RegisterVirtualSpacer height={tableBottom} colSpan={5} />
        </tbody>
      </table>
    </RegisterTable>
  );
});

export function OrdersPage() {
  const user = useAuth((s) => s.user);
  const canManage = canWork(user, "orders.manage");
  const companyId = useMasters((s) => s.activeCompanyId);
  const loaded = useMasters((s) => s.loaded);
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
  const rootRef = useRef<HTMLDivElement>(null);
  const suppressLayerFocusRef = useRef<() => boolean>(() => false);
  useWorkLayerMemory(rootRef, layers.length, () =>
    suppressLayerFocusRef.current(),
  );
  const { view, setView } = useRegisterView("list");
  const phone = useFormFactor();
  const { confirm, dialog } = useConfirm();
  const [search, setSearch] = useState("");
  const query = useDebouncedValue(search).trim();
  const [status, setStatus] = useState("");
  const [party, setParty] = useState("");
  const [denier, setDenier] = useState("");
  const [sort, setSort] = useState<RegisterSort<SortKey>>(sortOptions[0].sort);
  const [companyTotal, setCompanyTotal] = useState<number | undefined>(
    undefined,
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
  const previousCompany = useRef(companyId);
  useEffect(() => {
    if (previousCompany.current !== companyId) {
      previousCompany.current = companyId;
      setCompanyTotal(undefined);
    }
  }, [companyId]);
  const register = useInfiniteQuery({
    ...ordersPageQuery(accountId, criteria),
    enabled: Boolean(accountId && companyId),
    placeholderData: (previous, nextQuery) =>
      nextQuery?.queryKey[1] === accountId &&
      nextQuery?.queryKey[2] === companyId
        ? previous
        : undefined,
  });
  const pages = register.data?.pages;
  const firstPage = pages?.[0];
  useEffect(() => {
    if (!hasFilterCriteria && firstPage && !register.isPlaceholderData)
      setCompanyTotal(firstPage.summary.totalMatching);
  }, [firstPage, hasFilterCriteria, register.isPlaceholderData]);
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
    queries: detailIds.map((id) => ({
      ...orderDetailQuery(accountId, companyId, id),
      enabled: Boolean(accountId && companyId),
    })),
  });
  const detailById = useMemo(
    () => new Map(detailIds.map((id, index) => [id, detailQueries[index]])),
    [detailIds, detailQueries],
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
      void invalidateOverviewQueries(accountId, companyId);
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
  // Rows are known only further down; the status handler reaches the row
  // focus helper through this ref.
  const recoverRowFocusRef = useRef<(id: string) => void>(() => undefined);
  const undoCompletedOrder = useCallback(
    async (previousOrder: OrderRecord, completedOrder: OrderRecord) => {
      if (!canManage || statusBusyRef.current) return;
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
        // The reopen's first step landed but its second did not: the order
        // really sits at Open now, so say exactly that and reload to match.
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
    [cacheOrder, canManage, refresh, status],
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
      if (!canManage || statusBusyRef.current) return;
      statusBusyRef.current = true;
      try {
        const updated = await changeOrderStatus(order.id, {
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
    [
      cacheOrder,
      canManage,
      openCompletionReason,
      refresh,
      status,
      undoCompletedOrder,
    ],
  );
  const requestStatusChange = useCallback(
    (order: OrderRecord, target: OrderStatus) => {
      if (!canManage) {
        toastError(
          "You don't have permission to change order status. Ask the owner for access.",
        );
        return;
      }
      if (!canTransitionOrder(order, target)) {
        toastError(unsupportedOrderDropReason(target));
        return;
      }
      if (
        target === "in_progress" ||
        target === "open" ||
        target === "completed"
      ) {
        void applyOrderStatus(order, target).catch(() => undefined);
        return;
      }
      const orderNo = formatOrderNumber(order.number);
      const hasCompleted = order.lines.some(
        (line) => line.status === "completed",
      );
      const hasActive = order.lines.some(
        (line) => line.status === "open" || line.status === "in_progress",
      );
      if (hasCompleted && hasActive) {
        setCancelScopeOrder(order);
        return;
      }
      void confirm({
        title: `Cancel ${orderNo}?`,
        description: hasCompleted
          ? `All lines for ${order.partyName}, including completed lines, will be cancelled.`
          : `All active lines for ${order.partyName} will be cancelled.`,
        confirmLabel: "Cancel order",
        destructive: true,
        onConfirm: () => applyOrderStatus(order, "cancelled", "all"),
      });
    },
    [applyOrderStatus, canManage, confirm],
  );
  const clear = useCallback(() => {
    setSearch("");
    setStatus("");
    setParty("");
    setDenier("");
  }, []);
  const clearFilters = useCallback(() => {
    setStatus("");
    setParty("");
    setDenier("");
  }, []);
  const filters = useMemo(
    () => [
      // Phone owns status through the section chips above the list, so the
      // applied-filter row carries only what the Filter sheet still offers
      // there: the chips already state the chosen status.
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
    [status, phone, party, parties, denier],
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
  // Phone sections are the board's own status columns: the chip row replaces
  // the List/Board switch, and each chip drives the same status query the
  // filter sheet drives on wide, so its rows and counts are true server figures.
  const sections = useMemo<RegisterSection[]>(() => {
    const counts = firstPage
      ? {
          open: firstPage.summary.openCount,
          in_progress: firstPage.summary.inProgressCount,
          completed: firstPage.summary.completedCount,
          cancelled: firstPage.summary.cancelledCount,
        }
      : null;
    return columns.map((column) => ({
      id: column.id,
      label: column.label,
      count: counts?.[column.id],
    }));
  }, [firstPage]);
  const sectionTotal = firstPage
    ? firstPage.summary.openCount +
      firstPage.summary.inProgressCount +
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
        value: firstPage ? fmtInt(firstPage.summary.openCount) : undefined,
      },
      {
        label: "In progress",
        value: firstPage
          ? fmtInt(firstPage.summary.inProgressCount)
          : undefined,
      },
      {
        label: "Completed",
        value: firstPage ? fmtInt(firstPage.summary.completedCount) : undefined,
      },
      // Cancelled is a status of its own, so it reads as its own figure
      // instead of a note under Completed that looked like part of it.
      {
        label: "Cancelled",
        value: firstPage ? fmtInt(firstPage.summary.cancelledCount) : undefined,
      },
    ],
    [firstPage],
  );
  const open = useCallback(
    (id: string) => appendLayer({ kind: "detail", id }),
    [appendLayer],
  );
  const history = useCallback(
    (id: string) => appendLayer({ kind: "history", id }),
    [appendLayer],
  );
  const today = todayIso();
  const overdue = useCallback(
    (row: OrderRecord) =>
      Boolean(row.dueDate) &&
      (row.dueDate ?? "") < today &&
      (row.status === "open" || row.status === "in_progress"),
    [today],
  );
  const link = useCallback(
    (row: OrderRecord) => (
      <button
        type="button"
        className="record-link"
        aria-label={`Details for ${formatOrderNumber(row.number)} · ${row.partyName}`}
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
      if (canManage) {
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
          const showCompleteDirectly =
            (row.status === "in_progress" || !phone) &&
            canTransitionOrder(row, "completed");
          const completeAction: RegisterAction = {
            label: "Complete",
            name: `Complete ${num}`,
            icon: Check,
            onSelect: () => requestStatusChange(row, "completed"),
          };
          const changeStatusAction: RegisterAction = {
            label: "Change status",
            name: `Change status for ${num}`,
            icon: ArrowRightLeft,
            onSelect: () => setStatusPickerOrder(row),
          };
          // Complete leads wherever it shows, so every row reads the same.
          if (showCompleteDirectly) list.push(completeAction);
          list.push(changeStatusAction);
        }
      }
      list.push({
        label: "History",
        name: `Change history for ${num}`,
        icon: RotateCcwClock,
        onSelect: () => history(row.id),
      });
      return list;
    },
    [canManage, history, phone, requestStatusChange],
  );
  const renderBoardCard = useCallback(
    (row: OrderRecord) => ({
      title: link(row),
      titleText: `${formatOrderNumber(row.number)} · ${row.partyName}`,
      meta: `${formatOrderNumber(row.number)} · ${fmtDay(row.date)} · ${
        row.dueDate ? `Due ${fmtDay(row.dueDate)}` : "No due date"
      }`,
      quantity: orderLineSummary(row),
      status: overdue(row) ? (
        <Badge variant="destructive" className="status-badge">
          Overdue
        </Badge>
      ) : undefined,
    }),
    [link, overdue],
  );
  const dragMovesFor = useCallback(
    (row: OrderRecord) =>
      canManage
        ? columns
            .filter(
              (column) =>
                column.id !== row.status && canTransitionOrder(row, column.id),
            )
            .map((column) => ({
              targetId: column.id,
              label: transitionActionLabel(column.id),
              onMove: () => requestStatusChange(row, column.id),
            }))
        : [],
    [canManage, requestStatusChange],
  );
  const onUnsupportedDrop = useCallback(
    (_row: OrderRecord, targetId: string) => {
      if (!canManage) {
        toastError(
          "You don't have permission to change order status. Ask the owner for access.",
        );
        return;
      }
      toastError(unsupportedOrderDropReason(targetId as OrderStatus));
    },
    [canManage],
  );
  const pickerTransitions = useMemo(() => {
    if (!statusPickerOrder) return [];
    return columns.filter(
      (column) =>
        column.id !== statusPickerOrder.status &&
        canTransitionOrder(statusPickerOrder, column.id),
    );
  }, [statusPickerOrder]);
  // One set of status actions for both presentations: the phone island and the
  // compact centered wide popup share labels, variants and behavior exactly.
  const statusPickerTitle = statusPickerOrder
    ? `Change status · ${formatOrderNumber(statusPickerOrder.number)}`
    : "Change status";
  const statusPickerOptions = statusPickerOrder ? (
    <div className="action-sheet-options">
      {pickerTransitions.map((column) => (
        <Button
          key={column.id}
          type="button"
          variant={
            column.id === "cancelled" ? "destructive-outline" : "outline"
          }
          onClick={() => {
            const target = statusPickerOrder;
            setStatusPickerOrder(null);
            requestStatusChange(target, column.id);
          }}
        >
          {transitionActionLabel(column.id)}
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
            title="Orders"
            action={
              <>
                {canManage && (
                  <PagePrimaryAction
                    disabled={!companyId}
                    onClick={() => appendLayer({ kind: "new" })}
                    icon={<Plus aria-hidden />}
                    label="New order"
                  />
                )}
              </>
            }
          />
          {loaded && companies.length === 0 ? (
            <RegisterCard>
              <Empty className="register-empty">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Building2 aria-hidden />
                  </EmptyMedia>
                  <EmptyTitle>Add a company first</EmptyTitle>
                  <EmptyDescription>
                    Orders belong to a company.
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
            <>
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
              <MetricStrip
                className="register-summary"
                label="Order summary"
                filtered={hasFilterCriteria}
                pending={register.isPlaceholderData}
                metrics={metrics}
              />
              <section ref={registerSectionRef} className="register-section">
                <RegisterToolbar
                  loading={!firstPage}
                  title="Orders"
                  count={firstPage?.summary.totalMatching}
                  total={
                    companyTotal ??
                    (hasFilterCriteria
                      ? undefined
                      : firstPage?.summary.totalMatching)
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
                  viewControl={
                    <RegisterViewControl value={view} onChange={setView} />
                  }
                >
                  {/* Phone's status control is the section chip row above the
                      list, so the Filter sheet there holds only the remaining
                      fields instead of a second status picker. */}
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
                {/* Phone picks the order status from the chip strip above the
                    card, never from inside the card itself. */}
                {phone && firstPage && (rows.length > 0 || status) && (
                  <RegisterSectionChips
                    label="Order sections"
                    sections={sections}
                    value={status || "all"}
                    onChange={(next) => setStatus(next === "all" ? "" : next)}
                    allCount={sectionTotal}
                  />
                )}
                <RegisterCard>
                  {!firstPage && !error ? (
                    <DelayedSkeleton
                      reserve={
                        <div className="register-loading-reserve" aria-hidden />
                      }
                    >
                      <RegisterRowsSkeleton
                        kind="orders"
                        view={phone ? "list" : view}
                      />
                    </DelayedSkeleton>
                  ) : firstPage && rows.length === 0 ? (
                    filters.length || status || search ? (
                      <RegisterNoMatches onClear={clear} />
                    ) : (
                      <Empty className="register-empty">
                        <EmptyHeader>
                          <EmptyMedia variant="icon">
                            <ClipboardList aria-hidden />
                          </EmptyMedia>
                          <EmptyTitle>No orders yet</EmptyTitle>
                          <EmptyDescription>
                            Party orders with denier, color and targets appear
                            here.
                          </EmptyDescription>
                        </EmptyHeader>
                      </Empty>
                    )
                  ) : (
                    <RegisterViewPanel view={phone ? "list" : view}>
                      {listHeader}
                      {!phone && view === "board" ? (
                        <>
                          <RegisterBoard
                            label="Orders board, loaded orders"
                            columns={columns}
                            records={rows}
                            columnFor={orderColumn}
                            recordName={orderName}
                            renderCard={renderBoardCard}
                            actionsFor={actionsFor}
                            dragMovesFor={dragMovesFor}
                            onUnsupportedDrop={onUnsupportedDrop}
                          />
                          {footer}
                        </>
                      ) : phone ? (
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
                          actionsFor={actionsFor}
                          overdue={overdue}
                          footer={footer}
                        />
                      )}
                    </RegisterViewPanel>
                  )}
                </RegisterCard>
              </section>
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
            // Wide rows open the same actions in a compact centered popup
            // instead of sliding a phone island up from the screen edge.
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
      </div>
      {layers.map((layer, index) => {
        const visible = index === layers.length - 1;
        const props = {
          hidden: !visible,
          inert: !visible,
          className: "work-page-host",
        };
        const back = () => closeLayers(index);
        if (layer.kind === "new")
          return (
            <div key={`new-${index}`} {...props}>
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
              ) : (
                companyId &&
                canManage && (
                  <OrderForm
                    companyId={companyId}
                    order={null}
                    onBack={back}
                    onSaved={saved}
                  />
                )
              )}
            </div>
          );
        const detail = detailById.get(layer.id);
        const detailData = detail?.data;
        const record =
          detailData?.companyId === companyId ? detailData : undefined;
        const recordFailure = detail?.error
          ? orderLoadFailure(detail.error)
          : null;
        const recordMissing = recordFailure?.kind === "missing";
        const recordError =
          recordFailure?.kind === "error" ? recordFailure.message : null;
        return (
          <div key={`${layer.kind}-${layer.id}-${index}`} {...props}>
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
              <OrderNotAvailablePage onBack={back} />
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
              <WorkLayerSkeleton
                width={layer.kind === "edit" ? "form" : "compact"}
                hasDescription={layer.kind !== "edit"}
                title={layer.kind === "history" ? "Change history" : undefined}
                actionLabel={
                  layer.kind === "edit" && canManage
                    ? "Save changes"
                    : undefined
                }
                onBack={back}
              />
            ) : layer.kind === "detail" ? (
              <OrderDetailsPage
                order={record}
                canManage={canManage}
                onBack={back}
                onEdit={() => appendLayer({ kind: "edit", id: layer.id })}
                onHistory={() => history(layer.id)}
                onUpdated={(order) => {
                  cacheOrder(order);
                  refresh();
                }}
                initialReasonDraft={
                  reasonDraft?.orderId === record.id ? reasonDraft : null
                }
                onConsumeReasonDraft={consumeReasonDraft}
                onUndoCompleted={undoCompletedOrder}
                onOpenReason={openCompletionReason}
                onDeleted={() => {
                  recoverRowFocus(layer.id);
                  appQueryClient.removeQueries({
                    queryKey: orderDetailQuery(accountId, companyId, layer.id)
                      .queryKey,
                  });
                  closeLayers(0);
                  refresh();
                }}
                onReload={async () => {
                  await detail?.refetch();
                }}
              />
            ) : layer.kind === "edit" && !canManage ? (
              <WorkPage id="order-access" title="Order" onBack={back}>
                <ScreenNotice tone="error">
                  You do not have permission to edit orders.
                </ScreenNotice>
              </WorkPage>
            ) : layer.kind === "edit" ? (
              <OrderForm
                companyId={companyId}
                order={record}
                onBack={back}
                onReloaded={cacheOrder}
                onSaved={saved}
              />
            ) : (
              <Suspense
                fallback={
                  <WorkLayerSkeleton
                    width="compact"
                    hasDescription
                    title="Change history"
                    onBack={back}
                  />
                }
              >
                <OrderHistoryPage
                  order={record}
                  canRestore={canManage && canWork(user, "history.restore")}
                  onBack={back}
                  onRestored={saved}
                />
              </Suspense>
            )}
          </div>
        );
      })}
    </>
  );
}
