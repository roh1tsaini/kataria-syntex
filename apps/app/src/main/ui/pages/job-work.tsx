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
  CheckCircle2,
  Plus,
  Printer,
  Repeat,
  RotateCcw,
  Settings,
  Trash,
} from "lucide-react";
import { fmtDay, fmtKg, fmtInt } from "@kataria-syntex/shared/format";
import { financialYearLabel } from "@kataria-syntex/shared/print-format";
import {
  JOB_WORK_SERIES,
  type JobWorkReceiveSortKey,
  type JobWorkSendSortKey,
} from "@kataria-syntex/shared/challan-core";
import {
  jobWorkReceiveRecordSchema,
  jobWorkSendRecordSchema,
  type JobWorkReceiveRecord,
  type JobWorkSendRecord,
} from "@kataria-syntex/shared/challan";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { deleteOperationEntry } from "@kataria-syntex/app-core/operation-registers";
import {
  registerPeriodActive,
  registerPeriodBounds,
  type RegisterSort,
} from "@kataria-syntex/app-core/registers";
import type { Party } from "@kataria-syntex/shared/business";
import {
  invalidateOperations,
  useCloseJobWorkSend,
  useOperationRecord,
  useOperationRegister,
} from "@/lib/operation-queries";
import { lazyRoute } from "@/lib/lazy-route";
import { useMasters } from "@/store/masters";
import { OperationRecordPage } from "@/ui/components/operation-record-page";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { Button } from "@/ui/components/ui/button";
import { LazyLoadBoundary } from "@/ui/components/ui/lazy-boundary";
import { MoreMenu } from "@/ui/components/more-menu";
import { RegisterRowsSkeleton } from "@/ui/components/register-loading";
import { MetricStrip } from "@/ui/components/metric-strip";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import {
  RegisterActions,
  RegisterCard,
  RegisterCardActions,
  RegisterCardFacts,
  RegisterCardHeader,
  RegisterTable,
  type RegisterAction,
} from "@/ui/components/register-card";
import {
  RegisterFilterField,
  RegisterPeriodFilterField,
  registerPeriodLabel,
  RegisterNoMatches,
  RegisterToolbar,
  RegisterVirtualSpacer,
  RegisterWindowRows,
  SortableHeading,
  TABLE_ROW_ESTIMATE,
  useRegisterWindow,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
import { RegisterServerEnd } from "@/ui/components/register-server-end";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Badge } from "@/ui/components/ui/badge";
import { PagePrimaryAction } from "@/ui/components/page-primary-action";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { WorkPage } from "@/ui/components/work-page";
import {
  ChallanSeriesWindowSkeleton,
  WorkLayerSkeleton,
} from "@/ui/components/work-layer-skeleton";
import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { useFormFactor, useWideLayout } from "@/ui/hooks/use-form-factor";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
import { useRowFocusRecovery } from "@/ui/hooks/use-row-focus-recovery";
import {
  WORK_LAYER_PARAM,
  createWorkLayers,
  isWorkLayerId,
  useWorkLayerMemory,
  useWorkLayers,
} from "@/ui/lib/work-layers";
import { toast } from "@/ui/components/toast";
import { printJobWorkSendSlip } from "@/lib/job-work-send-print";
import {
  jobWorkSendPendingKg,
  jobWorkSendPendingWarning,
  sendStatus,
} from "@/lib/job-work-send-status";

const JobWorkSendForm = lazyRoute(() =>
  import("@/ui/components/job-work-send-form").then((module) => ({
    default: module.JobWorkSendForm,
  })),
);
const JobWorkSendDetails = lazyRoute(() =>
  import("@/ui/components/job-work-send-details").then((module) => ({
    default: module.JobWorkSendDetails,
  })),
);
const JobWorkReceiveForm = lazyRoute(() =>
  import("@/ui/components/job-work-receive-form").then((module) => ({
    default: module.JobWorkReceiveForm,
  })),
);
const JobWorkReceiveDetails = lazyRoute(() =>
  import("@/ui/components/job-work-receive-details").then((module) => ({
    default: module.JobWorkReceiveDetails,
  })),
);
const preloadJobWorkSendDetails = () => {
  void JobWorkSendDetails.preload().catch(() => {});
};
const preloadJobWorkReceiveDetails = () => {
  void JobWorkReceiveDetails.preload().catch(() => {});
};

const loadChallanSeriesPage = () =>
  import("@/ui/components/challan-series-page").then((module) => ({
    default: module.ChallanSeriesPage,
  }));
const ChallanSeriesPage = lazyRoute(loadChallanSeriesPage);
const prefetchChallanSeriesPage = () => {
  void ChallanSeriesPage.preload().catch(() => {});
};

function JobWorkLoadError({
  title,
  width,
  onBack,
}: {
  title: string;
  width: "compact" | "wide";
  onBack: () => void;
}) {
  return (
    <WorkPage id="job-work-error" width={width} title={title} onBack={onBack}>
      <ScreenNotice
        tone="error"
        action={
          <Button variant="outline" size="sm" onClick={onBack}>
            Close
          </Button>
        }
      >
        This page could not load. Close it and try again.
      </ScreenNotice>
    </WorkPage>
  );
}

type JobWorkTab = "sent" | "received";

type JobWorkLayer =
  { kind: "new" } | { kind: "series" } | { kind: "view" | "edit"; id: string };

const jobWorkLayers = createWorkLayers<JobWorkLayer>(
  (part) => {
    if (part === "new") return { kind: "new" };
    if (part === "series") return { kind: "series" };
    const match = /^(view|edit):(.+)$/.exec(part);
    if (!match || !isWorkLayerId(match[2])) return null;
    const [, kind, id] = match;
    if (kind !== "view" && kind !== "edit") return null;
    return { kind, id };
  },
  (layer) =>
    layer.kind === "new" || layer.kind === "series"
      ? layer.kind
      : `${layer.kind}:${layer.id}`,
);

type RegisterPeriod = Parameters<typeof registerPeriodBounds>[0];

type SendFilters = {
  period: RegisterPeriod;
  jobWorker: string;
  pendingOnly: "" | "yes";
};

type ReceiveFilters = {
  period: RegisterPeriod;
  jobWorker: string;
};

const EMPTY_SEND_FILTERS: SendFilters = {
  period: "all",
  jobWorker: "",
  pendingOnly: "",
};

const EMPTY_RECEIVE_FILTERS: ReceiveFilters = {
  period: "all",
  jobWorker: "",
};

const DEFAULT_SEND_SORT: RegisterSort<JobWorkSendSortKey> = {
  key: "date",
  direction: "desc",
};

const DEFAULT_RECEIVE_SORT: RegisterSort<JobWorkReceiveSortKey> = {
  key: "date",
  direction: "desc",
};

const SEND_SORT_OPTIONS: RegisterSortOption<JobWorkSendSortKey>[] = [
  {
    label: "Date: newest first",
    sort: { key: "date", direction: "desc" },
  },
  {
    label: "Date: oldest first",
    sort: { key: "date", direction: "asc" },
  },
  {
    label: "Challan no: A to Z",
    sort: { key: "sendNo", direction: "asc" },
  },
  {
    label: "Challan no: Z to A",
    sort: { key: "sendNo", direction: "desc" },
  },
  {
    label: "Job worker: A to Z",
    sort: { key: "jobWorkerName", direction: "asc" },
  },
  {
    label: "Job worker: Z to A",
    sort: { key: "jobWorkerName", direction: "desc" },
  },
  {
    label: "Net kg: high to low",
    sort: { key: "netKg", direction: "desc" },
  },
  {
    label: "Net kg: low to high",
    sort: { key: "netKg", direction: "asc" },
  },
];

