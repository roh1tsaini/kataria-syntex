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
        eyebrow="Operations"
        title="Raw material"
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
              <div>
                {Array.from({ length: 5 }).map((_, i) => (
                  <RawEntryRowSkeleton key={i} />
                ))}
              </div>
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
            ) : entries.length === 0 ? (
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
                    <tr className="border-b border-border bg-muted/40">
                      <th scope="col" className="micro-label px-4 py-2.5">
                        Date
                      </th>
                      <th scope="col" className="micro-label px-4 py-2.5">
                        Supplier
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
                      <th scope="col" className="w-px px-2 py-2.5">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {entries.map((entry) => (
                      <tr
                        key={entry.id}
                        className="border-b border-border/65 text-[13px] last:border-b-0 [@media(hover:hover)]:hover:bg-muted/40"
                      >
                        <td className="whitespace-nowrap px-4 py-2.5 text-muted-foreground">
                          {fmtDay(entry.date)}
                        </td>
                        <td className="w-full max-w-0 px-4 py-2.5">
                          <span className="block truncate font-medium">
                            {entry.supplierName}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 tabular-nums text-muted-foreground">
                          {entry.lotNo ?? "—"}
                        </td>
                        <td className="hidden whitespace-nowrap px-4 py-2.5 text-muted-foreground lg:table-cell">
                          {entry.ownerType === "party" ? entry.ownerName : "—"}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right font-medium tabular-nums">
                          {fmtKg(entry.netKg)}
                        </td>
                        <td className="whitespace-nowrap px-1 py-0">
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
                      className="flex items-center gap-2 border-b border-border/65 px-4 py-3 last:border-b-0"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">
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
                      <span className="shrink-0 text-sm font-semibold tabular-nums">
                        {fmtKg(entry.netKg)}
                        <span className="ml-1 text-[11px] font-normal text-muted-foreground">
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

                <div className="flex items-center justify-between gap-3 border-t border-border bg-muted/40 px-4 py-2.5">
                  <span className="micro-label">Total net</span>
                  <span className="text-[13px] font-semibold tabular-nums">
                    {fmtKg(totalKg)} kg
                  </span>
                </div>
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

/** History and Edit — ghost text on ≥sm, two 44px circles below it. */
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
  return (
    <>
      <span className="hidden items-center gap-1 sm:inline-flex">
        <Button
          variant="ghost"
          className="px-2.5 text-[13px] text-muted-foreground"
          aria-label={`History for ${label}`}
          onClick={() => onHistory(entry)}
        >
          <History aria-hidden />
          History
        </Button>
        <Button
          variant="ghost"
          className="px-2.5 text-[13px] text-muted-foreground"
          aria-label={`Edit ${label}`}
          onClick={() => onEdit(entry)}
        >
          <Pencil aria-hidden />
          Edit
        </Button>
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
