import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useSearchParams } from "react-router-dom";

import {
  Building2,
  History,
  ListChecks,
  PackageOpen,
  Plus,
  Scale,
  UserRound,
  Weight,
} from "lucide-react";
import {
  canWork,
  fmtDay,
  fmtKg,
  type RawEntry,
  type RawStockSummary,
  type JobSource,
  type MasterRecord,
} from "@kataria-syntex/shared";
import {
  friendlyError,
  useAuth,
  toastError,
  toastSuccess,
  selectRawEntries,
  formatReceiptWeight,
  formatReceiptCounts,
  summarizeReceiptWeights,
  type RawEntryFilters,
  type RawEntrySortKey,
  type RegisterSort,
} from "@kataria-syntex/app-core";

import {
  deleteRawEntry,
  listJobWork,
  listMasterRecords,
  listRawEntries,
} from "@/lib/business-api";
import { useMasters } from "@/store/masters";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { HistoryPage } from "@/ui/components/history-page";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { MetricStrip } from "@/ui/components/metric-strip";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { RawMaterialFormPage } from "@/ui/components/raw-material-form";
import { nearestScrollContainer, WorkPage } from "@/ui/components/work-page";
import { JobSendForm } from "@/ui/components/job-send-form";
import {
  RegisterBoard,
  RegisterMoveButton,
  RegisterViewControl,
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
import { hasOpenWorkDialog } from "@/ui/components/work-tabs";
import { RawStockStatus } from "@/ui/components/raw-stock-facts";
import { RawStockPage } from "@/ui/components/raw-stock-page";
import {
  RegisterCard,
  RegisterTable,
  RegisterToolbarSkeleton,
} from "@/ui/components/register-card";
import {
  REGISTER_PERIOD_OPTIONS,
  RegisterFilterField,
  RegisterNoMatches,
  RegisterRevealEnd,
  RegisterToolbar,
  RegisterVirtualSpacer,
  RegisterWindowRows,
  SortableHeading,
  useRegisterReveal,
  useRegisterWindow,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { Skeleton } from "@/ui/components/motion";
import { Button } from "@/ui/components/ui/button";
import { Badge } from "@/ui/components/ui/badge";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { IconButton } from "@/ui/components/icon-button";
import { ThinCreateDialog } from "@/ui/components/ui/picker";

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
  { label: "Newest first", sort: DEFAULT_SORT },
  { label: "Oldest first", sort: { key: "date", direction: "asc" } },
  {
    label: "Sender: A to Z",
    sort: { key: "supplierName", direction: "asc" },
  },
  {
    label: "Sender: Z to A",
    sort: { key: "supplierName", direction: "desc" },
  },
  { label: "Lot: low to high", sort: { key: "lotNo", direction: "asc" } },
  { label: "Lot: high to low", sort: { key: "lotNo", direction: "desc" } },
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

function rawColumn(summary: RawStockSummary | undefined) {
  if (!summary) return "unavailable";
  if (summary.requiresCheck) return "check";
  if (summary.allMaterialMoved || summary.availableKg === 0) return "empty";
  return "available";
}

function rawName(entry: RawEntry) {
  return entry.lotNo ? `Lot ${entry.lotNo}` : (entry.supplierName ?? "receipt");
}

function rawAvailable(summary: RawStockSummary | undefined) {
  if (!summary) return "Unavailable";
  if (summary.requiresCheck) return "Check needed";
  return summary.availableKg === null ? "Unknown" : fmtKg(summary.availableKg);
}

function RawReceiptWeight({
  entry,
  stock,
}: {
  entry: RawEntry;
  stock: RawStockSummary | undefined;
}) {
  return (
    <div className="text-right tabular-nums">
      <p className="font-semibold text-foreground">
        {formatReceiptWeight(entry.netKg)}
      </p>
      <p className="mt-1 text-xs font-normal whitespace-normal text-muted-foreground">
        Available: {rawAvailable(stock)}
        {stock && !stock.requiresCheck && stock.availableKg !== null
          ? " kg"
          : ""}
      </p>
    </div>
  );
}

/** null for a new receipt; otherwise the record the layer needs. */
function layerEntryId(layer: WorkTaskLayer): string | null {
  if (layer.kind === "receipt") return layer.mode === "new" ? null : layer.id;
  return layer.id;
}

export function RawMaterialPage() {
  const user = useAuth((state) => state.user);
  const canManage = canWork(user, "receipts.manage");
  const canSend = canWork(user, "job_work.manage");
  const { view, setView } = useRegisterView();
  const [params, setParams] = useSearchParams();
  const requestedEntryId = params.get("entry");
  const loaded = useMasters((s) => s.loaded);
  const companies = useMasters((s) => s.companies);
  const activeCompanyId = useMasters((s) => s.activeCompanyId);
  const addCompany = useMasters((s) => s.addCompany);

  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [sort, setSort] = useState(DEFAULT_SORT);
  const [entries, setEntries] = useState<RawEntry[] | null>(null);
  const [stock, setStock] = useState<Record<string, RawStockSummary>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [companyOpen, setCompanyOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const deletingRef = useRef(false);
  const loadSequence = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const registerTitleRef = useRef<HTMLHeadingElement>(null);
  const { confirm, dialog } = useConfirm();

  const loadMasters = useCallback(async () => {
    try {
      await useMasters.getState().load();
    } catch (err) {
      setLoadError(friendlyError(err, "Could not load your companies."));
    }
  }, []);

  const loadEntries = useCallback(async () => {
    const sequence = ++loadSequence.current;
    const state = useMasters.getState();
    if (!state.loaded) return;
    const companyId = state.activeCompanyId;
    if (!companyId) {
      setEntries([]);
      setStock({});
      setLoadError(null);
      return;
    }
    try {
      const res = await listRawEntries(companyId);
      // The latest request for the company on screen wins: a slow reply for
      // the previous company must never paint this register.
      if (
        sequence !== loadSequence.current ||
        useMasters.getState().activeCompanyId !== companyId
      ) {
        return;
      }
      setEntries(res.entries);
      setStock(res.stock);
      setLoadError(null);
    } catch (err) {
      if (
        sequence !== loadSequence.current ||
        useMasters.getState().activeCompanyId !== companyId
      ) {
        return;
      }
      setEntries(null);
      setStock({});
      setLoadError(friendlyError(err, "Could not load entries."));
    }
  }, []);

  // Reference data once per visit; a failure keeps its message until retry.
  useEffect(() => {
    void loadMasters();
  }, [loadMasters]);

  const resetCompany = useRef(activeCompanyId);
  // Resuming an open work tab refreshes data without clearing its filters.
  useEffect(() => {
    if (resetCompany.current === activeCompanyId) return;
    resetCompany.current = activeCompanyId;
    setEntries(null);
    setStock({});
    setSearch("");
    setFilters(EMPTY_FILTERS);
    setSort(DEFAULT_SORT);
  }, [activeCompanyId]);

  useEffect(() => {
    void loadEntries();
  }, [loadEntries, loaded, activeCompanyId, reloadTick]);

  // The task stack is derived from the URL: every layer an open page needs
  // is right here, including on a reload. Layers whose record vanished are
  // dropped with their nested pages.
  const layers = useMemo(
    () => parseWorkTaskStack(params.get(WORK_TASK_PARAM)),
    [params],
  );

  useEffect(() => {
    if (entries === null) return;
    const missing = layers.findIndex((layer) => {
      const id = layerEntryId(layer);
      return (
        layer.kind !== "send" &&
        id !== null &&
        !entries.some((entry) => entry.id === id)
      );
    });
    if (missing === -1) return;
    toastError("That receipt isn't available anymore.");
    setParams(
      (current) => {
        const currentStack = parseWorkTaskStack(current.get(WORK_TASK_PARAM));
        return withWorkTaskStack(current, currentStack.slice(0, missing));
      },
      { replace: true },
    );
    reestablishSaveTrap();
  }, [entries, layers, setParams]);

  useLayerScrollMemory(rootRef, layers.length);

  // After a layer closes, focus the page that is now on top — the register
  // or the parent task page — unless a confirmation dialog owns focus.
  const focusDepth = useRef(0);
  useLayoutEffect(() => {
    const previous = focusDepth.current;
    focusDepth.current = layers.length;
    if (layers.length >= previous) return;
    if (hasOpenWorkDialog()) return;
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
    if (!requestedEntryId || entries === null) return;
    const entry = entries.find((item) => item.id === requestedEntryId);
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("entry");
        if (!entry) {
          toastError("That receipt isn't available anymore.");
          return next;
        }
        const stack = parseWorkTaskStack(next.get(WORK_TASK_PARAM));
        const hasReceipt = stack.some((layer) => layer.kind === "receipt");
        return withWorkTaskStack(next, [
          ...stack,
          ...(hasReceipt
            ? []
            : [{ kind: "receipt", mode: "edit", id: entry.id } as const]),
        ]);
      },
      { replace: true },
    );
    reestablishSaveTrap();
  }, [entries, requestedEntryId, setParams]);

  const retry = () => {
    setLoadError(null);
    setReloadTick((t) => t + 1);
    void loadMasters();
  };

  const openCreate = () => {
    appendLayer({ kind: "receipt", mode: "new" });
  };

  const openEdit = (entry: RawEntry) => {
    appendLayer({ kind: "receipt", mode: "edit", id: entry.id });
  };

  const onDelete = async (entry: RawEntry) => {
    if (deletingRef.current) return;
    deletingRef.current = true;
    try {
      await confirm({
        title: `Delete ${entry.supplierName ?? "receipt"}${entry.lotNo ? ` · Lot ${entry.lotNo}` : ""} · ${formatReceiptWeight(entry.netKg)}?`,
        description:
          "It moves to the Recycle bin for 30 days, and its stock leaves with it.",
        confirmLabel: "Delete",
        destructive: true,
        onConfirm: async () => {
          setDeleting(true);
          try {
            await deleteRawEntry(entry.id);
            toastSuccess("Entry deleted.");
            closeLayers(0);
            setReloadTick((t) => t + 1);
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
  };

  const filteredEntries = useMemo(
    () => selectRawEntries(entries ?? [], search, filters, sort),
    [entries, search, filters, sort],
  );
  const viewKey = JSON.stringify([activeCompanyId, search, filters, sort]);
  const phone = useFormFactor();
  const reveal = useRegisterReveal(filteredEntries, viewKey);
  const tableWindow = useRegisterWindow(reveal.rows, reveal.sentinelRef, 72);
  const cardsWindow = useRegisterWindow(reveal.rows, reveal.sentinelRef, 160);
  const tableItems = tableWindow.getVirtualItems();
  const tableBottom = tableItems.length
    ? tableWindow.getTotalSize() - tableItems[tableItems.length - 1].end
    : 0;
  const cardsItems = cardsWindow.getVirtualItems();
  const filterOptions = useMemo(() => {
    const suppliers = new Map<string, string>();
    const owners = new Map<string, string>();
    const deniers = new Set<string>();
    for (const entry of entries ?? []) {
      if (entry.supplierId && entry.supplierName)
        suppliers.set(entry.supplierId, entry.supplierName);
      owners.set(entry.ownerId, entry.ownerName);
      if (entry.denier) deniers.add(entry.denier);
    }
    const named = (values: Map<string, string>) =>
      [...values]
        .map(([value, label]) => ({ value, label }))
        .sort((a, b) =>
          a.label.localeCompare(b.label, "en-IN", {
            numeric: true,
            sensitivity: "base",
          }),
        );
    return {
      suppliers: [{ value: "", label: "All senders" }, ...named(suppliers)],
      owners: [{ value: "", label: "All owners" }, ...named(owners)],
      deniers: [
        { value: "", label: "All deniers" },
        ...[...deniers]
          .sort((a, b) => a.localeCompare(b, "en-IN", { numeric: true }))
          .map((value) => ({ value, label: value })),
      ],
    };
  }, [entries]);
  const activeFilters = [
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
  ];
  const clearAll = () => {
    setSearch("");
    setFilters(EMPTY_FILTERS);
  };
  const weights = useMemo(
    () => summarizeReceiptWeights(filteredEntries),
    [filteredEntries],
  );
  const supplierCount = useMemo(
    () =>
      new Set(
        filteredEntries.flatMap((entry) =>
          entry.supplierId === null ? [] : [entry.supplierId],
        ),
      ).size,
    [filteredEntries],
  );
  const activeCompanyName = useMemo(
    () => companies.find((company) => company.id === activeCompanyId)?.name,
    [companies, activeCompanyId],
  );
  const noCompany = loaded && companies.length === 0;
  const hasEntries = entries !== null && entries.length > 0;
  const rawMoves = (entry: RawEntry): RegisterMove[] => {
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
  };
  const boardCounts = Object.fromEntries(
    RAW_COLUMNS.map((column) => [
      column.id,
      filteredEntries.filter(
        (entry) => rawColumn(stock[entry.id]) === column.id,
      ).length,
    ]),
  );

  const action =
    !loaded ||
    !(noCompany ? canWork(user, "masters.manage") : canManage) ? undefined : (
      <Button
        onClick={noCompany ? () => setCompanyOpen(true) : openCreate}
        shape="capsule"
        className="page-primary-action"
        aria-label={noCompany ? "Add company" : "New entry"}
        title={noCompany ? "Add company" : "New entry"}
      >
        <Plus className="size-4" aria-hidden />
        <span>{noCompany ? "Add company" : "New entry"}</span>
      </Button>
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
    if (layer.kind === "receipt") {
      if (layer.mode === "edit" && entries === null)
        return (
          <div key={key} {...layerProps}>
            <WorkLayerSkeleton />
          </div>
        );
      const editingEntry =
        layer.mode === "new"
          ? null
          : (entries?.find((entry) => entry.id === layer.id) ?? null);
      if (layer.mode === "edit" && !editingEntry) return null;
      return (
        <div key={key} {...layerProps}>
          <RawMaterialFormPage
            editing={editingEntry}
            onBack={() => closeLayers(index)}
            onSaved={() => setReloadTick((tick) => tick + 1)}
            onDelete={(entry) => void onDelete(entry)}
            deleting={deleting}
            onOpenStock={(entry) =>
              appendLayer({ kind: "stock", id: entry.id })
            }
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
            onSaved={() => {
              void loadEntries().then(() => closeLayers(index));
            }}
          />
        </div>
      );
    }
    const recordEntry = entries?.find((entry) => entry.id === layer.id) ?? null;
    if (entries === null)
      return (
        <div key={key} {...layerProps}>
          <WorkLayerSkeleton />
        </div>
      );
    if (!recordEntry) return null;
    if (layer.kind === "stock" || layer.kind === "check") {
      const stockKey = `${recordEntry.id}:${activeCompanyId}:${user?.id}:${user?.permissionVersion}:${user?.workRole?.version}`;
      return (
        <div key={key} {...layerProps}>
          <RawStockPage
            key={stockKey}
            entry={recordEntry}
            initialCheck={layer.kind === "check"}
            onBack={() => closeLayers(index)}
            onChanged={() => setReloadTick((tick) => tick + 1)}
          />
        </div>
      );
    }
    return (
      <div key={key} {...layerProps}>
        <HistoryPage
          entry={recordEntry}
          onBack={() => closeLayers(index)}
          onRestored={() => setReloadTick((tick) => tick + 1)}
        />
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
            description="Yarn receipts and available references."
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

          {!(loadError && entries === null) && (
            <>
              {(entries === null || hasEntries) && (
                <MetricStrip
                  metrics={[
                    {
                      label: weights.unweighedCount
                        ? "Known received"
                        : "Total received",
                      value:
                        entries === null ? undefined : fmtKg(weights.knownKg),
                      unit: "kg",
                      detail: weights.unweighedCount
                        ? `${weights.unweighedCount} ${weights.unweighedCount === 1 ? "receipt has" : "receipts have"} unknown weight.`
                        : undefined,
                      icon: Weight,
                    },
                    {
                      label: "Receipts",
                      value:
                        entries === null
                          ? undefined
                          : filteredEntries.length.toLocaleString("en-IN"),
                      icon: ListChecks,
                    },
                    {
                      label: "Senders",
                      value:
                        entries === null
                          ? undefined
                          : supplierCount.toLocaleString("en-IN"),
                      icon: Building2,
                    },
                  ]}
                />
              )}

              <RegisterCard>
                {entries === null ? (
                  <RegisterToolbarSkeleton />
                ) : (
                  <RegisterToolbar
                    title="Received entries"
                    count={
                      entries === null ? undefined : filteredEntries.length
                    }
                    total={entries?.length}
                    search={search}
                    onSearchChange={setSearch}
                    searchLabel="Search raw material entries"
                    placeholder="Search sender, lot, owner, denier, challan or notes…"
                    sort={sort}
                    sortOptions={SORT_OPTIONS}
                    onSortChange={setSort}
                    filters={activeFilters}
                    onClearFilters={() => setFilters(EMPTY_FILTERS)}
                    onClearAll={clearAll}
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
                      presentation="popup"
                    />
                  </RegisterToolbar>
                )}

                {entries !== null && (
                  <RegisterViewControl value={view} onChange={setView} />
                )}

                {entries === null ? (
                  <EntriesSkeleton />
                ) : noCompany ? (
                  <Empty className="m-3 border-0 md:m-4">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <Building2 aria-hidden />
                      </EmptyMedia>
                      <EmptyTitle>Add a company first</EmptyTitle>
                      <EmptyDescription className="text-sm">
                        Raw material belongs to a company. Add yours, then
                        record the first receipt.
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                ) : entries.length === 0 ? (
                  <Empty className="m-3 border-0 md:m-4">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <PackageOpen aria-hidden />
                      </EmptyMedia>
                      <EmptyTitle>No yarn received yet</EmptyTitle>
                      <EmptyDescription className="text-sm">
                        Use New entry to record the first receipt. Sender and
                        references can be left blank.
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                ) : filteredEntries.length === 0 ? (
                  <RegisterNoMatches onClear={clearAll} />
                ) : (
                  <>
                    {view === "board" ? (
                      <RegisterBoard
                        label="Raw material board"
                        columns={RAW_COLUMNS.filter(
                          (column) =>
                            column.id !== "unavailable" ||
                            boardCounts.unavailable > 0,
                        )}
                        records={reveal.rows}
                        columnFor={(entry) => rawColumn(stock[entry.id])}
                        recordName={rawName}
                        movesFor={rawMoves}
                        counts={boardCounts}
                        renderCard={(entry) => {
                          const summary = stock[entry.id];
                          return (
                            <div className="register-board-card-content">
                              <button
                                type="button"
                                className="record-link"
                                aria-label={`${canManage ? "Edit" : "Details for"} ${entry.supplierName ?? "receipt"}`}
                                onClick={() => openEdit(entry)}
                              >
                                {entry.supplierName ?? "No sender recorded"}
                              </button>
                              <p className="text-sm text-muted-foreground">
                                {entry.lotNo ? `Lot ${entry.lotNo}` : "No lot"}
                                {entry.denier ? ` · ${entry.denier}` : ""}
                              </p>
                              <p className="mt-2 text-sm font-semibold tabular-nums">
                                {!summary
                                  ? "Stock unavailable"
                                  : summary.requiresCheck
                                    ? "Check stock before moving"
                                    : summary.availableKg === null
                                      ? "Available: Unknown"
                                      : `Available: ${fmtKg(summary.availableKg)} kg`}
                              </p>
                              <p className="mt-1 text-xs text-muted-foreground">
                                {entry.ownerName} · {fmtDay(entry.date)}
                              </p>
                              {summary && (
                                <RawStockStatus
                                  stock={summary}
                                  className="mt-2"
                                />
                              )}
                              <div className="register-board-card-actions mt-2">
                                <IconButton
                                  variant="ghost"
                                  aria-label={`Stock for ${entry.lotNo ?? entry.supplierName ?? "receipt"}`}
                                  title="Stock checks and corrections"
                                  onClick={() =>
                                    appendLayer({ kind: "stock", id: entry.id })
                                  }
                                >
                                  <Scale className="size-4" aria-hidden />
                                </IconButton>
                                <IconButton
                                  variant="ghost"
                                  aria-label={`History for ${entry.supplierName ?? "receipt"}`}
                                  title="Entry history"
                                  onClick={() =>
                                    appendLayer({
                                      kind: "history",
                                      id: entry.id,
                                    })
                                  }
                                >
                                  <History className="size-4" aria-hidden />
                                </IconButton>
                              </div>
                            </div>
                          );
                        }}
                      />
                    ) : phone ? (
                      <ul
                        className="receipt-cards register-virtual-list"
                        style={{ height: cardsWindow.getTotalSize() }}
                      >
                        {cardsItems.map((virtualRow) => {
                          const entry = reveal.rows[virtualRow.index];
                          return (
                            <li
                              key={entry.id}
                              data-index={virtualRow.index}
                              ref={cardsWindow.measureElement}
                              className="receipt-card"
                              style={{
                                transform: `translateY(${virtualRow.start}px)`,
                              }}
                            >
                              <div className="receipt-summary">
                                <div className="min-w-0">
                                  <button
                                    type="button"
                                    aria-label={`${canManage ? "Edit" : "Details for"} ${entry.supplierName ?? "receipt"}`}
                                    onClick={() => openEdit(entry)}
                                    className="receipt-title text-left"
                                  >
                                    {entry.supplierName ?? "No sender recorded"}
                                  </button>
                                  <p className="receipt-details">
                                    <span className="tabular-nums">
                                      {fmtDay(entry.date)}
                                    </span>
                                    <span className="tabular-nums">
                                      {entry.lotNo
                                        ? `Lot ${entry.lotNo}`
                                        : "No lot"}
                                    </span>
                                    {entry.denier && (
                                      <>
                                        <span>{entry.denier}</span>
                                      </>
                                    )}
                                  </p>
                                </div>
                                <div className="flex min-h-(--touch-min) shrink-0 items-center justify-end text-right">
                                  <RawReceiptWeight
                                    entry={entry}
                                    stock={stock[entry.id]}
                                  />
                                </div>
                              </div>
                              {formatReceiptCounts(entry) && (
                                <p className="mt-2 text-xs tabular-nums text-muted-foreground">
                                  {formatReceiptCounts(entry)}
                                </p>
                              )}
                              {entry.challanNo && (
                                <p className="mt-2 text-xs text-muted-foreground">
                                  Challan {entry.challanNo}
                                </p>
                              )}
                              {entry.notes && (
                                <p className="mt-2 line-clamp-2 break-words text-xs text-muted-foreground">
                                  {entry.notes}
                                </p>
                              )}
                              {stock[entry.id] && (
                                <RawStockStatus
                                  stock={stock[entry.id]}
                                  className="mt-2"
                                />
                              )}
                              <div className="receipt-footer flex-wrap">
                                <div className="flex w-full min-w-0 items-center gap-2">
                                  <span className="receipt-owner">
                                    <UserRound
                                      className="size-3.5"
                                      aria-hidden
                                    />
                                    <span className="record-owner-name">
                                      {entry.ownerName}
                                    </span>
                                  </span>
                                  {entry.ownerType === "party" && (
                                    <Badge
                                      variant="outline"
                                      className="border-transparent bg-accent text-accent-foreground"
                                    >
                                      Party
                                    </Badge>
                                  )}
                                </div>
                                <div className="flex w-full flex-wrap items-center justify-end gap-1">
                                  <RegisterMoveButton
                                    name={rawName(entry)}
                                    moves={rawMoves(entry)}
                                  />
                                  <IconButton
                                    variant="ghost"
                                    aria-label={`Stock for ${entry.lotNo ?? entry.supplierName ?? "receipt"}`}
                                    title="Stock checks and corrections"
                                    onClick={() =>
                                      appendLayer({
                                        kind: "stock",
                                        id: entry.id,
                                      })
                                    }
                                  >
                                    <Scale className="size-4" aria-hidden />
                                  </IconButton>

                                  <IconButton
                                    variant="ghost"
                                    aria-label={`History for ${entry.supplierName ?? "receipt"}`}
                                    title="Entry history"
                                    onClick={() =>
                                      appendLayer({
                                        kind: "history",
                                        id: entry.id,
                                      })
                                    }
                                  >
                                    <History className="size-4" aria-hidden />
                                  </IconButton>
                                </div>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <RegisterTable label="Raw material records">
                        <table className="data-table raw-material-table">
                          <caption className="sr-only">
                            Raw material received
                            {activeCompanyName
                              ? ` for ${activeCompanyName}`
                              : ""}
                          </caption>
                          <thead>
                            <tr>
                              <SortableHeading
                                column="supplierName"
                                sort={sort}
                                onSortChange={setSort}
                              >
                                Sender
                              </SortableHeading>
                              <SortableHeading
                                column="lotNo"
                                sort={sort}
                                onSortChange={setSort}
                                className="register-col-lot"
                              >
                                Lot / denier
                              </SortableHeading>
                              <SortableHeading
                                column="ownerName"
                                sort={sort}
                                onSortChange={setSort}
                                className="register-col-owner hidden lg:table-cell"
                              >
                                Owner
                              </SortableHeading>
                              <SortableHeading
                                column="date"
                                sort={sort}
                                onSortChange={setSort}
                                className="register-col-date"
                              >
                                Date
                              </SortableHeading>
                              <SortableHeading
                                column="netKg"
                                sort={sort}
                                onSortChange={setSort}
                                className="register-col-weight text-right"
                              >
                                Net kg
                              </SortableHeading>
                              <th
                                scope="col"
                                className="register-col-actions text-right"
                              >
                                Actions
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            <RegisterWindowRows
                              items={tableItems}
                              colSpan={6}
                              renderRow={(virtualRow) => {
                                const entry = reveal.rows[virtualRow.index];
                                return (
                                  <tr
                                    key={entry.id}
                                    data-index={virtualRow.index}
                                    ref={tableWindow.measureElement}
                                    className="group/receipt"
                                  >
                                    <td>
                                      <div className="supplier-cell">
                                        <span
                                          className="record-initial hidden xl:grid"
                                          aria-hidden
                                        >
                                          {entry.supplierName
                                            ?.slice(0, 2)
                                            .toUpperCase() ?? "—"}
                                        </span>
                                        <div className="min-w-0">
                                          <button
                                            type="button"
                                            aria-label={`${canManage ? "Edit" : "Details for"} ${entry.supplierName ?? "receipt"}`}
                                            onClick={() => openEdit(entry)}
                                            className="record-link"
                                          >
                                            {entry.supplierName ??
                                              "No sender recorded"}
                                          </button>
                                          {entry.challanNo && (
                                            <p className="mt-0.5 truncate text-xs text-muted-foreground">
                                              Challan {entry.challanNo}
                                            </p>
                                          )}
                                          {entry.notes && (
                                            <p className="mt-0.5 line-clamp-2 break-words text-xs text-muted-foreground">
                                              {entry.notes}
                                            </p>
                                          )}
                                          <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground lg:hidden">
                                            <span className="record-owner-name">
                                              {entry.ownerName}
                                            </span>
                                            {entry.ownerType === "party" && (
                                              <Badge
                                                variant="outline"
                                                className="border-transparent bg-accent text-accent-foreground"
                                              >
                                                Party
                                              </Badge>
                                            )}
                                          </p>
                                        </div>
                                      </div>
                                    </td>
                                    <td className="px-4 py-3">
                                      <p className="text-sm tabular-nums text-foreground">
                                        {entry.lotNo ?? "—"}
                                      </p>
                                      {entry.denier && (
                                        <p className="mt-0.5 text-xs text-muted-foreground">
                                          {entry.denier}
                                        </p>
                                      )}
                                      {formatReceiptCounts(entry) && (
                                        <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
                                          {formatReceiptCounts(entry)}
                                        </p>
                                      )}
                                    </td>
                                    <td className="hidden px-4 py-3 lg:table-cell">
                                      <div className="flex min-w-0 items-center gap-1.5">
                                        <span className="record-owner-name text-sm text-muted-foreground">
                                          {entry.ownerName}
                                        </span>
                                        {entry.ownerType === "party" && (
                                          <Badge
                                            variant="outline"
                                            className="border-transparent bg-accent text-accent-foreground"
                                          >
                                            Party
                                          </Badge>
                                        )}
                                      </div>
                                    </td>
                                    <td className="px-4 py-3 text-sm whitespace-nowrap tabular-nums text-muted-foreground">
                                      {fmtDay(entry.date)}
                                    </td>
                                    <td className="px-4 py-3 text-right text-sm font-semibold whitespace-nowrap tabular-nums text-foreground">
                                      <RawReceiptWeight
                                        entry={entry}
                                        stock={stock[entry.id]}
                                      />
                                      {stock[entry.id] && (
                                        <RawStockStatus
                                          stock={stock[entry.id]}
                                          className="mt-1 ml-auto flex w-fit whitespace-normal"
                                        />
                                      )}
                                    </td>
                                    <td className="px-4 py-3">
                                      <div className="flex items-center justify-end gap-1">
                                        <RegisterMoveButton
                                          name={rawName(entry)}
                                          moves={rawMoves(entry)}
                                        />
                                        <IconButton
                                          variant="ghost"
                                          size="icon-sm"
                                          aria-label={`Stock for ${entry.lotNo ?? entry.supplierName ?? "receipt"}`}
                                          title="Stock checks and corrections"
                                          onClick={() =>
                                            appendLayer({
                                              kind: "stock",
                                              id: entry.id,
                                            })
                                          }
                                        >
                                          <Scale
                                            className="size-4"
                                            aria-hidden
                                          />
                                        </IconButton>
                                        <IconButton
                                          variant="ghost"
                                          size="icon-sm"
                                          aria-label={`History for ${entry.supplierName ?? "receipt"}`}
                                          title="History"
                                          onClick={() =>
                                            appendLayer({
                                              kind: "history",
                                              id: entry.id,
                                            })
                                          }
                                        >
                                          <History
                                            className="size-4"
                                            aria-hidden
                                          />
                                        </IconButton>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              }}
                            />
                            <RegisterVirtualSpacer
                              height={tableBottom}
                              colSpan={6}
                            />
                          </tbody>
                        </table>
                      </RegisterTable>
                    )}

                    <RegisterRevealEnd
                      shown={reveal.shown}
                      total={reveal.total}
                      allShown={reveal.allShown}
                      sentinelRef={reveal.sentinelRef}
                    />
                  </>
                )}
              </RegisterCard>
            </>
          )}

          <ThinCreateDialog
            open={companyOpen}
            onOpenChange={setCompanyOpen}
            title="Add company"
            placeholder="Company name"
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
  onSaved: () => void;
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
      listRawEntries(companyId),
      listJobWork(companyId),
      listMasterRecords("party"),
      listMasterRecords("color"),
      listMasterRecords("tare_item"),
    ])
      .then(([raw, job, parties, colors, tare]) => {
        if (
          !live ||
          useMasters.getState().activeCompanyId !== companyId ||
          useAuth.getState().user?.id !== accountId
        )
          return;
        const matches = job.stock.filter(
          (source) => source.receiptId === receiptId,
        );
        if (
          !raw.entries.some((entry) => entry.id === receiptId) ||
          rawColumn(raw.stock[receiptId]) !== "available" ||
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
          stock: job.stock,
          masters: [...parties.records, ...colors.records, ...tare.records],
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
    return (
      <WorkPage
        id="raw-send-loading"
        title="Send to job worker"
        onBack={onBack}
      >
        {error ? (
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
        ) : (
          <p role="status">Loading current stock…</p>
        )}
      </WorkPage>
    );
  }
  return (
    <JobSendForm
      companyId={companyId}
      stock={result.stock}
      masters={result.masters}
      initialSourceId={result.source.id}
      onBack={onBack}
      onSaved={() => {
        if (
          useMasters.getState().activeCompanyId === companyId &&
          useAuth.getState().user?.id === accountId
        )
          onSaved();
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
  );
}

/** Placeholder shown while a task layer waits for its record to load. */
function WorkLayerSkeleton() {
  return (
    <PageLayout width="compact" className="work-page">
      <div role="status" className="flex flex-col gap-4">
        <span className="sr-only">Loading page</span>
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-4 w-80 max-w-full" />
        <Skeleton className="h-72 w-full rounded-(--radius-surface)" />
      </div>
    </PageLayout>
  );
}

function EntriesSkeleton() {
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">Loading entries</span>
      <div aria-hidden className="divide-y divide-border">
        {Array.from({ length: 5 }, (_, index) => (
          <div key={index} className="flex items-center gap-4 px-4 py-4">
            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton className="h-4 w-40 max-w-full" />
              <Skeleton className="h-3 w-24 max-w-full" />
            </div>
            <Skeleton className="hidden h-4 w-20 md:block" />
            <Skeleton className="hidden h-4 w-24 md:block" />
            <Skeleton className="h-4 w-14 shrink-0" />
          </div>
        ))}
      </div>
    </div>
  );
}
