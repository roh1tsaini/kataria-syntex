import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Clock,
  RefreshCw,
  Truck,
} from "lucide-react";
import {
  fmtDay,
  fmtKg,
  jobPendingDays,
  pendingJobKg,
  type JobSend,
  type JobWorkData,
  type MasterRecord,
} from "@kataria-syntex/shared";
import {
  friendlyError,
  useAuth,
  selectJobSends,
  type JobWorkFilters,
  type JobWorkSortKey,
  type RegisterSort,
} from "@kataria-syntex/app-core";
import { listJobWork, listMasterRecords } from "@/lib/business-api";
import { useMasters } from "@/store/masters";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { MetricStrip } from "@/ui/components/metric-strip";
import {
  RegisterCard,
  RegisterTable,
  RegisterToolbarSkeleton,
} from "@/ui/components/register-card";
import {
  RegisterFilterField,
  RegisterNoMatches,
  RegisterPagination,
  RegisterToolbar,
  SortableHeading,
  useRegisterPagination,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
import { Button } from "@/ui/components/ui/button";
import { Badge } from "@/ui/components/ui/badge";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Skeleton } from "@/ui/components/motion";
import { JobSendForm } from "@/ui/components/job-send-form";
import { JobReceiveForm } from "@/ui/components/job-receive-form";
import { JobWorkDetails } from "@/ui/components/job-work-details";
import "@/ui/styles/job-work.css";

const SORT_OPTIONS: RegisterSortOption<JobWorkSortKey>[] = [
  { label: "Newest first", sort: { key: "date", direction: "desc" } },
  { label: "Oldest first", sort: { key: "date", direction: "asc" } },
  { label: "Worker: A to Z", sort: { key: "workerName", direction: "asc" } },
  { label: "Most kg pending", sort: { key: "pendingKg", direction: "desc" } },
];