// The receive picker names its fields with the tab's own context, so no
// label repeats the send picker's: every sort in this file states one label
// of its own, each ending in its direction pair.
const RECEIVE_SORT_OPTIONS: RegisterSortOption<JobWorkReceiveSortKey>[] = [
  {
    label: "Received date: newest first",
    sort: { key: "date", direction: "desc" },
  },
  {
    label: "Received date: oldest first",
    sort: { key: "date", direction: "asc" },
  },
  {
    label: "Receive no: A to Z",
    sort: { key: "receiveNo", direction: "asc" },
  },
  {
    label: "Receive no: Z to A",
    sort: { key: "receiveNo", direction: "desc" },
  },
  {
    label: "Received from: A to Z",
    sort: { key: "jobWorkerName", direction: "asc" },
  },
  {
    label: "Received from: Z to A",
    sort: { key: "jobWorkerName", direction: "desc" },
  },
  {
    label: "Net kg received: high to low",
    sort: { key: "netKg", direction: "desc" },
  },
  {
    label: "Net kg received: low to high",
    sort: { key: "netKg", direction: "asc" },
  },
];

/** One immutable list: the filter sheet re-maps its rows on identity change. */
const PENDING_OPTIONS: readonly {
  value: SendFilters["pendingOnly"];
  label: string;
}[] = [
  { value: "", label: "All sends" },
  { value: "yes", label: "Pending only" },
];

function tabFromParams(params: URLSearchParams): JobWorkTab {
  return params.get("tab") === "received" ? "received" : "sent";
}

function jobWorkerFilterOptions(parties: readonly Party[]) {
  return [
    { value: "", label: "All job workers" },
    ...[...parties]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((party) => ({ value: party.id, label: party.name })),
  ];
}

/** Owns the phone send-card virtualizer so scrolling never re-renders the page. */
const SendCardList = memo(function SendCardList({
  records,
  windowKey,
  actionsFor,
  onOpen,
  footer,
}: {
  records: readonly JobWorkSendRecord[];
  windowKey: string;
  actionsFor: (row: JobWorkSendRecord) => readonly RegisterAction[];
  onOpen: (row: JobWorkSendRecord) => void;
  footer: ReactNode;
}) {
  const listRef = useRef<HTMLUListElement | null>(null);
  const cardsWindow = useRegisterWindow(records, listRef, 132, {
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
          const row = records[virtualRow.index];
          if (!row) return null;
          const status = sendStatus(row);
          return (
            <li
              key={row.id}
              data-index={virtualRow.index}
              data-last={
                virtualRow.index === records.length - 1 ? "" : undefined
              }
              ref={cardsWindow.measureElement}
              className="receipt-card"
              style={{ transform: `translateY(${virtualRow.start}px)` }}
            >
              <RegisterCardHeader
                quantity={
                  <div className="receipt-weight">
                    <span className="receipt-weight-value">
                      {fmtKg(row.totalNetKg)}
                      <span className="receipt-weight-unit">kg</span>
                    </span>
                    <p className="receipt-weight-stock">
                      {row.totalRows} {row.totalRows === 1 ? "row" : "rows"}
                    </p>
                  </div>
                }
              >
                <button
                  type="button"
                  className="receipt-title text-left"
                  aria-label={`Details for ${row.sendNo}`}
                  onPointerEnter={preloadJobWorkSendDetails}
                  onFocus={preloadJobWorkSendDetails}
                  onClick={() => onOpen(row)}
                >
                  <span className="record-id">{row.sendNo}</span> ·{" "}
                  {row.jobWorkerName}
                </button>
              </RegisterCardHeader>
              <RegisterCardFacts
                facts={[
                  fmtDay(row.date),
                  row.financialYear || financialYearLabel(row.date),
                  row.orderNo || null,
                  row.totalCones > 0 ? `${fmtInt(row.totalCones)} cones` : null,
                  jobWorkSendPendingKg(row) > 0
                    ? `${fmtKg(jobWorkSendPendingKg(row))} kg pending`
                    : null,
                ]}
              />
              <RegisterCardActions
                status={<Badge variant={status.variant}>{status.label}</Badge>}
              >
                <RegisterActions
                  record={row.sendNo}
                  actions={actionsFor(row)}
                />
              </RegisterCardActions>
            </li>
          );
        })}
      </ul>
      {footer}
    </>
  );
});

/** Owns the wide send-table virtualizer so scrolling never re-renders the page. */
const SendTableList = memo(function SendTableList({
  records,
  windowKey,
  sort,
  onSortChange,
  actionsFor,
  onOpen,
  footer,
}: {
  records: readonly JobWorkSendRecord[];
  windowKey: string;
  sort: RegisterSort<JobWorkSendSortKey>;
  onSortChange: (next: RegisterSort<JobWorkSendSortKey>) => void;
  actionsFor: (row: JobWorkSendRecord) => readonly RegisterAction[];
  onOpen: (row: JobWorkSendRecord) => void;
  footer: ReactNode;
}) {
  const listRef = useRef<HTMLTableSectionElement | null>(null);
  const tableWindow = useRegisterWindow(records, listRef, TABLE_ROW_ESTIMATE, {
    enabled: true,
    anchorIsList: true,
    windowKey,
  });
  const tableItems = tableWindow.getVirtualItems();
  const tableBottom =
    tableWindow.getTotalSize() - (tableItems.at(-1)?.end ?? 0);
  return (
    <RegisterTable
      label="Job Work Challan records"
      criteriaKey={windowKey}
      footer={footer}
    >
      <table className="data-table">
        <thead>
          <tr>
            <SortableHeading
              column="sendNo"
              sort={sort}
              onSortChange={onSortChange}
            >
              Challan / Job worker
            </SortableHeading>
            {/* The status badge sits beside the record name, not at the
                trailing edge: at a narrow container the table scrolls under
                the pinned action column, and a badge travelling there would
                be painted over mid-word at rest. */}
            <th scope="col">Pending</th>
            <SortableHeading
              column="date"
              sort={sort}
              onSortChange={onSortChange}
              className="register-col-date"
            >
              Date
            </SortableHeading>
            <th scope="col">Items / Cones</th>
            <SortableHeading
              column="netKg"
              sort={sort}
              onSortChange={onSortChange}
              numeric
              className="register-col-weight text-right"
            >
              Net kg
            </SortableHeading>
            <th scope="col" className="register-col-actions text-right">
              Actions
            </th>
          </tr>
        </thead>
        <tbody ref={listRef}>
          <RegisterWindowRows
            items={tableItems}
            colSpan={6}
            renderRow={(virtualRow) => {
              const row = records[virtualRow.index];
              if (!row) return null;
              const status = sendStatus(row);
              return (
                <tr
                  key={row.id}
                  data-index={virtualRow.index}
                  data-opens-record=""
                  data-last={
                    virtualRow.index === records.length - 1 ? "" : undefined
                  }
                  ref={tableWindow.measureElement}
                >
                  <td>
                    <div className="min-w-0">
                      <button
                        type="button"
                        className="record-link"
                        aria-label={`Details for ${row.sendNo}`}
                        onPointerEnter={preloadJobWorkSendDetails}
                        onFocus={preloadJobWorkSendDetails}
                        onClick={() => onOpen(row)}
                      >
                        <span className="record-id">{row.sendNo}</span> ·{" "}
                        {row.jobWorkerName}
                      </button>
                      {row.orderNo && (
                        <div className="table-secondary">
                          Order {row.orderNo}
                        </div>
                      )}
                    </div>
                  </td>
                  <td>
                    <Badge variant={status.variant}>{status.label}</Badge>
                  </td>
                  <td className="whitespace-nowrap tabular-nums text-muted-foreground">
                    <div>{fmtDay(row.date)}</div>
                    <div className="table-secondary">
                      {row.financialYear || financialYearLabel(row.date)}
                    </div>
                  </td>
                  <td className="tabular-nums">
                    {row.totalRows} {row.totalRows === 1 ? "row" : "rows"}
                    <div className="table-secondary">
                      {fmtInt(row.totalCones)} cones
                    </div>
                  </td>
                  <td className="text-right font-semibold tabular-nums text-foreground">
                    {fmtKg(row.totalNetKg)}
                    <div className="table-secondary font-normal whitespace-nowrap">
                      {fmtKg(jobWorkSendPendingKg(row))} kg pending
                    </div>
                  </td>
                  <td className="register-col-actions" data-actions="">
                    <div className="register-row-actions">
                      <RegisterActions
                        record={row.sendNo}
                        actions={actionsFor(row)}
                      />
                    </div>
                  </td>
                </tr>
              );
            }}
          />
          <RegisterVirtualSpacer height={tableBottom} colSpan={6} />
        </tbody>
      </table>
    </RegisterTable>
  );
});

