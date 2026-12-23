import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Boxes, Plus, Printer, Trash, TriangleAlert } from "lucide-react";
import {
  CHALLAN_SERIES,
  JOB_WORK_SERIES,
  challanTareBreakdown,
  type ChallanTareBreakdown,
  type StockChoice,
} from "@kataria-syntex/shared/packing-challan-core";
import {
  challanDraftFieldsSchema,
  challanFieldsSchema,
  type ChallanDraftRecord,
  type TareItemSnapshot,
} from "@kataria-syntex/shared/packing-challan";
import { financialYearLabel } from "@kataria-syntex/shared/print-format";
import { fmtKg, foldSearch } from "@kataria-syntex/shared/format";
import { formatOrderNumber } from "@kataria-syntex/shared/orders-core";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import {
  formatKgInput,
  isTooPreciseWeight,
  weightPrecisionError,
} from "@kataria-syntex/shared/weight";
import { randomId } from "@kataria-syntex/app-core/id";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import {
  listChallanSeriesSettings,
  readNextChallanNumber,
  saveChallanDraft,
  saveOperationEntry,
} from "@kataria-syntex/app-core/operation-registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import {
  invalidateOperations,
  storeChallanDraft,
  useOperationRecord,
  useOperationStock,
} from "@/lib/operation-queries";
import { orderDetailQuery, orderOptionsQuery } from "@/lib/orders-queries";
import { colorPickerOptions, qualityPickerOptions } from "@/lib/master-options";
import { animateRowRemoval } from "@/ui/hooks/use-added-row-motion";
import { useEnterToNext } from "@/ui/hooks/use-enter-to-next";
import { useOperationSave } from "@/ui/hooks/use-operation-save";
import { OperationSaveRecovery } from "@/ui/components/operation-save-recovery";
import { ScreenNotice } from "@/ui/components/screen-notice";
import {
  TareBreakdownTrigger,
  TareHeaderStrip,
} from "@/ui/components/tare-controls";
import { registerAccountKey } from "@/lib/query";
import { masterListQuery } from "@/lib/register-queries";
import { useMasters } from "@/store/masters";
import {
  parseNumberField,
  roundKg3,
  type ChallanDraft,
  type ChallanItemDraft,
  type ChallanType,
} from "@/store/draft-workspaces";
import { toast } from "@/ui/components/toast";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import { LoadingButton } from "@/ui/components/loading-button";
import { Checkbox } from "@/ui/components/ui/checkbox";
import { DateField, todayIso } from "@/ui/components/ui/date-field";
import {
  Dialog,
  DialogContent,
  DialogDescription,
} from "@/ui/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { PickerField, type PickerOption } from "@/ui/components/ui/picker";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/ui/components/ui/popover";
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
import { SheetTopBar } from "@/ui/components/ui/sheet-top-bar";
import { Textarea } from "@/ui/components/ui/textarea";
import { UnitSuffixInput } from "@/ui/components/suffix-input";
import { WeightInput } from "@/ui/components/weight-input";
import { WorkPage } from "@/ui/components/work-page";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
import { useFormFactor, useWideLayout } from "@/ui/hooks/use-form-factor";
import "@/ui/styles/job-work.css";
import "@/ui/styles/draft-forms.css";
import { fmtInt } from "@kataria-syntex/shared/format";

const NONE_LOCATION = "__none__";
const SERIES_PATTERN = /^[A-Za-z0-9/-]{1,16}$/;
/** Retired return series that stays reserved for new records but remains
 *  editable on legacy records that already store it. */
const LEGACY_RETURN_SERIES = "RT1";
const RESERVED_SERIES_CODES = new Set<string>([
  CHALLAN_SERIES.delivery,
  JOB_WORK_SERIES.send,
  JOB_WORK_SERIES.receive,
  LEGACY_RETURN_SERIES,
  "BOX",
]);

export const CHALLAN_TYPE_ITEMS: {
  value: ChallanType;
  label: string;
  series: string;
}[] = [
  {
    value: "delivery",
    label: "Delivery challan (DC1)",
    series: CHALLAN_SERIES.delivery,
  },
  { value: "custom", label: "Custom challan", series: CHALLAN_SERIES.custom },
];

type RowErrors = {
  lotNo?: string;
  denier?: string;
  bags?: string;
  cones?: string;
  grossKg?: string;
  baseTareKg?: string;
  lessKg?: string;
  netKg?: string;
};

type RowMetrics = {
  bags: number;
  cones: number;
  grossKg: number | null;
  lessKg: number;
  netKg: number | null;
  negativeNet: boolean;
  breakdown: ChallanTareBreakdown;
};

/** Clean rows share one empty errors object and one empty batch set, so a
    keystroke never hands a memoized row card a fresh reference. */
const EMPTY_ROW_ERRORS: RowErrors = {};
const EMPTY_BATCH_IDS: ReadonlySet<string> = new Set<string>();

function createItemRow(): ChallanItemDraft {
  return {
    key: randomId(),
    sourceBatchId: null,
    boxNo: "",
    lotNo: "",
    denier: "",
    colorId: null,
    colorLabel: "",
    bags: "",
    cones: "",
    grossKg: "",
    baseTareKg: "",
    lessKg: null,
  };
}

/**
 * Phone at mount, read once for the starting rows: a new entry on phone opens
 * with no placeholder card, only its Add button. Wide keeps one inline row so
 * the first item lands without an extra tap.
 */
function phoneAtMount(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(width < 768px)").matches
  );
}

/** A typed weight in kg, or null when blank, unreadable or too precise. */
function typedKg(text: string): number | null {
  if (isTooPreciseWeight(text)) return null;
  const value = parseNumberField(text);
  return value === null || Number.isNaN(value) ? null : roundKg3(value);
}

function computeRowMetrics(
  row: ChallanItemDraft,
  tareItems: readonly TareItemSnapshot[],
): RowMetrics {
  const rawBags = parseNumberField(row.bags);
  const bags =
    rawBags !== null && Number.isInteger(rawBags) && rawBags >= 0 ? rawBags : 0;
  const rawCones = parseNumberField(row.cones);
  const cones =
    rawCones !== null && Number.isInteger(rawCones) && rawCones >= 0
      ? rawCones
      : 0;
  const grossKg = typedKg(row.grossKg);
  let lessKg: string | null = null;
  if (row.lessKg !== null) {
    if (!row.lessKg.trim()) {
      lessKg = "";
    } else {
      const typed = typedKg(row.lessKg);
      lessKg = typed === null ? "" : String(typed);
    }
  }
  const breakdown = challanTareBreakdown(
    {
      ...row,
      grossKg: grossKg === null ? "0" : String(grossKg),
      lessKg,
    },
    tareItems,
  );
  const netKg = grossKg !== null ? breakdown.netKg : null;
  return {
    bags,
    cones,
    grossKg,
    lessKg: breakdown.lessKg,
    netKg,
    negativeNet: netKg !== null && netKg < 0,
    breakdown,
  };
}

function validateChallanRow(
  row: ChallanItemDraft,
  tareItems: readonly TareItemSnapshot[],
): RowErrors {
  const issues: RowErrors = {};
  const metrics = computeRowMetrics(row, tareItems);
  // A row either sends one picked box, or carries its own lot or box number
  // and denier, so a loose lot can go out by weight.
  if (!row.sourceBatchId) {
    if (!row.lotNo.trim() && !row.boxNo.trim()) {
      issues.lotNo = "Enter a lot number or box number.";
    }
    if (!row.denier.trim()) {
      issues.denier = "Choose a denier or quality.";
    }
  }
  const rawBags = parseNumberField(row.bags);
  if (rawBags !== null && (!Number.isInteger(rawBags) || rawBags < 0)) {
    issues.bags = "Enter a whole number of bags.";
  }
  const rawCones = parseNumberField(row.cones);
  if (rawCones !== null && (!Number.isInteger(rawCones) || rawCones < 0)) {
    issues.cones = "Enter a whole number of cones.";
  }
  if (isTooPreciseWeight(row.grossKg)) {
    issues.grossKg = weightPrecisionError();
  } else if (metrics.grossKg === null || metrics.grossKg <= 0) {
    issues.grossKg = "Enter a gross weight of at least 0.001 kg.";
  }
  if (isTooPreciseWeight(row.baseTareKg)) {
    issues.baseTareKg = weightPrecisionError();
  } else {
    const rawBase = parseNumberField(row.baseTareKg);
    if (rawBase !== null && (Number.isNaN(rawBase) || rawBase < 0)) {
      issues.baseTareKg = "Enter zero or a valid base tare weight.";
    }
  }
  if (row.lessKg !== null) {
    if (isTooPreciseWeight(row.lessKg)) {
      issues.lessKg = weightPrecisionError();
    } else {
      const rawLess = parseNumberField(row.lessKg);
      if (rawLess !== null && (Number.isNaN(rawLess) || rawLess < 0)) {
        issues.lessKg = "Enter zero or a valid tare weight.";
      }
    }
  }
  if (metrics.netKg !== null && metrics.netKg <= 0) {
    issues.netKg = "Net weight must be above zero.";
  }
  return issues;
}

