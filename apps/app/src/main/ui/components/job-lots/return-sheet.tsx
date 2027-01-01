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
  useRef,
  useState,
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
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { useEnterToNext } from "@/ui/hooks/use-enter-to-next";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { DisclosureRow } from "@/ui/components/disclosure-row";
import { LoadingButton } from "@/ui/components/loading-button";
import { TextBar } from "@/ui/components/motion";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { toast } from "@/ui/components/toast";
import { Button } from "@/ui/components/ui/button";
import { Radio } from "@/ui/components/ui/checkbox";
import { DateField } from "@/ui/components/ui/date-field";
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
import { focusFirstInvalid } from "@/ui/components/ui/row-sheet";
import { ReturnSheetBodySkeleton } from "@/ui/components/work-layer-skeleton";
import { todayIso } from "@/ui/lib/date-iso";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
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
        const result = await createBulkJobWorkReturn(companyId, {
          lotIds: uniqueIds,
          date: todayIso(),
        });
        void invalidateFlowQueries(companyId);

        const created = result.returnIds;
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

type CountField = "cones" | "rejectedCones" | "kg" | "rejectedKg";
type ReturnErrors = Partial<Record<CountField | "date", string>>;

const isDay = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date);

/** What stops a count from saving, on its own field. */
function returnErrors(draft: ReturnDraft): ReturnErrors {
  const errors: ReturnErrors = {};
  const cones = parseOptionalWhole(draft.cones);
  const rejected = parseOptionalWhole(draft.rejectedCones);
  if (Number.isNaN(cones)) errors.cones = "Enter a whole number of cones.";
  if (Number.isNaN(rejected))
    errors.rejectedCones = "Enter a whole number of rejected cones.";
  else if (cones !== null && rejected !== null && rejected > cones)
    errors.rejectedCones = "Rejected cones cannot exceed total cones back.";
  if (Number.isNaN(parseOptionalKg(draft.kg)))
    errors.kg = "Enter a valid weight in kg (up to 3 decimals).";
  if (Number.isNaN(parseOptionalKg(draft.rejectedKg)))
    errors.rejectedKg = "Enter a valid rejected weight in kg.";
  if (!isDay(draft.date)) errors.date = "Choose a valid return date.";
  return errors;
}

/**
 * How a lot stands against what was sent once this return is counted: what is
 * missing, or what came back on top. Cones decide where both are known. A loss
 * written down earlier is worked out again, so it counts as missing here.
 */
