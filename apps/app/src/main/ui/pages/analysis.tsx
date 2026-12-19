import { Fragment, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  AlarmClock,
  ArrowRight,
  Ban,
  ChevronRight,
  CircleCheck,
  Clock3,
  Factory,
  FileWarning,
  Inbox,
  Package,
  PackageMinus,
  PackageX,
  ReceiptText,
  Route,
  Scale,
  Warehouse,
  type LucideIcon,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import {
  ANALYSIS_TABS,
  hasAnalysisAccess,
  type AnalysisAlertKind,
  type AnalysisTab,
  type JobWorkerBalanceRow,
  type OrderFlowRow,
  type PackingGodownRow,
} from "@kataria-syntex/shared/analysis-core";
import { fmtCount, fmtDay, fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import {
  formatOrderNumber,
  ORDER_STATUSES,
  type OrderStatus,
} from "@kataria-syntex/shared/orders-core";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import {
  registerPeriodBounds,
  type RegisterSort,
} from "@kataria-syntex/app-core/registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { analysisQueryOptions } from "@/lib/analysis-queries";
import { registerAccountKey } from "@/lib/query";
import { useMasters } from "@/store/masters";
import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useLiveSearchParams } from "@/ui/hooks/use-live-search-params";
import { useSectionChipsScroll } from "@/ui/hooks/use-section-chips-scroll";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
import { orderStatusBadgeVariant } from "@/ui/lib/order-status";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { MetricStrip } from "@/ui/components/metric-strip";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Skeleton } from "@/ui/components/motion";
import {
  RegisterActions,
  RegisterCard,
  RegisterCardActions,
  RegisterCardFacts,
  RegisterCardHeader,
  RegisterTable,
  CountPill,
  type RegisterAction,
} from "@/ui/components/register-card";
import {
  REGISTER_PERIOD_OPTIONS,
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
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import { DateField } from "@/ui/components/ui/date-field";
import "@/ui/styles/analysis.css";

type RegisterPeriod = Parameters<typeof registerPeriodBounds>[0];

type SortKey = "pending" | "days" | "worker" | "order" | "ready" | "dispatched";

const SORT_OPTIONS: Record<
  AnalysisTab,
  readonly RegisterSortOption<SortKey>[]
> = {
  job_worker: [
    {
      label: "Pending: high to low",
      sort: { key: "pending", direction: "desc" },
    },
    {
      label: "Pending: low to high",
      sort: { key: "pending", direction: "asc" },
    },
    {
      label: "Days pending: most first",
      sort: { key: "days", direction: "desc" },
    },
    {
      label: "Days pending: fewest first",
      sort: { key: "days", direction: "asc" },
    },
    { label: "Job worker: A to Z", sort: { key: "worker", direction: "asc" } },
    { label: "Job worker: Z to A", sort: { key: "worker", direction: "desc" } },
  ],
  order_flow: [
    {
      label: "Order: newest first",
      sort: { key: "order", direction: "desc" },
    },
    { label: "Order: oldest first", sort: { key: "order", direction: "asc" } },
    {
      label: "Order pending: high to low",
      sort: { key: "pending", direction: "desc" },
    },
    {
      label: "Order pending: low to high",
      sort: { key: "pending", direction: "asc" },
    },
  ],
  packing_godown: [
    {
      label: "Ready kg: high to low",
      sort: { key: "ready", direction: "desc" },
    },
    {
      label: "Ready kg: low to high",
      sort: { key: "ready", direction: "asc" },
    },
    {
      label: "On challan: high to low",
      sort: { key: "dispatched", direction: "desc" },
    },
    {
      label: "On challan: low to high",
      sort: { key: "dispatched", direction: "asc" },
    },
  ],
};

const TAB_META: Record<
  AnalysisTab,
  {
    label: string;
    icon: LucideIcon;
    title: string;
    emptyTitle: string;
    emptyNote: string;
    tableColumns: number;
    cardEstimate: number;
  }
> = {
  job_worker: {
    label: "Job Worker Balance",
    icon: Scale,
    title: "Job worker balances",
    emptyTitle: "No job worker balances yet",
    emptyNote:
      "Yarn sent to a job worker and the good yarn received back appear here.",
    tableColumns: 9,
    cardEstimate: 176,
  },
  order_flow: {
    label: "Order Flow Trace",
    icon: Route,
    title: "Order flow",
    emptyTitle: "No order activity yet",
    emptyNote:
      "Orders with yarn sent, received, packed or dispatched appear here.",
    tableColumns: 5,
    cardEstimate: 244,
  },
  packing_godown: {
    label: "Packing & Godown Match",
    icon: Warehouse,
    title: "Packing and godown",
    emptyTitle: "No packed or dispatched stock yet",
    emptyNote:
      "Packed boxes, challan dispatches and received yarn appear here.",
    tableColumns: 7,
    cardEstimate: 212,
  },
};

const ALERT_META: Record<
  AnalysisAlertKind,
  { label: string; icon: LucideIcon; tone: "warning" | "destructive" | "info" }
> = {
  pending_job_work: {
    label: "Worker balance",
    icon: Clock3,
    tone: "warning",
  },
  overdue_job_work: {
    label: "Overdue send",
    icon: AlarmClock,
    tone: "destructive",
  },
  unmatched_receive: {
    label: "Unmatched receive",
    icon: PackageMinus,
    tone: "info",
  },
  unmatched_packing: {
    label: "Unmatched packing",
    icon: PackageX,
    tone: "warning",
  },
  unmatched_challan: {
    label: "Unmatched challan",
    icon: FileWarning,
    tone: "info",
  },
  reject: { label: "Reject", icon: Ban, tone: "destructive" },
};

const FLOW_STAGES = [
  { key: "ordered", label: "Ordered" },
  { key: "sent", label: "Sent" },
  { key: "received", label: "Received" },
  { key: "packed", label: "Packed" },
  { key: "dispatched", label: "Dispatched" },
  { key: "pending", label: "Pending" },
] as const;

/** One collator for every sorted register, never one per comparison. */
const collator = new Intl.Collator("en-IN", {
  numeric: true,
  sensitivity: "base",
});

function readTab(value: string | null): AnalysisTab {
  return ANALYSIS_TABS.find((tab) => tab === value) ?? "job_worker";
}

function orderPath(orderId: string): string {
  return `/orders?task=detail:${encodeURIComponent(orderId)}`;
}

function jobWorkPath(tab: "sent" | "received", record?: string): string {
  const params = new URLSearchParams({ tab });
  if (record) params.set("record", record);
  return `/job-work?${params.toString()}`;
}

/** Where one alert opens: the record it names, in the screen that owns it. */
function alertPath(kind: AnalysisAlertKind, refId: string): string {
  switch (kind) {
    case "pending_job_work":
      // A worker balance, not one record: open the send list it is read from.
      return jobWorkPath("sent");
    case "overdue_job_work":
      return jobWorkPath("sent", refId);
    case "unmatched_receive":
    case "reject":
      return jobWorkPath("received", refId);
    case "unmatched_packing":
      return `/packing?record=${encodeURIComponent(refId)}`;
    case "unmatched_challan":
      return `/challans?record=${encodeURIComponent(refId)}`;
  }
}

function lossGainWord(value: number): string {
  if (value === 0) return "No loss";
  return value > 0 ? "Gain" : "Loss";
}

function lossGainKgText(value: number): string {
  return value === 0
    ? lossGainWord(value)
    : `${lossGainWord(value)} ${fmtKg(Math.abs(value))}\u00a0kg`;
}

function lossGainPercentText(kg: number, percent: number): string {
  return kg === 0
    ? lossGainWord(kg)
    : `${lossGainWord(kg)} ${fmtKg(Math.abs(percent))}\u00a0%`;
}

/** A stored status reads as words: "in_progress" becomes "In progress". */
function statusLabel(value: string): string {
  return value
    .replaceAll("_", " ")
    .replace(/^./, (letter) => letter.toUpperCase());
}

function knownOrderStatus(value: string): OrderStatus | null {
  return ORDER_STATUSES.find((status) => status === value) ?? null;
}

type BalanceRow = JobWorkerBalanceRow & { id: string; kind: "job_worker" };
type FlowRow = OrderFlowRow & { id: string; kind: "order_flow" };
type PackingRow = PackingGodownRow & { id: string; kind: "packing_godown" };
type AnalysisRow = BalanceRow | FlowRow | PackingRow;

function sortBalanceRows(
  rows: readonly BalanceRow[],
  sort: RegisterSort<SortKey>,
): BalanceRow[] {
  const direction = sort.direction === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (sort.key === "pending") return (a.pendingKg - b.pendingKg) * direction;
    if (sort.key === "days") return (a.daysPending - b.daysPending) * direction;
    if (sort.key === "worker")
      return collator.compare(a.jobWorkerName, b.jobWorkerName) * direction;
    return 0;
  });
}