/** Shared challan row fields for both wide inline cards and phone RowSheetDialog. */
function ChallanRowInputs({
  row,
  stock,
  qualityOptions,
  colorOptions,
  errors,
  tareItems,
  onChange,
}: {
  row: ChallanItemDraft;
  stock?: StockChoice[];
  qualityOptions: PickerOption[];
  colorOptions: PickerOption[];
  errors: RowErrors;
  tareItems: readonly TareItemSnapshot[];
  onChange: (change: Partial<ChallanItemDraft>) => void;
}) {
  const boxNoId = useId();
  const lotNoId = useId();
  const denierId = useId();
  const colorId = useId();
  const bagsId = useId();
  const conesId = useId();
  const grossId = useId();
  const baseId = useId();
  const lessId = useId();
  const netId = useId();
  const netErrorId = useId();
  const metrics = computeRowMetrics(row, tareItems);
  const breakdown = metrics.breakdown;
  const tareValue =
    row.lessKg !== null
      ? row.lessKg
      : breakdown.mode === "formula" && breakdown.formulaLessKg > 0
        ? formatKgInput(breakdown.formulaLessKg)
        : "";
  const hasStock = Boolean(stock);
  // A picked packed box keeps its saved weights and ignores the header tare.
  const isPackedRow = Boolean(row.sourceBatchId);
  const selectedColorName = row.colorId
    ? (colorOptions.find((option) => option.id === row.colorId)?.name ??
      (row.colorLabel || "Selected shade"))
    : "Undyed / Raw";
  // A negative net is fixed in the less weight.
  const lessInvalid = Boolean(errors.lessKg) || Boolean(errors.netKg);
  const baseInvalid = Boolean(errors.baseTareKg);
  const lessDescribedBy =
    [errors.lessKg && `${lessId}-error`, errors.netKg && netErrorId]
      .filter(Boolean)
      .join(" ") || undefined;

  return (
    <div className="grid gap-(--space-grid)">
      {
        <div className="job-field-grid">
          {hasStock && row.sourceBatchId ? (
            <Field>
              <FieldLabel htmlFor={boxNoId}>Box number</FieldLabel>
              <output
                id={boxNoId}
                className="draft-derived-value"
                data-placeholder={!row.boxNo ? "" : undefined}
              >
                <span>
                  {row.boxNo || (row.sourceBatchId ? "Loose lot" : "-")}
                </span>
              </output>
            </Field>
          ) : (
            <Field>
              <FieldLabel htmlFor={boxNoId}>Box number</FieldLabel>
              <Input
                id={boxNoId}
                value={row.boxNo}
                enterKeyHint="next"
                maxLength={32}
                placeholder="Blank for loose lot"
                className="tabular-nums"
                onChange={(event) => onChange({ boxNo: event.target.value })}
              />
            </Field>
          )}
          {hasStock && row.sourceBatchId ? (
            <Field>
              <FieldLabel htmlFor={lotNoId}>Lot number</FieldLabel>
              <output
                id={lotNoId}
                className="draft-derived-value"
                data-placeholder={!row.lotNo ? "" : undefined}
              >
                <span>{row.lotNo || "-"}</span>
              </output>
            </Field>
          ) : (
            <Field data-invalid={Boolean(errors.lotNo) || undefined}>
              <FieldLabel htmlFor={lotNoId} required={!row.boxNo.trim()}>
                Lot number
              </FieldLabel>
              <Input
                id={lotNoId}
                value={row.lotNo}
                required={!row.boxNo.trim()}
                enterKeyHint="next"
                maxLength={60}
                placeholder="e.g. KS-1048"
                className="tabular-nums"
                aria-invalid={Boolean(errors.lotNo) || undefined}
                aria-describedby={errors.lotNo ? `${lotNoId}-error` : undefined}
                onChange={(event) => onChange({ lotNo: event.target.value })}
              />
              {errors.lotNo && (
                <FieldError id={`${lotNoId}-error`}>{errors.lotNo}</FieldError>
              )}
            </Field>
          )}
          {hasStock && row.sourceBatchId ? (
            <Field>
              <FieldLabel htmlFor={denierId}>Denier / quality</FieldLabel>
              <output
                id={denierId}
                className="draft-derived-value"
                data-placeholder={!row.denier ? "" : undefined}
              >
                <span>{row.denier || "Not specified"}</span>
              </output>
            </Field>
          ) : (
            <PickerField
              label="Denier / quality"
              value={row.denier || null}
              options={qualityOptions}
              placeholder="Choose denier"
              error={errors.denier}
              required
              onChange={(denier) => onChange({ denier: denier ?? "" })}
            />
          )}
          {hasStock && row.sourceBatchId ? (
            <Field>
              <FieldLabel htmlFor={colorId}>Color</FieldLabel>
              <output
                id={colorId}
                className="draft-derived-value"
                data-placeholder={
                  !row.colorId && !row.colorLabel ? "" : undefined
                }
              >
                <span>{selectedColorName}</span>
              </output>
            </Field>
          ) : (
            <PickerField
              label="Color"
              value={row.colorId}
              options={colorOptions}
              placeholder="Undyed / Raw"
              optional
              clearLabel="Undyed / Raw"
              onChange={(colorId) =>
                onChange({
                  colorId,
                  colorLabel: colorId
                    ? (colorOptions.find((option) => option.id === colorId)
                        ?.name ?? "")
                    : "",
                })
              }
            />
          )}
        </div>
      }

      <div className="draft-field-grid-3">
        <Field data-invalid={Boolean(errors.grossKg) || undefined}>
          <FieldLabel htmlFor={grossId} required>
            Gross weight
          </FieldLabel>
          <WeightInput
            id={grossId}
            label="Gross weight"
            showUnit
            readOnly={isPackedRow}
            data-readonly={isPackedRow ? "" : undefined}
            required
            value={row.grossKg}
            aria-invalid={Boolean(errors.grossKg) || undefined}
            aria-describedby={errors.grossKg ? `${grossId}-error` : undefined}
            onChange={(grossKg) => onChange({ grossKg })}
          />
          {errors.grossKg && (
            <FieldError id={`${grossId}-error`}>{errors.grossKg}</FieldError>
          )}
        </Field>
        {!isPackedRow && (
          <Field data-invalid={baseInvalid || undefined}>
            <FieldLabel htmlFor={baseId}>Base tare</FieldLabel>
            <UnitSuffixInput
              id={baseId}
              suffix="kg"
              inputMode="decimal"
              placeholder="0"
              value={row.baseTareKg}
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
        )}
        <Field data-invalid={lessInvalid || undefined}>
          <FieldLabel htmlFor={lessId}>Tare weight</FieldLabel>
          <div className="tare-input-wrap">
            <UnitSuffixInput
              id={lessId}
              suffix="kg"
              inputMode="decimal"
              placeholder="0"
              readOnly={isPackedRow}
              data-readonly={isPackedRow ? "" : undefined}
              value={tareValue}
              aria-invalid={lessInvalid || undefined}
              aria-describedby={lessDescribedBy}
              onChange={(lessKg) => onChange({ lessKg })}
            />
            <TareBreakdownTrigger
              breakdown={breakdown}
              label="Tare breakdown"
              onResetFormula={
                breakdown.mode === "direct" && breakdown.formulaLessKg > 0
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

      <div className="draft-field-grid-3">
        <Field data-invalid={Boolean(errors.netKg) || undefined}>
          <FieldLabel htmlFor={netId}>Net weight</FieldLabel>
          <output
            id={netId}
            className="draft-derived-value"
            data-invalid={metrics.negativeNet || errors.netKg ? "" : undefined}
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
        <Field data-invalid={Boolean(errors.bags) || undefined}>
          <FieldLabel htmlFor={bagsId}>Bags</FieldLabel>
          <UnitSuffixInput
            id={bagsId}
            suffix="bags"
            inputMode="numeric"
            value={row.bags}
            aria-invalid={Boolean(errors.bags) || undefined}
            aria-describedby={errors.bags ? `${bagsId}-error` : undefined}
            onChange={(bags) => onChange({ bags })}
          />
          {errors.bags && (
            <FieldError id={`${bagsId}-error`}>{errors.bags}</FieldError>
          )}
        </Field>
        <Field data-invalid={Boolean(errors.cones) || undefined}>
          <FieldLabel htmlFor={conesId}>Cones</FieldLabel>
          <UnitSuffixInput
            id={conesId}
            suffix="cones"
            inputMode="numeric"
            readOnly={isPackedRow}
            data-readonly={isPackedRow ? "" : undefined}
            value={row.cones}
            aria-invalid={Boolean(errors.cones) || undefined}
            aria-describedby={errors.cones ? `${conesId}-error` : undefined}
            onChange={(cones) => onChange({ cones })}
          />
          {errors.cones && (
            <FieldError id={`${conesId}-error`}>{errors.cones}</FieldError>
          )}
        </Field>
      </div>
    </div>
  );
}

const ChallanEntryRow = memo(function ChallanEntryRow({
  row,
  stock,
  index,
  canRemove,
  qualityOptions,
  colorOptions,
  errors,
  tareItems,
  onPatch,
  onRemove,
}: {
  row: ChallanItemDraft;
  stock?: StockChoice[];
  index: number;
  canRemove: boolean;
  qualityOptions: PickerOption[];
  colorOptions: PickerOption[];
  errors: RowErrors;
  tareItems: readonly TareItemSnapshot[];
  onPatch: (key: string, change: Partial<ChallanItemDraft>) => void;
  onRemove: (key: string) => void;
}) {
  const boxNoId = useId();
  const lotNoId = useId();
  const denierId = useId();
  const colorId = useId();
  const bagsId = useId();
  const conesId = useId();
  const grossId = useId();
  const baseId = useId();
  const lessId = useId();
  const netId = useId();
  const netErrorId = useId();
  const metrics = computeRowMetrics(row, tareItems);
  const breakdown = metrics.breakdown;
  const tareValue =
    row.lessKg !== null
      ? row.lessKg
      : breakdown.mode === "formula" && breakdown.formulaLessKg > 0
        ? formatKgInput(breakdown.formulaLessKg)
        : "";
  const hasStock = Boolean(stock);
  // A picked packed box keeps its saved weights and ignores the header tare.
  const isPackedRow = Boolean(row.sourceBatchId);
  const stockLinked = hasStock && Boolean(row.sourceBatchId);
  const selectedColorName = row.colorId
    ? (colorOptions.find((option) => option.id === row.colorId)?.name ??
      (row.colorLabel || "Selected shade"))
    : "Undyed / Raw";
  // A negative net is fixed in the less weight.
  const lessInvalid = Boolean(errors.lessKg) || Boolean(errors.netKg);
  const baseInvalid = Boolean(errors.baseTareKg);
  const lessDescribedBy =
    [errors.lessKg && `${lessId}-error`, errors.netKg && netErrorId]
      .filter(Boolean)
      .join(" ") || undefined;

  const itemLabel = `Item ${index + 1}`;
  const patch = (change: Partial<ChallanItemDraft>) => onPatch(row.key, change);

  return (
    <tr className="entry-row" aria-label={itemLabel}>
      <td>
        <div className="entry-row-index">
          {index + 1}
          {row.sourceBatchId && <Badge variant="secondary">Packed</Badge>}
        </div>
      </td>
      <td>
        {stockLinked ? (
          <div className="entry-cell-readonly" id={boxNoId}>
            {row.boxNo || (row.sourceBatchId ? "Loose lot" : "-")}
          </div>
        ) : (
          <Input
            id={boxNoId}
            aria-label={`Box number, ${itemLabel}`}
            value={row.boxNo}
            enterKeyHint="next"
            maxLength={32}
            placeholder="Optional"
            className="tabular-nums"
            onChange={(event) => patch({ boxNo: event.target.value })}
          />
        )}
      </td>
      <td>
        {stockLinked ? (
          <div className="entry-cell-readonly" id={lotNoId}>
            {row.lotNo || "-"}
          </div>
        ) : (
          <>
            <Input
              id={lotNoId}
              aria-label={`Lot number, ${itemLabel}`}
              value={row.lotNo}
              required={!row.boxNo.trim()}
              enterKeyHint="next"
              maxLength={60}
              placeholder="e.g. KS-1048"
              className="tabular-nums"
              aria-invalid={Boolean(errors.lotNo) || undefined}
              aria-describedby={errors.lotNo ? `${lotNoId}-error` : undefined}
              onChange={(event) => patch({ lotNo: event.target.value })}
            />
            {errors.lotNo && (
              <FieldError id={`${lotNoId}-error`}>{errors.lotNo}</FieldError>
            )}
          </>
        )}
      </td>
      <td>
        {stockLinked ? (
          <div className="entry-cell-readonly" id={denierId}>
            {row.denier || "Not specified"}
          </div>
        ) : (
          <PickerField
            label="Denier / quality"
            accessibleLabel={`Denier / quality, ${itemLabel}`}
            hideLabel
            value={row.denier || null}
            options={qualityOptions}
            placeholder="Choose"
            error={errors.denier}
            required
            onChange={(denier) => patch({ denier: denier ?? "" })}
          />
        )}
      </td>
      <td>
        {stockLinked ? (
          <div className="entry-cell-readonly" id={colorId}>
            {selectedColorName}
          </div>
        ) : (
          <PickerField
            label="Color"
            accessibleLabel={`Color, ${itemLabel}`}
            hideLabel
            value={row.colorId}
            options={colorOptions}
            placeholder="Undyed / Raw"
            optional
            clearLabel="Undyed / Raw"
            onChange={(colorId) =>
              patch({
                colorId,
                colorLabel: colorId
                  ? (colorOptions.find((option) => option.id === colorId)
                      ?.name ?? "")
                  : "",
              })
            }
          />
        )}
      </td>
      <td className="entry-cell-num">
        <WeightInput
          id={grossId}
          label="Gross weight"
          aria-label={`Gross weight, ${itemLabel}`}
          showUnit
          readOnly={isPackedRow}
          data-readonly={isPackedRow ? "" : undefined}
          required
          value={row.grossKg}
          aria-invalid={Boolean(errors.grossKg) || undefined}
          aria-describedby={errors.grossKg ? `${grossId}-error` : undefined}
          onChange={(grossKg) => patch({ grossKg })}
        />
        {errors.grossKg && (
          <FieldError id={`${grossId}-error`}>{errors.grossKg}</FieldError>
        )}
      </td>
      <td className="entry-cell-num">
        {isPackedRow ? (
          <div className="entry-cell-readonly">-</div>
        ) : (
          <>
            <UnitSuffixInput
              id={baseId}
              aria-label={`Base tare, ${itemLabel}`}
              suffix="kg"
              inputMode="decimal"
              placeholder="0"
              value={row.baseTareKg}
              aria-invalid={baseInvalid || undefined}
              aria-describedby={
                errors.baseTareKg ? `${baseId}-error` : undefined
              }
              onChange={(baseTareKg) => patch({ baseTareKg })}
            />
            {errors.baseTareKg && (
              <FieldError id={`${baseId}-error`}>
                {errors.baseTareKg}
              </FieldError>
            )}
          </>
        )}
      </td>
      <td className="entry-cell-num">
        <div className="tare-input-wrap">
          <UnitSuffixInput
            id={lessId}
            aria-label={`Tare weight, ${itemLabel}`}
            suffix="kg"
            inputMode="decimal"
            placeholder="0"
            readOnly={isPackedRow}
            data-readonly={isPackedRow ? "" : undefined}
            value={tareValue}
            aria-invalid={lessInvalid || undefined}
            aria-describedby={lessDescribedBy}
            onChange={(lessKg) => patch({ lessKg })}
          />
          <TareBreakdownTrigger
            breakdown={breakdown}
            label={`Tare breakdown, ${itemLabel}`}
            onResetFormula={
              breakdown.mode === "direct" && breakdown.formulaLessKg > 0
                ? () => patch({ lessKg: null })
                : undefined
            }
          />
        </div>
        {errors.lessKg && (
          <FieldError id={`${lessId}-error`}>{errors.lessKg}</FieldError>
        )}
      </td>
      <td>
        <div
          className="entry-cell-derived"
          id={netId}
          data-invalid={metrics.negativeNet || errors.netKg ? "" : undefined}
          data-placeholder={metrics.netKg === null ? "" : undefined}
          aria-live="polite"
        >
          <span>{metrics.netKg === null ? "-" : fmtKg(metrics.netKg)}</span>
          <span className="draft-derived-unit">kg</span>
        </div>
        {errors.netKg && (
          <FieldError id={netErrorId}>{errors.netKg}</FieldError>
        )}
      </td>
      <td className="entry-cell-num">
        <UnitSuffixInput
          id={bagsId}
          aria-label={`Bags, ${itemLabel}`}
          suffix="bags"
          inputMode="numeric"
          value={row.bags}
          aria-invalid={Boolean(errors.bags) || undefined}
          aria-describedby={errors.bags ? `${bagsId}-error` : undefined}
          onChange={(bags) => patch({ bags })}
        />
        {errors.bags && (
          <FieldError id={`${bagsId}-error`}>{errors.bags}</FieldError>
        )}
      </td>
      <td className="entry-cell-num">
        <UnitSuffixInput
          id={conesId}
          aria-label={`Cones, ${itemLabel}`}
          suffix="cones"
          inputMode="numeric"
          readOnly={isPackedRow}
          data-readonly={isPackedRow ? "" : undefined}
          value={row.cones}
          aria-invalid={Boolean(errors.cones) || undefined}
          aria-describedby={errors.cones ? `${conesId}-error` : undefined}
          onChange={(cones) => patch({ cones })}
        />
        {errors.cones && (
          <FieldError id={`${conesId}-error`}>{errors.cones}</FieldError>
        )}
      </td>
      <td className="entry-cell-actions">
        {canRemove && (
          <button
            type="button"
            className="entry-row-remove"
            aria-label={`Remove item ${index + 1}`}
            onClick={async (event) => {
              await animateRowRemoval(
                event.currentTarget.closest<HTMLElement>(".entry-row"),
              );
              onRemove(row.key);
            }}
          >
            <Trash aria-hidden />
          </button>
        )}
      </td>
    </tr>
  );
});

type RowSheetState = {
  key: string | null;
  draft: ChallanItemDraft;
  errors: RowErrors;
};

/** A row that sends one whole packed box, filled from its stock batch. */
function createPackedBoxRow(
  item: StockChoice,
  colorLabel: string,
): ChallanItemDraft {
  const box = item.box;
  return {
    ...createItemRow(),
    sourceBatchId: item.id,
    boxNo: box?.boxNo ?? "",
    lotNo: item.lotNo ?? "",
    denier: item.denier ?? "",
    colorId: item.colorId,
    colorLabel,
    cones: box ? String(box.cones) : "",
    grossKg: box ? formatKgInput(box.grossKg) : "",
    lessKg: box ? formatKgInput(box.lessKg) : "",
  };
}

/** True while a row still holds nothing staff typed or picked. */
function isBlankRow(row: ChallanItemDraft): boolean {
  return !(
    row.sourceBatchId ||
    row.boxNo.trim() ||
    row.lotNo.trim() ||
    row.denier.trim() ||
    row.colorId ||
    row.bags.trim() ||
    row.cones.trim() ||
    row.grossKg.trim() ||
    row.baseTareKg.trim() ||
    row.lessKg?.trim()
  );
}

/**
 * Picks several unused packed boxes at once, one checklist for the whole
 * challan. Wide places the launcher on the page's top action row beside Save
 * and opens a popover; phone keeps it beside Add item and opens the same
 * checklist as a bottom island.
 */
function PackedBoxPicker({
  boxes,
  colorNameById,
  onPick,
  disabled,
  wide,
}: {
  boxes: readonly StockChoice[];
  colorNameById: ReadonlyMap<string, string>;
  onPick: (ids: readonly string[]) => void;
  disabled?: boolean;
  /** Page action row: the trigger matches the header buttons. */
  wide?: boolean;
}) {
  const phone = useFormFactor();
  const [open, setOpen] = useState(false);
  const [checked, setChecked] = useState<readonly string[]>([]);
  const [search, setSearch] = useState("");
  const count = checked.length;
  const change = (next: boolean) => {
    if (!next) {
      setChecked([]);
      setSearch("");
    }
    setOpen(next);
  };
  const toggle = (id: string) =>
    setChecked((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id],
    );
  // Typing narrows the list locally; every loaded box stays pickable.
  const filteredBoxes = useMemo(() => {
    const needle = foldSearch(search.trim());
    if (!needle) return boxes;
    return boxes.filter((item) => {
      const box = item.box;
      if (!box) return false;
      return foldSearch(
        [
          box.boxNo,
          item.lotNo ?? "",
          item.denier ?? "",
          item.colorId ? (colorNameById.get(item.colorId) ?? "") : "",
        ].join(" "),
      ).includes(needle);
    });
  }, [boxes, search, colorNameById]);
  const confirm = () => {
    if (!checked.length) return;
    // Rows land in checklist order, not the order boxes were ticked in.
    onPick(
      boxes.filter((item) => checked.includes(item.id)).map((item) => item.id),
    );
    change(false);
  };
  const confirmLabel = count
    ? `Add ${count} ${count === 1 ? "box" : "boxes"}`
    : "Add boxes";
  const trigger = (
    <Button
      type="button"
      variant="outline"
      size={wide ? "default" : "sm"}
      disabled={disabled}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={phone ? () => setOpen(true) : undefined}
    >
      <Boxes aria-hidden />
      Pick packed boxes
    </Button>
  );
  const searchField = (
    <Input
      type="search"
      value={search}
      placeholder="Search box, lot or denier"
      aria-label="Search packed boxes"
      autoComplete="off"
      enterKeyHint="search"
      maxLength={160}
      onChange={(event) => setSearch(event.target.value)}
    />
  );
  const list = (
    <ul className="draft-pick-list">
      {filteredBoxes.map((item) => {
        const box = item.box;
        if (!box) return null;
        const facts = [
          item.lotNo || "No lot",
          item.denier,
          box.cones > 0 && `${box.cones} cones`,
          `${fmtKg(box.grossKg)} kg gross`,
          item.colorId
            ? (colorNameById.get(item.colorId) ?? "Selected shade")
            : "Undyed / Raw",
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <li key={item.id}>
            <label className="draft-pick-row">
              <Checkbox
                checked={checked.includes(item.id)}
                onChange={() => toggle(item.id)}
              />
              <span className="draft-pick-text">
                <span className="draft-pick-name">{box.boxNo}</span>
                <span className="draft-pick-facts">{facts}</span>
              </span>
            </label>
          </li>
        );
      })}
    </ul>
  );

  if (phone) {
    return (
      <>
        {trigger}
        <Dialog open={open} onOpenChange={change}>
          <DialogContent
            presentation="form"
            showCloseButton={false}
            className="row-sheet"
          >
            <SheetTopBar
              title="Pick packed boxes"
              back={{ label: "Cancel", onClick: () => change(false) }}
              action={{
                label: confirmLabel,
                onClick: confirm,
                disabled: count === 0,
              }}
            />
            <div className="row-sheet-body">
              <DialogDescription className="row-sheet-intro">
                Boxes already on this challan are not listed.
              </DialogDescription>
              <div className="row-sheet-fields ring-room">
                {searchField}
                {list}
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </>
    );
  }

  return (
    <Popover open={open} onOpenChange={change}>
      <PopoverTrigger render={trigger} />
      <PopoverContent
        align="start"
        collisionPadding={12}
        className="draft-pick-popover"
      >
        <PopoverTitle className="sr-only">Pick packed boxes</PopoverTitle>
        <p className="draft-pick-hint">
          Boxes already on this challan are not listed.
        </p>
        {searchField}
        {list}
        <div className="draft-pick-actions">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => change(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={count === 0}
            onClick={confirm}
          >
            {confirmLabel}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function ChallanForm({
  companyId,
  initialDraft,
  draft = null,
  prefillOrderId = null,
  prefillReceiveId = null,
  onBack,
  onSaved,
  onPrintSaved,
}: {
  companyId: string;
  initialDraft: ChallanDraft | null;
  /** Server-stored draft being edited or converted. */
  draft?: ChallanDraftRecord | null;
  /** Order a link opened this new challan with (`?orderId=`). */
  prefillOrderId?: string | null;
  /** Job-work receive whose available packed boxes a link opened this challan
   *  with (`?receiveId=`). */
  prefillReceiveId?: string | null;
  onBack: () => void;
  onSaved: () => void;
  /** Prints the challan a save just confirmed, by its saved id. */
  onPrintSaved?: (id: string) => void;
}) {
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const parties = useMasters((state) => state.parties);
  const addParty = useMasters((state) => state.addParty);
  const qualities = useMasters((state) => state.qualities);
  const operationSave = useOperationSave("challan");
  const { save, locked, recovery } = operationSave;
  const draftRecord = draft;
  const draftFields = draftRecord;
  const [reason, setReason] = useState("");
  const [draftSaving, setDraftSaving] = useState(false);
  const partyMastersQuery = useQuery({
    ...masterListQuery(account, "party"),
    enabled: Boolean(account),
  });
  const colorsQuery = useQuery({
    ...masterListQuery(account, "color"),
    enabled: Boolean(account),
  });
  const taresQuery = useQuery({
    ...masterListQuery(account, "tare_item"),
    enabled: Boolean(account),
  });

  const partyOptions = useMemo<PickerOption[]>(() => {
    const options = [...parties]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((item) => ({ id: item.id, name: item.name }));
    const savedPartyId = draftFields?.partyId ?? initialDraft?.partyId;
    const savedPartyName = draftFields?.partyName ?? initialDraft?.partyName;
    if (savedPartyId && !options.some((option) => option.id === savedPartyId)) {
      options.unshift({
        id: savedPartyId,
        name: savedPartyName || "Party",
      });
    }
    return options;
  }, [
    parties,
    draftFields?.partyId,
    draftFields?.partyName,
    initialDraft?.partyId,
    initialDraft?.partyName,
  ]);
  const qualityOptions = useMemo<PickerOption[]>(
    () => qualityPickerOptions(qualities),
    [qualities],
  );
  const colorOptions = useMemo<PickerOption[]>(() => {
    const options = colorPickerOptions(colorsQuery.data?.records);
    for (const row of draftFields?.rows ?? initialDraft?.rows ?? []) {
      if (
        row.colorId &&
        row.colorLabel &&
        !options.some((option) => option.id === row.colorId)
      ) {
        options.unshift({ id: row.colorId, name: row.colorLabel });
      }
    }
    return options;
  }, [colorsQuery.data, draftFields?.rows, initialDraft?.rows]);
  const colorNameById = useMemo(
    () => new Map(colorOptions.map((option) => [option.id, option.name])),
    [colorOptions],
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

  // Custom numbering series created in Challan settings surface here as
  // extra type choices. A safe fallback keeps the built-in three while the
  // settings load or if the request fails.
  const seriesToday = useMemo(() => todayIso(), []);
  const seriesSettingsQuery = useQuery({
    queryKey: [
      "operations",
      account,
      companyId,
      "challan",
      "series-settings",
      seriesToday,
    ],
    enabled: Boolean(account && companyId),
    queryFn: ({ signal }) =>
      listChallanSeriesSettings(companyId, seriesToday, signal),
    staleTime: 30_000,
  });
  const customSeriesSettings = useMemo(
    () =>
      (seriesSettingsQuery.data?.settings ?? []).filter(
        (setting) => setting.isCustom,
      ),
    [seriesSettingsQuery.data],
  );

  const [challanType, setChallanType] = useState<ChallanType>(
    draftFields
      ? draftFields.challanType === "custom"
        ? "custom"
        : "delivery"
      : (initialDraft?.challanType ?? "delivery"),
  );
  /** Set when staff picked a settings-defined series, or when editing a legacy
   *  record that keeps its stored series (such as RT1); null for the built-in
   *  types and the ad-hoc Custom challan option. */
  const [pickedSeries, setPickedSeries] = useState<string | null>(() => {
    if (draftFields) {
      const code = draftFields.seriesCode;
      return code && !RESERVED_SERIES_CODES.has(code) ? code : null;
    }
    if (!initialDraft) return null;
    const code = initialDraft.seriesCode;
    // A legacy RT1 record keeps its stored series on edit, matching the
    // server's previous-series exception. New records cannot pick it.
    if (code === LEGACY_RETURN_SERIES) return code;
    return code && !RESERVED_SERIES_CODES.has(code) ? code : null;
  });
  // Delivery challans can send packed boxes; Custom challans keep loose rows
  // only. Editing reads the stock against this challan, so its own boxes stay
  // visible to the rows that already send them.
  const stockQuery = useOperationStock(
    "challan",
    companyId,
    challanType !== "custom",
    initialDraft?.id,
  );
  const stock = stockQuery.data?.stock;
  const [customHeading, setCustomHeading] = useState(
    draftFields?.customHeading ?? initialDraft?.customHeading ?? "",
  );
  const [customSeries, setCustomSeries] = useState(
    draftFields
      ? draftFields.challanType === "custom"
        ? draftFields.seriesCode || "CH1"
        : "CH1"
      : initialDraft?.challanType === "custom"
        ? initialDraft.seriesCode
        : "CH1",
  );
  const [date, setDate] = useState(
    draftFields ? draftFields.date : (initialDraft?.date ?? todayIso()),
  );
  const [invalidDate, setInvalidDate] = useState(false);
  const [partyId, setPartyId] = useState<string | null>(
    draftFields?.partyId ?? initialDraft?.partyId ?? null,
  );
  const [deliveryLocationId, setDeliveryLocationId] = useState<string>(
    draftFields?.deliveryLocationId ??
      initialDraft?.deliveryLocationId ??
      NONE_LOCATION,
  );
  // Capture a link's prefill once per form: the page clears it from the
  // address after mount so the next New challan starts clean.
  const [prefill] = useState(() => ({
    orderId: prefillOrderId,
    receiveId: prefillReceiveId,
  }));
  const [orderId, setOrderId] = useState<string | null>(
    draftFields?.orderId ?? initialDraft?.orderId ?? prefill.orderId,
  );
  const [orderNo, setOrderNo] = useState(
    draftFields?.orderNo ?? initialDraft?.orderNo ?? "",
  );
  const [remarks, setRemarks] = useState(
    draftFields?.remarks ?? initialDraft?.remarks ?? "",
  );
  const [rows, setRows] = useState<ChallanItemDraft[]>(() => {
    if (draftFields) {
      if (!draftFields.rows.length)
        return phoneAtMount() ? [] : [createItemRow()];
      return draftFields.rows.map((row) => ({
        key: row.key || randomId(),
        sourceBatchId: row.sourceBatchId,
        boxNo: row.boxNo,
        lotNo: row.lotNo,
        denier: row.denier,
        colorId: row.colorId,
        colorLabel: row.colorLabel,
        bags: row.bags,
        cones: row.cones,
        grossKg: row.grossKg,
        baseTareKg: row.baseTareKg,
        lessKg: row.lessKg,
      }));
    }
    return initialDraft?.rows.length
      ? initialDraft.rows
      : phoneAtMount()
        ? []
        : [createItemRow()];
  });
  const [tareItems, setTareItems] = useState<TareItemSnapshot[]>(
    () => draftFields?.tareItems ?? initialDraft?.tareItems ?? [],
  );
  const [headerErrors, setHeaderErrors] = useState<{
    date?: string;
    partyId?: string;
    customHeading?: string;
    customSeries?: string;
    reason?: string;
  }>({});
  const [rowErrors, setRowErrors] = useState<Record<string, RowErrors>>({});
  const [rowsError, setRowsError] = useState<string | null>(null);
  const [rowSheet, setRowSheet] = useState<RowSheetState | null>(null);

  // A receive link reads its record by id, so boxes past the first stock page
  // still prefill.
  const receivePrefillQuery = useOperationRecord(
    "job_work_receive",
    companyId,
    prefill.receiveId ?? null,
  );
  const [orderSearch, setOrderSearch] = useState("");
  const orderSearchDebounced = useDebouncedValue(orderSearch);
  const ordersQuery = useInfiniteQuery({
    ...orderOptionsQuery(account, {
      companyId,
      q: orderSearchDebounced.trim() || undefined,
      sort: "date",
      direction: "desc",
    }),
    enabled: Boolean(account && companyId && challanType !== "custom"),
  });
  const orderRecords = useMemo(
    () => ordersQuery.data?.pages.flatMap((page) => page.orders) ?? [],
    [ordersQuery.data?.pages],
  );
  const orderDetail = useQuery({
    ...orderDetailQuery(account, companyId, orderId ?? ""),
    enabled: Boolean(account && companyId && orderId),
  });
  // A link can open this form already pointed at an order or job-work receive.
  // Its prefill lands before the discard baseline, so following a link never
  // reads as unsaved typing.
  const prefillActive = Boolean(
    !initialDraft && !draftRecord && (prefill.orderId || prefill.receiveId),
  );
  const [prefillDone, setPrefillDone] = useState(!prefillActive);

  const snapshot = useMemo(
    () => [
      challanType,
      pickedSeries,
      customHeading,
      customSeries,
      date,
      partyId,
      orderId,
      deliveryLocationId,
      remarks,
      tareItems,
      rows,
      reason,
    ],
    [
      challanType,
      pickedSeries,
      customHeading,
      customSeries,
      date,
      partyId,
      orderId,
      deliveryLocationId,
      remarks,
      tareItems,
      rows,
      reason,
    ],
  );
  // While a link's prefill is still arriving the baseline waits, so the
  // filled fields count as the opened state, not as typing.
  const [baseline, setBaseline] = useState<unknown[] | null>(
    prefillActive ? null : snapshot,
  );
  useEffect(() => {
    if (prefillDone && baseline === null) setBaseline(snapshot);
  }, [prefillDone, baseline, snapshot]);
  const { requestBack, dialog } = useDiscardGuard(
    baseline !== null && isSnapshotDirty(baseline, snapshot),
    onBack,
  );

  const phone = useFormFactor();
  const wide = useWideLayout();
  const typeLabelId = useId();
  const typeNoteId = `${typeLabelId}-note`;
  const rowsErrorId = useId();
  const headingId = useId();
  const seriesId = useId();
  const locationLabelId = useId();
  const remarksId = useId();
  const reasonId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  // The save keeps its own protocol; these two only remember what staff asked
  // for: the record the server confirmed and whether to print it afterwards.
  const createdIdRef = useRef<string | null>(null);
  const printAfterSave = useRef(false);

  const stockById = useMemo(
    () => new Map((stock ?? []).map((item) => [item.id, item])),
    [stock],
  );
  // Batches this challan already sends. A packed box cannot go twice, so a
  // primitive key freezes every sibling row's set unless a packed choice changes.
  const packedBatchKey = useMemo(() => {
    const entries: string[] = [];
    for (const item of rows) {
      if (!item.sourceBatchId) continue;
      const match = stockById.get(item.sourceBatchId);
      if (match?.box || item.boxNo.trim()) {
        entries.push(`${item.key}:${item.sourceBatchId}`);
      }
    }
    return entries.join("\n");
  }, [rows, stockById]);
  const packedBatchIds = useMemo<ReadonlySet<string>>(() => {
    if (!packedBatchKey) return EMPTY_BATCH_IDS;
    const used = new Set<string>();
    for (const entry of packedBatchKey.split("\n")) {
      const sep = entry.indexOf(":");
      if (sep >= 0) used.add(entry.slice(sep + 1));
    }
    return used;
  }, [packedBatchKey]);
  // Packed boxes this challan does not already send, ready to add in one go.
  // Custom challans never offer packed boxes.
  const unusedPackedBoxes = useMemo(
    () =>
      challanType === "custom"
        ? []
        : (stock ?? []).filter(
            (item) => item.box && !packedBatchIds.has(item.id),
          ),
    [stock, packedBatchIds, challanType],
  );

  const selectedPartyRecord = useMemo(
    () =>
      (partyMastersQuery.data?.records ?? []).find(
        (record) => record.kind === "party" && record.id === partyId,
      ),
    [partyMastersQuery.data, partyId],
  );
  const partyLocations = useMemo(() => {
    if (selectedPartyRecord?.kind === "party")
      return selectedPartyRecord.locations;
    const savedLocationId =
      draftFields?.deliveryLocationId ?? initialDraft?.deliveryLocationId;
    const savedLocationLabel =
      draftFields?.deliveryLocationLabel ?? initialDraft?.deliveryLocationLabel;
    const savedPartyId = draftFields?.partyId ?? initialDraft?.partyId;
    if (
      savedLocationId &&
      savedLocationLabel &&
      partyId === savedPartyId &&
      deliveryLocationId === savedLocationId
    ) {
      return [{ id: savedLocationId, address: savedLocationLabel }];
    }
    return [];
  }, [
    selectedPartyRecord,
    draftFields?.deliveryLocationId,
    draftFields?.deliveryLocationLabel,
    draftFields?.partyId,
    initialDraft,
    partyId,
    deliveryLocationId,
  ]);
  const locationSelectItems = useMemo(
    () => [
      { value: NONE_LOCATION, label: "Use party address" },
      ...partyLocations.map((location) => ({
        value: location.id,
        label: location.address,
      })),
    ],
    [partyLocations],
  );
  // While parties load, a reopened draft keeps its saved location; a location
  // missing from the party's list falls back to the party address.
  const activeLocationId =
    !partyMastersQuery.isSuccess ||
    partyLocations.some((loc) => loc.id === deliveryLocationId)
      ? deliveryLocationId
      : NONE_LOCATION;
  const selectedLocation =
    partyLocations.find((loc) => loc.id === activeLocationId) ?? null;
  const locationLabel =
    selectedLocation?.address ??
    (activeLocationId ===
    (draftFields?.deliveryLocationId ?? initialDraft?.deliveryLocationId)
      ? (draftFields?.deliveryLocationLabel ??
        initialDraft?.deliveryLocationLabel ??
        "")
      : "");

  const orderOptions = useMemo<PickerOption[]>(() => {
    const options = orderRecords.map((order) => ({
      id: order.id,
      name: `${formatOrderNumber(order.number)} · ${order.partyName}`,
    }));
    const selected = orderDetail.data;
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
  }, [orderRecords, orderDetail.data, orderId, orderNo]);

  const applyOrderFields = useCallback(
    (order: Pick<OrderRecord, "partyId">) => {
      setPartyId((current) => current ?? order.partyId);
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
      (orderDetail.data?.id === id ? orderDetail.data : undefined);
    if (!order) {
      setOrderNo("");
      return;
    }
    setOrderNo(formatOrderNumber(order.number));
    applyOrderFields(order);
  };

  // Custom challans are standalone: drop any Order link and packed-box rows,
  // keeping the loose weight rows staff typed.
  const clearCustomLinks = useCallback(() => {
    setOrderId(null);
    setOrderNo("");
    setRows((current) => {
      const loose = current.filter((row) => !row.sourceBatchId);
      if (loose.length === current.length) return current;
      return loose.length ? loose : [createItemRow()];
    });
    setRowSheet(null);
    setRowErrors({});
    setRowsError(null);
  }, []);

  // A deep-linked order fills its blanks once its detail arrives. Orders
  // already listed fill in pickOrder, so this only waits for a link.
  const linkedOrderRef = useRef<string | null>(null);
  useEffect(() => {
    const order = orderDetail.data;
    if (!order || order.id !== orderId || linkedOrderRef.current === order.id)
      return;
    linkedOrderRef.current = order.id;
    setOrderNo(formatOrderNumber(order.number));
    applyOrderFields(order);
  }, [orderDetail.data, orderId, applyOrderFields]);

  // A link can prefill the order or the packed boxes of one job-work
  // receive. It lands before the discard baseline, so it never reads as typing.
  useEffect(() => {
    if (prefillDone) return;
    const linkedOrderId = prefill.orderId;
    const linkedReceiveId = prefill.receiveId;
    const custom = challanType === "custom";
    const orderSettled =
      custom || !linkedOrderId || orderDetail.isSuccess || orderDetail.isError;
    const receiveSettled =
      custom ||
      !linkedReceiveId ||
      receivePrefillQuery.isSuccess ||
      receivePrefillQuery.isError;
    const stockSettled =
      custom || !linkedReceiveId || stockQuery.isSuccess || stockQuery.isError;
    if (!orderSettled || !receiveSettled || !stockSettled) return;
    const receive = custom ? undefined : receivePrefillQuery.data?.record;
    if (receive) {
      setOrderId((current) => current ?? receive.orderId);
      setOrderNo((current) => current || receive.orderNo);
      if (receive.orderId) linkedOrderRef.current = receive.orderId;
      // The receive's own packed boxes carry its id as their source record.
      const picked = (stockQuery.data?.stock ?? []).flatMap((item) => {
        if (!item.box || item.sourceRecordId !== linkedReceiveId) return [];
        return [
          createPackedBoxRow(
            item,
            item.colorId ? (colorNameById.get(item.colorId) ?? "") : "",
          ),
        ];
      });
      if (picked.length) {
        setRows((current) => {
          const blankKey =
            current.length === 1 && current[0] && isBlankRow(current[0])
              ? current[0].key
              : null;
          return [
            ...(blankKey
              ? current.filter((row) => row.key !== blankKey)
              : current),
            ...picked,
          ];
        });
      }
    }
    setPrefillDone(true);
  }, [
    prefillDone,
    prefill,
    challanType,
    orderDetail.isSuccess,
    orderDetail.isError,
    receivePrefillQuery.isSuccess,
    receivePrefillQuery.isError,
    receivePrefillQuery.data,
    stockQuery.isSuccess,
    stockQuery.isError,
    stockQuery.data,
    colorNameById,
  ]);

  /** Built-in types plus every custom numbering series from Challan
   *  settings. A settings series uses a `series:CODE` value so it never
   *  collides with a built-in ChallanType. */
  const typeItems = useMemo<
    { value: string; label: string; series: string }[]
  >(() => {
    const items: { value: string; label: string; series: string }[] = [
      ...CHALLAN_TYPE_ITEMS,
    ];
    for (const setting of customSeriesSettings) {
      items.push({
        value: `series:${setting.series}`,
        label: `${setting.label} (${setting.series})`,
        series: setting.series,
      });
    }
    return items;
  }, [customSeriesSettings]);

  const typeSelectValue =
    pickedSeries &&
    customSeriesSettings.some((setting) => setting.series === pickedSeries)
      ? `series:${pickedSeries}`
      : challanType;

  const seriesCode =
    pickedSeries ??
    (challanType === "custom"
      ? customSeries.trim().toUpperCase() || "CH1"
      : (CHALLAN_TYPE_ITEMS.find((item) => item.value === challanType)
          ?.series ?? "DC1"));
  const numberQuery = useQuery({
    queryKey: [
      "operations",
      account,
      companyId,
      "challan",
      "next-number",
      seriesCode,
      date,
    ],
    enabled: !initialDraft && !draftRecord && SERIES_PATTERN.test(seriesCode),
    queryFn: ({ signal }) =>
      readNextChallanNumber(companyId, seriesCode, date, signal),
  });
  const challanNoPreview =
    initialDraft?.challanNo ??
    (draftRecord ? "Assigned when saved" : numberQuery.data?.number) ??
    "Assigned when saved";
  const financialYear =
    initialDraft?.financialYear ||
    (date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? financialYearLabel(date) : "");

  const totals = useMemo(() => {
    let totalBags = 0;
    let totalCones = 0;
    let totalGrossKg = 0;
    let totalLessKg = 0;
    let totalNetKg = 0;
    let hasNegativeNet = false;
    for (const row of rows) {
      const m = computeRowMetrics(row, tareItems);
      totalBags += m.bags;
      totalCones += m.cones;
      if (m.grossKg === null) continue;
      totalGrossKg += m.grossKg;
      totalLessKg += m.lessKg;
      totalNetKg += m.netKg ?? 0;
      if (m.negativeNet) hasNegativeNet = true;
    }
    return {
      totalRows: rows.length,
      totalBags,
      totalCones,
      totalGrossKg: roundKg3(totalGrossKg),
      totalLessKg: roundKg3(totalLessKg),
      totalNetKg: roundKg3(totalNetKg),
      hasNegativeNet,
    };
  }, [rows, tareItems]);
  const hasRowValues = useMemo(
    () =>
      rows.some((row) =>
        Boolean(
          row.sourceBatchId ||
          row.boxNo.trim() ||
          row.lotNo.trim() ||
          row.denier.trim() ||
          row.colorId ||
          row.bags.trim() ||
          row.cones.trim() ||
          row.grossKg.trim() ||
          row.baseTareKg.trim() ||
          row.lessKg?.trim(),
        ),
      ),
    [rows],
  );

  const patchRow = useCallback(
    (key: string, change: Partial<ChallanItemDraft>) => {
      setRows((current) =>
        current.map((row) => (row.key === key ? { ...row, ...change } : row)),
      );
      setRowErrors((current) => {
        if (!current[key]) return current;
        const next = { ...current };
        delete next[key];
        return next;
      });
    },
    [],
  );

  const removeRow = useCallback((key: string) => {
    setRows((current) => current.filter((row) => row.key !== key));
    setRowErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }, []);

  const patchSheetDraft = useCallback((change: Partial<ChallanItemDraft>) => {
    setRowSheet((current) => {
      if (!current) return current;
      const cleared = { ...current.errors };
      if ("lotNo" in change || "boxNo" in change) cleared.lotNo = undefined;
      if ("denier" in change) cleared.denier = undefined;
      if ("bags" in change) cleared.bags = undefined;
      if ("cones" in change) cleared.cones = undefined;
      if ("grossKg" in change) {
        cleared.grossKg = undefined;
        cleared.netKg = undefined;
      }
      if ("baseTareKg" in change) {
        cleared.baseTareKg = undefined;
        cleared.netKg = undefined;
      }
      if ("lessKg" in change) {
        cleared.lessKg = undefined;
        cleared.netKg = undefined;
      }
      return {
        ...current,
        draft: { ...current.draft, ...change },
        errors: cleared,
      };
    });
  }, []);

  const commitRowSheet = () => {
    if (!rowSheet) return false;
    const issues = validateChallanRow(rowSheet.draft, tareItems);
    if (Object.values(issues).some(Boolean)) {
      setRowSheet({ ...rowSheet, errors: issues });
      return false;
    }
    const { key, draft } = rowSheet;
    setRows((current) =>
      key === null
        ? [...current, draft]
        : current.map((row) => (row.key === key ? draft : row)),
    );
    setRowsError(null);
    if (key !== null) {
      setRowErrors((current) => {
        if (!current[key]) return current;
        const next = { ...current };
        delete next[key];
        return next;
      });
    }
    return true;
  };

  /**
   * Add & next commits the row and leaves the island open on a fresh one, so
   * several items are typed without closing and reopening the island.
   */
  const commitRowAndNext = () => {
    if (!rowSheet) return;
    // A rejected draft keeps the island and its errors.
    if (!commitRowSheet()) return;
    setRowSheet({ key: null, draft: createItemRow(), errors: {} });
  };

  // Several packed boxes land as one whole-box row each. The challan's one
  // untouched starting row makes way for them instead of leaving a blank item.
  const addPackedBoxRows = (ids: readonly string[]) => {
    const picked: ChallanItemDraft[] = [];
    for (const id of ids) {
      const item = stockById.get(id);
      if (!item?.box) continue;
      picked.push(
        createPackedBoxRow(
          item,
          item.colorId ? (colorNameById.get(item.colorId) ?? "") : "",
        ),
      );
    }
    if (!picked.length) return;
    setRowsError(null);
    const blankKey =
      rows.length === 1 && rows[0] && isBlankRow(rows[0]) ? rows[0].key : null;
    setRows((current) => [
      ...(blankKey ? current.filter((row) => row.key !== blankKey) : current),
      ...picked,
    ]);
    if (blankKey) {
      setRowErrors((current) => {
        if (!current[blankKey]) return current;
        const next = { ...current };
        delete next[blankKey];
        return next;
      });
    }
  };

  const handleSaveDraft = () => {
    if (locked || draftSaving) return;
    const partyName =
      parties.find((item) => item.id === partyId)?.name ??
      draftFields?.partyName ??
      (initialDraft?.partyId === partyId ? initialDraft.partyName : "") ??
      "";
    const parsed = challanDraftFieldsSchema.safeParse({
      companyId,
      challanType,
      seriesCode,
      customHeading: customHeading.trim(),
      date,
      partyId,
      partyName,
      orderId: challanType === "custom" ? null : orderId,
      orderNo: challanType === "custom" ? "" : orderId ? orderNo : "",
      deliveryLocationId:
        activeLocationId === NONE_LOCATION ? null : activeLocationId,
      deliveryLocationLabel:
        activeLocationId === NONE_LOCATION ? "" : locationLabel,
      tareItems,
      remarks: remarks.trim(),
      rows: rows.map((row) => ({
        ...row,
        colorLabel: row.colorId
          ? (colorNameById.get(row.colorId) ?? row.colorLabel)
          : "",
      })),
    });
    if (!parsed.success) {
      toast.error("Could not save the draft", {
        description: "Check the field lengths and try again.",
      });
      return;
    }
    setDraftSaving(true);
    void saveChallanDraft(
      companyId,
      { fields: parsed.data, revision: draftRecord?.revision ?? null },
      draftRecord?.id ?? null,
    )
      .then((saved) => {
        storeChallanDraft(companyId, saved.draft);
        toast.success(draftRecord ? "Draft updated" : "Draft saved", {
          description: "Open it from Drafts in Challans.",
        });
        onSaved();
        void invalidateOperations(companyId).catch(() => undefined);
      })
      .catch((error: unknown) => {
        toast.error("Could not save the draft", {
          description: friendlyError(error),
        });
      })
      .finally(() => setDraftSaving(false));
  };

  const handleSubmit = () => {
    // Bind the print request to this submit: spend it now so a failed
    // validation (or a locked form) never leaves it armed for a later
    // plain Save.
    const print = printAfterSave.current;
    printAfterSave.current = false;
    if (locked || draftSaving) return;
    const nextHeader: {
      date?: string;
      partyId?: string;
      customHeading?: string;
      customSeries?: string;
      reason?: string;
    } = {};
    if (initialDraft && !reason.trim()) {
      nextHeader.reason = "Enter a reason for these changes.";
    }
    if (invalidDate || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      nextHeader.date = "Choose a valid challan date.";
    }
    if (!partyId) {
      nextHeader.partyId = "Choose a party.";
    }
    if (challanType === "custom") {
      if (!customHeading.trim()) {
        nextHeader.customHeading = "Enter a custom challan heading.";
      }
      // A settings-defined series code is already validated; only the ad-hoc
      // Custom challan option needs the pattern and reserved-code checks.
      if (!pickedSeries) {
        const normalizedSeries = customSeries.trim().toUpperCase();
        const legacyRt1 =
          normalizedSeries === LEGACY_RETURN_SERIES &&
          initialDraft?.seriesCode === LEGACY_RETURN_SERIES;
        if (!SERIES_PATTERN.test(normalizedSeries)) {
          nextHeader.customSeries =
            "Use 1 to 16 letters, digits, slash or hyphen.";
        } else if (RESERVED_SERIES_CODES.has(normalizedSeries) && !legacyRt1) {
          nextHeader.customSeries =
            "This series code is reserved. Choose a custom code.";
        }
      }
    }
    const nextRows: Record<string, RowErrors> = {};
    for (const row of rows) {
      const issues = validateChallanRow(row, tareItems);
      if (Object.values(issues).some(Boolean)) nextRows[row.key] = issues;
    }
    const nextRowsError = rows.length === 0 ? "Add at least one item." : null;
    setHeaderErrors(nextHeader);
    setRowErrors(nextRows);
    setRowsError(nextRowsError);
    if (
      Object.keys(nextHeader).length ||
      Object.keys(nextRows).length ||
      nextRowsError
    ) {
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }

    const partyName =
      parties.find((item) => item.id === partyId)?.name ??
      draftFields?.partyName ??
      (initialDraft?.partyId === partyId
        ? initialDraft.partyName
        : undefined) ??
      "Party";
    const parsed = challanFieldsSchema.safeParse({
      companyId,
      challanType,
      customHeading: challanType === "custom" ? customHeading.trim() : "",
      seriesCode,
      date,
      partyId,
      partyName,
      orderId: challanType === "custom" ? null : orderId,
      orderNo: challanType === "custom" ? "" : orderId ? orderNo : "",
      deliveryLocationId:
        activeLocationId === NONE_LOCATION ? null : activeLocationId,
      deliveryLocationLabel:
        activeLocationId === NONE_LOCATION ? "" : locationLabel,
      tareItems,
      remarks: remarks.trim(),
      rows: rows.map((row) => ({
        ...row,
        grossKg: formatKgInput(typedKg(row.grossKg) ?? 0),
        baseTareKg:
          row.baseTareKg.trim() === ""
            ? ""
            : formatKgInput(typedKg(row.baseTareKg) ?? 0),
        lessKg:
          row.lessKg === null
            ? null
            : row.lessKg.trim() === ""
              ? ""
              : formatKgInput(typedKg(row.lessKg) ?? 0),
        sourceBatchId: challanType === "custom" ? null : row.sourceBatchId,
        colorLabel: row.colorId
          ? (colorNameById.get(row.colorId) ?? row.colorLabel)
          : "",
      })),
    });
    if (!parsed.success) {
      toast.error("Check the challan series, stock and item weights");
      return;
    }
    save(
      {
        fields: parsed.data,
        revision: initialDraft?.revision ?? null,
        reason,
        ...(draftRecord ? { draftId: draftRecord.id } : {}),
      },
      async (body, reference) => {
        const written = await saveOperationEntry(
          "challan",
          body,
          initialDraft?.id ?? null,
          reference,
        );
        createdIdRef.current = written.id;
        return written;
      },
      () => {
        const savedId = createdIdRef.current;
        onSaved();
        void invalidateOperations(companyId).catch(() => undefined);
        toast.success(initialDraft ? "Challan updated" : "Challan saved", {
          description: `${partyName} · ${fmtKg(totals.totalNetKg)} kg net`,
          // Save & print already prints, so only plain Save offers Print.
          ...(savedId && onPrintSaved && !print
            ? {
                action: {
                  label: "Print",
                  onClick: () => onPrintSaved(savedId),
                },
              }
            : {}),
        });
        if (print && savedId) onPrintSaved?.(savedId);
      },
    );
  };

  useEnterToNext(formRef);

  return (
    <WorkPage
      id="challan-form"
      width="wide"
      title={
        initialDraft
          ? `Edit challan ${initialDraft.challanNo}`
          : draftRecord
            ? "Edit challan draft"
            : "New challan"
      }
      onBack={requestBack}
      backDisabled={locked || draftSaving}
      actionsClassName="form-page-actions"
      actions={
        <>
          <OperationSaveRecovery {...operationSave} />
          {!recovery && (
            <>
              {/* Wide leads with the packed-box launcher; phones keep it
                    beside Add item and the pinned bar holds saves only. */}
              {wide &&
                challanType !== "custom" &&
                unusedPackedBoxes.length > 0 && (
                  <PackedBoxPicker
                    boxes={unusedPackedBoxes}
                    colorNameById={colorNameById}
                    onPick={addPackedBoxRows}
                    disabled={locked}
                    wide
                  />
                )}
              {!initialDraft && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={locked || draftSaving}
                  onClick={handleSaveDraft}
                >
                  {draftSaving ? "Saving draft…" : "Save draft"}
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                disabled={locked || draftSaving}
                onClick={() => {
                  printAfterSave.current = true;
                  formRef.current?.requestSubmit();
                }}
              >
                <Printer aria-hidden />
                Save &amp; print
              </Button>
              <LoadingButton
                type="submit"
                form="challan-form-fields"
                loading={operationSave.busy === "write"}
                disabled={locked || draftSaving}
                onClick={() => {
                  printAfterSave.current = false;
                }}
              >
                {initialDraft ? "Save changes" : "Save challan"}
              </LoadingButton>
            </>
          )}
        </>
      }
    >
      {dialog}
      <form
        ref={formRef}
        id="challan-form-fields"
        className="work-page-form"
        noValidate
        inert={locked || draftSaving}
        onSubmit={(event) => {
          if (event.target !== event.currentTarget) return;
          event.preventDefault();
          handleSubmit();
        }}
      >
        <div className="receipt-details-grid">
          <DateField
            label="Challan date"
            value={date}
            error={headerErrors.date}
            onInvalidChange={setInvalidDate}
            required
            onChange={(value) => {
              setDate(value);
              setHeaderErrors((current) => ({ ...current, date: undefined }));
            }}
          />

          <Field>
            <FieldLabel id={typeLabelId}>Challan type</FieldLabel>
            <Select
              items={typeItems}
              value={typeSelectValue}
              disabled={Boolean(initialDraft)}
              onValueChange={(value) => {
                if (typeof value !== "string") return;
                if (value.startsWith("series:")) {
                  const code = value.slice("series:".length);
                  const setting = customSeriesSettings.find(
                    (row) => row.series === code,
                  );
                  if (!setting) return;
                  const nextType = setting.challanType ?? "custom";
                  setPickedSeries(code);
                  setChallanType(nextType);
                  setCustomSeries(code);
                  setCustomHeading(setting.label);
                  if (nextType === "custom") clearCustomLinks();
                } else if (value === "delivery" || value === "custom") {
                  setPickedSeries(null);
                  setChallanType(value);
                  if (value === "custom") clearCustomLinks();
                }
                setHeaderErrors((current) => ({
                  ...current,
                  customHeading: undefined,
                  customSeries: undefined,
                }));
              }}
              sheetTitle="Challan type"
            >
              <SelectTrigger
                aria-labelledby={typeLabelId}
                aria-describedby={typeNoteId}
                layout="field"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {typeItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldDescription id={typeNoteId} aria-live="polite">
              {initialDraft
                ? `${initialDraft.challanNo} · ${financialYear}`
                : draftRecord
                  ? `Draft · no number yet · ${financialYear}`
                  : numberQuery.data?.number
                    ? `Next: ${numberQuery.data.number} · ${financialYear}`
                    : `${challanNoPreview} · ${financialYear}`}
            </FieldDescription>
          </Field>

          <PickerField
            label="Party"
            value={partyId}
            options={partyOptions}
            placeholder="Choose party"
            error={headerErrors.partyId}
            required
            addLabel="Add party"
            onAdd={(name) => addParty(name).then((party) => party.id)}
            onChange={(id) => {
              setPartyId(id);
              setHeaderErrors((current) => ({
                ...current,
                partyId: undefined,
              }));
              if (id !== partyId) setDeliveryLocationId(NONE_LOCATION);
            }}
          />
          {challanType !== "custom" && (
            <PickerField
              label="Order"
              value={orderId}
              options={orderOptions}
              placeholder="Choose order"
              description="Fills a blank Party and links its order number."
              optional
              clearLabel="None"
              onChange={pickOrder}
              hasMore={Boolean(ordersQuery.hasNextPage)}
              loadingMore={ordersQuery.isFetchingNextPage}
              onLoadMore={() => void ordersQuery.fetchNextPage()}
              onSearchChange={setOrderSearch}
            />
          )}
        </div>

        {challanType === "custom" && (
          <div className="job-field-grid">
            <Field
              data-invalid={Boolean(headerErrors.customHeading) || undefined}
            >
              <FieldLabel htmlFor={headingId} required>
                Custom heading
              </FieldLabel>
              <Input
                id={headingId}
                value={customHeading}
                enterKeyHint="next"
                maxLength={80}
                required
                placeholder="e.g. Sample dispatch challan"
                aria-invalid={Boolean(headerErrors.customHeading) || undefined}
                aria-describedby={
                  headerErrors.customHeading ? `${headingId}-error` : undefined
                }
                onChange={(event) => {
                  setCustomHeading(event.target.value);
                  setHeaderErrors((current) => ({
                    ...current,
                    customHeading: undefined,
                  }));
                }}
              />
              {headerErrors.customHeading && (
                <FieldError id={`${headingId}-error`}>
                  {headerErrors.customHeading}
                </FieldError>
              )}
            </Field>
            <Field
              data-invalid={Boolean(headerErrors.customSeries) || undefined}
            >
              <FieldLabel htmlFor={seriesId} required>
                Series code
              </FieldLabel>
              <Input
                id={seriesId}
                value={pickedSeries ?? customSeries}
                readOnly={Boolean(initialDraft) || pickedSeries !== null}
                data-readonly={
                  initialDraft || pickedSeries !== null ? "" : undefined
                }
                required
                enterKeyHint="next"
                maxLength={16}
                placeholder="e.g. SMP/26"
                className="tabular-nums"
                aria-invalid={Boolean(headerErrors.customSeries) || undefined}
                aria-describedby={
                  headerErrors.customSeries ? `${seriesId}-error` : undefined
                }
                onChange={(event) => {
                  setCustomSeries(event.target.value.toUpperCase());
                  setHeaderErrors((current) => ({
                    ...current,
                    customSeries: undefined,
                  }));
                }}
              />
              {headerErrors.customSeries ? (
                <FieldError id={`${seriesId}-error`}>
                  {headerErrors.customSeries}
                </FieldError>
              ) : (
                <FieldDescription>
                  Up to 16 letters, digits, slash or hyphen.
                </FieldDescription>
              )}
            </Field>
          </div>
        )}

        {partyLocations.length > 0 && (
          <Field>
            <FieldLabel id={locationLabelId}>Delivery address</FieldLabel>
            <Select
              items={locationSelectItems}
              value={activeLocationId}
              onValueChange={(value) =>
                setDeliveryLocationId(value ?? NONE_LOCATION)
              }
              sheetTitle="Delivery address"
            >
              <SelectTrigger aria-labelledby={locationLabelId} layout="field">
                <SelectValue className="min-w-0 truncate" />
              </SelectTrigger>
              <SelectContent>
                {locationSelectItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}

        <div className="job-section">
          <h2 className="job-detail-title">Challan items</h2>
          <TareHeaderStrip
            options={tareOptions}
            selected={tareItems}
            onChangeItems={setTareItems}
            disabled={locked}
          />
          {hasRowValues && (
            <div
              className="draft-totals-bar"
              data-invalid={totals.hasNegativeNet ? "" : undefined}
              aria-live="polite"
              aria-label="Challan totals"
            >
              <div className="draft-total-cell">
                <span className="draft-total-label">Items</span>
                <span className="draft-total-value">
                  {fmtInt(totals.totalRows)}
                </span>
              </div>
              <div className="draft-total-cell">
                <span className="draft-total-label">Bags</span>
                <span className="draft-total-value">
                  {fmtInt(totals.totalBags)}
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
              <div className="draft-total-cell">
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
                  <TriangleAlert aria-hidden />
                  An item has more tare weight than gross weight. Check its
                  weights.
                </p>
              )}
            </div>
          )}

          {rowsError && <FieldError id={rowsErrorId}>{rowsError}</FieldError>}

          {phone ? (
            rows.map((row, index) => {
              const metrics = computeRowMetrics(row, tareItems);
              const firstError = Object.values(rowErrors[row.key] ?? {}).find(
                Boolean,
              );
              const colorText = row.colorId
                ? (colorNameById.get(row.colorId) ?? row.colorLabel)
                : "Undyed / Raw";
              // Picked packed boxes and loose rows both keep their saved
              // box, lot, denier and colour facts in the row itself.
              const blank =
                !row.boxNo.trim() &&
                !row.lotNo.trim() &&
                !row.denier &&
                !row.grossKg.trim();
              return (
                <RowSummaryCard
                  key={row.key}
                  title={`Item ${index + 1}`}
                  label={`Item ${index + 1}`}
                  quantity={
                    metrics.netKg !== null
                      ? { value: fmtKg(metrics.netKg), unit: "kg net" }
                      : null
                  }
                  facts={
                    blank
                      ? []
                      : [
                          row.boxNo.trim() && `Box ${row.boxNo.trim()}`,
                          row.lotNo.trim() && `Lot ${row.lotNo.trim()}`,
                          row.denier || "No denier",
                          colorText,
                          metrics.bags > 0 && `${metrics.bags} bags`,
                          metrics.cones > 0 && `${metrics.cones} cones`,
                        ]
                  }
                  emptyText="Lot, denier and weight not entered yet"
                  error={firstError}
                  editLabel={`Edit item ${index + 1}`}
                  onEdit={() =>
                    setRowSheet({
                      key: row.key,
                      draft: row,
                      errors: rowErrors[row.key] ?? EMPTY_ROW_ERRORS,
                    })
                  }
                  removeLabel={`Remove item ${index + 1}`}
                  onRemove={() => removeRow(row.key)}
                />
              );
            })
          ) : (
            <>
              <div className="entry-table-wrap">
                <table
                  className="entry-table challan-entry-table"
                  aria-label="Challan items"
                  data-actions={rows.length > 1 ? undefined : "none"}
                >
                  <thead>
                    <tr>
                      <th scope="col">#</th>
                      <th scope="col" className="entry-col-code">
                        Box #
                      </th>
                      <th scope="col" className="entry-col-code">
                        Lot #
                      </th>
                      <th
                        scope="col"
                        className="entry-th-required entry-col-picker"
                      >
                        Denier / quality
                      </th>
                      <th scope="col" className="entry-col-picker">
                        Color
                      </th>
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
                      <th scope="col" className="entry-th-num entry-col-count">
                        Bags
                      </th>
                      <th scope="col" className="entry-th-num entry-col-count">
                        Cones
                      </th>
                      <th scope="col" className="entry-th-actions">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, index) => (
                      <ChallanEntryRow
                        key={row.key}
                        row={row}
                        stock={stock}
                        index={index}
                        canRemove={rows.length > 1}
                        qualityOptions={qualityOptions}
                        colorOptions={colorOptions}
                        errors={rowErrors[row.key] ?? EMPTY_ROW_ERRORS}
                        tareItems={tareItems}
                        onPatch={patchRow}
                        onRemove={removeRow}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="entry-table-toolbar">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-invalid={rowsError ? true : undefined}
                  aria-describedby={rowsError ? rowsErrorId : undefined}
                  onClick={() => {
                    const next = createItemRow();
                    setRows((current) => [...current, next]);
                    setRowsError(null);
                  }}
                >
                  <Plus aria-hidden />
                  Add item
                </Button>
                {/* Phones keep the launcher beside Add item; wide shows it on
                    the page's top action row instead. */}
                {!wide &&
                  challanType !== "custom" &&
                  unusedPackedBoxes.length > 0 && (
                    <PackedBoxPicker
                      boxes={unusedPackedBoxes}
                      colorNameById={colorNameById}
                      onPick={addPackedBoxRows}
                    />
                  )}
              </div>
            </>
          )}

          {phone && (
            <div className="flex flex-wrap items-center gap-(--space-inline) self-start">
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-invalid={rowsError ? true : undefined}
                aria-describedby={rowsError ? rowsErrorId : undefined}
                onClick={() => {
                  const next = createItemRow();
                  setRowSheet({ key: null, draft: next, errors: {} });
                }}
              >
                <Plus aria-hidden />
                Add item
              </Button>
              {challanType !== "custom" && unusedPackedBoxes.length > 0 && (
                <PackedBoxPicker
                  boxes={unusedPackedBoxes}
                  colorNameById={colorNameById}
                  onPick={addPackedBoxRows}
                />
              )}
            </div>
          )}
        </div>

        <div className="job-section">
          <Field>
            <FieldLabel htmlFor={remarksId}>Remarks</FieldLabel>
            <Textarea
              id={remarksId}
              rows={2}
              maxLength={500}
              value={remarks}
              placeholder="Delivery instructions or notes"
              onChange={(event) => setRemarks(event.target.value)}
            />
          </Field>
          {initialDraft && (
            <Field data-invalid={Boolean(headerErrors.reason) || undefined}>
              <FieldLabel htmlFor={reasonId} required>
                Reason for changes
              </FieldLabel>
              <Input
                id={reasonId}
                value={reason}
                enterKeyHint="next"
                maxLength={1000}
                required
                placeholder="Explain what changed on this challan"
                aria-invalid={Boolean(headerErrors.reason) || undefined}
                aria-describedby={
                  headerErrors.reason ? `${reasonId}-error` : undefined
                }
                onChange={(event) => {
                  setReason(event.target.value);
                  setHeaderErrors((current) => ({
                    ...current,
                    reason: undefined,
                  }));
                }}
              />
              {headerErrors.reason && (
                <FieldError id={`${reasonId}-error`}>
                  {headerErrors.reason}
                </FieldError>
              )}
            </Field>
          )}
        </div>

        {phone && (
          <RowSheetDialog
            open={rowSheet !== null}
            onOpenChange={(open) => {
              if (!open) setRowSheet(null);
            }}
            title={
              rowSheet?.key == null
                ? "Add item"
                : `Edit item ${rows.findIndex((row) => row.key === rowSheet.key) + 1}`
            }
            submitLabel={rowSheet?.key == null ? "Add item" : "Save changes"}
            onSubmit={commitRowSheet}
          >
            {rowSheet && (
              <ChallanRowInputs
                row={rowSheet.draft}
                stock={stock}
                qualityOptions={qualityOptions}
                colorOptions={colorOptions}
                errors={rowSheet.errors}
                tareItems={tareItems}
                onChange={patchSheetDraft}
              />
            )}
            {rowSheet?.key === null && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={commitRowAndNext}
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