function countAgainstSent(
  lot: JobWorkLotStateRecord,
  editingId: string | null,
  draft: Pick<ReturnDraft, "cones" | "kg">,
): { missing: string | null; extra: string | null } {
  const others = (lot.returns ?? []).filter((ret) => ret.id !== editingId);
  const left = (sent: number | null, key: "cones" | "kg") => {
    const typed =
      key === "cones"
        ? parseOptionalWhole(draft.cones)
        : parseOptionalKg(draft.kg);
    return sent === null || typed === null || Number.isNaN(typed)
      ? null
      : roundKg(
          others.reduce((rest, ret) => rest - (ret[key] ?? 0), sent - typed),
        );
  };
  const cones = left(lot.sentCones, "cones");
  const kg = left(lot.sentKg, "kg");
  const conesText = (count: number) =>
    `${fmtInt(count)} ${count === 1 ? "cone" : "cones"}`;
  if (cones !== null)
    return {
      missing: cones > 0 ? fmtInt(cones) : null,
      extra: cones < 0 ? conesText(-cones) : null,
    };
  return {
    // A lot sent by the cone is never short by its weight alone.
    missing:
      lot.sentCones === null && kg !== null && kg > 0
        ? `${fmtKg(kg)} kg`
        : null,
    extra: kg !== null && kg < 0 ? `${fmtKg(-kg)} kg` : null,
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
  const [untouched, setUntouched] = useState(draft);
  const [errors, setErrors] = useState<ReturnErrors>({});
  const edit = (change: Partial<ReturnDraft>) => {
    setDraft((current) => ({ ...current, ...change }));
    setErrors({});
  };
  /** Shows a count from its start, with nothing typed yet. */
  const startDraft = (next: ReturnDraft) => {
    setDraft(next);
    setUntouched(next);
    setErrors({});
  };
  const [saving, setSaving] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  useEnterToNext(formRef);
  usePendingSaveGuard(saving);
  const { requestBack, confirmLeave, dialog } = useDiscardGuard(
    !saving && isSnapshotDirty(untouched, draft),
    onClose,
  );
  /** Each lot's own, so one lost answer never speaks for another lot. */
  const [savesOnce] = useState(
    () => new Map<string, ReturnType<typeof createSaveOnce>>(),
  );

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
          if (saved) startDraft(returnDraft(single, saved));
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

  const { missing: shortage, extra } = useMemo(
    () =>
      activeLot
        ? countAgainstSent(activeLot, editingId, draft)
        : { missing: null, extra: null },
    [activeLot, editingId, draft],
  );
  const restLabels = {
    pending: `${shortage ?? ""} still with job worker`,
    lost: `${shortage ?? ""} lost`,
  };

  const handleSaveSingle = async () => {
    if (!activeLot || saving) return;
    const issues = returnErrors(draft);
    setErrors(issues);
    if (notifyFormErrors(issues)) {
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    const cones = parseOptionalWhole(draft.cones);
    const kg = parseOptionalKg(draft.kg);

    setSaving(true);
    try {
      const lotText = lotLabel(activeLot.lotNo);
      const values = {
        date: draft.date,
        cones,
        kg,
        rejectedCones: parseOptionalWhole(draft.rejectedCones) ?? 0,
        rejectedKg: parseOptionalKg(draft.rejectedKg) ?? 0,
        note: draft.note.trim(),
        rest: shortage ? draft.rest : ("pending" as const),
      };
      if (editingId) {
        await updateJobWorkReturn(companyId, editingId, values);
        toast.success(`${lotText} count saved`);
      } else {
        const saveOnce = savesOnce.get(activeLot.id) ?? createSaveOnce();
        savesOnce.set(activeLot.id, saveOnce);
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
    const targetIds = openLots.map((lot) => lot.id);
    setSaving(true);
    try {
      const result = await createBulkJobWorkReturn(companyId, {
        lotIds: targetIds,
        date: draft.date,
      });
      void invalidateFlowQueries(companyId);
      const created = result.returnIds;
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
      void invalidateFlowQueries(companyId);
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

  const description = activeLot ? (
    `${formatSentQty(activeLot)} sent`
  ) : isMultiList ? (
    "Mark all returned with one tap, or open one lot to count."
  ) : lots === null && !loadError ? (
    <TextBar className="w-28" />
  ) : undefined;

  const hasMoreValue = Boolean(draft.rejectedKg.trim() || draft.note.trim());
  const field = (
    key: CountField | "note",
    label: string,
    placeholder?: string,
  ) => (
    <Field data-invalid={(key !== "note" && Boolean(errors[key])) || undefined}>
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
        enterKeyHint="next"
        aria-invalid={(key !== "note" && Boolean(errors[key])) || undefined}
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
        if (!open && !saving) requestBack();
      }}
    >
      {dialog}
      <DialogContent presentation="form" className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>

        <form
          ref={formRef}
          id={`${fieldId}-form`}
          noValidate
          className="jw-return-body min-h-0 flex-1 overflow-y-auto"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (isMultiList) void handleSaveBulk();
            else void handleSaveSingle();
          }}
        >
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
                          startDraft(returnDraft(lot, uncountedReturn));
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
                    onClick={() =>
                      confirmLeave(() => {
                        startDraft(returnDraft());
                        setEditingId(null);
                        setActiveLotId(null);
                      })
                    }
                  >
                    <ArrowLeft aria-hidden />
                    All selected lots
                  </Button>
                </div>
              )}

              <div className="form-head jw-return-grid">
                <DateField
                  label="Return date"
                  value={draft.date}
                  error={errors.date}
                  onChange={(date) => edit({ date })}
                />
              </div>

              <div className="jw-return-grid">
                {field("cones", "Cones back", "Not counted")}
                {field("rejectedCones", "Rejected", "0")}
                {field("kg", "Weight (kg)")}
              </div>

              {extra && (
                <ScreenNotice tone="warning">
                  {extra} more than sent. You can still save.
                </ScreenNotice>
              )}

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
                  {field("rejectedKg", "Rejected weight (kg)", "0")}
                  {field("note", "Note")}
                </div>
              </DisclosureRow>
            </>
          ) : null}
        </form>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={requestBack}
          >
            Cancel
          </Button>
          {isMultiList ? (
            <LoadingButton
              type="submit"
              form={`${fieldId}-form`}
              loading={saving}
              disabled={!openLots.length}
            >
              <Check aria-hidden />
              {openLots.length === 1
                ? "Mark returned"
                : `Mark ${fmtInt(openLots.length)} returned`}
            </LoadingButton>
          ) : (
            <LoadingButton
              type="submit"
              form={`${fieldId}-form`}
              loading={saving}
              disabled={!activeLot || Boolean(loadError)}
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
