import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

import {
  Building2,
  History,
  ListChecks,
  PackageOpen,
  Pencil,
  Plus,
  UserRound,
  Weight,
} from "lucide-react";
import { fmtDay, fmtKg, type RawEntry } from "@kataria-syntex/shared";
import {
  friendlyError,
  toastError,
  toastSuccess,
  selectRawEntries,
  type RawEntryFilters,
  type RawEntrySortKey,
  type RegisterSort,
} from "@kataria-syntex/app-core";

import { deleteRawEntry, listRawEntries } from "@/lib/business-api";
import { useMasters } from "@/store/masters";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { HistoryDialog } from "@/ui/components/history-dialog";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { MetricStrip } from "@/ui/components/metric-strip";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { RawMaterialFormDialog } from "@/ui/components/raw-material-form";
import {
  RegisterCard,
  RegisterTable,
  RegisterToolbarSkeleton,
} from "@/ui/components/register-card";
import {
  REGISTER_PERIOD_OPTIONS,
  RegisterFilterField,
  RegisterNoMatches,
  RegisterPagination,
  RegisterToolbar,
  SortableHeading,
  useRegisterPagination,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
import { Skeleton } from "@/ui/components/motion";
import { Button } from "@/ui/components/ui/button";
import { Badge } from "@/ui/components/ui/badge";
import {
  Empty,
  EmptyContent,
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
    label: "Supplier: A to Z",
    sort: { key: "supplierName", direction: "asc" },
  },
  {
    label: "Supplier: Z to A",
    sort: { key: "supplierName", direction: "desc" },
  },
  { label: "Lot: low to high", sort: { key: "lotNo", direction: "asc" } },
  { label: "Lot: high to low", sort: { key: "lotNo", direction: "desc" } },
  { label: "Owner: A to Z", sort: { key: "ownerName", direction: "asc" } },
  { label: "Owner: Z to A", sort: { key: "ownerName", direction: "desc" } },
  { label: "Net kg: low to high", sort: { key: "netKg", direction: "asc" } },
  { label: "Net kg: high to low", sort: { key: "netKg", direction: "desc" } },
];

