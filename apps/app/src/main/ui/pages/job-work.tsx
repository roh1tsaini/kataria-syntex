/**
 * Job Work: one place for everything sent to job workers, what each job worker
 * still holds, marking returns (one tap or counted), assigning advance yarn to
 * an order or color, and combining rejected cones for re-dyeing.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import {
  Check,
  Eye,
  PencilLine,
  Plus,
  Factory,
  RotateCcw,
  Search,
  Tag,
  Trash,
  X,
} from "lucide-react";
import {
  fmtDay,
  fmtInt,
  fmtKg,
  foldSearch,
} from "@kataria-syntex/shared/format";
import { NO_CHALLAN_LABEL } from "@kataria-syntex/shared/flow-core";
import type {
  JobWorkLotStateRecord,
  JobWorkRejectItem,
  JobWorkWorkerSummary,
} from "@kataria-syntex/shared/job-work-flow";
import { reopenJobWorkLot } from "@kataria-syntex/app-core/job-work-flow";
import { rangeDays, type DateRange } from "@kataria-syntex/app-core/date-range";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import {
  invalidateFlowQueries,
  jobWorkLotsQuery,
  jobWorkRejectsQuery,
  jobWorkWorkersQuery,
  sameJobWorkLotsList,
} from "@/lib/job-work-flow-queries";
import { keepRowsWhen, registerAccountKey } from "@/lib/query";
import { useMasters } from "@/store/masters";
import { useIdlePreload } from "@/ui/hooks/use-idle-preload";
import {
  JOB_WORKER_NOUN,
  OUT_LOT_NOUN,
  REJECTED_LOT_NOUN,
  RETURNED_LOT_NOUN,
} from "@/ui/lib/register-nouns";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { PagePrimaryAction } from "@/ui/components/page-primary-action";
import { useAccess } from "@/ui/hooks/use-access";
import {
  RegisterActions,
  RegisterCard,
  RegisterCardActions,
  RegisterCardFacts,
  RegisterCardHeader,
  type RegisterAction,
} from "@/ui/components/register-card";
import {
  RegisterFilterField,
  RegisterToolbar,
  type RegisterActiveFilter,
  RegisterNoMatches,
  CompanyNeeded,
  RegisterError,
  RegisterEmpty,
} from "@/ui/components/register-controls";
import { useShellBackAction } from "@/ui/components/shell-back";
import { RegisterServerEnd } from "@/ui/components/register-server-end";
import { toast } from "@/ui/components/toast";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import { Checkbox } from "@/ui/components/ui/checkbox";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/ui/components/ui/input-group";
import {
  JOB_WORKERS_LIST,
  JobWorkChips,
  jobWorkListKey,
  jobWorkSkeletonKind,
  RejectRowsSkeleton,
  type JobWorkTab,
} from "@/ui/components/flow-skeletons";
import { RegisterRowsSkeleton } from "@/ui/components/register-loading";
import { LoadErrorNotice } from "@/ui/components/ui/load-error-notice";
import { rememberLoadedRows } from "@/ui/lib/loaded-shape";
import { useRestartState } from "@/ui/hooks/use-restart-state";
import { useRowFocusRecovery } from "@/ui/hooks/use-row-focus-recovery";
import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { useFormFactor, useWideLayout } from "@/ui/hooks/use-form-factor";
import { useLiveSearchParams } from "@/ui/hooks/use-live-search-params";
import {
  WORK_LAYER_PARAM,
  createWorkLayers,
  isWorkLayerId,
  useWorkLayers,
} from "@/ui/lib/work-layers";
import { LazyAssignLotDialog } from "@/ui/components/job-lots/lazy-assign-lot-dialog";
import {
  JobWorkDetails,
  JobWorkEditLayer,
  JobWorkForm,
  JobWorkPaper,
  JobWorkPaperLayer,
  JobWorkViewLayer,
  type JobWorkEditSeed,
} from "@/ui/components/job-lots/job-work-layers";
import { WorkLayerStack } from "@/ui/components/work-layer-stack";
import { newChallanHref } from "@/ui/lib/challan-handoff";
import {
  formatReturnedQty,
  formatSentQty,
  lotLabel,
  lotOrderSummary,
  lotStateBadge,
  lotTitleText,
  workerUncountedText,
} from "@/ui/components/job-lots/job-work-format";
import { RemoveRejectsDialog } from "@/ui/components/job-lots/remove-rejects-dialog";
import { useMarkReturned } from "@/ui/components/job-lots/use-mark-returned";
import { LazyReturnSheet } from "@/ui/components/order-board/lazy-return-sheet";
import {
  RegisterCardList,
  RegisterTableList,
} from "@/ui/components/register-list";
import "@/ui/components/job-lots/job-lots.css";

const PAGE_LAYERS = [
  JobWorkForm,
  JobWorkDetails,
  JobWorkPaper,
  LazyReturnSheet,
  LazyAssignLotDialog,
];

type JobWorkLayer = { kind: "view" | "edit" | "challan"; id: string };

const jobWorkLayers = createWorkLayers<JobWorkLayer>(
  (part) => {
    const match = /^(view|edit|challan):(.+)$/.exec(part);
    if (!match || !isWorkLayerId(match[2])) return null;
    const kind = match[1];
    return {
      kind: kind === "edit" || kind === "challan" ? kind : "view",
      id: match[2],
    };
  },
  (layer) => `${layer.kind}:${layer.id}`,
);

type OrderFilter = "all" | "no_order";

const ORDER_FILTER_OPTIONS: readonly { value: OrderFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "no_order", label: "No order" },
];

/** Cones first and weight under them, or the weight alone. */
function workerFigure(cones: number, kg: number) {
  const weight = kg > 0 ? `${fmtKg(kg)} kg` : null;
  return cones > 0 || !weight
    ? { main: fmtInt(cones), sub: weight, zero: cones === 0 }
    : { main: weight, sub: null, zero: false };
}

