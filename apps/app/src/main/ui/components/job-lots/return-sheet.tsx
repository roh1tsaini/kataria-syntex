/**
 * One-tap return hook (`useMarkReturned`) and optional counting sheet
 * (`ReturnSheet`), owned by Job Work and lazily loaded by Orders.
 *
 * Returning is one tap: `useMarkReturned(companyId).markReturned(lotIds)` saves
 * immediately as returned (not counted) and shows a toast with Undo and Add
 * count. Choosing "Add count" edits that exact created return instead of adding
 * a second one.
 */
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { ArrowLeft, Check } from "lucide-react";
import {
  createBulkJobWorkReturn,
  createJobWorkReturn,
  deleteJobWorkReturn,
  listJobWorkLots,
  updateJobWorkReturn,
} from "@kataria-syntex/app-core/job-work-flow";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import type {
  JobWorkLotStateRecord,
  ReturnRestMode,
} from "@kataria-syntex/shared/job-work-flow";
import { roundKg } from "@kataria-syntex/shared/weight";
import { invalidateFlowQueries } from "@/lib/job-work-flow-queries";
import { registerAccountKey } from "@/lib/query";
import { useAccess } from "@/ui/hooks/use-access";
import { DisclosureRow } from "@/ui/components/disclosure-row";
import { LoadingButton } from "@/ui/components/loading-button";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { toast } from "@/ui/components/toast";
import { Button } from "@/ui/components/ui/button";
import { Radio } from "@/ui/components/ui/checkbox";
import { DateField, todayIso } from "@/ui/components/ui/date-field";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { ReturnSheetBodySkeleton } from "@/ui/components/work-layer-skeleton";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import {
  formatSentQty,
  lotLabel,
  lotTitleText,
  parseOptionalKg,
  parseOptionalWhole,
} from "./job-work-format";
import "./job-lots.css";

async function fetchLotsByIds(
  companyId: string,
  lotIds: readonly string[],
  signal?: AbortSignal,
): Promise<JobWorkLotStateRecord[]> {
  const unique = [...new Set(lotIds.filter(Boolean))];
  if (!unique.length) return [];
  const found = new Map<string, JobWorkLotStateRecord>();
  for (let start = 0; start < unique.length; start += 200) {
    const chunk = unique.slice(start, start + 200);
    const result = await listJobWorkLots(
      { company: companyId, ids: chunk, state: "all", unassigned: false },
      undefined,
      signal,
    );
    for (const lot of result.lots) {
      found.set(lot.id.toLowerCase(), lot);
    }
  }
  return lotIds
    .map((id) => found.get(id.toLowerCase()))
    .filter((lot): lot is JobWorkLotStateRecord => Boolean(lot));
}

export type MarkReturnedOptions = {
  /** Friendly label for the toast (for example "Lot 104"). */
  label?: string;
  /** Called after the one-tap return succeeds. */
  onReturned?: () => void;
};

export type UseMarkReturnedResult = {
  markReturned: (
    lotIds: readonly string[],
    options?: MarkReturnedOptions,
  ) => Promise<boolean>;
  isPending: boolean;
  /** Render once in the host component so "Add count" can open the sheet. */
  sheet: ReactNode;
};

/**
 * Shared one-tap return hook for Job Work and Orders.
 * Marks lots returned immediately as not counted, shows a toast with Undo and
 * Add count, and edits the created return when Add count is used.
 */
