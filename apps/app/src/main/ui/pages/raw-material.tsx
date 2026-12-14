import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { useLiveSearchParams } from "@/ui/hooks/use-live-search-params";
import { useNavigate } from "react-router-dom";
import {
  Fragment,
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useInfiniteQuery, useQueries } from "@tanstack/react-query";

import {
  ArrowUpFromLine,
  Building2,
  RotateCcwClock,
  PackageOpen,
  Plus,
  Scale,
} from "lucide-react";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import type { RawEntry } from "@kataria-syntex/shared/business";
import type { RawStockSummary } from "@kataria-syntex/shared/raw-stock";
import type { JobSend, JobSource } from "@kataria-syntex/shared/job-work";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import {
  formatReceiptWeight,
  formatReceiptCounts,
} from "@kataria-syntex/app-core/receipt-weights";
import {
  registerPeriodBounds,
  type RawEntryFilters,
  type RawEntrySortKey,
  type RegisterSort,
} from "@kataria-syntex/app-core/registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastError, toastSuccess } from "@kataria-syntex/app-core/toast";

import { deleteRawEntry, fetchRawReceipt } from "@/lib/business-api";
import { jobSendFormDependenciesQuery } from "@/lib/job-sends-queries";
import {
  appQueryClient,
  registerAccountKey,
  registerScopeKey,
} from "@/lib/query";
import { invalidateOverviewQueries } from "@/lib/overview-queries";
import {
  rawReceiptQuery,
  rawRegisterPageQuery,
} from "@/lib/raw-register-queries";
import { useMasters } from "@/store/masters";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { fmtInt } from "@kataria-syntex/shared/format";
// The layers a register visit never paints: the receipt stock pages, the send
// form and the change history. Each one loads on its first open, behind the
// same work-layer skeleton it replaces. Measured on a direct cold load of this
// route, splitting them out saves about 55 kB; a visit that began on Home or
// Job Work may already hold modules they share, so its saving is smaller. The
// receipt form is not one of them: typing a receipt is the first job a stock
// entry starts with, and fetching its chunk there put a network round trip in
// front of an empty form.
const HistoryPage = lazy(() =>
  import("@/ui/components/history-page").then((module) => ({
    default: module.HistoryPage,
  })),
);
const RawStockPage = lazy(() =>
  import("@/ui/components/raw-stock-page").then((module) => ({
    default: module.RawStockPage,
  })),
);
const RawQualityStockPage = lazy(() =>
  import("@/ui/components/raw-quality-stock-page").then((module) => ({
    default: module.RawQualityStockPage,
  })),
);
const JobSendForm = lazy(() =>
  import("@/ui/components/job-send-form").then((module) => ({
    default: module.JobSendForm,
  })),
);
import { MoreMenu } from "@/ui/components/more-menu";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { MetricStrip } from "@/ui/components/metric-strip";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { RawMaterialDetailsPage } from "@/ui/components/raw-material-details";
import { RawMaterialFormPage } from "@/ui/components/raw-material-form";
import { nearestScrollContainer, WorkPage } from "@/ui/components/work-page";
import {
  RegisterBoard,
  RegisterViewControl,
  RegisterViewPanel,
  useRegisterView,
  type RegisterMove,
} from "@/ui/components/register-board";
import {
  parseWorkTaskStack,
  withWorkTaskStack,
  WORK_TASK_PARAM,
  type WorkTaskLayer,
} from "@/ui/lib/work-task-stack";
import { reestablishSaveTrap } from "@/ui/lib/save-guard";
import { useLayerScrollMemory } from "@/ui/lib/work-layers";
import { useRowFocusRecovery } from "@/ui/hooks/use-row-focus-recovery";
import { hasOpenWorkDialog } from "@/ui/components/work-tabs";
import { RawStockStatus } from "@/ui/components/raw-stock-facts";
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
  REGISTER_PERIOD_OPTIONS,
  RegisterFilterField,
  RegisterNoMatches,
  RegisterToolbar,
  RegisterVirtualSpacer,
  RegisterWindowRows,
  SortableHeading,
  TABLE_ROW_ESTIMATE,
  sameRegisterRecords,
  sameRegisterRows,
  useKeptRegisterRead,
  useRegisterWindow,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
import {
  RegisterServerEnd,
  RegisterServerStart,
} from "@/ui/components/register-server-end";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
import { RegisterRowsSkeleton } from "@/ui/components/register-loading";
import { WorkLayerSkeleton } from "@/ui/components/work-layer-skeleton";
import { Button } from "@/ui/components/ui/button";
import { Badge } from "@/ui/components/ui/badge";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { PagePrimaryAction } from "@/ui/components/page-primary-action";
import { toast } from "@/ui/components/toast";
import { ThinCreateDialog } from "@/ui/components/ui/picker";
import { cn } from "@/ui/lib/cn";
import { referenceLabel } from "@/ui/lib/reference-label";

const EMPTY_STOCK: Record<string, RawStockSummary> = {};
const EMPTY_ENTRIES: RawEntry[] = [];
const EMPTY_FILTERS: RawEntryFilters = {
  supplierId: "",
  ownerId: "",
  denier: "",
  period: "all",
};
const DEFAULT_SORT: RegisterSort<RawEntrySortKey> = {
  key: "date",
  direction: "desc",
};
const SORT_OPTIONS: RegisterSortOption<RawEntrySortKey>[] = [
  { label: "Date: newest first", sort: DEFAULT_SORT },
  { label: "Date: oldest first", sort: { key: "date", direction: "asc" } },
  {
    label: "Sender: A to Z",
    sort: { key: "supplierName", direction: "asc" },
  },
  {
    label: "Sender: Z to A",
    sort: { key: "supplierName", direction: "desc" },
  },
  { label: "Lot: A to Z", sort: { key: "lotNo", direction: "asc" } },
  { label: "Lot: Z to A", sort: { key: "lotNo", direction: "desc" } },
  { label: "Owner: A to Z", sort: { key: "ownerName", direction: "asc" } },
  { label: "Owner: Z to A", sort: { key: "ownerName", direction: "desc" } },
  {
    label: "Received net kg: low to high",
    sort: { key: "netKg", direction: "asc" },
  },
  {
    label: "Received net kg: high to low",
    sort: { key: "netKg", direction: "desc" },
  },
];

const RAW_COLUMNS = [
  { id: "check", label: "Stock check needed" },
  { id: "available", label: "Available" },
  { id: "empty", label: "No remaining stock" },
  { id: "unavailable", label: "Stock unavailable" },
];
const nameOrder = new Intl.Collator("en-IN", {
  numeric: true,
  sensitivity: "base",
});
const denierOrder = new Intl.Collator("en-IN", { numeric: true });

function rawColumn(summary: RawStockSummary | undefined) {
  if (!summary) return "unavailable";
  if (summary.requiresCheck) return "check";
  if (summary.allMaterialMoved || summary.availableKg === 0) return "empty";
  return "available";
}

function rawName(entry: RawEntry) {
  if (entry.entryKind === "opening_stock") {
    return entry.lotNo ? `Opening stock · Lot ${entry.lotNo}` : "Opening stock";
  }
  return entry.lotNo ? `Lot ${entry.lotNo}` : (entry.supplierName ?? "receipt");
}

