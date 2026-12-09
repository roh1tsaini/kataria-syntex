import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, Printer, Trash, TriangleAlert } from "lucide-react";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import { financialYearLabel } from "@kataria-syntex/shared/print-format";
import { fmtKg } from "@kataria-syntex/shared/format";
import { packingFieldsSchema } from "@kataria-syntex/shared/packing-challan";
import { randomId } from "@kataria-syntex/app-core/id";
import { saveOperationEntry } from "@kataria-syntex/app-core/operation-registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import {
  invalidateOperations,
  useOperationStock,
} from "@/lib/operation-queries";
import { colorPickerOptions, qualityPickerOptions } from "@/lib/master-options";
import { partyOptionsForRole } from "@/lib/party-options";
import { useEnterToNext } from "@/ui/hooks/use-enter-to-next";
import { animateRowRemoval } from "@/ui/hooks/use-added-row-motion";
import { useOperationSave } from "@/ui/hooks/use-operation-save";
import { OperationSaveRecovery } from "@/ui/components/operation-save-recovery";
import { registerAccountKey } from "@/lib/query";
import { masterListQuery } from "@/lib/register-queries";
import { useMasters } from "@/store/masters";
import {
  parseNumberField,
  roundKg3,
  useDraftWorkspaces,
  type PackingBoxDraft,
  type PackingDraft,
} from "@/store/draft-workspaces";
import { DisclosureGroup, DisclosureRow } from "@/ui/components/disclosure-row";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { toast } from "@/ui/components/toast";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import { LoadingButton } from "@/ui/components/loading-button";
import { Checkbox } from "@/ui/components/ui/checkbox";
import { DateField, todayIso } from "@/ui/components/ui/date-field";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { PickerField, type PickerOption } from "@/ui/components/ui/picker";
import {
  focusFirstInvalid,
  RowSheetDialog,
  RowSummaryCard,
} from "@/ui/components/ui/row-sheet";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/ui/components/ui/select";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import { Textarea } from "@/ui/components/ui/textarea";
import { UnitSuffixInput } from "@/ui/components/suffix-input";
import { WeightInput } from "@/ui/components/weight-input";
import { WorkPage } from "@/ui/components/work-page";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import {
  convertWeightText,
  readFormWeightUnit,
  rememberFormWeightUnit,
} from "@/ui/lib/form-weight-unit";
import type { WeightUnit } from "@/ui/lib/weight-scan";
import "@/ui/styles/job-work.css";
import "@/ui/styles/draft-forms.css";
import { fmtInt } from "@kataria-syntex/shared/format";

const NONE_TARE = "__none__";
const NONE_TARE_LABEL = "None (0 g)";

type BoxErrors = {
  gross?: string;
  cones?: string;
  less?: string;
  net?: string;
  rejectNote?: string;
};

/** A clean box shares one empty errors object, so its memoized card keeps the
    same props while the rest of the form is edited. */
const EMPTY_BOX_ERRORS: BoxErrors = {};

type BoxMetrics = {
  grossKg: number | null;
  cones: number | null;
  autoLessKg: number;
  lessKg: number | null;
  netKg: number | null;
  negativeNet: boolean;
};

type TareChoice = { id: string; label: string; grams: number };

/**
 * A new box, carrying the cones of the box before it: one batch usually packs
 * the same count again, and staff only change it when it differs.
 */
function createBox(unit: WeightUnit, cones = ""): PackingBoxDraft {
  return {
    key: randomId(),
    boxNo: "",
    unit,
    gross: "",
    cones,
    manualLess: false,
    less: "",
    isReject: false,
    rejectNote: "",
  };
}

/** A typed weight in kg, rounded to whole grams; null when blank or invalid. */
function weightKg(raw: string, factor: number): number | null {
  const value = parseNumberField(raw);
  return value === null || Number.isNaN(value)
    ? null
    : roundKg3(value / factor);
}

/**
 * Gross and less are rounded to whole grams before net is worked out, so a
 * box's net, its validation and the totals all use the same numbers.
 */
function computeBoxMetrics(
  box: PackingBoxDraft,
  tubeGrams: number,
  boxGrams: number,
): BoxMetrics {
  const factor = box.unit === "g" ? 1000 : 1;
  const grossKg = weightKg(box.gross, factor);
  const rawCones = parseNumberField(box.cones);
  const cones =
    rawCones === null || !Number.isInteger(rawCones) || rawCones < 0
      ? null
      : rawCones;
  const autoLessKg = roundKg3(((cones ?? 0) * tubeGrams + boxGrams) / 1000);
  const lessKg = box.manualLess ? weightKg(box.less, factor) : autoLessKg;
  const netKg =
    grossKg !== null && lessKg !== null ? roundKg3(grossKg - lessKg) : null;
  return {
    grossKg,
    cones,
    autoLessKg,
    lessKg,
    netKg,
    negativeNet: netKg !== null && netKg < 0,
  };
}

function validateBox(
  box: PackingBoxDraft,
  tubeGrams: number,
  boxGrams: number,
): BoxErrors {
  const issues: BoxErrors = {};
  const metrics = computeBoxMetrics(box, tubeGrams, boxGrams);
  if (metrics.grossKg === null || metrics.grossKg <= 0) {
    issues.gross = "Enter a gross weight of at least 1 g.";
  }
  const rawCones = parseNumberField(box.cones);
  if (rawCones === null || !Number.isInteger(rawCones) || rawCones < 0) {
    issues.cones = "Enter a whole number of cones.";
  }
  if (box.manualLess && (metrics.lessKg === null || metrics.lessKg < 0)) {
    issues.less = "Enter the tare weight, or stop entering it by hand.";
  }
  if (metrics.netKg !== null && metrics.netKg <= 0) {
    issues.net = "Net weight must be above zero. Check the gross and tare.";
  }
  return issues;
}

/**
 * One box's weights in the section's unit, or an empty change when it already
 * uses it. A remembered hand-entered tare converts too, so turning it back on
 * never reads grams as kilograms.
 */
function convertBoxUnit(
  box: PackingBoxDraft,
  nextUnit: WeightUnit,
): Partial<PackingBoxDraft> {
  if (box.unit === nextUnit) return {};
  return {
    unit: nextUnit,
    gross: convertWeightText(box.gross, box.unit, nextUnit),
    less: convertWeightText(box.less, box.unit, nextUnit),
  };
}

