import { useLiveSearchParams } from "@/ui/hooks/use-live-search-params";
import {
  lazy,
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
  Copy,
  FileSpreadsheet,
  Link2Off,
  Plus,
  Printer,
  RotateCcwClock,
  Settings,
  Trash,
} from "lucide-react";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import { financialYearLabel } from "@kataria-syntex/shared/print-format";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import {
  operationPermissions,
  type ChallanSortKey,
  type ChallanType,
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
import { fmtInt } from "@kataria-syntex/shared/format";

const loadChallanSeriesDialog = () =>
  import("@/ui/components/challan-series-dialog").then((module) => ({
    default: module.ChallanSeriesDialog,
  }));
const ChallanSeriesDialog = lazy(loadChallanSeriesDialog);
// The series dialog opens from the header menu, so the chunk warms on the
// menu trigger's hover instead of the tap that opens it.
const prefetchChallanSeriesDialog = () => {
  void loadChallanSeriesDialog().catch(() => {});
};
import {
  createOperationChallanLink,
  revokeOperationChallanLink,
} from "@/lib/business-api";
import { copyText } from "@/lib/platform";

type RegisterPeriod = Parameters<typeof registerPeriodBounds>[0];
import {
  invalidateOperations,
  useOperationRegister,
} from "@/lib/operation-queries";
import { OperationRecordPage } from "@/ui/components/operation-record-page";
import { ChallanDetailsPage } from "@/ui/components/challan-details";
import { WorkLayerSkeleton } from "@/ui/components/work-layer-skeleton";

const OperationHistoryPage = lazy(() =>
  import("@/ui/components/operation-history-page").then((module) => ({
    default: module.OperationHistoryPage,
  })),
);
import { useConfirm } from "@/ui/components/confirm-dialog";
import { Button } from "@/ui/components/ui/button";
import { RegisterRowsSkeleton } from "@/ui/components/register-loading";
import { useMasters } from "@/store/masters";
import type { ChallanDraft } from "@/store/draft-workspaces";
import { CHALLAN_TYPE_ITEMS, ChallanForm } from "@/ui/components/challan-form";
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
import { MoreMenu } from "@/ui/components/more-menu";
import { toast } from "@/ui/components/toast";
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

type ChallanLayer =
  { kind: "new" } | { kind: "view" | "edit" | "history"; id: string };

const challanLayers = createWorkLayers<ChallanLayer>(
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

function challanTypeTitle(entry: ChallanDraft): string {
  if (entry.challanType === "custom" && entry.customHeading) {
    return entry.customHeading;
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
                      {row.totalRows} {row.totalRows === 1 ? "row" : "rows"}
                    </p>
                  </div>
                }
              >
                <button
                  type="button"
                  className="receipt-title text-left"
                  aria-label={`Details for ${row.challanNo}`}
                  onClick={() => onOpen(row)}
                >
                  <span className="record-id">{row.challanNo}</span> ·{" "}
                  {row.partyName}
                </button>
              </RegisterCardHeader>
              <RegisterCardFacts
                facts={[
                  fmtDay(row.date),
                  row.financialYear || financialYearLabel(row.date),
                  challanTypeTitle(row),
                  row.vehicleNo || null,
                  row.totalCones > 0 ? `${row.totalCones} cones` : null,
                ]}
              />
              <RegisterCardActions>
                <RegisterActions
                  record={row.challanNo}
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
                        onClick={() => onOpen(row)}
                      >
                        <span className="record-id">{row.challanNo}</span> ·{" "}
                        {row.partyName}
                      </button>
                      {(row.deliveryLocationLabel || row.vehicleNo) && (
                        <div className="table-secondary">
                          {[
                            row.deliveryLocationLabel || null,
                            row.vehicleNo || null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                      )}
                    </div>
                  </td>
                  <td>
                    <div>{challanTypeTitle(row)}</div>
                    <div className="table-secondary tabular-nums">
                      {[
                        fmtDay(row.date),
                        row.financialYear || financialYearLabel(row.date),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </td>
                  <td className="tabular-nums">
                    {row.totalRows} {row.totalRows === 1 ? "row" : "rows"}
                    {(row.totalBags > 0 || row.totalCones > 0) && (
                      <div className="table-secondary">
                        {[
                          row.totalBags > 0 && `${fmtInt(row.totalBags)} bags`,
                          row.totalCones > 0 &&
                            `${fmtInt(row.totalCones)} cones`,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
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

export function ChallansPage() {
  const companyId = useMasters((state) => state.activeCompanyId);
  const companiesLoaded = useMasters((state) => state.companiesLoaded);
  const noCompany = companiesLoaded && !companyId;
  const canAddCompany = useAuth((state) =>
    canWork(state.user, "masters.manage"),
  );
  const canSave = useAuth((state) =>
    canWork(state.user, operationPermissions.challan),
  );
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
  const { confirm, dialog } = useConfirm();
  const phone = useFormFactor();
  const [params, setParams] = useLiveSearchParams();
  const layers = useMemo(
    () => challanLayers.parse(params.get(WORK_LAYER_PARAM)),
    [params],
  );
  const { appendLayer, closeLayers } = useWorkLayers(challanLayers, setParams);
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
        const stack = challanLayers.parse(next.get(WORK_LAYER_PARAM));
        if (stack.some((layer) => layer.kind !== "new" && layer.id === record))
          return next;
        return challanLayers.withLayers(next, [
          ...stack,
          { kind: "view", id: record },
        ]);
      },
      { replace: true },
    );
  }, [params, setParams]);

  // The new-entry form captures its link prefill on mount; drop it from the
  // address afterwards so a later New challan starts clean.
  useEffect(() => {
    if (
      !params.has("orderId") &&
      !params.has("packingId") &&
      !params.has("receiveId")
    )
      return;
    if (!layers.some((layer) => layer.kind === "new")) return;
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("orderId");
        next.delete("packingId");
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
    ...(filters.period !== "all"
      ? [
          {
            key: "period",
            label: `Date: ${REGISTER_PERIOD_OPTIONS.find((option) => option.value === filters.period)?.label}`,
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
  const [seriesDialogOpen, setSeriesDialogOpen] = useState(false);
  const printChallan = (row: ChallanDraft, triplicate: boolean) => {
    void import("@/lib/operation-print")
      .then(({ printChallanRecord }) =>
        printChallanRecord(row, { triplicate }).then(({ withQr }) => {
          if (!withQr) {
            toast.warning("Challan printed without QR code", {
              description: "Print again to add the QR code.",
            });
          }
        }),
      )
      .catch((error: unknown) =>
        toast.error("Could not print the challan", {
          description: friendlyError(error),
        }),
      );
  };
  const copyChallanLink = (id: string) => {
    void createOperationChallanLink(id)
      .then(async (url) => {
        await copyText(url);
        toast.success("Link copied");
      })
      .catch((error: unknown) =>
        toast.error("Could not copy the link", {
          description: friendlyError(error, "Try again in a moment."),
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
  const turnOffChallanLink = (row: ChallanDraft) => {
    void confirm({
      title: "Turn off this challan link?",
      description:
        "The shared link and every printed QR code stop working at once. The next print or Copy link makes a new link.",
      confirmLabel: "Turn off link",
      destructive: true,
      onConfirm: async () => {
        try {
          await revokeOperationChallanLink(row.id);
          toast.success("Link turned off");
        } catch (error) {
          toast.error("Could not turn off the link", {
            description: friendlyError(error),
          });
          throw error;
        }
      },
    });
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
    void confirm({
      title: "Delete this challan entry?",
      description:
        "The entry moves to the Recycle bin and its stock movement is reversed.",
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
    ...(companyId && canSave
      ? [
          {
            label: "Copy link",
            name: "Copy link for " + row.challanNo,
            icon: Copy,
            onSelect: () => copyChallanLink(row.id),
          },
          {
            label: "Turn off link",
            name: "Turn off link for " + row.challanNo,
            icon: Link2Off,
            onSelect: () => turnOffChallanLink(row),
          },
        ]
      : []),
    {
      label: "History",
      name: "Change history for " + row.challanNo,
      icon: RotateCcwClock,
      onSelect: () => appendLayer({ kind: "history", id: row.id }),
    },
    ...(companyId && canSave
      ? [
          {
            label: "Delete",
            name: "Delete " + row.challanNo,
            icon: Trash,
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
        hidden={layers.length > 0}
        inert={layers.length > 0}
        className="work-page-host"
      >
        <PageLayout>
          <PageHeader
            title="Challans"
            action={
              <>
                {/* Hover intent on the menu trigger warms the series dialog's
                 * chunk. A focus handler would trip the accessibility rule
                 * for static elements, so the span tracks the pointer only.
                 * `contents` keeps the span out of the flex geometry, so the
                 * header action's child rules see the same shapes as before. */}
                <span
                  className="contents"
                  onPointerEnter={prefetchChallanSeriesDialog}
                >
                  <MoreMenu
                    label="More challan actions"
                    items={[
                      ...(canSave
                        ? [
                            {
                              id: "series-settings",
                              label: "Series settings",
                              icon: Settings,
                              disabled: !companyId,
                              onSelect: () => setSeriesDialogOpen(true),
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
                </span>
                {canSave && (
                  <PagePrimaryAction
                    disabled={!companyId}
                    onClick={() => appendLayer({ kind: "new" })}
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
                    : undefined
                  : fmtKg(0),
                unit: "kg",
              },
              {
                label: "Saved challans",
                singular: "Saved challan",
                value: companyId
                  ? summary
                    ? fmtInt(summary.count)
                    : undefined
                  : "0",
              },
              {
                label: "Total rows",
                value: companyId
                  ? summary
                    ? fmtInt(summary.totalRows)
                    : undefined
                  : "0",
              },
            ]}
          />

          <section ref={registerSectionRef} className="register-section">
            <RegisterToolbar
              loading={recordsQuery.isPending}
              title="Challans"
              count={companyId && summary ? matchingCount : undefined}
              total={companyId && summary ? totalSaved : undefined}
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
            >
              <RegisterFilterField
                label="Challan type"
                value={filters.challanType}
                options={CHALLAN_TYPE_OPTIONS}
                onChange={(value) =>
                  setFilters((current) => ({
                    ...current,
                    challanType:
                      value === "delivery" ||
                      value === "return" ||
                      value === "custom"
                        ? value
                        : "",
                  }))
                }
              />
              <RegisterFilterField
                label="Challan date"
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
                    <EmptyDescription>
                      {noCompany
                        ? "Challan records and their numbers belong to one company."
                        : companyId
                          ? "Saved challans with their party, item rows and transport details appear here."
                          : "Challan records and their numbers belong to one company. Choose it from the company switcher."}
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
            key={`${layer.kind}-${layer.kind === "new" ? index : layer.id}`}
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
                  kind="challan"
                  company={companyId}
                  id={layer.id}
                  onBack={back}
                />
              </Suspense>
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
                  <ChallanDetailsPage
                    record={record}
                    typeTitle={challanTypeTitle(record)}
                    canManage={canSave}
                    onBack={back}
                    onEdit={() => appendLayer({ kind: "edit", id: record.id })}
                    onPrint={() => printChallan(record, false)}
                    onPrintTriplicate={() => printChallan(record, true)}
                    onCopyLink={() => copyChallanLink(record.id)}
                    onTurnOffLink={() => turnOffChallanLink(record)}
                    onHistory={() =>
                      appendLayer({ kind: "history", id: record.id })
                    }
                    onDelete={deleteChallan}
                  />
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
                  <ChallanForm
                    companyId={companyId}
                    initialDraft={record}
                    onBack={back}
                    onSaved={() => closeLayers(index)}
                    onPrintSaved={printSavedChallan}
                    onCopySavedLink={copyChallanLink}
                  />
                )}
              </OperationRecordPage>
            ) : (
              <ChallanForm
                companyId={companyId}
                initialDraft={null}
                prefillOrderId={params.get("orderId")}
                prefillPackingId={params.get("packingId")}
                prefillReceiveId={params.get("receiveId")}
                onBack={back}
                onSaved={() => closeLayers(index)}
                onPrintSaved={printSavedChallan}
                onCopySavedLink={copyChallanLink}
              />
            )}
          </div>
        );
      })}
      <Suspense fallback={null}>
        {seriesDialogOpen && companyId && (
          <ChallanSeriesDialog
            companyId={companyId}
            onClose={() => setSeriesDialogOpen(false)}
          />
        )}
      </Suspense>
    </>
  );
}