function sortFlowRows(
  rows: readonly FlowRow[],
  sort: RegisterSort<SortKey>,
): FlowRow[] {
  const direction = sort.direction === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (sort.key === "order")
      return (a.orderNumber - b.orderNumber) * direction;
    if (sort.key === "pending") return (a.pendingKg - b.pendingKg) * direction;
    return 0;
  });
}

function sortPackingRows(
  rows: readonly PackingRow[],
  sort: RegisterSort<SortKey>,
): PackingRow[] {
  const direction = sort.direction === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (sort.key === "ready") return (a.readyKg - b.readyKg) * direction;
    if (sort.key === "dispatched")
      return (a.dispatchedKg - b.dispatchedKg) * direction;
    return 0;
  });
}

/** One mounted row of a virtual window. */
type WindowRow = {
  index: number;
  start: number;
  measure: (element: HTMLElement | null) => void;
};

/**
 * The phone card list for one tab. The virtualizer lives here so scrolling the
 * page never re-renders the page's toolbar and summary.
 */
function AnalysisCards<T extends { id: string }>({
  rows,
  windowKey,
  estimateSize,
  renderCard,
}: {
  rows: readonly T[];
  windowKey: string;
  estimateSize: number;
  renderCard: (row: T, item: WindowRow) => ReactNode;
}) {
  const listRef = useRef<HTMLUListElement | null>(null);
  const virtual = useRegisterWindow(rows, listRef, estimateSize, {
    enabled: true,
    anchorIsList: true,
    windowKey,
  });
  const items = virtual.getVirtualItems();
  return (
    <ul
      ref={listRef}
      className="receipt-cards register-virtual-list"
      style={{ height: virtual.getTotalSize() }}
    >
      {items.map((item) => {
        const row = rows[item.index];
        if (!row) return null;
        return (
          <Fragment key={item.key}>
            {renderCard(row, {
              index: item.index,
              start: item.start,
              measure: virtual.measureElement,
            })}
          </Fragment>
        );
      })}
    </ul>
  );
}

