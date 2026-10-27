import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Ellipsis, History, Pencil, Plus, Search } from "lucide-react";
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
import {
  RegisterBar,
  RegisterCard,
  RegisterFooter,
  RegisterFooterSkeleton,
} from "@/ui/components/register-card";
import { Button } from "@/ui/components/ui/button";
import { ButtonGroup } from "@/ui/components/ui/button-group";
import { DialogIconButton, IconButton } from "@/ui/components/icon-button";
import { Empty, EmptyHeader, EmptyTitle } from "@/ui/components/ui/empty";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/ui/components/ui/input-group";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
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

  const [search, setSearch] = useState("");
  const [actionsEntry, setActionsEntry] = useState<RawEntry | null>(null);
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

  const filteredEntries = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return (entries ?? []).filter(
      (entry) =>
        !query ||
        [
          entry.supplierName,
          entry.lotNo,
          entry.ownerName,
          entry.denier,
          entry.challanNo,
        ].some((value) => value?.toLocaleLowerCase().includes(query)),
    );
  }, [entries, search]);
  const totalKg = useMemo(
    () => filteredEntries.reduce((sum, row) => sum + row.netKg, 0),
    [filteredEntries],
  );
  const noCompany = loaded && companies.length === 0;
  const action = !loaded ? undefined : (
    <Button
      size="sm"
      onClick={noCompany ? () => setCompanyOpen(true) : openCreate}
    >
      <Plus className="size-4" aria-hidden />
      {noCompany ? "Add company" : "New entry"}
    </Button>
  );
  return (
    <div className="page-stack has-sticky-totals">
      <PageHeader
        title="Raw material"
        description="Yarn received, by supplier and lot."
        action={action}
      />
      {loadError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive"
        >
          <span>{loadError}</span>
          <Button variant="outline" size="xs" onClick={retry}>
            Try again
          </Button>
        </div>
      )}
      {!(loadError && entries === null) && (
        <RegisterCard>
          <RegisterBar
            title="Entries"
            count={entries === null ? undefined : filteredEntries.length}
            action={
              entries && entries.length > 0 ? (
                <InputGroup className="h-8 w-56 max-w-full">
                  <InputGroupAddon align="inline-start">
                    <Search
                      aria-hidden
                      className="size-3.5 text-muted-foreground"
                    />
                  </InputGroupAddon>
                  <InputGroupInput
                    aria-label="Search raw material"
                    placeholder="Supplier, lot or challan"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                </InputGroup>
              ) : undefined
            }
          />
          {entries === null ? (
            <>
              {Array.from({ length: 5 }, (_, index) => (
                <RawEntryRowSkeleton key={index} />
              ))}
              <RegisterFooterSkeleton />
            </>
          ) : noCompany ||
            entries.length === 0 ||
            filteredEntries.length === 0 ? (
            <Empty className="border-0">
              <EmptyHeader>
                <EmptyTitle>
                  {noCompany
                    ? "Add a company to start."
                    : entries.length === 0
                      ? "No raw material entries."
                      : "No entries match your search."}
                </EmptyTitle>
              </EmptyHeader>
              {search && (
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => setSearch("")}
                >
                  Clear search
                </Button>
              )}
            </Empty>
          ) : (
            <>
              <div className="register-scroll">
                <table className="hidden w-full border-collapse text-left text-xs md:table">
                  <thead>
                    <tr className="border-b border-border bg-muted/40 text-xs font-semibold tracking-tight text-muted-foreground">
                      {[
                        "Supplier",
                        "Date",
                        "Lot",
                        "Owner",
                        "Net kg",
                        "Actions",
                      ].map((heading) => (
                        <th
                          key={heading}
                          scope="col"
                          className={
                            "px-4 py-2 " +
                            (heading === "Net kg" || heading === "Actions"
                              ? "text-right"
                              : "")
                          }
                        >
                          {heading}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredEntries.map((entry) => (
                      <tr
                        key={entry.id}
                        className="group border-b border-border text-xs transition-colors last:border-0 hover:bg-muted/50"
                      >
                        <td className="w-full max-w-0 px-4 py-2.5">
                          <button
                            type="button"
                            className="block max-w-full truncate text-left text-xs font-medium text-foreground hover:underline"
                            onClick={() => openEdit(entry)}
                          >
                            {entry.supplierName}
                          </button>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 tabular-nums text-muted-foreground">
                          {fmtDay(entry.date)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 tabular-nums text-foreground">
                          {entry.lotNo ?? "—"}
                        </td>
                        <td className="max-w-40 truncate px-4 py-2.5 text-muted-foreground">
                          {entry.ownerName}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right font-medium tabular-nums text-foreground">
                          {fmtKg(entry.netKg)}
                        </td>
                        <td className="px-4 py-2.5 text-right">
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
                <div className="divide-y divide-border md:hidden">
                  {filteredEntries.map((entry) => (
                    <div
                      key={entry.id}
                      className="flex min-h-12 items-center gap-2.5 px-3 py-2.5 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => openEdit(entry)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <span className="block truncate text-xs font-medium text-foreground">
                          {entry.supplierName}
                        </span>
                        <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                          {fmtDay(entry.date)} ·{" "}
                          {entry.lotNo ? "Lot " + entry.lotNo : "No lot"}
                          {entry.ownerType === "party"
                            ? " · " + entry.ownerName
                            : ""}
                        </span>
                      </button>
                      <span className="shrink-0 text-right text-xs font-semibold tabular-nums text-foreground">
                        {fmtKg(entry.netKg)}
                        <span className="ml-1 text-[11px] font-normal text-muted-foreground">
                          kg
                        </span>
                      </span>
                      <IconButton
                        variant="ghost"
                        size="icon-xs"
                        aria-label={"Actions for " + entry.supplierName}
                        onClick={() => setActionsEntry(entry)}
                      >
                        <Ellipsis className="size-4" aria-hidden />
                      </IconButton>
                    </div>
                  ))}
                </div>
              </div>
              <RegisterFooter
                count={filteredEntries.length}
                totalKg={totalKg}
              />
            </>
          )}
        </RegisterCard>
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
      <Dialog
        open={actionsEntry !== null}
        onOpenChange={(open) => {
          if (!open) setActionsEntry(null);
        }}
      >
        <DialogContent showCloseButton={false} className="max-w-xs gap-3 p-4">
          <DialogIconButton />
          <DialogHeader className="pr-12">
            <DialogTitle>{actionsEntry?.supplierName}</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-2 pt-1">
            <Button
              variant="outline"
              size="sm"
              className="justify-start gap-2"
              onClick={() => {
                if (actionsEntry) openEdit(actionsEntry);
                setActionsEntry(null);
              }}
            >
              <Pencil className="size-3.5" aria-hidden />
              Edit entry
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="justify-start gap-2"
              onClick={() => {
                setHistoryEntry(actionsEntry);
                setActionsEntry(null);
              }}
            >
              <History className="size-3.5" aria-hidden />
              View history
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {dialog}
    </div>
  );
}

function RowActions({
  entry,
  onEdit,
  onHistory,
}: {
  entry: RawEntry;
  onEdit: (entry: RawEntry) => void;
  onHistory: (entry: RawEntry) => void;
}) {
  return (
    <ButtonGroup className="justify-end">
      <IconButton
        variant="ghost"
        size="icon-xs"
        aria-label={"History for " + entry.supplierName}
        title="History"
        onClick={() => onHistory(entry)}
      >
        <History className="size-3.5" aria-hidden />
      </IconButton>
      <IconButton
        variant="ghost"
        size="icon-xs"
        aria-label={"Edit " + entry.supplierName}
        title="Edit"
        onClick={() => onEdit(entry)}
      >
        <Pencil className="size-3.5" aria-hidden />
      </IconButton>
    </ButtonGroup>
  );
}
