import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Plus, Printer, Trash, TriangleAlert } from "lucide-react";
import { financialYearLabel } from "@kataria-syntex/shared/print-format";
import { fmtKg } from "@kataria-syntex/shared/format";
import { formatOrderNumber } from "@kataria-syntex/shared/orders-core";
import type { OrderOption, OrderRecord } from "@kataria-syntex/shared/orders";
import {
  packingFieldsSchema,
  type TareItemSnapshot,
} from "@kataria-syntex/shared/packing-challan";
import {
  packingBoxTareBreakdown,
  type ReceiveStockChoice,
  type TareBreakdown,
} from "@kataria-syntex/shared/packing-challan-core";
import {
  formatKgInput,
  isTooPreciseWeight,
  weightPrecisionError,
} from "@kataria-syntex/shared/weight";
import { randomId } from "@kataria-syntex/app-core/id";
import {
  readOperationRecord,
  saveOperationEntry,
} from "@kataria-syntex/app-core/operation-registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { orderDetailQuery, orderOptionsQuery } from "@/lib/orders-queries";
import { invalidateOperations, useReceiveStock } from "@/lib/operation-queries";
import { colorPickerOptions, qualityPickerOptions } from "@/lib/master-options";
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
import { Field, FieldError, FieldLabel } from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { PickerField, type PickerOption } from "@/ui/components/ui/picker";
import {
  focusFirstInvalid,
  RowSheetDialog,
  RowSummaryCard,
} from "@/ui/components/ui/row-sheet";
import { Textarea } from "@/ui/components/ui/textarea";
import { UnitSuffixInput } from "@/ui/components/suffix-input";
import {
  TareBreakdownTrigger,
  TareHeaderStrip,
} from "@/ui/components/tare-controls";
import { WeightInput } from "@/ui/components/weight-input";
import { WorkPage } from "@/ui/components/work-page";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
import { cn } from "@/ui/lib/cn";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import "@/ui/styles/job-work.css";
import "@/ui/styles/draft-forms.css";
import { fmtCount, fmtInt } from "@kataria-syntex/shared/format";

type BoxErrors = {
  grossKg?: string;
  baseTareKg?: string;
  cones?: string;
  lessKg?: string;
  netKg?: string;
  rejectNote?: string;
};

/** A clean box shares one empty errors object, so its memoized card keeps the
    same props while the rest of the form is edited. */
const EMPTY_BOX_ERRORS: BoxErrors = {};

type BoxMetrics = {
  grossKg: number | null;
  cones: number | null;
  breakdown: TareBreakdown;
  lessKg: number;
  netKg: number | null;
  negativeNet: boolean;
};

/**
 * A new box, carrying the cones of the box before it: one batch usually packs
 * the same count again, and staff only change it when it differs.
 */
function createBox(cones = ""): PackingBoxDraft {
  return {
    key: randomId(),
    boxNo: "",
    grossKg: "",
    cones,
    baseTareKg: "",
    lessKg: null,
    isReject: false,
    rejectNote: "",
  };
}

/** A typed kilogram weight rounded to 3 decimals; null when blank or invalid. */
function parseDraftKg(raw: string): number | null {
  if (isTooPreciseWeight(raw)) return null;
  const value = parseNumberField(raw);
  return value === null || Number.isNaN(value) ? null : roundKg3(value);
}

function tareInputValue(box: PackingBoxDraft, breakdown: TareBreakdown) {
  if (box.lessKg !== null) return box.lessKg;
  return breakdown.mode === "formula" && breakdown.formulaLessKg > 0
    ? formatKgInput(breakdown.formulaLessKg)
    : "";
}

/**
 * Phone at mount, read once for the starting rows: a new entry on phone opens
 * with no placeholder card, only its Add button. Wide keeps one inline row so
 * the first weights land without an extra tap.
 */
function phoneAtMount(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(width < 768px)").matches
  );
}

function computeBoxMetrics(
  box: PackingBoxDraft,
  tareItems: readonly TareItemSnapshot[],
): BoxMetrics {
  const grossKg = parseDraftKg(box.grossKg);
  const rawCones = parseNumberField(box.cones);
  const cones =
    rawCones === null ||
    Number.isNaN(rawCones) ||
    !Number.isInteger(rawCones) ||
    rawCones < 0
      ? null
      : rawCones;
  const breakdown = packingBoxTareBreakdown(box, tareItems);
  const netKg = grossKg === null ? null : breakdown.netKg;
  return {
    grossKg,
    cones,
    breakdown,
    lessKg: breakdown.lessKg,
    netKg,
    negativeNet: grossKg !== null && netKg !== null && netKg < 0,
  };
}

/**
 * Live totals for draft boxes. A row counts only once its gross weight, cones
 * and net parse to valid numbers, so blank or half-typed text never adds NaN
 * or a negative net from a missing gross weight. Good boxes make up the packed
 * totals; reject boxes stay separate in-app information.
 */
function packingDraftTotals(
  boxes: readonly PackingBoxDraft[],
  tareItems: readonly TareItemSnapshot[],
) {
  let totalBoxes = 0;
  let totalCones = 0;
  let totalGrossKg = 0;
  let totalLessKg = 0;
  let totalNetKg = 0;
  let rejectBoxes = 0;
  let rejectNetKg = 0;
  let hasNegativeNet = false;
  for (const box of boxes) {
    const metrics = computeBoxMetrics(box, tareItems);
    if (metrics.negativeNet) hasNegativeNet = true;
    if (
      metrics.grossKg === null ||
      metrics.cones === null ||
      metrics.netKg === null
    ) {
      continue;
    }
    if (box.isReject) {
      rejectBoxes += 1;
      rejectNetKg += metrics.netKg;
      continue;
    }
    totalBoxes += 1;
    totalCones += metrics.cones;
    totalGrossKg += metrics.grossKg;
    totalLessKg += metrics.lessKg;
    totalNetKg += metrics.netKg;
  }
  return {
    totalBoxes,
    totalCones,
    totalGrossKg: roundKg3(totalGrossKg),
    totalLessKg: roundKg3(totalLessKg),
    totalNetKg: roundKg3(totalNetKg),
    rejectBoxes,
    rejectNetKg: roundKg3(rejectNetKg),
    hasNegativeNet,
  };
}