/** The name is the one link into a receipt, and it opens the read-first page. */
function rawDisplayTitle(entry: RawEntry) {
  if (entry.entryKind === "opening_stock") {
    return {
      text: "Opening stock",
      muted: false,
      ariaLabel: "Details for opening stock",
    };
  }
  return {
    text: entry.supplierName ?? "No sender recorded",
    muted: !entry.supplierName,
    ariaLabel: `Details for ${entry.supplierName ?? "receipt"}`,
  };
}

function rawReferenceFacts(entry: RawEntry) {
  const refs: { prefix: string; value: string; text: string }[] = [];
  const add = (label: string, value: string | null) => {
    if (value) refs.push({ value, ...referenceLabel(label, value) });
  };
  add("DO", entry.doNo);
  add("Challan", entry.challanNo);
  add("Inv", entry.invoiceNo);
  return refs;
}

function RawReceiptWeight({
  entry,
  stock,
  inTable = false,
}: {
  entry: RawEntry;
  stock: RawStockSummary | undefined;
  inTable?: boolean;
}) {
  const showAvailable =
    !stock || (!stock.requiresCheck && stock.availableKg !== entry.netKg);
  return (
    <div className="receipt-weight">
      <p className="receipt-weight-value">
        {entry.netKg === null ? (
          "Unknown"
        ) : (
          <span className="receipt-weight-number">
            {fmtKg(entry.netKg)}
            {!inTable && <span className="receipt-weight-unit">kg</span>}
          </span>
        )}
      </p>
      {showAvailable && (
        <p className="receipt-weight-stock">
          Available:{" "}
          <span className="inline-block">
            {stock
              ? stock.availableKg === null
                ? "Unknown"
                : formatReceiptWeight(stock.availableKg)
              : "Unavailable"}
          </span>
        </p>
      )}
    </div>
  );
}

/** null for a new receipt or aggregate view; otherwise the record the layer needs. */
function layerEntryId(layer: WorkTaskLayer): string | null {
  if (layer.kind === "receipt") {
    return layer.mode === "edit" ? layer.id : null;
  }
  if (layer.kind === "quality-stock") return null;
  return layer.id;
}

const ReceiptRegisterRow = memo(function ReceiptRegisterRow({
  entry,
  index,
  isLast,
  start,
  measure,
  summary,
  openDetail,
  rawActions,
}: {
  entry: RawEntry;
  index: number;
  isLast: boolean;
  start?: number;
  measure: (element: HTMLElement | null) => void;
  summary: RawStockSummary | undefined;
  openDetail: (entry: RawEntry) => void;
  rawActions: (entry: RawEntry) => readonly RegisterAction[];
}) {
  const counts = formatReceiptCounts(entry);
  const actions = rawActions(entry);
  const title = rawDisplayTitle(entry);
  const refs = rawReferenceFacts(entry);
  // The footer carries a status line only when one of these tags renders:
  // opening stock, a credit note, party yarn or a real stock problem.
  const hasStatusTags =
    entry.entryKind === "opening_stock" ||
    entry.creditNoteWithStock ||
    entry.ownerType === "party" ||
    (summary !== undefined &&
      (summary.requiresCheck ||
        (summary.differenceKg !== null && summary.differenceKg !== 0)));
  if (start !== undefined) {
    return (
      <li
        data-index={index}
        data-last={isLast ? "" : undefined}
        ref={measure}
        className="receipt-card"
        style={{
          transform: `translateY(${start}px)`,
        }}
      >
        <RegisterCardHeader
          quantity={<RawReceiptWeight entry={entry} stock={summary} />}
        >
          <button
            type="button"
            aria-label={title.ariaLabel}
            onClick={() => openDetail(entry)}
            className={cn(
              "receipt-title text-left",
              title.muted && "record-link-muted",
            )}
          >
            {title.text}
          </button>
        </RegisterCardHeader>
        <RegisterCardFacts
          facts={[
            entry.lotNo && `Lot ${entry.lotNo}`,
            fmtDay(entry.date),
            entry.denier,
            ...refs.map((ref) => ref.text),
            entry.ownerName,
          ]}
        />
        {(counts || entry.notes) && (
          <div className="receipt-meta">
            {counts && <p className="tabular-nums">{counts}</p>}
            {entry.notes && <p className="line-clamp-2">{entry.notes}</p>}
          </div>
        )}
        <RegisterCardActions
          status={
            hasStatusTags ? (
              <>
                {entry.entryKind === "opening_stock" && (
                  <Badge variant="secondary" className="status-badge">
                    Opening stock
                  </Badge>
                )}
                {entry.creditNoteWithStock && (
                  <Badge variant="secondary" className="status-badge">
                    Credit note
                  </Badge>
                )}
                {entry.ownerType === "party" && (
                  <Badge variant="secondary" className="status-badge">
                    Party&apos;s yarn
                  </Badge>
                )}
                {summary && <RawStockStatus stock={summary} />}
              </>
            ) : undefined
          }
        >
          <RegisterActions
            record={rawName(entry)}
            actions={actions}
            layout="card"
          />
        </RegisterCardActions>
      </li>
    );
  }
  return (
    <tr
      data-index={index}
      ref={measure}
      className="group/receipt"
      data-opens-record=""
    >
      <td>
        <div className="min-w-0">
          <button
            type="button"
            aria-label={title.ariaLabel}
            onClick={() => openDetail(entry)}
            className={cn("record-link", title.muted && "record-link-muted")}
          >
            {title.text}
          </button>
          {(refs.length > 0 ||
            entry.entryKind === "opening_stock" ||
            entry.creditNoteWithStock) && (
            <p className="table-secondary flex flex-wrap items-center gap-x-2 gap-y-1">
              {entry.entryKind === "opening_stock" && (
                <Badge variant="secondary" className="status-badge">
                  Opening stock
                </Badge>
              )}
              {entry.creditNoteWithStock && (
                <Badge variant="secondary" className="status-badge">
                  Credit note
                </Badge>
              )}
              {/* References run as one list separated by middle dots, the
                  same reading order the phone card gives them. */}
              {refs.map((ref, index) => (
                <Fragment key={`${ref.prefix}:${ref.value}`}>
                  {index > 0 && "·"}
                  <span>
                    {ref.prefix && `${ref.prefix} `}
                    <span className="record-id">{ref.value}</span>
                  </span>
                </Fragment>
              ))}
            </p>
          )}
          {entry.notes && (
            <p className="table-secondary line-clamp-2">{entry.notes}</p>
          )}
          <p className="table-owner table-owner-secondary table-secondary">
            <span className="record-owner-name">{entry.ownerName}</span>
            {entry.ownerType === "party" && (
              <Badge variant="secondary" className="status-badge">
                Party&apos;s yarn
              </Badge>
            )}
          </p>
        </div>
      </td>
      <td>
        <p className="record-id text-(length:--text-body) text-foreground">
          {entry.lotNo ?? "-"}
        </p>
        {entry.denier && (
          <p className="mt-0.5 text-(length:--text-meta) text-muted-foreground">
            {entry.denier}
          </p>
        )}
        {counts && (
          // One count keeps one line: `20 bags × 42.8 kg` never breaks after
          // its `×`, while the separator still lets a longer set of counts
          // wrap between facts. The no-break space holds the dot to the fact
          // before it, so a wrapped line opens with a word, never a dot.
          <p className="mt-0.5 text-(length:--text-meta) tabular-nums text-muted-foreground">
            {counts.split(" · ").map((count, index) => (
              <Fragment key={index}>
                {index > 0 && "\u00a0· "}
                <span className="whitespace-nowrap">{count}</span>
              </Fragment>
            ))}
          </p>
        )}
      </td>
      <td className="register-owner-cell">
        <div className="table-owner">
          <span className="record-owner-name text-(length:--text-body) text-muted-foreground">
            {entry.ownerName}
          </span>
          {entry.ownerType === "party" && (
            <Badge variant="secondary" className="status-badge">
              Party&apos;s yarn
            </Badge>
          )}
        </div>
      </td>
      <td className="text-(length:--text-body) whitespace-nowrap tabular-nums text-muted-foreground">
        {fmtDay(entry.date)}
      </td>
      <td className="text-right text-(length:--text-body) font-semibold tabular-nums text-foreground">
        <RawReceiptWeight entry={entry} stock={summary} inTable />
        {summary && (
          <RawStockStatus
            stock={summary}
            className="status-badge mt-1 ml-auto flex w-fit whitespace-normal"
          />
        )}
      </td>
      <td className="register-col-actions" data-actions="">
        <div className="register-row-actions">
          <RegisterActions
            record={rawName(entry)}
            actions={actions}
            layout="row"
          />
        </div>
      </td>
    </tr>
  );
});

