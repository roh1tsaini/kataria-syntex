import { memo, useCallback, useId, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useScrollEdgeFade } from "@/ui/lib/scroll-edge-fades";
import { Boxes, Plus, Printer, Trash, TriangleAlert } from "lucide-react";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import {
  CHALLAN_SERIES,
  type StockChoice,
} from "@kataria-syntex/shared/packing-challan-core";
import { challanFieldsSchema } from "@kataria-syntex/shared/packing-challan";
import { financialYearLabel } from "@kataria-syntex/shared/print-format";
import { fmtKg } from "@kataria-syntex/shared/format";
import {
  isTooPreciseWeight,
  weightPrecisionError,
} from "@kataria-syntex/shared/grams";
import { randomId } from "@kataria-syntex/app-core/id";
import {
  readNextChallanNumber,
  saveOperationEntry,
} from "@kataria-syntex/app-core/operation-registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import {
  invalidateOperations,
  useOperationStock,
} from "@/lib/operation-queries";
import { colorPickerOptions, qualityPickerOptions } from "@/lib/master-options";
import { partyOptionsForRole } from "@/lib/party-options";
import { DisclosureRow } from "@/ui/components/disclosure-row";
import { animateRowRemoval } from "@/ui/hooks/use-added-row-motion";
import { useEnterToNext } from "@/ui/hooks/use-enter-to-next";
import { useOperationSave } from "@/ui/hooks/use-operation-save";
import { OperationSaveRecovery } from "@/ui/components/operation-save-recovery";
import { ScreenNotice } from "@/ui/components/screen-notice";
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
  weightTextFromKg,
} from "@/ui/lib/form-weight-unit";
import type { WeightUnit } from "@/ui/lib/weight-scan";
import "@/ui/styles/job-work.css";
import "@/ui/styles/draft-forms.css";
import { fmtInt } from "@kataria-syntex/shared/format";

const NONE_LOCATION = "__none__";
/** Use the chosen party's default delivery location once parties load. */
const DEFAULT_LOCATION = "__default__";
const SERIES_PATTERN = /^[A-Za-z0-9/-]{1,16}$/;
const RESERVED_SERIES_CODES = new Set<string>([
  CHALLAN_SERIES.delivery,
  CHALLAN_SERIES.job_send,
  CHALLAN_SERIES.return,
  "JW1",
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
  {
    value: "job_send",
    label: "Job-worker document (JWS1)",
    series: CHALLAN_SERIES.job_send,
  },
  {
    value: "return",
    label: "Return challan (RT1)",
    series: CHALLAN_SERIES.return,
  },
  { value: "custom", label: "Custom challan", series: CHALLAN_SERIES.custom },
];

type RowErrors = {
  lotNo?: string;
  denier?: string;
  bags?: string;
  cones?: string;
  grossKg?: string;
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
    lessKg: "",
  };
}

/** A typed weight in kg, or null when blank, unreadable or too precise. */
function typedKg(text: string, unit: WeightUnit): number | null {
  if (isTooPreciseWeight(text, unit)) return null;
  const value = parseNumberField(text);
  return value === null || Number.isNaN(value)
    ? null
    : roundKg3(unit === "g" ? value / 1000 : value);
}

function computeRowMetrics(
  row: ChallanItemDraft,
  unit: WeightUnit,
): RowMetrics {
  const rawBags = parseNumberField(row.bags);
  const bags =
    rawBags !== null && Number.isInteger(rawBags) && rawBags >= 0 ? rawBags : 0;
  const rawCones = parseNumberField(row.cones);
  const cones =
    rawCones !== null && Number.isInteger(rawCones) && rawCones >= 0
      ? rawCones
      : 0;
  const grossKg = typedKg(row.grossKg, unit);
  const lessKg = typedKg(row.lessKg, unit) ?? 0;
  const netKg = grossKg !== null ? roundKg3(grossKg - lessKg) : null;
  return {
    bags,
    cones,
    grossKg,
    lessKg,
    netKg,
    negativeNet: netKg !== null && netKg < 0,
  };
}

function validateChallanRow(
  row: ChallanItemDraft,
  delivery: boolean,
  unit: WeightUnit,
): RowErrors {
  const issues: RowErrors = {};
  const metrics = computeRowMetrics(row, unit);
  if (delivery && !row.sourceBatchId)
    issues.lotNo = "Choose stock for this row.";
  if (!delivery && !row.lotNo.trim() && !row.boxNo.trim()) {
    issues.lotNo = "Enter a lot number or box number.";
  }
  if (!delivery && !row.denier.trim()) {
    issues.denier = "Choose a denier or quality.";
  }
  const rawBags = parseNumberField(row.bags);
  if (rawBags !== null && (!Number.isInteger(rawBags) || rawBags < 0)) {
    issues.bags = "Enter a whole number of bags.";
  }
  const rawCones = parseNumberField(row.cones);
  if (rawCones !== null && (!Number.isInteger(rawCones) || rawCones < 0)) {
    issues.cones = "Enter a whole number of cones.";
  }
  if (metrics.grossKg === null || metrics.grossKg <= 0) {
    issues.grossKg = isTooPreciseWeight(row.grossKg, unit)
      ? weightPrecisionError(unit)
      : "Enter a gross weight of at least 0.001 kg.";
  }
  const rawLess = parseNumberField(row.lessKg);
  if (isTooPreciseWeight(row.lessKg, unit)) {
    issues.lessKg = weightPrecisionError(unit);
  } else if (rawLess !== null && (Number.isNaN(rawLess) || rawLess < 0)) {
    issues.lessKg = "Enter zero or a valid tare weight.";
  }
  // Uses the same whole-gram weights as the net shown beside it.
  if (metrics.netKg !== null && metrics.netKg <= 0) {
    issues.netKg = "Net weight must be above zero.";
  }
  return issues;
}

