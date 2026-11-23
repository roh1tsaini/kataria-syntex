import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ClipboardList, History, Info, Plus } from "lucide-react";
import {
  canWork,
  fmtDay,
  formatOrderNumber,
  type OrderPage,
  type OrderRecord,
  type OrderStatus,
} from "@kataria-syntex/shared";
import {
  friendlyError,
  useAuth,
  type RegisterSort,
} from "@kataria-syntex/app-core";
import { appQueryClient } from "@/lib/query";
import { fetchOrder, listOrders } from "@/lib/business-api";
import { useMasters } from "@/store/masters";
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
  REGISTER_ACTION,
  RegisterCard,
  RegisterTable,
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
  useRegisterView,
} from "@/ui/components/register-board";
import { RegisterRowsSkeleton } from "@/ui/components/register-loading";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
import { QueryMore } from "@/ui/components/query-more";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Button } from "@/ui/components/ui/button";
import { Badge } from "@/ui/components/ui/badge";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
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
];
type SortKey = "date" | "due" | "party" | "number";
const sortOptions: RegisterSortOption<SortKey>[] = [
  { label: "Order date (newest)", sort: { key: "date", direction: "desc" } },
  { label: "Order date (oldest)", sort: { key: "date", direction: "asc" } },
  { label: "Due date", sort: { key: "due", direction: "asc" } },
  { label: "Party A–Z", sort: { key: "party", direction: "asc" } },
  { label: "Order number", sort: { key: "number", direction: "asc" } },
];
function lineSummary(order: OrderRecord) {
  const line = order.lines[0];
  if (!line) return "No items";
  return [
    line.denier,
    line.colorName || "Undyed / Raw",
    line.targetKg === null ? null : `Target ~${line.targetKg} kg`,
    line.targetCones === null ? null : `Target ${line.targetCones} cones`,
    order.lines.length > 1 ? `+ ${order.lines.length - 1} more` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
export function OrdersPage() {
  const user = useAuth((s) => s.user);
  const canManage = canWork(user, "orders.manage");
  const companyId = useMasters((s) => s.activeCompanyId);
  const loaded = useMasters((s) => s.loaded);
  const companies = useMasters((s) => s.companies);
  const parties = useMasters((s) => s.parties);
  const qualities = useMasters((s) => s.qualities);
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
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [party, setParty] = useState("");
  const [denier, setDenier] = useState("");
  const [sort, setSort] = useState<RegisterSort<SortKey>>(sortOptions[0].sort);
  const [page, setPage] = useState<OrderPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [tick, setTick] = useState(0);
  const [records, setRecords] = useState<Record<string, OrderRecord>>({});
  const [recordError, setRecordError] = useState<string | null>(null);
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
    if (cached) setPage(cached);
    void appQueryClient
      .fetchQuery({ queryKey, queryFn: () => listOrders(criteria) })
      .then((result) => {
        if (seq.current === current) setPage(result);
      })
      .catch((e: unknown) => {
        if (seq.current === current) setError(friendlyError(e));
      });
    return () => {
      sequence.current++;
    };
  }, [accountId, companyId, criteria, criteriaKey, scopeKey, tick]);
  const loadMore = useCallback(async () => {
    if (!page?.nextCursor || morePending.current) return;
    const current = seq.current;
    morePending.current = true;
    setMore(true);
    setMoreError(null);
    try {
      const next = await listOrders({ ...criteria, cursor: page.nextCursor });
      if (current === seq.current)
        setPage(
          (old) =>
            old && {
              ...next,
              orders: [
                ...old.orders,
                ...next.orders.filter(
                  (row) => !old.orders.some((x) => x.id === row.id),
                ),
              ],
            },
        );
    } catch (e) {
      if (current === seq.current) setMoreError(friendlyError(e));
    } finally {
      morePending.current = false;
      setMore(false);
    }
  }, [page, criteria]);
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
  const refresh = () => {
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
  };
  const saved = (order: OrderRecord) => {
    setRecords((old) => ({ ...old, [order.id]: order }));
    replaceLayers([{ kind: "detail", id: order.id }]);
    refresh();
  };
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
  );
  const cardsWindow = useRegisterWindow(rows, windowSentinel, 150);
  const tableItems = tableWindow.getVirtualItems();
  const cardsItems = cardsWindow.getVirtualItems();
  const tableBottom =
    tableWindow.getTotalSize() - (tableItems.at(-1)?.end ?? 0);
  const open = (id: string) => appendLayer({ kind: "detail", id });
  const history = (id: string) => appendLayer({ kind: "history", id });
  const overdue = (row: OrderRecord) =>
    Boolean(row.dueDate) &&
    (row.dueDate ?? "") < new Date().toLocaleDateString("en-CA") &&
    (row.status === "open" || row.status === "in_progress");
  const badges = (row: OrderRecord) => (
    <div className="register-badges">
      <Badge variant="outline">{orderStatusLabel(row.status)}</Badge>
      {row.orderType && (
        <Badge variant="outline">{orderTypeLabel(row.orderType)}</Badge>
      )}
    </div>
  );
  const facts = (row: OrderRecord) => (
    <>
      <p>{lineSummary(row)}</p>
      <p className="register-record-secondary">
        Order {fmtDay(row.date)} ·{" "}
        {row.dueDate ? `Due ${fmtDay(row.dueDate)}` : "No due date"}
        {overdue(row) && <span className="text-destructive"> · Overdue</span>}
      </p>
      {badges(row)}
    </>
  );
  const link = (row: OrderRecord) => (
    <button type="button" className="record-link" onClick={() => open(row.id)}>
      {formatOrderNumber(row.number)} · {row.partyName}
    </button>
  );
  const historyButton = (row: OrderRecord) => (
    <Button
      {...REGISTER_ACTION}
      aria-label={`History for ${formatOrderNumber(row.number)}`}
      onClick={() => history(row.id)}
    >
      <History aria-hidden />
      History
    </Button>
  );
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
          <p>All matching orders loaded</p>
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
            <p>Add a company in Masters to start recording orders.</p>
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
                  total={Math.max(
                    page?.summary.totalMatching ?? 0,
                    filters.length || search ? 1 : 0,
                  )}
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
                    options={[
                      { value: "", label: "All parties" },
                      ...parties.map((p) => ({ value: p.id, label: p.name })),
                    ]}
                    onChange={setParty}
                  />
                  <RegisterFilterField
                    label="Denier"
                    value={denier}
                    options={[
                      { value: "", label: "All deniers" },
                      ...qualities.map((q) => ({
                        value: q.name,
                        label: q.name,
                      })),
                    ]}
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
                        </EmptyHeader>
                      </Empty>
                    )
                  ) : view === "board" ? (
                    <>
                      <RegisterBoard
                        label="Orders board, loaded orders"
                        columns={columns}
                        records={rows}
                        columnFor={(row) => row.status}
                        recordName={(row) => formatOrderNumber(row.number)}
                        renderCard={(row) => ({
                          title: link(row),
                          titleText: `${formatOrderNumber(row.number)} · ${row.partyName}`,
                          meta: `Order ${fmtDay(row.date)} · ${
                            row.dueDate
                              ? `Due ${fmtDay(row.dueDate)}`
                              : "No due date"
                          }`,
                          quantity: lineSummary(row),
                          status: (
                            <>
                              {badges(row)}
                              {overdue(row) && (
                                <Badge variant="destructive">Overdue</Badge>
                              )}
                            </>
                          ),
                        })}
                        // One Move opens the order's actions; dragging onto
                        // another status column opens the same page.
                        movesFor={(row) =>
                          canManage
                            ? [
                                {
                                  targetId: "actions",
                                  label: "Order actions",
                                  onMove: () => open(row.id),
                                },
                              ]
                            : []
                        }
                        dragMovesFor={(row) =>
                          canManage
                            ? columns
                                .filter((c) => c.id !== row.status)
                                .map((c) => ({
                                  targetId: c.id,
                                  label: `Open ${orderStatusLabel(row.status)} order actions`,
                                  onMove: () => open(row.id),
                                }))
                            : []
                        }
                        renderActions={historyButton}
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
                            <li
                              className="receipt-card"
                              key={row.id}
                              data-index={virtualRow.index}
                              ref={cardsWindow.measureElement}
                              style={{
                                transform: `translateY(${virtualRow.start}px)`,
                              }}
                            >
                              <div className="register-record">
                                {link(row)}
                                {facts(row)}
                              </div>
                              <div className="receipt-footer">
                                <div className="receipt-actions">
                                  {historyButton(row)}
                                </div>
                              </div>
                            </li>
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
                                <tr
                                  key={row.id}
                                  data-index={virtualRow.index}
                                  ref={tableWindow.measureElement}
                                >
                                  <td>{link(row)}</td>
                                  <td>{lineSummary(row)}</td>
                                  <td className="tabular-nums whitespace-nowrap">
                                    <p>Order {fmtDay(row.date)}</p>
                                    <p className="table-secondary">
                                      {row.dueDate
                                        ? `Due ${fmtDay(row.dueDate)}`
                                        : "No due date"}
                                      {overdue(row) && (
                                        <span className="text-destructive">
                                          {" "}
                                          · Overdue
                                        </span>
                                      )}
                                    </p>
                                  </td>
                                  <td>{badges(row)}</td>
                                  <td className="register-col-actions">
                                    <div className="register-row-actions">
                                      {historyButton(row)}
                                    </div>
                                  </td>
                                </tr>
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
                </RegisterCard>
              </section>
            </>
          )}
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
              <WorkPage id="order-loading" title="Order" onBack={back}>
                <p role="status">Loading order…</p>
              </WorkPage>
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