/** Owns the phone card virtualizer so scrolling never re-renders RawMaterialPage chrome. */
const RawMaterialCardList = memo(function RawMaterialCardList({
  entries,
  windowKey,
  stock,
  openDetail,
  rawActions,
}: {
  entries: readonly RawEntry[];
  windowKey: string;
  stock: Record<string, RawStockSummary>;
  openDetail: (entry: RawEntry) => void;
  rawActions: (entry: RawEntry) => readonly RegisterAction[];
}) {
  const listRef = useRef<HTMLUListElement | null>(null);
  const cardsWindow = useRegisterWindow(entries, listRef, 132, {
    enabled: true,
    anchorIsList: true,
    windowKey,
  });
  const cardsItems = cardsWindow.getVirtualItems();
  const cardsHeight = cardsWindow.getTotalSize();
  return (
    <ul
      ref={listRef}
      className="receipt-cards register-virtual-list"
      style={{ height: cardsHeight }}
    >
      {cardsItems.map((virtualRow) => {
        const entry = entries[virtualRow.index];
        return (
          <ReceiptRegisterRow
            key={entry.id}
            entry={entry}
            index={virtualRow.index}
            isLast={virtualRow.index === entries.length - 1}
            start={virtualRow.start}
            measure={cardsWindow.measureElement}
            summary={stock[entry.id]}
            openDetail={openDetail}
            rawActions={rawActions}
          />
        );
      })}
    </ul>
  );
});

/** Owns the wide table virtualizer so scrolling never re-renders RawMaterialPage chrome. */
const RawMaterialTableList = memo(function RawMaterialTableList({
  entries,
  windowKey,
  activeCompanyName,
  sort,
  onSortChange,
  stock,
  openDetail,
  rawActions,
  footer,
}: {
  entries: readonly RawEntry[];
  windowKey: string;
  activeCompanyName: string | undefined;
  sort: RegisterSort<RawEntrySortKey>;
  onSortChange: (next: RegisterSort<RawEntrySortKey>) => void;
  stock: Record<string, RawStockSummary>;
  openDetail: (entry: RawEntry) => void;
  rawActions: (entry: RawEntry) => readonly RegisterAction[];
  footer: ReactNode;
}) {
  const listRef = useRef<HTMLTableSectionElement | null>(null);
  const tableWindow = useRegisterWindow(entries, listRef, TABLE_ROW_ESTIMATE, {
    enabled: true,
    anchorIsList: true,
    windowKey,
  });
  const tableItems = tableWindow.getVirtualItems();
  const tableBottom =
    tableWindow.getTotalSize() - (tableItems.at(-1)?.end ?? 0);
  return (
    <RegisterTable
      label="Raw material records"
      criteriaKey={windowKey}
      footer={footer}
    >
      <table className="data-table raw-material-table">
        <caption className="sr-only">
          Raw material received
          {activeCompanyName ? ` for ${activeCompanyName}` : ""}
        </caption>
        <thead>
          <tr>
            <SortableHeading
              column="supplierName"
              sort={sort}
              onSortChange={onSortChange}
            >
              Sender
            </SortableHeading>
            <SortableHeading
              column="lotNo"
              sort={sort}
              onSortChange={onSortChange}
              className="register-col-lot"
            >
              Lot / denier
            </SortableHeading>
            <SortableHeading
              column="ownerName"
              sort={sort}
              onSortChange={onSortChange}
              className="register-col-owner register-owner-cell"
            >
              Owner
            </SortableHeading>
            <SortableHeading
              column="date"
              sort={sort}
              onSortChange={onSortChange}
              className="register-col-date"
            >
              Date
            </SortableHeading>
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
              const entry = entries[virtualRow.index];
              return (
                <ReceiptRegisterRow
                  key={entry.id}
                  entry={entry}
                  index={virtualRow.index}
                  isLast={virtualRow.index === entries.length - 1}
                  measure={tableWindow.measureElement}
                  summary={stock[entry.id]}
                  openDetail={openDetail}
                  rawActions={rawActions}
                />
              );
            }}
          />
          <RegisterVirtualSpacer height={tableBottom} colSpan={6} />
        </tbody>
      </table>
    </RegisterTable>
  );
});

