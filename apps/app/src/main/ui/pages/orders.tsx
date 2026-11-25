import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowRightLeft,
  Building2,
  ClipboardList,
  History,
  Info,
  Plus,
} from "lucide-react";
import {
  canWork,
  fmtDay,
  fmtKg,
  formatOrderNumber,
  type OrderPage,
  type OrderRecord,
  type OrderStatus,
} from "@kataria-syntex/shared";
import {
  friendlyError,
  toastError,
  toastSuccess,
  useAuth,
  type RegisterSort,
} from "@kataria-syntex/app-core";
import { appQueryClient } from "@/lib/query";
import { changeOrderStatus, fetchOrder, listOrders } from "@/lib/business-api";
import { useMasters } from "@/store/masters";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { LoadingButton } from "@/ui/components/loading-button";
import { PageLayout } from "@/ui/components/page-layout";
import { PageHeader } from "@/ui/components/page-header";
import { MetricStrip } from "@/ui/components/metric-strip";
import { OrderForm } from "@/ui/components/order-form";
import {
  OrderDetailsPage,
  orderStatusLabel,
  orderTypeLabel,
} from "@/ui/components/order-details";
import { OrderHistoryPage } from "@/ui/components/order-history";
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
import { RegisterRowsSkeleton } from "@/ui/components/register-loading";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
import { QueryMore } from "@/ui/components/query-more";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { FieldActionSheet } from "@/ui/components/ui/action-sheet";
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
import { useFormFactor } from "@/ui/hooks/use-form-factor";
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

const orderColumn = (row: OrderRecord) => row.status;
const orderName = (row: OrderRecord) => formatOrderNumber(row.number);

type SortKey = "date" | "due" | "party" | "number";
const sortOptions: RegisterSortOption<SortKey>[] = [
  { label: "Order date (newest)", sort: { key: "date", direction: "desc" } },
  { label: "Order date (oldest)", sort: { key: "date", direction: "asc" } },
  { label: "Due date", sort: { key: "due", direction: "asc" } },
  { label: "Party A–Z", sort: { key: "party", direction: "asc" } },
  { label: "Order number", sort: { key: "number", direction: "asc" } },
];

export function orderStatusVariant(status: OrderStatus) {
  if (status === "in_progress") return "warning" as const;
  if (status === "completed") return "success" as const;
  if (status === "cancelled") return "secondary" as const;
  return "default" as const;
}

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

