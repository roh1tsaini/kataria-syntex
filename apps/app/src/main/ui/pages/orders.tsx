import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Ban,
  Check,
  ClipboardList,
  PencilLine,
  Plus,
  RotateCcw,
  type LucideIcon,
} from "lucide-react";
import { useInfiniteQuery, useQueries } from "@tanstack/react-query";
import { fmtDay, fmtInt } from "@kataria-syntex/shared/format";
import type { OrderStatus } from "@kataria-syntex/shared/orders-core";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import type { OrderRowItem } from "@kataria-syntex/shared/job-work-flow";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { rangeDays, type DateRange } from "@kataria-syntex/app-core/date-range";
import type { RegisterSort } from "@kataria-syntex/app-core/registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastSuccess } from "@kataria-syntex/app-core/toast";
import { lazyRoute } from "@/lib/lazy-route";
import { appQueryClient, keepRowsWhen, registerAccountKey } from "@/lib/query";
import { invalidateFlowQueries } from "@/lib/job-work-flow-queries";
import { orderDetailQuery, ordersPageQuery } from "@/lib/orders-queries";
import { recordGone } from "@/lib/record-gone";
import { useMasters } from "@/store/masters";
import { cn } from "@/ui/lib/cn";
import { ORDER_NOUN } from "@/ui/lib/register-nouns";
import {
  createWorkLayers,
  isWorkLayerId,
  useWorkLayers,
  WORK_LAYER_PARAM,
} from "@/ui/lib/work-layers";
import { useAccess } from "@/ui/hooks/use-access";
import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { useFormFactor, useWideLayout } from "@/ui/hooks/use-form-factor";
import { useIdlePreload } from "@/ui/hooks/use-idle-preload";
import { useLiveSearchParams } from "@/ui/hooks/use-live-search-params";
import { useOrderStatus } from "@/ui/hooks/use-order-status";
import { useRestartState } from "@/ui/hooks/use-restart-state";
import { useRowFocusRecovery } from "@/ui/hooks/use-row-focus-recovery";
import { slashTitle } from "@/ui/components/heading-text";
import { RecordUnavailable } from "@/ui/components/record-unavailable";
import { LazyWorkLayer, WorkLayerError } from "@/ui/components/lazy-work-layer";
import {
  orderYarnLabel,
  orderTotalOrdered,
} from "@/ui/components/order-board/order-row-helpers";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { PagePrimaryAction } from "@/ui/components/page-primary-action";
import { PageSettingsButton } from "@/ui/components/page-settings-button";
import {
  RegisterActions,
  RegisterCard,
  RegisterCardActions,
  RegisterCardFacts,
  RegisterCardHeader,
} from "@/ui/components/register-card";
import {
  CompanyNeeded,
  RegisterEmpty,
  RegisterError,
  RegisterFilterField,
  RegisterNoMatches,
  RegisterToolbar,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
import {
  RegisterCardList,
  RegisterTableList,
} from "@/ui/components/register-list";
import { RegisterRowsSkeleton } from "@/ui/components/register-loading";
import { SectionChips } from "@/ui/components/register-sections";
import {
  RegisterServerEnd,
  RegisterServerStart,
} from "@/ui/components/register-server-end";
import { LoadErrorNotice } from "@/ui/components/ui/load-error-notice";
import {
  FormLayerSkeleton,
  OrderDetailsSkeleton,
  OrderSettingsSkeleton,
} from "@/ui/components/work-layer-skeleton";
import { WorkLayerStack } from "@/ui/components/work-layer-stack";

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
const OrderSettingsPage = lazyRoute(() =>
  import("@/ui/components/order-settings").then((module) => ({
    default: module.OrderSettingsPage,
  })),
);
const preloadOrderDetails = () => {
  void OrderDetailsPage.preload().catch(() => {});
};
const preloadOrderSettings = () => {
  void OrderSettingsPage.preload().catch(() => {});
};
const ORDER_LAYERS = [OrderForm, OrderDetailsPage];

type Layer =
  | { kind: "new" }
  | { kind: "settings" }
  | { kind: "detail" | "edit"; id: string };

const stack = createWorkLayers<Layer>(
  (part) => {
    if (part === "new") return { kind: "new" };
    if (part === "settings") return { kind: "settings" };
    const match = /^(detail|edit):(.+)$/.exec(part);
    return match && isWorkLayerId(match[2])
      ? { kind: match[1] as "detail" | "edit", id: match[2] }
      : null;
  },
  (layer) =>
    layer.kind === "new" || layer.kind === "settings"
      ? layer.kind
      : `${layer.kind}:${layer.id}`,
);

const STATUSES = [
  { id: "open", label: "Open", empty: "No open orders" },
  { id: "completed", label: "Completed", empty: "No completed orders" },
  { id: "cancelled", label: "Cancelled", empty: "No cancelled orders" },
] as const satisfies readonly {
  id: OrderStatus;
  label: string;
  empty: string;
}[];

type SortKey = "date" | "party" | "number";
const sortOptions: RegisterSortOption<SortKey>[] = [
  { label: "Date: newest first", sort: { key: "date", direction: "desc" } },
  { label: "Date: oldest first", sort: { key: "date", direction: "asc" } },
  { label: "Party: A to Z", sort: { key: "party", direction: "asc" } },
  { label: "Party: Z to A", sort: { key: "party", direction: "desc" } },
  { label: "Order number: A to Z", sort: { key: "number", direction: "asc" } },
  { label: "Order number: Z to A", sort: { key: "number", direction: "desc" } },
];

const TABLE_HEAD = (
  <>
    <th scope="col">Order / Party</th>
    <th scope="col">Yarn</th>
    <th scope="col">Date</th>
    <th scope="col" className="text-right">
      Ordered
    </th>
  </>
);

const TABLE_HEAD_ACTIONS = (
  <>
    {TABLE_HEAD}
    <th scope="col" className="register-col-actions text-right">
      Actions
    </th>
  </>
);

type OrderCounts = Record<`${OrderStatus}Count`, number>;

/** The order as Home's board already holds it, to name it while it loads. */
function boardOrder(
  account: string | null,
  companyId: string | null,
  id: string,
): OrderRowItem | undefined {
  return appQueryClient
    .getQueriesData<{ pages?: { rows: OrderRowItem[] }[] }>({
      queryKey: ["orders", account, companyId, "rows"],
    })
    .flatMap(([, data]) => data?.pages ?? [])
    .flatMap((page) => page.rows)
    .find((row) => row.id === id);
}

export function OrdersPage() {
  const user = useAuth((s) => s.user);
  const companyId = useMasters((s) => s.activeCompanyId);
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
  useIdlePreload(ORDER_LAYERS);
  const { edit: canEdit, remove: canDelete } = useAccess("orders");
  const phone = useFormFactor();
  const wide = useWideLayout();
  const [search, setSearch] = useRestartState("/orders:search", "");
  const query = useDebouncedValue(search).trim();
  const [savedStatus, setSavedStatus] = useRestartState<string>(
    "/orders:status",
    "open",
  );
  const status: OrderStatus =
    STATUSES.find(({ id }) => id === savedStatus)?.id ?? "open";
  const [party, setParty] = useRestartState("/orders:party", "");
  const [denier, setDenier] = useRestartState("/orders:denier", "");
  const [range, setRange] = useRestartState<DateRange>("/orders:range", "all");
  const days = useMemo(() => rangeDays(range), [range]);
  const [sort, setSort] = useRestartState<RegisterSort<SortKey>>(
    "/orders:order-by",
    sortOptions[0].sort,
  );
  const [mastersError, setMastersError] = useState<string | null>(null);
  /** The order whose notice was asked to add a reason. */
  const [reasonId, setReasonId] = useState<string | null>(null);

  useEffect(() => {
    void useMasters
      .getState()
      .load()
      .then(() => setMastersError(null))
      .catch((e: unknown) => setMastersError(friendlyError(e)));
  }, []);

  const hasFilterCriteria = Boolean(party || denier || days || query);
  const criteria = useMemo(
    () => ({
      companyId: companyId ?? "",
      status,
      partyId: party || undefined,
      denier: denier || undefined,
      q: query || undefined,
      first: days?.first || undefined,
      last: days?.last || undefined,
      sort: sort.key,
      direction: sort.direction,
    }),
    [companyId, status, party, denier, query, days, sort],
  );
  const criteriaKey = JSON.stringify(criteria);
  const accountId = registerAccountKey(user);
  const windowKey = JSON.stringify([accountId, criteriaKey]);

  const register = useInfiniteQuery({
    ...ordersPageQuery(accountId, criteria),
    enabled: Boolean(accountId && companyId),
    placeholderData: keepRowsWhen(
      ([dataset, owner, firm, kind, queryCriteria]) =>
        dataset === "orders" &&
        owner === accountId &&
        firm === companyId &&
        kind === "list" &&
        typeof queryCriteria === "object" &&
        queryCriteria !== null &&
        (queryCriteria as { status?: string }).status === status,
    ),
  });
  const pages = register.data?.pages;
  const firstPage = pages?.[0];
  const error =
    register.error &&
    !register.isFetchNextPageError &&
    !register.isFetchPreviousPageError
      ? friendlyError(register.error)
      : mastersError;

  const detailIds = useMemo(
    () => [
      ...new Set(
        layers.flatMap((layer) =>
          layer.kind === "detail" || layer.kind === "edit" ? [layer.id] : [],
        ),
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
  const refresh = useCallback(() => {
    if (!companyId) {
      void useMasters
        .getState()
        .load()
        .then(() => setMastersError(null))
        .catch((e: unknown) => setMastersError(friendlyError(e)));
      return;
    }
    void invalidateFlowQueries(companyId);
  }, [companyId]);

  const cacheOrder = useCallback(
    (order: OrderRecord) => {
      appQueryClient.setQueryData(
        orderDetailQuery(accountId, companyId, order.id).queryKey,
        order,
      );
    },
    [accountId, companyId],
  );

  /** One order opens. Several go to the list, where each has its own line. */
  const saved = (orders: readonly OrderRecord[]) => {
    orders.forEach(cacheOrder);
    const [first] = orders;
    const last = orders.at(-1);
    if (first && last && first !== last) {
      toastSuccess(
        `${fmtInt(orders.length)} orders saved`,
        `${first.orderNo} to ${last.orderNo}`,
      );
      setSavedStatus("open");
      replaceLayers([]);
    } else if (first) {
      toastSuccess(`${first.orderNo} saved`);
      replaceLayers([{ kind: "detail", id: first.id }]);
    }
    refresh();
  };

  // The notice can outlive the page it came from, so it asks what is open now.
  const openLayers = useRef(layers);
  openLayers.current = layers;
  const addReason = useCallback(
    (order: OrderRecord) => {
      setReasonId(order.id);
      const top = openLayers.current.at(-1);
      if (top?.kind !== "detail" || top.id !== order.id)
        appendLayer({ kind: "detail", id: order.id });
    },
    [appendLayer],
  );
  const reasonOpened = useCallback(() => setReasonId(null), []);

  const clear = useCallback(() => {
    setSearch("");
    setParty("");
    setDenier("");
    setRange("all");
  }, [setDenier, setParty, setRange, setSearch]);
  const clearFilters = useCallback(() => {
    setParty("");
    setDenier("");
  }, [setDenier, setParty]);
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
    [party, parties, denier, setParty, setDenier],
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

  // The chips keep their counts while another chip's list loads, and a filter
  // still says how many orders it picks from.
  const scope = `${accountId ?? ""}|${companyId ?? ""}`;
  const [kept, setKept] = useState<{
    scope: string;
    latest: OrderCounts;
    unfiltered?: OrderCounts;
  } | null>(null);
  const counts = kept?.scope === scope ? kept : null;
  if (
    firstPage &&
    !register.isPlaceholderData &&
    counts?.latest !== firstPage.summary
  )
    setKept({
      scope,
      latest: firstPage.summary,
      unfiltered: hasFilterCriteria ? counts?.unfiltered : firstPage.summary,
    });
  const chips = STATUSES.map(({ id, label }) => ({
    id,
    label,
    count: counts?.latest[`${id}Count`],
  }));
  const noOrders =
    counts !== null &&
    STATUSES.every(({ id }) => counts.latest[`${id}Count`] === 0);

  const registerSectionRef = useRef<HTMLElement>(null);
  const { recoverRowFocus, hasPendingRowFocus } = useRowFocusRecovery(
    rows,
    registerSectionRef,
    { paused: layers.length > 0 },
  );
  const orderStatus = useOrderStatus({
    onChanged: useCallback(
      (order: OrderRecord) => {
        cacheOrder(order);
        if (order.status !== status) recoverRowFocus(order.id);
        refresh();
      },
      [cacheOrder, recoverRowFocus, refresh, status],
    ),
    onFailed: refresh,
    onAddReason: addReason,
  });
  const changeStatus = orderStatus.change;
  const windowSentinel = useRef<HTMLDivElement>(null);

  const open = useCallback(
    (id: string) => appendLayer({ kind: "detail", id }),
    [appendLayer],
  );
  const startNewOrder = useCallback(
    () => appendLayer({ kind: "new" }),
    [appendLayer],
  );

  const link = useCallback(
    (row: OrderRecord, className: string) => (
      <button
        type="button"
        className={className}
        data-opens-order={row.id}
        aria-label={`Details for ${row.orderNo} · ${row.partyName}`}
        onPointerEnter={preloadOrderDetails}
        onFocus={preloadOrderDetails}
        onClick={() => open(row.id)}
      >
        <span className="record-id">{row.orderNo}</span>
        {" · "}
        {row.partyName}
      </button>
    ),
    [open],
  );

  const menu = useCallback(
    (row: OrderRecord) => {
      const action = (status: OrderStatus, icon: LucideIcon) => {
        const verb = {
          open: "Reopen",
          completed: "Complete",
          cancelled: "Cancel",
        }[status];
        return {
          label: `${verb} order`,
          name: `${verb} ${row.orderNo}`,
          icon,
          destructive: status === "cancelled",
          onSelect: () => changeStatus(row, status),
        };
      };
      return (
        <RegisterActions
          record={row.orderNo}
          actions={[
            {
              label: "Edit order",
              name: `Edit ${row.orderNo}`,
              icon: PencilLine,
              onSelect: () => appendLayer({ kind: "edit", id: row.id }),
            },
            ...(row.status === "open"
              ? [action("completed", Check), action("cancelled", Ban)]
              : [action("open", RotateCcw)]),
          ]}
        />
      );
    },
    [appendLayer, changeStatus],
  );

  const renderRow = useCallback(
    (row: OrderRecord) => {
      const ordered = orderTotalOrdered(row);
      return (
        <>
          <td>{link(row, "record-link")}</td>
          <td className="wrap-anywhere">{orderYarnLabel(row)}</td>
          <td className="whitespace-nowrap tabular-nums text-muted-foreground">
            {fmtDay(row.date)}
          </td>
          <td
            className={cn(
              "text-right tabular-nums",
              ordered.muted
                ? "text-muted-foreground"
                : "font-semibold text-foreground",
            )}
          >
            {ordered.primary}
            {ordered.secondary && (
              <div className="table-secondary font-normal">
                {ordered.secondary}
              </div>
            )}
          </td>
          {canEdit && (
            <td className="register-col-actions" data-actions="">
              <div className="register-row-actions">{menu(row)}</div>
            </td>
          )}
        </>
      );
    },
    [canEdit, link, menu],
  );

  const renderCard = useCallback(
    (row: OrderRecord) => {
      const ordered = orderTotalOrdered(row);
      return (
        <>
          <RegisterCardHeader
            quantity={
              <div className="receipt-weight">
                <span className="receipt-weight-value">{ordered.primary}</span>
                {ordered.secondary && (
                  <p className="receipt-weight-stock">{ordered.secondary}</p>
                )}
              </div>
            }
          >
            {link(row, "receipt-title text-left")}
          </RegisterCardHeader>
          <RegisterCardFacts facts={[orderYarnLabel(row), fmtDay(row.date)]} />
          {canEdit && <RegisterCardActions>{menu(row)}</RegisterCardActions>}
        </>
      );
    },
    [canEdit, link, menu],
  );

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

  const orderActions = canEdit ? (
    <>
      <PageSettingsButton
        label="Order settings"
        disabled={!companyId}
        onPreload={preloadOrderSettings}
        onClick={() => appendLayer({ kind: "settings" })}
      />
      <PagePrimaryAction
        disabled={!companyId}
        onClick={startNewOrder}
        onPointerEnter={preloadOrderForm}
        onFocus={preloadOrderForm}
        icon={<Plus aria-hidden />}
        label="New order"
      />
    </>
  ) : undefined;

  const layerContent = (layer: Layer, index: number): ReactNode => {
    const back = () => closeLayers(index);
    if (!companyId && error)
      return (
        <WorkLayerError
          title={
            layer.kind === "settings"
              ? "Order settings"
              : layer.kind === "new"
                ? "New order"
                : "Order"
          }
          width="form"
          message={error}
          onBack={back}
          onRetry={refresh}
        />
      );
    if (layer.kind === "settings") {
      const skeleton = <OrderSettingsSkeleton onBack={back} />;
      if (!companyId) return skeleton;
      return (
        <LazyWorkLayer
          title="Order settings"
          width="form"
          skeleton={skeleton}
          onBack={back}
        >
          <OrderSettingsPage companyId={companyId} onBack={back} />
        </LazyWorkLayer>
      );
    }
    if (layer.kind === "new") {
      const skeleton = (
        <FormLayerSkeleton form="order" title="New order" onBack={back} />
      );
      if (!companyId) return skeleton;
      return (
        <LazyWorkLayer
          title="New order"
          width="form"
          skeleton={skeleton}
          onBack={back}
        >
          <OrderForm
            companyId={companyId}
            order={null}
            onBack={back}
            onSaved={saved}
          />
        </LazyWorkLayer>
      );
    }
    const detail = detailById.get(layer.id);
    const record =
      detail?.data?.companyId === companyId ? detail?.data : undefined;
    const named =
      record ??
      rows.find((row) => row.id === layer.id) ??
      boardOrder(accountId, companyId, layer.id);
    const viewTitle = named && slashTitle(named.orderNo, named.partyName);
    const editTitle = named && slashTitle(named.orderNo, "Edit");
    const skeleton =
      layer.kind === "detail" ? (
        <OrderDetailsSkeleton title={viewTitle} onBack={back} />
      ) : (
        <FormLayerSkeleton
          form="order"
          title={editTitle}
          editing
          onBack={back}
        />
      );
    // A failed refresh never takes an open order or a half-typed form away.
    if (
      detail?.error &&
      (!record || (layer.kind === "detail" && recordGone(detail.error)))
    )
      return (
        <RecordUnavailable
          name="Order"
          register="orders"
          restorable={canDelete}
          error={detail.error}
          busy={detail.isFetching}
          onRetry={() => void detail.refetch()}
          onBack={back}
        />
      );
    if (!record || !companyId) return skeleton;
    return (
      <LazyWorkLayer
        title={(layer.kind === "detail" ? viewTitle : editTitle) ?? "Order"}
        width={layer.kind === "detail" ? "compact" : "form"}
        skeleton={skeleton}
        onBack={back}
      >
        {layer.kind === "detail" ? (
          <OrderDetailsPage
            order={record}
            onBack={back}
            onEdit={() => appendLayer({ kind: "edit", id: layer.id })}
            onUpdated={(order) => {
              cacheOrder(order);
              refresh();
            }}
            onStatus={changeStatus}
            statusBusy={orderStatus.busy}
            addingReason={reasonId === record.id}
            onReasonOpened={reasonOpened}
            onDeleted={() => {
              toastSuccess("Moved to Recycle bin");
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
        ) : (
          <OrderForm
            companyId={companyId}
            order={record}
            onBack={back}
            onReloaded={cacheOrder}
            onSaved={saved}
          />
        )}
      </LazyWorkLayer>
    );
  };

  return (
    <WorkLayerStack
      suppressFocus={hasPendingRowFocus}
      layers={layers.map((layer, index) => ({
        key: `${layer.kind}-${"id" in layer ? `${layer.id}-` : ""}${index}`,
        content: layerContent(layer, index),
      }))}
    >
      <PageLayout>
        <PageHeader
          title="Orders"
          action={wide && companyId ? undefined : orderActions}
        />
        {!companyId ? (
          <CompanyNeeded />
        ) : (
          <>
            {error && firstPage && (
              <LoadErrorNotice
                message={error}
                busy={register.isFetching}
                onRetry={refresh}
              />
            )}
            <section ref={registerSectionRef} className="register-section">
              <RegisterToolbar
                loading={!firstPage && !error}
                knownCount={
                  hasFilterCriteria
                    ? undefined
                    : counts?.latest[`${status}Count`]
                }
                error={Boolean(error && !firstPage)}
                title="Orders"
                count={firstPage?.summary.totalMatching}
                total={
                  hasFilterCriteria
                    ? counts?.unfiltered?.[`${status}Count`]
                    : firstPage?.summary.totalMatching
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
                range={{
                  label: "Order date",
                  value: range,
                  onChange: setRange,
                }}
                actions={wide ? orderActions : undefined}
                noun={ORDER_NOUN}
                lead={
                  <SectionChips
                    label="Order sections"
                    chips={chips}
                    value={status}
                    onChange={setSavedStatus}
                  />
                }
              >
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
              <RegisterCard>
                {error && !firstPage ? (
                  <RegisterError
                    message={error}
                    busy={register.isFetching}
                    onRetry={refresh}
                  />
                ) : !firstPage ? (
                  <RegisterRowsSkeleton
                    kind={canEdit ? "orders" : "ordersReadOnly"}
                    list="Orders"
                    label="Loading orders…"
                  />
                ) : rows.length === 0 ? (
                  hasFilterCriteria ? (
                    <RegisterNoMatches onClear={clear} />
                  ) : (
                    <RegisterEmpty
                      icon={ClipboardList}
                      title={
                        noOrders
                          ? "No orders yet"
                          : (STATUSES.find(({ id }) => id === status)?.empty ??
                            "")
                      }
                    />
                  )
                ) : (
                  <>
                    {listHeader}
                    {phone ? (
                      <RegisterCardList
                        rows={rows}
                        windowKey={windowKey}
                        list="Orders"
                        label="Orders"
                        estimate={72}
                        render={renderCard}
                        footer={footer}
                      />
                    ) : (
                      <RegisterTableList
                        rows={rows}
                        windowKey={windowKey}
                        list="Orders"
                        label="Orders"
                        kind={canEdit ? "orders" : "ordersReadOnly"}
                        head={canEdit ? TABLE_HEAD_ACTIONS : TABLE_HEAD}
                        render={renderRow}
                        footer={footer}
                      />
                    )}
                  </>
                )}
              </RegisterCard>
            </section>
          </>
        )}
        {orderStatus.dialog}
      </PageLayout>
    </WorkLayerStack>
  );
}