/** Shared box fields for both wide inline cards and the phone RowSheetDialog. */
function PackingBoxInputs({
  box,
  tubeGrams,
  boxGrams,
  errors,
  onChange,
  compact = false,
  locked = false,
  autoFocusGross = false,
}: {
  box: PackingBoxDraft;
  tubeGrams: number;
  boxGrams: number;
  errors: BoxErrors;
  onChange: (change: Partial<PackingBoxDraft>) => void;
  /** The phone island tucks the optional reject details away. */
  compact?: boolean;
  /** True when the packed box is already used in a challan or job send. */
  locked?: boolean;
  /** Puts the cursor on gross weight for a box staff just added. */
  autoFocusGross?: boolean;
}) {
  const grossId = useId();
  const conesId = useId();
  const lessId = useId();
  const autoLessId = useId();
  const netId = useId();
  const netErrorId = useId();
  const rejectNoteId = useId();
  const metrics = computeBoxMetrics(box, tubeGrams, boxGrams);
  // A net below zero is fixed in the weight staff can edit.
  const netProblem = Boolean(errors.net);
  const grossInvalid = Boolean(errors.gross) || (netProblem && !box.manualLess);
  const lessInvalid = Boolean(errors.less) || (netProblem && box.manualLess);
  const describe = (...ids: (string | false)[]) =>
    ids.filter(Boolean).join(" ") || undefined;

  // A freshly added box starts on its gross weight: it is the first thing the
  // scale reads. The key in the deps makes Add & next focus again per box.
  useEffect(() => {
    if (!autoFocusGross) return;
    const field = document.getElementById(grossId);
    if (field instanceof HTMLInputElement) field.focus();
  }, [autoFocusGross, grossId, box.key]);

  const reject = (
    <div className="grid gap-(--space-inline)">
      <label className="job-check">
        <Checkbox
          checked={box.isReject}
          disabled={locked}
          onChange={(event) => onChange({ isReject: event.target.checked })}
        />
        Mark as packing reject
      </label>
      {box.isReject && (
        <Field data-invalid={Boolean(errors.rejectNote) || undefined}>
          <FieldLabel htmlFor={rejectNoteId}>Reject note</FieldLabel>
          <Input
            id={rejectNoteId}
            value={box.rejectNote}
            readOnly={locked}
            data-readonly={locked ? "" : undefined}
            enterKeyHint="next"
            maxLength={160}
            placeholder="Reason, such as an oil stain"
            aria-invalid={Boolean(errors.rejectNote) || undefined}
            aria-describedby={
              errors.rejectNote ? `${rejectNoteId}-error` : undefined
            }
            onChange={(event) => onChange({ rejectNote: event.target.value })}
          />
          {errors.rejectNote && (
            <FieldError id={`${rejectNoteId}-error`}>
              {errors.rejectNote}
            </FieldError>
          )}
        </Field>
      )}
    </div>
  );

  return (
    <div className="grid gap-(--space-grid)">
      <div className="draft-pair-grid">
        <Field data-invalid={grossInvalid || undefined}>
          <FieldLabel htmlFor={grossId} required>
            Gross weight
          </FieldLabel>
          <WeightInput
            id={grossId}
            label="Gross weight"
            unit={box.unit}
            showUnit
            readOnly={locked}
            data-readonly={locked ? "" : undefined}
            required
            value={box.gross}
            aria-invalid={grossInvalid || undefined}
            aria-describedby={describe(
              Boolean(errors.gross) && `${grossId}-error`,
              netProblem && !box.manualLess && netErrorId,
            )}
            onChange={(gross) => onChange({ gross })}
          />
          {errors.gross && (
            <FieldError id={`${grossId}-error`}>{errors.gross}</FieldError>
          )}
        </Field>
        <Field data-invalid={Boolean(errors.cones) || undefined}>
          <FieldLabel htmlFor={conesId} required>
            Cones
          </FieldLabel>
          <UnitSuffixInput
            id={conesId}
            suffix="cones"
            inputMode="numeric"
            readOnly={locked}
            data-readonly={locked ? "" : undefined}
            required
            value={box.cones}
            aria-invalid={Boolean(errors.cones) || undefined}
            aria-describedby={errors.cones ? `${conesId}-error` : undefined}
            onChange={(cones) => onChange({ cones })}
          />
          {errors.cones && (
            <FieldError id={`${conesId}-error`}>{errors.cones}</FieldError>
          )}
        </Field>
      </div>

      <div className="draft-pair-grid">
        <div className="grid content-start gap-(--space-inline)">
          <Field data-invalid={lessInvalid || undefined}>
            <FieldLabel
              htmlFor={box.manualLess ? lessId : autoLessId}
              required={box.manualLess}
            >
              Tare weight
            </FieldLabel>
            {box.manualLess ? (
              <UnitSuffixInput
                id={lessId}
                suffix={box.unit}
                inputMode="decimal"
                readOnly={locked}
                data-readonly={locked ? "" : undefined}
                required
                value={box.less}
                aria-invalid={lessInvalid || undefined}
                aria-describedby={describe(
                  Boolean(errors.less) && `${lessId}-error`,
                  netProblem && box.manualLess && netErrorId,
                )}
                onChange={(less) => onChange({ less })}
              />
            ) : (
              <output id={autoLessId} className="draft-derived-value">
                <span>{fmtKg(metrics.autoLessKg)}</span>
                <span className="draft-derived-unit">kg</span>
              </output>
            )}
            {errors.less ? (
              <FieldError id={`${lessId}-error`}>{errors.less}</FieldError>
            ) : (
              !box.manualLess && (
                <FieldDescription>
                  {metrics.cones ?? 0} cones × {tubeGrams} g + {boxGrams} g box
                </FieldDescription>
              )
            )}
          </Field>
          <label className="job-check">
            <Checkbox
              checked={box.manualLess}
              disabled={locked}
              onChange={(event) =>
                onChange({
                  manualLess: event.target.checked,
                  less:
                    event.target.checked && !box.less.trim()
                      ? String(
                          box.unit === "g"
                            ? Math.round(metrics.autoLessKg * 1000)
                            : metrics.autoLessKg,
                        )
                      : box.less,
                })
              }
            />
            Enter tare manually
          </label>
        </div>

        <Field data-invalid={netProblem || undefined}>
          <FieldLabel htmlFor={netId}>Net weight</FieldLabel>
          <output
            id={netId}
            className="draft-derived-value"
            data-invalid={metrics.negativeNet || netProblem ? "" : undefined}
            data-placeholder={metrics.netKg === null ? "" : undefined}
            aria-live="polite"
          >
            <span>{metrics.netKg === null ? "—" : fmtKg(metrics.netKg)}</span>
            <span className="draft-derived-unit">kg</span>
          </output>
          {errors.net && <FieldError id={netErrorId}>{errors.net}</FieldError>}
        </Field>
      </div>

      {compact ? (
        <DisclosureRow
          summary={box.isReject ? "Packing reject: marked" : "Packing reject"}
          defaultOpen={box.isReject}
        >
          {reject}
        </DisclosureRow>
      ) : (
        reject
      )}
    </div>
  );
}

