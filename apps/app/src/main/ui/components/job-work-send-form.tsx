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
  JOB_WORK_SERIES,
  packingBoxWeights,
  roundKg3,
  type StockChoice,
} from "@kataria-syntex/shared/packing-challan-core";
import {
  jobWorkSendFieldsSchema,
  type JobWorkSendFields,
  type JobWorkSendRecord,
} from "@kataria-syntex/shared/packing-challan";
import { deliveryChallanHtml } from "@kataria-syntex/shared/delivery-challan-html";
import { colorMap, jobWorkSendView } from "@kataria-syntex/shared/challan-view";
import { fmtKg, foldSearch } from "@kataria-syntex/shared/format";
import {
  isTooPreciseWeight,
  weightPrecisionError,
} from "@kataria-syntex/shared/grams";
import type { MasterKind } from "@kataria-syntex/shared/master-kinds";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import { formatOrderNumber } from "@kataria-syntex/shared/orders-core";
import { printDocument } from "@kataria-syntex/app-core/adapter";
import { randomId } from "@kataria-syntex/app-core/id";
import {
  readOperationRecord,
  saveOperationEntry,
} from "@kataria-syntex/app-core/operation-registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { savedPartyMaster, seriesTerms } from "@/lib/operation-print";
import {
  invalidateOperations,
  useNextJobWorkSendNumber,
  useOperationStock,
} from "@/lib/operation-queries";
import { orderOptionsQuery, orderDetailQuery } from "@/lib/orders-queries";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import { masterListQuery } from "@/lib/register-queries";
import { colorPickerOptions, qualityPickerOptions } from "@/lib/master-options";
import { useMasters } from "@/store/masters";
import { parseNumberField } from "@/store/draft-workspaces";
import { DisclosureRow } from "@/ui/components/disclosure-row";
import { OperationSaveRecovery } from "@/ui/components/operation-save-recovery";
import { ScreenNotice } from "@/ui/components/screen-notice";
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
import { Field, FieldError, FieldLabel } from "@/ui/components/ui/field";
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
import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { useEnterToNext } from "@/ui/hooks/use-enter-to-next";
import { useFormFactor, useWideLayout } from "@/ui/hooks/use-form-factor";
import { useOperationSave } from "@/ui/hooks/use-operation-save";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
import {
  convertWeightText,
  weightTextFromKg,
  type WeightUnit,
} from "@/ui/lib/form-weight-unit";
import { animateRowRemoval } from "@/ui/hooks/use-added-row-motion";
import { fmtInt } from "@kataria-syntex/shared/format";
import "@/ui/styles/job-work.css";
import "@/ui/styles/draft-forms.css";

/** A save row plus the two entry-only facts the shared schema never stores. */
export type SendRowDraft = JobWorkSendFields["rows"][number] & {
  manualLess: boolean;
};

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

const EMPTY_ROW_ERRORS: RowErrors = {};

function createSendRow(): SendRowDraft {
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
    manualLess: false,
  };
}

/**
 * Phone at mount, read once for the starting rows: a new entry on phone opens
 * with no placeholder card, only its Add button. Wide keeps one inline row so
 * the first row lands without an extra tap.
 */
function phoneAtMount(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(width < 768px)").matches
  );
}

/** A typed weight in kg, or null when blank, unreadable or too precise. */
function typedKg(text: string, unit: WeightUnit): number | null {
  if (isTooPreciseWeight(text, unit)) return null;
  const value = parseNumberField(text);
  return value === null || Number.isNaN(value)
    ? null
    : roundKg3(unit === "g" ? value / 1000 : value);
}

/** The shared box-weight math on a send row: no tare masters, so a loose row's
 *  auto tare is 0 while an imported packed box keeps the tare saved with it. */
function sendRowWeights(row: SendRowDraft, unit: WeightUnit) {
  return packingBoxWeights(
    {
      key: row.key,
      boxNo: row.boxNo,
      unit,
      gross: row.grossKg,
      cones: row.cones,
      manualLess: row.manualLess || Boolean(row.sourceBatchId),
      less: row.lessKg,
      isReject: false,
      rejectNote: "",
    },
    0,
    0,
  );
}

function computeRowMetrics(row: SendRowDraft, unit: WeightUnit): RowMetrics {
  const rawBags = parseNumberField(row.bags);
  const bags =
    rawBags !== null && Number.isInteger(rawBags) && rawBags >= 0 ? rawBags : 0;
  const rawCones = parseNumberField(row.cones);
  const cones =
    rawCones !== null && Number.isInteger(rawCones) && rawCones >= 0
      ? rawCones
      : 0;
  const weights = sendRowWeights(row, unit);
  const grossKg =
    weights.grossKg === 0 && !row.grossKg.trim() ? null : weights.grossKg;
  const netKg = grossKg === null ? null : weights.netKg;
  return {
    bags,
    cones,
    grossKg,
    lessKg: weights.lessKg,
    netKg,
    negativeNet: netKg !== null && netKg < 0,
  };
}