function validateBox(
  box: PackingBoxDraft,
  tareItems: readonly TareItemSnapshot[],
): BoxErrors {
  const issues: BoxErrors = {};
  const metrics = computeBoxMetrics(box, tareItems);
  if (isTooPreciseWeight(box.grossKg)) {
    issues.grossKg = weightPrecisionError();
  } else if (metrics.grossKg === null || metrics.grossKg <= 0) {
    issues.grossKg = "Enter a gross weight of at least 0.001 kg.";
  }
  const rawCones = parseNumberField(box.cones);
  if (
    rawCones === null ||
    Number.isNaN(rawCones) ||
    !Number.isInteger(rawCones) ||
    rawCones < 0
  ) {
    issues.cones = "Enter a whole number of cones.";
  }
  if (isTooPreciseWeight(box.baseTareKg)) {
    issues.baseTareKg = weightPrecisionError();
  } else {
    const baseTare = parseNumberField(box.baseTareKg);
    if (baseTare !== null && (Number.isNaN(baseTare) || baseTare < 0)) {
      issues.baseTareKg = "Enter zero or a valid base tare weight.";
    }
  }
  if (box.lessKg !== null) {
    if (isTooPreciseWeight(box.lessKg)) {
      issues.lessKg = weightPrecisionError();
    } else {
      const rawLess = parseNumberField(box.lessKg);
      if (rawLess !== null && (Number.isNaN(rawLess) || rawLess < 0)) {
        issues.lessKg = "Enter zero or a valid tare weight.";
      }
    }
  }
  if (
    metrics.grossKg !== null &&
    metrics.netKg !== null &&
    metrics.netKg <= 0
  ) {
    issues.netKg = "Net weight must be above zero. Check the gross and tare.";
  }
  return issues;
}

/** Keep Enter on the weighing sequence instead of the tare breakdown trigger. */
function focusPackingFieldOnEnter(
  event: KeyboardEvent<HTMLInputElement>,
  nextId: string,
) {
  if (
    event.key !== "Enter" ||
    event.nativeEvent.isComposing ||
    event.altKey ||
    event.shiftKey ||
    event.ctrlKey ||
    event.metaKey
  ) {
    return;
  }
  const next = document.getElementById(nextId);
  if (!(next instanceof HTMLInputElement) || next.disabled || next.readOnly) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  next.focus();
}

/** The phone row sheet's box fields; the wide entry table renders its own
    row cells in PackingBoxRow. */