const PackingBoxCard = memo(function PackingBoxCard({
  box,
  index,
  canRemove,
  locked = false,
  autoFocusGross = false,
  tubeGrams,
  boxGrams,
  errors,
  onPatch,
  onRemove,
}: {
  box: PackingBoxDraft;
  index: number;
  canRemove: boolean;
  locked?: boolean;
  autoFocusGross?: boolean;
  tubeGrams: number;
  boxGrams: number;
  errors: BoxErrors;
  onPatch: (key: string, change: Partial<PackingBoxDraft>) => void;
  onRemove: (key: string) => void;
}) {
  const title = box.boxNo.trim() || `Box ${index + 1}`;

  return (
    <section className="job-batch" aria-label={title}>
      <div className="draft-row-head">
        <div className="draft-row-title">
          <h3 className="form-section-title">{title}</h3>
          {locked && (
            <Badge variant="secondary" className="status-badge">
              Used in challan
            </Badge>
          )}
          {box.isReject && (
            <Badge variant="warning" className="status-badge">
              Reject
            </Badge>
          )}
        </div>
        {canRemove && !locked && (
          <Button
            type="button"
            variant="destructive"
            size="sm"
            aria-label={`Remove ${title}`}
            onClick={async (event) => {
              await animateRowRemoval(
                event.currentTarget.closest<HTMLElement>(".job-batch"),
              );
              onRemove(box.key);
            }}
          >
            <Trash aria-hidden />
            Remove
          </Button>
        )}
      </div>
      <PackingBoxInputs
        box={box}
        tubeGrams={tubeGrams}
        boxGrams={boxGrams}
        errors={errors}
        locked={locked}
        autoFocusGross={autoFocusGross}
        onChange={(change) => onPatch(box.key, change)}
      />
    </section>
  );
});

type BoxSheetState = {
  key: string | null;
  draft: PackingBoxDraft;
  errors: BoxErrors;
};

/**
 * The tare a draft uses. A reopened draft keeps its saved tare weight until
 * staff pick again, so a changed or deleted tare master never moves its net.
 * `picked` says staff chose the tare by hand; until they do, the entry may take
 * the device's remembered tare on its own.
 */
function useTareChoice(
  choices: readonly TareChoice[],
  saved: TareChoice | null,
  initialId: string,
) {
  const [id, setId] = useState(initialId);
  const [picked, setPicked] = useState(saved === null);
  const [handPicked, setHandPicked] = useState(false);
  const keepSaved = !picked && saved !== null;
  const items = useMemo(() => {
    const listed = choices.map((item) => ({
      value: item.id,
      label: keepSaved && item.id === saved.id ? saved.label : item.label,
    }));
    if (
      keepSaved &&
      saved.id !== NONE_TARE &&
      !choices.some((item) => item.id === saved.id)
    )
      listed.push({ value: saved.id, label: saved.label });
    return [{ value: NONE_TARE, label: NONE_TARE_LABEL }, ...listed];
  }, [choices, keepSaved, saved]);
  const effectiveId = items.some((item) => item.value === id) ? id : NONE_TARE;
  const choice: TareChoice =
    keepSaved && saved.id === effectiveId
      ? saved
      : (choices.find((item) => item.id === effectiveId) ?? {
          id: NONE_TARE,
          label: NONE_TARE_LABEL,
          grams: 0,
        });
  const pick = (next: string) => {
    setId(next);
    setPicked(true);
    setHandPicked(true);
  };
  // A default set by the form, not by staff: it never counts as a choice.
  const apply = (next: string) => {
    setId(next);
    setPicked(true);
  };
  return { id: effectiveId, choice, items, pick, apply, handPicked };
}