function validateSendRow(row: SendRowDraft, unit: WeightUnit): RowErrors {
  const issues: RowErrors = {};
  const metrics = computeRowMetrics(row, unit);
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
  if (metrics.grossKg === null || metrics.grossKg <= 0) {
    issues.grossKg = isTooPreciseWeight(row.grossKg, unit)
      ? weightPrecisionError(unit)
      : "Enter a gross weight of at least 0.001 kg.";
  }
  if (isTooPreciseWeight(row.lessKg, unit)) {
    issues.lessKg = weightPrecisionError(unit);
  } else if (metrics.lessKg < 0) {
    issues.lessKg = "Enter zero or a valid tare weight.";
  }
  if (metrics.netKg !== null && metrics.netKg <= 0) {
    issues.netKg = "Net weight must be above zero.";
  }
  return issues;
}

/**
 * Orders as picker options, newest first. Both job-work forms offer the same
 * optional order link, so this stays local to the form family. The hook also
 * hands back the page controls and the search setter the picker wires up.
 */
function useOrderOptions(companyId: string) {
  const account = useAuth((state) => registerAccountKey(state.user));
  const [search, setSearch] = useState("");
  const searchDebounced = useDebouncedValue(search);
  const query = useInfiniteQuery({
    ...orderOptionsQuery(account, {
      companyId,
      q: searchDebounced.trim() || undefined,
      sort: "date",
      direction: "desc",
    }),
    enabled: Boolean(account && companyId),
  });
  const options = useMemo(() => {
    const orders = query.data?.pages.flatMap((page) => page.orders) ?? [];
    return orders.map((order) => ({
      id: order.id,
      name: `${formatOrderNumber(order.number)} · ${order.partyName}`,
      keywords: [order.partyName],
    }));
  }, [query.data]);
  return {
    options,
    hasMore: Boolean(query.hasNextPage),
    loadingMore: query.isFetchingNextPage,
    onLoadMore: () => void query.fetchNextPage(),
    onSearchChange: setSearch,
  };
}

async function fetchMasters(kind: MasterKind): Promise<MasterRecord[]> {
  const account = registerAccountKey(useAuth.getState().user);
  const result = await appQueryClient.fetchQuery(
    masterListQuery(account, kind),
  );
  return result.records;
}

/**
 * Prints one saved send as the shared A5 job-work slip. The same HTML prints
 * on web, desktop and Android, and the challan view model keeps the layout
 * shared with sales challans.
 */
export async function printJobWorkSendSlip(
  record: JobWorkSendRecord,
): Promise<void> {
  const [companies, parties, colors, terms] = await Promise.all([
    fetchMasters("company"),
    fetchMasters("party"),
    fetchMasters("color"),
    seriesTerms(record.companyId, JOB_WORK_SERIES.send, record.date),
  ]);
  const companyName =
    useMasters.getState().companies.find((row) => row.id === record.companyId)
      ?.name ?? "";
  const view = jobWorkSendView(record, {
    company: companies.find((row) => row.id === record.companyId),
    companyName,
    jobWorker:
      parties.find((row) => row.id === record.jobWorkerId) ??
      savedPartyMaster(record.jobWorkerId, record.jobWorkerName),
    colors: colorMap(colors),
    // The JW1 series prints its own terms when set; blank prints no terms.
    seriesTerms: terms || null,
  });
  await printDocument(
    deliveryChallanHtml(view),
    `Job Work Challan ${record.sendNo}`,
    "a5-landscape",
  );
}