export function RawMaterialPage() {
  const navigate = useNavigate();
  const user = useAuth((state) => state.user);
  const canManage = canWork(user, "receipts.manage");
  const canSend = canWork(user, "job_work.manage");
  const { view, setView } = useRegisterView();
  const [params, setParams] = useLiveSearchParams();
  const requestedEntryId = params.get("entry");
  const companiesLoaded = useMasters((s) => s.companiesLoaded);
  const companies = useMasters((s) => s.companies);
  const activeCompanyId = useMasters((s) => s.activeCompanyId);
  const addCompany = useMasters((s) => s.addCompany);

  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [sort, setSort] = useState(DEFAULT_SORT);
  const [mastersError, setMastersError] = useState<string | null>(null);
  const [companyOpen, setCompanyOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const deletingRef = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const registerTitleRef = useRef<HTMLHeadingElement>(null);
  const { confirm, dialog } = useConfirm();
  const account = registerAccountKey(user);
  const searchQuery = useDebouncedValue(search);
  const period = registerPeriodBounds(filters.period);
  const options = rawRegisterPageQuery(account, activeCompanyId, {
    q: searchQuery.trim().slice(0, 1000) || undefined,
    supplier: filters.supplierId || undefined,
    owner: filters.ownerId || undefined,
    denier: filters.denier || undefined,
    first: period?.first,
    last: period?.last,
    sort: sort.key,
    direction: sort.direction,
  });
  const register = useInfiniteQuery({
    ...options,
    enabled: account !== null && activeCompanyId !== null,
    placeholderData: (previous, query) =>
      query?.queryKey[1] === account && query.queryKey[2] === activeCompanyId
        ? previous
        : undefined,
  });
  const pages = register.data?.pages;
  const firstPage = pages?.[0];
  const summary = firstPage?.summary;
  const [cachedFacets, setCachedFacets] = useState<{
    key: string;
    facets: NonNullable<NonNullable<typeof firstPage>["facets"]>;
  } | null>(null);
  const facetCompanyKey = registerScopeKey(account, activeCompanyId);
  const pageFacets = pages?.find((page) => page.facets)?.facets;
  if (
    pageFacets &&
    (cachedFacets?.key !== facetCompanyKey ||
      cachedFacets.facets !== pageFacets)
  ) {
    setCachedFacets({ key: facetCompanyKey, facets: pageFacets });
  }
  const activeFacets =
    pageFacets ??
    (cachedFacets?.key === facetCompanyKey ? cachedFacets.facets : undefined);
  // A read that reloads repeats most of the rows already on screen. Keeping
  // the array is what keeps the mounted rows and their stock summaries in
  // place across a refresh that changed nothing visible.
  const loadedRows = useMemo(() => {
    if (!pages) return null;
    return [
      ...new Map(
        pages.flatMap((page) => page.entries).map((entry) => [entry.id, entry]),
      ).values(),
    ];
  }, [pages]);
  const registerRows = useKeptRegisterRead(loadedRows, sameRegisterRows);
  const entries =
    registerRows ??
    (companiesLoaded && !activeCompanyId ? EMPTY_ENTRIES : null);
  const loadedStock = useMemo(
    () =>
      pages
        ? (Object.assign(
            {},
            ...pages.map((page) => page.stock),
          ) as typeof EMPTY_STOCK)
        : EMPTY_STOCK,
    [pages],
  );
  const stock = useKeptRegisterRead(loadedStock, sameRegisterRecords);
  const loadError =
    register.error && !register.isFetchNextPageError
      ? friendlyError(register.error, "Could not load entries.")
      : mastersError;

  const loadMasters = useCallback(async () => {
    try {
      await useMasters.getState().load();
      setMastersError(null);
    } catch (err) {
      setMastersError(friendlyError(err, "Could not load your companies."));
    }
  }, []);

  const refreshEntries = useCallback(async () => {
    if (registerAccountKey(useAuth.getState().user) !== account) return;
    const filters = { queryKey: ["raw-material", account, activeCompanyId] };
    await appQueryClient.cancelQueries(filters);
    await appQueryClient.invalidateQueries(filters);
    void invalidateOverviewQueries(account, activeCompanyId);
  }, [account, activeCompanyId]);
  const entriesSaved = useCallback(() => {
    void refreshEntries();
  }, [refreshEntries]);

  // Reference data once per visit; a failure keeps its message until retry.
  useEffect(() => {
    void loadMasters();
  }, [loadMasters]);

  const resetCompany = useRef(activeCompanyId);
  useEffect(() => {
    if (resetCompany.current === activeCompanyId) return;
    resetCompany.current = activeCompanyId;
    setSearch("");
    setFilters(EMPTY_FILTERS);
    setSort(DEFAULT_SORT);
  }, [activeCompanyId]);

  // The task stack is derived from the URL: every layer an open page needs
  // is right here, including on a reload. Layers whose record vanished are
  // dropped with their nested pages.
  const layers = useMemo(
    () => parseWorkTaskStack(params.get(WORK_TASK_PARAM)),
    [params],
  );
  const entryById = useMemo(
    () => new Map((entries ?? []).map((entry) => [entry.id, entry])),
    [entries],
  );
  const detailIds = [
    ...new Set([
      requestedEntryId,
      ...layers.map((layer) =>
        layer.kind === "send" ? null : layerEntryId(layer),
      ),
    ]),
  ].filter((id): id is string => Boolean(id) && !entryById.has(id ?? ""));
  const details = useQueries({
    queries: detailIds.map((id) => ({
      ...rawReceiptQuery(account, activeCompanyId, id),
      enabled: Boolean(account && activeCompanyId),
    })),
  });
  const detailById = new Map(
    detailIds.map((id, index) => [id, details[index]]),
  );
  const requested = requestedEntryId
    ? (entryById.get(requestedEntryId) ??
      detailById.get(requestedEntryId)?.data?.entry)
    : undefined;
  const requestedError = requestedEntryId
    ? detailById.get(requestedEntryId)?.error
    : null;

  useLayerScrollMemory(rootRef, layers.length);
  const suppressLayerFocusRef = useRef<() => boolean>(() => false);

  // After a layer closes, focus the page that is now on top (the register
  // or the parent task page), unless a confirmation dialog owns focus.
  const focusDepth = useRef(0);
  useLayoutEffect(() => {
    const previous = focusDepth.current;
    focusDepth.current = layers.length;
    if (layers.length >= previous) return;
    if (hasOpenWorkDialog() || suppressLayerFocusRef.current()) return;
    const container = nearestScrollContainer(rootRef.current);
    const target =
      Array.from(
        container?.querySelectorAll<HTMLElement>(
          "[data-work-page] .page-title",
        ) ?? [],
      ).find((element) => element.getClientRects().length > 0) ??
      container?.querySelector<HTMLElement>(".page-title");
    target?.focus({ preventScroll: true });
  }, [layers]);

  const appendLayer = useCallback(
    (layer: WorkTaskLayer) => {
      setParams(
        (current) =>
          withWorkTaskStack(current, [
            ...parseWorkTaskStack(current.get(WORK_TASK_PARAM)),
            layer,
          ]),
        { replace: false },
      );
      reestablishSaveTrap();
    },
    [setParams],
  );

  const closeLayers = useCallback(
    (index: number) => {
      setParams(
        (current) =>
          withWorkTaskStack(
            current,
            parseWorkTaskStack(current.get(WORK_TASK_PARAM)).slice(0, index),
          ),
        { replace: true },
      );
      reestablishSaveTrap();
    },
    [setParams],
  );

  useEffect(() => {
    if (!requestedEntryId || (!requested && !requestedError)) return;
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("entry");
        if (!requested) {
          toastError(
            friendlyError(
              requestedError,
              "That receipt isn't available anymore.",
            ),
          );
          return next;
        }
        const stack = parseWorkTaskStack(next.get(WORK_TASK_PARAM));
        // A receipt link opens the read-first receipt page, like its name
        // in the register does.
        const hasReceipt = stack.some(
          (layer) =>
            layer.kind === "receipt" || layer.kind === "receipt-detail",
        );
        return withWorkTaskStack(next, [
          ...stack,
          ...(hasReceipt
            ? []
            : [{ kind: "receipt-detail", id: requested.id } as const]),
        ]);
      },
      { replace: true },
    );
    reestablishSaveTrap();
  }, [requested, requestedError, requestedEntryId, setParams]);

  const retry = () => {
    setMastersError(null);
    if (activeCompanyId) void register.refetch();
    void loadMasters();
  };

  const openCreate = () => {
    appendLayer({ kind: "receipt", mode: "new" });
  };

  const openOpening = () => {
    appendLayer({ kind: "receipt", mode: "opening" });
  };

  const openQualityStock = () => {
    appendLayer({ kind: "quality-stock" });
  };

  const openEdit = useCallback(
    (entry: RawEntry) => {
      appendLayer({ kind: "receipt", mode: "edit", id: entry.id });
    },
    [appendLayer],
  );

  /** The register name opens the read-first page, not the edit form. */
  const openDetail = useCallback(
    (entry: RawEntry) => {
      appendLayer({ kind: "receipt-detail", id: entry.id });
    },
    [appendLayer],
  );

  const filteredEntries = entries ?? EMPTY_ENTRIES;
  const registerSectionRef = useRef<HTMLElement>(null);
  const { recoverRowFocus, hasPendingRowFocus } = useRowFocusRecovery(
    filteredEntries,
    registerSectionRef,
    { paused: layers.length > 0 },
  );
  suppressLayerFocusRef.current = hasPendingRowFocus;
  const onDelete = useCallback(
    async (entry: RawEntry) => {
      if (deletingRef.current) return;
      deletingRef.current = true;
      try {
        await confirm({
          title: `Delete ${entry.entryKind === "opening_stock" ? "opening stock" : (entry.supplierName ?? "receipt")}${entry.lotNo ? ` · Lot ${entry.lotNo}` : ""} · ${formatReceiptWeight(entry.netKg)}?`,
          description:
            "It moves to the Recycle bin for 30 days, and its stock leaves with it.",
          confirmLabel: "Delete",
          destructive: true,
          onConfirm: async () => {
            setDeleting(true);
            try {
              await deleteRawEntry(entry.id);
              recoverRowFocus(entry.id);
              toastSuccess("Entry deleted");
              closeLayers(0);
              void refreshEntries();
            } catch (err) {
              toastError("Could not delete entry", friendlyError(err));
              throw err;
            } finally {
              setDeleting(false);
            }
          },
        });
      } finally {
        deletingRef.current = false;
      }
    },
    [closeLayers, confirm, recoverRowFocus, refreshEntries],
  );
  const deleteEntry = useCallback(
    (entry: RawEntry) => {
      void onDelete(entry);
    },
    [onDelete],
  );
  // The form page is memoized, so every callback it receives keeps its
  // identity while the layer stack re-renders around it.
  const layerBacks = useMemo(
    () => layers.map((_, index) => () => closeLayers(index)),
    [closeLayers, layers],
  );
  const openStockFor = useCallback(
    (entry: RawEntry) => {
      appendLayer({ kind: "stock", id: entry.id });
    },
    [appendLayer],
  );

  const viewKey = JSON.stringify(options.queryKey);
  const phone = useFormFactor();
  const presentation = view === "board" ? "board" : phone ? "cards" : "table";
  const sentinelRef = useRef<HTMLDivElement>(null);
  const revealStart = (
    <RegisterServerStart
      active={
        register.hasPreviousPage &&
        !register.isPlaceholderData &&
        layers.length === 0
      }
      loading={register.isFetchingPreviousPage}
      error={register.isFetchPreviousPageError ? register.error : null}
      load={register.fetchPreviousPage}
      version={filteredEntries.length}
    />
  );
  const revealEnd = (
    <RegisterServerEnd
      sentinelRef={sentinelRef}
      active={
        register.hasNextPage &&
        !register.isPlaceholderData &&
        layers.length === 0
      }
      loading={register.isFetchingNextPage}
      error={register.isFetchNextPageError ? register.error : null}
      load={register.fetchNextPage}
      shown={filteredEntries.length}
      total={summary?.count ?? 0}
    />
  );
  const filterOptions = useMemo(() => {
    const suppliers = new Map<string, string>();
    const owners = new Map<string, string>();
    const deniers = new Set<string>();
    for (const item of activeFacets?.suppliers ?? [])
      suppliers.set(item.id, item.name);
    for (const item of activeFacets?.owners ?? [])
      owners.set(item.id, item.name);
    for (const value of activeFacets?.deniers ?? []) deniers.add(value);
    const named = (values: Map<string, string>) =>
      [...values]
        .map(([value, label]) => ({ value, label }))
        .sort((a, b) => nameOrder.compare(a.label, b.label));
    return {
      suppliers: [{ value: "", label: "All senders" }, ...named(suppliers)],
      owners: [{ value: "", label: "All owners" }, ...named(owners)],
      deniers: [
        { value: "", label: "All deniers" },
        ...[...deniers]
          .sort(denierOrder.compare)
          .map((value) => ({ value, label: value })),
      ],
    };
  }, [activeFacets]);
  const activeFilters = useMemo(
    () => [
      ...(filters.supplierId
        ? [
            {
              key: "supplier",
              label: `Sender: ${filterOptions.suppliers.find((option) => option.value === filters.supplierId)?.label ?? filters.supplierId}`,
              onRemove: () =>
                setFilters((current) => ({ ...current, supplierId: "" })),
            },
          ]
        : []),
      ...(filters.ownerId
        ? [
            {
              key: "owner",
              label: `Owner: ${filterOptions.owners.find((option) => option.value === filters.ownerId)?.label ?? filters.ownerId}`,
              onRemove: () =>
                setFilters((current) => ({ ...current, ownerId: "" })),
            },
          ]
        : []),
      ...(filters.denier
        ? [
            {
              key: "denier",
              label: `Denier: ${filters.denier}`,
              onRemove: () =>
                setFilters((current) => ({ ...current, denier: "" })),
            },
          ]
        : []),
      ...(filters.period !== "all"
        ? [
            {
              key: "period",
              label: `Received: ${REGISTER_PERIOD_OPTIONS.find((option) => option.value === filters.period)?.label}`,
              onRemove: () =>
                setFilters((current) => ({ ...current, period: "all" })),
            },
          ]
        : []),
    ],
    [filters, filterOptions],
  );
  const clearFilters = useCallback(() => setFilters(EMPTY_FILTERS), []);
  const clearAll = useCallback(() => {
    setSearch("");
    setFilters(EMPTY_FILTERS);
  }, []);
  const weights = summary ?? { knownKg: 0, unweighedCount: 0 };
  const supplierCount = summary?.supplierCount ?? 0;
  const metrics = useMemo(
    () => [
      {
        label: weights.unweighedCount ? "Known received" : "Total received",
        value: entries === null ? undefined : fmtKg(weights.knownKg),
        unit: "kg",
        detail: weights.unweighedCount
          ? `${weights.unweighedCount} ${weights.unweighedCount === 1 ? "receipt has" : "receipts have"} unknown weight.`
          : undefined,
      },
      {
        label: "Receipts",
        singular: "Receipt",
        value: entries === null ? undefined : fmtInt(summary?.count ?? 0),
      },
      {
        label: "Senders",
        singular: "Sender",
        value: entries === null ? undefined : fmtInt(supplierCount),
      },
    ],
    [
      entries,
      weights.knownKg,
      weights.unweighedCount,
      summary?.count,
      supplierCount,
    ],
  );
  const activeCompanyName = useMemo(
    () => companies.find((company) => company.id === activeCompanyId)?.name,
    [companies, activeCompanyId],
  );
  const noCompany = companiesLoaded && companies.length === 0;
  const hasEntries = Boolean(summary?.total);
  const rawMoves = useCallback(
    (entry: RawEntry): RegisterMove[] => {
      const group = rawColumn(stock[entry.id]);
      if (group === "check" && canManage)
        return [
          {
            targetId: "available",
            label: "Check remaining stock",
            onMove: () => appendLayer({ kind: "check", id: entry.id }),
          },
        ];
      if (group === "available" && canSend)
        return [
          {
            targetId: "empty",
            label: "Send to job worker",
            onMove: () => appendLayer({ kind: "send", id: entry.id }),
          },
        ];
      return [];
    },
    [stock, canManage, canSend, appendLayer],
  );
  const rawActions = useCallback(
    (entry: RawEntry): RegisterAction[] => {
      const group = rawColumn(stock[entry.id]);
      const name = rawName(entry);
      const list: RegisterAction[] = [];
      if (group === "check" && canManage) {
        list.push({
          label: "Check stock",
          name: `Check stock for ${name}`,
          icon: Scale,
          title: "Check remaining stock",
          onSelect: () => appendLayer({ kind: "check", id: entry.id }),
        });
      } else if (group === "available" && canSend) {
        list.push({
          label: "Send",
          name: `Send ${name}`,
          icon: ArrowUpFromLine,
          title: "Send to job worker",
          onSelect: () => appendLayer({ kind: "send", id: entry.id }),
        });
      }
      list.push(
        {
          label: "Stock",
          name: `Stock for ${entry.lotNo ?? (entry.entryKind === "opening_stock" ? "opening stock" : (entry.supplierName ?? "receipt"))}`,
          icon: Scale,
          title: "Stock checks and corrections",
          onSelect: () => appendLayer({ kind: "stock", id: entry.id }),
        },
        {
          label: "History",
          name: `Change history for ${entry.entryKind === "opening_stock" ? "opening stock" : (entry.supplierName ?? "receipt")}`,
          icon: RotateCcwClock,
          title: "Entry history",
          onSelect: () => appendLayer({ kind: "history", id: entry.id }),
        },
      );
      return list;
    },
    [stock, canManage, canSend, appendLayer],
  );
  const columnFor = useCallback(
    (entry: RawEntry) => rawColumn(stock[entry.id]),
    [stock],
  );
  const boardCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    if (view === "board") {
      for (const entry of filteredEntries) {
        const column = columnFor(entry);
        counts[column] = (counts[column] ?? 0) + 1;
      }
    }
    return counts;
  }, [view, filteredEntries, columnFor]);
  const boardColumns = useMemo(
    () =>
      RAW_COLUMNS.filter(
        (column) => column.id !== "unavailable" || boardCounts.unavailable > 0,
      ),
    [boardCounts.unavailable],
  );

  const renderBoardCard = useCallback(
    (entry: RawEntry) => {
      const summary = stock[entry.id];
      const title = rawDisplayTitle(entry);
      const refs = rawReferenceFacts(entry);
      const statusBadges = (
        <>
          {entry.entryKind === "opening_stock" && (
            <Badge variant="secondary" className="status-badge">
              Opening stock
            </Badge>
          )}
          {entry.creditNoteWithStock && (
            <Badge variant="secondary" className="status-badge">
              Credit note
            </Badge>
          )}
          {summary &&
            !summary.requiresCheck &&
            summary.differenceKg !== null &&
            summary.differenceKg !== 0 && <RawStockStatus stock={summary} />}
        </>
      );
      return {
        title: (
          <button
            type="button"
            className={cn("record-link", title.muted && "record-link-muted")}
            aria-label={title.ariaLabel}
            onClick={() => openDetail(entry)}
          >
            {title.text}
          </button>
        ),
        titleText: title.text,
        meta: [
          entry.lotNo && `Lot ${entry.lotNo}`,
          entry.denier,
          ...refs.map((ref) => ref.text),
        ]
          .filter(Boolean)
          .join(" · "),
        quantity: !summary
          ? "Stock unavailable"
          : summary.requiresCheck
            ? "Check stock before moving"
            : summary.availableKg === null
              ? "Available: Unknown"
              : `Available: ${fmtKg(summary.availableKg)} kg`,
        detail: `${entry.ownerName} · ${fmtDay(entry.date)}`,
        status:
          entry.entryKind === "opening_stock" ||
          entry.creditNoteWithStock ||
          (summary &&
            !summary.requiresCheck &&
            summary.differenceKg !== null &&
            summary.differenceKg !== 0)
            ? statusBadges
            : undefined,
      };
    },
    [stock, openDetail],
  );
  const canAddCompany = noCompany && canWork(user, "masters.manage");
  // The header action mounts from the first frame: withholding it until the
  // masters load shifted the wide header once they arrived. The buttons wait
  // for the active company instead, like every register's create action.
  const action = noCompany ? (
    canAddCompany ? (
      <PagePrimaryAction
        onClick={() => setCompanyOpen(true)}
        icon={<Plus aria-hidden />}
        label="Add company"
        title="Add company"
      />
    ) : undefined
  ) : (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <MoreMenu
        label="More raw material actions"
        items={[
          {
            id: "quality-stock",
            label: "Stock by quality",
            disabled: !activeCompanyId,
            onSelect: openQualityStock,
          },
          ...(canManage
            ? [
                {
                  id: "opening-stock",
                  label: "Opening stock",
                  disabled: !activeCompanyId,
                  onSelect: openOpening,
                },
              ]
            : []),
        ]}
      />
      {canManage && (
        <PagePrimaryAction
          disabled={!activeCompanyId}
          onClick={openCreate}
          icon={<Plus aria-hidden />}
          label="New receipt"
          title="New receipt"
        />
      )}
    </div>
  );

  const renderLayer = (layer: WorkTaskLayer, index: number) => {
    const top = index === layers.length - 1;
    const key = `${layer.kind}:${layer.kind === "receipt" ? layer.mode : ""}:${
      layerEntryId(layer) ?? "new"
    }:${index}`;
    const layerProps = {
      hidden: !top,
      inert: !top,
      "data-work-layer": index,
      className: "work-page-layer",
    };
    const targetId = layerEntryId(layer);
    const detail = targetId ? detailById.get(targetId) : undefined;
    const target = targetId
      ? (entryById.get(targetId) ?? detail?.data?.entry)
      : undefined;
    if (detail?.error instanceof ApiError && detail.error.status === 404) {
      return (
        <div key={key} {...layerProps}>
          <WorkPage
            id="missing-receipt"
            title="Receipt not found"
            onBack={() => closeLayers(index)}
          >
            <p>
              This receipt could not be found. It may have been deleted or
              belong to another company.
            </p>
          </WorkPage>
        </div>
      );
    }
    if (
      targetId &&
      !target &&
      (detail?.error || (!activeCompanyId && loadError))
    ) {
      return (
        <div key={key} {...layerProps}>
          <WorkPage
            id="receipt-load-error"
            title="Receipt"
            onBack={() => closeLayers(index)}
          >
            <ScreenNotice
              tone="error"
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => (detail ? void detail.refetch() : retry())}
                >
                  Try again
                </Button>
              }
            >
              {detail?.error
                ? friendlyError(detail.error, "Could not load this receipt.")
                : loadError}
            </ScreenNotice>
          </WorkPage>
        </div>
      );
    }
    if (layer.kind === "quality-stock") {
      return (
        <div key={key} {...layerProps}>
          <Suspense
            fallback={
              <WorkLayerSkeleton
                width="standard"
                hasDescription
                title="Stock by quality"
                onBack={() => closeLayers(index)}
              />
            }
          >
            <RawQualityStockPage
              onBack={() => closeLayers(index)}
              onOpenStock={(entryId) =>
                appendLayer({ kind: "stock", id: entryId })
              }
            />
          </Suspense>
        </div>
      );
    }
    if (layer.kind === "receipt") {
      if (layer.mode === "edit" && !target)
        return (
          <div key={key} {...layerProps}>
            <WorkLayerSkeleton
              width="form"
              title={canManage ? "Edit receipt" : "Receipt details"}
              actionLabel={canManage ? "Save changes" : undefined}
              onBack={() => closeLayers(index)}
            />
          </div>
        );
      const editingEntry =
        layer.mode === "new" || layer.mode === "opening"
          ? null
          : (target ?? null);
      return (
        <div key={key} {...layerProps}>
          <RawMaterialFormPage
            editing={editingEntry}
            initialKind={layer.mode === "opening" ? "opening_stock" : "receipt"}
            onBack={layerBacks[index]}
            onSaved={entriesSaved}
            onDelete={deleteEntry}
            deleting={deleting}
            onOpenStock={openStockFor}
          />
        </div>
      );
    }
    if (layer.kind === "send") {
      return (
        <div key={key} {...layerProps}>
          <RawSendTask
            key={`${activeCompanyId}:${user?.id}:${user?.permissionVersion}:${user?.workRole?.version}`}
            receiptId={layer.id}
            companyId={activeCompanyId}
            accountId={user?.id}
            allowed={canSend}
            onBack={() => closeLayers(index)}
            onSaved={(send) => {
              void refreshEntries();
              // A send changed here is an arrival picker's choice there.
              if (account) {
                void appQueryClient.invalidateQueries({
                  queryKey: [
                    "worker-arrivals",
                    account,
                    send.companyId,
                    "send-choices",
                  ],
                });
              }
              closeLayers(index);
              toast.success(
                `${send.number} issued. Yarn moved to ${send.workerName}.`,
                {
                  action: {
                    label: "Print challan",
                    onClick: () => {
                      void import("@/lib/job-challan")
                        .then(({ printJobChallan }) =>
                          printJobChallan(send, false),
                        )
                        .then(({ withQr }) => {
                          if (!withQr) {
                            toast.warning("Challan printed without QR code", {
                              description: "Print again to add the QR code.",
                            });
                          }
                        })
                        .catch((failure: unknown) => {
                          toast.error("Could not print the challan", {
                            description: friendlyError(failure),
                          });
                        });
                    },
                  },
                  secondaryAction: {
                    label: "Open send",
                    onClick: () => {
                      navigate(
                        `/job-work?task=detail:${encodeURIComponent(send.id)}`,
                      );
                    },
                  },
                },
              );
            }}
          />
        </div>
      );
    }
    const recordEntry = target;
    if (!recordEntry)
      return (
        <div key={key} {...layerProps}>
          <WorkLayerSkeleton
            width={layer.kind === "history" ? "form" : "compact"}
            hasDescription
            title={
              layer.kind === "stock"
                ? "Receipt stock"
                : layer.kind === "check"
                  ? "Count what's left"
                  : layer.kind === "history"
                    ? "Change history"
                    : undefined
            }
            actionLabel={
              layer.kind === "check" ? "Save stock check" : undefined
            }
            onBack={() => closeLayers(index)}
          />
        </div>
      );
    if (layer.kind === "receipt-detail") {
      const summary = stock[recordEntry.id] ?? detail?.data?.stock;
      return (
        <div key={key} {...layerProps}>
          <RawMaterialDetailsPage
            entry={recordEntry}
            stock={summary}
            canManage={canManage}
            sendable={canSend && rawColumn(summary) === "available"}
            onBack={() => closeLayers(index)}
            onEdit={() => openEdit(recordEntry)}
            onSend={() => appendLayer({ kind: "send", id: recordEntry.id })}
            onStock={() => appendLayer({ kind: "stock", id: recordEntry.id })}
            onHistory={() =>
              appendLayer({ kind: "history", id: recordEntry.id })
            }
            onDelete={(entry) => void onDelete(entry)}
            deleting={deleting}
          />
        </div>
      );
    }
    if (layer.kind === "stock" || layer.kind === "check") {
      const stockKey = `${recordEntry.id}:${activeCompanyId}:${user?.id}:${user?.permissionVersion}:${user?.workRole?.version}`;
      return (
        <div key={key} {...layerProps}>
          <Suspense
            fallback={
              <WorkLayerSkeleton
                width="compact"
                hasDescription
                title={
                  layer.kind === "check" ? "Count what's left" : "Receipt stock"
                }
                actionLabel={
                  layer.kind === "check" ? "Save stock check" : undefined
                }
                onBack={() => closeLayers(index)}
              />
            }
          >
            <RawStockPage
              key={stockKey}
              entry={recordEntry}
              initialCheck={layer.kind === "check"}
              onBack={() => closeLayers(index)}
              onChanged={() => void refreshEntries()}
            />
          </Suspense>
        </div>
      );
    }
    return (
      <div key={key} {...layerProps}>
        <Suspense
          fallback={
            <WorkLayerSkeleton
              width="form"
              hasDescription
              title="Change history"
              onBack={() => closeLayers(index)}
            />
          }
        >
          <HistoryPage
            entry={recordEntry}
            onBack={() => closeLayers(index)}
            onRestored={() => void refreshEntries()}
          />
        </Suspense>
      </div>
    );
  };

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
            title="Raw material"
            action={action}
            titleRef={registerTitleRef}
          />

          {loadError && (
            <ScreenNotice
              tone="error"
              action={
                <Button variant="outline" size="sm" onClick={retry}>
                  Try again
                </Button>
              }
            >
              {loadError}
            </ScreenNotice>
          )}

          {(entries !== null || !loadError) && (
            <>
              {(entries === null || hasEntries) && (
                <MetricStrip
                  className="register-summary"
                  filtered={Boolean(searchQuery.trim() || activeFilters.length)}
                  pending={register.isPlaceholderData}
                  reserveNotes
                  metrics={metrics}
                />
              )}

              <section ref={registerSectionRef} className="register-section">
                <RegisterToolbar
                  loading={entries === null}
                  title="Receipts"
                  count={summary?.count ?? 0}
                  total={summary?.total ?? 0}
                  search={search}
                  onSearchChange={setSearch}
                  searchLabel="Search raw material entries"
                  placeholder="Search receipts"
                  sort={sort}
                  sortOptions={SORT_OPTIONS}
                  onSortChange={setSort}
                  filters={activeFilters}
                  onClearFilters={clearFilters}
                  onClearAll={clearAll}
                  viewControl={
                    <RegisterViewControl value={view} onChange={setView} />
                  }
                >
                  <RegisterFilterField
                    label="Sender"
                    value={filters.supplierId}
                    options={filterOptions.suppliers}
                    onChange={(supplierId) =>
                      setFilters((current) => ({ ...current, supplierId }))
                    }
                  />
                  <RegisterFilterField
                    label="Owner"
                    value={filters.ownerId}
                    options={filterOptions.owners}
                    onChange={(ownerId) =>
                      setFilters((current) => ({ ...current, ownerId }))
                    }
                  />
                  <RegisterFilterField
                    label="Denier"
                    value={filters.denier}
                    options={filterOptions.deniers}
                    onChange={(denier) =>
                      setFilters((current) => ({ ...current, denier }))
                    }
                  />
                  <RegisterFilterField
                    label="Received date"
                    value={filters.period}
                    options={REGISTER_PERIOD_OPTIONS}
                    onChange={(period) =>
                      setFilters((current) => ({ ...current, period }))
                    }
                  />
                </RegisterToolbar>

                <RegisterCard>
                  {entries === null ? (
                    <DelayedSkeleton
                      reserve={
                        <div className="register-loading-reserve" aria-hidden />
                      }
                    >
                      <RegisterRowsSkeleton
                        kind="raw"
                        view={view}
                        rows={5}
                        label="Loading entries…"
                      />
                    </DelayedSkeleton>
                  ) : noCompany ? (
                    <Empty className="register-empty">
                      <EmptyHeader>
                        <EmptyMedia variant="icon">
                          <Building2 aria-hidden />
                        </EmptyMedia>
                        <EmptyTitle>Add a company first</EmptyTitle>
                        <EmptyDescription>
                          {canAddCompany
                            ? "Use Add company to set up the company that receives yarn."
                            : "Ask the owner to add the company that receives yarn."}
                        </EmptyDescription>
                      </EmptyHeader>
                    </Empty>
                  ) : !hasEntries ? (
                    <Empty className="register-empty">
                      <EmptyHeader>
                        <EmptyMedia variant="icon">
                          <PackageOpen aria-hidden />
                        </EmptyMedia>
                        <EmptyTitle>No yarn received yet</EmptyTitle>
                        <EmptyDescription>
                          Yarn deliveries appear here once they are recorded.
                        </EmptyDescription>
                      </EmptyHeader>
                    </Empty>
                  ) : filteredEntries.length === 0 ? (
                    <RegisterNoMatches onClear={clearAll} />
                  ) : (
                    <RegisterViewPanel view={view}>
                      {revealStart}
                      {view === "board" ? (
                        <RegisterBoard
                          label="Raw material board"
                          columns={boardColumns}
                          records={filteredEntries}
                          columnFor={columnFor}
                          recordName={rawName}
                          actionsFor={rawActions}
                          dragMovesFor={rawMoves}
                          counts={boardCounts}
                          renderCard={renderBoardCard}
                        />
                      ) : phone ? (
                        <RawMaterialCardList
                          entries={filteredEntries}
                          windowKey={viewKey}
                          stock={stock}
                          openDetail={openDetail}
                          rawActions={rawActions}
                        />
                      ) : (
                        <RawMaterialTableList
                          entries={filteredEntries}
                          windowKey={viewKey}
                          activeCompanyName={activeCompanyName}
                          sort={sort}
                          onSortChange={setSort}
                          stock={stock}
                          openDetail={openDetail}
                          rawActions={rawActions}
                          footer={revealEnd}
                        />
                      )}

                      {presentation !== "table" && revealEnd}
                    </RegisterViewPanel>
                  )}
                </RegisterCard>
              </section>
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
          {dialog}
        </PageLayout>
      </div>
      {layers.map(renderLayer)}
    </>
  );
}