/**
 * The wide table for one tab, windowed the same way as the other registers.
 * `head` is the tab's own header row and `renderRow` its body row.
 */
function AnalysisTableWindow<T extends { id: string }>({
  label,
  criteriaKey,
  rows,
  windowKey,
  colSpan,
  head,
  renderRow,
}: {
  label: string;
  criteriaKey: string;
  rows: readonly T[];
  windowKey: string;
  colSpan: number;
  head: ReactNode;
  renderRow: (row: T, item: WindowRow) => ReactNode;
}) {
  const bodyRef = useRef<HTMLTableSectionElement | null>(null);
  const virtual = useRegisterWindow(rows, bodyRef, TABLE_ROW_ESTIMATE, {
    enabled: true,
    anchorIsList: true,
    windowKey,
  });
  const items = virtual.getVirtualItems();
  const bottom = virtual.getTotalSize() - (items.at(-1)?.end ?? 0);
  return (
    <RegisterTable label={label} criteriaKey={criteriaKey}>
      <table className="data-table analysis-table">
        <thead>{head}</thead>
        <tbody ref={bodyRef}>
          <RegisterWindowRows
            items={items}
            colSpan={colSpan}
            renderRow={(item) => {
              const row = rows[item.index];
              if (!row) return null;
              return renderRow(row, {
                index: item.index,
                start: item.start,
                measure: virtual.measureElement,
              });
            }}
          />
          <RegisterVirtualSpacer height={bottom} colSpan={colSpan} />
        </tbody>
      </table>
    </RegisterTable>
  );
}

/** Two-line numeric cell: the count, then its quiet weight. */
function QuantityCell({
  cones,
  kg,
  pending = false,
  negative = false,
}: {
  cones: number;
  kg: number;
  pending?: boolean;
  negative?: boolean;
}) {
  return (
    <td className="analysis-num" data-pending={pending ? "" : undefined}>
      <p className="analysis-figure">{fmtCount(cones, "cone", "cones")}</p>
      <p
        className="analysis-figure-note"
        data-negative={negative ? "" : undefined}
      >
        {`${fmtKg(kg)}\u00a0kg`}
      </p>
    </td>
  );
}

