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
  Building2,
  PackageCheck,
  Plus,
  Printer,
  RotateCcwClock,
  Trash,
} from "lucide-react";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import {
  financialYearDisplay,
  financialYearLabel,
} from "@kataria-syntex/shared/print-format";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import {
  operationPermissions,
  type BoxAllocationStatus,
  type PackingSortKey,
} from "@kataria-syntex/shared/packing-challan-core";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import {
  deleteOperationEntry,
  readOperationRecord,
} from "@kataria-syntex/app-core/operation-registers";
import {
  registerPeriodBounds,
  type RegisterSort,
} from "@kataria-syntex/app-core/registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { fmtCount, fmtInt } from "@kataria-syntex/shared/format";
import { lazyRoute } from "@/lib/lazy-route";

type RegisterPeriod = Parameters<typeof registerPeriodBounds>[0];
const loadStickerPrintDialog = () =>
  import("@/ui/components/sticker-print-dialog").then((module) => ({
    default: module.StickerPrintDialog,
  }));
const StickerPrintDialog = lazyRoute(loadStickerPrintDialog);
// Stickers open from a row action or the entry's page, so the chunk loads the
// moment a row signals intent instead of on the first cold tap.
const prefetchStickerPrintDialog = () => {
  void StickerPrintDialog.preload().catch(() => {});
};
import {
  invalidateOperations,
  useOperationRegister,
} from "@/lib/operation-queries";
import { OperationRecordPage } from "@/ui/components/operation-record-page";
import { PackingDetailsPage } from "@/ui/components/packing-details";
import { WorkLayerSkeleton } from "@/ui/components/work-layer-skeleton";

const OperationHistoryPage = lazyRoute(() =>
  import("@/ui/components/operation-history-page").then((module) => ({
    default: module.OperationHistoryPage,
  })),
);
import { useConfirm } from "@/ui/components/confirm-dialog";
import { Button } from "@/ui/components/ui/button";
import { RegisterRowsSkeleton } from "@/ui/components/register-loading";
import { useMasters } from "@/store/masters";
import type { PackingDraft } from "@/store/draft-workspaces";
import { MetricStrip } from "@/ui/components/metric-strip";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { PackingForm } from "@/ui/components/packing-form";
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
  useRegisterWindow,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
import { RegisterServerEnd } from "@/ui/components/register-server-end";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { toast } from "@/ui/components/toast";
import { Badge } from "@/ui/components/ui/badge";
import { LazyLoadBoundary } from "@/ui/components/ui/lazy-boundary";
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
import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
import { useRowFocusRecovery } from "@/ui/hooks/use-row-focus-recovery";
import {
  WORK_LAYER_PARAM,
  createWorkLayers,
  isWorkLayerId,
  useWorkLayerMemory,
  useWorkLayers,
} from "@/ui/lib/work-layers";

type PackingLayer =
  { kind: "new" } | { kind: "view" | "edit" | "history"; id: string };

const packingLayers = createWorkLayers<PackingLayer>(
  (part) => {
    if (part === "new") return { kind: "new" };
    const match = /^(view|edit|history):(.+)$/.exec(part);
    if (!match || !isWorkLayerId(match[2])) return null;
    const [, kind, id] = match;
    if (kind !== "view" && kind !== "edit" && kind !== "history") return null;
    return { kind, id };
  },
  (layer) => (layer.kind === "new" ? "new" : `${layer.kind}:${layer.id}`),
);

type PackingFilters = {
  period: RegisterPeriod;
  rejectOnly: "" | "yes";
};

const EMPTY_FILTERS: PackingFilters = {
  period: "all",
  rejectOnly: "",
};

const DEFAULT_SORT: RegisterSort<PackingSortKey> = {
  key: "date",
  direction: "desc",
};

