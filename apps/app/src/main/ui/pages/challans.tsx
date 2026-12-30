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
  ReceiptText,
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
  CHALLAN_TYPE_LABELS,
  type ChallanSortKey,
} from "@kataria-syntex/shared/challan-core";
import { NO_CHALLAN_LABEL } from "@kataria-syntex/shared/flow-core";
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

type RegisterPeriod = Parameters<typeof registerPeriodBounds>[0];
import {
  forgetChallanDraft,
  invalidateOperations,
  useChallanDraft,
  useChallanDrafts,
  useChallanRegister,
} from "@/lib/operation-queries";
import { invalidateFlowQueries } from "@/lib/job-work-flow-queries";
import {
  registerLotSummary,
  reopenWarningText,
} from "@/ui/components/challan-delivery-groups";
import { OperationRecordPage } from "@/ui/components/operation-record-page";
import {
  ChallanDetailsSkeleton,
  ChallanTypeFormSkeleton,
  ChallanTypesSkeleton,
  FormLayerSkeleton,
} from "@/ui/components/work-layer-skeleton";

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
import {
  ChallanDraftsSkeleton,
  DRAFTS_LIST,
} from "@/ui/components/flow-skeletons";
import { loadingRows, rememberLoadedRows } from "@/ui/lib/loaded-shape";
import {
  RegisterColumns,
  RegisterRowsSkeleton,
  registerTableStyle,
} from "@/ui/components/register-loading";
import { LoadErrorNotice } from "@/ui/components/ui/load-error-notice";
import { useMasters } from "@/store/masters";
import { challanRow, type ChallanRow } from "@/lib/challan-row";
import { useChallanTypes, workFormForChallanType } from "@/lib/challan-types";
import type {
  ChallanDraftRecord,
  ChallanRecord,
} from "@kataria-syntex/shared/challan";
import { deleteJobWorkRecord } from "@kataria-syntex/app-core/job-work-flow";
import {
  ChallanForm,
  ChallanTypeForm,
  ChallanTypesPage,
  EditChallanTypePage,
  NewChallan,
} from "@/ui/components/new-challan";
import {
  JobWorkEditLayer,
  JobWorkForm,
  JobWorkViewLayer,
  type JobWorkEditSeed,
} from "@/ui/components/job-lots/job-work-layers";
import {
  readChallanHandoff,
  withoutChallanHandoff,
  type ChallanHandoff,
} from "@/ui/lib/challan-handoff";
import { todayIso } from "@/ui/components/ui/date-field";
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
import { WorkLayerStack } from "@/ui/components/work-layer-stack";
import { WorkPage } from "@/ui/components/work-page";
import { useRestartState } from "@/ui/hooks/use-restart-state";
import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useRowFocusRecovery } from "@/ui/hooks/use-row-focus-recovery";
import {
  WORK_LAYER_PARAM,
  createWorkLayers,
  isWorkLayerId,
  useWorkLayers,
} from "@/ui/lib/work-layers";

type RecordLayer = "view" | "edit" | "job" | "job-edit" | "draft" | "type";
type ChallanLayer =
  { kind: "new" | "types" | "type-new" } | { kind: RecordLayer; id: string };

const RECORD_LAYER = /^(view|edit|job|job-edit|draft|type):(.+)$/;

/** `view` and `edit` open a challan; `job` and `job-edit` a job work one. */
const challanLayers = createWorkLayers<ChallanLayer>(
  (part) => {
    if (part === "new" || part === "types" || part === "type-new")
      return { kind: part };
    const match = RECORD_LAYER.exec(part);
    if (!match || !isWorkLayerId(match[2])) return null;
    return { kind: match[1] as RecordLayer, id: match[2] };
  },
  (layer) => ("id" in layer ? `${layer.kind}:${layer.id}` : layer.kind),
);

function draftTypeLabel(draft: ChallanDraftRecord): string {
  return draft.typeName || CHALLAN_TYPE_LABELS[draft.challanType];
}

