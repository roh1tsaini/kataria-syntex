import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Building2, Plus } from "lucide-react";
import {
  friendlyError,
  summarizeReceiptWeights,
  useAuth,
} from "@kataria-syntex/app-core";
import {
  canWork,
  fmtKg,
  type JobWorkData,
  type MasterRecord,
  type OrderPage,
  type RawStockRegister,
  type WorkerArrivalPage,
  type WorkerSendBalanceRecord,
} from "@kataria-syntex/shared";
import {
  fetchWorkerArrival,
  listJobWork,
  listMasterRecords,
  listOrders,
  listRawEntries,
  listWorkerArrivals,
  listWorkerSendBalances,
} from "@/lib/business-api";
import { useMasters } from "@/store/masters";
import { MetricStrip } from "@/ui/components/metric-strip";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { ProcessOverview } from "@/ui/components/process-overview";
import {
  ProcessOverviewTask,
  type OverviewTask,
} from "@/ui/components/process-overview-task";
import { RegisterCard } from "@/ui/components/register-card";
import { useRegisterView } from "@/ui/components/register-board";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Button } from "@/ui/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { ThinCreateDialog } from "@/ui/components/ui/picker";
import { arrivalRegisterRow } from "@/ui/components/worker-arrival-details";
import {
  WORK_LAYER_PARAM,
  createWorkLayers,
  isWorkLayerId,
  useWorkLayerMemory,
  useWorkLayers,
} from "@/ui/lib/work-layers";

const overviewLayers = createWorkLayers<OverviewTask>(
  (part) => {
    const match = /^(check|send|receive|review|match|order_status):(.+)$/.exec(
      part,
    );
    if (!match || !isWorkLayerId(match[2])) return null;
    const kind = match[1];
    if (
      kind !== "check" &&
      kind !== "send" &&
      kind !== "receive" &&
      kind !== "review" &&
      kind !== "match" &&
      kind !== "order_status"
    )
      return null;
    return { kind, id: match[2] };
  },
  (layer) => `${layer.kind}:${layer.id}`,
);

type Scoped<T> = { scope: string; data: T | null; error: string | null };
type Jobs = {
  work: JobWorkData;
  balances: Record<string, WorkerSendBalanceRecord>;
};
type ArrivalRow = WorkerArrivalPage["arrivals"][number];

function mergeArrivals(...groups: readonly ArrivalRow[][]) {
  const rows = new Map<string, ArrivalRow>();
  for (const row of groups.flat()) {
    const previous = rows.get(row.id);
    if (!previous || row.revision >= previous.revision) rows.set(row.id, row);
  }
  return [...rows.values()].sort(
    (a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id),
  );
}

