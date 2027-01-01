import { slashTitle } from "@/ui/components/heading-text";
import { useLiveSearchParams } from "@/ui/hooks/use-live-search-params";
import { useIdlePreload } from "@/ui/hooks/use-idle-preload";
import { CHALLAN_NOUN, DRAFT_NOUN } from "@/ui/lib/register-nouns";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useNavigate } from "react-router-dom";
import {
  PencilLine,
  ReceiptText,
  Plus,
  Printer,
  Share2,
  Download,
  type LucideIcon,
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
import {
  isFixedChallan,
  type ChallanSortKey,
  type ChallanSummary,
  type ChallanTypeSetting,
} from "@kataria-syntex/shared/challan-core";
import { NO_CHALLAN_LABEL } from "@kataria-syntex/shared/flow-core";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import {
  deleteChallanDraft,
  deleteOperationEntry,
  readOperationRecord,
} from "@kataria-syntex/app-core/operation-registers";
import { rangeDays, type DateRange } from "@kataria-syntex/app-core/date-range";
import type { RegisterSort } from "@kataria-syntex/app-core/registers";
import type { PdfShareTarget } from "@kataria-syntex/app-core/adapter";
import {
  challanPaper,
  printPaper,
  sharePaper,
  type PaperRecord,
} from "@/lib/challan-paper";
import { pdfShareTargets } from "@/lib/platform";
import { lazyRoute } from "@/lib/lazy-route";
import {
  forgetChallanDraft,
  useChallanDraft,
  useChallanDrafts,
  useChallanRegister,
} from "@/lib/operation-queries";
import { invalidateFlowQueries } from "@/lib/job-work-flow-queries";
import {
  registerLotSummary,
  reopenWarningText,
} from "@/ui/components/challan-delivery-groups";
import { ChallanPaperSkeleton } from "@/ui/components/challan-paper-skeleton";
import { ChallanRecordPage } from "@/ui/components/operation-record-page";
import {
  ChallanTypeDetailsSkeleton,
  ChallanTypeFormSkeleton,
  ChallanTypesSkeleton,
  FormLayerSkeleton,
} from "@/ui/components/work-layer-skeleton";
import { useConfirm } from "@/ui/components/confirm-dialog";
import {
  CHALLAN_CHIP_IN_USE,
  CHALLAN_CHIPS_LIST,
  startingChallanChips,
  challanListKey,
  buildChallanChips,
} from "@/ui/components/challan-chips";
import { loadedLabels, rememberLabels } from "@/ui/lib/loaded-shape";
import { RegisterRowsSkeleton } from "@/ui/components/register-loading";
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
  JobWorkDetails,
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
import { todayIso } from "@/ui/lib/date-iso";
import { openedFrom, stepsBackTo } from "@/ui/lib/opened-from";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import {
  RegisterActions,
  RegisterCard,
  RegisterCardActions,
  RegisterCardFacts,
  RegisterCardHeader,
  type RegisterAction,
} from "@/ui/components/register-card";
import {
  RegisterNoMatches,
  RegisterToolbar,
  SortableHeading,
  type RegisterSortOption,
  CompanyNeeded,
  RegisterError,
  RegisterEmpty,
} from "@/ui/components/register-controls";
import { RegisterServerEnd } from "@/ui/components/register-server-end";
import { PageSettingsButton } from "@/ui/components/page-settings-button";
import { toast } from "@/ui/components/toast";
import { PagePrimaryAction } from "@/ui/components/page-primary-action";
import { useAccess } from "@/ui/hooks/use-access";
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
import { WorkLayerError, LazyWorkLayer } from "@/ui/components/lazy-work-layer";
import {
  SectionChips,
  type SectionChip,
} from "@/ui/components/register-sections";
import {
  RegisterCardList,
  RegisterTableList,
} from "@/ui/components/register-list";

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
/** A row sends its paper without opening it, one action for each way out. */
const SHARE_ACTIONS: Record<
  PdfShareTarget,
  { label: string; icon: LucideIcon }
> = {
  system: { label: "Share", icon: Share2 },
  whatsapp: { label: "Send on WhatsApp", icon: Share2 },
  save: { label: "Save PDF", icon: Download },
};
const PAGE_LAYERS = [
  ChallanForm,
  ChallanDetailsPage,
  JobWorkDetails,
  JobWorkForm,
];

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
  const title =
    draft?.challanType === "job_work"
      ? "Edit job work draft"
      : "Edit challan draft";
  const skeleton = (
    <FormLayerSkeleton
      form={workFormForChallanType(draft?.challanType)}
      noChallan={Boolean(
        draft?.challanType === "job_work" && !draft.makeChallan,
      )}
      title={title}
      record={draft ?? undefined}
      onBack={onBack}
    />
  );
  if (!draft) {
    if (!query.isError) return skeleton;
    return (
      <WorkLayerError
        title="Draft"
        message="This draft could not be loaded. It may have been deleted."
        onBack={onBack}
      />
    );
  }
  return (
    <LazyWorkLayer
      title={title}
      width="wide"
      skeleton={skeleton}
      onBack={onBack}
    >
      {draft.challanType === "job_work" ? (
        <JobWorkForm
          companyId={companyId}
          draft={draft}
          onBack={onBack}
          onSaved={(_id, savedTypeId) => onSaved(savedTypeId)}
        />
      ) : (
        <ChallanForm
          companyId={companyId}
          initialDraft={null}
          draft={draft}
          onBack={onBack}
          onSaved={onSaved}
          onPrintSaved={onPrintSaved}
        />
      )}
    </LazyWorkLayer>
  );
}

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