/** Owns the phone receive-card virtualizer so scrolling never re-renders the page. */
const ReceiveCardList = memo(function ReceiveCardList({
  records,
  windowKey,
  actionsFor,
  onOpen,
  footer,
}: {
  records: readonly JobWorkReceiveRecord[];
  windowKey: string;
  actionsFor: (row: JobWorkReceiveRecord) => readonly RegisterAction[];
  onOpen: (row: JobWorkReceiveRecord) => void;
  footer: ReactNode;
}) {
  const listRef = useRef<HTMLUListElement | null>(null);
  const cardsWindow = useRegisterWindow(records, listRef, 132, {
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
          const row = records[virtualRow.index];
          if (!row) return null;
          return (
            <li
              key={row.id}
              data-index={virtualRow.index}
              data-last={
                virtualRow.index === records.length - 1 ? "" : undefined
              }
              ref={cardsWindow.measureElement}
              className="receipt-card"
              style={{ transform: `translateY(${virtualRow.start}px)` }}
            >
              <RegisterCardHeader
                quantity={
                  <div className="receipt-weight">
                    <span className="receipt-weight-value">
                      {fmtKg(row.totalGoodKg)}
                      <span className="receipt-weight-unit">kg</span>
                    </span>
                    <p className="receipt-weight-stock">
                      {row.totalRows} {row.totalRows === 1 ? "row" : "rows"}
                    </p>
                  </div>
                }
              >
                <button
                  type="button"
                  className="receipt-title text-left"
                  aria-label={`Details for ${row.receiveNo}`}
                  onPointerEnter={preloadJobWorkReceiveDetails}
                  onFocus={preloadJobWorkReceiveDetails}
                  onClick={() => onOpen(row)}
                >
                  <span className="record-id">{row.receiveNo}</span> ·{" "}
                  {row.jobWorkerName}
                </button>
              </RegisterCardHeader>
              <RegisterCardFacts
                facts={[
                  fmtDay(row.date),
                  row.financialYear || financialYearLabel(row.date),
                  row.workerChallanNo ? `Worker ${row.workerChallanNo}` : null,
                  row.orderNo || null,
                  row.totalCones > 0 ? `${fmtInt(row.totalCones)} cones` : null,
                  row.totalRejectKg > 0
                    ? `${fmtKg(row.totalRejectKg)} kg reject`
                    : null,
                ]}
              />
              <RegisterCardActions>
                <RegisterActions
                  record={row.receiveNo}
                  actions={actionsFor(row)}
                />
              </RegisterCardActions>
            </li>
          );
        })}
      </ul>
      {footer}
    </>
  );
});

/** Owns the wide receive-table virtualizer so scrolling never re-renders the page. */
const ReceiveTableList = memo(function ReceiveTableList({
  records,
  windowKey,
  sort,
  onSortChange,
  actionsFor,
  onOpen,
  footer,
}: {
  records: readonly JobWorkReceiveRecord[];
  windowKey: string;
  sort: RegisterSort<JobWorkReceiveSortKey>;
  onSortChange: (next: RegisterSort<JobWorkReceiveSortKey>) => void;
  actionsFor: (row: JobWorkReceiveRecord) => readonly RegisterAction[];
  onOpen: (row: JobWorkReceiveRecord) => void;
  footer: ReactNode;
}) {
  const listRef = useRef<HTMLTableSectionElement | null>(null);
  const tableWindow = useRegisterWindow(records, listRef, TABLE_ROW_ESTIMATE, {
    enabled: true,
    anchorIsList: true,
    windowKey,
  });
  const tableItems = tableWindow.getVirtualItems();
  const tableBottom =
    tableWindow.getTotalSize() - (tableItems.at(-1)?.end ?? 0);
  return (
    <RegisterTable
      label="Job work receive records"
      criteriaKey={windowKey}
      footer={footer}
    >
      <table className="data-table">
        <thead>
          <tr>
            <SortableHeading
              column="receiveNo"
              sort={sort}
              onSortChange={onSortChange}
            >
              Receive / Job worker
            </SortableHeading>
            <SortableHeading
              column="date"
              sort={sort}
              onSortChange={onSortChange}
              className="register-col-date"
            >
              Date
            </SortableHeading>
            <th scope="col">Items / Cones</th>
            <SortableHeading
              column="netKg"
              sort={sort}
              onSortChange={onSortChange}
              numeric
              className="register-col-weight text-right"
            >
              Good kg
            </SortableHeading>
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
              const row = records[virtualRow.index];
              if (!row) return null;
              return (
                <tr
                  key={row.id}
                  data-index={virtualRow.index}
                  data-opens-record=""
                  data-last={
                    virtualRow.index === records.length - 1 ? "" : undefined
                  }
                  ref={tableWindow.measureElement}
                >
                  <td>
                    <div className="min-w-0">
                      <button
                        type="button"
                        className="record-link"
                        aria-label={`Details for ${row.receiveNo}`}
                        onPointerEnter={preloadJobWorkReceiveDetails}
                        onFocus={preloadJobWorkReceiveDetails}
                        onClick={() => onOpen(row)}
                      >
                        <span className="record-id">{row.receiveNo}</span> ·{" "}
                        {row.jobWorkerName}
                      </button>
                      {(row.orderNo || row.workerChallanNo) && (
                        <div className="table-secondary">
                          {[
                            row.orderNo ? `Order ${row.orderNo}` : null,
                            row.workerChallanNo
                              ? `Worker ${row.workerChallanNo}`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                      )}
                    </div>
                  </td>
                  <td className="whitespace-nowrap tabular-nums text-muted-foreground">
                    <div>{fmtDay(row.date)}</div>
                    <div className="table-secondary">
                      {row.financialYear || financialYearLabel(row.date)}
                    </div>
                  </td>
                  <td className="tabular-nums">
                    {row.totalRows} {row.totalRows === 1 ? "row" : "rows"}
                    <div className="table-secondary">
                      {fmtInt(row.totalCones)} cones
                    </div>
                  </td>
                  <td className="text-right font-semibold tabular-nums text-foreground">
                    {fmtKg(row.totalGoodKg)}
                    <div className="table-secondary font-normal whitespace-nowrap">
                      {fmtKg(row.totalRejectKg)} kg reject
                    </div>
                  </td>
                  <td className="register-col-actions" data-actions="">
                    <div className="register-row-actions">
                      <RegisterActions
                        record={row.receiveNo}
                        actions={actionsFor(row)}
                      />
                    </div>
                  </td>
                </tr>
              );
            }}
          />
          <RegisterVirtualSpacer height={tableBottom} colSpan={5} />
        </tbody>
      </table>
    </RegisterTable>
  );
});