function OrderFlow({ row, compact }: { row: OrderFlowRow; compact?: boolean }) {
  const values = {
    ordered: { kg: row.orderedKg, cones: row.orderedCones },
    sent: { kg: row.sentKg, cones: row.sentCones },
    received: { kg: row.receivedKg, cones: row.receivedCones },
    packed: { kg: row.packedKg, cones: row.packedCones },
    dispatched: { kg: row.dispatchedKg, cones: row.dispatchedCones },
    pending: { kg: row.pendingKg, cones: row.pendingCones },
  };
  return (
    <ol
      className={compact ? "analysis-flow analysis-flow-card" : "analysis-flow"}
      aria-label={`Quantity flow for ${formatOrderNumber(row.orderNumber)}`}
    >
      {FLOW_STAGES.map((stage) => {
        const value = values[stage.key];
        return (
          <li
            key={stage.key}
            className="analysis-flow-step"
            data-stage={stage.key}
            data-negative={value.kg < 0 ? "" : undefined}
          >
            <span className="analysis-flow-label">{stage.label}</span>
            <span className="analysis-flow-value">
              {fmtKg(value.kg)}
              {"\u00a0"}
              <span className="analysis-unit">kg</span>
            </span>
            <span className="analysis-flow-note">
              {fmtCount(value.cones, "cone", "cones")}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function AnalysisAlertRow({
  alert,
}: {
  alert: {
    kind: AnalysisAlertKind;
    refId: string;
    refNo: string;
    message: string;
    netKg: number;
  };
}) {
  const meta = ALERT_META[alert.kind];
  const Icon = meta.icon;
  return (
    <Link
      to={alertPath(alert.kind, alert.refId)}
      className="analysis-alert"
      data-tone={meta.tone}
    >
      <span className="analysis-alert-icon" aria-hidden>
        <Icon />
      </span>
      <span className="analysis-alert-body">
        <span className="analysis-alert-head">
          <span className="analysis-alert-kind">{meta.label}</span>
          <span className="analysis-alert-ref">{alert.refNo}</span>
        </span>
        <span className="analysis-alert-message">{alert.message}</span>
      </span>
      <span className="analysis-alert-tail">
        <span className="analysis-alert-kg">
          {fmtKg(alert.netKg)} <span className="analysis-unit">kg</span>
        </span>
        <ChevronRight className="size-(--icon-size-sm)" aria-hidden />
      </span>
    </Link>
  );
}

function AnalysisAlerts({
  alerts,
  loading,
}: {
  alerts: readonly {
    kind: AnalysisAlertKind;
    refId: string;
    refNo: string;
    message: string;
    netKg: number;
  }[];
  loading: boolean;
}) {
  return (
    <section
      className="analysis-alerts"
      aria-labelledby="analysis-alerts-title"
    >
      <div className="analysis-alerts-head">
        <h2 id="analysis-alerts-title">Unmatched and exception alerts</h2>
        {!loading && <CountPill>{fmtInt(alerts.length)}</CountPill>}
      </div>
      {loading ? (
        <div className="analysis-alert-grid" aria-hidden>
          <div className="analysis-alert analysis-alert-loading">
            <Skeleton className="h-[1lh] w-2/3" />
          </div>
          <div className="analysis-alert analysis-alert-loading">
            <Skeleton className="h-[1lh] w-1/2" />
          </div>
        </div>
      ) : alerts.length === 0 ? (
        <p className="analysis-alerts-clear">
          <CircleCheck aria-hidden />
          Everything matches. No overdue or unmatched items.
        </p>
      ) : (
        <div className="analysis-alert-grid">
          {alerts.map((alert, index) => (
            <AnalysisAlertRow
              key={`${alert.kind}:${alert.refId}:${index}`}
              alert={alert}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function AnalysisSkeleton({
  phone,
  columns,
}: {
  phone: boolean;
  columns: number;
}) {
  return (
    <div
      role="status"
      aria-label="Loading analysis…"
      className="register-loading"
    >
      <span className="sr-only">Loading analysis…</span>
      {phone ? (
        <div aria-hidden>
          {Array.from({ length: 3 }, (_, index) => (
            <div
              key={index}
              className="receipt-card register-loading-card analysis-skeleton-card"
            >
              <div className="analysis-skeleton-head">
                <Skeleton className="h-[1lh] w-40 max-w-full" />
                <Skeleton className="h-[1lh] w-16" />
              </div>
              <Skeleton className="h-2.5 w-2/3" />
              <div className="analysis-skeleton-facts">
                <Skeleton className="h-[1lh] w-20" />
                <Skeleton className="h-[1lh] w-20" />
                <Skeleton className="h-[1lh] w-14" />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="register-table-scroll" aria-hidden>
          <table className="data-table analysis-table">
            <thead>
              <tr>
                {Array.from({ length: columns }, (_, index) => (
                  <th key={index}>
                    <Skeleton className="h-3 w-16" />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: 4 }, (_, row) => (
                <tr key={row}>
                  {Array.from({ length: columns }, (_, column) => (
                    <td key={column}>
                      <Skeleton className="h-[1lh] w-20 max-w-full" />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function AnalysisPage() {
  const user = useAuth((state) => state.user);
  const companyId = useMasters((state) => state.activeCompanyId);
  const companiesLoaded = useMasters((state) => state.companiesLoaded);
  const canRead = hasAnalysisAccess((permission) => canWork(user, permission));
  const canAddCompany = canWork(user, "masters.manage");
  const account = registerAccountKey(user);
  const phone = useFormFactor();
  const navigate = useNavigate();
  const [params, setParams] = useLiveSearchParams();
  const tab = readTab(params.get("tab"));
  // The active view chip scrolls into view on mount and on every tab change,
  // the same shared hook the Masters list tabs use, so a phone row never cuts
  // the chosen chip off at its edge.
  const tabsRef = useSectionChipsScroll(tab);
  const [search, setSearch] = useState("");
  const query = useDebouncedValue(search).trim();
  const [period, setPeriod] = useState<RegisterPeriod>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const bounds = useMemo(() => registerPeriodBounds(period), [period]);
  const first = from || bounds?.first;
  const last = to || bounds?.last;
  const criteria = useMemo(
    () => ({
      tab,
      q: query || undefined,
      first,
      last,
    }),
    [tab, query, first, last],
  );
  const analysis = useQuery({
    ...analysisQueryOptions(companyId, criteria),
    enabled: Boolean(account && companyId && canRead),
  });
  const data = analysis.data;
  const activeMeta = TAB_META[tab];
  const ActiveIcon = activeMeta.icon;
  const sortOptions = SORT_OPTIONS[tab];
  const [sort, setSort] = useState<RegisterSort<SortKey>>(
    SORT_OPTIONS.job_worker[0].sort,
  );
  const activeSort =
    sortOptions.find(
      (option) =>
        option.sort.key === sort.key &&
        option.sort.direction === sort.direction,
    )?.sort ?? sortOptions[0].sort;

  const balanceRows = useMemo<BalanceRow[]>(
    () =>
      sortBalanceRows(
        (data?.tab === "job_worker" ? data.jobWorkerRows : []).map((row) => ({
          ...row,
          kind: "job_worker",
          id: `${row.jobWorkerId}:${row.lotNo}:${row.denier}:${row.colorId ?? row.colorLabel}`,
        })),
        activeSort,
      ),
    [data, activeSort],
  );
  const flowRows = useMemo<FlowRow[]>(
    () =>
      sortFlowRows(
        (data?.tab === "order_flow" ? data.orderFlowRows : []).map((row) => ({
          ...row,
          kind: "order_flow",
          id: row.orderId,
        })),
        activeSort,
      ),
    [data, activeSort],
  );
  const packingRows = useMemo<PackingRow[]>(
    () =>
      sortPackingRows(
        (data?.tab === "packing_godown" ? data.packingRows : []).map((row) => ({
          ...row,
          kind: "packing_godown",
          id: row.key,
        })),
        activeSort,
      ),
    [data, activeSort],
  );
  const rows: readonly AnalysisRow[] =
    tab === "job_worker"
      ? balanceRows
      : tab === "order_flow"
        ? flowRows
        : packingRows;

  const metrics = useMemo(() => {
    const workerCones =
      data?.tab === "job_worker"
        ? data.jobWorkerRows.reduce((sum, row) => sum + row.pendingCones, 0)
        : undefined;
    const ready =
      data?.tab === "packing_godown"
        ? data.packingRows.reduce(
            (sum, row) => ({
              boxes: sum.boxes + row.readyBoxes,
              kg: sum.kg + row.readyKg,
            }),
            { boxes: 0, kg: 0 },
          )
        : undefined;
    return [
      {
        label: "Pending at job workers",
        value: data ? fmtKg(data.totals.pendingKg) : undefined,
        unit: "kg",
        detail:
          workerCones === undefined
            ? undefined
            : `${fmtInt(workerCones)}\u00a0cones`,
      },
      {
        label: "Overdue sends",
        value: data
          ? fmtInt(
              data.alerts.filter((alert) => alert.kind === "overdue_job_work")
                .length,
            )
          : undefined,
      },
      {
        label: "Packed stock",
        value: data ? fmtKg(data.totals.packedKg) : undefined,
        unit: "kg",
        detail: ready ? `${fmtInt(ready.boxes)}\u00a0boxes ready` : undefined,
      },
      {
        label: "Unmatched alerts",
        value: data ? fmtInt(data.alerts.length) : undefined,
      },
    ];
  }, [data]);

  const filters = useMemo(
    () => [
      ...(period !== "all"
        ? [
            {
              key: "period",
              label: `Date: ${
                REGISTER_PERIOD_OPTIONS.find(
                  (option) => option.value === period,
                )?.label ?? period
              }`,
              onRemove: () => setPeriod("all"),
            },
          ]
        : []),
      ...(from
        ? [
            {
              key: "from",
              label: `From: ${fmtDay(from)}`,
              onRemove: () => setFrom(""),
            },
          ]
        : []),
      ...(to
        ? [
            {
              key: "to",
              label: `To: ${fmtDay(to)}`,
              onRemove: () => setTo(""),
            },
          ]
        : []),
    ],
    [period, from, to],
  );
  const hasCriteria = Boolean(search.trim() || period !== "all" || from || to);
  const clearFilters = () => {
    setPeriod("all");
    setFrom("");
    setTo("");
  };
  const clearAll = () => {
    setSearch("");
    clearFilters();
  };
  const selectTab = (next: AnalysisTab) => {
    setParams(
      (current) => {
        const copy = new URLSearchParams(current);
        copy.set("tab", next);
        return copy;
      },
      { replace: true },
    );
  };
  const windowKey = useMemo(
    () => JSON.stringify([account, criteria, activeSort]),
    [account, criteria, activeSort],
  );

  const balanceActions = (row: BalanceRow): RegisterAction[] => [
    {
      label: "Receive back",
      name: `Receive back from ${row.jobWorkerName}`,
      icon: Inbox,
      onSelect: () => navigate(jobWorkPath("received")),
    },
    {
      label: "Open",
      name: `Open job work for ${row.jobWorkerName}`,
      icon: ArrowRight,
      onSelect: () => navigate(jobWorkPath("sent")),
    },
  ];
  const flowActions = (row: FlowRow): RegisterAction[] => [
    {
      label: "Open order",
      name: `Open ${formatOrderNumber(row.orderNumber)}`,
      icon: ArrowRight,
      onSelect: () => navigate(orderPath(row.orderId)),
    },
  ];
  const packingActions = (): RegisterAction[] => [
    {
      label: "Packing",
      name: "Open packing",
      icon: Package,
      onSelect: () => navigate("/packing"),
    },
    {
      label: "Job work",
      name: "Open job work",
      icon: Factory,
      onSelect: () => navigate("/job-work"),
    },
    {
      label: "Challans",
      name: "Open challans",
      icon: ReceiptText,
      onSelect: () => navigate("/challans"),
    },
  ];

  const renderBalanceCard = (row: BalanceRow, item: WindowRow) => (
    <li
      className="receipt-card"
      data-index={item.index}
      data-last={item.index === balanceRows.length - 1 ? "" : undefined}
      ref={item.measure}
      style={{ transform: `translateY(${item.start}px)` }}
    >
      <RegisterCardHeader
        quantity={
          <span
            className="analysis-card-pending"
            data-negative={row.pendingKg < 0 ? "" : undefined}
          >
            {fmtKg(row.pendingKg)}
            {"\u00a0"}
            <span className="analysis-unit">kg</span>
          </span>
        }
      >
        <Link className="record-link receipt-title" to={jobWorkPath("sent")}>
          {row.jobWorkerName}
        </Link>
      </RegisterCardHeader>
      <RegisterCardFacts
        facts={[`Lot ${row.lotNo}`, row.denier, row.colorLabel]}
      />
      <p className="analysis-card-line">
        Sent {fmtKg(row.sentKg)}
        {"\u00a0"}kg · Received {fmtKg(row.receivedKg)}
        {"\u00a0"}kg ·{" "}
        {lossGainPercentText(row.lossGainKg, row.lossGainPercent)}
      </p>
      <RegisterCardActions>
        <RegisterActions
          record={row.jobWorkerName}
          actions={balanceActions(row)}
          layout="card"
        />
      </RegisterCardActions>
    </li>
  );

  const renderBalanceRow = (row: BalanceRow, item: WindowRow) => (
    <tr
      key={row.id}
      data-index={item.index}
      data-opens-record=""
      ref={item.measure}
    >
      <td>
        <Link className="record-link" to={jobWorkPath("sent")}>
          {row.jobWorkerName}
        </Link>
      </td>
      <td>
        <p>
          Lot <span className="whitespace-nowrap">{row.lotNo}</span>
        </p>
        <RegisterCardFacts facts={[row.denier, row.colorLabel]} />
      </td>
      <QuantityCell cones={row.sentCones} kg={row.sentKg} />
      <QuantityCell cones={row.receivedCones} kg={row.receivedKg} />
      <QuantityCell cones={row.rejectCones} kg={row.rejectKg} />
      <QuantityCell
        cones={row.pendingCones}
        kg={row.pendingKg}
        pending
        negative={row.pendingKg < 0}
      />
      <td className="analysis-num">
        <p className="analysis-figure">{lossGainKgText(row.lossGainKg)}</p>
        <p className="analysis-figure-note">
          {fmtKg(Math.abs(row.lossGainPercent))}%
        </p>
      </td>
      <td className="analysis-num">
        <p className="analysis-figure">{fmtInt(row.daysPending)}</p>
        <p className="analysis-figure-note">
          {row.daysPending === 1 ? "day" : "days"}
        </p>
      </td>
      <td className="register-col-actions" data-actions="">
        <div className="register-row-actions">
          <RegisterActions
            record={row.jobWorkerName}
            actions={balanceActions(row)}
            layout="row"
          />
        </div>
      </td>
    </tr>
  );

  const renderFlowCard = (row: FlowRow, item: WindowRow) => (
    <li
      className="receipt-card"
      data-index={item.index}
      data-last={item.index === flowRows.length - 1 ? "" : undefined}
      ref={item.measure}
      style={{ transform: `translateY(${item.start}px)` }}
    >
      <RegisterCardHeader
        quantity={
          <span
            className="analysis-card-pending"
            data-negative={row.pendingKg < 0 ? "" : undefined}
          >
            {fmtKg(row.pendingKg)}
            {"\u00a0"}
            <span className="analysis-unit">kg</span>
          </span>
        }
      >
        <Link className="record-link receipt-title" to={orderPath(row.orderId)}>
          {formatOrderNumber(row.orderNumber)}
        </Link>
      </RegisterCardHeader>
      <RegisterCardFacts
        facts={[row.partyName, fmtDay(row.date), statusLabel(row.status)]}
      />
      <OrderFlow row={row} compact />
      <RegisterCardActions>
        <RegisterActions
          record={formatOrderNumber(row.orderNumber)}
          actions={flowActions(row)}
          layout="card"
        />
      </RegisterCardActions>
    </li>
  );

  const renderFlowRow = (row: FlowRow, item: WindowRow) => {
    const status = knownOrderStatus(row.status);
    return (
      <tr
        key={row.id}
        data-index={item.index}
        data-opens-record=""
        ref={item.measure}
      >
        <td>
          <Link className="record-link" to={orderPath(row.orderId)}>
            {formatOrderNumber(row.orderNumber)}
          </Link>
          <p className="table-secondary">{row.partyName}</p>
        </td>
        <td className="register-col-date tabular-nums whitespace-nowrap">
          {fmtDay(row.date)}
        </td>
        <td>
          <Badge
            variant={status ? orderStatusBadgeVariant(status) : "secondary"}
            className="status-badge"
          >
            {statusLabel(row.status)}
          </Badge>
        </td>
        <td className="analysis-flow-cell">
          <OrderFlow row={row} />
        </td>
        <td className="register-col-actions" data-actions="">
          <div className="register-row-actions">
            <RegisterActions
              record={formatOrderNumber(row.orderNumber)}
              actions={flowActions(row)}
              layout="row"
            />
          </div>
        </td>
      </tr>
    );
  };

  const renderPackingCard = (row: PackingRow, item: WindowRow) => (
    <li
      className="receipt-card"
      data-index={item.index}
      data-last={item.index === packingRows.length - 1 ? "" : undefined}
      ref={item.measure}
      style={{ transform: `translateY(${item.start}px)` }}
    >
      <RegisterCardHeader
        quantity={
          <span className="analysis-card-pending">
            {fmtInt(row.readyBoxes)}
            {"\u00a0"}
            <span className="analysis-unit">
              {row.readyBoxes === 1 ? "box" : "boxes"}
            </span>
          </span>
        }
      >
        <Link className="record-link receipt-title" to="/packing">
          Lot <span className="whitespace-nowrap">{row.lotNo}</span>
        </Link>
      </RegisterCardHeader>
      <RegisterCardFacts facts={[row.denier, row.colorLabel]} />
      <dl className="analysis-facts">
        <div className="analysis-fact">
          <dt className="analysis-fact-label">Received</dt>
          <dd className="analysis-fact-value">{`${fmtKg(row.receivedKg)}\u00a0kg`}</dd>
        </div>
        <div className="analysis-fact">
          <dt className="analysis-fact-label">Packed</dt>
          <dd className="analysis-fact-value">{`${fmtKg(row.packedKg)}\u00a0kg`}</dd>
        </div>
        <div className="analysis-fact">
          <dt className="analysis-fact-label">On challan</dt>
          <dd className="analysis-fact-value">{`${fmtKg(row.dispatchedKg)}\u00a0kg`}</dd>
        </div>
        <div className="analysis-fact">
          <dt className="analysis-fact-label">Ready on floor</dt>
          <dd className="analysis-fact-value">{`${fmtKg(row.readyKg)}\u00a0kg`}</dd>
        </div>
        <div className="analysis-fact">
          <dt className="analysis-fact-label">Received not packed</dt>
          <dd
            className="analysis-fact-value"
            data-negative={row.receivedKg - row.packedKg < 0 ? "" : undefined}
          >
            {`${fmtKg(row.receivedKg - row.packedKg)}\u00a0kg`}
          </dd>
        </div>
      </dl>
      <RegisterCardActions>
        <RegisterActions
          record={`Lot ${row.lotNo}`}
          actions={packingActions()}
          layout="card"
        />
      </RegisterCardActions>
    </li>
  );

  const renderPackingRow = (row: PackingRow, item: WindowRow) => (
    <tr
      key={row.id}
      data-index={item.index}
      data-opens-record=""
      ref={item.measure}
    >
      <td>
        <Link className="record-link" to="/packing">
          Lot <span className="whitespace-nowrap">{row.lotNo}</span>
        </Link>
        <RegisterCardFacts facts={[row.denier, row.colorLabel]} />
      </td>
      <td className="analysis-num">
        <p className="analysis-figure">{`${fmtKg(row.receivedKg)}\u00a0kg`}</p>
      </td>
      <td className="analysis-num">
        <p className="analysis-figure">{`${fmtKg(row.packedKg)}\u00a0kg`}</p>
      </td>
      <td className="analysis-num">
        <p className="analysis-figure">{`${fmtKg(row.dispatchedKg)}\u00a0kg`}</p>
      </td>
      <td className="analysis-num">
        <p className="analysis-figure">
          {fmtCount(row.readyBoxes, "box", "boxes")}
        </p>
        <p className="analysis-figure-note">{`${fmtKg(row.readyKg)}\u00a0kg`}</p>
      </td>
      <td className="analysis-num">
        <p
          className="analysis-figure"
          data-negative={row.receivedKg - row.packedKg < 0 ? "" : undefined}
        >
          {`${fmtKg(row.receivedKg - row.packedKg)}\u00a0kg`}
        </p>
        <p className="analysis-figure-note">received not packed</p>
      </td>
      <td className="register-col-actions" data-actions="">
        <div className="register-row-actions">
          <RegisterActions
            record={`Lot ${row.lotNo}`}
            actions={packingActions()}
            layout="row"
          />
        </div>
      </td>
    </tr>
  );

  const tableHead =
    tab === "job_worker" ? (
      <tr>
        <th scope="col">Job worker</th>
        <th scope="col">Lot / denier / color</th>
        <th scope="col" className="analysis-num">
          Sent
        </th>
        <th scope="col" className="analysis-num">
          Received good
        </th>
        <th scope="col" className="analysis-num">
          Reject
        </th>
        <th scope="col" className="analysis-num">
          Pending
        </th>
        <th scope="col" className="analysis-num">
          Loss / gain
        </th>
        <th scope="col" className="analysis-num">
          Days pending
        </th>
        <th scope="col" className="register-col-actions text-right">
          Actions
        </th>
      </tr>
    ) : tab === "order_flow" ? (
      <tr>
        <th scope="col">Order</th>
        <th scope="col" className="register-col-date">
          Date
        </th>
        <th scope="col">Status</th>
        <th scope="col">Ordered to pending balance</th>
        <th scope="col" className="register-col-actions text-right">
          Actions
        </th>
      </tr>
    ) : (
      <tr>
        <th scope="col">Lot / denier / color</th>
        <th scope="col" className="analysis-num">
          Received
        </th>
        <th scope="col" className="analysis-num">
          Packed
        </th>
        <th scope="col" className="analysis-num">
          On challan
        </th>
        <th scope="col" className="analysis-num">
          Ready on floor
        </th>
        <th scope="col" className="analysis-num">
          Received not packed
        </th>
        <th scope="col" className="register-col-actions text-right">
          Actions
        </th>
      </tr>
    );

  return (
    <PageLayout>
      <PageHeader title="Match & Analysis" />
      {companiesLoaded && !companyId ? (
        <RegisterCard>
          <Empty className="register-empty">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Scale aria-hidden />
              </EmptyMedia>
              <EmptyTitle>Add a company first</EmptyTitle>
              <EmptyDescription>
                Match and analysis reads one company&apos;s stock.
              </EmptyDescription>
            </EmptyHeader>
            {canAddCompany && (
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
      ) : !canRead ? (
        <RegisterCard>
          <div className="analysis-notice">
            <ScreenNotice tone="error">
              You don&apos;t have permission to view match and analysis. Ask the
              owner for access.
            </ScreenNotice>
          </div>
        </RegisterCard>
      ) : (
        <>
          <MetricStrip
            className="register-summary"
            label="Analysis summary"
            filtered={hasCriteria}
            pending={analysis.isFetching && Boolean(data)}
            reserveNotes
            metrics={metrics}
          />
          {(analysis.isPending || data) && (
            <AnalysisAlerts
              alerts={data?.alerts ?? []}
              loading={analysis.isPending}
            />
          )}
          <section className="register-section">
            <RegisterToolbar
              loading={analysis.isPending}
              title={activeMeta.title}
              count={data?.tab === tab ? rows.length : undefined}
              search={search}
              onSearchChange={setSearch}
              searchLabel="Search match and analysis"
              placeholder="Search worker, lot, order or shade"
              sort={activeSort}
              sortOptions={sortOptions}
              onSortChange={setSort}
              filters={filters}
              onClearFilters={clearFilters}
              onClearAll={clearAll}
            >
              <RegisterFilterField
                label="Period"
                value={period}
                options={REGISTER_PERIOD_OPTIONS}
                onChange={setPeriod}
              />
              <DateField
                label="From date"
                value={from}
                onChange={setFrom}
                optional
              />
              <DateField label="To date" value={to} onChange={setTo} optional />
            </RegisterToolbar>
            {/* The view tabs sit above the register card on every screen,
                never inside the card itself. */}
            <div
              ref={tabsRef}
              className="section-chips register-section-chips analysis-tabs"
              role="group"
              aria-label="Analysis views"
            >
              {ANALYSIS_TABS.map((id) => {
                const meta = TAB_META[id];
                const Icon = meta.icon;
                return (
                  <button
                    key={id}
                    type="button"
                    className="section-chip"
                    aria-pressed={tab === id}
                    onClick={() => selectTab(id)}
                  >
                    <Icon aria-hidden />
                    <span>{meta.label}</span>
                  </button>
                );
              })}
            </div>
            <RegisterCard>
              {tab === "packing_godown" && data && (
                <p className="analysis-ledger">
                  <span>
                    Sent to job work{" "}
                    <strong>{`${fmtKg(data.totals.sentKg)}\u00a0kg`}</strong>
                  </span>
                  <span>
                    Received{" "}
                    <strong>{`${fmtKg(data.totals.receivedKg)}\u00a0kg`}</strong>
                  </span>
                  <span>
                    Packed{" "}
                    <strong>{`${fmtKg(data.totals.packedKg)}\u00a0kg`}</strong>
                  </span>
                  <span>
                    On challan{" "}
                    <strong>{`${fmtKg(data.totals.dispatchedKg)}\u00a0kg`}</strong>
                  </span>
                </p>
              )}
              {analysis.isError ? (
                <div className="analysis-notice">
                  <ScreenNotice
                    tone="error"
                    action={
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void analysis.refetch()}
                      >
                        Try again
                      </Button>
                    }
                  >
                    {friendlyError(analysis.error)}
                  </ScreenNotice>
                </div>
              ) : analysis.isPending ? (
                <DelayedSkeleton
                  reserve={
                    <div className="register-loading-reserve" aria-hidden />
                  }
                >
                  <AnalysisSkeleton
                    phone={phone}
                    columns={activeMeta.tableColumns}
                  />
                </DelayedSkeleton>
              ) : rows.length === 0 ? (
                hasCriteria ? (
                  <RegisterNoMatches onClear={clearAll} />
                ) : (
                  <Empty className="register-empty">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <ActiveIcon aria-hidden />
                      </EmptyMedia>
                      <EmptyTitle>{activeMeta.emptyTitle}</EmptyTitle>
                      <EmptyDescription>
                        {activeMeta.emptyNote}
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                )
              ) : phone ? (
                <AnalysisCards
                  rows={rows}
                  windowKey={windowKey}
                  estimateSize={activeMeta.cardEstimate}
                  renderCard={(row, item) => {
                    if (row.kind === "job_worker")
                      return renderBalanceCard(row, item);
                    if (row.kind === "order_flow")
                      return renderFlowCard(row, item);
                    return renderPackingCard(row, item);
                  }}
                />
              ) : (
                <AnalysisTableWindow
                  label="Match and analysis records"
                  criteriaKey={windowKey}
                  rows={rows}
                  windowKey={windowKey}
                  colSpan={activeMeta.tableColumns}
                  head={tableHead}
                  renderRow={(row, item) => {
                    if (row.kind === "job_worker")
                      return renderBalanceRow(row, item);
                    if (row.kind === "order_flow")
                      return renderFlowRow(row, item);
                    return renderPackingRow(row, item);
                  }}
                />
              )}
            </RegisterCard>
          </section>
        </>
      )}
    </PageLayout>
  );
}

export default AnalysisPage;