/** Resolve the receipt against current stock, never against a lot or a batch id. */
function RawSendTask({
  receiptId,
  companyId,
  accountId,
  allowed,
  onBack,
  onSaved,
}: {
  receiptId: string;
  companyId: string | null;
  accountId: string | undefined;
  allowed: boolean;
  onBack: () => void;
  onSaved: (send: JobSend) => void;
}) {
  const [result, setResult] = useState<{
    source: JobSource;
    stock: JobSource[];
    masters: MasterRecord[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setResult(null);
    setError(null);
    if (!allowed || !companyId || !accountId) {
      setError("This send is unavailable with your current access or company.");
      return () => {
        live = false;
      };
    }
    Promise.all([
      fetchRawReceipt(companyId, receiptId),
      // The shared cached deps query (stock plus party, summary colour
      // and tare lists) instead of three uncached master downloads.
      appQueryClient.fetchQuery(
        jobSendFormDependenciesQuery(
          registerAccountKey(useAuth.getState().user),
          companyId,
        ),
      ),
    ])
      .then(([raw, deps]) => {
        const jobStock = deps.stock;
        if (
          !live ||
          useMasters.getState().activeCompanyId !== companyId ||
          useAuth.getState().user?.id !== accountId
        )
          return;
        const matches = jobStock.filter(
          (source) => source.receiptId === receiptId,
        );
        if (
          rawColumn(raw.stock) !== "available" ||
          matches.length !== 1 ||
          matches[0].availableKg === 0
        ) {
          setError(
            "This receipt is no longer available to send. Return to the register and refresh its stock.",
          );
          return;
        }
        setResult({
          source: matches[0],
          stock: jobStock,
          masters: deps.masters,
        });
      })
      .catch((failure: unknown) => {
        if (live)
          setError(
            friendlyError(failure, "Could not load this receipt for sending."),
          );
      });
    return () => {
      live = false;
    };
  }, [receiptId, companyId, accountId, allowed, attempt]);

  if (!allowed || !companyId || !accountId || error || !result) {
    // The send form is a form-width page, so its loading layer matches it. The
    // heading is static and the save action appears only for allowed staff.
    if (!error)
      return (
        <WorkLayerSkeleton
          width="form"
          title="Send to job worker"
          actionLabel={allowed ? "Review send-out" : undefined}
          onBack={onBack}
        />
      );
    return (
      <WorkPage
        id="raw-send-loading"
        title="Send to job worker"
        onBack={onBack}
      >
        <ScreenNotice
          tone="error"
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => setAttempt((value) => value + 1)}
            >
              Try again
            </Button>
          }
        >
          {error}
        </ScreenNotice>
      </WorkPage>
    );
  }
  return (
    <Suspense
      fallback={
        <WorkLayerSkeleton
          width="form"
          title="Send to job worker"
          actionLabel="Review send-out"
          onBack={onBack}
        />
      }
    >
      <JobSendForm
        companyId={companyId}
        stock={result.stock}
        masters={result.masters}
        initialSourceId={result.source.id}
        suppressSavedToast
        onBack={onBack}
        onSaved={(send) => {
          if (
            useMasters.getState().activeCompanyId === companyId &&
            useAuth.getState().user?.id === accountId
          )
            onSaved(send);
        }}
        onMaster={(record) =>
          setResult(
            (current) =>
              current && {
                ...current,
                masters: [
                  ...current.masters.filter((item) => item.id !== record.id),
                  record,
                ],
              },
          )
        }
      />
    </Suspense>
  );
}