function lineSummary(order: OrderRecord) {
  const line = order.lines[0];
  if (!line) return "No items";
  return [
    line.denier,
    line.colorName || "Undyed",
    line.targetKg === null ? null : `Target ~${fmtKg(line.targetKg)} kg`,
    line.targetCones === null ? null : `Target ${line.targetCones} cones`,
    order.lines.length > 1 ? `+ ${order.lines.length - 1} more` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

function OrderStatusBadge({ status }: { status: OrderStatus }) {
  return (
    <Badge
      variant={orderStatusVariant(status)}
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
          <div className="receipt-identity">{link(row)}</div>
          <p>{lineSummary(row)}</p>
          <p className="register-record-secondary">
            {fmtDay(row.date)} ·{" "}
            {row.dueDate ? `Due ${fmtDay(row.dueDate)}` : "No due date"}
            {row.orderType ? ` · ${orderTypeLabel(row.orderType)}` : ""}
            {overdue(row) && (
              <span className="text-destructive"> · Overdue</span>
            )}
          </p>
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
    <tr data-index={index} ref={measure}>
      <td>{link(row)}</td>
      <td>{lineSummary(row)}</td>
      <td className="tabular-nums whitespace-nowrap">
        <p>{fmtDay(row.date)}</p>
        <p className="table-secondary">
          {row.dueDate ? `Due ${fmtDay(row.dueDate)}` : "No due date"}
          {overdue(row) && <span className="text-destructive"> · Overdue</span>}
        </p>
      </td>
      <td>
        <div className="register-badges">
          <OrderStatusBadge status={row.status} />
        </div>
        {row.orderType && (
          <p className="table-secondary">{orderTypeLabel(row.orderType)}</p>
        )}
      </td>
      <td className="register-col-actions">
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
  const [params, setParams] = useSearchParams();
  const layers = useMemo(
    () => stack.parse(params.get(WORK_LAYER_PARAM)),
    [params],
  );
  const { appendLayer, closeLayers, replaceLayers } = useWorkLayers(
    stack,
    setParams,
  );
  const rootRef = useRef<HTMLDivElement>(null);
  useWorkLayerMemory(rootRef, layers.length);
  const { view, setView } = useRegisterView("list");
  const phone = useFormFactor();
  const { confirm, dialog } = useConfirm();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [party, setParty] = useState("");
  const [denier, setDenier] = useState("");
  const [sort, setSort] = useState<RegisterSort<SortKey>>(sortOptions[0].sort);
  const [page, setPage] = useState<OrderPage | null>(null);
  const [companyTotal, setCompanyTotal] = useState<number | undefined>(
    undefined,
  );
  const [error, setError] = useState<string | null>(null);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [tick, setTick] = useState(0);
  const [records, setRecords] = useState<Record<string, OrderRecord>>({});
  const [recordError, setRecordError] = useState<string | null>(null);
  const [statusPickerOrder, setStatusPickerOrder] =
    useState<OrderRecord | null>(null);
  const [cancelScopeOrder, setCancelScopeOrder] = useState<OrderRecord | null>(
    null,
  );
  const [cancelBusy, setCancelBusy] = useState<"remaining" | "all" | null>(
    null,
  );
  const statusBusyRef = useRef(false);
  const seq = useRef(0);
  const morePending = useRef(false);
  useEffect(() => {
    void useMasters
      .getState()
      .load()
      .catch((e: unknown) => setError(friendlyError(e)));
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const hasFilterCriteria = Boolean(status || party || denier || query);
  const criteria = useMemo(
    () => ({
      companyId: companyId ?? "",
      status: (status || undefined) as OrderStatus | undefined,
      partyId: party || undefined,
      denier: denier || undefined,
      q: query || undefined,
    }),
    [companyId, status, party, denier, query],
  );
  const criteriaKey = JSON.stringify(criteria);
  const accountId = user?.id;
  const scopeKey = JSON.stringify([accountId, criteriaKey]);
  const previousCriteria = useRef(scopeKey);
  const previousCompany = useRef(companyId);
  useEffect(() => {
    if (previousCompany.current !== companyId) {
      previousCompany.current = companyId;
      setCompanyTotal(undefined);
    }
  }, [companyId]);
  useEffect(() => {
    if (previousCriteria.current !== scopeKey) {
      previousCriteria.current = scopeKey;
      setPage(null);
    }
    const sequence = seq;
    const current = ++sequence.current;
    if (!companyId || !accountId) {
      setPage(null);
      return;
    }
    setError(null);
    setMoreError(null);
    const queryKey = ["orders", accountId, criteriaKey];
    const cached = appQueryClient.getQueryData<OrderPage>(queryKey);
    if (cached) {
      setPage(cached);
      if (!hasFilterCriteria) setCompanyTotal(cached.summary.totalMatching);
    }
    void appQueryClient
      .fetchQuery({ queryKey, queryFn: () => listOrders(criteria) })
      .then((result) => {
        if (seq.current === current) {
          setPage(result);
          if (!hasFilterCriteria) setCompanyTotal(result.summary.totalMatching);
        }
      })
      .catch((e: unknown) => {
        if (seq.current === current) setError(friendlyError(e));
      });
    return () => {
      sequence.current++;
    };
  }, [
    accountId,
    companyId,
    criteria,
    criteriaKey,
    hasFilterCriteria,
    scopeKey,
    tick,
  ]);

  const loadMore = useCallback(async () => {
    if (!page?.nextCursor || morePending.current) return;
    const current = seq.current;
    morePending.current = true;
    setMore(true);
    setMoreError(null);
    try {
      const next = await listOrders({ ...criteria, cursor: page.nextCursor });
      if (current === seq.current)
        setPage((old) => {
          if (!old) return old;
          const loadedIds = new Set(old.orders.map((row) => row.id));
          return {
            ...next,
            orders: [
              ...old.orders,
              ...next.orders.filter((row) => !loadedIds.has(row.id)),
            ],
          };
        });
    } catch (e) {
      if (current === seq.current) setMoreError(friendlyError(e));
    } finally {
      morePending.current = false;
      setMore(false);
    }
  }, [page?.nextCursor, criteria]);
  const active = layers.at(-1);
  const activeId = active && active.kind !== "new" ? active.id : null;
  const reloadRecord = useCallback(
    async (id: string) => {
      if (!companyId) return;
      const order = await fetchOrder(companyId, id);
      setRecords((old) => ({ ...old, [id]: order }));
      setRecordError(null);
    },
    [companyId],
  );
  useEffect(() => {
    if (!activeId || !companyId) return;
    let live = true;
    setRecordError(null);
    void fetchOrder(companyId, activeId)
      .then((order) => {
        if (live) setRecords((old) => ({ ...old, [order.id]: order }));
      })
      .catch((e: unknown) => {
        if (live) setRecordError(friendlyError(e));
      });
    return () => {
      live = false;
    };
  }, [activeId, companyId]);
  const refresh = useCallback(() => {
    seq.current++;
    if (!companyId) {
      void useMasters
        .getState()
        .load()
        .catch((e: unknown) => setError(friendlyError(e)));
    }
    void (async () => {
      await appQueryClient.cancelQueries({ queryKey: ["orders"] });
      await appQueryClient.invalidateQueries({
        queryKey: ["orders"],
        refetchType: "none",
      });
      setTick((n) => n + 1);
    })();
  }, [companyId]);
  const saved = (order: OrderRecord) => {
    setRecords((old) => ({ ...old, [order.id]: order }));
    replaceLayers([{ kind: "detail", id: order.id }]);
    refresh();
  };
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
        setRecords((old) => ({ ...old, [updated.id]: updated }));
        setPage((old) =>
          old
            ? {
                ...old,
                orders: old.orders.map((item) =>
                  item.id === updated.id ? updated : item,
                ),
              }
            : old,
        );
        toastSuccess(
          `${formatOrderNumber(updated.number)} marked ${orderStatusLabel(updated.status).toLowerCase()}.`,
        );
        refresh();
      } catch (failure) {
        toastError(friendlyError(failure, "Could not update order status."));
        refresh();
        throw failure;
      } finally {
        statusBusyRef.current = false;
      }
    },
    [canManage, refresh],
  );
  const requestStatusChange = useCallback(
    (order: OrderRecord, target: OrderStatus) => {
      if (!canManage) {
        toastError("You don't have permission to change order status.");
        return;
      }
      if (!canTransitionOrder(order, target)) {
        toastError(unsupportedOrderDropReason(target));
        return;
      }
      if (target === "in_progress" || target === "open") {
        void applyOrderStatus(order, target).catch(() => undefined);
        return;
      }
      const orderNo = formatOrderNumber(order.number);
      if (target === "completed") {
        void confirm({
          title: `Complete ${orderNo}?`,
          description: `Open and in-progress lines for ${order.partyName} will be marked completed.`,
          confirmLabel: "Complete",
          onConfirm: () => applyOrderStatus(order, "completed"),
        });
        return;
      }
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
  const clear = () => {
    setSearch("");
    setStatus("");
    setParty("");
    setDenier("");
  };
  const filters = [
    ...(status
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
  ];
  const rows = useMemo(
    () =>
      [...(page?.orders ?? [])].sort((a, b) => {
        const v =
          sort.key === "number"
            ? a.number - b.number
            : sort.key === "party"
              ? a.partyName.localeCompare(b.partyName)
              : sort.key === "due"
                ? (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999")
                : a.date.localeCompare(b.date);
        return sort.direction === "desc" ? -v : v;
      }),
    [page, sort],
  );
  const windowSentinel = useRef<HTMLDivElement>(null);
  const tableWindow = useRegisterWindow(
    rows,
    windowSentinel,
    TABLE_ROW_ESTIMATE,
    { enabled: view === "list" && !phone },
  );
  const cardsWindow = useRegisterWindow(rows, windowSentinel, 150, {
    enabled: view === "list" && phone,
  });
  const tableItems = tableWindow.getVirtualItems();
  const cardsItems = cardsWindow.getVirtualItems();
  const tableBottom =
    tableWindow.getTotalSize() - (tableItems.at(-1)?.end ?? 0);
  const open = useCallback(
    (id: string) => appendLayer({ kind: "detail", id }),
    [appendLayer],
  );
  const history = useCallback(
    (id: string) => appendLayer({ kind: "history", id }),
    [appendLayer],
  );
  const today = new Date().toLocaleDateString("en-CA");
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
        onClick={() => open(row.id)}
      >
        <span className="record-id">{formatOrderNumber(row.number)}</span> ·{" "}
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
        list.push({
          label: "Change status",
          name: `Change status for ${num}`,
          icon: ArrowRightLeft,
          onSelect: () => setStatusPickerOrder(row),
        });
      }
      list.push({
        label: "History",
        name: `History for ${num}`,
        icon: History,
        onSelect: () => history(row.id),
      });
      return list;
    },
    [canManage, history],
  );
  const renderBoardCard = useCallback(
    (row: OrderRecord) => ({
      title: link(row),
      titleText: `${formatOrderNumber(row.number)} · ${row.partyName}`,
      meta: `${fmtDay(row.date)} · ${
        row.dueDate ? `Due ${fmtDay(row.dueDate)}` : "No due date"
      }`,
      quantity: lineSummary(row),
      detail: row.orderType ? orderTypeLabel(row.orderType) : undefined,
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
        toastError("You don't have permission to change order status.");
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
  const footer = (
    <>
      <div ref={windowSentinel} aria-hidden="true" />
      {moreError && (
        <ScreenNotice
          tone="error"
          action={
            <Button size="sm" variant="outline" onClick={() => void loadMore()}>
              Retry
            </Button>
          }
        >
          {moreError}
        </ScreenNotice>
      )}
      <QueryMore
        active={Boolean(page?.nextCursor) && !moreError && layers.length === 0}
        loading={more}
        load={loadMore}
        loadingLabel="orders"
      />
      {page && !page.nextCursor && rows.length > 0 && (
        <div className="register-reveal-end">
          <p>
            {rows.length === 1
              ? "1 record"
              : `Showing all ${rows.length.toLocaleString("en-IN")} records`}
          </p>
        </div>
      )}
    </>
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
                  <Button
                    shape="capsule"
                    className="page-primary-action"
                    aria-label="New order"
                    disabled={!companyId}
                    onClick={() => appendLayer({ kind: "new" })}
                  >
                    <Plus aria-hidden />
                    <span>New order</span>
                  </Button>
                )}
              </>
            }
          />
          {loaded && companies.length === 0 ? (
            <RegisterCard>
              <Empty className="m-3 border-0 md:m-4">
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
                      Retry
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
                metrics={[
                  {
                    label: "Open",
                    value: page?.summary.openCount.toLocaleString("en-IN"),
                  },
                  {
                    label: "In progress",
                    value:
                      page?.summary.inProgressCount.toLocaleString("en-IN"),
                  },
                  {
                    label: "Completed",
                    value: page?.summary.completedCount.toLocaleString("en-IN"),
                  },
                ]}
              />
              <section className="register-section">
                <RegisterToolbar
                  title="Order register"
                  count={page?.summary.totalMatching}
                  total={
                    companyTotal ??
                    (hasFilterCriteria
                      ? undefined
                      : page?.summary.totalMatching)
                  }
                  search={search}
                  onSearchChange={setSearch}
                  searchLabel="Search orders"
                  placeholder="Search orders"
                  sort={sort}
                  sortOptions={sortOptions}
                  onSortChange={setSort}
                  filters={filters}
                  onClearFilters={() => {
                    setStatus("");
                    setParty("");
                    setDenier("");
                  }}
                  onClearAll={clear}
                  viewControl={
                    <RegisterViewControl value={view} onChange={setView} />
                  }
                >
                  <RegisterFilterField
                    label="Status"
                    value={status}
                    options={[
                      { value: "", label: "All" },
                      ...columns.map((x) => ({ value: x.id, label: x.label })),
                    ]}
                    onChange={setStatus}
                  />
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
                {page?.nextCursor &&
                  (sort.key !== "date" || sort.direction !== "desc") && (
                    <div className="register-note" role="status">
                      <Info aria-hidden />
                      <p>
                        Showing {page.orders.length} of{" "}
                        {page.summary.totalMatching} matching orders; scroll to
                        load remaining orders before sorting all.
                      </p>
                    </div>
                  )}
                <RegisterCard>
                  {!page && !error ? (
                    <DelayedSkeleton>
                      <RegisterRowsSkeleton kind="orders" view={view} />
                    </DelayedSkeleton>
                  ) : page && rows.length === 0 ? (
                    filters.length || search ? (
                      <RegisterNoMatches onClear={clear} />
                    ) : (
                      <Empty className="m-3 border-0 md:m-4">
                        <EmptyHeader>
                          <EmptyMedia variant="icon">
                            <ClipboardList aria-hidden />
                          </EmptyMedia>
                          <EmptyTitle>No orders yet</EmptyTitle>
                          <EmptyDescription>
                            Record a party order to track denier, color and
                            targets.
                          </EmptyDescription>
                        </EmptyHeader>
                        {canManage && companyId && (
                          <EmptyContent>
                            <Button
                              onClick={() => appendLayer({ kind: "new" })}
                            >
                              <Plus aria-hidden />
                              New order
                            </Button>
                          </EmptyContent>
                        )}
                      </Empty>
                    )
                  ) : (
                    <RegisterViewPanel view={view}>
                      {view === "board" ? (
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
                        <>
                          <ul
                            className="receipt-cards register-virtual-list"
                            style={{ height: cardsWindow.getTotalSize() }}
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
                      ) : (
                        <RegisterTable
                          label="Orders"
                          criteriaKey={JSON.stringify([criteria, sort])}
                          footer={footer}
                        >
                          <table className="data-table">
                            <thead>
                              <tr>
                                <th scope="col">Order / Party</th>
                                <th scope="col">Items / Targets</th>
                                <th scope="col" className="register-col-date">
                                  Dates
                                </th>
                                <th scope="col">Status</th>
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
                                colSpan={5}
                                renderRow={(virtualRow) => {
                                  const row = rows[virtualRow.index];
                                  return (
                                    <OrderRegisterRow
                                      key={row.id}
                                      row={row}
                                      index={virtualRow.index}
                                      isLast={
                                        virtualRow.index === rows.length - 1
                                      }
                                      measure={tableWindow.measureElement}
                                      link={link}
                                      actionsFor={actionsFor}
                                      overdue={overdue}
                                    />
                                  );
                                }}
                              />
                              <RegisterVirtualSpacer
                                height={tableBottom}
                                colSpan={5}
                              />
                            </tbody>
                          </table>
                        </RegisterTable>
                      )}
                    </RegisterViewPanel>
                  )}
                </RegisterCard>
              </section>
            </>
          )}
          {dialog}
          <FieldActionSheet
            open={statusPickerOrder !== null}
            onOpenChange={(next) => {
              if (!next) setStatusPickerOrder(null);
            }}
            title={
              statusPickerOrder
                ? `Change status · ${formatOrderNumber(statusPickerOrder.number)}`
                : "Change status"
            }
          >
            {statusPickerOrder && (
              <div className="register-menu">
                {pickerTransitions.map((column) => (
                  <Button
                    key={column.id}
                    type="button"
                    variant="outline"
                    className="register-menu-item"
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
                  variant="ghost"
                  className="register-menu-item"
                  onClick={() => {
                    const id = statusPickerOrder.id;
                    setStatusPickerOrder(null);
                    open(id);
                  }}
                >
                  Open order details
                </Button>
              </div>
            )}
          </FieldActionSheet>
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
                  variant="outline"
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
                      <Button variant="outline" onClick={refresh}>
                        Retry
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
        const cached = records[layer.id];
        const record = cached?.companyId === companyId ? cached : undefined;
        return (
          <div key={`${layer.kind}-${layer.id}-${index}`} {...props}>
            {!companyId && error && visible ? (
              <WorkPage id="order-error" title="Order" onBack={back}>
                <ScreenNotice
                  tone="error"
                  action={
                    <Button variant="outline" onClick={refresh}>
                      Retry
                    </Button>
                  }
                >
                  {error}
                </ScreenNotice>
              </WorkPage>
            ) : recordError && visible ? (
              <WorkPage id="order-error" title="Order" onBack={back}>
                <ScreenNotice
                  tone="error"
                  action={
                    <Button
                      variant="outline"
                      onClick={() =>
                        void reloadRecord(layer.id).catch((e: unknown) =>
                          setRecordError(friendlyError(e)),
                        )
                      }
                    >
                      Retry
                    </Button>
                  }
                >
                  {recordError}
                </ScreenNotice>
              </WorkPage>
            ) : !record || !companyId ? (
              <WorkLayerSkeleton
                width={layer.kind === "edit" ? "form" : "compact"}
              />
            ) : layer.kind === "detail" ? (
              <OrderDetailsPage
                order={record}
                canManage={canManage}
                onBack={back}
                onEdit={() => appendLayer({ kind: "edit", id: layer.id })}
                onHistory={() => history(layer.id)}
                onUpdated={(order) => {
                  setRecords((old) => ({ ...old, [order.id]: order }));
                  refresh();
                }}
                onDeleted={() => {
                  closeLayers(0);
                  refresh();
                }}
                onReload={() => reloadRecord(layer.id)}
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
                onReloaded={(latest) =>
                  setRecords((old) => ({ ...old, [latest.id]: latest }))
                }
                onSaved={saved}
              />
            ) : (
              <OrderHistoryPage
                orderId={record.id}
                orderNumber={record.number}
                canRestore={canManage && canWork(user, "history.restore")}
                onBack={back}
                onRestored={saved}
              />
            )}
          </div>
        );
      })}
    </>
  );
}