/** Shared challan row fields for both wide inline cards and phone RowSheetDialog. */
function ChallanRowInputs({
  row,
  stock,
  usedBatchIds,
  qualityOptions,
  colorOptions,
  errors,
  unit,
  onChange,
}: {
  row: ChallanItemDraft;
  stock?: StockChoice[];
  usedBatchIds?: ReadonlySet<string>;
  qualityOptions: PickerOption[];
  colorOptions: PickerOption[];
  errors: RowErrors;
  /** The section's kg/g switch, which every weight field in the row uses. */
  unit: WeightUnit;
  onChange: (change: Partial<ChallanItemDraft>) => void;
}) {
  const boxNoId = useId();
  const lotNoId = useId();
  const denierId = useId();
  const colorId = useId();
  const bagsId = useId();
  const conesId = useId();
  const grossId = useId();
  const lessId = useId();
  const netId = useId();
  const netErrorId = useId();
  const metrics = computeRowMetrics(row, unit);
  const pickedStock = stock?.find((item) => item.id === row.sourceBatchId);
  const isDelivery = Boolean(stock);
  // A delivery item reads box, lot, denier and colour from the stock source it
  // picks, so those four rows wait until one is chosen.
  const showsStockDetails = !isDelivery || Boolean(row.sourceBatchId);
  const isPackedRow =
    isDelivery && (Boolean(pickedStock?.box) || Boolean(row.boxNo.trim()));
  const selectedColorName = row.colorId
    ? (colorOptions.find((option) => option.id === row.colorId)?.name ??
      (row.colorLabel || "Selected shade"))
    : "Undyed / Raw";
  // A negative net is fixed in the less weight.
  const lessInvalid = Boolean(errors.lessKg) || Boolean(errors.netKg);
  const lessDescribedBy =
    [errors.lessKg && `${lessId}-error`, errors.netKg && netErrorId]
      .filter(Boolean)
      .join(" ") || undefined;

  // A packed box stays with the row that already sends it, so the offered
  // sources read from the row and the batches its siblings hold. One memo
  // keeps the option list stable while the row is edited.
  const stockOptions = useMemo<PickerOption[]>(() => {
    const options: PickerOption[] = stock
      ? stock
          .filter(
            (item) =>
              !item.box ||
              item.id === row.sourceBatchId ||
              !usedBatchIds?.has(item.id),
          )
          .map((item) => ({
            id: item.id,
            name: [
              item.box?.boxNo,
              item.lotNo || "No lot",
              item.denier,
              fmtKg(item.availableKg) + " kg",
            ]
              .filter(Boolean)
              .join(" · "),
          }))
      : [];
    if (
      row.sourceBatchId &&
      stock &&
      !stock.some((item) => item.id === row.sourceBatchId)
    ) {
      options.push({
        id: row.sourceBatchId,
        name: row.boxNo || row.lotNo || "Saved stock source",
      });
    }
    return options;
  }, [stock, row.sourceBatchId, row.boxNo, row.lotNo, usedBatchIds]);

  return (
    <div className="grid gap-(--space-grid)">
      {stock && (
        <PickerField
          label="Stock source"
          required
          options={stockOptions}
          value={row.sourceBatchId}
          placeholder="Choose measured stock"
          description={
            pickedStock
              ? `${fmtKg(pickedStock.availableKg)} kg available`
              : isPackedRow
                ? "Packed box locked to this challan item"
                : undefined
          }
          error={errors.lotNo}
          onChange={(id) => {
            const item = stock.find((entry) => entry.id === id);
            if (!item) return;
            const resolvedColorLabel = item.colorId
              ? (colorOptions.find((option) => option.id === item.colorId)
                  ?.name ?? "")
              : "";
            onChange({
              sourceBatchId: item.id,
              lotNo: item.lotNo ?? "",
              denier: item.denier ?? "",
              colorId: item.colorId,
              colorLabel: resolvedColorLabel,
              boxNo: item.box?.boxNo ?? "",
              ...(item.box
                ? {
                    grossKg: weightTextFromKg(item.box.grossKg, unit),
                    lessKg: weightTextFromKg(item.box.lessKg, unit),
                    cones: String(item.box.cones),
                  }
                : {}),
            });
          }}
        />
      )}
      {showsStockDetails && (
        <div className="job-field-grid">
          {isDelivery ? (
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
          {isDelivery ? (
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
          {isDelivery ? (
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
          {isDelivery ? (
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
      )}

      <div className="draft-field-grid-3">
        <Field data-invalid={Boolean(errors.grossKg) || undefined}>
          <FieldLabel htmlFor={grossId} required>
            Gross weight
          </FieldLabel>
          <WeightInput
            id={grossId}
            label="Gross weight"
            unit={unit}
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
        <Field data-invalid={lessInvalid || undefined}>
          <FieldLabel htmlFor={lessId}>Tare weight</FieldLabel>
          <UnitSuffixInput
            id={lessId}
            suffix={unit}
            inputMode="decimal"
            readOnly={isPackedRow}
            data-readonly={isPackedRow ? "" : undefined}
            value={row.lessKg}
            aria-invalid={lessInvalid || undefined}
            aria-describedby={lessDescribedBy}
            onChange={(lessKg) => onChange({ lessKg })}
          />
          {errors.lessKg && (
            <FieldError id={`${lessId}-error`}>{errors.lessKg}</FieldError>
          )}
        </Field>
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
      </div>

      <div className="draft-pair-grid">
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

const ChallanRowCard = memo(function ChallanRowCard({
  row,
  stock,
  usedBatchIds,
  index,
  canRemove,
  qualityOptions,
  colorOptions,
  errors,
  unit,
  onPatch,
  onRemove,
}: {
  row: ChallanItemDraft;
  stock?: StockChoice[];
  usedBatchIds?: ReadonlySet<string>;
  index: number;
  canRemove: boolean;
  qualityOptions: PickerOption[];
  colorOptions: PickerOption[];
  errors: RowErrors;
  unit: WeightUnit;
  onPatch: (key: string, change: Partial<ChallanItemDraft>) => void;
  onRemove: (key: string) => void;
}) {
  return (
    <section className="job-batch" aria-label={`Item ${index + 1}`}>
      <div className="draft-row-head">
        <h3 className="form-section-title">Item {index + 1}</h3>
        {canRemove && (
          <Button
            type="button"
            variant="destructive"
            size="sm"
            aria-label={`Remove item ${index + 1}`}
            onClick={async (event) => {
              await animateRowRemoval(
                event.currentTarget.closest<HTMLElement>(".job-batch"),
              );
              onRemove(row.key);
            }}
          >
            <Trash aria-hidden />
            Remove
          </Button>
        )}
      </div>
      <ChallanRowInputs
        stock={stock}
        usedBatchIds={usedBatchIds}
        row={row}
        qualityOptions={qualityOptions}
        colorOptions={colorOptions}
        errors={errors}
        unit={unit}
        onChange={(change) => onPatch(row.key, change)}
      />
    </section>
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
  unit: WeightUnit,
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
    grossKg: box ? weightTextFromKg(box.grossKg, unit) : "",
    lessKg: box ? weightTextFromKg(box.lessKg, unit) : "",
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
    row.lessKg.trim()
  );
}

/**
 * Picks several unused packed boxes at once, one checklist for the whole
 * challan. Wide keeps it in a popover beside Add item; phone opens the same
 * checklist as a bottom island.
 */
function PackedBoxPicker({
  boxes,
  colorNameById,
  onPick,
  disabled,
}: {
  boxes: readonly StockChoice[];
  colorNameById: ReadonlyMap<string, string>;
  onPick: (ids: readonly string[]) => void;
  disabled?: boolean;
}) {
  const phone = useFormFactor();
  const [open, setOpen] = useState(false);
  const [checked, setChecked] = useState<readonly string[]>([]);
  // The pick list only fades on the wide layout, where the popover keeps it
  // as its one scroller.
  const pickRef = useRef<HTMLUListElement>(null);
  useScrollEdgeFade(pickRef);
  const count = checked.length;
  const change = (next: boolean) => {
    if (!next) setChecked([]);
    setOpen(next);
  };
  const toggle = (id: string) =>
    setChecked((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id],
    );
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
      size="sm"
      disabled={disabled}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={phone ? () => setOpen(true) : undefined}
    >
      <Boxes aria-hidden />
      Pick packed boxes
    </Button>
  );
  const list = (
    <ul
      ref={pickRef}
      className={
        phone ? "draft-pick-list" : "draft-pick-list scroll-edge-fade-y"
      }
    >
      {boxes.map((item) => {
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
              <div className="row-sheet-fields ring-room">{list}</div>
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
        <PopoverTitle>Pick packed boxes</PopoverTitle>
        <p className="draft-pick-hint">
          Boxes already on this challan are not listed.
        </p>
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
  onBack,
  onSaved,
  onPrintSaved,
  onCopySavedLink,
}: {
  companyId: string;
  initialDraft: ChallanDraft | null;
  onBack: () => void;
  onSaved: () => void;
  /** Prints the challan a save just confirmed, by its saved id. */
  onPrintSaved?: (id: string) => void;
  /** Copies the saved challan's shared link, by its saved id. */
  onCopySavedLink?: (id: string) => void;
}) {
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const parties = useMasters((state) => state.parties);
  const addParty = useMasters((state) => state.addParty);
  const qualities = useMasters((state) => state.qualities);
  const canSave = canWork(user, "challans.manage");
  const canCreateParty = canWork(user, "masters.manage");
  const operationSave = useOperationSave("challan");
  const { save, locked, recovery } = operationSave;
  const [reason, setReason] = useState("");
  const partyMastersQuery = useQuery({
    ...masterListQuery(account, "party"),
    enabled: Boolean(account),
  });
  const colorsQuery = useQuery({
    // Picker only: the summary shape leaves recipe JSON on the server.
    ...masterListQuery(account, "color", { summary: true }),
    enabled: Boolean(account),
  });

  const partyOptions = useMemo<PickerOption[]>(
    () =>
      [...parties]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((item) => ({
          id: item.id,
          name: item.name,
          tags: item.tags.length
            ? item.tags.map((tag) => tag.charAt(0).toUpperCase() + tag.slice(1))
            : undefined,
        })),
    [parties],
  );
  const consigneeOptions = useMemo<PickerOption[]>(
    () => partyOptionsForRole(parties, "customer"),
    [parties],
  );
  const transporterOptions = useMemo<PickerOption[]>(
    () => partyOptionsForRole(parties, "transporter"),
    [parties],
  );
  const brokerOptions = useMemo<PickerOption[]>(
    () => partyOptionsForRole(parties, "broker"),
    [parties],
  );
  const qualityOptions = useMemo<PickerOption[]>(
    () => qualityPickerOptions(qualities),
    [qualities],
  );
  const colorOptions = useMemo<PickerOption[]>(
    () => colorPickerOptions(colorsQuery.data?.records),
    [colorsQuery.data],
  );
  const colorNameById = useMemo(
    () => new Map(colorOptions.map((option) => [option.id, option.name])),
    [colorOptions],
  );

  const [challanType, setChallanType] = useState<ChallanType>(
    initialDraft?.challanType ?? "delivery",
  );
  const stockQuery = useOperationStock(
    "challan",
    companyId,
    canSave && challanType === "delivery",
  );
  const stock = useMemo(
    () =>
      challanType === "delivery" ? (stockQuery.data?.stock ?? []) : undefined,
    [challanType, stockQuery.data?.stock],
  );
  const [customHeading, setCustomHeading] = useState(
    initialDraft?.customHeading ?? "",
  );
  const [customSeries, setCustomSeries] = useState(
    initialDraft?.challanType === "custom" ? initialDraft.seriesCode : "CH1",
  );
  const [date, setDate] = useState(initialDraft?.date ?? todayIso());
  const [invalidDate, setInvalidDate] = useState(false);
  const [partyId, setPartyId] = useState<string | null>(
    initialDraft?.partyId ?? null,
  );
  const [deliveryLocationId, setDeliveryLocationId] = useState<string>(
    initialDraft
      ? (initialDraft.deliveryLocationId ?? NONE_LOCATION)
      : DEFAULT_LOCATION,
  );
  const [consigneePartyId, setConsigneePartyId] = useState<string | null>(
    initialDraft?.consigneePartyId ?? null,
  );
  const [consigneeName, setConsigneeName] = useState(
    initialDraft?.consigneeName ?? "",
  );
  const [consigneeAddress, setConsigneeAddress] = useState(
    initialDraft?.consigneeAddress ?? "",
  );
  const [throughPartyId, setThroughPartyId] = useState<string | null>(
    initialDraft?.throughPartyId ?? null,
  );
  const [through, setThrough] = useState(initialDraft?.through ?? "");
  const [ppRrMrNo, setPpRrMrNo] = useState(initialDraft?.ppRrMrNo ?? "");
  const [lrNo, setLrNo] = useState(initialDraft?.lrNo ?? "");
  const [vehicleNo, setVehicleNo] = useState(initialDraft?.vehicleNo ?? "");
  const [driver, setDriver] = useState(initialDraft?.driver ?? "");
  const [ewayBillNo, setEwayBillNo] = useState(initialDraft?.ewayBillNo ?? "");
  const [brokerId, setBrokerId] = useState<string | null>(
    initialDraft?.brokerId ?? null,
  );
  const [broker, setBroker] = useState(initialDraft?.broker ?? "");
  const [buyersOrderNo, setBuyersOrderNo] = useState(
    initialDraft?.buyersOrderNo ?? "",
  );
  const [invoiceNo, setInvoiceNo] = useState(initialDraft?.invoiceNo ?? "");
  const [hsnCode, setHsnCode] = useState(initialDraft?.hsnCode ?? "");
  const [remarks, setRemarks] = useState(initialDraft?.remarks ?? "");
  // One unit for the whole items section: every row's weights follow it, and
  // saved challans keep their weights in kg.
  const [unit, setUnit] = useState<WeightUnit>(() =>
    initialDraft ? "kg" : readFormWeightUnit(companyId, "challan"),
  );
  const [rows, setRows] = useState<ChallanItemDraft[]>(() =>
    initialDraft?.rows.length ? initialDraft.rows : [createItemRow()],
  );
  const [headerErrors, setHeaderErrors] = useState<{
    date?: string;
    partyId?: string;
    customHeading?: string;
    customSeries?: string;
    reason?: string;
  }>({});
  const [rowErrors, setRowErrors] = useState<Record<string, RowErrors>>({});
  const [rowSheet, setRowSheet] = useState<RowSheetState | null>(null);

  const snapshot = useMemo(
    () => [
      challanType,
      customHeading,
      customSeries,
      date,
      partyId,
      deliveryLocationId,
      consigneePartyId,
      consigneeName,
      consigneeAddress,
      throughPartyId,
      through,
      ppRrMrNo,
      lrNo,
      vehicleNo,
      driver,
      ewayBillNo,
      brokerId,
      broker,
      buyersOrderNo,
      invoiceNo,
      hsnCode,
      remarks,
      rows,
      unit,
      reason,
    ],
    [
      challanType,
      customHeading,
      customSeries,
      date,
      partyId,
      deliveryLocationId,
      consigneePartyId,
      consigneeName,
      consigneeAddress,
      throughPartyId,
      through,
      ppRrMrNo,
      lrNo,
      vehicleNo,
      driver,
      ewayBillNo,
      brokerId,
      broker,
      buyersOrderNo,
      invoiceNo,
      hsnCode,
      remarks,
      rows,
      unit,
      reason,
    ],
  );
  const [baseline] = useState(snapshot);
  const { requestBack, dialog } = useDiscardGuard(
    isSnapshotDirty(baseline, snapshot),
    onBack,
  );

  const phone = useFormFactor();
  const typeLabelId = useId();
  const typeNoteId = `${typeLabelId}-note`;
  const headingId = useId();
  const seriesId = useId();
  const locationLabelId = useId();
  const ppRrMrId = useId();
  const lrId = useId();
  const vehicleId = useId();
  const driverId = useId();
  const ewayId = useId();
  const consigneeAddressId = useId();
  const buyersOrderId = useId();
  const invoiceId = useId();
  const hsnId = useId();
  const remarksId = useId();
  const reasonId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  // The save keeps its own protocol; these two only remember what staff asked
  // for: the record the server confirmed and whether to print it afterwards.
  const createdIdRef = useRef<string | null>(null);
  const printAfterSave = useRef(false);

  const defaultAddressForParty = useCallback(
    (id: string | null) => {
      if (!id) return "";
      const record = (partyMastersQuery.data?.records ?? []).find(
        (item) => item.kind === "party" && item.id === id,
      );
      if (record?.kind !== "party") return "";
      const loc =
        record.locations.find((row) => row.isDefault) ?? record.locations[0];
      return loc?.address || record.address || "";
    },
    [partyMastersQuery.data],
  );

  const hasInitialTransportOrReferences = Boolean(
    initialDraft &&
    (initialDraft.consigneePartyId ||
      initialDraft.consigneeName ||
      initialDraft.consigneeAddress ||
      initialDraft.throughPartyId ||
      initialDraft.through ||
      initialDraft.ppRrMrNo ||
      initialDraft.lrNo ||
      initialDraft.vehicleNo ||
      initialDraft.driver ||
      initialDraft.ewayBillNo ||
      initialDraft.brokerId ||
      initialDraft.broker ||
      initialDraft.buyersOrderNo ||
      initialDraft.invoiceNo ||
      initialDraft.hsnCode),
  );

  const stockById = useMemo(
    () => new Map((stock ?? []).map((item) => [item.id, item])),
    [stock],
  );
  // Batches this challan already sends. A packed box cannot go twice, so a
  // primitive key freezes every sibling row's set unless a packed choice changes.
  const packedBatchKey = useMemo(() => {
    if (challanType !== "delivery") return "";
    const entries: string[] = [];
    for (const item of rows) {
      if (!item.sourceBatchId) continue;
      const match = stockById.get(item.sourceBatchId);
      if (match?.box || item.boxNo.trim()) {
        entries.push(`${item.key}:${item.sourceBatchId}`);
      }
    }
    return entries.join("\n");
  }, [challanType, rows, stockById]);
  const packedBatchIds = useMemo<ReadonlySet<string>>(() => {
    if (!packedBatchKey) return EMPTY_BATCH_IDS;
    const used = new Set<string>();
    for (const entry of packedBatchKey.split("\n")) {
      const sep = entry.indexOf(":");
      if (sep >= 0) used.add(entry.slice(sep + 1));
    }
    return used;
  }, [packedBatchKey]);
  const usedBatchIdsByRow = useMemo(() => {
    const byRow = new Map<string, ReadonlySet<string>>();
    if (!packedBatchKey) return byRow;
    const entries = packedBatchKey.split("\n").map((entry) => {
      const sep = entry.indexOf(":");
      return [entry.slice(0, sep), entry.slice(sep + 1)] as const;
    });
    const allIds = new Set<string>(entries.map(([, batchId]) => batchId));
    for (const [rowKey, batchId] of entries) {
      const used = new Set(allIds);
      used.delete(batchId);
      byRow.set(rowKey, used);
    }
    return byRow;
  }, [packedBatchKey]);
  // Packed boxes this challan does not already send, ready to add in one go.
  const unusedPackedBoxes = useMemo(() => {
    if (challanType !== "delivery") return [];
    return (stock ?? []).filter(
      (item) => item.box && !packedBatchIds.has(item.id),
    );
  }, [challanType, stock, packedBatchIds]);

  const selectedPartyRecord = useMemo(
    () =>
      (partyMastersQuery.data?.records ?? []).find(
        (record) => record.kind === "party" && record.id === partyId,
      ),
    [partyMastersQuery.data, partyId],
  );
  const partyLocations = useMemo(
    () =>
      selectedPartyRecord?.kind === "party"
        ? selectedPartyRecord.locations
        : [],
    [selectedPartyRecord],
  );
  const locationSelectItems = useMemo(
    () => [
      { value: NONE_LOCATION, label: "Not specified" },
      ...partyLocations.map((location) => ({
        value: location.id,
        label: location.name,
      })),
    ],
    [partyLocations],
  );
  // While parties load, a reopened draft keeps its saved location; a new
  // party takes its default location as soon as its details arrive.
  const wantedLocationId =
    deliveryLocationId === DEFAULT_LOCATION
      ? (partyLocations.find((loc) => loc.isDefault)?.id ?? NONE_LOCATION)
      : deliveryLocationId;
  const activeLocationId =
    !partyMastersQuery.isSuccess ||
    partyLocations.some((loc) => loc.id === wantedLocationId)
      ? wantedLocationId
      : NONE_LOCATION;
  const selectedLocation =
    partyLocations.find((loc) => loc.id === activeLocationId) ?? null;
  const locationLabel =
    selectedLocation?.name ??
    (activeLocationId === initialDraft?.deliveryLocationId
      ? initialDraft.deliveryLocationLabel
      : "");

  const seriesCode =
    challanType === "custom"
      ? customSeries.trim().toUpperCase() || "CH1"
      : (CHALLAN_TYPE_ITEMS.find((item) => item.value === challanType)
          ?.series ?? "DC1");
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
    enabled: !initialDraft && SERIES_PATTERN.test(seriesCode),
    queryFn: ({ signal }) =>
      readNextChallanNumber(companyId, seriesCode, date, signal),
  });
  const challanNoPreview =
    initialDraft?.challanNo ??
    numberQuery.data?.number ??
    "Assigned when saved";
  const financialYear = initialDraft?.financialYear || financialYearLabel(date);

  const totals = useMemo(() => {
    let totalBags = 0;
    let totalCones = 0;
    let totalGrossKg = 0;
    let totalLessKg = 0;
    let totalNetKg = 0;
    let hasNegativeNet = false;
    for (const row of rows) {
      const m = computeRowMetrics(row, unit);
      totalBags += m.bags;
      totalCones += m.cones;
      totalGrossKg += m.grossKg ?? 0;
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
  }, [rows, unit]);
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
          row.lessKg.trim(),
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

  // Typed weights convert in place, so every row keeps its magnitude.
  const switchUnit = (next: WeightUnit) => {
    if (next === unit) return;
    setRows((current) =>
      current.map((row) => ({
        ...row,
        grossKg: convertWeightText(row.grossKg, unit, next),
        lessKg: convertWeightText(row.lessKg, unit, next),
      })),
    );
    setUnit(next);
    setRowErrors({});
  };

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
    const issues = validateChallanRow(
      rowSheet.draft,
      challanType === "delivery",
      unit,
    );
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
          unit,
          item.colorId ? (colorNameById.get(item.colorId) ?? "") : "",
        ),
      );
    }
    if (!picked.length) return;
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

  const handleSubmit = () => {
    // Bind the print request to this submit: spend it now so a failed
    // validation (or a locked form) never leaves it armed for a later
    // plain Save.
    const print = printAfterSave.current;
    printAfterSave.current = false;
    if (!canSave || locked) return;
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
      const normalizedSeries = customSeries.trim().toUpperCase();
      if (!SERIES_PATTERN.test(normalizedSeries)) {
        nextHeader.customSeries =
          "Use 1 to 16 letters, digits, slash or hyphen.";
      } else if (RESERVED_SERIES_CODES.has(normalizedSeries)) {
        nextHeader.customSeries =
          "This series code is reserved. Choose a custom code.";
      }
    }
    const nextRows: Record<string, RowErrors> = {};
    for (const row of rows) {
      const issues = validateChallanRow(row, challanType === "delivery", unit);
      if (Object.values(issues).some(Boolean)) nextRows[row.key] = issues;
    }
    setHeaderErrors(nextHeader);
    setRowErrors(nextRows);
    if (Object.keys(nextHeader).length || Object.keys(nextRows).length) {
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }

    const partyName =
      parties.find((item) => item.id === partyId)?.name ?? "Party";
    const resolvedThrough = throughPartyId
      ? (parties.find((item) => item.id === throughPartyId)?.name ?? through)
      : through.trim();
    const resolvedBroker = brokerId
      ? (parties.find((item) => item.id === brokerId)?.name ?? broker)
      : broker.trim();
    const resolvedConsignee = consigneePartyId
      ? (parties.find((item) => item.id === consigneePartyId)?.name ??
        consigneeName)
      : consigneeName.trim();
    const parsed = challanFieldsSchema.safeParse({
      companyId,
      challanType,
      customHeading: challanType === "custom" ? customHeading.trim() : "",
      seriesCode,
      date,
      partyId,
      partyName,
      deliveryLocationId:
        activeLocationId === NONE_LOCATION ? null : activeLocationId,
      deliveryLocationLabel:
        activeLocationId === NONE_LOCATION ? "" : locationLabel,
      consigneePartyId,
      consigneeName: resolvedConsignee,
      consigneeAddress: consigneeAddress.trim(),
      throughPartyId,
      through: resolvedThrough,
      ppRrMrNo: ppRrMrNo.trim(),
      lrNo: lrNo.trim(),
      vehicleNo: vehicleNo.trim().toUpperCase(),
      driver: driver.trim(),
      ewayBillNo: ewayBillNo.trim(),
      brokerId,
      broker: resolvedBroker,
      buyersOrderNo: buyersOrderNo.trim(),
      invoiceNo: invoiceNo.trim(),
      hsnCode: hsnCode.trim(),
      remarks: remarks.trim(),
      rows: rows.map((row) => ({
        ...row,
        // Weights are saved in kg whatever unit staff typed them in.
        grossKg: String(typedKg(row.grossKg, unit) ?? 0),
        lessKg: String(typedKg(row.lessKg, unit) ?? 0),
        sourceBatchId: challanType === "delivery" ? row.sourceBatchId : null,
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
      { fields: parsed.data, revision: initialDraft?.revision ?? null, reason },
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
        rememberFormWeightUnit(companyId, "challan", unit);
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
          ...(savedId && onCopySavedLink
            ? {
                secondaryAction: {
                  label: "Copy link",
                  onClick: () => onCopySavedLink(savedId),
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
      width="form"
      title={
        initialDraft ? `Edit challan ${initialDraft.challanNo}` : "New challan"
      }
      onBack={requestBack}
      backDisabled={locked}
    >
      {dialog}
      <form
        ref={formRef}
        id="challan-form-fields"
        className="work-page-form"
        noValidate
        inert={!canSave || locked}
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
              items={CHALLAN_TYPE_ITEMS}
              value={challanType}
              disabled={Boolean(initialDraft)}
              onValueChange={(value) => {
                if (
                  value === "delivery" ||
                  value === "job_send" ||
                  value === "return" ||
                  value === "custom"
                ) {
                  setChallanType(value);
                  setHeaderErrors((current) => ({
                    ...current,
                    customHeading: undefined,
                    customSeries: undefined,
                  }));
                }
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
                {CHALLAN_TYPE_ITEMS.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldDescription id={typeNoteId} aria-live="polite">
              {initialDraft
                ? `${initialDraft.challanNo} · ${financialYear}`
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
            addLabel={canCreateParty ? "Add party" : undefined}
            onAdd={
              canCreateParty
                ? (name) => addParty(name, "customer").then((party) => party.id)
                : undefined
            }
            onChange={(id) => {
              setPartyId(id);
              setHeaderErrors((current) => ({
                ...current,
                partyId: undefined,
              }));
              if (id !== partyId) setDeliveryLocationId(DEFAULT_LOCATION);
              if (id && !brokerId && !broker) {
                const picked = (partyMastersQuery.data?.records ?? []).find(
                  (record) => record.kind === "party" && record.id === id,
                );
                if (
                  picked?.kind === "party" &&
                  "defaultBrokerId" in picked &&
                  picked.defaultBrokerId
                ) {
                  const defaultBroker = parties.find(
                    (item) => item.id === picked.defaultBrokerId,
                  );
                  if (defaultBroker) {
                    setBrokerId(defaultBroker.id);
                    setBroker(defaultBroker.name);
                  }
                }
              }
            }}
          />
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
                value={customSeries}
                readOnly={Boolean(initialDraft)}
                data-readonly={initialDraft ? "" : undefined}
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
            <FieldLabel id={locationLabelId}>Delivery location</FieldLabel>
            <Select
              items={locationSelectItems}
              value={activeLocationId}
              onValueChange={(value) =>
                setDeliveryLocationId(value ?? NONE_LOCATION)
              }
              sheetTitle="Delivery location"
            >
              <SelectTrigger aria-labelledby={locationLabelId} layout="field">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {locationSelectItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {selectedLocation && (
              <FieldDescription>{selectedLocation.address}</FieldDescription>
            )}
          </Field>
        )}

        <div className="job-section">
          <div className="receipt-weights-head">
            <h2 className="job-detail-title">Challan items</h2>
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

          {phone
            ? rows.map((row, index) => {
                const metrics = computeRowMetrics(row, unit);
                const firstError = Object.values(rowErrors[row.key] ?? {}).find(
                  Boolean,
                );
                const colorText = row.colorId
                  ? (colorNameById.get(row.colorId) ?? row.colorLabel)
                  : "Undyed / Raw";
                // Until a delivery item picks its stock there is nothing to
                // read box, lot, denier or colour from.
                const readFromStock = !stock || Boolean(row.sourceBatchId);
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
                            readFromStock &&
                              row.boxNo.trim() &&
                              `Box ${row.boxNo.trim()}`,
                            readFromStock &&
                              row.lotNo.trim() &&
                              `Lot ${row.lotNo.trim()}`,
                            readFromStock && (row.denier || "No denier"),
                            readFromStock && colorText,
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
                    onRemove={
                      rows.length > 1 ? () => removeRow(row.key) : undefined
                    }
                  />
                );
              })
            : rows.map((row, index) => (
                <ChallanRowCard
                  key={row.key}
                  row={row}
                  stock={stock}
                  usedBatchIds={
                    usedBatchIdsByRow.get(row.key) ?? packedBatchIds
                  }
                  index={index}
                  canRemove={rows.length > 1}
                  qualityOptions={qualityOptions}
                  colorOptions={colorOptions}
                  errors={rowErrors[row.key] ?? EMPTY_ROW_ERRORS}
                  unit={unit}
                  onPatch={patchRow}
                  onRemove={removeRow}
                />
              ))}

          <div className="flex flex-wrap items-center gap-(--space-inline) self-start">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                const next = createItemRow();
                if (phone) {
                  setRowSheet({ key: null, draft: next, errors: {} });
                } else {
                  setRows((current) => [...current, next]);
                }
              }}
            >
              <Plus aria-hidden />
              Add item
            </Button>
            {unusedPackedBoxes.length > 0 && (
              <PackedBoxPicker
                boxes={unusedPackedBoxes}
                colorNameById={colorNameById}
                onPick={addPackedBoxRows}
              />
            )}
          </div>
        </div>

        <div className="job-section">
          <DisclosureRow
            summary="Transport and references"
            defaultOpen={hasInitialTransportOrReferences}
          >
            <div className="job-field-grid">
              <PickerField
                label="Through"
                value={throughPartyId}
                options={transporterOptions}
                placeholder="Choose transporter"
                description={
                  !throughPartyId && through
                    ? `Saved transporter: ${through}`
                    : undefined
                }
                optional
                clearLabel="None"
                addLabel={canCreateParty ? "Add transporter" : undefined}
                onAdd={
                  canCreateParty
                    ? (name) =>
                        addParty(name, "transporter").then((party) => party.id)
                    : undefined
                }
                onChange={(id) => {
                  setThroughPartyId(id);
                  setThrough(
                    id
                      ? (parties.find((item) => item.id === id)?.name ?? "")
                      : "",
                  );
                }}
              />
              <Field>
                <FieldLabel htmlFor={ppRrMrId}>P/P / R.R / M.R. No.</FieldLabel>
                <Input
                  id={ppRrMrId}
                  value={ppRrMrNo}
                  enterKeyHint="next"
                  maxLength={60}
                  placeholder="Receipt or parcel no"
                  onChange={(event) => setPpRrMrNo(event.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={lrId}>L.R. No.</FieldLabel>
                <Input
                  id={lrId}
                  value={lrNo}
                  enterKeyHint="next"
                  maxLength={60}
                  placeholder="Lorry receipt no"
                  onChange={(event) => setLrNo(event.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={vehicleId}>Vehicle number</FieldLabel>
                <Input
                  id={vehicleId}
                  value={vehicleNo}
                  enterKeyHint="next"
                  maxLength={24}
                  placeholder="e.g. GJ-05-AB-1234"
                  className="tabular-nums"
                  onChange={(event) =>
                    setVehicleNo(event.target.value.toUpperCase())
                  }
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={driverId}>Driver</FieldLabel>
                <Input
                  id={driverId}
                  value={driver}
                  enterKeyHint="next"
                  maxLength={80}
                  placeholder="Driver name or contact"
                  onChange={(event) => setDriver(event.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={ewayId}>E-way bill number</FieldLabel>
                <Input
                  id={ewayId}
                  value={ewayBillNo}
                  enterKeyHint="next"
                  maxLength={32}
                  className="tabular-nums"
                  inputMode="numeric"
                  onChange={(event) => setEwayBillNo(event.target.value)}
                />
              </Field>
              <PickerField
                label="Broker"
                value={brokerId}
                options={brokerOptions}
                placeholder="Choose broker"
                description={
                  !brokerId && broker ? `Saved broker: ${broker}` : undefined
                }
                optional
                clearLabel="None"
                addLabel={canCreateParty ? "Add broker" : undefined}
                onAdd={
                  canCreateParty
                    ? (name) =>
                        addParty(name, "broker").then((party) => party.id)
                    : undefined
                }
                onChange={(id) => {
                  setBrokerId(id);
                  setBroker(
                    id
                      ? (parties.find((item) => item.id === id)?.name ?? "")
                      : "",
                  );
                }}
              />
              <PickerField
                label="Consignee / deliver at"
                value={consigneePartyId}
                options={consigneeOptions}
                placeholder="Same as party"
                description={
                  !consigneePartyId && consigneeName
                    ? `Saved consignee: ${consigneeName}`
                    : "Choose a second consignee when goods deliver elsewhere."
                }
                optional
                clearLabel="Same as bill-to"
                addLabel={canCreateParty ? "Add consignee" : undefined}
                onAdd={
                  canCreateParty
                    ? (name) =>
                        addParty(name, "customer").then((party) => party.id)
                    : undefined
                }
                onChange={(id) => {
                  const prevDefault = defaultAddressForParty(consigneePartyId);
                  setConsigneePartyId(id);
                  if (!id) {
                    setConsigneeName("");
                    if (
                      !consigneeAddress.trim() ||
                      consigneeAddress === prevDefault
                    ) {
                      setConsigneeAddress("");
                    }
                    return;
                  }
                  setConsigneeName(
                    parties.find((item) => item.id === id)?.name ?? "",
                  );
                  if (
                    !consigneeAddress.trim() ||
                    consigneeAddress === prevDefault
                  ) {
                    setConsigneeAddress(defaultAddressForParty(id));
                  }
                }}
              />
              <Field className="md:col-span-2">
                <FieldLabel htmlFor={consigneeAddressId}>
                  Consignee / delivery address
                </FieldLabel>
                <Textarea
                  id={consigneeAddressId}
                  rows={2}
                  maxLength={1000}
                  value={consigneeAddress}
                  placeholder="Second consignee delivery address"
                  onChange={(event) => setConsigneeAddress(event.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={buyersOrderId}>
                  Buyer&apos;s order number
                </FieldLabel>
                <Input
                  id={buyersOrderId}
                  value={buyersOrderNo}
                  enterKeyHint="next"
                  maxLength={60}
                  placeholder="Purchase or order ref"
                  onChange={(event) => setBuyersOrderNo(event.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={invoiceId}>Invoice number</FieldLabel>
                <Input
                  id={invoiceId}
                  value={invoiceNo}
                  enterKeyHint="next"
                  maxLength={60}
                  placeholder="Linked invoice no"
                  onChange={(event) => setInvoiceNo(event.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={hsnId}>HSN code</FieldLabel>
                <Input
                  id={hsnId}
                  value={hsnCode}
                  enterKeyHint="next"
                  maxLength={16}
                  placeholder="e.g. 5402"
                  className="tabular-nums"
                  onChange={(event) => setHsnCode(event.target.value)}
                />
              </Field>
            </div>
          </DisclosureRow>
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
                usedBatchIds={
                  rowSheet.key === null
                    ? packedBatchIds
                    : (usedBatchIdsByRow.get(rowSheet.key) ?? packedBatchIds)
                }
                qualityOptions={qualityOptions}
                colorOptions={colorOptions}
                errors={rowSheet.errors}
                unit={unit}
                onChange={patchSheetDraft}
              />
            )}
          </RowSheetDialog>
        )}
      </form>

      {recovery && <ScreenNotice tone="error">{recovery.message}</ScreenNotice>}
      <div className="work-page-actions">
        {canSave && <OperationSaveRecovery {...operationSave} />}
        {canSave && !recovery && (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={locked}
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
              disabled={locked}
              onClick={() => {
                printAfterSave.current = false;
              }}
            >
              {initialDraft ? "Save changes" : "Save challan"}
            </LoadingButton>
          </>
        )}
      </div>
    </WorkPage>
  );
}