export function RawMaterialPage() {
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
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<RawEntry | null>(null);
  const [historyEntry, setHistoryEntry] = useState<RawEntry | null>(null);
  const [companyOpen, setCompanyOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const deletingRef = useRef(false);
  const loadSequence = useRef(0);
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
      setLoadError(null);
    } catch (err) {
      if (
        sequence !== loadSequence.current ||
        useMasters.getState().activeCompanyId !== companyId
      ) {
        return;
      }
      setLoadError(friendlyError(err, "Could not load entries."));
    }
  }, []);

  // Reference data once per visit; a failure keeps its message until retry.
  useEffect(() => {
    void loadMasters();
  }, [loadMasters]);

  // Company switch = a different register: clear first, then load.
  useEffect(() => {
    setEntries(null);
    setSearch("");
    setFilters(EMPTY_FILTERS);
    setSort(DEFAULT_SORT);
  }, [activeCompanyId]);

  useEffect(() => {
    void loadEntries();
  }, [loadEntries, loaded, activeCompanyId, reloadTick]);

  useEffect(() => {
    if (!requestedEntryId || entries === null) return;
    const entry = entries.find((item) => item.id === requestedEntryId);
    if (entry) {
      setEditing(entry);
      setFormOpen(true);
    }
    setParams(
      (current) => {
        current.delete("entry");
        return current;
      },
      { replace: true },
    );
  }, [entries, requestedEntryId, setParams]);

  const retry = () => {
    setLoadError(null);
    setReloadTick((t) => t + 1);
    void loadMasters();
  };

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };

  const openEdit = (entry: RawEntry) => {
    setEditing(entry);
    setFormOpen(true);
  };

  const onDelete = async (entry: RawEntry) => {
    if (deletingRef.current) return;
    deletingRef.current = true;
    try {
      const lot = entry.lotNo ?? "—";
      await confirm({
        title: `Delete ${entry.supplierName} · Lot ${lot} · ${fmtKg(entry.netKg)} kg?`,
        description:
          "It moves to the Recycle bin for 30 days, and its stock leaves with it.",
        confirmLabel: "Delete",
        destructive: true,
        onConfirm: async () => {
          setDeleting(true);
          try {
            await deleteRawEntry(entry.id);
            toastSuccess("Entry deleted.");
            setFormOpen(false);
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
  const pagination = useRegisterPagination(
    filteredEntries,
    JSON.stringify([activeCompanyId, search, filters, sort]),
  );
  const filterOptions = useMemo(() => {
    const suppliers = new Map<string, string>();
    const owners = new Map<string, string>();
    const deniers = new Set<string>();
    for (const entry of entries ?? []) {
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
      suppliers: [{ value: "", label: "All suppliers" }, ...named(suppliers)],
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
            label: `Supplier: ${filterOptions.suppliers.find((option) => option.value === filters.supplierId)?.label ?? filters.supplierId}`,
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
  const totalKg = useMemo(
    () => filteredEntries.reduce((sum, row) => sum + row.netKg, 0),
    [filteredEntries],
  );
  const supplierCount = useMemo(
    () => new Set(filteredEntries.map((entry) => entry.supplierId)).size,
    [filteredEntries],
  );
  const activeCompanyName = useMemo(
    () => companies.find((company) => company.id === activeCompanyId)?.name,
    [companies, activeCompanyId],
  );
  const noCompany = loaded && companies.length === 0;
  const hasEntries = entries !== null && entries.length > 0;

  const action = !loaded ? undefined : (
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

  return (
    <PageLayout>
      <PageHeader
        title="Raw material"
        description="Yarn received from suppliers."
        action={action}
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
                  label: "Total received",
                  value: entries === null ? undefined : fmtKg(totalKg),
                  unit: "kg",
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
                  label: "Suppliers",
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
                count={entries === null ? undefined : filteredEntries.length}
                total={entries?.length}
                search={search}
                onSearchChange={setSearch}
                searchLabel="Search raw material entries"
                placeholder="Search supplier, lot, owner, denier or challan…"
                sort={sort}
                sortOptions={SORT_OPTIONS}
                onSortChange={setSort}
                filters={activeFilters}
                onClearFilters={() => setFilters(EMPTY_FILTERS)}
                onClearAll={clearAll}
              >
                <RegisterFilterField
                  label="Supplier"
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
                    Raw material belongs to a company. Add yours, then record
                    the first receipt.
                  </EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button onClick={() => setCompanyOpen(true)}>
                    <Plus className="size-4" aria-hidden />
                    Add company
                  </Button>
                </EmptyContent>
              </Empty>
            ) : entries.length === 0 ? (
              <Empty className="m-3 border-0 md:m-4">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <PackageOpen aria-hidden />
                  </EmptyMedia>
                  <EmptyTitle>No yarn received yet</EmptyTitle>
                  <EmptyDescription className="text-sm">
                    Every supplier challan starts here. Add the first entry to
                    begin this company&apos;s raw register.
                  </EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button onClick={openCreate}>
                    <Plus className="size-4" aria-hidden />
                    Add first entry
                  </Button>
                </EmptyContent>
              </Empty>
            ) : filteredEntries.length === 0 ? (
              <RegisterNoMatches onClear={clearAll} />
            ) : (
              <>
                <RegisterTable label="Raw material records">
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
                          onSortChange={setSort}
                        >
                          Supplier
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
                          className="register-col-weight"
                          numeric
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
                      {pagination.rows.map((entry) => (
                        <tr key={entry.id} className="group/receipt">
                          <td>
                            <div className="supplier-cell">
                              <span
                                className="record-initial hidden xl:grid"
                                aria-hidden
                              >
                                {entry.supplierName.slice(0, 2).toUpperCase()}
                              </span>
                              <div className="min-w-0">
                                <button
                                  type="button"
                                  onClick={() => openEdit(entry)}
                                  className="record-link"
                                >
                                  {entry.supplierName}
                                </button>
                                {entry.challanNo && (
                                  <p className="mt-0.5 truncate text-xs text-muted-foreground">
                                    Challan {entry.challanNo}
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
                            {fmtKg(entry.netKg)}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center justify-end gap-1">
                              <IconButton
                                variant="ghost"
                                size="icon-sm"
                                aria-label={`History for ${entry.supplierName}`}
                                title="History"
                                onClick={() => setHistoryEntry(entry)}
                              >
                                <History className="size-4" aria-hidden />
                              </IconButton>
                              <IconButton
                                variant="ghost"
                                size="icon-sm"
                                aria-label={`Edit ${entry.supplierName}`}
                                title="Edit"
                                onClick={() => openEdit(entry)}
                              >
                                <Pencil className="size-4" aria-hidden />
                              </IconButton>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </RegisterTable>

                <ul className="receipt-cards">
                  {pagination.rows.map((entry) => (
                    <li key={entry.id} className="receipt-card">
                      <div className="receipt-summary">
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => openEdit(entry)}
                            className="receipt-title text-left"
                          >
                            {entry.supplierName}
                          </button>
                          <p className="receipt-details">
                            <span className="tabular-nums">
                              {fmtDay(entry.date)}
                            </span>
                            <span className="tabular-nums">
                              {entry.lotNo ? `Lot ${entry.lotNo}` : "No lot"}
                            </span>
                            {entry.denier && (
                              <>
                                <span>{entry.denier}</span>
                              </>
                            )}
                          </p>
                        </div>
                        <p className="flex min-h-(--touch-min) shrink-0 items-center justify-end text-right">
                          <span className="text-base font-semibold tabular-nums text-foreground">
                            {fmtKg(entry.netKg)}
                            <span className="ml-1 text-xs font-normal text-muted-foreground">
                              kg
                            </span>
                          </span>
                        </p>
                      </div>
                      {entry.challanNo && (
                        <p className="mt-2 text-xs text-muted-foreground">
                          Challan {entry.challanNo}
                        </p>
                      )}
                      <div className="receipt-footer">
                        <span className="receipt-owner">
                          <UserRound className="size-3.5" aria-hidden />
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
                        <IconButton
                          variant="ghost"
                          aria-label={`Edit ${entry.supplierName}`}
                          title="Edit entry"
                          onClick={() => openEdit(entry)}
                        >
                          <Pencil className="size-4" aria-hidden />
                        </IconButton>
                        <IconButton
                          variant="ghost"
                          aria-label={`History for ${entry.supplierName}`}
                          title="Entry history"
                          onClick={() => setHistoryEntry(entry)}
                        >
                          <History className="size-4" aria-hidden />
                        </IconButton>
                      </div>
                    </li>
                  ))}
                </ul>

                <RegisterPagination pagination={pagination} />
              </>
            )}
          </RegisterCard>
        </>
      )}

      <RawMaterialFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        editing={editing}
        onSaved={() => setReloadTick((tick) => tick + 1)}
        onDelete={(entry) => void onDelete(entry)}
        deleting={deleting}
      />
      <HistoryDialog
        entry={historyEntry}
        open={historyEntry !== null}
        onOpenChange={(open) => {
          if (!open) setHistoryEntry(null);
        }}
        onRestored={() => setReloadTick((tick) => tick + 1)}
      />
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
