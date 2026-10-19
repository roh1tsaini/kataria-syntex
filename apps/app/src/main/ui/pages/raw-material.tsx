import { useCallback, useEffect, useMemo, useState } from "react";

import { History, PackageOpen, Pencil, Plus } from "lucide-react";
import { fmtDay, fmtKg, type RawEntry } from "@kataria-syntex/shared";
import {
  friendlyError,
  toastError,
  toastSuccess,
} from "@kataria-syntex/app-core";

import { deleteRawEntry, listRawEntries } from "@/lib/business-api";
import { useMasters } from "@/store/masters";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { HistoryDialog } from "@/ui/components/history-dialog";
import { Skeleton } from "@/ui/components/motion";
import { PageHeader } from "@/ui/components/page-header";
import { RawEntryRowSkeleton } from "@/ui/components/page-skeletons";
import { RawMaterialFormDialog } from "@/ui/components/raw-material-form";
import { Button } from "@/ui/components/ui/button";
import { Card } from "@/ui/components/ui/card";
import { CircleButton } from "@/ui/components/ui/circle-button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { ThinCreateDialog } from "@/ui/components/ui/picker";
import { cn } from "@/ui/lib/cn";

const SUPPLIER_TONES = ["tone-1", "tone-2", "tone-3", "tone-4", "tone-5"];

/** Deterministic tile tone so one supplier reads the same on every row. */
function supplierTone(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return SUPPLIER_TONES[hash % SUPPLIER_TONES.length];
}

/**
 * The raw material register — the standard entry-list layout (design.md):
 * newest first, a footer carrying the total net kg of the rows shown, `—` for
 * an empty lot, and one `Add new` action in the header. Rows open History or
 * Edit; delete lives inside Edit and lands in the Recycle bin.
 */