export function JobWorkPage({ mode = "send" }: { mode?: "send" | "receive" }) {
  const activeCompanyId = useMasters((state) => state.activeCompanyId);
  const accountId = useAuth((state) => state.user?.id);
  const mastersLoaded = useMasters((state) => state.loaded);
  const [loadedData, setData] = useState<JobWorkData | null>(null);
  const [dataScope, setDataScope] = useState<string | null>(null);
  const scope = `${accountId ?? ""}:${activeCompanyId ?? ""}`;
  const data = dataScope === scope ? loadedData : null;
  const [masterRecords, setMasterRecords] = useState<MasterRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [search, setSearch] = useState("");
  const initialFilters: JobWorkFilters = {
    workerId: "",
    status: mode === "receive" ? "pending" : "all",
  };
  const [filters, setFilters] = useState(initialFilters);
  const [sort, setSort] = useState<RegisterSort<JobWorkSortKey>>({
    key: "date",
    direction: "desc",
  });
  const [form, setForm] = useState<"send" | "receive" | null>(null);
  const [receiving, setReceiving] = useState<JobSend | null>(null);
  const [details, setDetails] = useState<JobSend | null>(null);

  useEffect(() => {
    let live = true;
    useMasters
      .getState()
      .load()
      .catch((err: unknown) => {
        if (live) setError(friendlyError(err));
      });
    return () => {
      live = false;
    };
  }, [tick, accountId]);
  useEffect(() => {
    setData(null);
    setForm(null);
    setDetails(null);
    setReceiving(null);
    setSearch("");
    setFilters({
      workerId: "",
      status: mode === "receive" ? "pending" : "all",
    });
  }, [activeCompanyId, accountId, mode]);
  useEffect(() => {
    if (!activeCompanyId || !mastersLoaded) return;
    let live = true;
    const companyId = activeCompanyId;
    Promise.all([
      listJobWork(companyId),
      listMasterRecords("party"),
      listMasterRecords("color"),
      listMasterRecords("tare_item"),
    ])
      .then(([result, parties, colors, tare]) => {
        if (
          !live ||
          useMasters.getState().activeCompanyId !== companyId ||
          useAuth.getState().user?.id !== accountId
        )
          return;
        setData(result);
        setDataScope(`${accountId ?? ""}:${companyId}`);
        setMasterRecords([
          ...parties.records,
          ...colors.records,
          ...tare.records,
        ]);
        setError(null);
      })
      .catch((err: unknown) => {
        if (live) setError(friendlyError(err));
      });
    return () => {
      live = false;
    };
  }, [activeCompanyId, accountId, mastersLoaded, tick]);
  const filtered = useMemo(
    () => selectJobSends(data?.sends ?? [], search, filters, sort),
    [data, search, filters, sort],
  );
  const pagination = useRegisterPagination(
    filtered,
    JSON.stringify({ company: activeCompanyId, search, filters, sort }),
  );
  const pending = filtered.filter((send) => pendingJobKg(send) > 0);
  const clear = () => {
    setSearch("");
    setFilters({ workerId: "", status: "all" });
  };
  const receive = (send: JobSend | null) => {
    setDetails(null);
    setReceiving(send);
    setForm("receive");
  };
  const acceptMaster = (record: MasterRecord) =>
    setMasterRecords((current) => [
      ...current.filter((item) => item.id !== record.id),
      record,
    ]);
  const saved = (send: JobSend) => {
    if (
      useAuth.getState().user?.id !== accountId ||
      useMasters.getState().activeCompanyId !== send.companyId
    )
      return;
    setForm(null);
    setData(null);
    setDetails(send);
    setTick((value) => value + 1);
  };
  const action = () => {
    if (mode === "send") setForm("send");
    else receive(null);
  };
  const available =
    mode === "send"
      ? Boolean(data?.stock.length)
      : Boolean(data?.sends.some((send) => pendingJobKg(send) > 0));
  const title =
    mode === "send" ? "Send to job worker" : "Receive from job worker";
  const label = mode === "send" ? "Send yarn" : "Receive yarn";
  const ActionIcon = mode === "send" ? ArrowUpFromLine : ArrowDownToLine;
  const workerOptions = [
    ...new Map(
      (data?.sends ?? []).map((send) => [
        send.workerId,
        { value: send.workerId, label: send.workerName },
      ]),
    ).values(),
  ].sort((a, b) => a.label.localeCompare(b.label));
  const chips = [
    ...(filters.workerId
      ? [
          {
            key: "worker",
            label:
              workerOptions.find((row) => row.value === filters.workerId)
                ?.label ?? "Worker",
            onRemove: () => setFilters((value) => ({ ...value, workerId: "" })),
          },
        ]
      : []),
    ...(filters.status !== "all"
      ? [
          {
            key: "status",
            label: filters.status === "pending" ? "Pending" : "Completed",
            onRemove: () =>
              setFilters((value) => ({ ...value, status: "all" })),
          },
        ]
      : []),
  ];
  const status = (send: JobSend) => {
    const pending = pendingJobKg(send) > 0;
    const days = jobPendingDays(send.date);
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline">
          {pending
            ? `${days} ${days === 1 ? "day" : "days"} pending`
            : "Received in full"}
        </Badge>
        {pending && send.alertDays !== null && days > send.alertDays && (
          <Badge variant="outline" className="text-warning">
            Overdue
          </Badge>
        )}
      </div>
    );
  };
  const actions = (send: JobSend) => (
    <div className="job-row-actions">
      <Button
        size="sm"
        variant="outline"
        onClick={() => setDetails(send)}
        aria-label={`Details ${send.number}`}
      >
        Details
      </Button>
      {pendingJobKg(send) > 0 && (
        <Button
          size="sm"
          onClick={() => receive(send)}
          aria-label={`Receive ${send.number}`}
        >
          Receive
        </Button>
      )}
    </div>
  );
  return (
    <PageLayout>
      <PageHeader
        title={title}
        description={
          mode === "send"
            ? "Issue a challan and track yarn sent from your factory."
            : "Record returns and see what remains with each worker."
        }
        action={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="icon"
              aria-label="Refresh job work"
              onClick={() => {
                setData(null);
                setTick((value) => value + 1);
              }}
            >
              <RefreshCw aria-hidden />
            </Button>
            <Button
              shape="capsule"
              className="page-primary-action"
              disabled={!available}
              onClick={action}
              aria-label={label}
            >
              <ActionIcon aria-hidden />
              <span>{label}</span>
            </Button>
          </div>
        }
      />
      {error && (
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
          {error}
        </ScreenNotice>
      )}
      {mastersLoaded && !activeCompanyId ? (
        <ScreenNotice
          tone="info"
          action={
            <Button
              render={<Link to="/masters?list=company" />}
              variant="outline"
            >
              Add company
            </Button>
          }
        >
          Add a company before recording job work.
        </ScreenNotice>
      ) : (
        <>
          <MetricStrip
            label="Job-work summary"
            metrics={[
              {
                label: "Remaining sent weight",
                value: data
                  ? fmtKg(
                      pending.reduce(
                        (sum, send) => sum + pendingJobKg(send),
                        0,
                      ),
                    )
                  : undefined,
                unit: "kg",
                detail: "Portions still at workers",
                icon: Truck,
              },
              {
                label: "Open send-outs",
                value: data ? String(pending.length) : undefined,
                icon: Clock,
              },
              {
                label: "Workers with yarn",
                value: data
                  ? String(new Set(pending.map((send) => send.workerId)).size)
                  : undefined,
              },
            ]}
          />
          <RegisterCard>
            {!data ? (
              <div role="status" aria-label="Loading job work">
                <RegisterToolbarSkeleton />
                {[0, 1, 2].map((i) => (
                  <div className="p-5" key={i}>
                    <Skeleton className="h-10 w-full" />
                  </div>
                ))}
              </div>
            ) : (
              <>
                <RegisterToolbar
                  title="Send-outs"
                  count={filtered.length}
                  total={data.sends.length}
                  search={search}
                  onSearchChange={setSearch}
                  searchLabel="Search job work"
                  placeholder="Search worker, challan, lot, owner or color…"
                  sort={sort}
                  sortOptions={SORT_OPTIONS}
                  onSortChange={setSort}
                  filters={chips}
                  onClearFilters={() =>
                    setFilters({ workerId: "", status: "all" })
                  }
                  onClearAll={clear}
                >
                  <RegisterFilterField
                    label="Worker"
                    value={filters.workerId}
                    onChange={(workerId) =>
                      setFilters((current) => ({ ...current, workerId }))
                    }
                    options={[
                      { value: "", label: "All workers" },
                      ...workerOptions,
                    ]}
                  />
                  <RegisterFilterField
                    label="Status"
                    value={filters.status}
                    onChange={(status) =>
                      setFilters((current) => ({ ...current, status }))
                    }
                    options={[
                      { value: "all", label: "All send-outs" },
                      { value: "pending", label: "Pending" },
                      { value: "completed", label: "Completed" },
                    ]}
                  />
                </RegisterToolbar>
                {!data.sends.length ? (
                  <div className="job-empty">
                    <Truck
                      className="size-8 text-muted-foreground"
                      aria-hidden
                    />
                    <h2 className="font-heading text-lg font-semibold">
                      No send-outs yet
                    </h2>
                    <p>
                      Send yarn from a raw receipt to start tracking job work.
                    </p>
                    {data.stock.length ? (
                      <Button onClick={() => setForm("send")}>Send yarn</Button>
                    ) : (
                      <Button
                        variant="outline"
                        render={<Link to="/raw-material" />}
                      >
                        Record raw material
                      </Button>
                    )}
                  </div>
                ) : !filtered.length ? (
                  <RegisterNoMatches onClear={clear} />
                ) : (
                  <>
                    <div className="job-wide">
                      <RegisterTable label="Job-work send-outs">
                        <table className="data-table job-table">
                          <thead>
                            <tr>
                              <SortableHeading
                                column="workerName"
                                sort={sort}
                                onSortChange={setSort}
                              >
                                Worker / challan
                              </SortableHeading>
                              <th>Lot / owner</th>
                              <SortableHeading
                                column="date"
                                sort={sort}
                                onSortChange={setSort}
                              >
                                Sent
                              </SortableHeading>
                              <th className="numeric">Sent kg</th>
                              <SortableHeading
                                column="pendingKg"
                                sort={sort}
                                onSortChange={setSort}
                                numeric
                              >
                                Pending kg
                              </SortableHeading>
                              <th>
                                <span className="sr-only">Actions</span>
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {pagination.rows.map((send) => (
                              <tr key={send.id}>
                                <td>
                                  <p className="font-medium">
                                    {send.workerName}
                                  </p>
                                  <p className="text-xs text-muted-foreground">
                                    {send.number}
                                  </p>
                                  {status(send)}
                                </td>
                                <td>
                                  <p>
                                    {send.lotNo ?? "No lot"} ·{" "}
                                    {send.denier ?? "No denier"}
                                  </p>
                                  <p className="text-xs text-muted-foreground">
                                    {send.ownerName}
                                  </p>
                                </td>
                                <td>{fmtDay(send.date)}</td>
                                <td className="numeric">{fmtKg(send.netKg)}</td>
                                <td className="numeric font-medium">
                                  {fmtKg(pendingJobKg(send))}
                                </td>
                                <td>{actions(send)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </RegisterTable>
                    </div>
                    <div className="job-phone">
                      {pagination.rows.map((send) => (
                        <article className="receipt-card" key={send.id}>
                          <div className="flex flex-wrap justify-between gap-2">
                            <h2 className="min-w-0 font-medium wrap-anywhere">
                              {send.workerName}
                            </h2>
                            <span className="text-sm tabular-nums">
                              {fmtKg(pendingJobKg(send))} kg pending
                            </span>
                          </div>
                          <p className="text-sm text-muted-foreground">
                            {send.number} · {fmtDay(send.date)}
                          </p>
                          <p className="text-sm">
                            {send.lotNo ?? "No lot"} ·{" "}
                            {send.denier ?? "No denier"}
                          </p>
                          <p className="text-sm text-muted-foreground">
                            {send.ownerName} · {fmtKg(send.netKg)} kg sent
                          </p>
                          {status(send)}
                          {actions(send)}
                        </article>
                      ))}
                    </div>
                  </>
                )}
                <RegisterPagination pagination={pagination} />
              </>
            )}
          </RegisterCard>
        </>
      )}
      {activeCompanyId && data && form === "send" && (
        <JobSendForm
          key={`send-${activeCompanyId}`}
          companyId={activeCompanyId}
          stock={data.stock}
          masters={masterRecords}
          onClose={() => setForm(null)}
          onSaved={saved}
          onMaster={acceptMaster}
        />
      )}
      {activeCompanyId && data && form === "receive" && (
        <JobReceiveForm
          key={`receive-${activeCompanyId}`}
          companyId={activeCompanyId}
          sends={data.sends}
          initialSend={receiving}
          masters={masterRecords}
          onClose={() => setForm(null)}
          onSaved={saved}
          onMaster={acceptMaster}
        />
      )}
      {details &&
        details.companyId === activeCompanyId &&
        dataScope === scope && (
          <JobWorkDetails
            key={`${details.id}-${details.receipts.length}`}
            send={details}
            onClose={() => setDetails(null)}
            onReceive={() => receive(details)}
            canReceive={data !== null}
          />
        )}
    </PageLayout>
  );
}