export function PackingForm({
  companyId,
  initialDraft,
  lockedBoxIds = [],
  onBack,
  onSaved,
}: {
  companyId: string;
  initialDraft: PackingDraft | null;
  lockedBoxIds?: readonly string[];
  onBack: () => void;
  /**
   * Called once the save is confirmed. `printStickers` says staff asked for
   * the sticker popup with it; `id` is null only if the server gave none.
   */
  onSaved: (saved: { id: string | null; printStickers: boolean }) => void;
}) {
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const canSave = canWork(user, "packing.manage");
  const operationSave = useOperationSave("packing");
  const { save, locked, recovery } = operationSave;
  const stockQuery = useOperationStock("packing", companyId, canSave);
  const [sourceBatchId, setSourceBatchId] = useState<string | null>(
    initialDraft?.sourceBatchId ?? null,
  );
  const savedSourceBatchId = initialDraft?.sourceBatchId;
  const savedSourceName = initialDraft?.lotNo || "Saved stock source";
  // A saved draft may point at a batch that has since left the available
  // stock, so its own source is offered beside the current ones.
  const stockOptions = useMemo<PickerOption[]>(() => {
    const options: PickerOption[] = (stockQuery.data?.stock ?? []).map(
      (row) => ({
        id: row.id,
        name: [
          row.lotNo || "No lot",
          row.denier,
          fmtKg(row.availableKg) + " kg",
        ]
          .filter(Boolean)
          .join(" · "),
      }),
    );
    if (
      savedSourceBatchId &&
      !options.some((item) => item.id === savedSourceBatchId)
    ) {
      options.push({ id: savedSourceBatchId, name: savedSourceName });
    }
    return options;
  }, [stockQuery.data, savedSourceBatchId, savedSourceName]);
  const qualities = useMasters((state) => state.qualities);
  const lastBoxTareId = useDraftWorkspaces((state) => state.lastBoxTareId);
  const lastTubeTareId = useDraftWorkspaces((state) => state.lastTubeTareId);
  const rememberBoxTare = useDraftWorkspaces((state) => state.rememberBoxTare);
  const rememberTubeTare = useDraftWorkspaces(
    (state) => state.rememberTubeTare,
  );

  const colorsQuery = useQuery({
    // Picker only: the summary shape leaves recipe JSON on the server.
    ...masterListQuery(account, "color", { summary: true }),
    enabled: Boolean(account),
  });
  const taresQuery = useQuery({
    ...masterListQuery(account, "tare_item"),
    enabled: Boolean(account),
  });

  const colorOptions = useMemo<PickerOption[]>(
    () => colorPickerOptions(colorsQuery.data?.records),
    [colorsQuery.data],
  );

  const qualityOptions = useMemo<PickerOption[]>(
    () => qualityPickerOptions(qualities),
    [qualities],
  );

  const { tubeTares, boxTares } = useMemo(() => {
    const records = taresQuery.data?.records ?? [];
    const tubes: TareChoice[] = [];
    const boxes: TareChoice[] = [];
    for (const record of records) {
      if (record.kind !== "tare_item" || !record.active) continue;
      const grams = record.grams ?? 0;
      const label = record.grams
        ? `${record.name} · ${record.grams} g`
        : `${record.name} · weight not set`;
      if (record.type === "tube") tubes.push({ id: record.id, label, grams });
      else if (record.type === "box")
        boxes.push({ id: record.id, label, grams });
    }
    return { tubeTares: tubes, boxTares: boxes };
  }, [taresQuery.data]);

  // A reopened draft keeps its saved tares, including an explicit None.
  const [savedTube] = useState<TareChoice | null>(() =>
    initialDraft
      ? {
          id: initialDraft.tubeTareId ?? NONE_TARE,
          label: initialDraft.tubeTareLabel,
          grams: initialDraft.tubeGrams,
        }
      : null,
  );
  const [savedBox] = useState<TareChoice | null>(() =>
    initialDraft
      ? {
          id: initialDraft.boxTareId ?? NONE_TARE,
          label: initialDraft.boxTareLabel,
          grams: initialDraft.boxGrams,
        }
      : null,
  );
  const tube = useTareChoice(
    tubeTares,
    savedTube,
    savedTube?.id ?? lastTubeTareId ?? NONE_TARE,
  );
  const boxTare = useTareChoice(
    boxTares,
    savedBox,
    savedBox?.id ?? lastBoxTareId ?? NONE_TARE,
  );

  const [date, setDate] = useState(initialDraft?.date ?? todayIso());
  const [invalidDate, setInvalidDate] = useState(false);
  const [lotNo, setLotNo] = useState(initialDraft?.lotNo ?? "");
  const [customerId, setCustomerId] = useState<string | null>(
    initialDraft?.customerId ?? null,
  );
  const [colorId, setColorId] = useState<string | null>(
    initialDraft?.colorId ?? null,
  );
  const [denier, setDenier] = useState<string | null>(
    initialDraft?.denier ? initialDraft.denier : null,
  );
  const [remarks, setRemarks] = useState(initialDraft?.remarks ?? "");
  // One unit for the whole Boxes section: every box's typed weights follow it.
  const [unit, setUnit] = useState<WeightUnit>(
    () =>
      initialDraft?.boxes[0]?.unit ?? readFormWeightUnit(companyId, "packing"),
  );
  const [boxes, setBoxes] = useState<PackingBoxDraft[]>(() =>
    initialDraft?.boxes.length
      ? initialDraft.boxes.map((box) => ({
          ...box,
          ...convertBoxUnit(box, unit),
        }))
      : [createBox(unit)],
  );
  const [headerErrors, setHeaderErrors] = useState<{
    sourceBatchId?: string;
    date?: string;
    lotNo?: string;
    remarks?: string;
  }>({});
  const [boxErrors, setBoxErrors] = useState<Record<string, BoxErrors>>({});
  const [boxesError, setBoxesError] = useState<string | null>(null);
  const [boxSheet, setBoxSheet] = useState<BoxSheetState | null>(null);
  // The box whose gross weight takes the cursor after Add box or Add & next.
  const [grossFocusKey, setGrossFocusKey] = useState<string | null>(null);

  const lockedSet = useMemo(() => new Set(lockedBoxIds), [lockedBoxIds]);
  const isBoxLocked = useCallback(
    (box: PackingBoxDraft) => {
      const batchId =
        "batchId" in box && typeof box.batchId === "string"
          ? box.batchId
          : null;
      return batchId !== null && lockedSet.has(batchId);
    },
    [lockedSet],
  );
  const hasLockedBoxes = useMemo(
    () => boxes.some(isBoxLocked),
    [boxes, isBoxLocked],
  );
  const hasLockedAutoTare = useMemo(
    () => boxes.some((box) => isBoxLocked(box) && !box.manualLess),
    [boxes, isBoxLocked],
  );
  const selectedStock = useMemo(
    () => stockQuery.data?.stock.find((item) => item.id === sourceBatchId),
    [stockQuery.data, sourceBatchId],
  );
  const [sourceSeed, setSourceSeed] = useState<{
    lotNo: string;
    colorId: string | null;
    denier: string | null;
  } | null>(null);
  const [detailsEditedByHand, setDetailsEditedByHand] = useState(false);
  const sourceDefaults =
    sourceSeed ??
    (selectedStock
      ? {
          lotNo: selectedStock.lotNo ?? "",
          colorId: selectedStock.colorId ?? null,
          denier: selectedStock.denier || null,
        }
      : null);
  const detailsChanged =
    detailsEditedByHand ||
    (sourceDefaults !== null &&
      (lotNo !== sourceDefaults.lotNo ||
        colorId !== sourceDefaults.colorId ||
        (denier || null) !== sourceDefaults.denier));
  const anyDetailEmpty = !lotNo.trim() || !colorId || !denier;
  // The lot, shade and denier sit in one disclosure from the start, so they
  // never jump into it after a pick. They open by themselves when a picked
  // source leaves one empty or changed, or when an error points inside.
  const autoOpenDetails =
    (Boolean(sourceBatchId) && (anyDetailEmpty || detailsChanged)) ||
    Boolean(headerErrors.lotNo);
  const [detailsOpen, setDetailsOpen] = useState(() =>
    Boolean(
      initialDraft &&
      (!initialDraft.lotNo.trim() ||
        !initialDraft.colorId ||
        !initialDraft.denier),
    ),
  );
  // `autoOpenDetails` arriving is a one-shot: the value it last took is state,
  // so a repeated render — Concurrent mode, StrictMode, or a hidden Activity —
  // reaches the same answer without writing a ref during render.
  const [wasAutoOpen, setWasAutoOpen] = useState(autoOpenDetails);
  if (wasAutoOpen !== autoOpenDetails) {
    setWasAutoOpen(autoOpenDetails);
    if (autoOpenDetails) setDetailsOpen(true);
  }

  const snapshot = useMemo(
    () => [
      sourceBatchId,
      date,
      lotNo,
      customerId,
      colorId,
      denier,
      tube.id,
      boxTare.id,
      remarks,
      boxes,
    ],
    [
      sourceBatchId,
      date,
      lotNo,
      customerId,
      colorId,
      denier,
      tube.id,
      boxTare.id,
      remarks,
      boxes,
    ],
  );
  const [baseline] = useState(snapshot);
  const { requestBack, dialog } = useDiscardGuard(
    isSnapshotDirty(baseline, snapshot),
    onBack,
  );

  const phone = useFormFactor();
  const sourceDisplayId = useId();
  const lotId = useId();
  const colorDisplayId = useId();
  const denierDisplayId = useId();
  const tubeLabelId = useId();
  const boxLabelId = useId();
  const remarksId = useId();
  const boxesErrorId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  // The save keeps its own protocol; these only carry the confirmed record and
  // whether staff asked for the sticker popup with this save.
  const createdIdRef = useRef<string | null>(null);
  const printStickersAfterSave = useRef(false);

  const tubeGrams = tube.choice.grams;
  const boxGrams = boxTare.choice.grams;

  const totals = useMemo(() => {
    let totalCones = 0;
    let totalGrossKg = 0;
    let totalLessKg = 0;
    let totalNetKg = 0;
    let rejectBoxes = 0;
    let hasNegativeNet = false;
    for (const box of boxes) {
      const m = computeBoxMetrics(box, tubeGrams, boxGrams);
      totalCones += m.cones ?? 0;
      totalGrossKg += m.grossKg ?? 0;
      totalLessKg += m.lessKg ?? 0;
      totalNetKg += m.netKg ?? 0;
      if (box.isReject) rejectBoxes += 1;
      if (m.negativeNet) hasNegativeNet = true;
    }
    return {
      totalBoxes: boxes.length,
      totalCones,
      totalGrossKg: roundKg3(totalGrossKg),
      totalLessKg: roundKg3(totalLessKg),
      totalNetKg: roundKg3(totalNetKg),
      rejectBoxes,
      hasNegativeNet,
    };
  }, [boxes, tubeGrams, boxGrams]);
  const hasBoxValues = useMemo(
    () =>
      boxes.some((box) =>
        Boolean(
          box.gross.trim() ||
          box.cones.trim() ||
          (box.manualLess && box.less.trim()) ||
          box.isReject ||
          box.rejectNote.trim() ||
          box.boxNo.trim(),
        ),
      ),
    [boxes],
  );
  // A blank starting box is not something to print stickers for: the action
  // waits until a box that will be packed holds a weight or cones.
  const canPrintStickers = useMemo(
    () =>
      boxes.some(
        (box) => !box.isReject && Boolean(box.gross.trim() || box.cones.trim()),
      ),
    [boxes],
  );

  const patchBox = useCallback(
    (key: string, change: Partial<PackingBoxDraft>) => {
      setBoxes((current) =>
        current.map((row) =>
          row.key === key && !isBoxLocked(row) ? { ...row, ...change } : row,
        ),
      );
      setBoxErrors((current) => {
        if (!current[key]) return current;
        const next = { ...current };
        delete next[key];
        return next;
      });
    },
    [isBoxLocked],
  );

  const removeBox = useCallback(
    (key: string) => {
      setBoxes((current) =>
        current.filter((row) => row.key !== key || isBoxLocked(row)),
      );
      setBoxErrors((current) => {
        if (!current[key]) return current;
        const next = { ...current };
        delete next[key];
        return next;
      });
    },
    [isBoxLocked],
  );

  // Typed weights convert in place, so every box keeps its magnitude.
  const switchUnit = (next: WeightUnit) => {
    if (next === unit) return;
    setBoxes((current) =>
      current.map((box) => ({ ...box, ...convertBoxUnit(box, next) })),
    );
    setUnit(next);
    setBoxErrors({});
  };

  const patchSheetDraft = useCallback((change: Partial<PackingBoxDraft>) => {
    setBoxSheet((current) => {
      if (!current) return current;
      const cleared = { ...current.errors };
      if ("gross" in change) {
        cleared.gross = undefined;
        cleared.net = undefined;
      }
      if ("cones" in change) {
        cleared.cones = undefined;
        cleared.net = undefined;
      }
      if ("less" in change || "manualLess" in change) {
        cleared.less = undefined;
        cleared.net = undefined;
      }
      if ("rejectNote" in change) {
        cleared.rejectNote = undefined;
      }
      return {
        ...current,
        draft: { ...current.draft, ...change },
        errors: cleared,
      };
    });
  }, []);

  const commitBoxSheet = () => {
    if (!boxSheet) return false;
    if (isBoxLocked(boxSheet.draft)) return true;
    const issues = validateBox(boxSheet.draft, tubeGrams, boxGrams);
    if (Object.values(issues).some(Boolean)) {
      setBoxSheet({ ...boxSheet, errors: issues });
      return false;
    }
    const { key, draft } = boxSheet;
    const committed = { ...draft, unit };
    setBoxes((current) =>
      key === null
        ? [...current, committed]
        : current.map((row) => (row.key === key ? committed : row)),
    );
    setBoxesError(null);
    if (key !== null) {
      setBoxErrors((current) => {
        if (!current[key]) return current;
        const next = { ...current };
        delete next[key];
        return next;
      });
    }
    return true;
  };

  /**
   * Add & next commits the box and leaves the island open on an empty one that
   * repeats its cones, with the cursor on gross weight, so a batch of boxes is
   * typed without closing and reopening the island.
   */
  const commitBoxAndNext = () => {
    if (!boxSheet) return;
    const cones = boxSheet.draft.cones;
    // A rejected draft keeps the island and its errors; a locked box cannot
    // reach this button.
    if (!commitBoxSheet()) return;
    const next = createBox(unit, cones);
    setGrossFocusKey(next.key);
    setBoxSheet({ key: null, draft: next, errors: {} });
  };

  const handleSubmit = () => {
    // Bind the print request to this submit: spend it now so a failed
    // validation (or a locked form) never leaves it armed for a later
    // plain Save.
    const printStickers = printStickersAfterSave.current;
    printStickersAfterSave.current = false;
    if (!canSave || locked) return;
    const nextHeader: {
      sourceBatchId?: string;
      date?: string;
      lotNo?: string;
      remarks?: string;
    } = {};
    if (!sourceBatchId) {
      nextHeader.sourceBatchId = "Choose measured factory stock to pack.";
    }
    if (invalidDate || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      nextHeader.date = "Choose a valid packing date.";
    }
    const nextBoxes: Record<string, BoxErrors> = {};
    for (const box of boxes) {
      const issues = validateBox(box, tubeGrams, boxGrams);
      if (Object.values(issues).some(Boolean)) nextBoxes[box.key] = issues;
    }
    const nextBoxesError = boxes.length === 0 ? "Add at least one box." : null;
    if (
      sourceBatchId &&
      stockQuery.isSuccess &&
      !Object.keys(nextBoxes).length &&
      !nextBoxesError
    ) {
      const previousKg =
        initialDraft?.sourceBatchId === sourceBatchId
          ? initialDraft.totalNetKg
          : 0;
      const additionalKg = roundKg3(totals.totalNetKg - previousKg);
      if (additionalKg > 0) {
        if (!selectedStock) {
          nextHeader.sourceBatchId = "This stock source no longer has free kg.";
        } else if (additionalKg > selectedStock.availableKg) {
          const allowed = roundKg3(selectedStock.availableKg + previousKg);
          nextHeader.sourceBatchId = `Total packed net (${fmtKg(totals.totalNetKg)} kg) exceeds available stock (${fmtKg(allowed)} kg).`;
        }
      }
    }
    const focusInvalidAfterDisclosure = (needsOpen: boolean) => {
      if (needsOpen) {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => focusFirstInvalid(formRef.current));
        });
      } else {
        requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      }
    };
    if (nextHeader.lotNo) setDetailsOpen(true);
    setHeaderErrors(nextHeader);
    setBoxErrors(nextBoxes);
    setBoxesError(nextBoxesError);
    if (
      Object.keys(nextHeader).length ||
      Object.keys(nextBoxes).length ||
      nextBoxesError
    ) {
      focusInvalidAfterDisclosure(Boolean(nextHeader.lotNo && !detailsOpen));
      return;
    }
    if (!sourceBatchId) return;

    const chosenBoxId = boxTare.id === NONE_TARE ? null : boxTare.id;
    if (!initialDraft) rememberBoxTare(chosenBoxId);
    if (!initialDraft) rememberTubeTare(tube.id === NONE_TARE ? null : tube.id);

    const colorLabel = colorId
      ? (colorOptions.find((option) => option.id === colorId)?.name ??
        initialDraft?.colorLabel ??
        "")
      : "";
    const parties = useMasters.getState().parties;
    const customerName = customerId
      ? (parties.find((party) => party.id === customerId)?.name ??
        initialDraft?.customerName ??
        "")
      : "";
    const parsed = packingFieldsSchema.safeParse({
      sourceBatchId,
      companyId,
      date,
      lotNo: lotNo.trim(),
      customerId,
      customerName,
      colorId,
      colorLabel,
      denier: denier ?? "",
      tubeTareId: tube.id === NONE_TARE ? null : tube.id,
      tubeTareLabel: tube.choice.label,
      tubeGrams,
      boxTareId: chosenBoxId,
      boxTareLabel: boxTare.choice.label,
      boxGrams,
      remarks: remarks.trim(),
      boxes,
    });
    if (!parsed.success) {
      const schemaHeader: typeof nextHeader = {};
      const schemaBoxes: Record<string, BoxErrors> = {};
      let schemaBoxesError: string | null = null;
      let hasUnmapped = false;

      for (const issue of parsed.error.issues) {
        const [root, index, field] = issue.path;
        if (root === "sourceBatchId") {
          schemaHeader.sourceBatchId ??=
            "Choose measured factory stock to pack.";
        } else if (root === "date") {
          schemaHeader.date ??= "Choose a valid packing date.";
        } else if (root === "lotNo") {
          schemaHeader.lotNo ??= "Lot number must be 40 characters or fewer.";
        } else if (root === "remarks") {
          schemaHeader.remarks ??= "Remarks must be 1,000 characters or fewer.";
        } else if (root === "boxes" && issue.path.length === 1) {
          schemaBoxesError ??=
            boxes.length === 0 || issue.code === "too_small"
              ? "Add at least one box."
              : issue.code === "too_big"
                ? "Save at most 100 boxes in one entry."
                : "Check the boxes in this packing entry.";
        } else if (root === "boxes" && typeof index === "number") {
          const target = boxes[index];
          if (!target) {
            hasUnmapped = true;
            continue;
          }
          const entry = (schemaBoxes[target.key] ??= {});
          if (field === "gross") {
            entry.gross ??=
              "Enter a valid gross weight (up to 3 decimal places).";
          } else if (field === "cones") {
            entry.cones ??= "Enter a whole number of cones (up to 1,000,000).";
          } else if (field === "less") {
            entry.less ??=
              "Enter a valid tare weight (up to 3 decimal places).";
          } else if (field === "rejectNote") {
            entry.rejectNote ??= "Reject note must be 160 characters or fewer.";
          } else {
            hasUnmapped = true;
          }
        } else {
          hasUnmapped = true;
        }
      }

      const hasFieldErrors =
        Object.keys(schemaHeader).length > 0 ||
        Object.keys(schemaBoxes).length > 0 ||
        Boolean(schemaBoxesError);
      if (schemaHeader.lotNo) setDetailsOpen(true);
      setHeaderErrors(schemaHeader);
      setBoxErrors(schemaBoxes);
      setBoxesError(schemaBoxesError);
      if (hasFieldErrors) {
        focusInvalidAfterDisclosure(
          Boolean((schemaHeader.lotNo && !detailsOpen) || schemaHeader.remarks),
        );
      }
      if (hasUnmapped || !hasFieldErrors) {
        toast.error("Check the packing fields and box weights");
      }
      return;
    }
    save(
      {
        fields: parsed.data,
        revision: initialDraft?.revision ?? null,
        reason: "",
      },
      async (body, reference) => {
        const written = await saveOperationEntry(
          "packing",
          body,
          initialDraft?.id ?? null,
          reference,
        );
        createdIdRef.current = written.id;
        return written;
      },
      () => {
        const savedId = createdIdRef.current;
        onSaved({ id: savedId, printStickers });
        rememberFormWeightUnit(companyId, "packing", unit);
        void invalidateOperations(companyId).catch(() => undefined);
        toast.success(initialDraft ? "Packing updated" : "Packing saved", {
          description: `${lotNo.trim() || "Packing entry"} · ${totals.totalBoxes} ${totals.totalBoxes === 1 ? "box" : "boxes"} · ${fmtKg(totals.totalNetKg)} kg net`,
        });
      },
    );
  };

  const sheetIndex = boxSheet
    ? boxSheet.key === null
      ? boxes.length
      : boxes.findIndex((row) => row.key === boxSheet.key)
    : -1;
  const boxSheetLocked = Boolean(boxSheet && isBoxLocked(boxSheet.draft));
  const selectedSourceName =
    stockOptions.find((item) => item.id === sourceBatchId)?.name ??
    (lotNo.trim() || "Saved stock source");
  const selectedColorName = colorId
    ? (colorOptions.find((option) => option.id === colorId)?.name ??
      (initialDraft?.colorLabel || "Selected shade"))
    : "Undyed / Raw";
  const stockDetailsSummary = [
    lotNo.trim() ? `Lot ${lotNo.trim()}` : "No lot",
    selectedColorName,
    denier || "No denier",
  ].join(" · ");

  const parties = useMasters((state) => state.parties);
  const addParty = useMasters((state) => state.addParty);
  const canCreateParty = canWork(user, "masters.manage");
  const customerOptions = useMemo<PickerOption[]>(
    () => partyOptionsForRole(parties, "customer"),
    [parties],
  );
  const packingFy = initialDraft?.financialYear || financialYearLabel(date);
  useEnterToNext(formRef);

  const sourceDetailFields = (
    <>
      <Field data-invalid={Boolean(headerErrors.lotNo) || undefined}>
        <FieldLabel htmlFor={lotId}>Lot number</FieldLabel>
        <Input
          id={lotId}
          value={lotNo}
          readOnly={hasLockedBoxes}
          data-readonly={hasLockedBoxes ? "" : undefined}
          enterKeyHint="next"
          maxLength={40}
          placeholder="e.g. KS-1048"
          className="tabular-nums"
          aria-invalid={Boolean(headerErrors.lotNo) || undefined}
          aria-describedby={headerErrors.lotNo ? `${lotId}-error` : undefined}
          onChange={(event) => {
            setLotNo(event.target.value);
            setDetailsEditedByHand(true);
            setHeaderErrors((current) => ({
              ...current,
              lotNo: undefined,
            }));
          }}
        />
        {headerErrors.lotNo && (
          <FieldError id={`${lotId}-error`}>{headerErrors.lotNo}</FieldError>
        )}
      </Field>
      {hasLockedBoxes ? (
        <Field>
          <FieldLabel htmlFor={colorDisplayId}>Color</FieldLabel>
          <output
            id={colorDisplayId}
            className="draft-derived-value"
            data-placeholder={!colorId ? "" : undefined}
          >
            <span>{selectedColorName}</span>
          </output>
        </Field>
      ) : (
        <PickerField
          label="Color"
          value={colorId}
          options={colorOptions}
          placeholder="Undyed / Raw"
          optional
          clearLabel="Undyed / Raw"
          onChange={(value) => {
            setColorId(value);
            setDetailsEditedByHand(true);
          }}
        />
      )}
      {hasLockedBoxes ? (
        <Field>
          <FieldLabel htmlFor={denierDisplayId}>Denier / quality</FieldLabel>
          <output
            id={denierDisplayId}
            className="draft-derived-value"
            data-placeholder={!denier ? "" : undefined}
          >
            <span>{denier || "Not specified"}</span>
          </output>
        </Field>
      ) : (
        <PickerField
          label="Denier / quality"
          value={denier}
          options={qualityOptions}
          placeholder="Choose denier"
          optional
          clearLabel="Not specified"
          onChange={(value) => {
            setDenier(value);
            setDetailsEditedByHand(true);
          }}
        />
      )}
    </>
  );

  return (
    <WorkPage
      id="packing-form"
      width="form"
      title={
        initialDraft
          ? initialDraft.lotNo
            ? `Edit packing ${initialDraft.lotNo}`
            : "Edit packing"
          : "New packing"
      }
      onBack={requestBack}
      backDisabled={locked}
    >
      {dialog}
      <form
        ref={formRef}
        id="packing-form-fields"
        className="work-page-form"
        noValidate
        inert={!canSave || locked}
        onSubmit={(event) => {
          if (event.target !== event.currentTarget) return;
          event.preventDefault();
          handleSubmit();
        }}
      >
        {hasLockedBoxes && (
          <ScreenNotice tone="info">
            One or more boxes from this packing entry are already used in a
            delivery challan or movement. Header details and used boxes stay
            locked; unused boxes can still be edited or added.
          </ScreenNotice>
        )}
        <div className="job-field-grid">
          <DateField
            label="Packing date"
            value={date}
            description={`Financial year ${packingFy || "—"}`}
            error={headerErrors.date}
            onInvalidChange={setInvalidDate}
            required
            onChange={(value) => {
              setDate(value);
              setHeaderErrors((current) => ({ ...current, date: undefined }));
            }}
          />
          {hasLockedBoxes ? (
            <Field>
              <FieldLabel htmlFor={sourceDisplayId}>Stock source</FieldLabel>
              <output id={sourceDisplayId} className="draft-derived-value">
                <span>{selectedSourceName}</span>
              </output>
            </Field>
          ) : (
            <PickerField
              label="Stock source"
              options={stockOptions}
              value={sourceBatchId}
              placeholder="Choose measured factory stock"
              required
              description={
                selectedStock
                  ? `${fmtKg(selectedStock.availableKg)} kg available`
                  : undefined
              }
              error={headerErrors.sourceBatchId}
              onChange={(id) => {
                const row = stockQuery.data?.stock.find(
                  (item) => item.id === id,
                );
                setSourceBatchId(id);
                // A batch picked without a tube tare by hand takes this
                // device's remembered one, so the batch default is never
                // silently the no-tare choice.
                if (!initialDraft && !tube.handPicked)
                  tube.apply(lastTubeTareId ?? NONE_TARE);
                setHeaderErrors((current) => ({
                  ...current,
                  sourceBatchId: undefined,
                  ...(row?.lotNo ? { lotNo: undefined } : {}),
                }));
                if (!row) {
                  setSourceSeed(null);
                  setDetailsEditedByHand(false);
                  return;
                }
                const nextLot = row.lotNo ?? "";
                const nextColor = row.colorId;
                const nextDenier = row.denier || null;
                setLotNo(nextLot);
                setDenier(nextDenier);
                setColorId(nextColor);
                setDetailsEditedByHand(false);
                setSourceSeed({
                  lotNo: nextLot,
                  colorId: nextColor,
                  denier: nextDenier,
                });
                const nextEmpty = !nextLot.trim() || !nextColor || !nextDenier;
                setDetailsOpen(nextEmpty);
                setWasAutoOpen(nextEmpty);
              }}
            />
          )}
          <PickerField
            label="Customer"
            value={customerId}
            options={customerOptions}
            placeholder="Choose customer"
            description="Sticker printing defaults to this customer."
            optional
            clearLabel="None"
            addLabel={canCreateParty ? "Add customer" : undefined}
            onAdd={
              canCreateParty
                ? (name) => addParty(name, "customer").then((party) => party.id)
                : undefined
            }
            onChange={setCustomerId}
          />
          <DisclosureGroup className="md:col-span-2">
            <DisclosureRow
              summary={
                // Before a pick these fields only wait for the stock source.
                sourceBatchId ? stockDetailsSummary : "Fills from stock source"
              }
              open={detailsOpen}
              onOpenChange={setDetailsOpen}
            >
              <div className="job-field-grid">{sourceDetailFields}</div>
            </DisclosureRow>
          </DisclosureGroup>
          <div className="draft-pair-grid md:col-span-2">
            <Field>
              <FieldLabel id={tubeLabelId}>Tube tare</FieldLabel>
              <Select
                items={tube.items}
                value={tube.id}
                disabled={hasLockedAutoTare}
                onValueChange={(value) => {
                  const next = value ?? NONE_TARE;
                  tube.pick(next);
                  rememberTubeTare(next === NONE_TARE ? null : next);
                }}
                sheetTitle="Tube tare"
              >
                <SelectTrigger aria-labelledby={tubeLabelId} layout="field">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {tube.items.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel id={boxLabelId}>Box tare</FieldLabel>
              <Select
                items={boxTare.items}
                value={boxTare.id}
                disabled={hasLockedAutoTare}
                onValueChange={(value) => {
                  const next = value ?? NONE_TARE;
                  boxTare.pick(next);
                  rememberBoxTare(next === NONE_TARE ? null : next);
                }}
                sheetTitle="Box tare"
              >
                <SelectTrigger aria-labelledby={boxLabelId} layout="field">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {boxTare.items.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
        </div>

        <div className="job-section">
          <div className="receipt-weights-head">
            <h2 className="job-detail-title">Boxes</h2>
            <SlidingChoiceGroup
              role="group"
              aria-label="Weight unit"
              className="receipt-unit-switch"
            >
              {(["kg", "g"] as const).map((option) => {
                const active = unit === option;
                return (
                  <Button
                    key={option}
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-pressed={active}
                    data-choice-item=""
                    onClick={() => switchUnit(option)}
                  >
                    <SlidingChoiceIndicator active={active} />
                    {option}
                  </Button>
                );
              })}
            </SlidingChoiceGroup>
          </div>
          {hasBoxValues && (
            <div
              className="draft-totals-bar"
              data-invalid={totals.hasNegativeNet ? "" : undefined}
              aria-live="polite"
              aria-label="Packing totals"
            >
              <div className="draft-total-cell">
                <span className="draft-total-label">Boxes</span>
                <span className="draft-total-value">
                  {fmtInt(totals.totalBoxes)}
                </span>
              </div>
              <div className="draft-total-cell">
                <span className="draft-total-label">Cones</span>
                <span className="draft-total-value">
                  {fmtInt(totals.totalCones)}
                </span>
              </div>
              <div className="draft-total-cell">
                <span className="draft-total-label">Gross</span>
                <span className="draft-total-value">
                  {fmtKg(totals.totalGrossKg)}{" "}
                  <span className="draft-total-unit">kg</span>
                </span>
              </div>
              <div className="draft-total-cell">
                <span className="draft-total-label">Tare</span>
                <span className="draft-total-value">
                  {fmtKg(totals.totalLessKg)}{" "}
                  <span className="draft-total-unit">kg</span>
                </span>
              </div>
              <div className="draft-total-cell" data-total="net">
                <span className="draft-total-label">Total net</span>
                <span
                  className="draft-total-value"
                  data-invalid={totals.hasNegativeNet ? "" : undefined}
                >
                  {fmtKg(totals.totalNetKg)}{" "}
                  <span className="draft-total-unit">kg</span>
                </span>
              </div>
              {totals.hasNegativeNet && (
                <p className="draft-totals-warning">
                  <TriangleAlert aria-hidden />A box has a net weight below
                  zero. Check its gross and tare weight.
                </p>
              )}
            </div>
          )}
          {boxesError && (
            <FieldError id={boxesErrorId}>{boxesError}</FieldError>
          )}

          {phone
            ? boxes.map((box, index) => {
                const locked = isBoxLocked(box);
                const boxTitle = box.boxNo.trim() || `Box ${index + 1}`;
                const metrics = computeBoxMetrics(box, tubeGrams, boxGrams);
                const firstError = Object.values(
                  boxErrors[box.key] ?? EMPTY_BOX_ERRORS,
                ).find(Boolean);
                const blank = !box.gross.trim() && !box.cones.trim();
                const statusBadges =
                  locked || box.isReject ? (
                    <span className="register-badges">
                      {locked && (
                        <Badge variant="secondary" className="status-badge">
                          Used in challan
                        </Badge>
                      )}
                      {box.isReject && (
                        <Badge variant="warning" className="status-badge">
                          Reject
                        </Badge>
                      )}
                    </span>
                  ) : undefined;
                return (
                  <RowSummaryCard
                    key={box.key}
                    title={boxTitle}
                    label={`Box ${index + 1}`}
                    status={statusBadges}
                    quantity={
                      metrics.netKg !== null
                        ? { value: fmtKg(metrics.netKg), unit: "kg net" }
                        : null
                    }
                    facts={
                      blank
                        ? []
                        : [
                            metrics.grossKg !== null &&
                              `Gross ${fmtKg(metrics.grossKg)} kg`,
                            metrics.lessKg !== null &&
                              `Tare ${fmtKg(metrics.lessKg)} kg`,
                            metrics.cones !== null && `${metrics.cones} cones`,
                            box.isReject && box.rejectNote.trim(),
                          ]
                    }
                    emptyText="Weight and cones not entered yet"
                    error={firstError}
                    editLabel={
                      locked ? `View ${boxTitle}` : `Edit box ${index + 1}`
                    }
                    onEdit={() =>
                      setBoxSheet({
                        key: box.key,
                        draft: box,
                        errors: boxErrors[box.key] ?? EMPTY_BOX_ERRORS,
                      })
                    }
                    removeLabel={`Remove box ${index + 1}`}
                    onRemove={
                      boxes.length > 1 && !locked
                        ? () => removeBox(box.key)
                        : undefined
                    }
                  />
                );
              })
            : boxes.map((box, index) => (
                <PackingBoxCard
                  key={box.key}
                  box={box}
                  index={index}
                  canRemove={boxes.length > 1}
                  locked={isBoxLocked(box)}
                  autoFocusGross={grossFocusKey === box.key}
                  tubeGrams={tubeGrams}
                  boxGrams={boxGrams}
                  errors={boxErrors[box.key] ?? EMPTY_BOX_ERRORS}
                  onPatch={patchBox}
                  onRemove={removeBox}
                />
              ))}

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            aria-invalid={boxesError ? true : undefined}
            aria-describedby={boxesError ? boxesErrorId : undefined}
            onClick={() => {
              const next = createBox(unit, boxes.at(-1)?.cones ?? "");
              if (phone) {
                setBoxSheet({ key: null, draft: next, errors: {} });
              } else {
                setBoxes((current) => [...current, next]);
                setBoxesError(null);
                setGrossFocusKey(next.key);
              }
            }}
          >
            <Plus aria-hidden />
            Add box
          </Button>
        </div>

        <DisclosureRow
          summary="Remarks"
          defaultOpen={Boolean(remarks)}
          openWhen={Boolean(headerErrors.remarks)}
        >
          <Field data-invalid={Boolean(headerErrors.remarks) || undefined}>
            <FieldLabel htmlFor={remarksId}>Remarks</FieldLabel>
            <Textarea
              id={remarksId}
              rows={2}
              maxLength={500}
              value={remarks}
              placeholder="Packing notes or dispatch markings"
              aria-invalid={Boolean(headerErrors.remarks) || undefined}
              aria-describedby={
                headerErrors.remarks ? `${remarksId}-error` : undefined
              }
              onChange={(event) => {
                setRemarks(event.target.value);
                setHeaderErrors((current) => ({
                  ...current,
                  remarks: undefined,
                }));
              }}
            />
            {headerErrors.remarks && (
              <FieldError id={`${remarksId}-error`}>
                {headerErrors.remarks}
              </FieldError>
            )}
          </Field>
        </DisclosureRow>

        {phone && (
          <RowSheetDialog
            open={boxSheet !== null}
            onOpenChange={(open) => {
              if (!open) setBoxSheet(null);
            }}
            title={
              boxSheet?.key == null
                ? "Add box"
                : boxSheetLocked
                  ? boxSheet.draft.boxNo.trim() || `Box ${sheetIndex + 1}`
                  : `Edit box ${sheetIndex + 1}`
            }
            submitLabel={
              boxSheetLocked
                ? "Done"
                : boxSheet?.key == null
                  ? "Add box"
                  : "Save changes"
            }
            onSubmit={commitBoxSheet}
          >
            {boxSheet && (
              <PackingBoxInputs
                box={boxSheet.draft}
                tubeGrams={tubeGrams}
                boxGrams={boxGrams}
                errors={boxSheet.errors}
                locked={boxSheetLocked}
                autoFocusGross={
                  boxSheet.key === null && grossFocusKey === boxSheet.draft.key
                }
                onChange={patchSheetDraft}
                compact
              />
            )}
            {boxSheet?.key === null && !boxSheetLocked && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={commitBoxAndNext}
              >
                <Plus aria-hidden />
                Add &amp; next
              </Button>
            )}
          </RowSheetDialog>
        )}
      </form>

      {recovery && <ScreenNotice tone="error">{recovery.message}</ScreenNotice>}
      <div className="work-page-actions">
        {canSave && <OperationSaveRecovery {...operationSave} />}
        {canSave && !recovery && (
          <>
            {canPrintStickers && (
              <Button
                type="button"
                variant="outline"
                disabled={locked}
                onClick={() => {
                  printStickersAfterSave.current = true;
                  formRef.current?.requestSubmit();
                }}
              >
                <Printer aria-hidden />
                Save &amp; print stickers
              </Button>
            )}
            <LoadingButton
              type="submit"
              form="packing-form-fields"
              loading={operationSave.busy === "write"}
              disabled={locked}
              onClick={() => {
                printStickersAfterSave.current = false;
              }}
            >
              {initialDraft ? "Save changes" : "Save packing"}
            </LoadingButton>
          </>
        )}
      </div>
    </WorkPage>
  );
}
