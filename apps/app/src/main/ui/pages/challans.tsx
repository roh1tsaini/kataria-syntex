import { useLiveSearchParams } from "@/ui/hooks/use-live-search-params";
import { useIdlePreload } from "@/ui/hooks/use-idle-preload";
import { CHALLAN_NOUN } from "@/ui/lib/register-nouns";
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
import { Link, useNavigate } from "react-router-dom";
import {
  Building2,
  FileSpreadsheet,
  Plus,
  Printer,
  Settings,
  Trash,
} from "lucide-react";
import {
  financialYearDisplay,
  financialYearLabel,
} from "@kataria-syntex/shared/print-format";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import {
  CHALLAN_SERIES,
  type ChallanSortKey,
  type ChallanType,
} from "@kataria-syntex/shared/challan-core";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import {
  deleteChallanDraft,
  deleteOperationEntry,
  readOperationRecord,
} from "@kataria-syntex/app-core/operation-registers";
import {
  registerPeriodActive,
  registerPeriodBounds,
  type RegisterSort,
} from "@kataria-syntex/app-core/registers";
import { fmtCount, fmtInt } from "@kataria-syntex/shared/format";
import { lazyRoute } from "@/lib/lazy-route";

const loadChallanSeriesPage = () =>
  import("@/ui/components/challan-series-page").then((module) => ({
    default: module.ChallanSeriesPage,
  }));
const ChallanSeriesPage = lazyRoute(loadChallanSeriesPage);
// The series page opens from the header menu, so the chunk warms on the
// menu trigger's hover instead of the tap that opens it.
const prefetchChallanSeriesPage = () => {
  void ChallanSeriesPage.preload().catch(() => {});
};

type RegisterPeriod = Parameters<typeof registerPeriodBounds>[0];
import {
  forgetChallanDraft,
  invalidateOperations,
  useChallanDraft,
  useChallanDrafts,
  useOperationRegister,
} from "@/lib/operation-queries";
import { invalidateFlowQueries } from "@/lib/job-work-flow-queries";
import {
  registerLotSummary,
  reopenWarningText,
} from "@/ui/components/challan-delivery-groups";
import { OperationRecordPage } from "@/ui/components/operation-record-page";
import {
  ChallanSeriesWindowSkeleton,
  WorkLayerSkeleton,
} from "@/ui/components/work-layer-skeleton";

