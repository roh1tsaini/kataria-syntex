import { slashTitle } from "@/ui/components/heading-text";
import { useLiveSearchParams } from "@/ui/hooks/use-live-search-params";
import { useIdlePreload } from "@/ui/hooks/use-idle-preload";
import { CHALLAN_NOUN, DRAFT_NOUN } from "@/ui/lib/register-nouns";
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
  PencilLine,
  ReceiptText,
  Plus,
  Printer,
  Settings,
  Trash,
} from "lucide-react";
import { financialYearDisplay } from "@kataria-syntex/shared/print-format";
import {
  fmtCount,
  fmtDay,
  fmtInt,
  fmtKg,
  foldSearch,
} from "@kataria-syntex/shared/format";
import type {
  ChallanSortKey,
  ChallanSummary,
  ChallanTypeSetting,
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
  ChallanTypeDetailsSkeleton,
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
  CHALLAN_CHIP_IN_USE,
  CHALLAN_CHIPS_LIST,
  ChallanChips,
  buildChallanSeriesChips,
  challanListKey,
  type ChallanChip,
} from "@/ui/components/challan-chips";
import { loadedLabels, rememberLabels } from "@/ui/lib/loaded-shape";
import {
  RegisterColumns,
  RegisterRowsSkeleton,
  registerTableStyle,
} from "@/ui/components/register-loading";
import { useMasters } from "@/store/masters";
import {
  challanDraftRow,
  challanRow,
  draftTitle,
  type ChallanRow,
  type SavedChallanRow,
} from "@/lib/challan-row";
import { useChallanTypes, workFormForChallanType } from "@/lib/challan-types";
import type {
  ChallanDraftRecord,
  ChallanRecord,
} from "@kataria-syntex/shared/challan";
import { deleteJobWorkRecord } from "@kataria-syntex/app-core/job-work-flow";
import {
  ChallanForm,
  ChallanTypeDetailsPage,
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
import { PageSettingsButton } from "@/ui/components/page-settings-button";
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
import { useFormFactor, useWideLayout } from "@/ui/hooks/use-form-factor";
import { useRowFocusRecovery } from "@/ui/hooks/use-row-focus-recovery";
import {
  WORK_LAYER_PARAM,
  createWorkLayers,
  isWorkLayerId,
  useWorkLayers,
} from "@/ui/lib/work-layers";

type RecordLayer =
  "view" | "edit" | "job" | "job-edit" | "draft" | "type" | "type-edit";
type ChallanLayer =
  { kind: "new" | "types" | "type-new" } | { kind: RecordLayer; id: string };

const RECORD_LAYER = /^(view|edit|job|job-edit|draft|type|type-edit):(.+)$/;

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
  onSaved: (savedTypeId?: string) => void;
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
            onSaved={(_id, savedTypeId) => onSaved(savedTypeId)}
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
};

const EMPTY_FILTERS: ChallanFilters = {
  period: "all",
};

const EMPTY_TYPES: readonly ChallanTypeSetting[] = [];

type DraftSortKey = "updatedAt" | "partyName";
type ChallanListSortKey = ChallanSortKey | DraftSortKey;

const DEFAULT_SORT: RegisterSort<ChallanSortKey> = {
  key: "date",
  direction: "desc",
};