export function useMarkReturned(companyId: string): UseMarkReturnedResult {
  const [isPending, setIsPending] = useState(false);
  // Undo removes the return, so it needs the delete access.
  const canUndo = useAccess("job_work").remove;
  const [editTarget, setEditTarget] = useState<{
    lotIds: readonly string[];
    returnId: string | null;
  } | null>(null);

  const markReturned = useCallback(
    async (
      lotIds: readonly string[],
      options?: MarkReturnedOptions,
    ): Promise<boolean> => {
      const uniqueIds = [...new Set(lotIds.filter(Boolean))];
      if (!companyId || !uniqueIds.length || isPending) return false;
      setIsPending(true);
      try {
        const beforeLots = await fetchLotsByIds(companyId, uniqueIds);
        const beforeReturnIds = new Map<string, Set<string>>();
        for (const lot of beforeLots) {
          beforeReturnIds.set(
            lot.id,
            new Set((lot.returns ?? []).map((ret) => ret.id)),
          );
        }

        const result = await createBulkJobWorkReturn(companyId, {
          lotIds: uniqueIds,
          date: todayIso(),
        });
        await invalidateFlowQueries(companyId);

        const created: { lotId: string; returnId: string }[] = [];
        for (const updated of result.lots) {
          const prev = beforeReturnIds.get(updated.id) ?? new Set<string>();
          for (const ret of updated.returns ?? []) {
            if (!prev.has(ret.id)) {
              created.push({ lotId: updated.id, returnId: ret.id });
            }
          }
        }
        const single = uniqueIds.length === 1;
        const firstLot = result.lots[0];
        const toastTitle = options?.label
          ? `${options.label} returned`
          : single && firstLot
            ? `${lotLabel(firstLot.lotNo)} returned`
            : `${fmtInt(uniqueIds.length)} lots returned`;

        toast.success(toastTitle, {
          action:
            canUndo && created.length
              ? {
                  label: "Undo",
                  onClick: () => {
                    void Promise.all(
                      created.map((item) =>
                        deleteJobWorkReturn(companyId, item.returnId),
                      ),
                    )
                      .then(async () => {
                        await invalidateFlowQueries(companyId);
                        toast.success(
                          single && firstLot
                            ? `${lotLabel(firstLot.lotNo)} return undone`
                            : "Return undone",
                        );
                      })
                      .catch((error: unknown) => {
                        toast.error("Could not undo the return", {
                          description: friendlyError(error),
                        });
                      });
                  },
                }
              : undefined,
          secondaryAction: {
            label: "Add count",
            onClick: () => {
              setEditTarget({
                lotIds: uniqueIds,
                returnId: single ? (created[0]?.returnId ?? null) : null,
              });
            },
          },
        });
        options?.onReturned?.();
        return true;
      } catch (error) {
        toast.error("Could not mark returned", {
          description: friendlyError(error),
        });
        return false;
      } finally {
        setIsPending(false);
      }
    },
    [companyId, isPending, canUndo],
  );

  const sheet = editTarget ? (
    <ReturnSheet
      companyId={companyId}
      lotIds={editTarget.lotIds}
      editReturnId={editTarget.returnId}
      onClose={() => setEditTarget(null)}
    />
  ) : null;

  return { markReturned, isPending, sheet };
}