/** A year shows only where the type's numbers start again every year. */
function challanYear(row: ChallanRow, resetTypeIds: ReadonlySet<string>) {
  return row.kind === "challan" &&
    row.financialYear &&
    row.record.typeId &&
    resetTypeIds.has(row.record.typeId)
    ? financialYearDisplay(row.financialYear)
    : null;
}

function ChallanName({
  row,
  className,
  onOpen,
}: {
  row: ChallanRow;
  className: string;
  onOpen: (row: ChallanRow) => void;
}) {
  const preload =
    row.kind === "draft" ? preloadChallanForm : preloadChallanDetails;
  return (
    <button
      type="button"
      className={className}
      aria-label={
        row.kind === "draft"
          ? `Open draft ${row.partyName}`
          : `Details for ${row.challanNo}`
      }
      onPointerEnter={preload}
      onFocus={preload}
      onClick={() => onOpen(row)}
    >
      {row.kind === "challan" && (
        <>
          <span className="record-id">{row.challanNo}</span> ·{" "}
        </>
      )}
      {row.partyName}
    </button>
  );
}

export function ChallansPage() {
  useIdlePreload(PAGE_LAYERS);
  const companyId = useMasters((state) => state.activeCompanyId);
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
  const [range, setRange] = useRestartState<DateRange>(
    "/challans:range",
    "all",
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
  const days = useMemo(() => rangeDays(range), [range]);
  const typesQuery = useChallanTypes(companyId, todayIso());
  const access = useAccess("challans");
  const jobWork = useAccess("job_work");
  const canMake = access.edit || jobWork.edit;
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
  const rememberedLabels = useMemo(
    () => (companyId ? startingChallanChips(access.view) : []),
    [access.view, companyId],
  );
  const seriesChips = useMemo<SectionChip[]>(() => {
    if (!typesLoaded && !(typesQuery.isError && chipSummary)) {
      const counts = new Map(
        chipSummary?.types.map((entry) => [entry.typeId, entry.count]),
      );
      return rememberedLabels.map(({ id, label }) => ({
        id,
        label,
        count: chipSummary ? (counts.get(id) ?? 0) : undefined,
      }));
    }
    const known = buildChallanChips(activeTypes, chipSummary);
    if (chipSummary) return known;
    // A deleted type keeps its chip until the count says it holds nothing.
    const knownIds = new Set(known.map((chip) => chip.id));
    return [
      ...known,
      ...rememberedLabels.filter((chip) => !knownIds.has(chip.id)),
    ];
  }, [
    activeTypes,
    chipSummary,
    rememberedLabels,
    typesLoaded,
    typesQuery.isError,
  ]);
  const firstSeriesId = seriesChips[0]?.id ?? null;
  // The chosen chip stands while it has a place in the row. One that no longer
  // does, such as an emptied deleted type, gives way to the first.
  const activeList =
    selectedList === "drafts" && canMake
      ? "drafts"
      : seriesChips.some((chip) => chip.id === selectedList)
        ? selectedList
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
      first: isDrafts ? undefined : days?.first || undefined,
      last: isDrafts ? undefined : days?.last || undefined,
      typeId: targetTypeId,
      sort: sort.key,
      direction: sort.direction,
    }),
    [deferredSearch, isDrafts, days, sort.key, sort.direction, targetTypeId],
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
  const chips = useMemo<SectionChip[]>(
    () => [
      ...(canMake
        ? [{ id: "drafts", label: "Drafts", count: draftCount }]
        : []),
      ...seriesChips,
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
  const handoffKey = params.toString();
  const [captured, setCaptured] = useState<{
    key: string;
    handoff: ChallanHandoff;
    returnToCaller: boolean;
  } | null>(null);
  if (arriving && captured?.key !== handoffKey) {
    const from = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    setCaptured({
      key: handoffKey,
      handoff: arriving,
      returnToCaller: from > 0,
    });
  }
  if (!creating && captured !== null) setCaptured(null);
  const handoff = arriving ?? captured?.handoff ?? null;
  const returnToCaller = captured?.returnToCaller ?? false;
  const hasArriving = Boolean(arriving);
  useEffect(() => {
    if (!hasArriving) return;
    setParams(withoutChallanHandoff, { replace: true });
  }, [hasArriving, setParams]);
  // A challan opened from an order or from search goes back there.
  const [cameFrom, setCameFrom] = useState(openedFrom);
  if (cameFrom !== null && layers.length === 0) setCameFrom(null);
  const [editSeed, setEditSeed] = useState<JobWorkEditSeed | null>(null);

  const resetCompanyRef = useRef(companyId);
  useEffect(() => {
    const previous = resetCompanyRef.current;
    if (previous === companyId) return;
    resetCompanyRef.current = companyId;
    if (!previous) return;
    setSelectedList(loadedLabels(CHALLAN_CHIP_IN_USE)[0]?.id ?? "");
    setSearch("");
    setRange("all");
    setSort(DEFAULT_SORT);
    setDraftSort(DEFAULT_DRAFT_SORT);
  }, [companyId, setDraftSort, setRange, setSearch, setSelectedList, setSort]);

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
      if (days?.first && (!row.date || row.date < days.first)) return false;
      if (days?.last && (!row.date || row.date > days.last)) return false;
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
  }, [deferredSearch, draftRows, draftSort.direction, draftSort.key, days]);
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

  const clearAll = useCallback(() => {
    setSearch("");
    setRange("all");
  }, [setRange, setSearch]);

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
            days?.first ?? "",
            days?.last ?? "",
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
      days,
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

  const printChallan = useCallback(
    (record: PaperRecord, triplicate: boolean) => {
      void printPaper(() => challanPaper(record, { triplicate }));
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
            void invalidateFlowQueries(companyId);
            toast.success("Moved to Recycle bin");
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
            void invalidateFlowQueries(companyId);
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

  const menuActions = useCallback(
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
        ...pdfShareTargets().map((target) => ({
          ...SHARE_ACTIONS[target],
          name: `${SHARE_ACTIONS[target].label} ${row.challanNo}`,
          onSelect: () =>
            void sharePaper(() => challanPaper(row.record), target, navigate),
        })),
        ...((row.record.kind === "job_work" ? jobWork.edit : access.edit)
          ? [
              {
                label: "Edit",
                name: "Edit " + row.challanNo,
                icon: PencilLine,
                onSelect: () => {
                  setEditSeed(null);
                  appendLayer({
                    kind: row.record.kind === "job_work" ? "job-edit" : "edit",
                    id: row.id,
                  });
                },
              },
            ]
          : []),
        ...((row.record.kind === "job_work" ? jobWork.remove : access.remove)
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
      access.edit,
      access.remove,
      appendLayer,
      deleteChallan,
      deleteDraft,
      jobWork.edit,
      jobWork.remove,
      navigate,
      openDraft,
      printChallan,
    ],
  );
  const menu = useCallback(
    (row: ChallanRow) => (
      <RegisterActions
        record={row.kind === "draft" ? row.partyName : row.challanNo}
        actions={menuActions(row)}
      />
    ),
    [menuActions],
  );

  const renderRow = useCallback(
    (row: ChallanRow) => {
      const year = challanYear(row, resetTypeIds);
      return (
        <>
          <td>
            <ChallanName row={row} className="record-link" onOpen={openRow} />
            {row.secondary && (
              <div className="table-secondary">{row.secondary}</div>
            )}
          </td>
          <td className="tabular-nums text-muted-foreground">
            {/* The chosen chip names the type of every saved challan. */}
            {row.kind === "draft" && (
              <div className="text-foreground">{row.typeName}</div>
            )}
            {row.date ? fmtDay(row.date) : "No date"}
            {year && <div className="table-secondary">{year}</div>}
          </td>
          <td className="tabular-nums">
            {fmtCount(row.boxes, "box", "boxes")}
            <RegisterCardFacts
              facts={[
                registerLotSummary(row.lots),
                row.bags > 0 && fmtCount(row.bags, "bag", "bags"),
                row.cones > 0 && fmtCount(row.cones, "cone", "cones"),
              ]}
            />
          </td>
          <td className="text-right font-semibold tabular-nums text-foreground">
            {row.netKg === null ? "-" : fmtKg(row.netKg)}
            <div className="table-secondary font-normal">
              {row.netKg === null
                ? "Not weighed"
                : `Gross ${fmtKg(row.grossKg)} · Tare ${fmtKg(row.tareKg)}`}
            </div>
          </td>
          <td className="register-col-actions" data-actions="">
            <div className="register-row-actions">{menu(row)}</div>
          </td>
        </>
      );
    },
    [menu, openRow, resetTypeIds],
  );

  const renderCard = useCallback(
    (row: ChallanRow) => (
      <>
        <RegisterCardHeader
          quantity={
            <div className="receipt-weight">
              <span className="receipt-weight-value">
                {row.netKg === null ? "-" : fmtKg(row.netKg)}
                {row.netKg !== null && (
                  <span className="receipt-weight-unit">kg</span>
                )}
              </span>
              <p className="receipt-weight-stock">
                {fmtCount(row.boxes, "box", "boxes")}
              </p>
            </div>
          }
        >
          <ChallanName
            row={row}
            className="receipt-title text-left"
            onOpen={openRow}
          />
        </RegisterCardHeader>
        <RegisterCardFacts
          facts={[
            row.kind === "draft" && row.secondary,
            row.date ? fmtDay(row.date) : "No date",
            row.kind === "draft" && row.typeName,
            challanYear(row, resetTypeIds),
            registerLotSummary(row.lots),
            row.cones > 0 && fmtCount(row.cones, "cone", "cones"),
          ]}
        />
        <RegisterCardActions>{menu(row)}</RegisterCardActions>
      </>
    ),
    [menu, openRow, resetTypeIds],
  );

  const tableHead = (
    <>
      {isDrafts ? (
        <SortableHeading
          column="partyName"
          sort={draftSort}
          onSortChange={setDraftSort}
        >
          Party
        </SortableHeading>
      ) : (
        <SortableHeading column="challanNo" sort={sort} onSortChange={setSort}>
          Challan / Party
        </SortableHeading>
      )}
      {isDrafts ? (
        <th scope="col">Type / Date</th>
      ) : (
        <SortableHeading column="date" sort={sort} onSortChange={setSort}>
          Date
        </SortableHeading>
      )}
      <th scope="col">Boxes</th>
      {isDrafts ? (
        <th scope="col" className="register-col-weight text-right">
          Net kg
        </th>
      ) : (
        <SortableHeading
          column="netKg"
          sort={sort}
          onSortChange={setSort}
          numeric
          className="register-col-weight text-right"
        >
          Net kg
        </SortableHeading>
      )}
      <th scope="col" className="register-col-actions text-right">
        Actions
      </th>
    </>
  );

  const headerActions = (
    <>
      <PageSettingsButton
        label="Challan settings"
        disabled={!companyId}
        onPreload={() => void ChallanTypesPage.preload().catch(() => {})}
        onClick={() => appendLayer({ kind: "types" })}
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
  );

  const savedInto = (index: number) => (savedTypeId?: string) => {
    if (savedTypeId) chooseList(savedTypeId);
    closeLayers(index);
  };

  const layerContent = (layer: ChallanLayer, index: number): ReactNode => {
    const saved = layer.kind === "view" || layer.kind === "job";
    const back = () =>
      index === 0 && saved && cameFrom !== null
        ? navigate(stepsBackTo(cameFrom))
        : closeLayers(index);
    if (!companyId)
      return (
        <WorkPage
          id="challan-missing"
          width="compact"
          title="Challans"
          onBack={back}
        >
          <CompanyNeeded />
        </WorkPage>
      );
    const listed =
      "id" in layer
        ? records.find((item) => item.id === layer.id)?.record
        : undefined;
    const challan = listed?.kind === "challan" ? listed : undefined;
    const jobWorkRecord = listed?.kind === "job_work" ? listed : undefined;
    switch (layer.kind) {
      case "types":
        return (
          <LazyWorkLayer
            title="Challan settings"
            skeleton={<ChallanTypesSkeleton onBack={back} />}
            onBack={back}
          >
            <ChallanTypesPage
              companyId={companyId}
              onBack={back}
              onAdd={() => appendLayer({ kind: "type-new" })}
              onOpen={(id) => appendLayer({ kind: "type", id })}
              onEdit={(id) => appendLayer({ kind: "type-edit", id })}
            />
          </LazyWorkLayer>
        );
      case "type-new":
        return (
          <LazyWorkLayer
            title="Add custom challan"
            skeleton={<ChallanTypeFormSkeleton onBack={back} />}
            onBack={back}
          >
            <ChallanTypeForm companyId={companyId} onBack={back} />
          </LazyWorkLayer>
        );
      case "type":
        return (
          <LazyWorkLayer
            title="Challan settings"
            skeleton={<ChallanTypeDetailsSkeleton onBack={back} />}
            onBack={back}
          >
            <ChallanTypeDetailsPage
              companyId={companyId}
              id={layer.id}
              onBack={back}
              onEdit={() => appendLayer({ kind: "type-edit", id: layer.id })}
              onDeleted={back}
            />
          </LazyWorkLayer>
        );
      case "type-edit":
        return (
          <LazyWorkLayer
            title="Challan settings"
            skeleton={
              <ChallanTypeFormSkeleton
                editing
                fixed={isFixedChallan(layer.id)}
                onBack={back}
              />
            }
            onBack={back}
          >
            <EditChallanTypePage
              companyId={companyId}
              id={layer.id}
              onBack={back}
            />
          </LazyWorkLayer>
        );
      case "job":
        return (
          <JobWorkViewLayer
            companyId={companyId}
            recordId={layer.id}
            title={
              jobWorkRecord &&
              slashTitle(
                (jobWorkRecord.makeChallan && jobWorkRecord.challanNo) ||
                  NO_CHALLAN_LABEL,
                jobWorkRecord.jobWorkerName,
              )
            }
            makeChallan={jobWorkRecord?.makeChallan}
            known={jobWorkRecord}
            paper
            onBack={back}
            onEdit={(seed) => {
              setEditSeed(seed);
              appendLayer({ kind: "job-edit", id: seed.record.id });
            }}
            onOpenRecord={(id) =>
              replaceLayers([...layers.slice(0, index), { kind: "job", id }])
            }
          />
        );
      case "job-edit":
        return (
          <JobWorkEditLayer
            companyId={companyId}
            recordId={layer.id}
            seed={editSeed}
            title={
              jobWorkRecord?.challanNo
                ? slashTitle(jobWorkRecord.challanNo, "Edit")
                : undefined
            }
            noChallan={jobWorkRecord && !jobWorkRecord.makeChallan}
            onBack={back}
            onSaved={savedInto(index)}
          />
        );
      case "view": {
        const title =
          challan && slashTitle(challan.challanNo, challan.partyName);
        const skeleton = <ChallanPaperSkeleton title={title} onBack={back} />;
        return (
          <ChallanRecordPage
            company={companyId}
            id={layer.id}
            seed={challan}
            onBack={back}
            skeleton={skeleton}
          >
            {(record) => (
              <LazyWorkLayer
                title={title ?? "Challan"}
                skeleton={skeleton}
                onBack={back}
              >
                <ChallanDetailsPage
                  record={record}
                  onBack={back}
                  onEdit={() => appendLayer({ kind: "edit", id: record.id })}
                  onDelete={(target: ChallanRecord) =>
                    deleteChallan({ kind: "challan", ...target })
                  }
                />
              </LazyWorkLayer>
            )}
          </ChallanRecordPage>
        );
      }
      case "edit": {
        const title = challan && slashTitle(challan.challanNo, "Edit");
        const skeleton = (
          <FormLayerSkeleton
            form={workFormForChallanType(challan?.challanType)}
            title={title}
            record={challan}
            editing
            onBack={back}
          />
        );
        return (
          <ChallanRecordPage
            company={companyId}
            id={layer.id}
            seed={challan}
            editing
            onBack={back}
            skeleton={skeleton}
          >
            {(record) => (
              <LazyWorkLayer
                title={title ?? "Challan"}
                width="wide"
                skeleton={skeleton}
                onBack={back}
              >
                <ChallanForm
                  companyId={companyId}
                  initialDraft={record}
                  onBack={back}
                  onSaved={savedInto(index)}
                  onPrintSaved={printSavedChallan}
                />
              </LazyWorkLayer>
            )}
          </ChallanRecordPage>
        );
      }
      case "draft":
        return (
          <ChallanDraftLayer
            companyId={companyId}
            id={layer.id}
            seed={drafts.find((item) => item.id === layer.id) ?? null}
            onBack={back}
            onSaved={savedInto(index)}
            onPrintSaved={printSavedChallan}
          />
        );
      case "new":
        return (
          <NewChallan
            companyId={companyId}
            handoff={handoff}
            onBack={() => (returnToCaller ? navigate(-1) : back())}
            onSaved={(savedTypeId) =>
              returnToCaller ? navigate(-1) : savedInto(index)(savedTypeId)
            }
            onPrintSaved={printSavedChallan}
          />
        );
    }
  };

  return (
    <>
      {dialog}
      <WorkLayerStack
        layers={layers.map((layer, index) => ({
          key: `${layer.kind}-${"id" in layer ? layer.id : index}`,
          content: layerContent(layer, index),
        }))}
      >
        <PageLayout>
          <PageHeader
            title="Challans"
            action={wide && companyId ? undefined : headerActions}
          />

          {!companyId ? (
            <CompanyNeeded />
          ) : (
            <section ref={registerSectionRef} className="register-section">
              <RegisterToolbar<ChallanListSortKey>
                loading={showRegisterLoading}
                error={showActiveError}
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
                onClearAll={clearAll}
                range={{
                  label: "Challan date",
                  value: range,
                  onChange: setRange,
                }}
                actions={wide ? headerActions : undefined}
                noun={isDrafts ? DRAFT_NOUN : CHALLAN_NOUN}
                lead={
                  chips.length > 0 && (
                    <SectionChips
                      label="Challan lists"
                      chips={chips}
                      value={activeList}
                      onChange={chooseList}
                    />
                  )
                }
              />

              <RegisterCard>
                {showActiveError ? (
                  <RegisterError
                    message={
                      isDrafts
                        ? "Could not load drafts. Check your connection and try again."
                        : "Could not load the challans. Check your connection and try again."
                    }
                    busy={draftsQuery.isFetching || recordsQuery.isFetching}
                    onRetry={() => {
                      if (!isDrafts) void recordsQuery.refetch();
                      if (isDrafts || draftsQuery.isError)
                        void draftsQuery.refetch();
                    }}
                  />
                ) : showRegisterLoading ? (
                  <RegisterRowsSkeleton
                    kind={isDrafts ? "challanDraft" : "challan"}
                    list={listKey}
                    label={isDrafts ? "Loading drafts…" : "Loading challans…"}
                  />
                ) : toolbarTotal === 0 ? (
                  <RegisterEmpty
                    icon={ReceiptText}
                    title={isDrafts ? "No drafts" : "No challans yet"}
                  />
                ) : activeRows.length === 0 ? (
                  <RegisterNoMatches onClear={clearAll} />
                ) : phone ? (
                  <RegisterCardList
                    rows={activeRows}
                    windowKey={windowKey}
                    list={listKey}
                    estimate={88}
                    render={renderCard}
                    footer={serverEnd}
                  />
                ) : (
                  <RegisterTableList
                    rows={activeRows}
                    windowKey={windowKey}
                    list={listKey}
                    label="Challan records"
                    kind={isDrafts ? "challanDraft" : "challan"}
                    head={tableHead}
                    render={renderRow}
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