const SORT_OPTIONS: RegisterSortOption<PackingSortKey>[] = [
  { label: "Date: newest first", sort: DEFAULT_SORT },
  { label: "Date: oldest first", sort: { key: "date", direction: "asc" } },
  { label: "Lot: A to Z", sort: { key: "lotNo", direction: "asc" } },
  { label: "Lot: Z to A", sort: { key: "lotNo", direction: "desc" } },
  { label: "Net kg: high to low", sort: { key: "netKg", direction: "desc" } },
  { label: "Net kg: low to high", sort: { key: "netKg", direction: "asc" } },
];

/** Module scope: the filter sheet re-maps its options whenever the array
 *  identity changes, so a fresh literal per render rebuilt every row. */
const REJECT_OPTIONS: readonly {
  value: PackingFilters["rejectOnly"];
  label: string;
}[] = [
  { value: "", label: "All batches" },
  { value: "yes", label: "Has reject boxes" },
];

function packingTitle(row: PackingDraft): string {
  return row.lotNo || "Packing entry";
}

/** The register adds each box's pool status beside the saved record. */
type PackingRegisterRow = PackingDraft & {
  boxStatuses?: BoxAllocationStatus[];
};

/** Available boxes and their net for a register row, when the server sent it.
 * Two facts, so the separator dot between them wraps the way every other
 * fact pair does, and each figure stays bound to its own word. */
function availableFacts(row: PackingDraft): string[] {
  if (row.availableBoxes === undefined) return [];
  return [
    `${row.availableBoxes}\u00a0available`,
    `${fmtKg(row.availableNetKg ?? 0)}\u00a0kg`,
  ];
}