/** Shared row fields for the wide inline card and the phone bottom island. */
function SendRowInputs({
  row,
  unit,
  qualityOptions,
  colorOptions,
  errors,
  onChange,
}: {
  row: SendRowDraft;
  unit: WeightUnit;
  qualityOptions: PickerOption[];
  colorOptions: PickerOption[];
  errors: RowErrors;
  onChange: (change: Partial<SendRowDraft>) => void;
}) {
  const boxNoId = useId();
  const lotNoId = useId();
  const denierDisplayId = useId();
  const colorDisplayId = useId();
  const bagsId = useId();
  const conesId = useId();
  const grossId = useId();
  const lessId = useId();
  const netId = useId();
  const netErrorId = useId();
  const metrics = computeRowMetrics(row, unit);
  const packed = Boolean(row.sourceBatchId);
  const lessInvalid = Boolean(errors.lessKg) || Boolean(errors.netKg);
  const selectedColorName = row.colorId
    ? (colorOptions.find((option) => option.id === row.colorId)?.name ??
      (row.colorLabel || "Selected shade"))
    : "Undyed / Raw";

  return (
    <div className="grid gap-(--space-grid)">
      <div className="job-field-grid">
        <Field>
          <FieldLabel htmlFor={boxNoId}>Box number</FieldLabel>
          {packed ? (
            <output
              id={boxNoId}
              className="draft-derived-value"
              data-placeholder={!row.boxNo ? "" : undefined}
            >
              <span>{row.boxNo || "Loose lot"}</span>
            </output>
          ) : (
            <Input
              id={boxNoId}
              value={row.boxNo}
              enterKeyHint="next"
              maxLength={32}
              placeholder="Blank for loose lot"
              className="tabular-nums"
              onChange={(event) => onChange({ boxNo: event.target.value })}
            />
          )}
        </Field>
        <Field data-invalid={Boolean(errors.lotNo) || undefined}>
          <FieldLabel htmlFor={lotNoId} required={!row.boxNo.trim()}>
            Lot number
          </FieldLabel>
          {packed ? (
            <output
              id={lotNoId}
              className="draft-derived-value"
              data-placeholder={!row.lotNo ? "" : undefined}
            >
              <span>{row.lotNo || "-"}</span>
            </output>
          ) : (
            <>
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
            </>
          )}
        </Field>
        {packed ? (
          <Field>
            <FieldLabel htmlFor={denierDisplayId}>Denier / quality</FieldLabel>
            <output
              id={denierDisplayId}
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
        {packed ? (
          <Field>
            <FieldLabel htmlFor={colorDisplayId}>Color</FieldLabel>
            <output
              id={colorDisplayId}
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
            readOnly={packed}
            data-readonly={packed ? "" : undefined}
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
            readOnly={packed || !row.manualLess}
            data-readonly={packed || !row.manualLess ? "" : undefined}
            value={row.lessKg}
            aria-invalid={lessInvalid || undefined}
            aria-describedby={
              [errors.lessKg && `${lessId}-error`, errors.netKg && netErrorId]
                .filter(Boolean)
                .join(" ") || undefined
            }
            onChange={(lessKg) => onChange({ lessKg })}
          />
          {errors.lessKg && (
            <FieldError id={`${lessId}-error`}>{errors.lessKg}</FieldError>
          )}
          {!packed && (
            <label className="job-check">
              <Checkbox
                checked={row.manualLess}
                onChange={(event) =>
                  onChange({ manualLess: event.target.checked })
                }
              />
              Enter tare manually
            </label>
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
            readOnly={packed}
            data-readonly={packed ? "" : undefined}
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

/**
 * One wide entry-table row. Phone keeps RowSummaryCard + RowSheetDialog; on
 * wide the Rows section reads as a single shared .entry-table, so the column
 * headers name each field and every control carries its full name plus the
 * row as an aria-label, with its FieldError directly beneath it in the cell.
 * The business logic matches SendRowInputs exactly: a packed box locks its
 * box, lot, denier, color, gross, tare and cones, while bags stays editable.
 */
const SendRowTableRow = memo(function SendRowTableRow({
  row,
  index,
  canRemove,
  unit,
  qualityOptions,
  colorOptions,
  errors,
  onPatch,
  onRemove,
}: {
  row: SendRowDraft;
  index: number;
  canRemove: boolean;
  unit: WeightUnit;
  qualityOptions: PickerOption[];
  colorOptions: PickerOption[];
  errors: RowErrors;
  onPatch: (key: string, change: Partial<SendRowDraft>) => void;
  onRemove: (key: string) => void;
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
  const packed = Boolean(row.sourceBatchId);
  // A negative net is fixed in the tare weight.
  const lessInvalid = Boolean(errors.lessKg) || Boolean(errors.netKg);
  const lessDescribedBy =
    [errors.lessKg && `${lessId}-error`, errors.netKg && netErrorId]
      .filter(Boolean)
      .join(" ") || undefined;
  const selectedColorName = row.colorId
    ? (colorOptions.find((option) => option.id === row.colorId)?.name ??
      (row.colorLabel || "Selected shade"))
    : "Undyed / Raw";
  const rowLabel = `Row ${index + 1}`;
  const patch = (change: Partial<SendRowDraft>) => onPatch(row.key, change);

  return (
    <tr className="entry-row" aria-label={rowLabel}>
      <td>
        <div className="entry-row-index">
          {index + 1}
          {packed && <Badge variant="secondary">Packed</Badge>}
        </div>
      </td>
      <td>
        {packed ? (
          <div className="entry-cell-readonly" id={boxNoId}>
            {row.boxNo || "Loose lot"}
          </div>
        ) : (
          <Input
            id={boxNoId}
            aria-label={`Box number, ${rowLabel}`}
            value={row.boxNo}
            enterKeyHint="next"
            maxLength={32}
            placeholder="Blank for loose lot"
            className="tabular-nums"
            onChange={(event) => patch({ boxNo: event.target.value })}
          />
        )}
      </td>
      <td>
        {packed ? (
          <div className="entry-cell-readonly" id={lotNoId}>
            {row.lotNo || "-"}
          </div>
        ) : (
          <>
            <Input
              id={lotNoId}
              aria-label={`Lot number, ${rowLabel}`}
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
        {packed ? (
          <div className="entry-cell-readonly" id={denierId}>
            {row.denier || "Not specified"}
          </div>
        ) : (
          <PickerField
            label="Denier / quality"
            accessibleLabel={`Denier / quality, ${rowLabel}`}
            hideLabel
            value={row.denier || null}
            options={qualityOptions}
            placeholder="Choose denier"
            error={errors.denier}
            required
            onChange={(denier) => patch({ denier: denier ?? "" })}
          />
        )}
      </td>
      <td>
        {packed ? (
          <div className="entry-cell-readonly" id={colorId}>
            {selectedColorName}
          </div>
        ) : (
          <PickerField
            label="Color"
            accessibleLabel={`Color, ${rowLabel}`}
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
          aria-label={`Gross weight, ${rowLabel}`}
          unit={unit}
          showUnit
          readOnly={packed}
          data-readonly={packed ? "" : undefined}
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
        <UnitSuffixInput
          id={lessId}
          aria-label={`Tare weight, ${rowLabel}`}
          suffix={unit}
          inputMode="decimal"
          readOnly={packed || !row.manualLess}
          data-readonly={packed || !row.manualLess ? "" : undefined}
          value={row.lessKg}
          aria-invalid={lessInvalid || undefined}
          aria-describedby={lessDescribedBy}
          onChange={(lessKg) => patch({ lessKg })}
        />
        {errors.lessKg && (
          <FieldError id={`${lessId}-error`}>{errors.lessKg}</FieldError>
        )}
        {!packed && (
          <label className="mt-(--space-1) flex cursor-pointer items-center gap-(--space-inline) text-(length:--text-meta) text-muted-foreground">
            <Checkbox
              checked={row.manualLess}
              onChange={(event) => patch({ manualLess: event.target.checked })}
            />
            Enter tare manually
          </label>
        )}
      </td>
      <td>
        <div
          className="entry-cell-derived gap-(--space-1)"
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
          aria-label={`Bags, ${rowLabel}`}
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
          aria-label={`Cones, ${rowLabel}`}
          suffix="cones"
          inputMode="numeric"
          readOnly={packed}
          data-readonly={packed ? "" : undefined}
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
            aria-label={`Remove row ${index + 1}`}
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
  draft: SendRowDraft;
  errors: RowErrors;
};

/**
 * Picks several unused packed boxes at once. Wide places the launcher on the
 * page's top action row beside Save and keeps the checklist in a popover;
 * phone keeps it beside Add loose row and opens the same checklist as a
 * bottom island.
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
                Boxes already on this send are not listed.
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
          Boxes already on this send are not listed.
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

export function JobWorkSendForm({
  companyId,
  initialDraft,
  initialOrderId = null,
  packingId = null,
  onBack,
  onSaved,
}: {
  companyId: string;
  initialDraft: JobWorkSendRecord | null;
  /** `?orderId` from a deep link, used only for a new send. */
  initialOrderId?: string | null;
  /** `?packingId` from a deep link: that entry's free boxes start the rows. */
  packingId?: string | null;
  onBack: () => void;
  onSaved: () => void;
}) {
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const operationSave = useOperationSave("job_work_send");
  const { save, locked, recovery } = operationSave;
  const parties = useMasters((state) => state.parties);
  const addParty = useMasters((state) => state.addParty);
  const qualities = useMasters((state) => state.qualities);

  const colorsQuery = useQuery({
    ...masterListQuery(account, "color"),
    enabled: Boolean(account),
  });
  const orderPicker = useOrderOptions(companyId);
  // Editing reads the stock against this send, so the boxes its rows already
  // carry stay visible to them.
  const stockQuery = useOperationStock(
    "job_work_send",
    companyId,
    true,
    initialDraft?.id,
  );
  const stock = useMemo(
    () => (stockQuery.data?.stock ?? []).filter((item) => item.box),
    [stockQuery.data?.stock],
  );

  const jobWorkerOptions = useMemo<PickerOption[]>(() => {
    const options = [...parties]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((party) => ({ id: party.id, name: party.name }));
    if (
      initialDraft?.jobWorkerId &&
      !options.some((option) => option.id === initialDraft.jobWorkerId)
    ) {
      options.unshift({
        id: initialDraft.jobWorkerId,
        name: initialDraft.jobWorkerName || "Job worker",
      });
    }
    return options;
  }, [parties, initialDraft?.jobWorkerId, initialDraft?.jobWorkerName]);
  const qualityOptions = useMemo<PickerOption[]>(
    () => qualityPickerOptions(qualities),
    [qualities],
  );
  const colorOptions = useMemo<PickerOption[]>(() => {
    const options = colorPickerOptions(colorsQuery.data?.records);
    for (const row of initialDraft?.rows ?? []) {
      if (
        row.colorId &&
        row.colorLabel &&
        !options.some((option) => option.id === row.colorId)
      ) {
        options.unshift({ id: row.colorId, name: row.colorLabel });
      }
    }
    return options;
  }, [colorsQuery.data, initialDraft?.rows]);
  const colorNameById = useMemo(
    () => new Map(colorOptions.map((option) => [option.id, option.name])),
    [colorOptions],
  );

  const [date, setDate] = useState(initialDraft?.date ?? todayIso());
  const [invalidDate, setInvalidDate] = useState(false);
  const [dueDate, setDueDate] = useState(initialDraft?.dueDate ?? "");
  const [invalidDueDate, setInvalidDueDate] = useState(false);
  const [jobWorkerId, setJobWorkerId] = useState<string | null>(
    initialDraft?.jobWorkerId ?? null,
  );
  const [orderId, setOrderId] = useState<string | null>(
    initialDraft?.orderId ?? initialOrderId ?? null,
  );
  const [orderNo, setOrderNo] = useState(initialDraft?.orderNo ?? "");
  // A deep-linked order past the first page reads back by id, so its number
  // still prefills and the picker shows the selection.
  const orderDetail = useQuery({
    ...orderDetailQuery(account, companyId, orderId ?? ""),
    enabled: Boolean(account && companyId && orderId),
  });
  const orderOptions = useMemo<PickerOption[]>(() => {
    const options: PickerOption[] = [...orderPicker.options];
    const selected = orderDetail.data;
    if (selected && !options.some((option) => option.id === selected.id)) {
      options.unshift({
        id: selected.id,
        name: `${formatOrderNumber(selected.number)} · ${selected.partyName}`,
        keywords: [selected.partyName],
      });
    }
    if (orderId && !options.some((option) => option.id === orderId)) {
      options.unshift({ id: orderId, name: orderNo || "Linked order" });
    }
    return options;
  }, [orderPicker.options, orderDetail.data, orderId, orderNo]);
  const [remarks, setRemarks] = useState(initialDraft?.remarks ?? "");
  const [reason, setReason] = useState("");
  const [unit, setUnit] = useState<WeightUnit>("kg");
  // A deep link's packing id is captured once per form: the page clears it
  // from the address after mount, while the stock read settles later.
  const [linkedPackingId] = useState(packingId);
  const [rows, setRows] = useState<SendRowDraft[]>(() =>
    initialDraft?.rows.length
      ? initialDraft.rows.map((row) => ({
          ...row,
          manualLess: Number(row.lessKg) > 0,
        }))
      : phoneAtMount()
        ? []
        : [createSendRow()],
  );
  const [headerErrors, setHeaderErrors] = useState<{
    date?: string;
    dueDate?: string;
    jobWorkerId?: string;
  }>({});
  const [rowErrors, setRowErrors] = useState<Record<string, RowErrors>>({});
  const [rowsError, setRowsError] = useState<string | null>(null);
  const [rowSheet, setRowSheet] = useState<RowSheetState | null>(null);

  // A packed box cannot go to the same worker twice, so the pick-list offers
  // only the stock boxes no row on this send holds yet.
  const usedSourceBatchIds = useMemo(() => {
    const used = new Set<string>();
    for (const row of rows) {
      if (row.sourceBatchId) used.add(row.sourceBatchId);
    }
    return used;
  }, [rows]);
  const pickableStock = useMemo(
    () => stock.filter((item) => !usedSourceBatchIds.has(item.id)),
    [stock, usedSourceBatchIds],
  );

  const nextNumber = useNextJobWorkSendNumber(companyId, date);

  // A deep link from Packing starts the send with that entry's free boxes.
  const prefilledPacking = useRef(false);
  // Set when a deep-link prefill changes the draft, so the discard guard can
  // take the settled draft as its baseline instead of calling it unsaved.
  const prefillBaseline = useRef(false);
  const addPackedBoxRows = useCallback(
    (ids: readonly string[]) => {
      const picked: SendRowDraft[] = [];
      for (const id of ids) {
        const item = stock.find((entry) => entry.id === id);
        if (!item?.box) continue;
        picked.push({
          ...createSendRow(),
          sourceBatchId: item.id,
          boxNo: item.box.boxNo,
          lotNo: item.lotNo ?? "",
          denier: item.denier ?? "",
          colorId: item.colorId,
          colorLabel: item.colorId
            ? (colorNameById.get(item.colorId) ?? "")
            : "",
          cones: String(item.box.cones),
          grossKg: weightTextFromKg(item.box.grossKg, unit),
          lessKg: weightTextFromKg(item.box.lessKg, unit),
        });
      }
      if (!picked.length) return;
      setRowsError(null);
      setRows((current) => {
        const first = current.length === 1 ? current[0] : undefined;
        const blankKey = first && isBlankSendRow(first) ? first.key : null;
        return [
          ...(blankKey
            ? current.filter((row) => row.key !== blankKey)
            : current),
          ...picked,
        ];
      });
    },
    [stock, colorNameById, unit],
  );
  useEffect(() => {
    if (prefilledPacking.current || !linkedPackingId) return;
    if (stockQuery.isPending) return;
    prefilledPacking.current = true;
    prefillBaseline.current = true;
    addPackedBoxRows(
      stock
        .filter((item) => item.sourceRecordId === linkedPackingId)
        .map((item) => item.id),
    );
  }, [linkedPackingId, stock, stockQuery.isPending, addPackedBoxRows]);

  // A deep-linked order fills its number once the first order page or its
  // by-id detail arrives.
  useEffect(() => {
    if (!orderId || orderNo) return;
    const option = orderOptions.find((item) => item.id === orderId);
    if (option) {
      prefillBaseline.current = true;
      setOrderNo(option.name.split(" · ")[0] ?? "");
      return;
    }
    const detail = orderDetail.data;
    if (detail && detail.id === orderId) {
      prefillBaseline.current = true;
      setOrderNo(formatOrderNumber(detail.number));
    }
  }, [orderId, orderNo, orderOptions, orderDetail.data]);

  const snapshot = useMemo(
    () => [
      date,
      dueDate,
      jobWorkerId,
      orderId,
      orderNo,
      remarks,
      rows,
      unit,
      reason,
    ],
    [date, dueDate, jobWorkerId, orderId, orderNo, remarks, rows, unit, reason],
  );
  const [baseline, setBaseline] = useState(snapshot);
  // A deep-link prefill is the draft's starting point, not an unsaved change:
  // once it lands it becomes the baseline the discard guard compares against.
  useEffect(() => {
    if (!prefillBaseline.current) return;
    prefillBaseline.current = false;
    setBaseline(snapshot);
  }, [snapshot]);
  const { requestBack, dialog } = useDiscardGuard(
    isSnapshotDirty(baseline, snapshot),
    onBack,
  );

  const phone = useFormFactor();
  const wide = useWideLayout();
  const formRef = useRef<HTMLFormElement>(null);
  const createdIdRef = useRef<string | null>(null);
  const printAfterSave = useRef(false);
  const remarksId = useId();
  const reasonId = useId();
  const rowsErrorId = useId();

  const totals = useMemo(() => {
    let totalBags = 0;
    let totalCones = 0;
    let totalGrossKg = 0;
    let totalLessKg = 0;
    let totalNetKg = 0;
    let hasNegativeNet = false;
    for (const row of rows) {
      const metrics = computeRowMetrics(row, unit);
      totalBags += metrics.bags;
      totalCones += metrics.cones;
      totalGrossKg += metrics.grossKg ?? 0;
      totalLessKg += metrics.lessKg;
      totalNetKg += metrics.netKg ?? 0;
      if (metrics.negativeNet) hasNegativeNet = true;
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
    () => rows.some((row) => !isBlankSendRow(row)),
    [rows],
  );

  const patchRow = useCallback((key: string, change: Partial<SendRowDraft>) => {
    setRows((current) =>
      current.map((row) => (row.key === key ? { ...row, ...change } : row)),
    );
    setRowErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }, []);

  const removeRow = useCallback((key: string) => {
    setRows((current) => current.filter((row) => row.key !== key));
    setRowErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }, []);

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

  const patchSheetDraft = useCallback((change: Partial<SendRowDraft>) => {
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
      if ("lessKg" in change || "manualLess" in change) {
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
    const issues = validateSendRow(rowSheet.draft, unit);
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
   * several rows are typed without closing and reopening the island.
   */
  const commitRowAndNext = () => {
    if (!rowSheet) return;
    // A rejected draft keeps the island and its errors.
    if (!commitRowSheet()) return;
    setRowSheet({ key: null, draft: createSendRow(), errors: {} });
  };

  const handleSubmit = () => {
    const print = printAfterSave.current;
    printAfterSave.current = false;
    if (locked) return;
    const nextHeader: {
      date?: string;
      dueDate?: string;
      jobWorkerId?: string;
    } = {};
    if (invalidDate || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      nextHeader.date = "Choose a valid send date.";
    }
    if (invalidDueDate) {
      nextHeader.dueDate = "Choose a valid due date.";
    }
    if (!jobWorkerId) nextHeader.jobWorkerId = "Choose a job worker.";
    const nextRows: Record<string, RowErrors> = {};
    for (const row of rows) {
      const issues = validateSendRow(row, unit);
      if (Object.values(issues).some(Boolean)) nextRows[row.key] = issues;
    }
    const nextRowsError = rows.length === 0 ? "Add at least one row." : null;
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

    const jobWorkerName =
      parties.find((party) => party.id === jobWorkerId)?.name ??
      initialDraft?.jobWorkerName ??
      "";
    const parsed = jobWorkSendFieldsSchema.safeParse({
      companyId,
      date,
      dueDate: dueDate || null,
      jobWorkerId,
      jobWorkerName,
      orderId,
      orderNo: orderId ? orderNo : "",
      remarks: remarks.trim(),
      closedManually: initialDraft?.closedManually ?? false,
      rows: rows.map((row) => ({
        key: row.key,
        sourceBatchId: row.sourceBatchId,
        boxNo: row.boxNo.trim(),
        lotNo: row.lotNo.trim(),
        denier: row.denier.trim(),
        colorId: row.colorId,
        colorLabel: row.colorId
          ? (colorNameById.get(row.colorId) ?? row.colorLabel)
          : "",
        bags: row.bags,
        cones: row.cones,
        // Weights save in kg whatever unit staff typed them in. An auto tare
        // is recomputed by the server, so only a hand-entered one is kept,
        // plus the tare a packed box already carries.
        grossKg: String(typedKg(row.grossKg, unit) ?? 0),
        lessKg: String(
          row.manualLess || row.sourceBatchId
            ? (typedKg(row.lessKg, unit) ?? 0)
            : 0,
        ),
      })),
    });
    if (!parsed.success) {
      toast.error("Check the job worker, rows and weights");
      return;
    }
    save(
      { fields: parsed.data, revision: initialDraft?.revision ?? null, reason },
      async (body, reference) => {
        const written = await saveOperationEntry(
          "job_work_send",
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
        toast.success(
          initialDraft ? "Job Work Challan updated" : "Job Work Challan saved",
          {
            description: `${jobWorkerName || "Job worker"} · ${fmtKg(totals.totalNetKg)} kg net`,
          },
        );
        if (print && savedId) {
          void readOperationRecord("job_work_send", companyId, savedId)
            .then(({ record }) => printJobWorkSendSlip(record))
            .catch(() => {
              toast.error("Could not print the Job Work Challan", {
                description:
                  "Open the Job Work Challan and print it from there.",
              });
            });
        }
      },
    );
  };

  useEnterToNext(formRef);

  return (
    <WorkPage
      id="job-work-send-form"
      width="wide"
      title={
        initialDraft
          ? `Edit Job Work Challan ${initialDraft.sendNo}`
          : "New Job Work Challan"
      }
      onBack={requestBack}
      backDisabled={locked}
      actionsClassName="form-page-actions"
      actions={
        <>
          <OperationSaveRecovery {...operationSave} />
          {!recovery && (
            <>
              {/* Wide leads with the packed-box launcher; phones keep it
                    beside Add loose row and the pinned bar holds saves only. */}
              {wide && pickableStock.length > 0 && (
                <PackedBoxPicker
                  boxes={pickableStock}
                  colorNameById={colorNameById}
                  onPick={addPackedBoxRows}
                  disabled={locked}
                  wide
                />
              )}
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
                Save &amp; print challan
              </Button>
              <LoadingButton
                type="submit"
                form="job-work-send-fields"
                loading={operationSave.busy === "write"}
                disabled={locked}
                onClick={() => {
                  printAfterSave.current = false;
                }}
              >
                {initialDraft ? "Save changes" : "Save Job Work Challan"}
              </LoadingButton>
            </>
          )}
        </>
      }
    >
      {dialog}
      <form
        ref={formRef}
        id="job-work-send-fields"
        className="work-page-form"
        noValidate
        inert={locked}
        onSubmit={(event) => {
          if (event.target !== event.currentTarget) return;
          event.preventDefault();
          handleSubmit();
        }}
      >
        <div className="receipt-details-grid">
          <DateField
            label="Send date"
            value={date}
            description={
              initialDraft
                ? `${initialDraft.sendNo} · financial year ${initialDraft.financialYear || "-"}`
                : nextNumber.data?.number
                  ? `Next: ${nextNumber.data.number}`
                  : undefined
            }
            error={headerErrors.date}
            onInvalidChange={setInvalidDate}
            required
            onChange={(value) => {
              setDate(value);
              setHeaderErrors((current) => ({ ...current, date: undefined }));
            }}
          />
          <DateField
            label="Due date"
            value={dueDate}
            optional
            error={headerErrors.dueDate}
            onInvalidChange={setInvalidDueDate}
            onChange={(value) => {
              setDueDate(value);
              setHeaderErrors((current) => ({
                ...current,
                dueDate: undefined,
              }));
            }}
          />
          <PickerField
            label="Job worker"
            value={jobWorkerId}
            options={jobWorkerOptions}
            placeholder="Choose job worker"
            error={headerErrors.jobWorkerId}
            required
            addLabel="Add job worker"
            onAdd={(name) => addParty(name).then((party) => party.id)}
            onChange={(id) => {
              setJobWorkerId(id);
              setHeaderErrors((current) => ({
                ...current,
                jobWorkerId: undefined,
              }));
            }}
          />
          <PickerField
            label="Order"
            value={orderId}
            options={orderOptions}
            placeholder="Link an order"
            description="An order never blocks a send."
            optional
            clearLabel="None"
            onChange={(id) => {
              setOrderId(id);
              setOrderNo(
                id
                  ? (orderOptions
                      .find((option) => option.id === id)
                      ?.name.split(" · ")[0] ?? "")
                  : "",
              );
            }}
            hasMore={orderPicker.hasMore}
            loadingMore={orderPicker.loadingMore}
            onLoadMore={orderPicker.onLoadMore}
            onSearchChange={orderPicker.onSearchChange}
          />
        </div>

        <div className="job-section">
          <div className="receipt-weights-head">
            <h2 className="job-detail-title">Rows</h2>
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
              aria-label="Send totals"
            >
              <div className="draft-total-cell">
                <span className="draft-total-label">Rows</span>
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
                  <TriangleAlert aria-hidden />A row has more tare than gross.
                  Check its weights.
                </p>
              )}
            </div>
          )}

          {rowsError && <FieldError id={rowsErrorId}>{rowsError}</FieldError>}

          {phone ? (
            rows.map((row, index) => {
              const metrics = computeRowMetrics(row, unit);
              const firstError = Object.values(
                rowErrors[row.key] ?? EMPTY_ROW_ERRORS,
              ).find(Boolean);
              const blank = isBlankSendRow(row);
              const colorText = row.colorId
                ? (colorNameById.get(row.colorId) ?? row.colorLabel)
                : "Undyed / Raw";
              return (
                <RowSummaryCard
                  key={row.key}
                  title={`Row ${index + 1}`}
                  label={`Row ${index + 1}`}
                  quantity={
                    metrics.netKg !== null
                      ? { value: fmtKg(metrics.netKg), unit: "kg net" }
                      : null
                  }
                  facts={
                    blank
                      ? []
                      : [
                          row.sourceBatchId && row.boxNo && `Box ${row.boxNo}`,
                          row.lotNo && `Lot ${row.lotNo}`,
                          row.denier || "No denier",
                          colorText,
                          metrics.cones > 0 && `${metrics.cones} cones`,
                        ]
                  }
                  emptyText="Box or lot, denier and weight not entered yet"
                  error={firstError}
                  editLabel={`Edit row ${index + 1}`}
                  onEdit={() =>
                    setRowSheet({
                      key: row.key,
                      draft: row,
                      errors: rowErrors[row.key] ?? EMPTY_ROW_ERRORS,
                    })
                  }
                  removeLabel={`Remove row ${index + 1}`}
                  onRemove={() => removeRow(row.key)}
                />
              );
            })
          ) : (
            <div className="entry-table-wrap">
              <table
                className="entry-table"
                aria-label="Rows"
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
                    <SendRowTableRow
                      key={row.key}
                      row={row}
                      index={index}
                      canRemove={rows.length > 1}
                      unit={unit}
                      qualityOptions={qualityOptions}
                      colorOptions={colorOptions}
                      errors={rowErrors[row.key] ?? EMPTY_ROW_ERRORS}
                      onPatch={patchRow}
                      onRemove={removeRow}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div
            className={
              phone
                ? "flex flex-wrap items-center gap-(--space-inline) self-start"
                : "entry-table-toolbar"
            }
          >
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-invalid={rowsError ? true : undefined}
              aria-describedby={rowsError ? rowsErrorId : undefined}
              onClick={() => {
                const next = createSendRow();
                if (phone) {
                  setRowSheet({ key: null, draft: next, errors: {} });
                } else {
                  setRows((current) => [...current, next]);
                  setRowsError(null);
                }
              }}
            >
              <Plus aria-hidden />
              Add loose row
            </Button>
            {/* Phones keep the launcher beside Add loose row; wide shows it on
                the page's top action row instead. */}
            {!wide && pickableStock.length > 0 && (
              <PackedBoxPicker
                boxes={pickableStock}
                colorNameById={colorNameById}
                onPick={addPackedBoxRows}
              />
            )}
          </div>
        </div>

        <div className="job-section">
          <DisclosureRow summary="Remarks" defaultOpen={Boolean(remarks)}>
            <Field>
              <FieldLabel htmlFor={remarksId} className="sr-only">
                Remarks
              </FieldLabel>
              <Textarea
                id={remarksId}
                rows={2}
                maxLength={1000}
                value={remarks}
                placeholder="Dyeing instructions or notes"
                onChange={(event) => setRemarks(event.target.value)}
              />
            </Field>
          </DisclosureRow>
          {initialDraft && (
            <Field>
              <FieldLabel htmlFor={reasonId}>Reason for changes</FieldLabel>
              <Input
                id={reasonId}
                value={reason}
                enterKeyHint="next"
                maxLength={1000}
                placeholder="What changed on this send"
                onChange={(event) => setReason(event.target.value)}
              />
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
                ? "Add row"
                : `Edit row ${rows.findIndex((row) => row.key === rowSheet.key) + 1}`
            }
            submitLabel={rowSheet?.key == null ? "Add row" : "Save changes"}
            onSubmit={commitRowSheet}
          >
            {rowSheet && (
              <SendRowInputs
                row={rowSheet.draft}
                unit={unit}
                qualityOptions={qualityOptions}
                colorOptions={colorOptions}
                errors={rowSheet.errors}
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

/** True while a row still holds nothing staff typed or picked. */
function isBlankSendRow(row: SendRowDraft): boolean {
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

export default JobWorkSendForm;