function WorkerCell({
  cones,
  kg = 0,
  note,
  tone,
}: {
  cones: number;
  kg?: number;
  note?: string | null;
  tone?: "strong" | "bad";
}) {
  const { main, sub, zero } = workerFigure(cones, kg);
  return (
    <td className="text-right tabular-nums">
      <div
        className={
          zero
            ? "text-muted-foreground"
            : tone === "bad"
              ? "jw-bad-ink"
              : tone === "strong"
                ? "font-semibold text-foreground"
                : undefined
        }
      >
        {main}
      </div>
      {(sub || note) && (
        <div className="table-secondary">
          {[sub, note].filter(Boolean).join(" · ")}
        </div>
      )}
    </td>
  );
}

const workerName = (worker: JobWorkWorkerSummary) =>
  worker.jobWorkerName || "Deleted job worker";

const inAdvance = (worker: JobWorkWorkerSummary) =>
  worker.conesOutNoOrder > 0
    ? `${fmtInt(worker.conesOutNoOrder)} sent in advance, no order`
    : null;

const WORKERS_HEAD = (
  <>
    <th scope="col">Job worker</th>
    {["Sent", "Good", "Rejected", "Lost", "Still there"].map((label) => (
      <th key={label} scope="col" className="text-right">
        {label}
      </th>
    ))}
  </>
);

/** The party and order of each part of a lot; an order number never breaks. */
function LotOrders({ lot }: { lot: JobWorkLotStateRecord }) {
  if (lot.allocations.length === 0) return "No order";
  return lot.allocations.map((part, index) => (
    <span key={part.orderId}>
      {index > 0 && ", "}
      {part.partyName || "Order"}{" "}
      <span className="whitespace-nowrap">{part.orderNo}</span>
      {part.cones !== null && ` (${fmtInt(part.cones)})`}
    </span>
  ));
}

const challanLabel = (lot: JobWorkLotStateRecord) =>
  (lot.makeChallan && lot.challanNo) || NO_CHALLAN_LABEL;