export function JobWorkPage() {
  const companyId = useMasters((state) => state.activeCompanyId);
  const companiesLoaded = useMasters((state) => state.companiesLoaded);
  const noCompany = companiesLoaded && !companyId;
  const parties = useMasters((state) => state.parties);
  const phone = useFormFactor();
  const wide = useWideLayout();
  const { confirm, dialog } = useConfirm();
  const closeSend = useCloseJobWorkSend(companyId ?? "");
  const [params, setParams] = useLiveSearchParams();
  const tab = tabFromParams(params);
  const layers = useMemo(
    () => jobWorkLayers.parse(params.get(WORK_LAYER_PARAM)),
    [params],
  );
  const { appendLayer, closeLayers } = useWorkLayers(jobWorkLayers, setParams);
  const [newPrefill, setNewPrefill] = useState<{
    orderId: string | null;
    sendId: string | null;
  }>({ orderId: null, sendId: null });
  const rootRef = useRef<HTMLDivElement>(null);
  useWorkLayerMemory(rootRef, layers.length);
  // Wide Challan series is a dialog over the register, so the page behind
  // stays painted and only stops answering pointers and keys.
  const seriesOverlay =
    wide && layers.length === 1 && layers[0].kind === "series";

  const [sendSearch, setSendSearch] = useState("");
  const [sendFilters, setSendFilters] =
    useState<SendFilters>(EMPTY_SEND_FILTERS);
  const [sendSort, setSendSort] =
    useState<RegisterSort<JobWorkSendSortKey>>(DEFAULT_SEND_SORT);
  const [receiveSearch, setReceiveSearch] = useState("");
  const [receiveFilters, setReceiveFilters] = useState<ReceiveFilters>(
    EMPTY_RECEIVE_FILTERS,
  );
  const [receiveSort, setReceiveSort] =
    useState<RegisterSort<JobWorkReceiveSortKey>>(DEFAULT_RECEIVE_SORT);

  const sendSearchDebounced = useDebouncedValue(sendSearch);
  const receiveSearchDebounced = useDebouncedValue(receiveSearch);
  const sendPeriodBounds = useMemo(
    () => registerPeriodBounds(sendFilters.period),
    [sendFilters.period],
  );
  const receivePeriodBounds = useMemo(
    () => registerPeriodBounds(receiveFilters.period),
    [receiveFilters.period],
  );

  const sendCriteria = useMemo(
    () => ({
      q: sendSearchDebounced.trim().slice(0, 1000) || undefined,
      first: sendPeriodBounds?.first,
      last: sendPeriodBounds?.last,
      jobWorker: sendFilters.jobWorker || undefined,
      pendingOnly: sendFilters.pendingOnly === "yes" ? true : undefined,
      sort: sendSort.key,
      direction: sendSort.direction,
    }),
    [
      sendSearchDebounced,
      sendPeriodBounds?.first,
      sendPeriodBounds?.last,
      sendFilters.jobWorker,
      sendFilters.pendingOnly,
      sendSort.key,
      sendSort.direction,
    ],
  );
  const receiveCriteria = useMemo(
    () => ({
      q: receiveSearchDebounced.trim().slice(0, 1000) || undefined,
      first: receivePeriodBounds?.first,
      last: receivePeriodBounds?.last,
      jobWorker: receiveFilters.jobWorker || undefined,
      sort: receiveSort.key,
      direction: receiveSort.direction,
    }),
    [
      receiveSearchDebounced,
      receivePeriodBounds?.first,
      receivePeriodBounds?.last,
      receiveFilters.jobWorker,
      receiveSort.key,
      receiveSort.direction,
    ],
  );

  const sendQuery = useOperationRegister(
    "job_work_send",
    tab === "sent" ? companyId : null,
    sendCriteria,
  );
  const receiveQuery = useOperationRegister(
    "job_work_receive",
    tab === "received" ? companyId : null,
    receiveCriteria,
  );
  const topLayer = layers[layers.length - 1];
  const activeReceiveViewId =
    tab === "received" && topLayer?.kind === "view" ? topLayer.id : null;
  const receiveDetailQuery = useOperationRecord(
    "job_work_receive",
    activeReceiveViewId ? companyId : null,
    activeReceiveViewId,
  );

  const sendPages = useMemo(
    () => sendQuery.data?.pages ?? [],
    [sendQuery.data?.pages],
  );
  const receivePages = useMemo(
    () => receiveQuery.data?.pages ?? [],
    [receiveQuery.data?.pages],
  );
  const sendRecords = useMemo(
    () => sendPages.flatMap((page) => page.records),
    [sendPages],
  );
  const receiveRecords = useMemo(
    () => receivePages.flatMap((page) => page.records),
    [receivePages],
  );
  const sendSummary = sendPages[0]?.summary;
  const receiveSummary = receivePages[0]?.summary;
  const activeRecords = tab === "sent" ? sendRecords : receiveRecords;
  const activeQuery = tab === "sent" ? sendQuery : receiveQuery;

  const workerOptions = useMemo(
    () => jobWorkerFilterOptions(parties),
    [parties],
  );

  // A deep `?record` link opens the record's page as the top work layer.
  useEffect(() => {
    const record = params.get("record");
    if (!record || !isWorkLayerId(record)) return;
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("record");
        const stack = jobWorkLayers.parse(next.get(WORK_LAYER_PARAM));
        if (
          stack.some(
            (layer) =>
              layer.kind !== "new" &&
              layer.kind !== "series" &&
              layer.id === record,
          )
        )
          return next;
        return jobWorkLayers.withLayers(next, [
          ...stack,
          { kind: "view", id: record },
        ]);
      },
      { replace: true },
    );
  }, [params, setParams]);

  // The new-entry form captures its link prefill on mount; keep the values
  // for the lazy form and drop them from the address so a later New send or
  // receive starts clean.
  useEffect(() => {
    if (!params.has("orderId") && !params.has("sendId")) return;
    if (!layers.some((layer) => layer.kind === "new")) return;
    setNewPrefill({
      orderId: params.get("orderId"),
      sendId: params.get("sendId"),
    });
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("orderId");
        next.delete("sendId");
        return next;
      },
      { replace: true },
    );
  }, [layers, params, setParams]);

  useEffect(() => {
    if (layers.some((layer) => layer.kind === "new")) return;
    setNewPrefill({ orderId: null, sendId: null });
  }, [layers]);

  const resetCompanyRef = useRef(companyId);
  useEffect(() => {
    const previous = resetCompanyRef.current;
    if (previous === companyId) return;
    resetCompanyRef.current = companyId;
    if (!previous) return;
    setSendSearch("");
    setSendFilters(EMPTY_SEND_FILTERS);
    setSendSort(DEFAULT_SEND_SORT);
    setReceiveSearch("");
    setReceiveFilters(EMPTY_RECEIVE_FILTERS);
    setReceiveSort(DEFAULT_RECEIVE_SORT);
  }, [companyId]);

  const switchTab = (next: JobWorkTab) => {
    setParams((current) => {
      const value = new URLSearchParams(current);
      if (next === "sent") value.delete("tab");
      else value.set("tab", next);
      value.delete(WORK_LAYER_PARAM);
      value.delete("record");
      value.delete("orderId");
      value.delete("sendId");
      return value;
    });
  };

  const clearSendPrefills = () => {
    if (!["orderId", "sendId"].some((key) => params.has(key))) return;
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("orderId");
        next.delete("sendId");
        return next;
      },
      { replace: true },
    );
  };

  const registerSectionRef = useRef<HTMLElement>(null);
  const { recoverRowFocus } = useRowFocusRecovery<{ id: string }>(
    activeRecords,
    registerSectionRef,
    {
      paused: layers.length > 0,
    },
  );
  const sentinelRef = useRef<HTMLDivElement>(null);

  const serverEnd = (
    <RegisterServerEnd
      sentinelRef={sentinelRef}
      active={Boolean(
        activeQuery.hasNextPage &&
        !activeQuery.isPlaceholderData &&
        layers.length === 0,
      )}
      loading={activeQuery.isFetchingNextPage}
      error={activeQuery.isFetchNextPageError ? activeQuery.error : null}
      load={activeQuery.fetchNextPage}
      shown={activeRecords.length}
      total={
        tab === "sent"
          ? (sendSummary?.count ?? 0)
          : (receiveSummary?.count ?? 0)
      }
    />
  );

  const sendWindowKey = useMemo(
    () => JSON.stringify(["send", companyId, sendCriteria]),
    [companyId, sendCriteria],
  );
  const receiveWindowKey = useMemo(
    () => JSON.stringify(["receive", companyId, receiveCriteria]),
    [companyId, receiveCriteria],
  );

  const openSend = useCallback(
    (row: JobWorkSendRecord) => appendLayer({ kind: "view", id: row.id }),
    [appendLayer],
  );
  const openReceive = useCallback(
    (row: JobWorkReceiveRecord) => appendLayer({ kind: "view", id: row.id }),
    [appendLayer],
  );

  const printSend = useCallback((row: JobWorkSendRecord) => {
    void printJobWorkSendSlip(row).catch((error: unknown) =>
      toast.error("Could not print the slip", {
        description: friendlyError(error),
      }),
    );
  }, []);

  const receiveBack = useCallback(
    (row: JobWorkSendRecord) => {
      setNewPrefill({ orderId: null, sendId: row.id });
      setParams((current) => {
        const next = new URLSearchParams(current);
        next.set("tab", "received");
        next.set(WORK_LAYER_PARAM, "new");
        next.set("sendId", row.id);
        // A receive-back starts a fresh form; drop any stale link prefill.
        next.delete("orderId");
        next.delete("record");
        return next;
      });
    },
    [setParams],
  );

  const deleteOperation = useCallback(
    (
      kind: "job_work_send" | "job_work_receive",
      row: { id: string; revision: number },
    ) => {
      if (!companyId) return;
      void confirm({
        title: "Delete this job work entry?",
        description:
          "The entry moves to the Recycle bin and its linked order effects are reversed.",
        confirmLabel: "Delete",
        destructive: true,
        onConfirm: async () => {
          try {
            await deleteOperationEntry(kind, companyId, row.id, row.revision);
            recoverRowFocus(row.id);
            void invalidateOperations(companyId).catch(() => undefined);
            toast.success("Moved to the Recycle bin");
            closeLayers(0);
          } catch (error) {
            toast.error("Could not delete the entry", {
              description: friendlyError(error),
            });
            throw error;
          }
        },
      });
    },
    [companyId, confirm, recoverRowFocus, closeLayers],
  );

  const setSendClosed = async (row: JobWorkSendRecord, closing: boolean) => {
    try {
      await closeSend.mutateAsync({
        id: row.id,
        input: { revision: row.revision, closed: closing },
      });
      toast.success(
        closing ? "Job Work Challan closed" : "Job Work Challan reopened",
        {
          description: closing
            ? "It stops asking for pending returns."
            : "It asks for pending returns again.",
        },
      );
    } catch (error) {
      toast.error("Could not update the Job Work Challan", {
        description: friendlyError(error),
      });
      throw error;
    }
  };
  const toggleSendClosed = (row: JobWorkSendRecord) => {
    const closing = !row.closedManually;
    const pendingKg = jobWorkSendPendingKg(row);
    if (pendingKg <= 0) {
      void setSendClosed(row, closing).catch(() => undefined);
      return;
    }
    void confirm({
      title: `${closing ? "Close" : "Reopen"} ${row.sendNo}?`,
      description: jobWorkSendPendingWarning(pendingKg, closing),
      confirmLabel: closing
        ? "Close Job Work Challan"
        : "Reopen Job Work Challan",
      onConfirm: () => setSendClosed(row, closing),
    });
  };
  const sendActions = (row: JobWorkSendRecord): RegisterAction[] => [
    {
      label: "Receive back",
      name: `Receive back ${row.sendNo}`,
      icon: ArrowLeftRight,
      onSelect: () => receiveBack(row),
    },
    {
      label: "Print",
      name: `Print Job Work Challan for ${row.sendNo}`,
      icon: Printer,
      title: "Print the Job Work Challan",
      onSelect: () => printSend(row),
    },
    {
      label: row.closedManually
        ? "Reopen Job Work Challan"
        : "Close Job Work Challan",
      name: `${row.closedManually ? "Reopen" : "Close"} Job Work Challan ${row.sendNo}`,
      icon: row.closedManually ? RotateCcw : CheckCircle2,
      disabled: closeSend.isPending,
      onSelect: () => toggleSendClosed(row),
    },
    {
      label: "Delete",
      name: `Delete ${row.sendNo}`,
      icon: Trash,
      destructive: true,
      onSelect: () => deleteOperation("job_work_send", row),
    },
  ];
  const receiveActions = (row: JobWorkReceiveRecord): RegisterAction[] => [
    {
      label: "Delete",
      name: `Delete ${row.receiveNo}`,
      icon: Trash,
      destructive: true,
      onSelect: () => deleteOperation("job_work_receive", row),
    },
  ];

  const sendActiveFilters = [
    ...(sendFilters.pendingOnly === "yes"
      ? [
          {
            key: "pendingOnly",
            label: "Pending only",
            onRemove: () =>
              setSendFilters((current) => ({ ...current, pendingOnly: "" })),
          },
        ]
      : []),
    ...(sendFilters.jobWorker
      ? [
          {
            key: "jobWorker",
            label: `Job worker: ${
              workerOptions.find(
                (option) => option.value === sendFilters.jobWorker,
              )?.label ?? sendFilters.jobWorker
            }`,
            onRemove: () =>
              setSendFilters((current) => ({ ...current, jobWorker: "" })),
          },
        ]
      : []),
    ...(registerPeriodActive(sendFilters.period)
      ? [
          {
            key: "period",
            label: `Date: ${registerPeriodLabel(sendFilters.period)}`,
            onRemove: () =>
              setSendFilters((current) => ({ ...current, period: "all" })),
          },
        ]
      : []),
  ];
  const receiveActiveFilters = [
    ...(receiveFilters.jobWorker
      ? [
          {
            key: "jobWorker",
            label: `Job worker: ${
              workerOptions.find(
                (option) => option.value === receiveFilters.jobWorker,
              )?.label ?? receiveFilters.jobWorker
            }`,
            onRemove: () =>
              setReceiveFilters((current) => ({ ...current, jobWorker: "" })),
          },
        ]
      : []),
    ...(registerPeriodActive(receiveFilters.period)
      ? [
          {
            key: "period",
            label: `Date: ${registerPeriodLabel(receiveFilters.period)}`,
            onRemove: () =>
              setReceiveFilters((current) => ({ ...current, period: "all" })),
          },
        ]
      : []),
  ];

  const clearSendAll = () => {
    setSendSearch("");
    setSendFilters(EMPTY_SEND_FILTERS);
  };
  const clearReceiveAll = () => {
    setReceiveSearch("");
    setReceiveFilters(EMPTY_RECEIVE_FILTERS);
  };

  const preloadNewForm = () => {
    void (tab === "sent" ? JobWorkSendForm : JobWorkReceiveForm)
      .preload()
      .catch(() => {});
  };
  const newLayer = () => {
    setNewPrefill({ orderId: null, sendId: null });
    clearSendPrefills();
    appendLayer({ kind: "new" });
  };

  const activeSummary = tab === "sent" ? sendSummary : receiveSummary;
  const totalSaved = activeSummary?.total ?? 0;
  const pageActions = (
    <>
      <MoreMenu
        label="More job work actions"
        onPreload={prefetchChallanSeriesPage}
        items={[
          {
            id: "series-settings",
            label: "Challan series",
            icon: Settings,
            disabled: !companyId,
            onSelect: () => appendLayer({ kind: "series" }),
          },
        ]}
      />
      <PagePrimaryAction
        disabled={!companyId}
        onClick={newLayer}
        onPointerEnter={preloadNewForm}
        onFocus={preloadNewForm}
        icon={<Plus aria-hidden />}
        label={
          tab === "sent" ? "New Job Work Challan" : "Receive from job worker"
        }
      />
    </>
  );
  const sectionSwitch = (
    <div
      className="section-chips register-section-chips"
      role="group"
      aria-label="Job work section"
    >
      <button
        type="button"
        className="section-chip"
        aria-pressed={tab === "sent"}
        onClick={() => switchTab("sent")}
      >
        <span>Sent</span>
      </button>
      <button
        type="button"
        className="section-chip"
        aria-pressed={tab === "received"}
        onClick={() => switchTab("received")}
      >
        <span>Received</span>
      </button>
    </div>
  );

  return (
    <>
      {dialog}
      <div
        ref={rootRef}
        hidden={layers.length > 0 && !seriesOverlay}
        inert={layers.length > 0}
        aria-hidden={layers.length > 0 ? "true" : undefined}
        className="work-page-host"
      >
        <PageLayout>
          <PageHeader
            title="Job work"
            action={wide ? undefined : pageActions}
          />

          {tab === "sent" ? (
            <>
              <MetricStrip
                className="register-summary"
                label="Send summary"
                filtered={Boolean(
                  sendSearch.trim() || sendActiveFilters.length,
                )}
                pending={sendQuery.isPlaceholderData}
                metrics={[
                  {
                    label: "Total net",
                    value: companyId
                      ? sendSummary
                        ? fmtKg(sendSummary.totalNetKg)
                        : sendQuery.isError
                          ? "-"
                          : undefined
                      : fmtKg(0),
                    unit:
                      companyId && sendQuery.isError && !sendSummary
                        ? undefined
                        : "kg",
                  },
                  {
                    label: "Pending",
                    value: companyId
                      ? sendSummary
                        ? fmtKg(sendSummary.pendingKg)
                        : sendQuery.isError
                          ? "-"
                          : undefined
                      : fmtKg(0),
                    unit:
                      companyId && sendQuery.isError && !sendSummary
                        ? undefined
                        : "kg",
                  },
                  {
                    label: "Saved sends",
                    singular: "Saved send",
                    value: companyId
                      ? sendSummary
                        ? fmtInt(sendSummary.count)
                        : sendQuery.isError
                          ? "-"
                          : undefined
                      : "0",
                  },
                ]}
              />

              <section ref={registerSectionRef} className="register-section">
                <RegisterToolbar
                  loading={sendQuery.isPending && !sendQuery.isError}
                  srOnlyTitle
                  title="Sent to job workers"
                  count={
                    companyId && sendSummary
                      ? sendSummary.count
                      : sendQuery.isError
                        ? 0
                        : undefined
                  }
                  total={
                    companyId && sendSummary
                      ? sendSummary.total
                      : sendQuery.isError
                        ? 0
                        : undefined
                  }
                  search={sendSearch}
                  onSearchChange={setSendSearch}
                  searchLabel="Search job work challans"
                  placeholder="Search challan no, worker or lot"
                  sort={sendSort}
                  sortOptions={SEND_SORT_OPTIONS}
                  onSortChange={setSendSort}
                  filters={sendActiveFilters}
                  onClearFilters={() => setSendFilters(EMPTY_SEND_FILTERS)}
                  onClearAll={clearSendAll}
                  actions={wide ? pageActions : undefined}
                >
                  <RegisterFilterField
                    label="Job worker"
                    value={sendFilters.jobWorker}
                    options={workerOptions}
                    onChange={(jobWorker) =>
                      setSendFilters((current) => ({ ...current, jobWorker }))
                    }
                  />
                  <RegisterFilterField
                    label="Pending"
                    value={sendFilters.pendingOnly}
                    options={PENDING_OPTIONS}
                    onChange={(value) =>
                      setSendFilters((current) => ({
                        ...current,
                        pendingOnly: value === "yes" ? "yes" : "",
                      }))
                    }
                  />
                  <RegisterPeriodFilterField
                    label="Send date"
                    value={sendFilters.period}
                    onChange={(period) =>
                      setSendFilters((current) => ({ ...current, period }))
                    }
                  />
                </RegisterToolbar>

                {sectionSwitch}

                <RegisterCard>
                  {companyId && sendQuery.isError ? (
                    <div className="m-3 md:m-4">
                      <ScreenNotice
                        tone="error"
                        action={
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => void sendQuery.refetch()}
                          >
                            Try again
                          </Button>
                        }
                      >
                        Could not load the send register. Check your connection
                        and try again.
                      </ScreenNotice>
                    </div>
                  ) : companyId && sendQuery.isPending ? (
                    <DelayedSkeleton
                      reserve={
                        <div className="register-loading-reserve" aria-hidden />
                      }
                    >
                      <RegisterRowsSkeleton
                        kind="jobWorkSend"
                        rows={3}
                        label="Loading Job Work Challans…"
                      />
                    </DelayedSkeleton>
                  ) : !companyId || totalSaved === 0 ? (
                    <Empty className="register-empty">
                      <EmptyHeader>
                        <EmptyMedia variant="icon">
                          {noCompany ? (
                            <Building2 aria-hidden />
                          ) : (
                            <Repeat aria-hidden />
                          )}
                        </EmptyMedia>
                        <EmptyTitle>
                          {noCompany
                            ? "Add a company first"
                            : companyId
                              ? "No Job Work Challans yet"
                              : "Choose a company first"}
                        </EmptyTitle>
                        {(!companyId || noCompany) && (
                          <EmptyDescription>
                            {noCompany
                              ? "Job work records and their numbers belong to one company."
                              : "Job work records and their numbers belong to one company. Choose it from the company switcher."}
                          </EmptyDescription>
                        )}
                      </EmptyHeader>
                      {noCompany && (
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
                  ) : sendRecords.length === 0 ? (
                    <RegisterNoMatches onClear={clearSendAll} />
                  ) : phone ? (
                    <SendCardList
                      records={sendRecords}
                      windowKey={sendWindowKey}
                      actionsFor={sendActions}
                      onOpen={openSend}
                      footer={serverEnd}
                    />
                  ) : (
                    <SendTableList
                      records={sendRecords}
                      windowKey={sendWindowKey}
                      sort={sendSort}
                      onSortChange={setSendSort}
                      actionsFor={sendActions}
                      onOpen={openSend}
                      footer={serverEnd}
                    />
                  )}
                </RegisterCard>
              </section>
            </>
          ) : (
            <>
              <MetricStrip
                className="register-summary"
                label="Receive summary"
                filtered={Boolean(
                  receiveSearch.trim() || receiveActiveFilters.length,
                )}
                pending={receiveQuery.isPlaceholderData}
                metrics={[
                  {
                    label: "Good kg",
                    value: companyId
                      ? receiveSummary
                        ? fmtKg(receiveSummary.totalGoodKg)
                        : receiveQuery.isError
                          ? "-"
                          : undefined
                      : fmtKg(0),
                    unit:
                      companyId && receiveQuery.isError && !receiveSummary
                        ? undefined
                        : "kg",
                  },
                  {
                    label: "Reject kg",
                    value: companyId
                      ? receiveSummary
                        ? fmtKg(receiveSummary.totalRejectKg)
                        : receiveQuery.isError
                          ? "-"
                          : undefined
                      : fmtKg(0),
                    unit:
                      companyId && receiveQuery.isError && !receiveSummary
                        ? undefined
                        : "kg",
                  },
                  {
                    label: "Saved receives",
                    singular: "Saved receive",
                    value: companyId
                      ? receiveSummary
                        ? fmtInt(receiveSummary.count)
                        : receiveQuery.isError
                          ? "-"
                          : undefined
                      : "0",
                  },
                ]}
              />

              <section ref={registerSectionRef} className="register-section">
                <RegisterToolbar
                  loading={receiveQuery.isPending && !receiveQuery.isError}
                  srOnlyTitle
                  title="Received from job workers"
                  count={
                    companyId && receiveSummary
                      ? receiveSummary.count
                      : receiveQuery.isError
                        ? 0
                        : undefined
                  }
                  total={
                    companyId && receiveSummary
                      ? receiveSummary.total
                      : receiveQuery.isError
                        ? 0
                        : undefined
                  }
                  search={receiveSearch}
                  onSearchChange={setReceiveSearch}
                  searchLabel="Search job work receives"
                  placeholder="Search receive no, worker or lot"
                  sort={receiveSort}
                  sortOptions={RECEIVE_SORT_OPTIONS}
                  onSortChange={setReceiveSort}
                  filters={receiveActiveFilters}
                  onClearFilters={() =>
                    setReceiveFilters(EMPTY_RECEIVE_FILTERS)
                  }
                  onClearAll={clearReceiveAll}
                  actions={wide ? pageActions : undefined}
                >
                  <RegisterFilterField
                    label="Job worker"
                    value={receiveFilters.jobWorker}
                    options={workerOptions}
                    onChange={(jobWorker) =>
                      setReceiveFilters((current) => ({
                        ...current,
                        jobWorker,
                      }))
                    }
                  />
                  <RegisterPeriodFilterField
                    label="Receive date"
                    value={receiveFilters.period}
                    onChange={(period) =>
                      setReceiveFilters((current) => ({ ...current, period }))
                    }
                  />
                </RegisterToolbar>

                {sectionSwitch}

                <RegisterCard>
                  {companyId && receiveQuery.isError ? (
                    <div className="m-3 md:m-4">
                      <ScreenNotice
                        tone="error"
                        action={
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => void receiveQuery.refetch()}
                          >
                            Try again
                          </Button>
                        }
                      >
                        Could not load the receive register. Check your
                        connection and try again.
                      </ScreenNotice>
                    </div>
                  ) : companyId && receiveQuery.isPending ? (
                    <DelayedSkeleton
                      reserve={
                        <div className="register-loading-reserve" aria-hidden />
                      }
                    >
                      <RegisterRowsSkeleton
                        kind="jobWorkReceive"
                        rows={3}
                        label="Loading job work receives…"
                      />
                    </DelayedSkeleton>
                  ) : !companyId || totalSaved === 0 ? (
                    <Empty className="register-empty">
                      <EmptyHeader>
                        <EmptyMedia variant="icon">
                          {noCompany ? (
                            <Building2 aria-hidden />
                          ) : (
                            <Repeat aria-hidden />
                          )}
                        </EmptyMedia>
                        <EmptyTitle>
                          {noCompany
                            ? "Add a company first"
                            : companyId
                              ? "No job work receives yet"
                              : "Choose a company first"}
                        </EmptyTitle>
                        {(!companyId || noCompany) && (
                          <EmptyDescription>
                            {noCompany
                              ? "Job work records and their numbers belong to one company."
                              : "Job work records and their numbers belong to one company. Choose it from the company switcher."}
                          </EmptyDescription>
                        )}
                      </EmptyHeader>
                      {noCompany && (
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
                  ) : receiveRecords.length === 0 ? (
                    <RegisterNoMatches onClear={clearReceiveAll} />
                  ) : phone ? (
                    <ReceiveCardList
                      records={receiveRecords}
                      windowKey={receiveWindowKey}
                      actionsFor={receiveActions}
                      onOpen={openReceive}
                      footer={serverEnd}
                    />
                  ) : (
                    <ReceiveTableList
                      records={receiveRecords}
                      windowKey={receiveWindowKey}
                      sort={receiveSort}
                      onSortChange={setReceiveSort}
                      actionsFor={receiveActions}
                      onOpen={openReceive}
                      footer={serverEnd}
                    />
                  )}
                </RegisterCard>
              </section>
            </>
          )}
        </PageLayout>
      </div>

      {layers.map((layer, index) => {
        const visible = index === layers.length - 1;
        const back = () => closeLayers(index);
        const close = () => closeLayers(index);
        return (
          <div
            key={`${layer.kind}-${layer.kind === "new" || layer.kind === "series" ? index : layer.id}`}
            data-work-layer={index}
            hidden={!visible}
            inert={!visible}
            className="work-page-host"
          >
            {!companyId ? (
              <WorkPage
                id="job-work-missing"
                width="compact"
                title="Choose a company"
                onBack={back}
              >
                <ScreenNotice tone="info">
                  {noCompany
                    ? "Add a company in Masters, then start again."
                    : "Pick a company in the company switcher, then start again."}
                </ScreenNotice>
              </WorkPage>
            ) : layer.kind === "series" ? (
              <LazyLoadBoundary
                fallback={
                  <WorkPage
                    id="challan-series"
                    width="compact"
                    title="Challan series"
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
                      <ChallanSeriesWindowSkeleton />
                    ) : (
                      <WorkLayerSkeleton
                        width="compact"
                        hasDescription
                        title="Challan series"
                        actionLabel="Save changes"
                        onBack={back}
                      />
                    )
                  }
                >
                  <ChallanSeriesPage
                    companyId={companyId}
                    initialSeries={
                      tab === "sent"
                        ? JOB_WORK_SERIES.send
                        : JOB_WORK_SERIES.receive
                    }
                    onBack={back}
                    onSaved={close}
                  />
                </Suspense>
              </LazyLoadBoundary>
            ) : tab === "sent" ? (
              layer.kind === "view" ? (
                <OperationRecordPage
                  kind="job_work_send"
                  company={companyId}
                  id={layer.id}
                  onBack={back}
                  skeletonWidth="compact"
                  skeletonHasDescription
                >
                  {(record) => (
                    <LazyLoadBoundary
                      fallback={
                        <JobWorkLoadError
                          title="Job Work Challan"
                          width="compact"
                          onBack={back}
                        />
                      }
                    >
                      <Suspense
                        fallback={
                          <WorkLayerSkeleton
                            width="compact"
                            hasDescription
                            onBack={back}
                          />
                        }
                      >
                        <JobWorkSendDetails
                          record={record}
                          onBack={back}
                          onEdit={() =>
                            appendLayer({ kind: "edit", id: record.id })
                          }
                          onDelete={(row) =>
                            deleteOperation("job_work_send", row)
                          }
                        />
                      </Suspense>
                    </LazyLoadBoundary>
                  )}
                </OperationRecordPage>
              ) : layer.kind === "edit" ? (
                <OperationRecordPage
                  kind="job_work_send"
                  company={companyId}
                  id={layer.id}
                  onBack={back}
                  skeletonActionLabel="Save changes"
                >
                  {(record) => (
                    <LazyLoadBoundary
                      fallback={
                        <JobWorkLoadError
                          title="Job Work Challan"
                          width="wide"
                          onBack={back}
                        />
                      }
                    >
                      <Suspense
                        fallback={
                          <WorkLayerSkeleton
                            width="wide"
                            actionLabel="Save changes"
                            onBack={back}
                          />
                        }
                      >
                        <JobWorkSendForm
                          companyId={companyId}
                          initialDraft={record}
                          onBack={back}
                          onSaved={close}
                        />
                      </Suspense>
                    </LazyLoadBoundary>
                  )}
                </OperationRecordPage>
              ) : (
                <LazyLoadBoundary
                  fallback={
                    <JobWorkLoadError
                      title="New Job Work Challan"
                      width="wide"
                      onBack={back}
                    />
                  }
                >
                  <Suspense
                    fallback={
                      <WorkLayerSkeleton
                        width="wide"
                        title="New Job Work Challan"
                        actionLabel="Save Job Work Challan"
                        onBack={back}
                      />
                    }
                  >
                    <JobWorkSendForm
                      companyId={companyId}
                      initialDraft={null}
                      initialOrderId={
                        newPrefill.orderId ?? params.get("orderId")
                      }
                      onBack={back}
                      onSaved={close}
                    />
                  </Suspense>
                </LazyLoadBoundary>
              )
            ) : layer.kind === "view" ? (
              <OperationRecordPage
                kind="job_work_receive"
                company={companyId}
                id={layer.id}
                onBack={back}
                skeletonWidth="compact"
                skeletonHasDescription
              >
                {(record) => (
                  <LazyLoadBoundary
                    fallback={
                      <JobWorkLoadError
                        title="Job work receive"
                        width="compact"
                        onBack={back}
                      />
                    }
                  >
                    <Suspense
                      fallback={
                        <WorkLayerSkeleton
                          width="compact"
                          hasDescription
                          onBack={back}
                        />
                      }
                    >
                      <JobWorkReceiveDetails
                        record={record}
                        linkedSendSentKg={
                          receiveDetailQuery.data?.linkedSendSentKg
                        }
                        linkedSendCumulativeReceivedKg={
                          receiveDetailQuery.data
                            ?.linkedSendCumulativeReceivedKg
                        }
                        onBack={back}
                        onEdit={() =>
                          appendLayer({ kind: "edit", id: record.id })
                        }
                        onDelete={(row) =>
                          deleteOperation("job_work_receive", row)
                        }
                      />
                    </Suspense>
                  </LazyLoadBoundary>
                )}
              </OperationRecordPage>
            ) : layer.kind === "edit" ? (
              <OperationRecordPage
                kind="job_work_receive"
                company={companyId}
                id={layer.id}
                onBack={back}
                skeletonActionLabel="Save changes"
              >
                {(record) => (
                  <LazyLoadBoundary
                    fallback={
                      <JobWorkLoadError
                        title="Job work receive"
                        width="wide"
                        onBack={back}
                      />
                    }
                  >
                    <Suspense
                      fallback={
                        <WorkLayerSkeleton
                          width="wide"
                          actionLabel="Save changes"
                          onBack={back}
                        />
                      }
                    >
                      <JobWorkReceiveForm
                        companyId={companyId}
                        initialDraft={record}
                        onBack={back}
                        onSaved={close}
                      />
                    </Suspense>
                  </LazyLoadBoundary>
                )}
              </OperationRecordPage>
            ) : (
              <LazyLoadBoundary
                fallback={
                  <JobWorkLoadError
                    title="Receive from job worker"
                    width="wide"
                    onBack={back}
                  />
                }
              >
                <Suspense
                  fallback={
                    <WorkLayerSkeleton
                      width="wide"
                      title="Receive from job worker"
                      actionLabel="Save receive"
                      onBack={back}
                    />
                  }
                >
                  <JobWorkReceiveForm
                    companyId={companyId}
                    initialDraft={null}
                    initialSendId={newPrefill.sendId ?? params.get("sendId")}
                    onBack={back}
                    onSaved={close}
                  />
                </Suspense>
              </LazyLoadBoundary>
            )}
          </div>
        );
      })}
    </>
  );
}