function PackingBoxInputs({
  box,
  tareItems,
  errors,
  onChange,
  compact = false,
  locked = false,
  autoFocusGross = false,
}: {
  box: PackingBoxDraft;
  tareItems: readonly TareItemSnapshot[];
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
  const baseId = useId();
  const conesId = useId();
  const lessId = useId();
  const netId = useId();
  const netErrorId = useId();
  const rejectNoteId = useId();
  const metrics = computeBoxMetrics(box, tareItems);
  const breakdown = metrics.breakdown;
  const tareValue = tareInputValue(box, breakdown);
  // A net below zero is fixed in the weight staff can edit.
  const netProblem = Boolean(errors.netKg);
  const grossInvalid =
    Boolean(errors.grossKg) || (netProblem && box.lessKg === null);
  const baseInvalid = Boolean(errors.baseTareKg);
  const lessInvalid =
    Boolean(errors.lessKg) || (netProblem && box.lessKg !== null);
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
            placeholder="e.g. oil stain"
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
      <div className="draft-field-grid-3">
        <Field data-invalid={grossInvalid || undefined}>
          <FieldLabel htmlFor={grossId} required>
            Gross weight
          </FieldLabel>
          <WeightInput
            id={grossId}
            label="Gross weight"
            showUnit
            readOnly={locked}
            data-readonly={locked ? "" : undefined}
            required
            value={box.grossKg}
            aria-invalid={grossInvalid || undefined}
            aria-describedby={describe(
              Boolean(errors.grossKg) && `${grossId}-error`,
              netProblem && box.lessKg === null && netErrorId,
            )}
            onChange={(grossKg) => onChange({ grossKg })}
            onKeyDown={(event) => focusPackingFieldOnEnter(event, baseId)}
          />
          {errors.grossKg && (
            <FieldError id={`${grossId}-error`}>{errors.grossKg}</FieldError>
          )}
        </Field>
        <Field data-invalid={baseInvalid || undefined}>
          <FieldLabel htmlFor={baseId}>Base tare</FieldLabel>
          <UnitSuffixInput
            id={baseId}
            suffix="kg"
            inputMode="decimal"
            placeholder="0"
            readOnly={locked}
            data-readonly={locked ? "" : undefined}
            value={box.baseTareKg}
            aria-invalid={baseInvalid || undefined}
            aria-describedby={errors.baseTareKg ? `${baseId}-error` : undefined}
            onChange={(baseTareKg) => onChange({ baseTareKg })}
            onKeyDown={(event) => focusPackingFieldOnEnter(event, lessId)}
          />
          {errors.baseTareKg && (
            <FieldError id={`${baseId}-error`}>{errors.baseTareKg}</FieldError>
          )}
        </Field>
        <Field data-invalid={lessInvalid || undefined}>
          <FieldLabel htmlFor={lessId}>Tare weight</FieldLabel>
          <div className="tare-input-wrap">
            <UnitSuffixInput
              id={lessId}
              suffix="kg"
              inputMode="decimal"
              placeholder="0"
              readOnly={locked}
              data-readonly={locked ? "" : undefined}
              value={tareValue}
              aria-invalid={lessInvalid || undefined}
              aria-describedby={describe(
                Boolean(errors.lessKg) && `${lessId}-error`,
                netProblem && box.lessKg !== null && netErrorId,
              )}
              onChange={(lessKg) => onChange({ lessKg })}
              onKeyDown={(event) => focusPackingFieldOnEnter(event, conesId)}
            />
            <TareBreakdownTrigger
              breakdown={breakdown}
              label="Tare breakdown"
              onResetFormula={
                !locked &&
                breakdown.mode === "direct" &&
                breakdown.formulaLessKg > 0
                  ? () => onChange({ lessKg: null })
                  : undefined
              }
            />
          </div>
          {errors.lessKg && (
            <FieldError id={`${lessId}-error`}>{errors.lessKg}</FieldError>
          )}
        </Field>
      </div>

      <div className="draft-pair-grid">
        <Field data-invalid={netProblem || undefined}>
          <FieldLabel htmlFor={netId}>Net weight</FieldLabel>
          <output
            id={netId}
            className="draft-derived-value"
            data-invalid={metrics.negativeNet || netProblem ? "" : undefined}
            data-placeholder={metrics.netKg === null ? "" : undefined}
            aria-live="polite"
          >
            <span>{metrics.netKg === null ? "-" : fmtKg(metrics.netKg)}</span>
            <span className="draft-derived-unit">kg</span>
          </output>
          {errors.netKg && (
            <FieldError id={netErrorId}>{errors.netKg}</FieldError>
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

/**
 * One box as a row of the wide entry table, with the optional reject note
 * riding in a sub-row directly beneath it. Phone keeps the summary cards and
 * the row sheet instead.
 */
const PackingBoxRow = memo(function PackingBoxRow({
  box,
  index,
  canRemove,
  locked = false,
  autoFocusGross = false,
  tareItems,
  errors,
  onPatch,
  onRemove,
}: {
  box: PackingBoxDraft;
  index: number;
  canRemove: boolean;
  locked?: boolean;
  autoFocusGross?: boolean;
  tareItems: readonly TareItemSnapshot[];
  errors: BoxErrors;
  onPatch: (key: string, change: Partial<PackingBoxDraft>) => void;
  onRemove: (key: string) => void;
}) {
  const grossId = useId();
  const baseId = useId();
  const conesId = useId();
  const lessId = useId();
  const netId = useId();
  const netErrorId = useId();
  const rejectNoteId = useId();
  const metrics = computeBoxMetrics(box, tareItems);
  const breakdown = metrics.breakdown;
  const tareValue = tareInputValue(box, breakdown);
  // A net below zero is fixed in the weight staff can edit.
  const netProblem = Boolean(errors.netKg);
  const grossInvalid =
    Boolean(errors.grossKg) || (netProblem && box.lessKg === null);
  const baseInvalid = Boolean(errors.baseTareKg);
  const lessInvalid =
    Boolean(errors.lessKg) || (netProblem && box.lessKg !== null);
  const describe = (...ids: (string | false)[]) =>
    ids.filter(Boolean).join(" ") || undefined;
  const title = box.boxNo.trim() || `Box ${index + 1}`;
  const onChange = (change: Partial<PackingBoxDraft>) =>
    onPatch(box.key, change);

  // A freshly added box starts on its gross weight: it is the first thing the
  // scale reads. The key in the deps makes Add box focus again per box.
  useEffect(() => {
    if (!autoFocusGross) return;
    const field = document.getElementById(grossId);
    if (field instanceof HTMLInputElement) field.focus();
  }, [autoFocusGross, grossId, box.key]);

  return (
    <Fragment>
      <tr className="entry-row" aria-label={title}>
        <td>
          <div className="entry-row-index">
            <span>{box.boxNo.trim() || index + 1}</span>
            {locked && (
              <Badge variant="secondary" className="status-badge">
                Sent or used
              </Badge>
            )}
            {box.isReject && (
              <Badge variant="warning" className="status-badge">
                Reject
              </Badge>
            )}
          </div>
        </td>
        {/* The column headers name each field, so the cell labels stay
            available to screen readers without repeating the header text
            above every input. */}
        <td className="entry-cell-num [&_[data-slot=field-label]]:sr-only">
          <Field data-invalid={grossInvalid || undefined}>
            <FieldLabel htmlFor={grossId} required>
              Gross weight
            </FieldLabel>
            <WeightInput
              id={grossId}
              label="Gross weight"
              showUnit
              readOnly={locked}
              data-readonly={locked ? "" : undefined}
              required
              value={box.grossKg}
              aria-invalid={grossInvalid || undefined}
              aria-describedby={describe(
                Boolean(errors.grossKg) && `${grossId}-error`,
                netProblem && box.lessKg === null && netErrorId,
              )}
              onChange={(grossKg) => onChange({ grossKg })}
            />
            {errors.grossKg && (
              <FieldError id={`${grossId}-error`}>{errors.grossKg}</FieldError>
            )}
          </Field>
        </td>
        <td className="entry-cell-num [&_[data-slot=field-label]]:sr-only">
          <Field data-invalid={baseInvalid || undefined}>
            <FieldLabel htmlFor={baseId}>Base tare</FieldLabel>
            <UnitSuffixInput
              id={baseId}
              suffix="kg"
              inputMode="decimal"
              placeholder="0"
              readOnly={locked}
              data-readonly={locked ? "" : undefined}
              value={box.baseTareKg}
              aria-invalid={baseInvalid || undefined}
              aria-describedby={
                errors.baseTareKg ? `${baseId}-error` : undefined
              }
              onChange={(baseTareKg) => onChange({ baseTareKg })}
            />
            {errors.baseTareKg && (
              <FieldError id={`${baseId}-error`}>
                {errors.baseTareKg}
              </FieldError>
            )}
          </Field>
        </td>
        <td className="entry-cell-num [&_[data-slot=field-label]]:sr-only">
          <Field data-invalid={lessInvalid || undefined}>
            <FieldLabel htmlFor={lessId}>Tare weight</FieldLabel>
            <div className="tare-input-wrap">
              <UnitSuffixInput
                id={lessId}
                suffix="kg"
                inputMode="decimal"
                placeholder="0"
                readOnly={locked}
                data-readonly={locked ? "" : undefined}
                value={tareValue}
                aria-invalid={lessInvalid || undefined}
                aria-describedby={describe(
                  Boolean(errors.lessKg) && `${lessId}-error`,
                  netProblem && box.lessKg !== null && netErrorId,
                )}
                onChange={(lessKg) => onChange({ lessKg })}
              />
              <TareBreakdownTrigger
                breakdown={breakdown}
                label="Tare breakdown"
                onResetFormula={
                  !locked &&
                  breakdown.mode === "direct" &&
                  breakdown.formulaLessKg > 0
                    ? () => onChange({ lessKg: null })
                    : undefined
                }
              />
            </div>
            {errors.lessKg && (
              <FieldError id={`${lessId}-error`}>{errors.lessKg}</FieldError>
            )}
          </Field>
        </td>
        <td className="[&_[data-slot=field-label]]:sr-only">
          <Field data-invalid={netProblem || undefined}>
            <FieldLabel htmlFor={netId}>Net weight</FieldLabel>
            <output
              id={netId}
              className={cn(
                "entry-cell-derived gap-(--space-1)",
                metrics.netKg === null && "text-muted-foreground",
                (metrics.negativeNet || netProblem) && "text-destructive",
              )}
              data-invalid={metrics.negativeNet || netProblem ? "" : undefined}
              data-placeholder={metrics.netKg === null ? "" : undefined}
              aria-live="polite"
            >
              <span>{metrics.netKg === null ? "-" : fmtKg(metrics.netKg)}</span>
              <span className="draft-derived-unit">kg</span>
            </output>
            {errors.netKg && (
              <FieldError id={netErrorId}>{errors.netKg}</FieldError>
            )}
          </Field>
        </td>
        <td className="entry-cell-num [&_[data-slot=field-label]]:sr-only">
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
        </td>
        <td>
          <div className="entry-cell-check">
            <Checkbox
              checked={box.isReject}
              disabled={locked}
              aria-label="Mark as packing reject"
              onChange={(event) => onChange({ isReject: event.target.checked })}
            />
          </div>
        </td>
        <td className="entry-cell-actions">
          {canRemove && !locked && (
            <button
              type="button"
              className="entry-row-remove"
              aria-label={`Remove box ${index + 1}`}
              onClick={async (event) => {
                await animateRowRemoval(
                  event.currentTarget.closest<HTMLElement>(".entry-row"),
                );
                onRemove(box.key);
              }}
            >
              <Trash aria-hidden />
            </button>
          )}
        </td>
      </tr>
      {box.isReject && (
        <tr className="entry-row-sub">
          {/* A lone box cannot be removed, so the table drops its trailing
              actions column (data-actions="none") and the sub-row spans one
              column fewer to match. */}
          <td colSpan={canRemove ? 8 : 7}>
            <Field data-invalid={Boolean(errors.rejectNote) || undefined}>
              <FieldLabel htmlFor={rejectNoteId}>Reject note</FieldLabel>
              <Input
                id={rejectNoteId}
                value={box.rejectNote}
                readOnly={locked}
                data-readonly={locked ? "" : undefined}
                enterKeyHint="next"
                maxLength={160}
                placeholder="e.g. oil stain"
                aria-invalid={Boolean(errors.rejectNote) || undefined}
                aria-describedby={
                  errors.rejectNote ? `${rejectNoteId}-error` : undefined
                }
                onChange={(event) =>
                  onChange({ rejectNote: event.target.value })
                }
              />
              {errors.rejectNote && (
                <FieldError id={`${rejectNoteId}-error`}>
                  {errors.rejectNote}
                </FieldError>
              )}
            </Field>
          </td>
        </tr>
      )}
    </Fragment>
  );
});

type BoxSheetState = {
  key: string | null;
  draft: PackingBoxDraft;
  errors: BoxErrors;
};

export function PackingForm({
  companyId,
  initialDraft,
  lockedBoxIds = [],
  prefillOrderId = null,
  prefillReceiveId = null,
  onBack,
  onSaved,
}: {
  companyId: string;
  initialDraft: PackingDraft | null;
  lockedBoxIds?: readonly string[];
  /** Order a link opened this new entry with (`?orderId=`). */
  prefillOrderId?: string | null;
  /** Received job-work lot a link opened this new entry with (`?receiveId=`). */
  prefillReceiveId?: string | null;
  onBack: () => void;
  /**
   * Called once the save is confirmed. `printStickers` says staff asked for
   * the sticker popup with it; `id` is null only if the server gave none.
   */
  onSaved: (saved: { id: string | null; printStickers: boolean }) => void;
}) {
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const operationSave = useOperationSave("packing");
  const { save, locked, recovery } = operationSave;
  const qualities = useMasters((state) => state.qualities);

  const colorsQuery = useQuery({
    ...masterListQuery(account, "color"),
    enabled: Boolean(account),
  });
  const taresQuery = useQuery({
    ...masterListQuery(account, "tare_item"),
    enabled: Boolean(account),
  });

  const colorOptions = useMemo<PickerOption[]>(() => {
    const options = colorPickerOptions(colorsQuery.data?.records);
    if (
      initialDraft?.colorId &&
      !options.some((option) => option.id === initialDraft.colorId)
    ) {
      options.unshift({
        id: initialDraft.colorId,
        name: initialDraft.colorLabel || "Selected shade",
      });
    }
    return options;
  }, [colorsQuery.data, initialDraft?.colorId, initialDraft?.colorLabel]);

  const qualityOptions = useMemo<PickerOption[]>(
    () => qualityPickerOptions(qualities),
    [qualities],
  );

  const tareOptions = useMemo<TareItemSnapshot[]>(() => {
    const records = taresQuery.data?.records ?? [];
    const options: TareItemSnapshot[] = [];
    for (const record of records) {
      if (record.kind !== "tare_item") continue;
      options.push({
        id: record.id,
        label: record.name,
        weightKg: record.weightKg ?? 0,
        appliesTo: record.appliesTo,
      });
    }
    return options;
  }, [taresQuery.data]);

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
  // Capture a link's prefill once per form: the page clears it from the
  // address after mount so the next New packing starts clean.
  const [prefill] = useState(() => ({
    orderId: prefillOrderId,
    receiveId: prefillReceiveId,
  }));
  const [orderId, setOrderId] = useState<string | null>(
    initialDraft?.orderId ?? prefill.orderId,
  );
  const [orderNo, setOrderNo] = useState(initialDraft?.orderNo ?? "");
  const [receiveId, setReceiveId] = useState<string | null>(
    initialDraft?.sourceReceiveId ?? prefill.receiveId,
  );
  const [receiveNo, setReceiveNo] = useState(
    initialDraft?.sourceReceiveNo ?? "",
  );
  const [remarks, setRemarks] = useState(initialDraft?.remarks ?? "");
  const [tareItems, setTareItems] = useState<TareItemSnapshot[]>(
    () => initialDraft?.tareItems ?? [],
  );
  const [boxes, setBoxes] = useState<PackingBoxDraft[]>(() =>
    initialDraft?.boxes.length
      ? initialDraft.boxes
      : phoneAtMount()
        ? []
        : [createBox()],
  );
  const [headerErrors, setHeaderErrors] = useState<{
    date?: string;
    lotNo?: string;
    remarks?: string;
  }>({});
  const [boxErrors, setBoxErrors] = useState<Record<string, BoxErrors>>({});
  const [boxesError, setBoxesError] = useState<string | null>(null);
  const [boxSheet, setBoxSheet] = useState<BoxSheetState | null>(null);
  // The box whose gross weight takes the cursor after Add box or Add & next.
  const [grossFocusKey, setGrossFocusKey] = useState<string | null>(null);

  // The optional Order and Job Work Receive links read the same registers the
  // order and job-work pages do, so a link stays current with their records.
  const [orderSearch, setOrderSearch] = useState("");
  const orderSearchDebounced = useDebouncedValue(orderSearch);
  const ordersQuery = useInfiniteQuery({
    ...orderOptionsQuery(account, {
      companyId,
      q: orderSearchDebounced.trim() || undefined,
      sort: "date",
      direction: "desc",
    }),
    enabled: Boolean(account && companyId),
  });
  const orderRecords = useMemo(
    () => ordersQuery.data?.pages.flatMap((page) => page.orders) ?? [],
    [ordersQuery.data?.pages],
  );
  const selectedOrderQuery = useQuery({
    ...orderDetailQuery(account, companyId, orderId ?? ""),
    enabled: Boolean(account && companyId && orderId),
  });
  const [receiveSearch, setReceiveSearch] = useState("");
  const receiveSearchDebounced = useDebouncedValue(receiveSearch);
  const receiveStockQuery = useReceiveStock(companyId, receiveSearchDebounced);
  const receiveChoices = receiveStockQuery.data;
  // A deep-linked receive past the first stock page reads back by id, so its
  // lot, denier and shade still prefill.
  const receiveInChoices = Boolean(
    prefill.receiveId &&
    receiveChoices?.some((item) => item.id === prefill.receiveId),
  );
  const receiveByIdQuery = useQuery({
    queryKey: [
      "operations",
      account,
      companyId,
      "job_work_receive",
      prefill.receiveId ?? "",
    ],
    queryFn: ({ signal }) =>
      readOperationRecord(
        "job_work_receive",
        companyId,
        prefill.receiveId ?? "",
        signal,
      ),
    enabled: Boolean(
      account && companyId && prefill.receiveId && !receiveInChoices,
    ),
  });

  // A link can open this form already pointed at an order or received lot.
  // Its fills land before the discard baseline, so following the link never
  // reads as unsaved typing.
  const prefillPending = Boolean(
    !initialDraft && (prefill.orderId || prefill.receiveId),
  );
  const [prefillDone, setPrefillDone] = useState(!prefillPending);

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
  // Lot, shade and denier stay open at the top: they name the stock the
  // boxes carry, so they are read before the weights.
  const [detailsOpen, setDetailsOpen] = useState(true);

  const snapshot = useMemo(
    () => [
      date,
      lotNo,
      customerId,
      colorId,
      denier,
      orderId,
      receiveId,
      tareItems,
      remarks,
      boxes,
    ],
    [
      date,
      lotNo,
      customerId,
      colorId,
      denier,
      orderId,
      receiveId,
      tareItems,
      remarks,
      boxes,
    ],
  );
  // While a link's prefill is still arriving the baseline waits, so the
  // filled fields count as the opened state, not as typing.
  const [baseline, setBaseline] = useState<unknown[] | null>(
    prefillPending ? null : snapshot,
  );
  useEffect(() => {
    if (prefillDone && baseline === null) setBaseline(snapshot);
  }, [prefillDone, baseline, snapshot]);
  const { requestBack, dialog } = useDiscardGuard(
    baseline !== null && isSnapshotDirty(baseline, snapshot),
    onBack,
  );

  const phone = useFormFactor();
  const lotId = useId();
  const colorDisplayId = useId();
  const denierDisplayId = useId();
  const remarksId = useId();
  const boxesErrorId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  // The save keeps its own protocol; these only carry the confirmed record and
  // whether staff asked for the sticker popup with this save.
  const createdIdRef = useRef<string | null>(null);
  const printStickersAfterSave = useRef(false);

  const totals = useMemo(
    () => packingDraftTotals(boxes, tareItems),
    [boxes, tareItems],
  );
  const hasBoxValues = useMemo(
    () =>
      boxes.some((box) =>
        Boolean(
          box.grossKg.trim() ||
          box.baseTareKg.trim() ||
          box.lessKg?.trim() ||
          box.cones.trim() ||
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
        (box) =>
          !box.isReject && Boolean(box.grossKg.trim() || box.cones.trim()),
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

  const patchSheetDraft = useCallback(
    (change: Partial<PackingBoxDraft>) => {
      setBoxSheet((current) => {
        if (!current || isBoxLocked(current.draft)) return current;
        const cleared = { ...current.errors };
        if ("grossKg" in change) {
          cleared.grossKg = undefined;
          cleared.netKg = undefined;
        }
        if ("baseTareKg" in change) {
          cleared.baseTareKg = undefined;
          cleared.netKg = undefined;
        }
        if ("cones" in change) {
          cleared.cones = undefined;
          cleared.netKg = undefined;
        }
        if ("lessKg" in change) {
          cleared.lessKg = undefined;
          cleared.netKg = undefined;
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
    },
    [isBoxLocked],
  );

  const commitBoxSheet = () => {
    if (!boxSheet) return false;
    if (isBoxLocked(boxSheet.draft)) return true;
    const issues = validateBox(boxSheet.draft, tareItems);
    if (Object.values(issues).some(Boolean)) {
      setBoxSheet({ ...boxSheet, errors: issues });
      return false;
    }
    const { key, draft } = boxSheet;
    setBoxes((current) =>
      key === null
        ? [...current, draft]
        : current.map((row) => (row.key === key ? draft : row)),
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
    const next = createBox(cones);
    setGrossFocusKey(next.key);
    setBoxSheet({ key: null, draft: next, errors: {} });
  };

  const handleSubmit = () => {
    // Bind the print request to this submit: spend it now so a failed
    // validation (or a locked form) never leaves it armed for a later
    // plain Save.
    const printStickers = printStickersAfterSave.current;
    printStickersAfterSave.current = false;
    if (locked) return;
    const nextHeader: {
      date?: string;
      lotNo?: string;
      remarks?: string;
    } = {};
    if (invalidDate || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      nextHeader.date = "Choose a valid packing date.";
    }
    const nextBoxes: Record<string, BoxErrors> = {};
    for (const box of boxes) {
      const issues = validateBox(box, tareItems);
      if (Object.values(issues).some(Boolean)) nextBoxes[box.key] = issues;
    }
    const nextBoxesError = boxes.length === 0 ? "Add at least one box." : null;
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
      companyId,
      date,
      lotNo: lotNo.trim(),
      customerId,
      customerName,
      colorId,
      colorLabel,
      denier: denier ?? "",
      orderId,
      orderNo: orderId ? orderNo : "",
      sourceReceiveId: receiveId,
      sourceReceiveNo: receiveId ? receiveNo : "",
      tareItems,
      remarks: remarks.trim(),
      boxes: boxes.map((box) => ({
        ...box,
        grossKg: formatKgInput(parseDraftKg(box.grossKg) ?? 0),
        baseTareKg:
          box.baseTareKg.trim() === ""
            ? ""
            : formatKgInput(parseDraftKg(box.baseTareKg) ?? 0),
        lessKg:
          box.lessKg === null
            ? null
            : box.lessKg.trim() === ""
              ? ""
              : formatKgInput(parseDraftKg(box.lessKg) ?? 0),
      })),
    });
    if (!parsed.success) {
      const schemaHeader: typeof nextHeader = {};
      const schemaBoxes: Record<string, BoxErrors> = {};
      let schemaBoxesError: string | null = null;
      let hasUnmapped = false;

      for (const issue of parsed.error.issues) {
        const [root, index, field] = issue.path;
        if (root === "date") {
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
          if (field === "grossKg") {
            entry.grossKg ??=
              "Enter a valid gross weight (up to 3 decimal places).";
          } else if (field === "baseTareKg") {
            entry.baseTareKg ??=
              "Enter a valid base tare weight (up to 3 decimal places).";
          } else if (field === "cones") {
            entry.cones ??= "Enter a whole number of cones (up to 1,000,000).";
          } else if (field === "lessKg") {
            entry.lessKg ??=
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
  const selectedColorName = colorId
    ? (colorOptions.find((option) => option.id === colorId)?.name ??
      (initialDraft?.colorLabel || "Selected shade"))
    : "Undyed / Raw";

  const parties = useMasters((state) => state.parties);
  const addParty = useMasters((state) => state.addParty);
  const customerOptions = useMemo<PickerOption[]>(() => {
    const options = [...parties]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((party) => ({ id: party.id, name: party.name }));
    if (
      initialDraft?.customerId &&
      !options.some((option) => option.id === initialDraft.customerId)
    ) {
      options.unshift({
        id: initialDraft.customerId,
        name: initialDraft.customerName || "Customer",
      });
    }
    return options;
  }, [parties, initialDraft?.customerId, initialDraft?.customerName]);
  const orderOptions = useMemo<PickerOption[]>(() => {
    const options = orderRecords.map((order) => ({
      id: order.id,
      name: `${formatOrderNumber(order.number)} · ${order.partyName}`,
    }));
    const selected = selectedOrderQuery.data;
    if (selected && !options.some((option) => option.id === selected.id)) {
      options.unshift({
        id: selected.id,
        name: `${formatOrderNumber(selected.number)} · ${selected.partyName}`,
      });
    }
    if (orderId && !options.some((option) => option.id === orderId)) {
      options.unshift({ id: orderId, name: orderNo || "Linked order" });
    }
    return options;
  }, [orderRecords, selectedOrderQuery.data, orderId, orderNo]);
  const receiveOptions = useMemo<PickerOption[]>(() => {
    const options = (receiveChoices ?? []).map((item) => ({
      id: item.id,
      name: [
        item.receiveNo,
        item.lotNo || "No lot",
        item.denier,
        item.jobWorkerName,
      ]
        .filter(Boolean)
        .join(" · "),
    }));
    if (receiveId && !options.some((option) => option.id === receiveId)) {
      options.unshift({ id: receiveId, name: receiveNo || "Linked receive" });
    }
    return options;
  }, [receiveChoices, receiveId, receiveNo]);

  // A picked link fills only what is still blank, so it never overwrites a
  // value staff typed first.
  const applyOrderFields = useCallback((order: OrderRecord | OrderOption) => {
    const firstLine = "lines" in order ? order.lines[0] : order.firstLine;
    setCustomerId((current) => current ?? order.partyId);
    setDenier((current) => current ?? firstLine?.denier ?? null);
    setColorId((current) => current ?? firstLine?.colorId ?? null);
  }, []);
  const applyReceiveFields = useCallback(
    (item: ReceiveStockChoice | undefined) => {
      if (!item) return;
      setReceiveNo(item.receiveNo);
      setLotNo((current) => (current.trim() ? current : item.lotNo));
      setDenier((current) => current ?? (item.denier || null));
      setColorId((current) => current ?? item.colorId);
      setOrderId((current) => current ?? item.orderId);
      setOrderNo((current) => current || item.orderNo);
    },
    [],
  );
  const pickOrder = (id: string | null) => {
    setOrderId(id);
    if (!id) {
      setOrderNo("");
      return;
    }
    const order =
      orderRecords.find((item) => item.id === id) ??
      (selectedOrderQuery.data?.id === id
        ? selectedOrderQuery.data
        : undefined);
    if (!order) {
      setOrderNo("");
      return;
    }
    setOrderNo(formatOrderNumber(order.number));
    applyOrderFields(order);
  };
  const pickReceive = (id: string | null) => {
    setReceiveId(id);
    if (!id) {
      setReceiveNo("");
      return;
    }
    applyReceiveFields(receiveChoices?.find((item) => item.id === id));
  };

  useEffect(() => {
    if (prefillDone) return;
    const linkedOrderId = prefill.orderId;
    const linkedReceiveId = prefill.receiveId;
    const orderSettled =
      !linkedOrderId ||
      selectedOrderQuery.isSuccess ||
      selectedOrderQuery.isError;
    // A receive past the first stock page settles through its by-id read.
    const receiveSettled = !linkedReceiveId
      ? true
      : receiveInChoices
        ? receiveStockQuery.isSuccess || receiveStockQuery.isError
        : receiveByIdQuery.isSuccess || receiveByIdQuery.isError;
    if (!orderSettled || !receiveSettled) return;
    if (linkedOrderId && selectedOrderQuery.data) {
      const order = selectedOrderQuery.data;
      setOrderNo(formatOrderNumber(order.number));
      applyOrderFields(order);
    }
    if (linkedReceiveId) {
      const listed = receiveChoices?.find(
        (item) => item.id === linkedReceiveId,
      );
      if (listed) {
        applyReceiveFields(listed);
      } else {
        const record = receiveByIdQuery.data?.record;
        if (record) {
          const first = record.rows[0];
          applyReceiveFields({
            id: record.id,
            receiveNo: record.receiveNo,
            date: record.date,
            jobWorkerId: record.jobWorkerId,
            jobWorkerName: record.jobWorkerName,
            orderId: record.orderId,
            orderNo: record.orderNo,
            lotNo: first?.lotNo ?? "",
            denier: first?.denier ?? "",
            colorId: first?.colorId ?? null,
            colorLabel: first?.colorLabel ?? "",
            goodKg: record.totalGoodKg,
            packedKg: record.packedKg ?? 0,
            remainingKg: record.remainingToPackKg ?? record.totalGoodKg,
            cones: record.totalCones,
          });
        }
      }
    }
    setPrefillDone(true);
  }, [
    prefillDone,
    prefill,
    selectedOrderQuery.isSuccess,
    selectedOrderQuery.isError,
    selectedOrderQuery.data,
    receiveStockQuery.isSuccess,
    receiveStockQuery.isError,
    receiveChoices,
    receiveInChoices,
    receiveByIdQuery.isSuccess,
    receiveByIdQuery.isError,
    receiveByIdQuery.data,
    applyOrderFields,
    applyReceiveFields,
  ]);

  // A saved or deep-linked order keeps its number even when the order list has
  // not loaded it yet.
  useEffect(() => {
    const order = selectedOrderQuery.data;
    if (!order || order.id !== orderId || orderNo) return;
    setOrderNo(formatOrderNumber(order.number));
  }, [selectedOrderQuery.data, orderId, orderNo]);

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
          onChange={setColorId}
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
          onChange={setDenier}
        />
      )}
    </>
  );

  // Phone keeps the totals bar above the box cards; on wide it moves directly
  // under the entry table, ahead of the Add box action as before.
  const totalsBar = hasBoxValues ? (
    <div
      className="draft-totals-bar"
      data-invalid={totals.hasNegativeNet ? "" : undefined}
      aria-live="polite"
      aria-label="Packing totals"
    >
      <div className="draft-total-cell">
        <span className="draft-total-label">Boxes</span>
        <span className="draft-total-value">{fmtInt(totals.totalBoxes)}</span>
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
      <div className="draft-total-cell">
        <span className="draft-total-label">Cones</span>
        <span className="draft-total-value">{fmtInt(totals.totalCones)}</span>
      </div>
      <p className="draft-totals-note">
        <TriangleAlert aria-hidden />
        <span>
          {totals.rejectBoxes === 0 ? (
            "0 rejects. In-app only, not in packed totals."
          ) : (
            <>
              Reject: {fmtCount(totals.rejectBoxes, "box", "boxes")} (
              {fmtKg(totals.rejectNetKg)} kg). In-app only, not in packed
              totals.
            </>
          )}
        </span>
      </p>
      {totals.hasNegativeNet && (
        <p className="draft-totals-warning">
          <TriangleAlert aria-hidden />A box has a net weight below zero. Check
          its gross and tare weight.
        </p>
      )}
    </div>
  ) : null;

  const addBoxButton = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="self-start"
      aria-invalid={boxesError ? true : undefined}
      aria-describedby={boxesError ? boxesErrorId : undefined}
      onClick={() => {
        const next = createBox(boxes.at(-1)?.cones ?? "");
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
  );

  return (
    <WorkPage
      id="packing-form"
      width="standard"
      title={
        initialDraft
          ? initialDraft.lotNo
            ? `Edit packing ${initialDraft.lotNo}`
            : "Edit packing"
          : "New packing"
      }
      onBack={requestBack}
      backDisabled={locked}
      actions={
        <>
          <OperationSaveRecovery {...operationSave} />
          {!recovery && (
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
        </>
      }
    >
      {dialog}
      <form
        ref={formRef}
        id="packing-form-fields"
        className="work-page-form"
        noValidate
        inert={locked}
        onSubmit={(event) => {
          if (event.target !== event.currentTarget) return;
          event.preventDefault();
          handleSubmit();
        }}
      >
        {hasLockedBoxes && (
          <ScreenNotice tone="info">
            One or more boxes from this packing entry are already sent to a job
            worker or used on a challan. Header details and those boxes stay
            locked; unused boxes can still be edited or added.
          </ScreenNotice>
        )}
        <div className="job-field-grid">
          <DateField
            label="Packing date"
            value={date}
            description={`Financial year ${packingFy || "-"}`}
            error={headerErrors.date}
            onInvalidChange={setInvalidDate}
            required
            onChange={(value) => {
              setDate(value);
              setHeaderErrors((current) => ({ ...current, date: undefined }));
            }}
          />
          <PickerField
            label="Customer"
            value={customerId}
            options={customerOptions}
            placeholder="Choose customer"
            description="Sticker printing defaults to this customer."
            optional
            clearLabel="None"
            addLabel="Add customer"
            onAdd={(name) => addParty(name).then((party) => party.id)}
            onChange={setCustomerId}
          />
          <PickerField
            label="Order"
            value={orderId}
            options={orderOptions}
            placeholder="Choose order"
            description="Fills blank customer, denier and shade from the order."
            optional
            clearLabel="None"
            onChange={pickOrder}
            hasMore={Boolean(ordersQuery.hasNextPage)}
            loadingMore={ordersQuery.isFetchingNextPage}
            onLoadMore={() => void ordersQuery.fetchNextPage()}
            onSearchChange={setOrderSearch}
          />
          <PickerField
            label="Job work receive"
            value={receiveId}
            options={receiveOptions}
            placeholder="Choose received lot"
            description="Fills blank lot, denier and shade from the receive."
            optional
            clearLabel="None"
            onChange={pickReceive}
            onSearchChange={setReceiveSearch}
          />
          <DisclosureGroup className="md:col-span-2">
            <DisclosureRow
              summary="Lot, shade and denier"
              open={detailsOpen}
              onOpenChange={setDetailsOpen}
            >
              <div className="job-field-grid">{sourceDetailFields}</div>
            </DisclosureRow>
          </DisclosureGroup>
          <TareHeaderStrip
            options={tareOptions}
            selected={tareItems}
            onChangeItems={setTareItems}
            disabled={hasLockedBoxes}
          />
        </div>

        <div className="job-section">
          <h2 className="job-detail-title">Boxes</h2>
          {phone && totalsBar}
          {phone && boxesError && (
            <FieldError id={boxesErrorId}>{boxesError}</FieldError>
          )}

          {phone ? (
            boxes.map((box, index) => {
              const locked = isBoxLocked(box);
              const boxTitle = box.boxNo.trim() || `Box ${index + 1}`;
              const metrics = computeBoxMetrics(box, tareItems);
              const firstError = Object.values(
                boxErrors[box.key] ?? EMPTY_BOX_ERRORS,
              ).find(Boolean);
              const blank =
                !box.grossKg.trim() &&
                !box.baseTareKg.trim() &&
                !box.lessKg?.trim() &&
                !box.cones.trim();
              const statusBadges =
                locked || box.isReject ? (
                  <span className="register-badges">
                    {locked && (
                      <Badge variant="secondary" className="status-badge">
                        Sent or used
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
                          box.isReject &&
                            box.rejectNote.trim() &&
                            `Note: ${box.rejectNote.trim()}`,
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
                  onRemove={locked ? undefined : () => removeBox(box.key)}
                />
              );
            })
          ) : (
            <div className="entry-table-wrap">
              <table
                className="entry-table"
                aria-label="Boxes"
                data-actions={boxes.length > 1 ? undefined : "none"}
              >
                <thead>
                  <tr>
                    <th scope="col">#</th>
                    <th
                      scope="col"
                      className="entry-th-required entry-th-num entry-col-num"
                    >
                      Gross weight
                    </th>
                    <th scope="col" className="entry-th-num entry-col-num">
                      Base tare
                    </th>
                    <th scope="col" className="entry-th-num entry-col-num">
                      Tare weight
                    </th>
                    <th scope="col" className="entry-th-num">
                      Net weight
                    </th>
                    <th
                      scope="col"
                      className="entry-th-required entry-th-num entry-col-count"
                    >
                      Cones
                    </th>
                    <th scope="col">Reject</th>
                    <th scope="col" className="entry-th-actions">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {boxes.map((box, index) => (
                    <PackingBoxRow
                      key={box.key}
                      box={box}
                      index={index}
                      canRemove={boxes.length > 1}
                      locked={isBoxLocked(box)}
                      autoFocusGross={grossFocusKey === box.key}
                      tareItems={tareItems}
                      errors={boxErrors[box.key] ?? EMPTY_BOX_ERRORS}
                      onPatch={patchBox}
                      onRemove={removeBox}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {!phone && totalsBar}
          {!phone && boxesError && (
            <FieldError id={boxesErrorId}>{boxesError}</FieldError>
          )}

          {phone ? (
            addBoxButton
          ) : (
            <div className="entry-table-toolbar">{addBoxButton}</div>
          )}
        </div>

        <DisclosureRow
          summary="Remarks"
          defaultOpen={Boolean(remarks)}
          openWhen={Boolean(headerErrors.remarks)}
        >
          <Field data-invalid={Boolean(headerErrors.remarks) || undefined}>
            <FieldLabel htmlFor={remarksId} className="sr-only">
              Remarks
            </FieldLabel>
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
                tareItems={tareItems}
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
    </WorkPage>
  );
}