function RejectedListSection({
  canEdit,
  rejects,
  hasSearch,
  onClearSearch,
  loading,
  error,
  retrying,
  onRetry,
  selectedIds,
  onToggle,
  onSendRedye,
  onRemove,
}: {
  canEdit: boolean;
  rejects: readonly JobWorkRejectItem[];
  hasSearch: boolean;
  onClearSearch: () => void;
  loading: boolean;
  error: string | null;
  retrying: boolean;
  onRetry: () => void;
  selectedIds: ReadonlySet<string>;
  onToggle: (lotId: string) => void;
  onSendRedye: () => void;
  onRemove: (item: JobWorkRejectItem) => void;
}) {
  const picked = useMemo(
    () => rejects.filter((item) => selectedIds.has(item.lotId)),
    [rejects, selectedIds],
  );

  if (error) {
    return (
      <LoadErrorNotice message={error} busy={retrying} onRetry={onRetry} />
    );
  }
  if (loading) return <RejectRowsSkeleton canEdit={canEdit} />;
  if (!rejects.length) {
    if (hasSearch) return <RegisterNoMatches onClear={onClearSearch} />;
    return <RegisterEmpty icon={Factory} title="No rejected cones" />;
  }

  return (
    <div className="grid gap-(--space-3)">
      {picked.length > 0 && (
        <div className="jw-bulk-bar" role="status">
          <span className="jw-bulk-count">
            {fmtInt(picked.reduce((sum, item) => sum + item.availableCones, 0))}{" "}
            cones selected
          </span>
          <div className="jw-bulk-actions">
            <Button type="button" size="sm" onClick={onSendRedye}>
              <Factory aria-hidden />
              Send for re-dyeing
            </Button>
          </div>
        </div>
      )}

      <ul className="jw-reject-list" aria-label="Rejected cones">
        {rejects.map((item) => {
          const checked = selectedIds.has(item.lotId);
          const info = (
            <div className="jw-reject-info">
              <div className="jw-reject-title">
                {lotTitleText(item.lotNo, item.colorLabel, item.denier)}
              </div>
              <div className="jw-reject-meta">
                {item.jobWorkerName} · {fmtDay(item.date)}
                {item.allocations.length
                  ? ` · ${lotOrderSummary(item.allocations)}`
                  : " · No order"}
              </div>
            </div>
          );
          return (
            <li
              key={item.lotId}
              className="jw-reject-row"
              data-selected={checked ? "true" : undefined}
            >
              {canEdit ? (
                <label className="jw-reject-check">
                  <Checkbox
                    checked={checked}
                    onChange={() => onToggle(item.lotId)}
                  />
                  {info}
                </label>
              ) : (
                <div className="jw-reject-check">{info}</div>
              )}
              <div className="jw-reject-end">
                <span className="jw-reject-count">
                  {fmtInt(item.availableCones)} rejected
                </span>
                {canEdit && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onRemove(item)}
                  >
                    <Trash aria-hidden />
                    Remove
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function JobWorkPage() {
  useIdlePreload(PAGE_LAYERS);
  const phone = useFormFactor();
  const wide = useWideLayout();
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const companyId = useMasters((state) => state.activeCompanyId);
  const canEdit = useAccess("job_work").edit;
  const navigate = useNavigate();
  const location = useLocation();

  const [params, setParams] = useLiveSearchParams();
  const layers = useMemo(
    () => jobWorkLayers.parse(params.get(WORK_LAYER_PARAM)),
    [params],
  );
  const { appendLayer, closeLayers, replaceLayers } = useWorkLayers(
    jobWorkLayers,
    setParams,
  );

  const [rawFilter, setFilter] = useRestartState<JobWorkTab>(
    "/job-work:filter",
    "workers",
  );
  const savedTab: JobWorkTab =
    rawFilter === "workers" ||
    rawFilter === "returned" ||
    rawFilter === "rejected"
      ? rawFilter
      : "workers";
  const selectedWorkerId = params.get("worker")?.trim() || null;
  const effectiveTab: JobWorkTab = selectedWorkerId ? "workers" : savedTab;
  const [orderFilter, setOrderFilter] = useRestartState<OrderFilter>(
    "/job-work:orderFilter",
    "all",
  );
  const [range, setRange] = useRestartState<DateRange>(
    "/job-work:range",
    "all",
  );
  const [search, setSearch] = useRestartState("/job-work:search", "");
  const debouncedSearch = useDebouncedValue(search).trim();
  const [selectedLotIds, setSelectedLotIds] = useState<Set<string>>(new Set());
  const [selectedRejectIds, setSelectedRejectIds] = useState<Set<string>>(
    new Set(),
  );
  const [returnSheetLotIds, setReturnSheetLotIds] = useState<string[] | null>(
    null,
  );
  const [assignLot, setAssignLot] = useState<JobWorkLotStateRecord | null>(
    null,
  );
  const [removeRejectItem, setRemoveRejectItem] =
    useState<JobWorkRejectItem | null>(null);
  const oneTapReturn = useMarkReturned(companyId ?? "");
  const [editSeed, setEditSeed] = useState<JobWorkEditSeed | null>(null);

  const showingWorkerLots = Boolean(selectedWorkerId);
  const isSearchingWorkers =
    effectiveTab === "workers" && !showingWorkerLots && debouncedSearch !== "";
  const showingReturned = effectiveTab === "returned" && !showingWorkerLots;
  const showingLots =
    showingWorkerLots || isSearchingWorkers || showingReturned;
  const showLotFilters = showingWorkerLots || showingReturned;
  const lotsState: "out" | "returned" = showingReturned ? "returned" : "out";
  // The balances and the rejects are other reads, and a search from the job
  // workers looks through every lot, so none of them takes a date.
  const days = useMemo(
    () => (showLotFilters ? rangeDays(range) : null),
    [showLotFilters, range],
  );
  const unassignedOnly = showLotFilters && orderFilter === "no_order";

  // Ticks belong to the lots on screen: another firm, job worker, tab or search
  // starts with none, so no action ever reaches a lot that cannot be seen.
  const ticksFor = JSON.stringify([
    companyId,
    selectedWorkerId,
    effectiveTab,
    unassignedOnly,
    debouncedSearch,
    days,
  ]);
  const [tickedFor, setTickedFor] = useState(ticksFor);
  if (tickedFor !== ticksFor) {
    setTickedFor(ticksFor);
    setSelectedLotIds(new Set());
    setSelectedRejectIds(new Set());
  }

  const workersQuery = useQuery({
    ...jobWorkWorkersQuery(account, companyId ?? ""),
    enabled: Boolean(account && companyId),
  });

  const rejectsQuery = useQuery({
    ...jobWorkRejectsQuery(account, companyId ?? ""),
    enabled: Boolean(account && companyId),
  });

  // Always keep the unfiltered Returned count warm (deduplicated with
  // lotsQuery when viewing unfiltered Returned) so the chip count never blanks.
  const returnedBaseCriteria = useMemo(
    () => ({
      company: companyId ?? "",
      state: "returned" as const,
      unassigned: false,
    }),
    [companyId],
  );
  const returnedBaseQuery = useInfiniteQuery({
    ...jobWorkLotsQuery(account, returnedBaseCriteria),
    enabled: Boolean(account && companyId),
  });

  const lotsCriteria = useMemo(
    () => ({
      company: companyId ?? "",
      worker: selectedWorkerId ?? undefined,
      state: lotsState,
      unassigned: unassignedOnly,
      q: debouncedSearch || undefined,
      first: days?.first || undefined,
      last: days?.last || undefined,
    }),
    [
      companyId,
      selectedWorkerId,
      lotsState,
      unassignedOnly,
      debouncedSearch,
      days,
    ],
  );

  const lotsQuery = useInfiniteQuery({
    ...jobWorkLotsQuery(account, lotsCriteria),
    enabled: Boolean(account && companyId && showingLots),
    placeholderData: keepRowsWhen((queryKey) =>
      sameJobWorkLotsList(queryKey, account, companyId ?? "", lotsState),
    ),
  });

  // A search from the job workers keeps them in view, and the search field in
  // use, until the lots it found are in.
  const lotsShown = showingLots && !(isSearchingWorkers && lotsQuery.isPending);
  const lots = useMemo(
    () => lotsQuery.data?.pages.flatMap((page) => page.lots) ?? [],
    [lotsQuery.data],
  );
  const sectionRef = useRef<HTMLElement>(null);
  // A lot that came back or was opened again leaves the list it was in.
  const { recoverRowFocus } = useRowFocusRecovery(lots, sectionRef, {
    paused: layers.length > 0,
  });
  const summary = lotsQuery.data?.pages[0]?.summary;
  const workers = useMemo(
    () => workersQuery.data?.workers ?? [],
    [workersQuery.data],
  );
  const rejects = useMemo(
    () => rejectsQuery.data?.rejects ?? [],
    [rejectsQuery.data],
  );
  const filteredRejects = useMemo(() => {
    const words = foldSearch(debouncedSearch.trim())
      .split(/\s+/)
      .filter(Boolean);
    if (!words.length) return rejects;
    return rejects.filter((item) => {
      const haystack = foldSearch(
        `${item.lotNo ?? ""} ${item.denier ?? ""} ${item.colorLabel ?? ""} ${item.jobWorkerName ?? ""}`,
      );
      return words.every((word) => haystack.includes(word));
    });
  }, [rejects, debouncedSearch]);

  const clearSelection = useCallback(() => {
    setSelectedLotIds(new Set());
  }, []);

  const locationState: unknown = location.state;
  const fromJobWorkers =
    locationState !== null &&
    typeof locationState === "object" &&
    "jobWorkWorkers" in locationState &&
    locationState.jobWorkWorkers === true;

  const openWorker = useCallback(
    (workerId: string) => {
      setSearch("");
      setOrderFilter("all");
      setRange("all");
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set("worker", workerId);
          return next;
        },
        { state: { jobWorkWorkers: true } },
      );
    },
    [setOrderFilter, setParams, setRange, setSearch],
  );

  const closeWorker = useCallback(() => {
    setSearch("");
    setOrderFilter("all");
    setRange("all");
    if (fromJobWorkers) {
      navigate(-1);
      return;
    }
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("worker");
        return next;
      },
      { replace: true },
    );
  }, [
    fromJobWorkers,
    navigate,
    setOrderFilter,
    setRange,
    setParams,
    setSearch,
  ]);

  const selectTab = useCallback(
    (nextTab: JobWorkTab) => {
      if (nextTab === "workers") {
        setFilter("workers");
        if (selectedWorkerId) {
          closeWorker();
          return;
        }
        setOrderFilter("all");
        setRange("all");
        return;
      }
      setFilter(nextTab);
      if (selectedWorkerId) {
        setOrderFilter("all");
        setRange("all");
        setParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            next.delete("worker");
            return next;
          },
          { replace: true },
        );
      }
    },
    [
      closeWorker,
      selectedWorkerId,
      setFilter,
      setOrderFilter,
      setRange,
      setParams,
    ],
  );

  useShellBackAction(
    showingWorkerLots && layers.length === 0
      ? { onBack: closeWorker, label: "Back to job workers" }
      : null,
  );

  const toggleLotSelection = useCallback((id: string) => {
    setSelectedLotIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleAllOpenLots = () =>
    setSelectedLotIds((prev) =>
      openLotIds.every((id) => prev.has(id)) ? new Set() : new Set(openLotIds),
    );

  const { markReturned } = oneTapReturn;
  const returnLot = useCallback(
    (lot: JobWorkLotStateRecord) =>
      void markReturned([lot.id], {
        label: lotLabel(lot.lotNo),
        onReturned: () => recoverRowFocus(lot.id),
      }),
    [markReturned, recoverRowFocus],
  );

  const toggleRejectSelection = useCallback((lotId: string) => {
    setSelectedRejectIds((prev) => {
      const next = new Set(prev);
      if (next.has(lotId)) next.delete(lotId);
      else next.add(lotId);
      return next;
    });
  }, []);

  const handleSendRedye = useCallback(() => {
    const picked = rejects
      .filter((item) => selectedRejectIds.has(item.lotId))
      .map((item) => ({ lotId: item.lotId, cones: item.availableCones }));
    if (!picked.length) return;
    setSelectedRejectIds(new Set());
    navigate(newChallanHref("job_work", { redye: picked }));
  }, [rejects, selectedRejectIds, navigate]);

  const handleReopenLot = useCallback(
    async (lot: JobWorkLotStateRecord) => {
      if (!companyId) return;
      try {
        await reopenJobWorkLot(companyId, lot.id);
        recoverRowFocus(lot.id);
        void invalidateFlowQueries(companyId);
        toast.success(`${lotLabel(lot.lotNo)} reopened`);
      } catch (error) {
        toast.error("Could not reopen the lot", {
          description: friendlyError(error),
        });
      }
    },
    [companyId, recoverRowFocus],
  );

  const actionsFor = useCallback(
    (lot: JobWorkLotStateRecord): readonly RegisterAction[] => {
      const items: RegisterAction[] = [
        {
          label: "Open",
          name: `View ${lotLabel(lot.lotNo)}`,
          icon: Eye,
          onSelect: () => appendLayer({ kind: "view", id: lot.recordId }),
        },
        {
          label: "Edit",
          name: `Edit ${lotLabel(lot.lotNo)}`,
          icon: PencilLine,
          onSelect: () => {
            setEditSeed(null);
            appendLayer({ kind: "edit", id: lot.recordId });
          },
        },
      ];
      // Everything below changes the lot.
      if (!canEdit) return items.slice(0, 1);
      if (lot.state !== "returned") {
        items.push({
          label: "Mark returned",
          name: `Mark ${lotLabel(lot.lotNo)} returned`,
          icon: Check,
          onSelect: () => returnLot(lot),
        });
        items.push({
          label: "Return with count",
          name: `Return ${lotLabel(lot.lotNo)} with count`,
          icon: PencilLine,
          onSelect: () => setReturnSheetLotIds([lot.id]),
        });
      } else {
        items.push({
          label: "Reopen",
          name: `Reopen ${lotLabel(lot.lotNo)}`,
          icon: RotateCcw,
          onSelect: () => void handleReopenLot(lot),
        });
      }
      items.push({
        label: lot.allocations.length
          ? "Edit color and order"
          : "Assign to order",
        name: `Assign ${lotLabel(lot.lotNo)}`,
        icon: Tag,
        onSelect: () => setAssignLot(lot),
      });
      return items;
    },
    [appendLayer, handleReopenLot, returnLot, canEdit],
  );

  const selectable = canEdit && lotsState === "out";
  const openLotIds = useMemo(
    () => lots.filter((lot) => lot.state !== "returned").map((lot) => lot.id),
    [lots],
  );
  /** A ticked lot that came back since is no longer there to act on. */
  const tickedLotIds = openLotIds.filter((id) => selectedLotIds.has(id));
  const tick = useCallback(
    (lot: JobWorkLotStateRecord) =>
      selectable &&
      lot.state !== "returned" && (
        <Checkbox
          aria-label={`Select ${lotLabel(lot.lotNo)}`}
          checked={selectedLotIds.has(lot.id)}
          onChange={() => toggleLotSelection(lot.id)}
        />
      ),
    [selectable, selectedLotIds, toggleLotSelection],
  );
  const openRecord = useCallback(
    (id: string) => appendLayer({ kind: "view", id }),
    [appendLayer],
  );
  const renderLot = useCallback(
    (lot: JobWorkLotStateRecord) => (
      <>
        {selectable && <td>{tick(lot)}</td>}
        <td>
          <button
            type="button"
            className="record-link"
            onClick={() => openRecord(lot.recordId)}
          >
            {lotTitleText(lot.lotNo, lot.colorLabel)}
          </button>
          <div className="table-secondary">
            {[lot.denier, challanLabel(lot), lot.isRedye && "Re-dye"]
              .filter(Boolean)
              .join(" · ")}
          </div>
        </td>
        <td className="wrap-anywhere">{lot.jobWorkerName}</td>
        <td className="wrap-anywhere">
          <LotOrders lot={lot} />
        </td>
        <td className="tabular-nums">
          <div>Sent {formatSentQty(lot)}</div>
          {(lot.hasReturn || lot.rejectedCones > 0) && (
            <div className="table-secondary">
              {lot.hasReturn && `Back ${formatReturnedQty(lot)}`}
              {lot.rejectedCones > 0 && (
                <span className="jw-bad-ink">
                  {lot.hasReturn && " · "}
                  {fmtInt(lot.rejectedCones)} rejected
                </span>
              )}
            </div>
          )}
        </td>
        <td className="whitespace-nowrap tabular-nums text-muted-foreground">
          {fmtDay(lot.date)}
        </td>
        <td className="register-col-actions" data-actions="">
          <div className="register-row-actions">
            <RegisterActions
              record={lotLabel(lot.lotNo)}
              actions={actionsFor(lot)}
            />
          </div>
        </td>
      </>
    ),
    [actionsFor, openRecord, selectable, tick],
  );
  const renderLotCard = useCallback(
    (lot: JobWorkLotStateRecord) => {
      const badge = lotStateBadge(lot);
      const sent = workerFigure(lot.sentCones ?? 0, lot.sentKg ?? 0);
      const nothing = lot.sentCones === null && lot.sentKg === null;
      return (
        <>
          <RegisterCardHeader
            quantity={
              <div className="receipt-weight">
                <span className="receipt-weight-value">
                  {nothing ? "-" : sent.main}
                  {lot.sentCones !== null && (
                    <span className="receipt-weight-unit">cones</span>
                  )}
                </span>
                {sent.sub && <p className="receipt-weight-stock">{sent.sub}</p>}
              </div>
            }
          >
            <div className="flex items-start gap-(--space-2)">
              {tick(lot)}
              <button
                type="button"
                className="receipt-title min-w-0 flex-1 text-left"
                onClick={() => openRecord(lot.recordId)}
              >
                {lotTitleText(lot.lotNo, lot.colorLabel, lot.denier)}
              </button>
            </div>
          </RegisterCardHeader>
          <RegisterCardFacts
            facts={[
              lot.jobWorkerName,
              fmtDay(lot.date),
              challanLabel(lot),
              lotOrderSummary(lot.allocations),
              lot.hasReturn && `Back ${formatReturnedQty(lot)}`,
              lot.rejectedCones > 0 && `${fmtInt(lot.rejectedCones)} rejected`,
            ]}
          />
          <RegisterCardActions
            status={
              lot.state === "partial" ||
              (lot.state === "returned" &&
                (!lot.counted || lot.lostCones > 0)) ? (
                <Badge variant={badge.variant}>{badge.label}</Badge>
              ) : null
            }
          >
            <RegisterActions
              record={lotLabel(lot.lotNo)}
              actions={actionsFor(lot)}
            />
          </RegisterCardActions>
        </>
      );
    },
    [actionsFor, openRecord, tick],
  );
  const lotsHead = (
    <>
      {selectable && (
        <th scope="col" className="w-10">
          {openLotIds.length > 0 && (
            <Checkbox
              aria-label="Select all open lots"
              checked={openLotIds.every((id) => selectedLotIds.has(id))}
              onChange={toggleAllOpenLots}
            />
          )}
        </th>
      )}
      <th scope="col">Lot</th>
      <th scope="col">Job worker</th>
      <th scope="col">Party</th>
      <th scope="col">Sent vs back</th>
      <th scope="col" className="register-col-date">
        Date
      </th>
      <th scope="col" className="register-col-actions text-right">
        Actions
      </th>
    </>
  );

  const workerRows = useMemo(
    () => workers.map((worker) => ({ ...worker, id: worker.jobWorkerId })),
    [workers],
  );
  const renderWorker = useCallback(
    (worker: JobWorkWorkerSummary) => (
      <>
        <td>
          <button
            type="button"
            className="record-link"
            onClick={() => openWorker(worker.jobWorkerId)}
          >
            {workerName(worker)}
          </button>
          {inAdvance(worker) && (
            <div className="table-secondary">{inAdvance(worker)}</div>
          )}
        </td>
        <WorkerCell cones={worker.sentCones} kg={worker.sentKg} />
        <WorkerCell
          cones={worker.goodCones}
          kg={worker.goodKg}
          note={workerUncountedText(worker)}
        />
        <WorkerCell cones={worker.rejectedCones} tone="bad" />
        <WorkerCell cones={worker.lostCones} tone="bad" />
        <WorkerCell
          cones={worker.pendingCones}
          kg={worker.pendingKg}
          tone="strong"
        />
      </>
    ),
    [openWorker],
  );
  const renderWorkerCard = useCallback(
    (worker: JobWorkWorkerSummary) => {
      const there = workerFigure(worker.pendingCones, worker.pendingKg);
      return (
        <>
          <RegisterCardHeader
            quantity={
              <div className="receipt-weight">
                <span className="receipt-weight-value">
                  {there.main}
                  {(there.sub || there.zero) && (
                    <span className="receipt-weight-unit">cones</span>
                  )}
                </span>
                {there.sub && (
                  <p className="receipt-weight-stock">{there.sub}</p>
                )}
              </div>
            }
          >
            <button
              type="button"
              className="receipt-title text-left"
              onClick={() => openWorker(worker.jobWorkerId)}
            >
              {workerName(worker)}
            </button>
          </RegisterCardHeader>
          <RegisterCardFacts
            facts={[
              `Sent ${workerFigure(worker.sentCones, worker.sentKg).main}`,
              `Good ${workerFigure(worker.goodCones, worker.goodKg).main}`,
              workerUncountedText(worker),
              worker.rejectedCones > 0 && {
                bad: `Rejected ${fmtInt(worker.rejectedCones)}`,
              },
              worker.lostCones > 0 && {
                bad: `Lost ${fmtInt(worker.lostCones)}`,
              },
              inAdvance(worker),
            ]}
          />
        </>
      );
    },
    [openWorker],
  );

  const sentinelRef = useRef<HTMLDivElement>(null);
  const windowKey = useMemo(
    () =>
      JSON.stringify([
        companyId,
        selectedWorkerId,
        lotsState,
        unassignedOnly,
        debouncedSearch,
        days,
      ]),
    [
      companyId,
      selectedWorkerId,
      lotsState,
      unassignedOnly,
      debouncedSearch,
      days,
    ],
  );

  const heldWorkers = workersQuery.data?.workers.length;
  const heldRejects = rejectsQuery.data?.rejects.length;
  const returnedBaseCount =
    returnedBaseQuery.data?.pages[0]?.summary?.returnedCount;
  useEffect(() => {
    if (
      summary &&
      !lotsQuery.isPlaceholderData &&
      !debouncedSearch &&
      !selectedWorkerId &&
      !unassignedOnly &&
      !days &&
      lotsState === "out"
    ) {
      rememberLoadedRows(jobWorkListKey("out"), summary.openTotal);
    }
    if (returnedBaseCount !== undefined) {
      rememberLoadedRows(jobWorkListKey("returned"), returnedBaseCount);
    }
    if (heldWorkers !== undefined)
      rememberLoadedRows(JOB_WORKERS_LIST, heldWorkers);
    if (heldRejects !== undefined) rememberLoadedRows("Rejected", heldRejects);
  }, [
    summary,
    lotsQuery.isPlaceholderData,
    debouncedSearch,
    selectedWorkerId,
    unassignedOnly,
    days,
    lotsState,
    returnedBaseCount,
    heldWorkers,
    heldRejects,
  ]);

  const endFooter = (
    <RegisterServerEnd
      sentinelRef={sentinelRef}
      active={Boolean(
        lotsQuery.hasNextPage &&
        !lotsQuery.isPlaceholderData &&
        lots.length > 0,
      )}
      loading={lotsQuery.isFetchingNextPage}
      error={lotsQuery.isFetchNextPageError ? lotsQuery.error : null}
      load={lotsQuery.fetchNextPage}
      shown={lots.length}
      total={summary?.count ?? lots.length}
    />
  );

  const countsScope = `${account ?? ""}|${companyId ?? ""}`;
  const [keptReturnedCount, setKeptReturnedCount] = useState<{
    scope: string;
    returned: number;
  } | null>(null);
  if (
    returnedBaseCount !== undefined &&
    (keptReturnedCount?.scope !== countsScope ||
      keptReturnedCount.returned !== returnedBaseCount)
  ) {
    setKeptReturnedCount({ scope: countsScope, returned: returnedBaseCount });
  }
  const returnedChipCount =
    returnedBaseCount ??
    (keptReturnedCount?.scope === countsScope
      ? keptReturnedCount.returned
      : undefined);

  const selectedWorkerName = selectedWorkerId
    ? workers.find((item) => item.jobWorkerId === selectedWorkerId)
        ?.jobWorkerName || (workersQuery.isPending ? "…" : "Deleted job worker")
    : "";
  const lotFilters: RegisterActiveFilter[] = [
    ...(showingWorkerLots
      ? [
          {
            key: "worker",
            label: `Job worker: ${selectedWorkerName}`,
            onRemove: closeWorker,
          },
        ]
      : []),
    ...(showLotFilters && orderFilter === "no_order"
      ? [
          {
            key: "order",
            label: "Order: No order",
            onRemove: () => setOrderFilter("all"),
          },
        ]
      : []),
  ];
  const clearLotFilters = () => {
    if (showingWorkerLots) {
      closeWorker();
      return;
    }
    setSearch("");
    setOrderFilter("all");
    setRange("all");
  };

  const openLayers = companyId
    ? layers.map((layer, index) => {
        const back = () => closeLayers(index);
        return {
          key: `${layer.kind}-${index}`,
          content:
            layer.kind === "view" ? (
              <JobWorkViewLayer
                companyId={companyId}
                recordId={layer.id}
                onBack={back}
                onEdit={(seed) => {
                  setEditSeed(seed);
                  appendLayer({ kind: "edit", id: seed.record.id });
                }}
                onOpenRecord={(id) =>
                  replaceLayers([
                    ...layers.slice(0, index),
                    { kind: "view", id },
                  ])
                }
                onViewChallan={() =>
                  appendLayer({ kind: "challan", id: layer.id })
                }
              />
            ) : layer.kind === "challan" ? (
              <JobWorkPaperLayer
                companyId={companyId}
                recordId={layer.id}
                onBack={back}
              />
            ) : (
              <JobWorkEditLayer
                companyId={companyId}
                recordId={layer.id}
                seed={editSeed}
                onBack={back}
              />
            ),
        };
      })
    : [];

  const activeQuery =
    effectiveTab === "rejected"
      ? rejectsQuery
      : lotsShown
        ? lotsQuery
        : workersQuery;
  const activeLoading = activeQuery.isPending;
  const activeError = activeQuery.isError && !activeQuery.data;
  const errorText = friendlyError(
    activeQuery.error,
    activeQuery === workersQuery
      ? "Could not load job workers. Check your connection and try again."
      : undefined,
  );
  // Rows already read stay when reading them again fails, and more rows that
  // fail to load say so at the end of the list.
  const refreshFailed =
    activeQuery.isError &&
    !activeError &&
    !(activeQuery === lotsQuery && lotsQuery.isFetchNextPageError);
  const activeTotal =
    effectiveTab === "rejected"
      ? rejectsQuery.data?.rejects.length
      : lotsShown
        ? lotsState === "out"
          ? summary?.openTotal
          : returnedChipCount
        : workersQuery.data?.workers.length;
  const activeCount =
    effectiveTab === "rejected"
      ? rejectsQuery.data
        ? filteredRejects.length
        : undefined
      : lotsShown
        ? summary?.count
        : workersQuery.data?.workers.length;
  const activeFilters = lotsShown ? lotFilters : [];
  const searchDisabled =
    !activeError &&
    (activeLoading ||
      (activeTotal === undefined && activeCount === undefined) ||
      (activeTotal === 0 && activeFilters.length === 0 && search.length === 0));
  const newChallanAction = canEdit ? (
    <PagePrimaryAction
      type="button"
      icon={<Plus aria-hidden />}
      label="New challan"
      onClick={() => navigate(newChallanHref("job_work"))}
      disabled={!companyId}
    />
  ) : undefined;
  const phoneSearchField = phone ? (
    <InputGroup className="register-search" role="search">
      <InputGroupAddon align="inline-start">
        <Search aria-hidden />
      </InputGroupAddon>
      <InputGroupInput
        type="search"
        aria-label="Search lots"
        placeholder="Search lot, denier, color or worker"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        autoComplete="off"
        spellCheck={false}
        disabled={searchDisabled}
      />
      {search.length > 0 && (
        <InputGroupButton
          size="icon-sm"
          shape="circle"
          className="ui-search-clear"
          aria-label="Clear search"
          onClick={() => setSearch("")}
        >
          <X aria-hidden />
        </InputGroupButton>
      )}
    </InputGroup>
  ) : null;

  return (
    <WorkLayerStack layers={openLayers}>
      <PageLayout>
        <PageHeader
          title="Job work"
          action={wide && companyId ? undefined : newChallanAction}
        />

        {!companyId ? (
          <CompanyNeeded />
        ) : (
          <section ref={sectionRef} className="register-section jw-page">
            <RegisterToolbar
              title="Job work"
              criteriaKey={`${effectiveTab}:${windowKey}`}
              list={
                effectiveTab === "rejected"
                  ? "Rejected"
                  : lotsShown
                    ? jobWorkListKey(lotsState)
                    : JOB_WORKERS_LIST
              }
              loading={activeLoading}
              error={activeError}
              count={activeCount}
              total={activeTotal}
              noun={
                effectiveTab === "rejected"
                  ? REJECTED_LOT_NOUN
                  : lotsShown
                    ? showingReturned
                      ? RETURNED_LOT_NOUN
                      : OUT_LOT_NOUN
                    : JOB_WORKER_NOUN
              }
              search={search}
              onSearchChange={setSearch}
              searchLabel="Search lots"
              placeholder="Search lot, denier, color or worker"
              filters={activeFilters}
              onClearFilters={() => setOrderFilter("all")}
              onClearAll={
                effectiveTab === "rejected" || !lotsShown
                  ? () => setSearch("")
                  : clearLotFilters
              }
              range={
                showLotFilters
                  ? {
                      label: "Sent date",
                      value: range,
                      onChange: setRange,
                    }
                  : undefined
              }
              actions={wide ? newChallanAction : undefined}
              lead={
                <JobWorkChips
                  value={effectiveTab}
                  counts={{
                    workers: workersQuery.data?.workers.length,
                    returned: returnedChipCount,
                    rejected: rejectsQuery.data?.rejects.length,
                  }}
                  onChange={selectTab}
                />
              }
              figures={phone ? phoneSearchField : undefined}
            >
              {showLotFilters ? (
                <RegisterFilterField
                  label="Order"
                  value={orderFilter}
                  options={ORDER_FILTER_OPTIONS}
                  onChange={setOrderFilter}
                />
              ) : null}
            </RegisterToolbar>

            {refreshFailed && (
              <LoadErrorNotice
                message={errorText}
                busy={activeQuery.isFetching}
                onRetry={() => void activeQuery.refetch()}
              />
            )}

            {lotsShown && lotsState === "out" && tickedLotIds.length > 0 && (
              <div className="jw-bulk-bar" role="status">
                <span className="jw-bulk-count">
                  {fmtInt(tickedLotIds.length)}{" "}
                  {tickedLotIds.length === 1 ? "lot" : "lots"} selected
                </span>
                <div className="jw-bulk-actions">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={clearSelection}
                  >
                    Clear
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={oneTapReturn.isPending}
                    onClick={() =>
                      void oneTapReturn.markReturned(tickedLotIds, {
                        onReturned: clearSelection,
                      })
                    }
                  >
                    <Check aria-hidden />
                    Mark returned
                  </Button>
                </div>
              </div>
            )}

            {effectiveTab === "workers" && !lotsShown ? (
              <RegisterCard>
                {activeError ? (
                  <RegisterError
                    message={errorText}
                    busy={workersQuery.isFetching}
                    onRetry={() => void workersQuery.refetch()}
                  />
                ) : workersQuery.isPending ? (
                  <RegisterRowsSkeleton
                    kind="workers"
                    list={JOB_WORKERS_LIST}
                    label="Loading job workers…"
                  />
                ) : workerRows.length === 0 ? (
                  <RegisterEmpty
                    icon={Factory}
                    title="Nothing with job workers"
                  />
                ) : phone ? (
                  <RegisterCardList
                    rows={workerRows}
                    windowKey={companyId}
                    list={JOB_WORKERS_LIST}
                    label="Job workers"
                    estimate={88}
                    render={renderWorkerCard}
                  />
                ) : (
                  <RegisterTableList
                    rows={workerRows}
                    windowKey={companyId}
                    list={JOB_WORKERS_LIST}
                    label="Job workers"
                    kind="workers"
                    head={WORKERS_HEAD}
                    render={renderWorker}
                  />
                )}
              </RegisterCard>
            ) : effectiveTab === "rejected" ? (
              <RejectedListSection
                canEdit={canEdit}
                rejects={filteredRejects}
                hasSearch={Boolean(debouncedSearch)}
                onClearSearch={() => setSearch("")}
                loading={activeLoading}
                error={activeError ? errorText : null}
                retrying={rejectsQuery.isFetching}
                onRetry={() => void rejectsQuery.refetch()}
                selectedIds={selectedRejectIds}
                onToggle={toggleRejectSelection}
                onSendRedye={handleSendRedye}
                onRemove={setRemoveRejectItem}
              />
            ) : (
              <RegisterCard>
                {activeError ? (
                  <RegisterError
                    message={errorText}
                    busy={lotsQuery.isFetching}
                    onRetry={() => void lotsQuery.refetch()}
                  />
                ) : lotsQuery.isPending ? (
                  <RegisterRowsSkeleton
                    kind={jobWorkSkeletonKind(lotsState, canEdit)}
                    list={jobWorkListKey(lotsState)}
                    label="Loading job work lots…"
                  />
                ) : lots.length === 0 &&
                  (debouncedSearch || unassignedOnly || days) ? (
                  <RegisterNoMatches
                    onClear={() => {
                      setSearch("");
                      setOrderFilter("all");
                      setRange("all");
                    }}
                  />
                ) : lots.length === 0 ? (
                  <RegisterEmpty
                    icon={Factory}
                    title={
                      showingWorkerLots
                        ? `Nothing with ${selectedWorkerName}`
                        : lotsState === "returned"
                          ? "Nothing returned yet"
                          : "Nothing with job workers"
                    }
                  />
                ) : phone ? (
                  <RegisterCardList
                    rows={lots}
                    windowKey={windowKey}
                    list={jobWorkListKey(lotsState)}
                    estimate={148}
                    render={renderLotCard}
                    footer={endFooter}
                  />
                ) : (
                  <RegisterTableList
                    rows={lots}
                    windowKey={windowKey}
                    list={jobWorkListKey(lotsState)}
                    label="Job work lots"
                    kind={jobWorkSkeletonKind(lotsState, canEdit)}
                    head={lotsHead}
                    render={renderLot}
                    footer={endFooter}
                  />
                )}
              </RegisterCard>
            )}
          </section>
        )}

        {oneTapReturn.sheet}
        {companyId && returnSheetLotIds && (
          <LazyReturnSheet
            companyId={companyId}
            lotIds={returnSheetLotIds}
            onClose={() => setReturnSheetLotIds(null)}
            onReturned={() => {
              clearSelection();
              const [lotId] = returnSheetLotIds;
              if (lotId && returnSheetLotIds.length === 1)
                recoverRowFocus(lotId);
            }}
          />
        )}
        {companyId && assignLot && (
          <LazyAssignLotDialog
            companyId={companyId}
            lot={assignLot}
            onClose={() => setAssignLot(null)}
          />
        )}
        {companyId && removeRejectItem && (
          <RemoveRejectsDialog
            companyId={companyId}
            item={removeRejectItem}
            onClose={() => setRemoveRejectItem(null)}
          />
        )}
      </PageLayout>
    </WorkLayerStack>
  );
}