export function ReturnSheet(props: {
  companyId: string;
  lotIds: readonly string[];
  /** Already-fetched lot records, avoiding a duplicate request on open. */
  initialLots?: readonly JobWorkLotStateRecord[];
  /** When set, saves by editing this existing return instead of adding a new one. */
  editReturnId?: string | null;
  onClose: () => void;
  onReturned?: () => void;
}) {
  const {
    companyId,
    lotIds,
    initialLots,
    editReturnId = null,
    onClose,
    onReturned,
  } = props;
  const account = useAuth((state) => registerAccountKey(state.user));
  const canUndo = useAccess("job_work").remove;
  const seedSingle = initialLots?.length === 1 ? initialLots[0] : null;
  const seedExisting =
    seedSingle && editReturnId
      ? seedSingle.returns?.find((r) => r.id === editReturnId)
      : undefined;
  const [lots, setLots] = useState<JobWorkLotStateRecord[] | null>(() =>
    initialLots ? [...initialLots] : null,
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [activeLotId, setActiveLotId] = useState<string | null>(
    seedSingle ? seedSingle.id : lotIds.length === 1 ? lotIds[0] : null,
  );
  const [editingId, setEditingId] = useState<string | null>(editReturnId);

  // Form state for counting a single lot.
  const [date, setDate] = useState(() => seedExisting?.date ?? todayIso());
  const [conesText, setConesText] = useState(() =>
    seedExisting && seedExisting.cones !== null
      ? String(seedExisting.cones)
      : "",
  );
  const [kgText, setKgText] = useState(() =>
    seedExisting && seedExisting.kg !== null ? String(seedExisting.kg) : "",
  );
  const [rejectedConesText, setRejectedConesText] = useState(() =>
    seedExisting?.rejectedCones ? String(seedExisting.rejectedCones) : "",
  );
  const [rejectedKgText, setRejectedKgText] = useState(() =>
    seedExisting?.rejectedKg ? String(seedExisting.rejectedKg) : "",
  );
  const [note, setNote] = useState(() => seedExisting?.note ?? "");
  const [restMode, setRestMode] = useState<ReturnRestMode>(() =>
    seedSingle &&
    seedExisting &&
    (seedSingle.lostCones > 0 || seedSingle.lostKg > 0)
      ? "lost"
      : "pending",
  );
  const [saving, setSaving] = useState(false);

  const conesId = useId();
  const kgId = useId();
  const rejConesId = useId();
  const rejKgId = useId();
  const noteId = useId();

  const idsKey = lotIds.join(",");

  useEffect(() => {
    if (initialLots && reloadTick === 0) return;
    const controller = new AbortController();
    setLots(null);
    setLoadError(null);
    if (!companyId || !lotIds.length || !account) {
      setLots([]);
      return () => controller.abort();
    }
    void fetchLotsByIds(companyId, lotIds, controller.signal)
      .then((loaded) => {
        if (controller.signal.aborted) return;
        setLots(loaded);
        if (loaded.length === 1) {
          const single = loaded[0];
          setActiveLotId(single.id);
          if (editReturnId) {
            const existing = single.returns?.find((r) => r.id === editReturnId);
            if (existing) {
              setDate(existing.date);
              setConesText(
                existing.cones !== null ? String(existing.cones) : "",
              );
              setKgText(existing.kg !== null ? String(existing.kg) : "");
              setRejectedConesText(
                existing.rejectedCones ? String(existing.rejectedCones) : "",
              );
              setRejectedKgText(
                existing.rejectedKg ? String(existing.rejectedKg) : "",
              );
              setNote(existing.note);
              if (single.lostCones > 0 || single.lostKg > 0)
                setRestMode("lost");
            }
          }
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setLoadError(friendlyError(error, "Could not load the selected lots."));
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- idsKey tracks lotIds cleanly
  }, [companyId, idsKey, editReturnId, reloadTick, account]);

  const activeLot = useMemo(() => {
    if (!lots || !activeLotId) return null;
    return lots.find((lot) => lot.id === activeLotId) ?? null;
  }, [lots, activeLotId]);

  const openLots = useMemo(
    () => (lots ?? []).filter((lot) => lot.state !== "returned"),
    [lots],
  );

  // Determine shortage against what is pending (excluding the return being edited).
  const shortage = useMemo(() => {
    if (!activeLot) return null;
    const typedCones = parseOptionalWhole(conesText);
    const typedKg = parseOptionalKg(kgText);
    const priorReturnedCones = (activeLot.returns ?? [])
      .filter((r) => r.id !== editingId)
      .reduce((sum, r) => sum + (r.cones ?? 0), 0);
    const priorReturnedKg = (activeLot.returns ?? [])
      .filter((r) => r.id !== editingId)
      .reduce((sum, r) => sum + (r.kg ?? 0), 0);

    const pendingBaseCones =
      activeLot.sentCones !== null
        ? Math.max(
            0,
            activeLot.sentCones - priorReturnedCones - activeLot.lostCones,
          )
        : null;
    const pendingBaseKg =
      activeLot.sentKg !== null
        ? roundKg(
            Math.max(0, activeLot.sentKg - priorReturnedKg - activeLot.lostKg),
          )
        : null;

    if (
      pendingBaseCones !== null &&
      typedCones !== null &&
      !Number.isNaN(typedCones)
    ) {
      const missing = pendingBaseCones - typedCones;
      if (missing > 0) {
        return {
          kind: "cones" as const,
          amount: missing,
          labelPending: `${fmtInt(missing)} still with job worker`,
          labelLost: `${fmtInt(missing)} lost`,
        };
      }
      return null;
    }
    if (
      pendingBaseCones === null &&
      pendingBaseKg !== null &&
      typedKg !== null &&
      !Number.isNaN(typedKg)
    ) {
      const missingKg = roundKg(pendingBaseKg - typedKg);
      if (missingKg > 0.0005) {
        return {
          kind: "kg" as const,
          amount: missingKg,
          labelPending: `${fmtKg(missingKg)} kg still with job worker`,
          labelLost: `${fmtKg(missingKg)} kg lost`,
        };
      }
    }
    return null;
  }, [activeLot, editingId, conesText, kgText]);

  const resetForm = () => {
    setDate(todayIso());
    setConesText("");
    setKgText("");
    setRejectedConesText("");
    setRejectedKgText("");
    setNote("");
    setRestMode("pending");
    setEditingId(null);
  };

  const handleSaveSingle = async () => {
    if (!activeLot || saving) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      notifyFormErrors("Choose a valid return date.");
      return;
    }
    const cones = parseOptionalWhole(conesText);
    if (cones !== null && (Number.isNaN(cones) || cones < 0)) {
      notifyFormErrors("Enter a whole number of cones.");
      return;
    }
    const kg = parseOptionalKg(kgText);
    if (kg !== null && (Number.isNaN(kg) || kg < 0)) {
      notifyFormErrors("Enter a valid weight in kg (up to 3 decimals).");
      return;
    }
    const rejectedCones = parseOptionalWhole(rejectedConesText) ?? 0;
    if (Number.isNaN(rejectedCones) || rejectedCones < 0) {
      notifyFormErrors("Enter a whole number of rejected cones.");
      return;
    }
    const rejectedKg = parseOptionalKg(rejectedKgText) ?? 0;
    if (Number.isNaN(rejectedKg) || rejectedKg < 0) {
      notifyFormErrors("Enter a valid rejected weight in kg.");
      return;
    }
    if (cones !== null && rejectedCones > cones) {
      notifyFormErrors("Rejected cones cannot exceed total cones back.");
      return;
    }

    setSaving(true);
    try {
      const lotText = lotLabel(activeLot.lotNo);
      if (editingId) {
        await updateJobWorkReturn(companyId, editingId, {
          date,
          cones,
          kg,
          rejectedCones,
          rejectedKg,
          note: note.trim(),
          rest: shortage ? restMode : "pending",
        });
        await invalidateFlowQueries(companyId);
        toast.success(`${lotText} count saved`);
      } else {
        const result = await createJobWorkReturn(companyId, activeLot.id, {
          date,
          cones,
          kg,
          rejectedCones,
          rejectedKg,
          note: note.trim(),
          rest: shortage ? restMode : "pending",
        });
        await invalidateFlowQueries(companyId);
        const returnId = result.return.id;
        toast.success(
          cones === null && kg === null
            ? `${lotText} returned`
            : `${lotText} return saved`,
          {
            description:
              shortage && restMode === "pending"
                ? shortage.labelPending
                : shortage && restMode === "lost"
                  ? shortage.labelLost
                  : undefined,
            action: canUndo
              ? {
                  label: "Undo",
                  onClick: () => {
                    void deleteJobWorkReturn(companyId, returnId)
                      .then(async () => {
                        await invalidateFlowQueries(companyId);
                        toast.success(`${lotText} return undone`);
                      })
                      .catch((error: unknown) => {
                        toast.error("Could not undo the return", {
                          description: friendlyError(error),
                        });
                      });
                  },
                }
              : undefined,
          },
        );
      }
      onReturned?.();
      onClose();
    } catch (error) {
      toast.error("Could not save the return", {
        description: friendlyError(error),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveBulk = async () => {
    if (!openLots.length || saving) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      notifyFormErrors("Choose a valid return date.");
      return;
    }
    const previousReturnIdsByLot = new Map<string, Set<string>>();
    for (const lot of openLots) {
      previousReturnIdsByLot.set(
        lot.id,
        new Set((lot.returns ?? []).map((ret) => ret.id)),
      );
    }
    const targetIds = openLots.map((lot) => lot.id);
    setSaving(true);
    try {
      const result = await createBulkJobWorkReturn(companyId, {
        lotIds: targetIds,
        date,
      });
      await invalidateFlowQueries(companyId);
      const createdReturnIds: string[] = [];
      for (const updated of result.lots) {
        const before = previousReturnIdsByLot.get(updated.id) ?? new Set();
        for (const ret of updated.returns ?? []) {
          if (!before.has(ret.id)) createdReturnIds.push(ret.id);
        }
      }
      const count = targetIds.length;
      toast.success(
        count === 1 ? "Lot returned" : `${fmtInt(count)} lots returned`,
        {
          action:
            canUndo && createdReturnIds.length
              ? {
                  label: "Undo",
                  onClick: () => {
                    void Promise.all(
                      createdReturnIds.map((id) =>
                        deleteJobWorkReturn(companyId, id),
                      ),
                    )
                      .then(async () => {
                        await invalidateFlowQueries(companyId);
                        toast.success("Return undone");
                      })
                      .catch((error: unknown) => {
                        toast.error("Could not undo the return", {
                          description: friendlyError(error),
                        });
                      });
                  },
                }
              : undefined,
        },
      );
      onReturned?.();
      onClose();
    } catch (error) {
      toast.error("Could not mark the lots returned", {
        description: friendlyError(error),
      });
    } finally {
      setSaving(false);
    }
  };

  const isMultiList = Boolean(lots && lots.length > 1 && !activeLot);
  const title = activeLot
    ? lotTitleText(activeLot.lotNo, activeLot.colorLabel)
    : lots && lots.length > 1
      ? `Return ${fmtInt(openLots.length || lots.length)} lots`
      : lots === null && lotIds.length > 1
        ? `Return ${fmtInt(lotIds.length)} lots`
        : "Return with count";

  const description = activeLot
    ? `${formatSentQty(activeLot)} sent`
    : isMultiList
      ? "Mark all returned with one tap, or open one lot to count."
      : undefined;

  const hasMoreValue = Boolean(
    rejectedKgText.trim() || note.trim() || date !== todayIso(),
  );

  return (
    <Dialog
      handoff="window"
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent presentation="form" className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>

        <div className="jw-return-body min-h-0 flex-1 overflow-y-auto">
          {loadError ? (
            <ScreenNotice
              tone="error"
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setReloadTick((t) => t + 1)}
                >
                  Try again
                </Button>
              }
            >
              {loadError}
            </ScreenNotice>
          ) : lots === null ? (
            <ReturnSheetBodySkeleton
              count={lotIds.length}
              multi={lotIds.length > 1}
            />
          ) : lots.length === 0 ? (
            <ScreenNotice tone="info">
              These lots are no longer available. Refresh the list and try
              again.
            </ScreenNotice>
          ) : isMultiList ? (
            <ul className="jw-return-lot-list" aria-label="Selected lots">
              {lots.map((lot) => {
                const closed = lot.state === "returned";
                const uncountedReturn = lot.returns?.find(
                  (r) => r.cones === null && r.kg === null,
                );
                return (
                  <li key={lot.id} className="jw-return-lot-item">
                    <div className="min-w-0">
                      <div className="jw-return-title">
                        {lotTitleText(lot.lotNo, lot.colorLabel, lot.denier)}
                      </div>
                      <div className="jw-return-sub">
                        {lot.jobWorkerName} · {formatSentQty(lot)} sent
                        {closed && !uncountedReturn
                          ? " · Already returned"
                          : ""}
                      </div>
                    </div>
                    {(!closed || uncountedReturn) && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={saving}
                        onClick={() => {
                          resetForm();
                          setActiveLotId(lot.id);
                          if (uncountedReturn) {
                            setEditingId(uncountedReturn.id);
                            setDate(uncountedReturn.date);
                            setNote(uncountedReturn.note);
                          }
                        }}
                      >
                        {uncountedReturn ? "Add count" : "Count"}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : activeLot ? (
            <>
              {lots.length > 1 && (
                <div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={saving}
                    onClick={() => {
                      resetForm();
                      setActiveLotId(null);
                    }}
                  >
                    <ArrowLeft aria-hidden />
                    All selected lots
                  </Button>
                </div>
              )}

              <div className="jw-return-grid">
                <Field>
                  <FieldLabel htmlFor={conesId}>Cones back</FieldLabel>
                  <Input
                    id={conesId}
                    type="text"
                    inputMode="numeric"
                    placeholder="Not counted"
                    value={conesText}
                    disabled={saving}
                    className="tabular-nums"
                    onChange={(event) => setConesText(event.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={rejConesId}>Rejected</FieldLabel>
                  <Input
                    id={rejConesId}
                    type="text"
                    inputMode="numeric"
                    placeholder="0"
                    value={rejectedConesText}
                    disabled={saving}
                    className="tabular-nums"
                    onChange={(event) =>
                      setRejectedConesText(event.target.value)
                    }
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={kgId}>Weight (kg)</FieldLabel>
                  <Input
                    id={kgId}
                    type="text"
                    inputMode="decimal"
                    placeholder="Blank"
                    value={kgText}
                    disabled={saving}
                    className="tabular-nums"
                    onChange={(event) => setKgText(event.target.value)}
                  />
                </Field>
              </div>

              {shortage && (
                <fieldset className="jw-rest-choices">
                  <legend className="text-(length:--text-meta) font-medium text-muted-foreground mb-(--space-1)">
                    What about the missing count?
                  </legend>
                  <label
                    className="jw-rest-option"
                    data-selected={restMode === "pending" ? "true" : undefined}
                  >
                    <Radio
                      name="return-rest"
                      checked={restMode === "pending"}
                      onChange={() => setRestMode("pending")}
                    />
                    <span>{shortage.labelPending}</span>
                  </label>
                  <label
                    className="jw-rest-option"
                    data-selected={restMode === "lost" ? "true" : undefined}
                  >
                    <Radio
                      name="return-rest"
                      checked={restMode === "lost"}
                      onChange={() => setRestMode("lost")}
                    />
                    <span>{shortage.labelLost}</span>
                  </label>
                </fieldset>
              )}

              <DisclosureRow summary="More" openWhen={hasMoreValue}>
                <div className="jw-return-pair">
                  <DateField
                    label="Return date"
                    value={date}
                    onChange={setDate}
                  />
                  <Field>
                    <FieldLabel htmlFor={rejKgId}>
                      Rejected weight (kg)
                    </FieldLabel>
                    <Input
                      id={rejKgId}
                      type="text"
                      inputMode="decimal"
                      placeholder="0"
                      value={rejectedKgText}
                      disabled={saving}
                      className="tabular-nums"
                      onChange={(event) =>
                        setRejectedKgText(event.target.value)
                      }
                    />
                  </Field>
                </div>
                <Field>
                  <FieldLabel htmlFor={noteId}>Note</FieldLabel>
                  <Input
                    id={noteId}
                    type="text"
                    maxLength={1000}
                    value={note}
                    disabled={saving}
                    onChange={(event) => setNote(event.target.value)}
                  />
                </Field>
              </DisclosureRow>
            </>
          ) : null}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={onClose}
          >
            Cancel
          </Button>
          {isMultiList ? (
            <LoadingButton
              type="button"
              loading={saving}
              disabled={!openLots.length}
              onClick={() => void handleSaveBulk()}
            >
              <Check aria-hidden />
              {openLots.length === 1
                ? "Mark returned"
                : `Mark ${fmtInt(openLots.length)} returned`}
            </LoadingButton>
          ) : (
            <LoadingButton
              type="button"
              loading={saving}
              disabled={!activeLot || Boolean(loadError)}
              onClick={() => void handleSaveSingle()}
            >
              <Check aria-hidden />
              {editingId ||
              conesText.trim() ||
              kgText.trim() ||
              rejectedConesText.trim()
                ? "Save return"
                : "Mark returned"}
            </LoadingButton>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