export function HomePage() {
  const user = useAuth((state) => state.user);
  const companyId = useMasters((state) => state.activeCompanyId);
  const companies = useMasters((state) => state.companies);
  const loaded = useMasters((state) => state.loaded);
  const addCompany = useMasters((state) => state.addCompany);
  const scope = `${user?.id ?? ""}:${companyId ?? ""}:${user?.role ?? ""}:${user?.permissionVersion ?? ""}:${user?.workRole?.id ?? ""}:${user?.workRole?.version ?? ""}`;
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const rawAllowed =
    canWork(user, "stock.view") || canWork(user, "receipts.manage");
  const jobAllowed =
    canWork(user, "stock.view") ||
    canWork(user, "job_work.manage") ||
    canWork(user, "job_work.settle");
  const ordersAllowed =
    canWork(user, "orders.view") || canWork(user, "orders.manage");
  const canManageOrders = canWork(user, "orders.manage");
  const [orderState, setOrders] = useState<Scoped<OrderPage> | null>(null);
  const [orderMoreError, setOrderMoreError] = useState<string | null>(null);
  const [loadingMoreOrders, setLoadingMoreOrders] = useState(false);
  const ordersInFlight = useRef(false);
  const canManageJobs = canWork(user, "job_work.manage");
  const [rawState, setRaw] = useState<Scoped<RawStockRegister> | null>(null);
  const [jobState, setJobs] = useState<Scoped<Jobs> | null>(null);
  const [arrivalState, setArrivals] =
    useState<Scoped<WorkerArrivalPage> | null>(null);
  const [masterState, setMasterRecords] = useState<Scoped<
    MasterRecord[]
  > | null>(null);
  const [masterError, setMasterError] = useState<string | null>(null);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const moreInFlight = useRef(false);
  const generation = useRef(0);
  const savedArrival = useRef<string | null>(null);
  const [tick, setTick] = useState(0);
  const [search, setSearch] = useState("");
  const [companyOpen, setCompanyOpen] = useState(false);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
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
  const { appendLayer, closeLayers } = useWorkLayers(
    overviewLayers,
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
    setMoreError(null);
    setOrderMoreError(null);
    savedArrival.current = null;
    closeLayers(0);
  }, [scope, companyId, user?.id, closeLayers]);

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

  useEffect(() => {
    const requestGeneration = ++generation.current;
    let live = true;
    if (!companyId || !loaded)
      return () => {
        live = false;
      };
    const valid = () =>
      live &&
      generation.current === requestGeneration &&
      currentScope.current === scope;
    if (ordersAllowed) {
      setOrders((previous) =>
        previous?.scope === scope
          ? { ...previous, error: null }
          : { scope, data: null, error: null },
      );
      void listOrders({ companyId })
        .then((data) => {
          if (valid()) {
            setOrders({ scope, data, error: null });
            setOrderMoreError(null);
          }
        })
        .catch((failure: unknown) => {
          if (valid())
            setOrders({
              scope,
              data: null,
              error: friendlyError(failure, "Could not load orders."),
            });
        });
    }
    if (rawAllowed) {
      setRaw((previous) =>
        previous?.scope === scope
          ? { ...previous, error: null }
          : { scope, data: null, error: null },
      );
      void listRawEntries(companyId)
        .then((data) => {
          if (valid()) setRaw({ scope, data, error: null });
        })
        .catch((failure: unknown) => {
          if (valid())
            setRaw({
              scope,
              data: null,
              error: friendlyError(
                failure,
                "Could not load receipts and stock.",
              ),
            });
        });
    }
    if (jobAllowed) {
      setJobs((previous) =>
        previous?.scope === scope
          ? { ...previous, error: null }
          : { scope, data: null, error: null },
      );
      setArrivals((previous) =>
        previous?.scope === scope
          ? { ...previous, error: null }
          : { scope, data: null, error: null },
      );
      setMasterRecords((previous) =>
        previous?.scope === scope
          ? { ...previous, error: null }
          : { scope, data: null, error: null },
      );
      void listJobWork(companyId)
        .then(async (work) => ({
          work,
          balances: await listWorkerSendBalances(
            companyId,
            work.sends.map((send) => send.id),
          ),
        }))
        .then((data) => {
          if (valid()) setJobs({ scope, data, error: null });
        })
        .catch((failure: unknown) => {
          if (valid())
            setJobs({
              scope,
              data: null,
              error: friendlyError(failure, "Could not load job work."),
            });
        });
      const targetId = savedArrival.current;
      savedArrival.current = null;
      void Promise.all([
        listWorkerArrivals(companyId),
        targetId
          ? fetchWorkerArrival(companyId, targetId)
          : Promise.resolve(null),
      ])
        .then(([page, target]) => {
          if (!valid()) return;
          setArrivals((previous) => {
            const old = previous?.scope === scope ? previous.data : null;
            return {
              scope,
              error: null,
              data: {
                arrivals: mergeArrivals(
                  page.arrivals,
                  old?.arrivals ?? [],
                  target ? [arrivalRegisterRow(target.record)] : [],
                ),
                nextCursor: old ? old.nextCursor : page.nextCursor,
              },
            };
          });
          setMoreError(null);
        })
        .catch((failure: unknown) => {
          if (valid())
            setArrivals({
              scope,
              data: null,
              error: friendlyError(failure, "Could not load worker arrivals."),
            });
        });
      void listMasterRecords("party")
        .then(({ records }) => {
          if (valid()) setMasterRecords({ scope, data: records, error: null });
        })
        .catch((failure: unknown) => {
          if (valid())
            setMasterRecords({
              scope,
              data: null,
              error: friendlyError(failure, "Could not load worker names."),
            });
        });
    }
    return () => {
      live = false;
    };
  }, [companyId, loaded, scope, rawAllowed, jobAllowed, ordersAllowed, tick]);

  const orders =
    ordersAllowed && orderState?.scope === scope ? orderState : null;
  const loadMoreOrders = useCallback(async () => {
    const page = orderState?.scope === scope ? orderState.data : null;
    if (
      !companyId ||
      !ordersAllowed ||
      !page?.nextCursor ||
      ordersInFlight.current
    )
      return;
    const requestGeneration = generation.current;
    ordersInFlight.current = true;
    setLoadingMoreOrders(true);
    try {
      const next = await listOrders({ companyId, cursor: page.nextCursor });
      if (
        currentScope.current !== scope ||
        generation.current !== requestGeneration
      )
        return;
      setOrders((previous) => {
        if (previous?.scope !== scope || !previous.data) return previous;
        const records = new Map(
          previous.data.orders.map((order) => [order.id, order]),
        );
        for (const order of next.orders) records.set(order.id, order);
        return {
          ...previous,
          data: { ...next, orders: [...records.values()] },
        };
      });
      setOrderMoreError(null);
    } catch (failure) {
      if (
        currentScope.current === scope &&
        generation.current === requestGeneration
      )
        setOrderMoreError(
          friendlyError(failure, "Could not load more orders."),
        );
    } finally {
      ordersInFlight.current = false;
      setLoadingMoreOrders(false);
    }
  }, [orderState, companyId, ordersAllowed, scope]);
  const raw = rawAllowed && rawState?.scope === scope ? rawState : null;
  const jobs = jobAllowed && jobState?.scope === scope ? jobState : null;
  const arrival =
    jobAllowed && arrivalState?.scope === scope ? arrivalState : null;
  const masters =
    jobAllowed && masterState?.scope === scope ? masterState : null;
  const loadMore = useCallback(async () => {
    const page = arrivalState?.scope === scope ? arrivalState.data : null;
    if (!companyId || !jobAllowed || !page?.nextCursor || moreInFlight.current)
      return;
    const requestGeneration = generation.current;
    moreInFlight.current = true;
    setLoadingMore(true);
    try {
      const next = await listWorkerArrivals(companyId, page.nextCursor);
      if (
        currentScope.current !== scope ||
        generation.current !== requestGeneration
      )
        return;
      setArrivals((previous) =>
        previous?.scope === scope && previous.data
          ? {
              ...previous,
              data: {
                arrivals: mergeArrivals(previous.data.arrivals, next.arrivals),
                nextCursor: next.nextCursor,
              },
            }
          : previous,
      );
      setMoreError(null);
    } catch (failure) {
      if (
        currentScope.current === scope &&
        generation.current === requestGeneration
      )
        setMoreError(friendlyError(failure, "Could not load more arrivals."));
    } finally {
      moreInFlight.current = false;
      setLoadingMore(false);
    }
  }, [arrivalState, companyId, jobAllowed, scope]);

  const company = companies.find((item) => item.id === companyId);
  const noCompany = loaded && companies.length === 0;
  const canCreate = canWork(
    user,
    noCompany ? "masters.manage" : "receipts.manage",
  );
  const entries = raw?.data?.entries;
  const weights = useMemo(
    () => (entries ? summarizeReceiptWeights(entries) : undefined),
    [entries],
  );
  const senderCount = useMemo(() => {
    if (!entries) return undefined;
    const senders = new Set<string>();
    for (const entry of entries)
      if (entry.supplierId !== null) senders.add(entry.supplierId);
    return senders.size;
  }, [entries]);
  const refresh = () => setTick((value) => value + 1);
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
            description={
              company
                ? `Stock and work recorded for ${company.name}.`
                : noCompany
                  ? "Add your company to start recording incoming yarn."
                  : undefined
            }
            action={
              loaded &&
              canCreate && (
                <Button
                  shape="capsule"
                  className="page-primary-action"
                  onClick={createEntry}
                  aria-label={noCompany ? "Add company" : "Receive raw yarn"}
                >
                  <Plus aria-hidden />
                  <span>{noCompany ? "Add company" : "Receive raw yarn"}</span>
                </Button>
              )
            }
          />
          {masterError && (
            <ScreenNotice
              tone="error"
              action={
                <Button variant="outline" onClick={refresh}>
                  Try again
                </Button>
              }
            >
              {masterError}
            </ScreenNotice>
          )}
          {noCompany ? (
            <RegisterCard>
              <Empty className="m-3 border-0 md:m-4">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Building2 aria-hidden />
                  </EmptyMedia>
                  <EmptyTitle>Add a company first</EmptyTitle>
                  <EmptyDescription>
                    Add your company to start recording incoming yarn and work.
                  </EmptyDescription>
                </EmptyHeader>
                {canCreate && (
                  <EmptyContent>
                    <Button onClick={createEntry}>
                      <Plus aria-hidden />
                      Add company
                    </Button>
                  </EmptyContent>
                )}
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
              {!rawAllowed && (
                <ScreenNotice tone="info">
                  Receipts and factory stock are unavailable with your access.
                </ScreenNotice>
              )}
              {!jobAllowed && (
                <ScreenNotice tone="info">
                  Job work and returns are unavailable with your access.
                </ScreenNotice>
              )}
              {(
                [
                  ["Orders", orders?.error],
                  ["Receipts and stock", raw?.error],
                  ["Job work", jobs?.error],
                  ["Returns", arrival?.error],
                  ["Worker names", masters?.error],
                ] as const
              ).map(
                ([label, error]) =>
                  error && (
                    <ScreenNotice
                      key={label}
                      tone="error"
                      action={
                        <Button variant="outline" size="sm" onClick={refresh}>
                          Try again
                        </Button>
                      }
                    >
                      {label}: {error}
                    </ScreenNotice>
                  ),
              )}
              {jobs?.data &&
                jobs.data.work.sends.some(
                  (send) => !jobs.data?.balances[send.id],
                ) && (
                  <ScreenNotice
                    tone="error"
                    action={
                      <Button variant="outline" size="sm" onClick={refresh}>
                        Try again
                      </Button>
                    }
                  >
                    Some worker balances are unavailable. Their pending amounts
                    and actions remain unavailable until refreshed.
                  </ScreenNotice>
                )}
              {rawAllowed && !raw?.error && (
                <MetricStrip
                  className="register-summary"
                  label="Company raw material summary"
                  metrics={[
                    {
                      label: weights?.unweighedCount
                        ? "Known received"
                        : "Total received",
                      value: weights ? fmtKg(weights.knownKg) : undefined,
                      phoneValue: weights
                        ? Math.round(weights.knownKg).toLocaleString("en-IN")
                        : undefined,
                      unit: "kg",
                      detail: weights?.unweighedCount
                        ? `${weights.unweighedCount} ${weights.unweighedCount === 1 ? "receipt has" : "receipts have"} unknown weight.`
                        : undefined,
                    },
                    {
                      label: "Receipts",
                      value: entries?.length.toLocaleString("en-IN"),
                    },
                    {
                      label: "Senders",
                      value: senderCount?.toLocaleString("en-IN"),
                    },
                  ]}
                />
              )}
              <ProcessOverview
                loading={
                  (ordersAllowed && !orders?.data && !orders?.error) ||
                  (rawAllowed && !raw?.data && !raw?.error) ||
                  (jobAllowed &&
                    ((!jobs?.data && !jobs?.error) ||
                      (!arrival?.data && !arrival?.error)))
                }
                ordersLoading={ordersAllowed && !orders?.data && !orders?.error}
                rawLoading={rawAllowed && !raw?.data && !raw?.error}
                jobLoading={jobAllowed && !jobs?.data && !jobs?.error}
                arrivalLoading={jobAllowed && !arrival?.data && !arrival?.error}
                orders={orders?.data?.orders ?? []}
                ordersAllowed={ordersAllowed}
                ordersReady={Boolean(orders?.data)}
                canManageOrders={canManageOrders}
                raw={raw?.data ?? null}
                sends={jobs?.data?.work.sends ?? []}
                balances={jobs?.data?.balances ?? {}}
                arrivals={arrival?.data?.arrivals ?? []}
                masters={masters?.data ?? []}
                rawAllowed={rawAllowed}
                jobAllowed={jobAllowed}
                rawReady={Boolean(raw?.data)}
                canCheck={canWork(user, "receipts.manage")}
                canSend={rawAllowed && canManageJobs && Boolean(jobs?.data)}
                canReceive={canManageJobs && Boolean(jobs?.data)}
                search={search}
                onSearch={setSearch}
                view={view}
                onView={setView}
                onTask={appendLayer}
                moreActive={
                  ((Boolean(arrival?.data?.nextCursor) && !moreError) ||
                    (Boolean(orders?.data?.nextCursor) && !orderMoreError)) &&
                  layers.length === 0
                }
                moreLoading={loadingMore || loadingMoreOrders}
                loadMore={async () => {
                  await Promise.all([
                    !moreError ? loadMore() : Promise.resolve(),
                    !orderMoreError ? loadMoreOrders() : Promise.resolve(),
                  ]);
                }}
              />
              {orderMoreError && orders?.data?.nextCursor && (
                <ScreenNotice
                  tone="error"
                  action={
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={loadingMoreOrders}
                      onClick={() => void loadMoreOrders()}
                    >
                      Retry loading orders
                    </Button>
                  }
                >
                  {orderMoreError}
                </ScreenNotice>
              )}
              {moreError && arrival?.data?.nextCursor && (
                <ScreenNotice
                  tone="error"
                  action={
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={loadingMore}
                      onClick={() => void loadMore()}
                    >
                      Retry loading arrivals
                    </Button>
                  }
                >
                  {moreError}
                </ScreenNotice>
              )}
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
            onSaved={(arrivalId) => {
              savedArrival.current = arrivalId ?? null;
              refresh();
              closeLayers(index);
            }}
          />
        </div>
      ))}
    </>
  );
}
