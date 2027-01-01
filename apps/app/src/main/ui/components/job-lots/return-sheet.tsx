/**
 * One-tap return hook (`useMarkReturned`) and optional counting sheet
 * (`ReturnSheet`), owned by Job Work and lazily loaded by Orders.
 *
 * Returning is one tap: `useMarkReturned(companyId).markReturned(lotIds)` saves
 * immediately as returned (not counted) and shows a toast with Undo and Add
 * count. Choosing "Add count" edits that exact created return instead of adding
 * a second one.
 */
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { ArrowLeft, Check } from "lucide-react";
import {
  createBulkJobWorkReturn,
  createJobWorkReturn,
  deleteJobWorkReturn,
  listJobWorkLots,
  updateJobWorkReturn,
} from "@kataria-syntex/app-core/job-work-flow";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { createSaveOnce } from "@kataria-syntex/app-core/save-once";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import type {
  JobWorkLotStateRecord,
  JobWorkReturnRecord,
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

type MarkReturnedOptions = {
  /** Friendly label for the toast (for example "Lot 104"). */
  label?: string;
  /** Called after the one-tap return succeeds. */
  onReturned?: () => void;
};

/** The notice's Undo: removes the returns just made. */
function undoReturns(
  companyId: string,
  returnIds: readonly string[],
  done: string,
) {
  return {
    label: "Undo",
    onClick: () => {
      void Promise.all(
        returnIds.map((id) => deleteJobWorkReturn(companyId, id)),
      )
        .then(() => toast.success(done))
        .catch((error: unknown) =>
          toast.error("Could not undo the return", {
            description: friendlyError(error),
          }),
        )
        // Some may have gone through even when one failed.
        .finally(() => void invalidateFlowQueries(companyId));
    },
  };
}

/** The returns in `after` that `before` did not have. */
function newReturnIds(
  before: readonly JobWorkLotStateRecord[],
  after: readonly JobWorkLotStateRecord[],
): string[] {
  const known = new Set(
    before.flatMap((lot) => (lot.returns ?? []).map((ret) => ret.id)),
  );
  return after
    .flatMap((lot) => (lot.returns ?? []).map((ret) => ret.id))
    .filter((id) => !known.has(id));
}

/**
 * Shared one-tap return hook for Job Work and Orders.
 * Marks lots returned immediately as not counted, shows a toast with Undo and
 * Add count, and edits the created return when Add count is used.
 */
export function useMarkReturned(companyId: string) {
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
        const result = await createBulkJobWorkReturn(companyId, {
          lotIds: uniqueIds,
          date: todayIso(),
        });
        void invalidateFlowQueries(companyId);

        const created = newReturnIds(beforeLots, result.lots);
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
              ? undoReturns(
                  companyId,
                  created,
                  single && firstLot
                    ? `${lotLabel(firstLot.lotNo)} return undone`
                    : "Return undone",
                )
              : undefined,
          secondaryAction: {
            label: "Add count",
            onClick: () => {
              setEditTarget({
                lotIds: uniqueIds,
                returnId: single ? (created[0] ?? null) : null,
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

  // Render once in the host, so Add count can open it.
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

type ReturnDraft = {
  date: string;
  cones: string;
  kg: string;
  rejectedCones: string;
  rejectedKg: string;
  note: string;
  rest: ReturnRestMode;
};

/** The form for a new return, or for the one being edited. */
function returnDraft(
  lot?: JobWorkLotStateRecord | null,
  saved?: JobWorkReturnRecord,
): ReturnDraft {
  const text = (value: number | null | undefined) =>
    value === null || value === undefined ? "" : String(value);
  return {
    date: saved?.date ?? todayIso(),
    cones: text(saved?.cones),
    kg: text(saved?.kg),
    rejectedCones: text(saved?.rejectedCones || null),
    rejectedKg: text(saved?.rejectedKg || null),
    note: saved?.note ?? "",
    rest:
      saved && lot && (lot.lostCones > 0 || lot.lostKg > 0)
        ? "lost"
        : "pending",
  };
}

const savedReturn = (
  lot: JobWorkLotStateRecord | null | undefined,
  id: string | null,
) => (id ? lot?.returns?.find((ret) => ret.id === id) : undefined);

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
  const [lots, setLots] = useState<JobWorkLotStateRecord[] | null>(() =>
    initialLots ? [...initialLots] : null,
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [activeLotId, setActiveLotId] = useState<string | null>(
    seedSingle ? seedSingle.id : lotIds.length === 1 ? lotIds[0] : null,
  );
  const [editingId, setEditingId] = useState<string | null>(editReturnId);

  const [draft, setDraft] = useState(() =>
    returnDraft(seedSingle, savedReturn(seedSingle, editReturnId)),
  );
  const edit = (change: Partial<ReturnDraft>) =>
    setDraft((current) => ({ ...current, ...change }));
  const [saving, setSaving] = useState(false);
  const [saveOnce] = useState(createSaveOnce);

  const fieldId = useId();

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
          const saved = savedReturn(single, editReturnId);
          if (saved) setDraft(returnDraft(single, saved));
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

  // What is missing once this return is counted. A loss written down earlier is
  // worked out again from the count, so it is part of the missing cones here.
  const shortage = useMemo(() => {
    if (!activeLot) return null;
    const others = (activeLot.returns ?? []).filter((r) => r.id !== editingId);
    const missing = (
      sent: number,
      typed: number | null,
      back: (ret: JobWorkReturnRecord) => number | null,
    ) =>
      typed === null || Number.isNaN(typed)
        ? 0
        : others.reduce((left, ret) => left - (back(ret) ?? 0), sent - typed);
    if (activeLot.sentCones !== null) {
      const cones = missing(
        activeLot.sentCones,
        parseOptionalWhole(draft.cones),
        (ret) => ret.cones,
      );
      return cones > 0 ? fmtInt(cones) : null;
    }
    if (activeLot.sentKg === null) return null;
    const kg = roundKg(
      missing(activeLot.sentKg, parseOptionalKg(draft.kg), (ret) => ret.kg),
    );
    return kg > 0 ? `${fmtKg(kg)} kg` : null;
  }, [activeLot, editingId, draft.cones, draft.kg]);
  const restLabels = {
    pending: `${shortage ?? ""} still with job worker`,
    lost: `${shortage ?? ""} lost`,
  };

  const handleSaveSingle = async () => {
    if (!activeLot || saving) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.date)) {
      notifyFormErrors("Choose a valid return date.");
      return;
    }
    const cones = parseOptionalWhole(draft.cones);
    if (cones !== null && (Number.isNaN(cones) || cones < 0)) {
      notifyFormErrors("Enter a whole number of cones.");
      return;
    }
    const kg = parseOptionalKg(draft.kg);
    if (kg !== null && (Number.isNaN(kg) || kg < 0)) {
      notifyFormErrors("Enter a valid weight in kg (up to 3 decimals).");
      return;
    }
    const rejectedCones = parseOptionalWhole(draft.rejectedCones) ?? 0;
    if (Number.isNaN(rejectedCones) || rejectedCones < 0) {
      notifyFormErrors("Enter a whole number of rejected cones.");
      return;
    }
    const rejectedKg = parseOptionalKg(draft.rejectedKg) ?? 0;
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
      const values = {
        date: draft.date,
        cones,
        kg,
        rejectedCones,
        rejectedKg,
        note: draft.note.trim(),
        rest: shortage ? draft.rest : ("pending" as const),
      };
      if (editingId) {
        await updateJobWorkReturn(companyId, editingId, values);
        toast.success(`${lotText} count saved`);
      } else {
        const result = await saveOnce((reference) =>
          createJobWorkReturn(companyId, activeLot.id, values, reference),
        );
        toast.success(
          cones === null && kg === null
            ? `${lotText} returned`
            : `${lotText} return saved`,
          {
            description: shortage
              ? restLabels[draft.rest === "lost" ? "lost" : "pending"]
              : undefined,
            action: canUndo
              ? undoReturns(
                  companyId,
                  [result.return.id],
                  `${lotText} return undone`,
                )
              : undefined,
          },
        );
      }
      void invalidateFlowQueries(companyId);
      onReturned?.();
      onClose();
    } catch (error) {
      // The answer may be what was lost, so show the lot as it is saved.
      void invalidateFlowQueries(companyId);
      toast.error("Could not save the return", {
        description: friendlyError(error),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveBulk = async () => {
    if (!openLots.length || saving) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.date)) {
      notifyFormErrors("Choose a valid return date.");
      return;
    }
    const targetIds = openLots.map((lot) => lot.id);
    setSaving(true);
    try {
      const result = await createBulkJobWorkReturn(companyId, {
        lotIds: targetIds,
        date: draft.date,
      });
      void invalidateFlowQueries(companyId);
      const created = newReturnIds(openLots, result.lots);
      const count = targetIds.length;
      toast.success(
        count === 1 ? "Lot returned" : `${fmtInt(count)} lots returned`,
        {
          action:
            canUndo && created.length
              ? undoReturns(companyId, created, "Return undone")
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
    draft.rejectedKg.trim() || draft.note.trim() || draft.date !== todayIso(),
  );
  const field = (
    key: "cones" | "rejectedCones" | "kg" | "rejectedKg" | "note",
    label: string,
    placeholder?: string,
  ) => (
    <Field>
      <FieldLabel htmlFor={`${fieldId}-${key}`}>{label}</FieldLabel>
      <Input
        id={`${fieldId}-${key}`}
        type="text"
        inputMode={
          key === "note"
            ? undefined
            : key.endsWith("ones")
              ? "numeric"
              : "decimal"
        }
        maxLength={key === "note" ? 1000 : undefined}
        placeholder={placeholder}
        value={draft[key]}
        disabled={saving}
        className={key === "note" ? undefined : "tabular-nums"}
        onChange={(event) => edit({ [key]: event.target.value })}
      />
    </Field>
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
                          setDraft(returnDraft(lot, uncountedReturn));
                          setEditingId(uncountedReturn?.id ?? null);
                          setActiveLotId(lot.id);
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
                      setDraft(returnDraft());
                      setEditingId(null);
                      setActiveLotId(null);
                    }}
                  >
                    <ArrowLeft aria-hidden />
                    All selected lots
                  </Button>
                </div>
              )}

              <div className="jw-return-grid">
                {field("cones", "Cones back", "Not counted")}
                {field("rejectedCones", "Rejected", "0")}
                {field("kg", "Weight (kg)")}
              </div>

              {shortage && (
                <fieldset className="jw-rest-choices">
                  <legend className="text-(length:--text-meta) font-medium text-muted-foreground mb-(--space-1)">
                    What about the missing count?
                  </legend>
                  {(["pending", "lost"] as const).map((rest) => (
                    <label
                      key={rest}
                      className="jw-rest-option"
                      data-selected={draft.rest === rest ? "true" : undefined}
                    >
                      <Radio
                        name="return-rest"
                        checked={draft.rest === rest}
                        onChange={() => edit({ rest })}
                      />
                      <span>{restLabels[rest]}</span>
                    </label>
                  ))}
                </fieldset>
              )}

              <DisclosureRow summary="More" openWhen={hasMoreValue}>
                <div className="jw-return-pair">
                  <DateField
                    label="Return date"
                    value={draft.date}
                    onChange={(date) => edit({ date })}
                  />
                  {field("rejectedKg", "Rejected weight (kg)", "0")}
                </div>
                {field("note", "Note")}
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
              draft.cones.trim() ||
              draft.kg.trim() ||
              draft.rejectedCones.trim()
                ? "Save return"
                : "Mark returned"}
            </LoadingButton>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