const JobWorkForm = lazyRoute(() =>
  import("@/ui/components/job-lots/job-work-form").then((module) => ({
    default: module.JobWorkForm,
  })),
);
const ChallanForm = lazyRoute(() =>
  import("@/ui/components/challan-form").then((module) => ({
    default: module.ChallanForm,
  })),
);
const ChallanDetailsPage = lazyRoute(() =>
  import("@/ui/components/challan-details").then((module) => ({
    default: module.ChallanDetailsPage,
  })),
);
const preloadChallanDetails = () => {
  void ChallanDetailsPage.preload().catch(() => {});
};
const preloadChallanForm = () => {
  void ChallanForm.preload().catch(() => {});
};
const PAGE_LAYERS = [ChallanForm, ChallanDetailsPage, JobWorkForm];
import { useConfirm } from "@/ui/components/confirm-dialog";
import { Button } from "@/ui/components/ui/button";
import { RegisterRowsSkeleton } from "@/ui/components/register-loading";
import { LoadErrorNotice } from "@/ui/components/ui/load-error-notice";
import { useMasters } from "@/store/masters";
import type { ChallanDraft } from "@/store/draft-workspaces";
import { CHALLAN_TYPE_ITEMS } from "@/lib/challan-type-items";
import type { ChallanDraftRecord } from "@kataria-syntex/shared/challan";
import { MetricStrip } from "@/ui/components/metric-strip";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import {
  CountPill,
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
import { MoreMenu } from "@/ui/components/more-menu";
import { toast } from "@/ui/components/toast";
import { PagePrimaryAction } from "@/ui/components/page-primary-action";
import { useAccess, useIsManager } from "@/ui/hooks/use-access";
import { LazyLoadBoundary } from "@/ui/components/ui/lazy-boundary";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { WorkPage } from "@/ui/components/work-page";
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

type ChallanLayer =
  | { kind: "new" }
  | { kind: "series" }
  | { kind: "view" | "edit" | "draft"; id: string };

const challanLayers = createWorkLayers<ChallanLayer>(
  (part) => {
    if (part === "new") return { kind: "new" };
    if (part === "series") return { kind: "series" };
    const match = /^(view|edit|draft):(.+)$/.exec(part);
    if (!match || !isWorkLayerId(match[2])) return null;
    const [, kind, id] = match;
    if (kind !== "view" && kind !== "edit" && kind !== "draft") return null;
    return { kind, id };
  },
  (layer) =>
    layer.kind === "new" || layer.kind === "series"
      ? layer.kind
      : `${layer.kind}:${layer.id}`,
);

function draftTitle(draft: ChallanDraftRecord): string {
  if (draft.challanType === "job_work")
    return draft.jobWorkerName || "Job Work Challan draft";
  if (draft.challanType === "custom")
    return draft.customHeading || draft.partyName || "Custom challan draft";
  return draft.partyName || "Delivery challan draft";
}

function draftTypeLabel(draft: ChallanDraftRecord): string {
  if (draft.challanType === "job_work") return "Job Work Challan";
  if (draft.challanType === "custom") return "Custom challan";
  return "Delivery challan";
}

function ChallanLoadError({
  title,
  width,
  onBack,
}: {
  title: string;
  width: "compact" | "wide";
  onBack: () => void;
}) {
  return (
    <WorkPage id="challan-error" width={width} title={title} onBack={onBack}>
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

function ChallanDraftLayer({
  companyId,
  id,
  onBack,
  onSaved,
  onPrintSaved,
}: {
  companyId: string;
  id: string;
  onBack: () => void;
  onSaved: () => void;
  onPrintSaved: (id: string) => void;
}) {
  const query = useChallanDraft(companyId, id);
  if (query.isPending) {
    return (
      <WorkLayerSkeleton
        width="wide"
        hasDescription
        title="Edit challan draft"
        onBack={onBack}
      />
    );
  }
  if (query.isError) {
    return (
      <WorkPage
        id="challan-draft"
        width="compact"
        title="Draft"
        onBack={onBack}
      >
        <ScreenNotice tone="error">
          This draft could not be loaded. It may have been deleted.
        </ScreenNotice>
      </WorkPage>
    );
  }
  const draft = query.data.draft;
  if (draft.challanType === "job_work") {
    return (
      <LazyLoadBoundary
        fallback={
          <ChallanLoadError
            title="Edit Job Work Challan draft"
            width="wide"
            onBack={onBack}
          />
        }
      >
        <Suspense
          fallback={
            <WorkLayerSkeleton
              width="wide"
              hasDescription
              title="Edit Job Work Challan draft"
              onBack={onBack}
            />
          }
        >
          <JobWorkForm
            companyId={companyId}
            draft={draft}
            onBack={onBack}
            onSaved={() => onSaved()}
          />
        </Suspense>
      </LazyLoadBoundary>
    );
  }
  return (
    <LazyLoadBoundary
      fallback={
        <ChallanLoadError
          title="Edit challan draft"
          width="wide"
          onBack={onBack}
        />
      }
    >
      <Suspense
        fallback={
          <WorkLayerSkeleton
            width="wide"
            hasDescription
            title="Edit challan draft"
            onBack={onBack}
          />
        }
      >
        <ChallanForm
          companyId={companyId}
          initialDraft={null}
          draft={draft}
          onBack={onBack}
          onSaved={onSaved}
          onPrintSaved={onPrintSaved}
        />
      </Suspense>
    </LazyLoadBoundary>
  );
}

function challanTypeTitle(entry: ChallanDraft): string {
  if (entry.challanType === "custom" && entry.customHeading) {
    return `${entry.customHeading} (${CHALLAN_SERIES.custom})`;
  }
  return (
    CHALLAN_TYPE_ITEMS.find((item) => item.value === entry.challanType)
      ?.label ?? "Challan"
  );
}

type ChallanFilters = {
  period: RegisterPeriod;
  challanType: "" | ChallanType;
};

const EMPTY_FILTERS: ChallanFilters = {
  period: "all",
  challanType: "",
};

const DEFAULT_SORT: RegisterSort<ChallanSortKey> = {
  key: "date",
  direction: "desc",
};

const SORT_OPTIONS: RegisterSortOption<ChallanSortKey>[] = [
  { label: "Date: newest first", sort: DEFAULT_SORT },
  { label: "Date: oldest first", sort: { key: "date", direction: "asc" } },
  { label: "Challan no: A to Z", sort: { key: "challanNo", direction: "asc" } },
  {
    label: "Challan no: Z to A",
    sort: { key: "challanNo", direction: "desc" },
  },
  { label: "Party: A to Z", sort: { key: "partyName", direction: "asc" } },
  { label: "Party: Z to A", sort: { key: "partyName", direction: "desc" } },
  { label: "Net kg: high to low", sort: { key: "netKg", direction: "desc" } },
  { label: "Net kg: low to high", sort: { key: "netKg", direction: "asc" } },
];

/** Every type the form can create, plus "all": one immutable list, because the
 *  filter sheet re-maps its rows whenever the array identity changes. */
const CHALLAN_TYPE_OPTIONS: readonly {
  value: ChallanFilters["challanType"];
  label: string;
}[] = [
  { value: "", label: "All types" },
  ...CHALLAN_TYPE_ITEMS.map((item) => ({
    value: item.value,
    label: item.label,
  })),
];

/** Owns the phone card virtualizer so scrolling never re-renders ChallansPage chrome. */
const ChallanCardList = memo(function ChallanCardList({
  records,
  windowKey,
  actionsFor,
  onOpen,
  footer,
}: {
  records: readonly ChallanDraft[];
  windowKey: string;
  actionsFor: (row: ChallanDraft) => readonly RegisterAction[];
  onOpen: (row: ChallanDraft) => void;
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
                      {row.totalRows}
                      {"\u00a0"}
                      {row.totalRows === 1 ? "row" : "rows"}
                    </p>
                  </div>
                }
              >
                <button
                  type="button"
                  className="receipt-title text-left"
                  aria-label={`Details for ${row.challanNo}`}
                  onPointerEnter={preloadChallanDetails}
                  onFocus={preloadChallanDetails}
                  onClick={() => onOpen(row)}
                >
                  <span className="record-id">{row.challanNo}</span> ·{" "}
                  {row.partyName}
                </button>
              </RegisterCardHeader>
              <RegisterCardFacts
                facts={[
                  fmtDay(row.date),
                  financialYearDisplay(
                    row.financialYear || financialYearLabel(row.date),
                  ),
                  challanTypeTitle(row),
                  registerLotSummary(row.rows) || null,
                  row.totalCones > 0
                    ? fmtCount(row.totalCones, "cone", "cones")
                    : null,
                ]}
              />
              <RegisterCardActions>
                <RegisterActions
                  record={row.challanNo}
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

/** Owns the wide table virtualizer so scrolling never re-renders ChallansPage chrome. */
const ChallanTableList = memo(function ChallanTableList({
  records,
  windowKey,
  sort,
  onSortChange,
  actionsFor,
  onOpen,
  footer,
}: {
  records: readonly ChallanDraft[];
  windowKey: string;
  sort: RegisterSort<ChallanSortKey>;
  onSortChange: (next: RegisterSort<ChallanSortKey>) => void;
  actionsFor: (row: ChallanDraft) => readonly RegisterAction[];
  onOpen: (row: ChallanDraft) => void;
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
      label="Challan records"
      criteriaKey={windowKey}
      footer={footer}
    >
      <table className="data-table">
        <thead>
          <tr>
            <SortableHeading
              column="challanNo"
              sort={sort}
              onSortChange={onSortChange}
            >
              Challan / Party
            </SortableHeading>
            <SortableHeading
              column="date"
              sort={sort}
              onSortChange={onSortChange}
            >
              Type / Date
            </SortableHeading>
            <th scope="col">Items / Counts</th>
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
            colSpan={5}
            renderRow={(virtualRow) => {
              const row = records[virtualRow.index];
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
                        aria-label={`Details for ${row.challanNo}`}
                        onPointerEnter={preloadChallanDetails}
                        onFocus={preloadChallanDetails}
                        onClick={() => onOpen(row)}
                      >
                        <span className="record-id">{row.challanNo}</span> ·{" "}
                        {row.partyName}
                      </button>
                      {row.deliveryLocationLabel && (
                        <div className="table-secondary">
                          {row.deliveryLocationLabel.split(/\r?\n/)[0]}
                        </div>
                      )}
                    </div>
                  </td>
                  <td>
                    <div>{challanTypeTitle(row)}</div>
                    <RegisterCardFacts
                      facts={[
                        fmtDay(row.date),
                        financialYearDisplay(
                          row.financialYear || financialYearLabel(row.date),
                        ),
                      ]}
                    />
                  </td>
                  <td className="tabular-nums">
                    {row.totalRows}
                    {"\u00a0"}
                    {row.totalRows === 1 ? "box" : "boxes"}
                    {(registerLotSummary(row.rows) ||
                      row.totalBags > 0 ||
                      row.totalCones > 0) && (
                      <RegisterCardFacts
                        facts={[
                          registerLotSummary(row.rows) || null,
                          row.totalBags > 0
                            ? fmtCount(row.totalBags, "bag", "bags")
                            : null,
                          row.totalCones > 0
                            ? fmtCount(row.totalCones, "cone", "cones")
                            : null,
                        ]}
                      />
                    )}
                  </td>
                  <td className="text-right font-semibold tabular-nums text-foreground">
                    {fmtKg(row.totalNetKg)}
                    <div className="table-secondary font-normal">
                      Gross {fmtKg(row.totalGrossKg)} · Tare{" "}
                      {fmtKg(row.totalLessKg)}
                    </div>
                  </td>
                  <td className="register-col-actions" data-actions="">
                    <div className="register-row-actions">
                      <RegisterActions
                        record={row.challanNo}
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

export function ChallansPage() {
  useIdlePreload(PAGE_LAYERS);
  const companyId = useMasters((state) => state.activeCompanyId);
  const companiesLoaded = useMasters((state) => state.companiesLoaded);
  const noCompany = companiesLoaded && !companyId;
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<ChallanFilters>(EMPTY_FILTERS);
  const [sort, setSort] = useState<RegisterSort<ChallanSortKey>>(DEFAULT_SORT);
  const deferredSearch = useDebouncedValue(search);
  const periodBounds = useMemo(
    () => registerPeriodBounds(filters.period),
    [filters.period],
  );
  const criteria = useMemo(
    () => ({
      q: deferredSearch.trim().slice(0, 1000) || undefined,
      first: periodBounds?.first,
      last: periodBounds?.last,
      challanType: filters.challanType || undefined,
      sort: sort.key,
      direction: sort.direction,
    }),
    [
      deferredSearch,
      periodBounds?.first,
      periodBounds?.last,
      filters.challanType,
      sort.key,
      sort.direction,
    ],
  );

  const recordsQuery = useOperationRegister("challan", companyId, criteria);
  const draftsQuery = useChallanDrafts(companyId);
  const access = useAccess("challans");
  const { edit: jobWorkEdit, remove: jobWorkRemove } = useAccess("job_work");
  const manager = useIsManager();
  // A draft opens in its form, so it shows only to someone who may save it.
  const drafts = (draftsQuery.data?.drafts ?? []).filter((draft) =>
    draft.challanType === "job_work" ? jobWorkEdit : access.edit,
  );
  const canDeleteDraft = (draft: ChallanDraftRecord) =>
    draft.challanType === "job_work" ? jobWorkRemove : access.remove;
  const { confirm, dialog } = useConfirm();
  const phone = useFormFactor();
  const wide = useWideLayout();
  const [params, setParams] = useLiveSearchParams();
  const navigate = useNavigate();
  const layers = useMemo(
    () => challanLayers.parse(params.get(WORK_LAYER_PARAM)),
    [params],
  );
  const { appendLayer, closeLayers } = useWorkLayers(challanLayers, setParams);
  const rootRef = useRef<HTMLDivElement>(null);
  useWorkLayerMemory(rootRef, layers.length);
  // Wide Challan series is a dialog over the register, so the page behind
  // stays painted and only stops answering pointers and keys.
  const seriesOverlay =
    wide && layers.length === 1 && layers[0].kind === "series";

  // A deep `?record` link opens the record's page as the top work layer.
  useEffect(() => {
    const record = params.get("record");
    if (!record || !isWorkLayerId(record)) return;
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("record");
        const stack = challanLayers.parse(next.get(WORK_LAYER_PARAM));
        if (
          stack.some(
            (layer) =>
              layer.kind !== "new" &&
              layer.kind !== "series" &&
              layer.id === record,
          )
        )
          return next;
        return challanLayers.withLayers(next, [
          ...stack,
          { kind: "view", id: record },
        ]);
      },
      { replace: true },
    );
  }, [params, setParams]);

  // The new-entry form is lazy and captures its link prefill on mount; keep
  // the row ids for it and drop them from the address so a later New challan
  // starts clean. Remember when we arrived from another page so saving can
  // return straight back to it.
  const [newPrefillRowIds, setNewPrefillRowIds] = useState<string[] | null>(
    null,
  );
  const [returnToCaller, setReturnToCaller] = useState(false);
  useEffect(() => {
    if (!params.has("rows")) return;
    if (!layers.some((layer) => layer.kind === "new")) return;
    const raw = params.get("rows") ?? "";
    const parsedIds = [
      ...new Set(
        raw
          .split(",")
          .map((part) => {
            try {
              return decodeURIComponent(part).trim();
            } catch {
              return part.trim();
            }
          })
          .filter(Boolean),
      ),
    ];
    if (parsedIds.length) {
      setNewPrefillRowIds(parsedIds);
      const historyIdx = (window.history.state as { idx?: number } | null)?.idx;
      setReturnToCaller(typeof historyIdx === "number" && historyIdx > 0);
    }
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("rows");
        return next;
      },
      { replace: true },
    );
  }, [layers, params, setParams]);

  useEffect(() => {
    if (layers.some((layer) => layer.kind === "new")) return;
    setNewPrefillRowIds(null);
    setReturnToCaller(false);
  }, [layers]);

  const resetCompanyRef = useRef(companyId);
  useEffect(() => {
    const previous = resetCompanyRef.current;
    if (previous === companyId) return;
    resetCompanyRef.current = companyId;
    if (!previous) return;
    setSearch("");
    setFilters(EMPTY_FILTERS);
    setSort(DEFAULT_SORT);
  }, [companyId]);

  const pages = useMemo(
    () => recordsQuery.data?.pages ?? [],
    [recordsQuery.data?.pages],
  );
  const firstPage = pages[0];
  const records = useMemo(() => pages.flatMap((page) => page.records), [pages]);
  const summary = firstPage?.summary;
  const totalSaved = summary?.total ?? 0;
  const matchingCount = summary?.count ?? 0;

  const activeFilters = [
    ...(filters.challanType
      ? [
          {
            key: "challanType",
            label: `Type: ${
              CHALLAN_TYPE_ITEMS.find(
                (item) => item.value === filters.challanType,
              )?.label ?? filters.challanType
            }`,
            onRemove: () =>
              setFilters((current) => ({ ...current, challanType: "" })),
          },
        ]
      : []),
    ...(registerPeriodActive(filters.period)
      ? [
          {
            key: "period",
            label: `Date: ${registerPeriodLabel(filters.period)}`,
            onRemove: () =>
              setFilters((current) => ({ ...current, period: "all" })),
          },
        ]
      : []),
  ];

  const clearAll = () => {
    setSearch("");
    setFilters(EMPTY_FILTERS);
  };

  const sentinelRef = useRef<HTMLDivElement>(null);
  const registerSectionRef = useRef<HTMLElement>(null);
  const { recoverRowFocus } = useRowFocusRecovery(records, registerSectionRef, {
    paused: layers.length > 0,
  });
  const serverEnd = (
    <RegisterServerEnd
      sentinelRef={sentinelRef}
      active={Boolean(
        recordsQuery.hasNextPage &&
        !recordsQuery.isPlaceholderData &&
        layers.length === 0,
      )}
      loading={recordsQuery.isFetchingNextPage}
      error={recordsQuery.isFetchNextPageError ? recordsQuery.error : null}
      load={recordsQuery.fetchNextPage}
      shown={records.length}
      total={matchingCount}
    />
  );
  const windowKey = useMemo(
    () => JSON.stringify([companyId, criteria]),
    [companyId, criteria],
  );
  const openRow = useCallback(
    (row: ChallanDraft) => appendLayer({ kind: "view", id: row.id }),
    [appendLayer],
  );

  // Print code loads on first use, keeping it out of the register chunk.
  const printChallan = (row: ChallanDraft, triplicate: boolean) => {
    void import("@/lib/operation-print")
      .then(({ printChallanRecord }) => printChallanRecord(row, { triplicate }))
      .catch((error: unknown) =>
        toast.error("Could not print the challan", {
          description: friendlyError(error),
        }),
      );
  };
  /** Print the challan a save just confirmed, before the register lists it. */
  const printSavedChallan = (id: string) => {
    if (!companyId) return;
    void readOperationRecord("challan", companyId, id)
      .then(({ record }) => printChallan(record, false))
      .catch((error: unknown) =>
        toast.error("Could not print the challan", {
          description: friendlyError(error),
        }),
      );
  };
  const [reportPrinting, setReportPrinting] = useState(false);
  const printReport = () => {
    if (!companyId || reportPrinting) return;
    setReportPrinting(true);
    void import("@/lib/operation-print")
      .then(({ printSalesChallanReport }) =>
        printSalesChallanReport({
          company: companyId,
          q: criteria.q,
          first: criteria.first,
          last: criteria.last,
        }),
      )
      .catch((error: unknown) =>
        toast.error("Could not print the sales report", {
          description: friendlyError(error),
        }),
      )
      .finally(() => setReportPrinting(false));
  };

  // Deletion is asked for here so the register row and the detail page share
  // one confirmation, one toast and one focus restore.
  const deleteChallan = (row: ChallanDraft) => {
    if (!companyId) return;
    const finishedCount = row.finishLineIds?.length ?? 0;
    void confirm({
      title: "Delete this challan entry?",
      description:
        finishedCount > 0
          ? reopenWarningText(finishedCount, "delete")
          : "The entry moves to the Recycle bin.",
      confirmLabel: "Delete",
      destructive: true,
      onConfirm: async () => {
        try {
          await deleteOperationEntry(
            "challan",
            companyId,
            row.id,
            row.revision,
          );
          recoverRowFocus(row.id);
          void invalidateOperations(companyId).catch(() => undefined);
          void invalidateFlowQueries(companyId).catch(() => undefined);
          toast.success("Moved to the Recycle bin");
          // A deleted record never reads back, so the register takes over
          // whether the delete came from a row or from the record's page.
          closeLayers(0);
        } catch (error) {
          toast.error("Could not delete the entry", {
            description: friendlyError(error),
          });
          throw error;
        }
      },
    });
  };

  const openDraft = (draft: ChallanDraftRecord) =>
    appendLayer({ kind: "draft", id: draft.id });

  const deleteDraft = (draft: ChallanDraftRecord) => {
    if (!companyId) return;
    void confirm({
      title: "Delete this draft?",
      description:
        "This removes the draft permanently. It is not moved to the Recycle bin.",
      confirmLabel: "Delete",
      destructive: true,
      onConfirm: async () => {
        try {
          await deleteChallanDraft(companyId, draft.id);
          forgetChallanDraft(companyId, draft.id);
          void invalidateOperations(companyId).catch(() => undefined);
          toast.success("Draft deleted");
        } catch (error) {
          toast.error("Could not delete the draft", {
            description: friendlyError(error),
          });
          throw error;
        }
      },
    });
  };

  const actionsFor = (row: ChallanDraft): RegisterAction[] => [
    {
      label: "Print",
      name: "Print " + row.challanNo,
      icon: Printer,
      title: "Print Original and Duplicate",
      onSelect: () => printChallan(row, false),
    },
    {
      label: "Print 3 copies",
      name: "Print 3 copies of " + row.challanNo,
      icon: Printer,
      title: "Print Original, Duplicate and Triplicate",
      onSelect: () => printChallan(row, true),
    },
    ...(companyId && access.remove
      ? [
          {
            label: "Delete",
            name: "Delete " + row.challanNo,
            icon: Trash,
            destructive: true,
            onSelect: () => deleteChallan(row),
          },
        ]
      : []),
  ];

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
            title="Challans"
            action={
              <>
                <MoreMenu
                  label="More challan actions"
                  onPreload={prefetchChallanSeriesPage}
                  items={[
                    ...(access.edit
                      ? [
                          {
                            id: "series-settings",
                            label: "Challan series",
                            icon: Settings,
                            disabled: !companyId,
                            onSelect: () => appendLayer({ kind: "series" }),
                          },
                        ]
                      : []),
                    {
                      id: "sales-report",
                      label: "Sales report",
                      icon: Printer,
                      disabled:
                        !companyId || totalSaved === 0 || reportPrinting,
                      onSelect: printReport,
                    },
                  ]}
                />
                {access.edit && (
                  <PagePrimaryAction
                    disabled={!companyId}
                    onClick={() => appendLayer({ kind: "new" })}
                    onPointerEnter={preloadChallanForm}
                    onFocus={preloadChallanForm}
                    icon={<Plus aria-hidden />}
                    label="New challan"
                  />
                )}
              </>
            }
          />

          <MetricStrip
            className="register-summary"
            label="Challan summary"
            filtered={Boolean(search.trim() || activeFilters.length)}
            pending={recordsQuery.isPlaceholderData}
            metrics={[
              {
                label: "Total net",
                value: companyId
                  ? summary
                    ? fmtKg(summary.totalNetKg)
                    : recordsQuery.isError
                      ? "-"
                      : undefined
                  : fmtKg(0),
                unit:
                  companyId && recordsQuery.isError && !summary
                    ? undefined
                    : "kg",
              },
              {
                label: "Total rows",
                value: companyId
                  ? summary
                    ? fmtInt(summary.totalRows)
                    : recordsQuery.isError
                      ? "-"
                      : undefined
                  : "0",
              },
            ]}
          />

          {companyId && (
            <>
              {(drafts.length > 0 ||
                ((access.edit || jobWorkEdit) &&
                  draftsQuery.isError &&
                  !recordsQuery.isError)) && (
                <section
                  className="register-section"
                  aria-labelledby="challan-drafts-title"
                >
                  <div className="register-heading">
                    <h2
                      id="challan-drafts-title"
                      className="page-section-title"
                    >
                      Drafts
                    </h2>
                    {draftsQuery.isError ? null : (
                      <CountPill>{fmtInt(drafts.length)}</CountPill>
                    )}
                  </div>
                  {draftsQuery.isError ? (
                    <LoadErrorNotice
                      message={friendlyError(
                        draftsQuery.error,
                        "Could not load drafts. Check your connection and try again.",
                      )}
                      busy={draftsQuery.isFetching}
                      onRetry={() => void draftsQuery.refetch()}
                    />
                  ) : (
                    <RegisterCard>
                      <ul className="draft-list">
                        {drafts.map((draft) => (
                          <li key={draft.id} className="draft-row">
                            <div className="register-record draft-row-text">
                              <button
                                type="button"
                                className="record-link draft-row-title text-left"
                                onClick={() => openDraft(draft)}
                              >
                                {draftTitle(draft)}
                              </button>
                              <p className="register-record-secondary">
                                {draftTypeLabel(draft)} ·{" "}
                                {draft.date ? fmtDay(draft.date) : "No date"} ·
                                Last saved{" "}
                                {fmtDay(draft.updatedAt.slice(0, 10))}
                              </p>
                            </div>
                            <div className="draft-row-actions">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => openDraft(draft)}
                              >
                                Open
                              </Button>
                              {canDeleteDraft(draft) && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  aria-label={`Delete draft ${draftTitle(draft)}`}
                                  onClick={() => deleteDraft(draft)}
                                >
                                  <Trash aria-hidden />
                                </Button>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                    </RegisterCard>
                  )}
                </section>
              )}
            </>
          )}

          <section ref={registerSectionRef} className="register-section">
            <RegisterToolbar
              loading={recordsQuery.isPending && !recordsQuery.isError}
              srOnlyTitle
              title="Challans"
              count={
                companyId && summary
                  ? matchingCount
                  : recordsQuery.isError
                    ? 0
                    : undefined
              }
              total={
                companyId && summary
                  ? totalSaved
                  : recordsQuery.isError
                    ? 0
                    : undefined
              }
              search={search}
              onSearchChange={setSearch}
              searchLabel="Search challan entries"
              placeholder="Search challan no, party or lot"
              sort={sort}
              sortOptions={SORT_OPTIONS}
              onSortChange={setSort}
              filters={activeFilters}
              onClearFilters={() => setFilters(EMPTY_FILTERS)}
              onClearAll={clearAll}
              noun={CHALLAN_NOUN}
            >
              <RegisterFilterField
                label="Challan type"
                value={filters.challanType}
                options={CHALLAN_TYPE_OPTIONS}
                onChange={(value) =>
                  setFilters((current) => ({
                    ...current,
                    challanType:
                      value === "delivery" || value === "custom" ? value : "",
                  }))
                }
              />
              <RegisterPeriodFilterField
                label="Challan date"
                value={filters.period}
                onChange={(period) =>
                  setFilters((current) => ({ ...current, period }))
                }
              />
            </RegisterToolbar>

            <RegisterCard>
              {companyId && recordsQuery.isError ? (
                <div className="m-3 md:m-4">
                  <ScreenNotice
                    tone="error"
                    action={
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          void recordsQuery.refetch();
                          if (draftsQuery.isError) void draftsQuery.refetch();
                        }}
                      >
                        Try again
                      </Button>
                    }
                  >
                    Could not load the register. Check your connection and try
                    again.
                  </ScreenNotice>
                </div>
              ) : companyId && recordsQuery.isPending ? (
                <DelayedSkeleton
                  reserve={
                    <div className="register-loading-reserve" aria-hidden />
                  }
                >
                  <RegisterRowsSkeleton
                    kind="challan"
                    rows={3}
                    label="Loading challans…"
                  />
                </DelayedSkeleton>
              ) : !companyId || totalSaved === 0 ? (
                <Empty className="register-empty">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      {noCompany ? (
                        <Building2 aria-hidden />
                      ) : (
                        <FileSpreadsheet aria-hidden />
                      )}
                    </EmptyMedia>
                    <EmptyTitle>
                      {noCompany
                        ? "Add a company first"
                        : companyId
                          ? "No challans yet"
                          : "Choose a company first"}
                    </EmptyTitle>
                    {(!companyId || noCompany) && (
                      <EmptyDescription>
                        {noCompany
                          ? "Challan records and their numbers belong to one company."
                          : "Challan records and their numbers belong to one company. Choose it from the company switcher."}
                      </EmptyDescription>
                    )}
                  </EmptyHeader>
                  {noCompany && manager && (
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
              ) : records.length === 0 ? (
                <RegisterNoMatches onClear={clearAll} />
              ) : phone ? (
                <ChallanCardList
                  records={records}
                  windowKey={windowKey}
                  actionsFor={actionsFor}
                  onOpen={openRow}
                  footer={serverEnd}
                />
              ) : (
                <ChallanTableList
                  records={records}
                  windowKey={windowKey}
                  sort={sort}
                  onSortChange={setSort}
                  actionsFor={actionsFor}
                  onOpen={openRow}
                  footer={serverEnd}
                />
              )}
            </RegisterCard>
          </section>
        </PageLayout>
      </div>

      {layers.map((layer, index) => {
        const visible = index === layers.length - 1;
        const back = () => closeLayers(index);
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
                id="challan-missing"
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
                    initialSeries={CHALLAN_SERIES.delivery}
                    onBack={back}
                    onSaved={() => closeLayers(index)}
                  />
                </Suspense>
              </LazyLoadBoundary>
            ) : layer.kind === "view" ? (
              <OperationRecordPage
                kind="challan"
                company={companyId}
                id={layer.id}
                onBack={back}
                skeletonWidth="compact"
                skeletonHasDescription
              >
                {(record) => (
                  <LazyLoadBoundary
                    fallback={
                      <ChallanLoadError
                        title="Challan"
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
                      <ChallanDetailsPage
                        record={record}
                        typeTitle={challanTypeTitle(record)}
                        onBack={back}
                        onEdit={() =>
                          appendLayer({ kind: "edit", id: record.id })
                        }
                        onPrint={() => printChallan(record, false)}
                        onPrintTriplicate={() => printChallan(record, true)}
                        onDelete={deleteChallan}
                      />
                    </Suspense>
                  </LazyLoadBoundary>
                )}
              </OperationRecordPage>
            ) : layer.kind === "edit" ? (
              <OperationRecordPage
                kind="challan"
                company={companyId}
                id={layer.id}
                onBack={back}
                skeletonActionLabel="Save changes"
              >
                {(record) => (
                  <LazyLoadBoundary
                    fallback={
                      <ChallanLoadError
                        title="Challan"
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
                      <ChallanForm
                        companyId={companyId}
                        initialDraft={record}
                        onBack={back}
                        onSaved={() => closeLayers(index)}
                        onPrintSaved={printSavedChallan}
                      />
                    </Suspense>
                  </LazyLoadBoundary>
                )}
              </OperationRecordPage>
            ) : layer.kind === "draft" ? (
              <ChallanDraftLayer
                companyId={companyId}
                id={layer.id}
                onBack={back}
                onSaved={() => closeLayers(index)}
                onPrintSaved={printSavedChallan}
              />
            ) : (
              <LazyLoadBoundary
                fallback={
                  <ChallanLoadError
                    title="New challan"
                    width="wide"
                    onBack={back}
                  />
                }
              >
                <Suspense
                  fallback={
                    <WorkLayerSkeleton
                      width="wide"
                      title="New challan"
                      actionLabel="Save challan"
                      onBack={back}
                    />
                  }
                >
                  <ChallanForm
                    companyId={companyId}
                    initialDraft={null}
                    prefillRowIds={
                      newPrefillRowIds ??
                      (params.get("rows")
                        ? params
                            .get("rows")
                            ?.split(",")
                            .map((part) => part.trim())
                            .filter(Boolean)
                        : null)
                    }
                    onBack={back}
                    onSaved={() => {
                      if (returnToCaller) navigate(-1);
                      else closeLayers(index);
                    }}
                    onPrintSaved={printSavedChallan}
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