function draftTitle(draft: ChallanDraftRecord): string {
  return (
    (draft.challanType === "job_work"
      ? draft.jobWorkerName
      : draft.partyName) || "Unnamed draft"
  );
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
  seed = null,
  onBack,
  onSaved,
  onPrintSaved,
}: {
  companyId: string;
  id: string;
  /** Full draft record already loaded by the drafts list, refreshed quietly. */
  seed?: ChallanDraftRecord | null;
  onBack: () => void;
  onSaved: () => void;
  onPrintSaved: (id: string) => void;
}) {
  const query = useChallanDraft(companyId, id);
  const draft = query.data?.draft ?? (!query.isError ? seed : null);
  const skeleton = (
    <FormLayerSkeleton
      form={workFormForChallanType(draft?.challanType)}
      noChallan={Boolean(
        draft?.challanType === "job_work" && !draft.makeChallan,
      )}
      title={
        draft?.challanType === "job_work"
          ? "Edit job work draft"
          : "Edit challan draft"
      }
      onBack={onBack}
    />
  );
  if (!draft) {
    if (!query.isError) return skeleton;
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
  if (draft.challanType === "job_work") {
    return (
      <LazyLoadBoundary
        fallback={
          <ChallanLoadError
            title="Edit job work draft"
            width="wide"
            onBack={onBack}
          />
        }
      >
        <Suspense fallback={skeleton}>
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
      <Suspense fallback={skeleton}>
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

type ChallanFilters = {
  period: RegisterPeriod;
  /** One of the firm's types, or blank for all. */
  typeId: string;
};

const EMPTY_FILTERS: ChallanFilters = {
  period: "all",
  typeId: "",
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

/** Owns the phone card virtualizer so scrolling never re-renders ChallansPage chrome. */
const ChallanCardList = memo(function ChallanCardList({
  records,
  windowKey,
  actionsFor,
  onOpen,
  footer,
}: {
  records: readonly ChallanRow[];
  windowKey: string;
  actionsFor: (row: ChallanRow) => readonly RegisterAction[];
  onOpen: (row: ChallanRow) => void;
  footer: ReactNode;
}) {
  const listRef = useRef<HTMLUListElement | null>(null);
  const cardsWindow = useRegisterWindow(records, listRef, 132, {
    enabled: true,
    anchorIsList: true,
    windowKey,
    list: "Challans",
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
                    {row.netKg === null ? (
                      <span className="receipt-weight-value">-</span>
                    ) : (
                      <span className="receipt-weight-value">
                        {fmtKg(row.netKg)}
                        <span className="receipt-weight-unit">kg</span>
                      </span>
                    )}
                    <p className="receipt-weight-stock">
                      {row.boxes}
                      {"\u00a0"}
                      {row.boxes === 1 ? "box" : "boxes"}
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
                  row.typeName,
                  registerLotSummary(row.lots) || null,
                  row.cones > 0 ? fmtCount(row.cones, "cone", "cones") : null,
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
  records: readonly ChallanRow[];
  windowKey: string;
  sort: RegisterSort<ChallanSortKey>;
  onSortChange: (next: RegisterSort<ChallanSortKey>) => void;
  actionsFor: (row: ChallanRow) => readonly RegisterAction[];
  onOpen: (row: ChallanRow) => void;
  footer: ReactNode;
}) {
  const listRef = useRef<HTMLTableSectionElement | null>(null);
  const tableWindow = useRegisterWindow(records, listRef, TABLE_ROW_ESTIMATE, {
    enabled: true,
    anchorIsList: true,
    windowKey,
    list: "Challans",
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
      <table className="data-table" style={registerTableStyle("challan")}>
        <RegisterColumns kind="challan" />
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
                      {row.address && (
                        <div className="table-secondary">{row.address}</div>
                      )}
                    </div>
                  </td>
                  <td>
                    <div>{row.typeName}</div>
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
                    {row.boxes}
                    {"\u00a0"}
                    {row.boxes === 1 ? "box" : "boxes"}
                    {(registerLotSummary(row.lots) ||
                      row.bags > 0 ||
                      row.cones > 0) && (
                      <RegisterCardFacts
                        facts={[
                          registerLotSummary(row.lots) || null,
                          row.bags > 0
                            ? fmtCount(row.bags, "bag", "bags")
                            : null,
                          row.cones > 0
                            ? fmtCount(row.cones, "cone", "cones")
                            : null,
                        ]}
                      />
                    )}
                  </td>
                  <td className="text-right font-semibold tabular-nums text-foreground">
                    {row.netKg === null ? "-" : fmtKg(row.netKg)}
                    <div className="table-secondary font-normal">
                      {row.netKg === null ? (
                        "Not weighed"
                      ) : (
                        <>
                          Gross {fmtKg(row.grossKg)} · Tare {fmtKg(row.tareKg)}
                        </>
                      )}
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
  const [search, setSearch] = useRestartState("/challans:search", "");
  const [filters, setFilters] = useRestartState<ChallanFilters>(
    "/challans:filters",
    EMPTY_FILTERS,
  );
  const [sort, setSort] = useRestartState<RegisterSort<ChallanSortKey>>(
    "/challans:sort",
    DEFAULT_SORT,
  );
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
      typeId: filters.typeId || undefined,
      sort: sort.key,
      direction: sort.direction,
    }),
    [
      deferredSearch,
      periodBounds?.first,
      periodBounds?.last,
      filters.typeId,
      sort.key,
      sort.direction,
    ],
  );

  const recordsQuery = useChallanRegister(companyId, criteria);
  const typesQuery = useChallanTypes(companyId, todayIso());
  const draftsQuery = useChallanDrafts(companyId);
  const access = useAccess("challans");
  const jobWork = useAccess("job_work");
  const canMake = access.edit || jobWork.edit;
  const manager = useIsManager();
  // A draft opens in its form, so it shows only to someone who may save it.
  const drafts = (draftsQuery.data?.drafts ?? []).filter((draft) =>
    draft.challanType === "job_work" ? jobWork.edit : access.edit,
  );
  const heldDrafts = canMake && draftsQuery.data ? drafts.length : undefined;
  useEffect(() => {
    if (heldDrafts !== undefined) rememberLoadedRows(DRAFTS_LIST, heldDrafts);
  }, [heldDrafts]);
  const { confirm, dialog } = useConfirm();
  const phone = useFormFactor();
  const [params, setParams] = useLiveSearchParams();
  const navigate = useNavigate();
  const recordParam = params.get("record");
  const layers = useMemo(() => {
    const stack = challanLayers.parse(params.get(WORK_LAYER_PARAM));
    if (
      recordParam &&
      isWorkLayerId(recordParam) &&
      !stack.some((layer) => "id" in layer && layer.id === recordParam)
    ) {
      return [...stack, { kind: "view" as const, id: recordParam }];
    }
    return stack;
  }, [params, recordParam]);
  const { appendLayer, closeLayers, replaceLayers } = useWorkLayers(
    challanLayers,
    setParams,
  );
  // Normalize a deep `?record` link to `?task=view:<id>` without changing
  // what the first frame already renders.
  useEffect(() => {
    if (!recordParam || !isWorkLayerId(recordParam)) return;
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("record");
        const stack = challanLayers.parse(next.get(WORK_LAYER_PARAM));
        if (stack.some((layer) => "id" in layer && layer.id === recordParam))
          return next;
        return challanLayers.withLayers(next, [
          ...stack,
          { kind: "view", id: recordParam },
        ]);
      },
      { replace: true },
    );
  }, [recordParam, setParams]);

  // A task started elsewhere names what the new challan is for. Capture it
  // during render so the form starts with it on the very first frame, then drop
  // it from the address so a later New challan starts clean.
  const creating = layers.some((layer) => layer.kind === "new");
  const arriving = creating ? readChallanHandoff(params) : null;
  const handoffKey = creating
    ? `${params.get("type") ?? ""}\0${params.get("rows") ?? ""}\0${params.get("redye") ?? ""}`
    : "";
  const [capturedHandoff, setCapturedHandoff] = useState<{
    key: string;
    handoff: ChallanHandoff;
    returnToCaller: boolean;
  } | null>(() => {
    const initial = challanLayers
      .parse(params.get(WORK_LAYER_PARAM))
      .some((layer) => layer.kind === "new")
      ? readChallanHandoff(params)
      : null;
    if (!initial) return null;
    const historyIdx =
      typeof window === "undefined"
        ? undefined
        : (window.history.state as { idx?: number } | null)?.idx;
    return {
      key: `${params.get("type") ?? ""}\0${params.get("rows") ?? ""}\0${params.get("redye") ?? ""}`,
      handoff: initial,
      returnToCaller: typeof historyIdx === "number" && historyIdx > 0,
    };
  });
  if (creating && arriving && capturedHandoff?.key !== handoffKey) {
    const historyIdx =
      typeof window === "undefined"
        ? undefined
        : (window.history.state as { idx?: number } | null)?.idx;
    setCapturedHandoff({
      key: handoffKey,
      handoff: arriving,
      returnToCaller: typeof historyIdx === "number" && historyIdx > 0,
    });
  }
  if (!creating && capturedHandoff !== null) {
    setCapturedHandoff(null);
  }
  const handoff = creating
    ? (arriving ?? capturedHandoff?.handoff ?? null)
    : null;
  const returnToCaller = creating
    ? (capturedHandoff?.returnToCaller ?? false)
    : false;
  const hasArriving = Boolean(arriving);
  useEffect(() => {
    if (!hasArriving) return;
    setParams(withoutChallanHandoff, { replace: true });
  }, [hasArriving, setParams]);
  const [editSeed, setEditSeed] = useState<JobWorkEditSeed | null>(null);

  const resetCompanyRef = useRef(companyId);
  useEffect(() => {
    const previous = resetCompanyRef.current;
    if (previous === companyId) return;
    resetCompanyRef.current = companyId;
    if (!previous) return;
    setSearch("");
    setFilters(EMPTY_FILTERS);
    setSort(DEFAULT_SORT);
  }, [companyId, setFilters, setSearch, setSort]);

  const pages = useMemo(
    () => recordsQuery.data?.pages ?? [],
    [recordsQuery.data?.pages],
  );
  const firstPage = pages[0];
  const records = useMemo(
    () => pages.flatMap((page) => page.records.map(challanRow)),
    [pages],
  );
  const summary = firstPage?.summary;
  const totalSaved = summary?.total ?? 0;
  const matchingCount = summary?.count ?? 0;
  // On a device that has never loaded drafts for this company, wait behind the
  // register's loading frame until both drafts and the first page settle so
  // Drafts cannot pop in and push the register down.
  const draftsKnown = loadingRows(DRAFTS_LIST, -1, 50) !== -1;
  const waitingForBoth =
    Boolean(companyId) &&
    canMake &&
    !draftsKnown &&
    (draftsQuery.isPending || recordsQuery.isPending);
  const showRegisterLoading =
    Boolean(companyId) &&
    ((recordsQuery.isPending && !recordsQuery.isError) || waitingForBoth);
  const showMetricValues = !waitingForBoth && Boolean(summary);
  const showDraftsError =
    Boolean(companyId) &&
    canMake &&
    draftsQuery.isError &&
    !recordsQuery.isError &&
    !waitingForBoth;

  const typeOptions = useMemo(
    () => [
      { value: "", label: "All types" },
      ...(typesQuery.data?.types ?? []).map((type) => ({
        value: type.id,
        label: type.name,
      })),
    ],
    [typesQuery.data],
  );
  const activeFilters = [
    ...(filters.typeId
      ? [
          {
            key: "typeId",
            label: `Type: ${
              typeOptions.find((item) => item.value === filters.typeId)
                ?.label ?? "Deleted type"
            }`,
            onRemove: () =>
              setFilters((current) => ({ ...current, typeId: "" })),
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
    (row: ChallanRow) =>
      appendLayer({
        kind: row.record.kind === "job_work" ? "job" : "view",
        id: row.id,
      }),
    [appendLayer],
  );

  // Print code loads on first use, keeping it out of the register chunk.
  const printChallan = (record: ChallanRow["record"], triplicate: boolean) => {
    void import("@/lib/operation-print")
      .then(({ printChallanRecord, printJobWorkRecord }) =>
        record.kind === "job_work"
          ? printJobWorkRecord(record, { triplicate })
          : printChallanRecord(record, { triplicate }),
      )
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
      .then(({ record }) => printChallan({ kind: "challan", ...record }, false))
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
  const deleteChallan = (row: ChallanRow["record"]) => {
    if (!companyId) return;
    const finishedCount = row.kind === "challan" ? row.finishLineIds.length : 0;
    void confirm({
      title: `Delete ${row.challanNo ?? "this challan"}?`,
      description:
        finishedCount > 0
          ? reopenWarningText(finishedCount, "delete")
          : row.kind === "job_work"
            ? "It moves to the Recycle bin. A challan whose yarn has come back, been re-dyed or been delivered cannot be deleted."
            : "It moves to the Recycle bin.",
      confirmLabel: "Delete",
      destructive: true,
      onConfirm: async () => {
        try {
          if (row.kind === "job_work")
            await deleteJobWorkRecord(companyId, row.id, row.revision);
          else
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
          toast.error("Could not delete the challan", {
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
      description: "It cannot be restored.",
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

  const actionsFor = (row: ChallanRow): RegisterAction[] => [
    {
      label: "Print",
      name: "Print " + row.challanNo,
      icon: Printer,
      title: "Print Original and Duplicate",
      onSelect: () => printChallan(row.record, false),
    },
    {
      label: "Print 3 copies",
      name: "Print 3 copies of " + row.challanNo,
      icon: Printer,
      title: "Print Original, Duplicate and Triplicate",
      onSelect: () => printChallan(row.record, true),
    },
    ...(companyId &&
    (row.record.kind === "job_work" ? jobWork.remove : access.remove)
      ? [
          {
            label: "Delete",
            name: "Delete " + row.challanNo,
            icon: Trash,
            destructive: true,
            onSelect: () => deleteChallan(row.record),
          },
        ]
      : []),
  ];

  return (
    <>
      {dialog}
      <WorkLayerStack
        layers={layers.map((layer, index) => {
          const back = () => closeLayers(index);
          const listedRecord =
            "id" in layer
              ? records.find((item) => item.id === layer.id)?.record
              : undefined;
          const listedChallan =
            listedRecord?.kind === "challan" ? listedRecord : undefined;
          const listedJobWork =
            listedRecord?.kind === "job_work" ? listedRecord : undefined;
          const challanViewSkeleton = (
            <ChallanDetailsSkeleton
              title={
                listedChallan
                  ? `${listedChallan.challanNo} · ${listedChallan.partyName}`
                  : undefined
              }
              custom={listedChallan?.challanType === "custom"}
              onBack={back}
            />
          );
          const challanEditSkeleton = (
            <FormLayerSkeleton
              form={workFormForChallanType(listedChallan?.challanType)}
              title={
                listedChallan
                  ? `Edit challan ${listedChallan.challanNo}`
                  : undefined
              }
              editing
              onBack={back}
            />
          );
          const lazy = (
            skeleton: ReactNode,
            title: string,
            page: ReactNode,
          ) => (
            <LazyLoadBoundary
              fallback={
                <ChallanLoadError title={title} width="compact" onBack={back} />
              }
            >
              <Suspense fallback={skeleton}>{page}</Suspense>
            </LazyLoadBoundary>
          );
          return {
            key: `${layer.kind}-${"id" in layer ? layer.id : index}`,
            content: (
              <>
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
                ) : layer.kind === "types" ? (
                  lazy(
                    <ChallanTypesSkeleton onBack={back} />,
                    "Challan types",
                    <ChallanTypesPage
                      companyId={companyId}
                      onBack={back}
                      onAdd={() => appendLayer({ kind: "type-new" })}
                      onOpen={(id) => appendLayer({ kind: "type", id })}
                    />,
                  )
                ) : layer.kind === "type-new" ? (
                  lazy(
                    <ChallanTypeFormSkeleton onBack={back} />,
                    "Add challan type",
                    <ChallanTypeForm
                      companyId={companyId}
                      onBack={back}
                      onSaved={back}
                    />,
                  )
                ) : layer.kind === "type" ? (
                  lazy(
                    <ChallanTypeFormSkeleton editing onBack={back} />,
                    "Challan type",
                    <EditChallanTypePage
                      companyId={companyId}
                      id={layer.id}
                      onBack={back}
                      onSaved={back}
                    />,
                  )
                ) : layer.kind === "job" ? (
                  <JobWorkViewLayer
                    companyId={companyId}
                    recordId={layer.id}
                    title={
                      listedJobWork
                        ? `${listedJobWork.makeChallan && listedJobWork.challanNo ? listedJobWork.challanNo : NO_CHALLAN_LABEL} · ${listedJobWork.jobWorkerName}`
                        : undefined
                    }
                    makeChallan={listedJobWork?.makeChallan}
                    known={listedJobWork}
                    onBack={back}
                    onEdit={(seed) => {
                      setEditSeed(seed);
                      appendLayer({ kind: "job-edit", id: seed.record.id });
                    }}
                    onOpenRecord={(id) =>
                      replaceLayers([
                        ...layers.slice(0, index),
                        { kind: "job", id },
                      ])
                    }
                  />
                ) : layer.kind === "job-edit" ? (
                  <JobWorkEditLayer
                    companyId={companyId}
                    recordId={layer.id}
                    seed={editSeed}
                    title={
                      listedJobWork
                        ? listedJobWork.challanNo
                          ? `Edit ${listedJobWork.challanNo}`
                          : "Edit job work"
                        : undefined
                    }
                    noChallan={
                      listedJobWork ? !listedJobWork.makeChallan : undefined
                    }
                    onBack={back}
                  />
                ) : layer.kind === "view" ? (
                  <OperationRecordPage
                    kind="challan"
                    company={companyId}
                    id={layer.id}
                    seed={listedChallan}
                    onBack={back}
                    skeleton={challanViewSkeleton}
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
                        <Suspense fallback={challanViewSkeleton}>
                          <ChallanDetailsPage
                            record={record}
                            onBack={back}
                            onEdit={() =>
                              appendLayer({ kind: "edit", id: record.id })
                            }
                            onPrint={() =>
                              printChallan(
                                { kind: "challan", ...record },
                                false,
                              )
                            }
                            onPrintTriplicate={() =>
                              printChallan({ kind: "challan", ...record }, true)
                            }
                            onDelete={(target: ChallanRecord) =>
                              deleteChallan({ kind: "challan", ...target })
                            }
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
                    seed={listedChallan}
                    onBack={back}
                    skeleton={challanEditSkeleton}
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
                        <Suspense fallback={challanEditSkeleton}>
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
                    seed={drafts.find((item) => item.id === layer.id) ?? null}
                    onBack={back}
                    onSaved={() => closeLayers(index)}
                    onPrintSaved={printSavedChallan}
                  />
                ) : (
                  <NewChallan
                    companyId={companyId}
                    handoff={handoff ?? arriving}
                    onBack={() => {
                      if (returnToCaller) navigate(-1);
                      else back();
                    }}
                    onSaved={() => {
                      if (returnToCaller) navigate(-1);
                      else back();
                    }}
                    onPrintSaved={printSavedChallan}
                  />
                )}
              </>
            ),
          };
        })}
      >
        <PageLayout>
          <PageHeader
            title="Challans"
            action={
              <>
                <MoreMenu
                  label="More challan actions"
                  onPreload={() =>
                    void ChallanTypesPage.preload().catch(() => {})
                  }
                  items={[
                    ...(access.edit
                      ? [
                          {
                            id: "types",
                            label: "Challan types",
                            icon: Settings,
                            disabled: !companyId,
                            onSelect: () => appendLayer({ kind: "types" }),
                          },
                        ]
                      : []),
                    ...(access.view
                      ? [
                          {
                            id: "sales-report",
                            label: "Sales report",
                            icon: Printer,
                            disabled:
                              !companyId || totalSaved === 0 || reportPrinting,
                            onSelect: printReport,
                          },
                        ]
                      : []),
                  ]}
                />
                {canMake && (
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

          {noCompany ? (
            <RegisterCard>
              <Empty className="register-empty">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Building2 aria-hidden />
                  </EmptyMedia>
                  <EmptyTitle>Add a company first</EmptyTitle>
                  {!manager && (
                    <EmptyDescription>
                      An admin needs to add a company.
                    </EmptyDescription>
                  )}
                </EmptyHeader>
                {manager && (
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
          ) : !companyId ? (
            <ScreenNotice tone="info">Choose a company first.</ScreenNotice>
          ) : (
            <>
              <MetricStrip
                className="register-summary"
                label="Challan summary"
                filtered={Boolean(search.trim() || activeFilters.length)}
                pending={recordsQuery.isPlaceholderData}
                metrics={[
                  {
                    label: "Total net",
                    value: showMetricValues
                      ? fmtKg(summary?.totalNetKg ?? 0)
                      : recordsQuery.isError && !waitingForBoth
                        ? "-"
                        : undefined,
                    unit:
                      recordsQuery.isError && !summary && !waitingForBoth
                        ? undefined
                        : "kg",
                  },
                  {
                    label: "Total boxes",
                    value: showMetricValues
                      ? fmtInt(summary?.totalRows ?? 0)
                      : recordsQuery.isError && !waitingForBoth
                        ? "-"
                        : undefined,
                  },
                ]}
              />

              {canMake && !waitingForBoth && (
                <>
                  {draftsQuery.isPending && <ChallanDraftsSkeleton />}
                  {drafts.length > 0 && (
                    <section
                      className="register-section"
                      aria-labelledby="challan-drafts-title"
                    >
                      <div className="register-heading">
                        <h2 id="challan-drafts-title" className="section-title">
                          Drafts
                        </h2>
                        <CountPill>{fmtInt(drafts.length)}</CountPill>
                      </div>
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
                                  {draft.date ? fmtDay(draft.date) : "No date"}{" "}
                                  · Last saved{" "}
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
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  aria-label={`Delete draft ${draftTitle(draft)}`}
                                  onClick={() => deleteDraft(draft)}
                                >
                                  <Trash aria-hidden />
                                </Button>
                              </div>
                            </li>
                          ))}
                        </ul>
                      </RegisterCard>
                    </section>
                  )}
                </>
              )}

              <section ref={registerSectionRef} className="register-section">
                <RegisterToolbar
                  loading={showRegisterLoading}
                  error={recordsQuery.isError && !recordsQuery.data}
                  srOnlyTitle
                  title="Challans"
                  count={summary && !waitingForBoth ? matchingCount : undefined}
                  total={summary && !waitingForBoth ? totalSaved : undefined}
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
                    value={filters.typeId}
                    options={typeOptions}
                    onChange={(typeId) =>
                      setFilters((current) => ({ ...current, typeId }))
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
                  {recordsQuery.isError && !waitingForBoth ? (
                    <div className="m-3 md:m-4">
                      <ScreenNotice
                        tone="error"
                        action={
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              void recordsQuery.refetch();
                              if (draftsQuery.isError)
                                void draftsQuery.refetch();
                            }}
                          >
                            Try again
                          </Button>
                        }
                      >
                        Could not load the register. Check your connection and
                        try again.
                      </ScreenNotice>
                    </div>
                  ) : showRegisterLoading ? (
                    <RegisterRowsSkeleton
                      kind="challan"
                      list="Challans"
                      label="Loading challans…"
                    />
                  ) : totalSaved === 0 ? (
                    <Empty className="register-empty">
                      <EmptyHeader>
                        <EmptyMedia variant="icon">
                          <ReceiptText aria-hidden />
                        </EmptyMedia>
                        <EmptyTitle>No challans yet</EmptyTitle>
                      </EmptyHeader>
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

              {showDraftsError && (
                <section
                  className="register-section"
                  aria-labelledby={
                    drafts.length ? undefined : "challan-drafts-title"
                  }
                  aria-label={drafts.length ? "Drafts notice" : undefined}
                >
                  {drafts.length === 0 && (
                    <div className="register-heading">
                      <h2 id="challan-drafts-title" className="section-title">
                        Drafts
                      </h2>
                    </div>
                  )}
                  <LoadErrorNotice
                    message={friendlyError(
                      draftsQuery.error,
                      "Could not load drafts. Check your connection and try again.",
                    )}
                    busy={draftsQuery.isFetching}
                    onRetry={() => void draftsQuery.refetch()}
                  />
                </section>
              )}
            </>
          )}
        </PageLayout>
      </WorkLayerStack>
    </>
  );
}