/** Owns the phone card virtualizer so scrolling never re-renders PackingPage chrome. */
const PackingCardList = memo(function PackingCardList({
  records,
  windowKey,
  actionsFor,
  onOpen,
  footer,
}: {
  records: readonly PackingDraft[];
  windowKey: string;
  actionsFor: (row: PackingDraft) => readonly RegisterAction[];
  onOpen: (row: PackingDraft) => void;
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
              onPointerEnter={prefetchStickerPrintDialog}
            >
              <RegisterCardHeader
                quantity={
                  <div className="receipt-weight">
                    <span className="receipt-weight-value">
                      {fmtKg(row.totalNetKg)}
                      <span className="receipt-weight-unit">kg</span>
                    </span>
                    <p className="receipt-weight-stock">
                      {fmtCount(row.totalBoxes, "box", "boxes")}
                    </p>
                  </div>
                }
              >
                <button
                  type="button"
                  className="receipt-title text-left"
                  aria-label={`Details for ${packingTitle(row)}`}
                  onClick={() => onOpen(row)}
                  onFocus={prefetchStickerPrintDialog}
                >
                  {row.lotNo ? (
                    <span className="whitespace-nowrap">{row.lotNo}</span>
                  ) : (
                    "Packing entry"
                  )}
                </button>
              </RegisterCardHeader>
              <RegisterCardFacts
                facts={[
                  fmtDay(row.date),
                  financialYearDisplay(
                    row.financialYear || financialYearLabel(row.date),
                  ),
                  row.customerName || null,
                  row.colorLabel || "Undyed\u00a0/\u00a0Raw",
                  row.denier || null,
                  fmtCount(row.totalCones, "cone", "cones"),
                  ...availableFacts(row),
                ]}
              />
              <RegisterCardActions
                status={
                  row.rejectBoxes > 0 ? (
                    <div className="register-badges">
                      <Badge variant="warning" className="status-badge">
                        {row.rejectBoxes}{" "}
                        {row.rejectBoxes === 1 ? "reject" : "rejects"}
                      </Badge>
                    </div>
                  ) : undefined
                }
              >
                <RegisterActions
                  record={packingTitle(row)}
                  actions={actionsFor(row)}
                  layout="card"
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

/** Owns the wide table virtualizer so scrolling never re-renders PackingPage chrome. */
const PackingTableList = memo(function PackingTableList({
  records,
  windowKey,
  sort,
  onSortChange,
  actionsFor,
  onOpen,
  footer,
}: {
  records: readonly PackingDraft[];
  windowKey: string;
  sort: RegisterSort<PackingSortKey>;
  onSortChange: (next: RegisterSort<PackingSortKey>) => void;
  actionsFor: (row: PackingDraft) => readonly RegisterAction[];
  onOpen: (row: PackingDraft) => void;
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
      label="Packing records"
      criteriaKey={windowKey}
      footer={footer}
    >
      <table className="data-table">
        <thead>
          <tr>
            <SortableHeading
              column="lotNo"
              sort={sort}
              onSortChange={onSortChange}
            >
              Lot / Shade
            </SortableHeading>
            <SortableHeading
              column="date"
              sort={sort}
              onSortChange={onSortChange}
              className="register-col-date"
            >
              Date
            </SortableHeading>
            <th scope="col">Boxes / Cones</th>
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
                  onPointerEnter={prefetchStickerPrintDialog}
                >
                  <td>
                    <div className="min-w-0">
                      <button
                        type="button"
                        className="record-link"
                        aria-label={`Details for ${packingTitle(row)}`}
                        onClick={() => onOpen(row)}
                        onFocus={prefetchStickerPrintDialog}
                      >
                        {row.lotNo ? (
                          <span className="whitespace-nowrap">{row.lotNo}</span>
                        ) : (
                          "Packing entry"
                        )}
                      </button>
                      <RegisterCardFacts
                        facts={[
                          row.customerName || null,
                          row.colorLabel || "Undyed\u00a0/\u00a0Raw",
                          row.denier || null,
                        ]}
                      />
                    </div>
                  </td>
                  <td className="whitespace-nowrap tabular-nums text-muted-foreground">
                    <div>{fmtDay(row.date)}</div>
                    <div className="table-secondary">
                      {financialYearDisplay(
                        row.financialYear || financialYearLabel(row.date),
                      )}
                    </div>
                  </td>
                  <td className="tabular-nums">
                    <RegisterCardFacts
                      facts={[
                        fmtCount(row.totalBoxes, "box", "boxes"),
                        fmtCount(row.totalCones, "cone", "cones"),
                      ]}
                    />
                    {row.rejectBoxes > 0 && (
                      <div className="register-badges mt-1">
                        <Badge variant="warning" className="status-badge">
                          {row.rejectBoxes}{" "}
                          {row.rejectBoxes === 1 ? "reject" : "rejects"}
                        </Badge>
                      </div>
                    )}
                    {availableFacts(row).length > 0 && (
                      <RegisterCardFacts facts={availableFacts(row)} />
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
                        record={packingTitle(row)}
                        actions={actionsFor(row)}
                        layout="row"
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

export function PackingPage() {
  const companyId = useMasters((state) => state.activeCompanyId);
  const companiesLoaded = useMasters((state) => state.companiesLoaded);
  const noCompany = companiesLoaded && !companyId;
  const canAddCompany = useAuth((state) =>
    canWork(state.user, "masters.manage"),
  );
  const canSave = useAuth((state) =>
    canWork(state.user, operationPermissions.packing),
  );
  const canSendToJobWork = useAuth((state) =>
    canWork(state.user, "job_work.manage"),
  );
  const canMakeChallan = useAuth((state) =>
    canWork(state.user, operationPermissions.challan),
  );
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<PackingFilters>(EMPTY_FILTERS);
  const [sort, setSort] = useState<RegisterSort<PackingSortKey>>(DEFAULT_SORT);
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
      rejectOnly: filters.rejectOnly === "yes" ? true : undefined,
      sort: sort.key,
      direction: sort.direction,
    }),
    [
      deferredSearch,
      periodBounds?.first,
      periodBounds?.last,
      filters.rejectOnly,
      sort.key,
      sort.direction,
    ],
  );

  const recordsQuery = useOperationRegister("packing", companyId, criteria);
  const { confirm, dialog } = useConfirm();
  const phone = useFormFactor();
  const [params, setParams] = useLiveSearchParams();
  const layers = useMemo(
    () => packingLayers.parse(params.get(WORK_LAYER_PARAM)),
    [params],
  );
  const { appendLayer, closeLayers } = useWorkLayers(packingLayers, setParams);
  const rootRef = useRef<HTMLDivElement>(null);
  useWorkLayerMemory(rootRef, layers.length);

  // A deep `?record` link opens the record's page as the top work layer.
  useEffect(() => {
    const record = params.get("record");
    if (!record || !isWorkLayerId(record)) return;
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("record");
        const stack = packingLayers.parse(next.get(WORK_LAYER_PARAM));
        if (stack.some((layer) => layer.kind !== "new" && layer.id === record))
          return next;
        return packingLayers.withLayers(next, [
          ...stack,
          { kind: "view", id: record },
        ]);
      },
      { replace: true },
    );
  }, [params, setParams]);

  // The new-entry form captures its link prefill on mount; drop it from the
  // address afterwards so a later New packing starts clean.
  useEffect(() => {
    if (!params.has("orderId") && !params.has("receiveId")) return;
    if (!layers.some((layer) => layer.kind === "new")) return;
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("orderId");
        next.delete("receiveId");
        return next;
      },
      { replace: true },
    );
  }, [layers, params, setParams]);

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
    ...(filters.rejectOnly === "yes"
      ? [
          {
            key: "rejectOnly",
            label: "Reject boxes only",
            onRemove: () =>
              setFilters((current) => ({ ...current, rejectOnly: "" })),
          },
        ]
      : []),
    ...(filters.period !== "all"
      ? [
          {
            key: "period",
            label: `Packed: ${REGISTER_PERIOD_OPTIONS.find((option) => option.value === filters.period)?.label}`,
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
    (row: PackingDraft) => appendLayer({ kind: "view", id: row.id }),
    [appendLayer],
  );
  // The detail read carries each box's pool status, and a register row does
  // too; either way the page maps them by batch id for the box badges, so a
  // deep link to a record outside the loaded rows still names its documents.
  const boxStatusesFor = (record: PackingDraft) => {
    const detail = record as PackingRegisterRow;
    const row =
      detail.boxStatuses !== undefined
        ? detail
        : (records.find((item) => item.id === record.id) as
            PackingRegisterRow | undefined);
    if (!row?.boxStatuses) return undefined;
    const statuses = new Map<string, BoxAllocationStatus>();
    record.boxes.forEach((box, index) => {
      const status = row.boxStatuses?.[index];
      if (status) statuses.set(box.batchId, status);
    });
    return statuses;
  };

  const [stickerRecord, setStickerRecord] = useState<PackingDraft | null>(null);

  /**
   * Save & print stickers closes the form and opens the sticker popup for the
   * entry the server just confirmed, so the printed box numbers are the real
   * ones. The owner's rule: this always shows the popup, it never prints on
   * its own.
   */
  const openSavedStickers = (id: string) => {
    if (!companyId) return;
    void readOperationRecord("packing", companyId, id)
      .then(({ record }) => setStickerRecord(record))
      .catch((error: unknown) =>
        toast.error("Could not open the stickers", {
          description: friendlyError(error),
        }),
      );
  };
  const closeSavedForm = (
    index: number,
    saved: { id: string | null; printStickers: boolean },
  ) => {
    // Closing the form alone returns to the page it came from: the read-first
    // detail after an edit, the register after a new entry.
    closeLayers(index);
    if (saved.printStickers && saved.id) openSavedStickers(saved.id);
  };

  // Deletion is asked for here so the register row and the detail page share
  // one confirmation, one toast and one focus restore.
  const deletePacking = (row: PackingDraft) => {
    if (!companyId) return;
    void confirm({
      title: "Delete this packing entry?",
      description:
        "The entry moves to the Recycle bin and its stock movement is reversed.",
      confirmLabel: "Delete",
      destructive: true,
      onConfirm: async () => {
        try {
          await deleteOperationEntry(
            "packing",
            companyId,
            row.id,
            row.revision,
          );
          recoverRowFocus(row.id);
          void invalidateOperations(companyId).catch(() => undefined);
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

  const actionsFor = (row: PackingDraft): RegisterAction[] => [
    ...(row.boxes.some((box) => !box.isReject)
      ? [
          {
            label: "Stickers",
            name: "Print stickers for " + packingTitle(row),
            icon: Printer,
            title: "Print carton stickers, six to an A4 sheet",
            onSelect: () => setStickerRecord(row),
          },
        ]
      : []),
    {
      label: "History",
      name: "Change history for " + packingTitle(row),
      icon: RotateCcwClock,
      onSelect: () => appendLayer({ kind: "history", id: row.id }),
    },
    ...(companyId && canSave
      ? [
          {
            label: "Delete",
            name: "Delete " + packingTitle(row),
            icon: Trash,
            destructive: true,
            onSelect: () => deletePacking(row),
          },
        ]
      : []),
  ];

  return (
    <>
      {dialog}
      {stickerRecord && (
        <LazyLoadBoundary
          fallback={
            <ScreenNotice
              tone="error"
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setStickerRecord(null)}
                >
                  Close
                </Button>
              }
            >
              This dialog could not load. Close it and try again.
            </ScreenNotice>
          }
        >
          <Suspense
            fallback={
              <p
                role="status"
                className="p-(--space-4) text-(length:--text-meta) text-muted-foreground"
              >
                Loading dialog...
              </p>
            }
          >
            <StickerPrintDialog
              record={stickerRecord}
              onClose={() => setStickerRecord(null)}
            />
          </Suspense>
        </LazyLoadBoundary>
      )}
      <div
        ref={rootRef}
        hidden={layers.length > 0}
        inert={layers.length > 0}
        className="work-page-host"
      >
        <PageLayout>
          <PageHeader
            title="Packing"
            action={
              canSave && (
                <PagePrimaryAction
                  disabled={!companyId}
                  onClick={() => appendLayer({ kind: "new" })}
                  icon={<Plus aria-hidden />}
                  label="New packing"
                />
              )
            }
          />

          <MetricStrip
            className="register-summary"
            label="Packing summary"
            filtered={Boolean(search.trim() || activeFilters.length)}
            pending={recordsQuery.isPlaceholderData}
            reserveNotes
            metrics={[
              {
                label: "Total net",
                value: companyId
                  ? summary
                    ? fmtKg(summary.totalNetKg)
                    : undefined
                  : fmtKg(0),
                unit: "kg",
              },
              {
                label: "Saved batches",
                singular: "Saved batch",
                value: companyId
                  ? summary
                    ? fmtInt(summary.count)
                    : undefined
                  : "0",
              },
              {
                label: "Total boxes",
                value: companyId
                  ? summary
                    ? fmtInt(summary.totalBoxes)
                    : undefined
                  : "0",
                detail:
                  companyId && summary && summary.rejectBoxes > 0
                    ? `${fmtInt(summary.rejectBoxes)}\u00a0${
                        summary.rejectBoxes === 1 ? "reject" : "rejects"
                      }`
                    : undefined,
              },
            ]}
          />

          <section ref={registerSectionRef} className="register-section">
            <RegisterToolbar
              loading={recordsQuery.isPending}
              title="Packing entries"
              count={companyId && summary ? matchingCount : undefined}
              total={companyId && summary ? totalSaved : undefined}
              search={search}
              onSearchChange={setSearch}
              searchLabel="Search packing entries"
              placeholder="Search lot, shade or box"
              sort={sort}
              sortOptions={SORT_OPTIONS}
              onSortChange={setSort}
              filters={activeFilters}
              onClearFilters={() => setFilters(EMPTY_FILTERS)}
              onClearAll={clearAll}
            >
              <RegisterFilterField
                label="Packing status"
                value={filters.rejectOnly}
                options={REJECT_OPTIONS}
                onChange={(rejectOnly) =>
                  setFilters((current) => ({
                    ...current,
                    rejectOnly: rejectOnly === "yes" ? "yes" : "",
                  }))
                }
              />
              <RegisterFilterField
                label="Packed date"
                value={filters.period}
                options={REGISTER_PERIOD_OPTIONS}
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
                        onClick={() => void recordsQuery.refetch()}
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
                    kind="packing"
                    rows={3}
                    label="Loading packing…"
                  />
                </DelayedSkeleton>
              ) : !companyId || totalSaved === 0 ? (
                <Empty className="register-empty">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      {noCompany ? (
                        <Building2 aria-hidden />
                      ) : (
                        <PackageCheck aria-hidden />
                      )}
                    </EmptyMedia>
                    <EmptyTitle>
                      {noCompany
                        ? "Add a company first"
                        : companyId
                          ? "No packing entries yet"
                          : "Choose a company first"}
                    </EmptyTitle>
                    <EmptyDescription>
                      {noCompany
                        ? "Packing entries belong to one company."
                        : companyId
                          ? "Saved packing entries with lot, tare weights and packed boxes appear here."
                          : "Packing entries belong to one company. Choose it from the company switcher."}
                    </EmptyDescription>
                  </EmptyHeader>
                  {noCompany && canAddCompany && (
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
                <PackingCardList
                  records={records}
                  windowKey={windowKey}
                  actionsFor={actionsFor}
                  onOpen={openRow}
                  footer={serverEnd}
                />
              ) : (
                <PackingTableList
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
            key={`${layer.kind}-${layer.kind === "new" ? index : layer.id}`}
            data-work-layer={index}
            hidden={!visible}
            inert={!visible}
            className="work-page-host"
          >
            {!companyId ? (
              <WorkPage
                id="packing-missing"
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
            ) : layer.kind === "history" ? (
              <Suspense
                fallback={
                  <WorkLayerSkeleton
                    width="form"
                    hasDescription
                    title="Change history"
                    onBack={back}
                  />
                }
              >
                <OperationHistoryPage
                  kind="packing"
                  company={companyId}
                  id={layer.id}
                  onBack={back}
                />
              </Suspense>
            ) : layer.kind === "view" ? (
              <OperationRecordPage
                kind="packing"
                company={companyId}
                id={layer.id}
                onBack={back}
                skeletonWidth="compact"
                skeletonHasDescription
              >
                {(record, lockedBoxIds) => (
                  <PackingDetailsPage
                    record={record}
                    lockedBoxIds={lockedBoxIds}
                    boxStatusesByBatchId={boxStatusesFor(record)}
                    canManage={canSave}
                    canSendToJobWork={canSendToJobWork}
                    canMakeChallan={canMakeChallan}
                    onBack={back}
                    onEdit={() => appendLayer({ kind: "edit", id: record.id })}
                    onStickers={() => setStickerRecord(record)}
                    onHistory={() =>
                      appendLayer({ kind: "history", id: record.id })
                    }
                    onDelete={deletePacking}
                  />
                )}
              </OperationRecordPage>
            ) : layer.kind === "edit" ? (
              <OperationRecordPage
                kind="packing"
                company={companyId}
                id={layer.id}
                onBack={back}
                skeletonActionLabel="Save changes"
              >
                {(record, lockedBoxIds) => (
                  <PackingForm
                    companyId={companyId}
                    initialDraft={record}
                    lockedBoxIds={lockedBoxIds}
                    onBack={back}
                    onSaved={(saved) => closeSavedForm(index, saved)}
                  />
                )}
              </OperationRecordPage>
            ) : (
              <PackingForm
                companyId={companyId}
                initialDraft={null}
                prefillOrderId={params.get("orderId")}
                prefillReceiveId={params.get("receiveId")}
                onBack={back}
                onSaved={(saved) => closeSavedForm(index, saved)}
              />
            )}
          </div>
        );
      })}
    </>
  );
}