export function RawMaterialPage() {
  const loaded = useMasters((s) => s.loaded);
  const companies = useMasters((s) => s.companies);
  const activeCompanyId = useMasters((s) => s.activeCompanyId);
  const addCompany = useMasters((s) => s.addCompany);

  const [entries, setEntries] = useState<RawEntry[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<RawEntry | null>(null);
  const [historyEntry, setHistoryEntry] = useState<RawEntry | null>(null);
  const [companyOpen, setCompanyOpen] = useState(false);
  const { confirm, dialog } = useConfirm();

  const loadMasters = useCallback(async () => {
    try {
      await useMasters.getState().load();
    } catch (err) {
      setLoadError(friendlyError(err, "Could not load your companies."));
    }
  }, []);

  const loadEntries = useCallback(async () => {
    const state = useMasters.getState();
    if (!state.loaded) return;
    if (!state.activeCompanyId) {
      setEntries([]);
      return;
    }
    try {
      const res = await listRawEntries(state.activeCompanyId);
      setEntries(res.entries);
    } catch (err) {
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
  }, [activeCompanyId]);

  useEffect(() => {
    void loadEntries();
  }, [loadEntries, loaded, activeCompanyId, reloadTick]);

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
    const ok = await confirm({
      title: "Delete this entry?",
      description:
        "It moves to the Recycle bin for 30 days. Its stock leaves with it.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteRawEntry(entry.id);
      toastSuccess("Entry deleted.");
      setFormOpen(false);
      setReloadTick((t) => t + 1);
    } catch (err) {
      toastError("Could not delete entry", friendlyError(err));
    }
  };

  const totalKg = useMemo(
    () => (entries ?? []).reduce((sum, row) => sum + row.netKg, 0),
    [entries],
  );

  const noCompany = loaded && companies.length === 0;
  const headerAction = !loaded ? undefined : noCompany ? (
    <Button onClick={() => setCompanyOpen(true)}>
      <Plus aria-hidden />
      Add company
    </Button>
  ) : (
    <Button onClick={openCreate}>
      <Plus aria-hidden />
      Add new
    </Button>
  );

  const showCard = !(loadError && entries === null);

  return (
    <>
      <PageHeader
        title="Raw material"
        description="Every purchase in this register, newest first."
        action={headerAction}
      />

      <div className="mt-6 flex flex-col gap-4">
        {loadError && (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/20 bg-destructive/8 px-4 py-3 text-sm text-destructive"
          >
            {loadError}
            <Button variant="outline" onClick={retry}>
              Try again
            </Button>
          </div>
        )}

        {showCard && (
          <Card className="overflow-hidden">
            {entries === null ? (
              <>
                <div className="flex h-14 items-center justify-between border-b border-border px-5">
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="h-3 w-20" />
                </div>
                <div>
                  {Array.from({ length: 5 }).map((_, i) => (
                    <RawEntryRowSkeleton key={i} />
                  ))}
                </div>
              </>
            ) : noCompany ? (
              <Empty className="px-4 py-12">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <PackageOpen aria-hidden />
                  </EmptyMedia>
                  <EmptyTitle>No company yet</EmptyTitle>
                  <EmptyDescription>
                    Add your company, then start entering raw material.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <>
                <div className="flex min-h-14 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3 sm:px-5">
                  <div className="flex items-center gap-2 text-[13px] font-semibold">
                    All entries
                    <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1.5 text-[10.5px] font-semibold tabular-nums text-accent-foreground">
                      {entries.length}
                    </span>
                  </div>
                  <div className="text-[11.5px] text-muted-foreground">
                    Newest first
                  </div>
                </div>

                {entries.length === 0 ? (
                  <Empty className="px-4 py-12">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <PackageOpen aria-hidden />
                      </EmptyMedia>
                      <EmptyTitle>No raw material yet</EmptyTitle>
                      <EmptyDescription>
                        Add the first purchase to start the register.
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                ) : (
                  <>
                    {/* ≥sm: the register table (design.md "Tables"). */}
                    <table className="hidden w-full border-collapse text-left sm:table">
                      <thead>
                        <tr className="border-b border-border">
                          <th scope="col" className="micro-label px-5 py-2.5">
                            Supplier
                          </th>
                          <th scope="col" className="micro-label px-4 py-2.5">
                            Date
                          </th>
                          <th scope="col" className="micro-label px-4 py-2.5">
                            Lot
                          </th>
                          <th
                            scope="col"
                            className="micro-label hidden px-4 py-2.5 lg:table-cell"
                          >
                            Owner
                          </th>
                          <th
                            scope="col"
                            className="micro-label px-4 py-2.5 text-right"
                          >
                            Net kg
                          </th>
                          <th
                            scope="col"
                            className="micro-label px-4 py-2.5 text-right"
                          >
                            Actions
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {entries.map((entry) => (
                          <tr
                            key={entry.id}
                            className="border-b border-border/65 text-[12.5px] last:border-b-0 [@media(hover:hover)]:hover:bg-muted/40"
                          >
                            <td className="h-[58px] w-full max-w-0 px-5">
                              <SupplierIdentity name={entry.supplierName} />
                            </td>
                            <td className="whitespace-nowrap px-4 text-muted-foreground">
                              {fmtDay(entry.date)}
                            </td>
                            <td className="whitespace-nowrap px-4">
                              <span className="inline-flex h-[22px] items-center rounded-sm bg-muted px-1.5 text-[10.5px] font-medium tabular-nums text-muted-foreground">
                                {entry.lotNo ?? "—"}
                              </span>
                            </td>
                            <td className="hidden whitespace-nowrap px-4 text-muted-foreground lg:table-cell">
                              {entry.ownerType === "party"
                                ? entry.ownerName
                                : "—"}
                            </td>
                            <td className="whitespace-nowrap px-4 text-right">
                              <span className="text-[13.5px] font-semibold tabular-nums">
                                {fmtKg(entry.netKg)}
                              </span>
                              <span className="ml-0.5 text-[10px] font-medium text-muted-foreground">
                                kg
                              </span>
                            </td>
                            <td className="whitespace-nowrap px-4">
                              <RowActions
                                entry={entry}
                                onEdit={openEdit}
                                onHistory={setHistoryEntry}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>

                    {/* ≤sm: one row per entry, supplier and net on the first line. */}
                    <div className="sm:hidden">
                      {entries.map((entry) => (
                        <div
                          key={entry.id}
                          className="flex items-center gap-3 border-b border-border/65 px-4 py-3.5 last:border-b-0"
                        >
                          <span
                            className={cn(
                              "supplier-avatar",
                              supplierTone(entry.supplierName),
                            )}
                            aria-hidden
                          >
                            {entry.supplierName.slice(0, 1).toUpperCase()}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[13px] font-semibold">
                              {entry.supplierName}
                            </div>
                            <div className="mt-0.5 truncate text-xs text-muted-foreground">
                              {fmtDay(entry.date)} ·{" "}
                              {entry.lotNo ? `Lot ${entry.lotNo}` : "—"}
                              {entry.ownerType === "party"
                                ? ` · ${entry.ownerName}`
                                : ""}
                            </div>
                          </div>
                          <span className="shrink-0 text-[13.5px] font-semibold tabular-nums">
                            {fmtKg(entry.netKg)}
                            <span className="ml-0.5 text-[10px] font-medium text-muted-foreground">
                              kg
                            </span>
                          </span>
                          <RowActions
                            entry={entry}
                            onEdit={openEdit}
                            onHistory={setHistoryEntry}
                          />
                        </div>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3 sm:px-5">
                      <span className="text-[13px] font-semibold tabular-nums text-muted-foreground">
                        {entries.length}{" "}
                        {entries.length === 1 ? "entry" : "entries"}
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span className="text-xs text-muted-foreground">
                          Total net
                        </span>
                        <span className="text-[13px] font-semibold tabular-nums">
                          {fmtKg(totalKg)} kg
                        </span>
                      </span>
                    </div>
                  </>
                )}
              </>
            )}
          </Card>
        )}
      </div>

      <RawMaterialFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        editing={editing}
        onSaved={() => setReloadTick((t) => t + 1)}
        onDelete={(entry) => void onDelete(entry)}
      />
      <HistoryDialog
        entry={historyEntry}
        open={historyEntry !== null}
        onOpenChange={(open) => {
          if (!open) setHistoryEntry(null);
        }}
        onRestored={() => setReloadTick((t) => t + 1)}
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
    </>
  );
}

function SupplierIdentity({ name }: { name: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <span className={cn("supplier-avatar", supplierTone(name))} aria-hidden>
        {name.slice(0, 1).toUpperCase()}
      </span>
      <span className="min-w-0 truncate text-[13px] font-semibold">{name}</span>
    </div>
  );
}

/** History and Edit — 30px icon tiles on ≥sm, two 44px circles below it. */
function RowActions({
  entry,
  onEdit,
  onHistory,
}: {
  entry: RawEntry;
  onEdit: (entry: RawEntry) => void;
  onHistory: (entry: RawEntry) => void;
}) {
  const label = `entry from ${entry.supplierName}`;
  const tile =
    "btn-motion grid size-[30px] place-items-center rounded-lg border border-border bg-card text-muted-foreground touch-44 [@media(hover:hover)]:hover:bg-accent [@media(hover:hover)]:hover:text-accent-foreground active:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";
  return (
    <>
      <span className="hidden items-center justify-end gap-1 sm:inline-flex">
        <button
          type="button"
          className={tile}
          aria-label={`History for ${label}`}
          title="History"
          onClick={() => onHistory(entry)}
        >
          <History className="size-[13px]" aria-hidden />
        </button>
        <button
          type="button"
          className={tile}
          aria-label={`Edit ${label}`}
          title="Edit"
          onClick={() => onEdit(entry)}
        >
          <Pencil className="size-[13px]" aria-hidden />
        </button>
      </span>
      <span className="flex items-center gap-1 sm:hidden">
        <CircleButton
          aria-label={`History for ${label}`}
          title="History"
          onClick={() => onHistory(entry)}
        >
          <History aria-hidden />
        </CircleButton>
        <CircleButton
          aria-label={`Edit ${label}`}
          title="Edit"
          onClick={() => onEdit(entry)}
        >
          <Pencil aria-hidden />
        </CircleButton>
      </span>
    </>
  );
}