const DEFAULT_DRAFT_SORT: RegisterSort<DraftSortKey> = {
  key: "updatedAt",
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

const DRAFT_SORT_OPTIONS: RegisterSortOption<DraftSortKey>[] = [
  { label: "Last saved: newest first", sort: DEFAULT_DRAFT_SORT },
  {
    label: "Last saved: oldest first",
    sort: { key: "updatedAt", direction: "asc" },
  },
  { label: "Party: A to Z", sort: { key: "partyName", direction: "asc" } },
  { label: "Party: Z to A", sort: { key: "partyName", direction: "desc" } },
];

function isDraftSortKey(key: string): key is DraftSortKey {
  return key === "updatedAt" || key === "partyName";
}

function isChallanSortKey(key: string): key is ChallanSortKey {
  return (
    key === "date" ||
    key === "challanNo" ||
    key === "partyName" ||
    key === "netKg"
  );
}

/** Owns the phone card virtualizer so scrolling never re-renders ChallansPage chrome. */
const ChallanCardList = memo(function ChallanCardList({
  records,
  windowKey,
  list,
  resetTypeIds,
  actionsFor,
  onOpen,
  footer,
}: {
  records: readonly ChallanRow[];
  windowKey: string;
  list: string;
  resetTypeIds: ReadonlySet<string>;
  actionsFor: (row: ChallanRow) => readonly RegisterAction[];
  onOpen: (row: ChallanRow) => void;
  footer: ReactNode;
}) {
  const listRef = useRef<HTMLUListElement | null>(null);
  const cardsWindow = useRegisterWindow(records, listRef, 132, {
    enabled: true,
    anchorIsList: true,
    windowKey,
    list,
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
          const isDraft = row.kind === "draft";
          const preload = isDraft ? preloadChallanForm : preloadChallanDetails;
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
                  aria-label={
                    isDraft
                      ? `Open draft ${row.partyName}`
                      : `Details for ${row.challanNo}`
                  }
                  onPointerEnter={preload}
                  onFocus={preload}
                  onClick={() => onOpen(row)}
                >
                  {isDraft ? (
                    row.partyName
                  ) : (
                    <>
                      <span className="record-id">{row.challanNo}</span> ·{" "}
                      {row.partyName}
                    </>
                  )}
                </button>
              </RegisterCardHeader>
              <RegisterCardFacts
                facts={
                  isDraft
                    ? [
                        row.secondary || null,
                        row.date ? fmtDay(row.date) : "No date",
                        row.typeName,
                        registerLotSummary(row.lots) || null,
                        row.cones > 0
                          ? fmtCount(row.cones, "cone", "cones")
                          : null,
                      ]
                    : [
                        fmtDay(row.date),
                        row.financialYear &&
                        row.record.typeId &&
                        resetTypeIds.has(row.record.typeId)
                          ? financialYearDisplay(row.financialYear)
                          : null,
                        registerLotSummary(row.lots) || null,
                        row.cones > 0
                          ? fmtCount(row.cones, "cone", "cones")
                          : null,
                      ]
                }
              />
              <RegisterCardActions>
                <RegisterActions
                  record={isDraft ? row.partyName : row.challanNo}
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
  list,
  draftsMode,
  resetTypeIds,
  sort,
  draftSort,
  onSortChange,
  onDraftSortChange,
  actionsFor,
  onOpen,
  footer,
}: {
  records: readonly ChallanRow[];
  windowKey: string;
  list: string;
  draftsMode: boolean;
  resetTypeIds: ReadonlySet<string>;
  sort: RegisterSort<ChallanSortKey>;
  draftSort: RegisterSort<DraftSortKey>;
  onSortChange: (next: RegisterSort<ChallanSortKey>) => void;
  onDraftSortChange: (next: RegisterSort<DraftSortKey>) => void;
  actionsFor: (row: ChallanRow) => readonly RegisterAction[];
  onOpen: (row: ChallanRow) => void;
  footer: ReactNode;
}) {
  const listRef = useRef<HTMLTableSectionElement | null>(null);
  const tableWindow = useRegisterWindow(records, listRef, TABLE_ROW_ESTIMATE, {
    enabled: true,
    anchorIsList: true,
    windowKey,
    list,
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
        <RegisterColumns kind={draftsMode ? "challanDraft" : "challan"} />
        <thead>
          <tr>
            {draftsMode ? (
              <SortableHeading
                column="partyName"
                sort={draftSort}
                onSortChange={onDraftSortChange}
              >
                Party
              </SortableHeading>
            ) : (
              <SortableHeading
                column="challanNo"
                sort={sort}
                onSortChange={onSortChange}
              >
                Challan / Party
              </SortableHeading>
            )}
            {draftsMode ? (
              <th scope="col">Type / Date</th>
            ) : (
              <SortableHeading
                column="date"
                sort={sort}
                onSortChange={onSortChange}
              >
                Date
              </SortableHeading>
            )}
            <th scope="col">Boxes</th>
            {draftsMode ? (
              <th scope="col" className="register-col-weight text-right">
                Net kg
              </th>
            ) : (
              <SortableHeading
                column="netKg"
                sort={sort}
                onSortChange={onSortChange}
                numeric
                className="register-col-weight text-right"
              >
                Net kg
              </SortableHeading>
            )}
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
              const isDraft = row.kind === "draft";
              const preload = isDraft
                ? preloadChallanForm
                : preloadChallanDetails;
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
                        aria-label={
                          isDraft
                            ? `Open draft ${row.partyName}`
                            : `Details for ${row.challanNo}`
                        }
                        onPointerEnter={preload}
                        onFocus={preload}
                        onClick={() => onOpen(row)}
                      >
                        {isDraft ? (
                          row.partyName
                        ) : (
                          <>
                            <span className="record-id">{row.challanNo}</span> ·{" "}
                            {row.partyName}
                          </>
                        )}
                      </button>
                      {row.secondary && (
                        <div className="table-secondary">{row.secondary}</div>
                      )}
                    </div>
                  </td>
                  <td>
                    {/* The chosen chip names the type of every challan listed. */}
                    {isDraft && <div>{row.typeName}</div>}
                    <RegisterCardFacts
                      facts={[
                        row.date ? fmtDay(row.date) : "No date",
                        row.kind === "challan" &&
                        row.financialYear &&
                        row.record.typeId &&
                        resetTypeIds.has(row.record.typeId)
                          ? financialYearDisplay(row.financialYear)
                          : null,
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
                        record={isDraft ? row.partyName : row.challanNo}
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
  const [selectedList, setSelectedList] = useRestartState(
    "/challans:list",
    loadedLabels(CHALLAN_CHIP_IN_USE)[0]?.id ?? "",
  );
  const chooseList = useCallback(
    (id: string) => {
      rememberLabels(CHALLAN_CHIP_IN_USE, [{ id, label: "" }]);
      setSelectedList(id);
    },
    [setSelectedList],
  );
  const [search, setSearch] = useRestartState("/challans:search", "");
  const [filters, setFilters] = useRestartState<ChallanFilters>(
    "/challans:filters",
    EMPTY_FILTERS,
  );
  const [sort, setSort] = useRestartState<RegisterSort<ChallanSortKey>>(
    "/challans:sort",
    DEFAULT_SORT,
  );
  const [draftSort, setDraftSort] = useRestartState<RegisterSort<DraftSortKey>>(
    "/challans:draft-sort",
    DEFAULT_DRAFT_SORT,
  );
  const deferredSearch = useDebouncedValue(search);
  const periodBounds = useMemo(
    () => registerPeriodBounds(filters.period),
    [filters.period],
  );
  const typesQuery = useChallanTypes(companyId, todayIso());
  const access = useAccess("challans");
  const jobWork = useAccess("job_work");
  const canMake = access.edit || jobWork.edit;
  const manager = useIsManager();
  const draftsQuery = useChallanDrafts(canMake ? companyId : null);
  // A draft opens in its form, so it shows only to someone who may save it.
  const drafts = useMemo(
    () =>
      (draftsQuery.data?.drafts ?? []).filter((draft) =>
        draft.challanType === "job_work" ? jobWork.edit : access.edit,
      ),
    [access.edit, draftsQuery.data?.drafts, jobWork.edit],
  );
  const [keptSummary, setKeptSummary] = useState<{
    companyId: string;
    summary: ChallanSummary;
  } | null>(null);
  const activeTypes = typesQuery.data?.types ?? EMPTY_TYPES;
  const resetTypeIds = useMemo(
    () =>
      new Set(
        activeTypes
          .filter((type) => type.resetOnFinancialYear)
          .map((type) => type.id),
      ),
    [activeTypes],
  );
  const typesLoaded = Boolean(typesQuery.data);
  const chipSummary =
    keptSummary && keptSummary.companyId === companyId
      ? keptSummary.summary
      : null;
  const summaryLoaded = Boolean(chipSummary);
  const isKnownSeries = useCallback(
    (id: string) =>
      activeTypes.some((type) => type.id === id) ||
      (chipSummary?.types.some((entry) => entry.typeId === id) ?? false),
    [activeTypes, chipSummary],
  );
  const rememberedLabels = useMemo(
    () => (companyId ? loadedLabels(CHALLAN_CHIPS_LIST) : []),
    [companyId],
  );
  const seriesChips = useMemo(() => {
    if (typesLoaded) {
      const merged = buildChallanSeriesChips(activeTypes, chipSummary);
      if (!chipSummary && rememberedLabels.length > 0) {
        const knownIds = new Set(merged.map((chip) => chip.id));
        const extra = rememberedLabels
          .filter((item) => !knownIds.has(item.id))
          .map((item) => ({
            id: item.id,
            label: item.label,
            count: undefined,
            deleted: true,
          }));
        return [...merged, ...extra];
      }
      return merged;
    }
    if (typesQuery.isError && chipSummary) {
      return buildChallanSeriesChips(EMPTY_TYPES, chipSummary);
    }
    const counts = new Map(
      (chipSummary?.types ?? []).map((entry) => [entry.typeId, entry.count]),
    );
    return rememberedLabels.map((item) => ({
      id: item.id,
      label: item.label,
      count: chipSummary ? (counts.get(item.id) ?? 0) : undefined,
      deleted: false,
    }));
  }, [
    activeTypes,
    chipSummary,
    rememberedLabels,
    typesLoaded,
    typesQuery.isError,
  ]);
  const firstSeriesId = seriesChips[0]?.id ?? null;
  const isSpecificSelected =
    selectedList !== "" && selectedList !== "all" && selectedList !== "drafts";
  const hasRememberedSelected =
    isSpecificSelected &&
    rememberedLabels.some((item) => item.id === selectedList);
  const isSelectedActiveType =
    isSpecificSelected && activeTypes.some((type) => type.id === selectedList);
  const staleSelectedList =
    isSpecificSelected &&
    typesLoaded &&
    (summaryLoaded
      ? !isKnownSeries(selectedList)
      : !isSelectedActiveType && !hasRememberedSelected);
  const activeList =
    selectedList === "drafts"
      ? canMake
        ? "drafts"
        : (firstSeriesId ?? "")
      : isSpecificSelected && !staleSelectedList
        ? typesLoaded
          ? isSelectedActiveType ||
            (summaryLoaded && isKnownSeries(selectedList)) ||
            (!summaryLoaded && hasRememberedSelected)
            ? selectedList
            : (firstSeriesId ?? "")
          : hasRememberedSelected
            ? selectedList
            : (firstSeriesId ?? "")
        : (firstSeriesId ?? "");
  const isDrafts = activeList === "drafts";
  const targetTypeId = isDrafts
    ? (firstSeriesId ?? undefined)
    : activeList || undefined;
  const canQueryRegister = Boolean(
    companyId && (typesLoaded || typesQuery.isError || Boolean(targetTypeId)),
  );
  const criteria = useMemo(
    () => ({
      q: isDrafts
        ? undefined
        : deferredSearch.trim().slice(0, 1000) || undefined,
      first: isDrafts ? undefined : periodBounds?.first,
      last: isDrafts ? undefined : periodBounds?.last,
      typeId: targetTypeId,
      sort: sort.key,
      direction: sort.direction,
    }),
    [
      deferredSearch,
      isDrafts,
      periodBounds?.first,
      periodBounds?.last,
      sort.key,
      sort.direction,
      targetTypeId,
    ],
  );

  const recordsQuery = useChallanRegister(
    companyId,
    criteria,
    canQueryRegister,
  );
  const rawFirstSummary = recordsQuery.data?.pages[0]?.summary ?? null;
  if (
    companyId &&
    rawFirstSummary &&
    (keptSummary?.companyId !== companyId ||
      keptSummary.summary !== rawFirstSummary)
  ) {
    setKeptSummary({ companyId, summary: rawFirstSummary });
  }
  if (!companyId && keptSummary !== null) {
    setKeptSummary(null);
  }
  useEffect(() => {
    if (staleSelectedList || selectedList === "all") {
      setSelectedList(firstSeriesId ?? "");
    }
  }, [firstSeriesId, selectedList, setSelectedList, staleSelectedList]);
  useEffect(() => {
    if (!companyId || !typesLoaded || !chipSummary) return;
    rememberLabels(
      CHALLAN_CHIPS_LIST,
      seriesChips.map(({ id, label }) => ({ id, label })),
    );
  }, [chipSummary, companyId, seriesChips, typesLoaded]);
  const draftCount =
    canMake && !draftsQuery.isError && draftsQuery.data
      ? drafts.length
      : undefined;
  const chips = useMemo<ChallanChip[]>(
    () => [
      ...(canMake
        ? [{ id: "drafts", label: "Drafts", count: draftCount }]
        : []),
      ...seriesChips.map(({ id, label, count }) => ({ id, label, count })),
    ],
    [canMake, draftCount, seriesChips],
  );
  const { confirm, dialog } = useConfirm();
  const phone = useFormFactor();
  const wide = useWideLayout();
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
    setSelectedList(loadedLabels(CHALLAN_CHIP_IN_USE)[0]?.id ?? "");
    setSearch("");
    setFilters(EMPTY_FILTERS);
    setSort(DEFAULT_SORT);
    setDraftSort(DEFAULT_DRAFT_SORT);
  }, [
    companyId,
    setDraftSort,
    setFilters,
    setSearch,
    setSelectedList,
    setSort,
  ]);

  const pages = useMemo(
    () => recordsQuery.data?.pages ?? [],
    [recordsQuery.data?.pages],
  );
  const firstPage = pages[0];
  const records = useMemo<SavedChallanRow[]>(
    () => pages.flatMap((page) => page.records.map(challanRow)),
    [pages],
  );
  const summary = firstPage?.summary;
  const listTotal = summary
    ? activeList && activeList !== "drafts"
      ? (summary.types.find((entry) => entry.typeId === activeList)?.count ?? 0)
      : summary.total
    : undefined;
  const matchingCount = summary?.count ?? 0;
  const draftRows = useMemo(() => drafts.map(challanDraftRow), [drafts]);
  const filteredDraftRows = useMemo(() => {
    const words = foldSearch(deferredSearch.trim())
      .split(/\s+/)
      .filter(Boolean);
    const matched = draftRows.filter((row) => {
      if (
        words.length > 0 &&
        !words.every((word) => row.searchText.includes(word))
      )
        return false;
      if (periodBounds?.first && (!row.date || row.date < periodBounds.first))
        return false;
      if (periodBounds?.last && (!row.date || row.date > periodBounds.last))
        return false;
      return true;
    });
    const factor = draftSort.direction === "asc" ? 1 : -1;
    return [...matched].sort((a, b) => {
      if (draftSort.key === "partyName") {
        const byName = a.partyName.localeCompare(b.partyName, undefined, {
          sensitivity: "base",
        });
        if (byName !== 0) return byName * factor;
        return b.draft.updatedAt.localeCompare(a.draft.updatedAt);
      }
      const bySaved = a.draft.updatedAt.localeCompare(b.draft.updatedAt);
      if (bySaved !== 0) return bySaved * factor;
      return b.id.localeCompare(a.id);
    });
  }, [
    deferredSearch,
    draftRows,
    draftSort.direction,
    draftSort.key,
    periodBounds,
  ]);
  const activeRows: readonly ChallanRow[] = isDrafts
    ? filteredDraftRows
    : records;
  const showRegisterLoading =
    Boolean(companyId) &&
    (isDrafts
      ? draftsQuery.isPending && !draftsQuery.isError
      : !canQueryRegister || (recordsQuery.isPending && !recordsQuery.isError));
  const showActiveError =
    Boolean(companyId) &&
    (isDrafts
      ? draftsQuery.isError
      : recordsQuery.isError && !recordsQuery.data);
  const toolbarCount = isDrafts
    ? draftsQuery.data && !draftsQuery.isError
      ? filteredDraftRows.length
      : undefined
    : summary
      ? matchingCount
      : undefined;
  const toolbarTotal = isDrafts
    ? draftsQuery.data && !draftsQuery.isError
      ? draftRows.length
      : undefined
    : listTotal;
  const toolbarDetail =
    !isDrafts && summary
      ? `${fmtKg(summary.totalNetKg)} kg · ${fmtInt(summary.totalRows)} ${summary.totalRows === 1 ? "box" : "boxes"}`
      : undefined;
  const listKey = challanListKey(activeList);

  const activeFilters = useMemo(
    () =>
      registerPeriodActive(filters.period)
        ? [
            {
              key: "period",
              label: `Date: ${registerPeriodLabel(filters.period)}`,
              onRemove: () =>
                setFilters((current) => ({ ...current, period: "all" })),
            },
          ]
        : [],
    [filters.period, setFilters],
  );

  const clearAll = useCallback(() => {
    setSearch("");
    setFilters(EMPTY_FILTERS);
  }, [setFilters, setSearch]);

  const handleToolbarSortChange = useCallback(
    (next: RegisterSort<ChallanListSortKey>) => {
      if (isDrafts) {
        if (isDraftSortKey(next.key))
          setDraftSort({ key: next.key, direction: next.direction });
      } else if (isChallanSortKey(next.key)) {
        setSort({ key: next.key, direction: next.direction });
      }
    },
    [isDrafts, setDraftSort, setSort],
  );

  const sentinelRef = useRef<HTMLDivElement>(null);
  const registerSectionRef = useRef<HTMLElement>(null);
  const { recoverRowFocus } = useRowFocusRecovery(
    activeRows,
    registerSectionRef,
    { paused: layers.length > 0 },
  );
  const serverEnd = isDrafts ? null : (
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
    () =>
      isDrafts
        ? JSON.stringify([
            companyId,
            "drafts",
            deferredSearch.trim(),
            periodBounds?.first ?? "",
            periodBounds?.last ?? "",
            draftSort.key,
            draftSort.direction,
          ])
        : JSON.stringify([companyId, criteria]),
    [
      companyId,
      criteria,
      deferredSearch,
      draftSort.direction,
      draftSort.key,
      isDrafts,
      periodBounds?.first,
      periodBounds?.last,
    ],
  );
  const openDraft = useCallback(
    (draft: ChallanDraftRecord) => appendLayer({ kind: "draft", id: draft.id }),
    [appendLayer],
  );
  const openRow = useCallback(
    (row: ChallanRow) => {
      if (row.kind === "draft") {
        openDraft(row.draft);
        return;
      }
      appendLayer({
        kind: row.record.kind === "job_work" ? "job" : "view",
        id: row.id,
      });
    },
    [appendLayer, openDraft],
  );

  // Print code loads on first use, keeping it out of the register chunk.
  const printChallan = useCallback(
    (record: SavedChallanRow["record"], triplicate: boolean) => {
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
    },
    [],
  );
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
  // Deletion is asked for here so the register row and the detail page share
  // one confirmation, one toast and one focus restore.
  const deleteChallan = useCallback(
    (row: SavedChallanRow["record"]) => {
      if (!companyId) return;
      const finishedCount =
        row.kind === "challan" ? row.finishOrderIds.length : 0;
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
    },
    [closeLayers, companyId, confirm, recoverRowFocus],
  );

  const deleteDraft = useCallback(
    (draft: ChallanDraftRecord) => {
      if (!companyId) return;
      void confirm({
        title: "Delete this draft?",
        description: "It cannot be restored.",
        confirmLabel: "Delete",
        destructive: true,
        onConfirm: async () => {
          try {
            await deleteChallanDraft(companyId, draft.id);
            recoverRowFocus(draft.id);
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
    },
    [companyId, confirm, recoverRowFocus],
  );

  const actionsFor = useCallback(
    (row: ChallanRow): RegisterAction[] => {
      if (row.kind === "draft") {
        const title = draftTitle(row.draft);
        return [
          {
            label: "Open",
            name: `Open ${title}`,
            icon: PencilLine,
            onSelect: () => openDraft(row.draft),
          },
          {
            label: "Delete",
            name: `Delete ${title}`,
            icon: Trash,
            destructive: true,
            onSelect: () => deleteDraft(row.draft),
          },
        ];
      }
      return [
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
    },
    [
      access.remove,
      companyId,
      deleteChallan,
      deleteDraft,
      jobWork.remove,
      openDraft,
      printChallan,
    ],
  );

  const headerActions = (
    <>
      {access.edit && (
        <PageSettingsButton
          label="Challan settings"
          disabled={!companyId}
          onPreload={() => void ChallanTypesPage.preload().catch(() => {})}
          onClick={() => appendLayer({ kind: "types" })}
        />
      )}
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
  );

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
                  ? slashTitle(listedChallan.challanNo, listedChallan.partyName)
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
                  ? slashTitle(listedChallan.challanNo, "Edit")
                  : undefined
              }
              record={listedChallan}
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
                    "Challan settings",
                    <ChallanTypesPage
                      companyId={companyId}
                      onBack={back}
                      onAdd={() => appendLayer({ kind: "type-new" })}
                      onOpen={(id) => appendLayer({ kind: "type", id })}
                      onEdit={(id) => appendLayer({ kind: "type-edit", id })}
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
                    <ChallanTypeDetailsSkeleton onBack={back} />,
                    "Challan type",
                    <ChallanTypeDetailsPage
                      companyId={companyId}
                      id={layer.id}
                      onBack={back}
                      onEdit={() =>
                        appendLayer({ kind: "type-edit", id: layer.id })
                      }
                      onDeleted={back}
                    />,
                  )
                ) : layer.kind === "type-edit" ? (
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
                        ? slashTitle(
                            listedJobWork.makeChallan && listedJobWork.challanNo
                              ? listedJobWork.challanNo
                              : NO_CHALLAN_LABEL,
                            listedJobWork.jobWorkerName,
                          )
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
                          ? slashTitle(listedJobWork.challanNo, "Edit")
                          : "Edit job work"
                        : undefined
                    }
                    noChallan={
                      listedJobWork ? !listedJobWork.makeChallan : undefined
                    }
                    onBack={back}
                    onSaved={(savedTypeId) => {
                      if (savedTypeId) chooseList(savedTypeId);
                      closeLayers(index);
                    }}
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
                            onSaved={(savedTypeId) => {
                              if (savedTypeId) chooseList(savedTypeId);
                              closeLayers(index);
                            }}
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
                    onSaved={(savedTypeId) => {
                      if (savedTypeId) chooseList(savedTypeId);
                      closeLayers(index);
                    }}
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
                    onSaved={(savedTypeId) => {
                      if (returnToCaller) {
                        navigate(-1);
                      } else {
                        if (savedTypeId) chooseList(savedTypeId);
                        back();
                      }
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
            action={wide && companyId ? undefined : headerActions}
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
            <section ref={registerSectionRef} className="register-section">
              <RegisterToolbar<ChallanListSortKey>
                loading={showRegisterLoading}
                error={showActiveError}
                srOnlyTitle
                title="Challans"
                list={listKey}
                count={toolbarCount}
                total={toolbarTotal}
                detail={toolbarDetail}
                search={search}
                onSearchChange={setSearch}
                searchLabel={
                  isDrafts ? "Search drafts" : "Search challan entries"
                }
                placeholder={
                  isDrafts
                    ? "Search party, type, lot or color"
                    : "Search challan no, party or lot"
                }
                sort={isDrafts ? draftSort : sort}
                sortOptions={isDrafts ? DRAFT_SORT_OPTIONS : SORT_OPTIONS}
                onSortChange={handleToolbarSortChange}
                filters={activeFilters}
                onClearFilters={() => setFilters(EMPTY_FILTERS)}
                onClearAll={clearAll}
                actions={wide ? headerActions : undefined}
                noun={isDrafts ? DRAFT_NOUN : CHALLAN_NOUN}
                lead={
                  chips.length > 0 ? (
                    <ChallanChips
                      chips={chips}
                      active={activeList}
                      onSelect={chooseList}
                    />
                  ) : undefined
                }
              >
                <RegisterPeriodFilterField
                  label="Challan date"
                  value={filters.period}
                  onChange={(period) =>
                    setFilters((current) => ({ ...current, period }))
                  }
                />
              </RegisterToolbar>

              <RegisterCard>
                {showActiveError ? (
                  <div className="m-3 md:m-4">
                    <ScreenNotice
                      tone="error"
                      action={
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            if (isDrafts) {
                              void draftsQuery.refetch();
                            } else {
                              void recordsQuery.refetch();
                              if (draftsQuery.isError)
                                void draftsQuery.refetch();
                            }
                          }}
                        >
                          Try again
                        </Button>
                      }
                    >
                      {isDrafts
                        ? "Could not load drafts. Check your connection and try again."
                        : "Could not load the register. Check your connection and try again."}
                    </ScreenNotice>
                  </div>
                ) : showRegisterLoading ? (
                  <RegisterRowsSkeleton
                    kind={isDrafts ? "challanDraft" : "challan"}
                    list={listKey}
                    label={isDrafts ? "Loading drafts…" : "Loading challans…"}
                  />
                ) : toolbarTotal === 0 ? (
                  <Empty className="register-empty">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <ReceiptText aria-hidden />
                      </EmptyMedia>
                      <EmptyTitle>
                        {isDrafts ? "No drafts" : "No challans yet"}
                      </EmptyTitle>
                    </EmptyHeader>
                  </Empty>
                ) : activeRows.length === 0 ? (
                  <RegisterNoMatches onClear={clearAll} />
                ) : phone ? (
                  <ChallanCardList
                    records={activeRows}
                    windowKey={windowKey}
                    list={listKey}
                    resetTypeIds={resetTypeIds}
                    actionsFor={actionsFor}
                    onOpen={openRow}
                    footer={serverEnd}
                  />
                ) : (
                  <ChallanTableList
                    records={activeRows}
                    windowKey={windowKey}
                    list={listKey}
                    draftsMode={isDrafts}
                    resetTypeIds={resetTypeIds}
                    sort={sort}
                    draftSort={draftSort}
                    onSortChange={setSort}
                    onDraftSortChange={setDraftSort}
                    actionsFor={actionsFor}
                    onOpen={openRow}
                    footer={serverEnd}
                  />
                )}
              </RegisterCard>
            </section>
          )}
        </PageLayout>
      </WorkLayerStack>
    </>
  );
}
