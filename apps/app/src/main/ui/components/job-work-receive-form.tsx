import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useInfiniteQuery, useQueries, useQuery } from "@tanstack/react-query";
import { Plus, Trash, TriangleAlert } from "lucide-react";
import {
  packingBoxTareBreakdown,
  roundKg3,
  type TareBreakdown,
} from "@kataria-syntex/shared/packing-challan-core";
import {
  jobWorkReceiveFieldsSchema,
  type JobWorkReceiveFields,
  type JobWorkReceiveRecord,
  type JobWorkSendRecord,
  type TareItemSnapshot,
} from "@kataria-syntex/shared/packing-challan";
import {
  formatKgInput,
  isTooPreciseWeight,
  weightPrecisionError,
} from "@kataria-syntex/shared/weight";
import {
  fmtDay,
  fmtKg,
  fmtInt,
  foldSearch,
} from "@kataria-syntex/shared/format";
import { formatOrderNumber } from "@kataria-syntex/shared/orders-core";
import { randomId } from "@kataria-syntex/app-core/id";
import {
  readOperationRecord,
  saveOperationEntry,
} from "@kataria-syntex/app-core/operation-registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import {
  invalidateOperations,
  useOperationRegister,
} from "@/lib/operation-queries";
import { orderOptionsQuery } from "@/lib/orders-queries";
import { registerAccountKey } from "@/lib/query";
import { masterListQuery } from "@/lib/register-queries";
import { colorPickerOptions, qualityPickerOptions } from "@/lib/master-options";
import { useMasters } from "@/store/masters";
import { parseNumberField } from "@/store/draft-workspaces";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { DisclosureRow } from "@/ui/components/disclosure-row";
import { OperationSaveRecovery } from "@/ui/components/operation-save-recovery";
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
import { useEnterToNext } from "@/ui/hooks/use-enter-to-next";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useOperationSave } from "@/ui/hooks/use-operation-save";
import { cn } from "@/ui/lib/cn";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
import { animateRowRemoval } from "@/ui/hooks/use-added-row-motion";
import "@/ui/styles/job-work.css";
import "@/ui/styles/draft-forms.css";

type ReceiveRowDraft = JobWorkReceiveFields["rows"][number] & {
  /** Stock batch behind a packed row, carried from the record being edited. */
  batchId?: string | null;
};

type RowErrors = {
  boxNo?: string;
  lotNo?: string;
  denier?: string;
  bags?: string;
  cones?: string;
  grossKg?: string;
  baseTareKg?: string;
  lessKg?: string;
  netKg?: string;
  rejectNote?: string;
};

type ReceiveRowMetrics = {
  cones: number;
  grossKg: number | null;
  lessKg: number;
  netKg: number | null;
  negativeNet: boolean;
  breakdown: TareBreakdown;
};

const EMPTY_ROW_ERRORS: RowErrors = {};

function createReceiveRow(): ReceiveRowDraft {
  return {
    key: randomId(),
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
    isReject: false,
    rejectNote: "",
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

/** A typed kilogram weight rounded to 3 decimals; null when blank or invalid. */
function parseDraftKg(raw: string): number | null {
  if (isTooPreciseWeight(raw)) return null;
  const value = parseNumberField(raw);
  return value === null || Number.isNaN(value) ? null : roundKg3(value);
}

function receiveRowMetrics(
  row: ReceiveRowDraft,
  tareItems: readonly TareItemSnapshot[],
): ReceiveRowMetrics {
  const grossKg = parseDraftKg(row.grossKg);
  const rawCones = parseNumberField(row.cones);
  const cones =
    rawCones !== null &&
    !Number.isNaN(rawCones) &&
    Number.isInteger(rawCones) &&
    rawCones >= 0
      ? rawCones
      : 0;
  const breakdown = packingBoxTareBreakdown(row, tareItems);
  const netKg = grossKg === null ? null : breakdown.netKg;
  return {
    cones,
    grossKg,
    lessKg: breakdown.lessKg,
    netKg,
    negativeNet: grossKg !== null && netKg !== null && netKg < 0,
    breakdown,
  };
}

function tareInputValue(row: ReceiveRowDraft, breakdown: TareBreakdown) {
  if (row.lessKg !== null) return row.lessKg;
  return breakdown.mode === "formula" && breakdown.formulaLessKg > 0
    ? formatKgInput(breakdown.formulaLessKg)
    : "";
}

function validateReceiveRow(
  row: ReceiveRowDraft,
  tareItems: readonly TareItemSnapshot[],
  alreadyPacked: boolean,
): RowErrors {
  const issues: RowErrors = {};
  if (!row.denier.trim()) {
    issues.denier = "Choose a denier or quality.";
  }
  const weights = receiveRowMetrics(row, tareItems);
  if (isTooPreciseWeight(row.grossKg)) {
    issues.grossKg = weightPrecisionError();
  } else if (weights.grossKg === null || weights.grossKg <= 0) {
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
  if (
    weights.grossKg !== null &&
    weights.netKg !== null &&
    weights.netKg <= 0
  ) {
    issues.netKg = "Net weight must be above zero.";
  }
  const cones = row.cones.trim();
  if (cones && (!Number.isInteger(Number(cones)) || Number(cones) < 0)) {
    issues.cones = "Enter a whole number of cones.";
  }
  if (alreadyPacked && !cones) {
    issues.cones = "Packed cartons need a cone count.";
  }
  const bags = row.bags.trim();
  if (bags && (!Number.isInteger(Number(bags)) || Number(bags) < 0)) {
    issues.bags = "Enter a whole number of bags.";
  }
  return issues;
}

/** Orders as picker options, newest first. Shared by both job-work forms.
 *  Also hands back the page controls and search setter the picker wires up. */
export function useOrderOptions(companyId: string) {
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

/**
 * One row of the pending-send checklist: what went out, when and what still
 * waits at the worker. Selecting it links the receive to that send.
 */
function PendingSendOption({
  send,
  checked,
  onToggle,
}: {
  send: JobWorkSendRecord;
  checked: boolean;
  onToggle: (next: boolean) => void;
}) {
  const pendingKg = Math.max(
    0,
    send.totalNetKg - (send.receivedGoodKg ?? 0) - (send.receivedRejectKg ?? 0),
  );
  const lots = [
    ...new Set(send.rows.map((row) => row.lotNo).filter(Boolean)),
  ].join(", ");
  const deniers = [
    ...new Set(send.rows.map((row) => row.denier).filter(Boolean)),
  ].join(", ");
  return (
    <li>
      <label className="draft-pick-row">
        <Checkbox
          checked={checked}
          onChange={(event) => onToggle(event.target.checked)}
        />
        <span className="draft-pick-text">
          <span className="draft-pick-name">
            {send.sendNo} · {send.jobWorkerName}
          </span>
          <span className="draft-pick-facts">
            {[
              fmtDay(send.date),
              `${fmtKg(send.totalNetKg)} kg sent`,
              `${fmtKg(pendingKg)} kg pending`,
              `${fmtInt(send.totalCones)} cones`,
              lots || null,
              deniers || null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
      </label>
    </li>
  );
}

/** Shared row fields for the wide inline card and the phone bottom island. */
function ReceiveRowInputs({
  row,
  tareItems,
  alreadyPacked,
  locked = false,
  qualityOptions,
  colorOptions,
  errors,
  onChange,
}: {
  row: ReceiveRowDraft;
  tareItems: readonly TareItemSnapshot[];
  alreadyPacked: boolean;
  /** True when the row's packed box is already used on a challan. */
  locked?: boolean;
  qualityOptions: PickerOption[];
  colorOptions: PickerOption[];
  errors: RowErrors;
  onChange: (change: Partial<ReceiveRowDraft>) => void;
}) {
  const boxId = useId();
  const lotId = useId();
  const bagsId = useId();
  const conesId = useId();
  const grossId = useId();
  const baseId = useId();
  const lessId = useId();
  const netId = useId();
  const netErrorId = useId();
  const rejectId = useId();
  const weights = receiveRowMetrics(row, tareItems);
  const breakdown = weights.breakdown;
  const tareValue = tareInputValue(row, breakdown);
  const netProblem = Boolean(errors.netKg);
  // A net below zero is fixed in the weight staff can edit: the gross when
  // the tare is automatic, the direct tare otherwise.
  const grossInvalid =
    Boolean(errors.grossKg) || (netProblem && row.lessKg === null);
  const baseInvalid = Boolean(errors.baseTareKg);
  const lessInvalid =
    Boolean(errors.lessKg) || (netProblem && row.lessKg !== null);
  const describe = (...ids: (string | false)[]) =>
    ids.filter(Boolean).join(" ") || undefined;

  return (
    <div className="grid gap-(--space-grid)">
      <div className="job-field-grid">
        {alreadyPacked && (
          <Field>
            <FieldLabel htmlFor={boxId}>Box number</FieldLabel>
            <Input
              id={boxId}
              value={row.boxNo}
              readOnly={locked}
              data-readonly={locked ? "" : undefined}
              enterKeyHint="next"
              maxLength={32}
              placeholder="Auto when blank"
              className="tabular-nums"
              onChange={(event) => onChange({ boxNo: event.target.value })}
            />
          </Field>
        )}
        <Field data-invalid={Boolean(errors.lotNo) || undefined}>
          <FieldLabel htmlFor={lotId}>Lot number</FieldLabel>
          <Input
            id={lotId}
            value={row.lotNo}
            readOnly={locked}
            data-readonly={locked ? "" : undefined}
            enterKeyHint="next"
            maxLength={60}
            placeholder="e.g. KS-1048"
            className="tabular-nums"
            aria-invalid={Boolean(errors.lotNo) || undefined}
            onChange={(event) => onChange({ lotNo: event.target.value })}
          />
        </Field>
        <PickerField
          label="Denier / quality"
          value={row.denier || null}
          options={qualityOptions}
          placeholder="Choose denier"
          error={errors.denier}
          required
          disabled={locked}
          onChange={(denier) => onChange({ denier: denier ?? "" })}
        />
        <PickerField
          label="Color"
          value={row.colorId}
          options={colorOptions}
          placeholder="Undyed / Raw"
          optional
          disabled={locked}
          clearLabel="Undyed / Raw"
          onChange={(colorId) =>
            onChange({
              colorId,
              colorLabel: colorId
                ? (colorOptions.find((option) => option.id === colorId)?.name ??
                  "")
                : "",
            })
          }
        />
      </div>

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
            value={row.grossKg}
            aria-invalid={grossInvalid || undefined}
            aria-describedby={describe(
              Boolean(errors.grossKg) && `${grossId}-error`,
              netProblem && row.lessKg === null && netErrorId,
            )}
            onChange={(grossKg) => onChange({ grossKg })}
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
            value={row.baseTareKg}
            aria-invalid={baseInvalid || undefined}
            aria-describedby={errors.baseTareKg ? `${baseId}-error` : undefined}
            onChange={(baseTareKg) => onChange({ baseTareKg })}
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
                netProblem && row.lessKg !== null && netErrorId,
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
      </div>

      <div className="draft-field-grid-3">
        <Field data-invalid={netProblem || undefined}>
          <FieldLabel htmlFor={netId}>Net weight</FieldLabel>
          <output
            id={netId}
            className="draft-derived-value"
            data-invalid={weights.negativeNet || netProblem ? "" : undefined}
            data-placeholder={weights.netKg === null ? "" : undefined}
            aria-live="polite"
          >
            <span>{weights.netKg === null ? "-" : fmtKg(weights.netKg)}</span>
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
            readOnly={locked}
            data-readonly={locked ? "" : undefined}
            value={row.bags}
            aria-invalid={Boolean(errors.bags) || undefined}
            onChange={(bags) => onChange({ bags })}
          />
          {errors.bags && <FieldError>{errors.bags}</FieldError>}
        </Field>
        <Field data-invalid={Boolean(errors.cones) || undefined}>
          <FieldLabel htmlFor={conesId} required={alreadyPacked}>
            Cones
          </FieldLabel>
          <UnitSuffixInput
            id={conesId}
            suffix="cones"
            inputMode="numeric"
            readOnly={locked}
            data-readonly={locked ? "" : undefined}
            value={row.cones}
            aria-invalid={Boolean(errors.cones) || undefined}
            onChange={(cones) => onChange({ cones })}
          />
          {errors.cones && <FieldError>{errors.cones}</FieldError>}
        </Field>
      </div>

      <div className="grid gap-(--space-inline)">
        <label className="job-check">
          <Checkbox
            checked={row.isReject}
            disabled={locked}
            onChange={(event) => onChange({ isReject: event.target.checked })}
          />
          Mark as reject
        </label>
        {row.isReject && (
          <Field>
            <FieldLabel htmlFor={rejectId}>Reject note</FieldLabel>
            <Input
              id={rejectId}
              value={row.rejectNote}
              readOnly={locked}
              data-readonly={locked ? "" : undefined}
              enterKeyHint="next"
              maxLength={160}
              placeholder="e.g. oil stain"
              onChange={(event) => onChange({ rejectNote: event.target.value })}
            />
          </Field>
        )}
      </div>
    </div>
  );
}

/**
 * One row of the wide entry table: every control sits in its own cell under
 * the column header, so the Rows section reads as a single compact table
 * instead of stacked cards. Phone keeps the RowSummaryCard + RowSheetDialog
 * flow, which still renders ReceiveRowInputs.
 */
const ReceiveEntryRow = memo(function ReceiveEntryRow({
  row,
  index,
  canRemove,
  locked = false,
  tareItems,
  alreadyPacked,
  qualityOptions,
  colorOptions,
  errors,
  onPatch,
  onRemove,
}: {
  row: ReceiveRowDraft;
  index: number;
  canRemove: boolean;
  /** True when the row's packed box is already used on a challan. */
  locked?: boolean;
  tareItems: readonly TareItemSnapshot[];
  alreadyPacked: boolean;
  qualityOptions: PickerOption[];
  colorOptions: PickerOption[];
  errors: RowErrors;
  onPatch: (key: string, change: Partial<ReceiveRowDraft>) => void;
  onRemove: (key: string) => void;
}) {
  const boxId = useId();
  const lotId = useId();
  const bagsId = useId();
  const conesId = useId();
  const grossId = useId();
  const baseId = useId();
  const lessId = useId();
  const netId = useId();
  const netErrorId = useId();
  const rejectId = useId();
  const weights = receiveRowMetrics(row, tareItems);
  const breakdown = weights.breakdown;
  const tareValue = tareInputValue(row, breakdown);
  const netProblem = Boolean(errors.netKg);
  const netInvalid = weights.negativeNet || netProblem;
  // A net below zero is fixed in the weight staff can edit: the gross when
  // the tare is automatic, the direct tare otherwise.
  const grossInvalid =
    Boolean(errors.grossKg) || (netProblem && row.lessKg === null);
  const baseInvalid = Boolean(errors.baseTareKg);
  const lessInvalid =
    Boolean(errors.lessKg) || (netProblem && row.lessKg !== null);
  const describe = (...ids: (string | false)[]) =>
    ids.filter(Boolean).join(" ") || undefined;
  const rowLabel = `Row ${index + 1}`;
  const onChange = (change: Partial<ReceiveRowDraft>) =>
    onPatch(row.key, change);
  // Base columns plus the conditional Box # column, for the reject-note
  // sub-row. A lone row cannot be removed, so the table drops its trailing
  // actions column (data-actions="none") and the sub-row spans one column
  // fewer to match.
  const colSpan = (alreadyPacked ? 13 : 12) - (canRemove ? 0 : 1);
  return (
    <Fragment>
      <tr className="entry-row" aria-label={rowLabel}>
        <td>
          <div className="entry-row-index">
            <span>{index + 1}</span>
            {row.isReject && (
              <Badge variant="warning" className="status-badge">
                Reject
              </Badge>
            )}
            {locked && (
              <Badge variant="secondary" className="status-badge">
                Used on a challan
              </Badge>
            )}
          </div>
        </td>
        {alreadyPacked && (
          <td>
            <Input
              id={boxId}
              aria-label={`Box number, ${rowLabel}`}
              value={row.boxNo}
              readOnly={locked}
              data-readonly={locked ? "" : undefined}
              enterKeyHint="next"
              maxLength={32}
              placeholder="Auto when blank"
              className="tabular-nums"
              onChange={(event) => onChange({ boxNo: event.target.value })}
            />
          </td>
        )}
        <td>
          <Input
            id={lotId}
            aria-label={`Lot number, ${rowLabel}`}
            value={row.lotNo}
            readOnly={locked}
            data-readonly={locked ? "" : undefined}
            enterKeyHint="next"
            maxLength={60}
            placeholder="e.g. KS-1048"
            className="tabular-nums"
            aria-invalid={Boolean(errors.lotNo) || undefined}
            aria-describedby={errors.lotNo ? `${lotId}-error` : undefined}
            onChange={(event) => onChange({ lotNo: event.target.value })}
          />
          {errors.lotNo && (
            <FieldError id={`${lotId}-error`}>{errors.lotNo}</FieldError>
          )}
        </td>
        <td>
          <PickerField
            label="Denier / quality"
            accessibleLabel={`Denier / quality, ${rowLabel}`}
            hideLabel
            value={row.denier || null}
            options={qualityOptions}
            placeholder="Choose denier"
            error={errors.denier}
            required
            disabled={locked}
            onChange={(denier) => onChange({ denier: denier ?? "" })}
          />
        </td>
        <td>
          <PickerField
            label="Color"
            accessibleLabel={`Color, ${rowLabel}`}
            hideLabel
            value={row.colorId}
            options={colorOptions}
            placeholder="Undyed / Raw"
            optional
            disabled={locked}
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
        </td>
        <td className="entry-cell-num">
          <WeightInput
            id={grossId}
            label="Gross weight"
            aria-label={`Gross weight, ${rowLabel}`}
            showUnit
            readOnly={locked}
            data-readonly={locked ? "" : undefined}
            required
            value={row.grossKg}
            aria-invalid={grossInvalid || undefined}
            aria-describedby={describe(
              Boolean(errors.grossKg) && `${grossId}-error`,
              netProblem && row.lessKg === null && netErrorId,
            )}
            onChange={(grossKg) => onChange({ grossKg })}
          />
          {errors.grossKg && (
            <FieldError id={`${grossId}-error`}>{errors.grossKg}</FieldError>
          )}
        </td>
        <td className="entry-cell-num">
          <UnitSuffixInput
            id={baseId}
            aria-label={`Base tare, ${rowLabel}`}
            suffix="kg"
            inputMode="decimal"
            placeholder="0"
            readOnly={locked}
            data-readonly={locked ? "" : undefined}
            value={row.baseTareKg}
            aria-invalid={baseInvalid || undefined}
            aria-describedby={errors.baseTareKg ? `${baseId}-error` : undefined}
            onChange={(baseTareKg) => onChange({ baseTareKg })}
          />
          {errors.baseTareKg && (
            <FieldError id={`${baseId}-error`}>{errors.baseTareKg}</FieldError>
          )}
        </td>
        <td className="entry-cell-num">
          <div className="tare-input-wrap">
            <UnitSuffixInput
              id={lessId}
              aria-label={`Tare weight, ${rowLabel}`}
              suffix="kg"
              inputMode="decimal"
              placeholder="0"
              readOnly={locked}
              data-readonly={locked ? "" : undefined}
              value={tareValue}
              aria-invalid={lessInvalid || undefined}
              aria-describedby={describe(
                Boolean(errors.lessKg) && `${lessId}-error`,
                netProblem && row.lessKg !== null && netErrorId,
              )}
              onChange={(lessKg) => onChange({ lessKg })}
            />
            <TareBreakdownTrigger
              breakdown={breakdown}
              label={`Tare breakdown, ${rowLabel}`}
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
        </td>
        <td>
          <output
            id={netId}
            className={cn(
              "entry-cell-derived gap-(--space-1)",
              weights.netKg === null && "text-muted-foreground",
              netInvalid && "text-destructive",
            )}
            data-invalid={netInvalid ? "" : undefined}
            data-placeholder={weights.netKg === null ? "" : undefined}
            aria-live="polite"
          >
            <span>{weights.netKg === null ? "-" : fmtKg(weights.netKg)}</span>
            <span className="draft-derived-unit">kg</span>
          </output>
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
            readOnly={locked}
            data-readonly={locked ? "" : undefined}
            value={row.bags}
            aria-invalid={Boolean(errors.bags) || undefined}
            aria-describedby={errors.bags ? `${bagsId}-error` : undefined}
            onChange={(bags) => onChange({ bags })}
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
            readOnly={locked}
            data-readonly={locked ? "" : undefined}
            required={alreadyPacked}
            aria-required={alreadyPacked}
            value={row.cones}
            aria-invalid={Boolean(errors.cones) || undefined}
            aria-describedby={errors.cones ? `${conesId}-error` : undefined}
            onChange={(cones) => onChange({ cones })}
          />
          {errors.cones && (
            <FieldError id={`${conesId}-error`}>{errors.cones}</FieldError>
          )}
        </td>
        <td>
          <div className="entry-cell-check">
            <Checkbox
              checked={row.isReject}
              disabled={locked}
              aria-label="Mark as reject"
              onChange={(event) => onChange({ isReject: event.target.checked })}
            />
          </div>
        </td>
        <td className="entry-cell-actions">
          {canRemove && !locked && (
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
      {row.isReject && (
        <tr className="entry-row-sub">
          <td colSpan={colSpan}>
            <Field>
              <FieldLabel htmlFor={rejectId}>Reject note</FieldLabel>
              <Input
                id={rejectId}
                value={row.rejectNote}
                readOnly={locked}
                data-readonly={locked ? "" : undefined}
                enterKeyHint="next"
                maxLength={160}
                placeholder="e.g. oil stain"
                aria-invalid={Boolean(errors.rejectNote) || undefined}
                aria-describedby={
                  errors.rejectNote ? `${rejectId}-error` : undefined
                }
                onChange={(event) =>
                  onChange({ rejectNote: event.target.value })
                }
              />
              {errors.rejectNote && (
                <FieldError id={`${rejectId}-error`}>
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

type RowSheetState = {
  key: string | null;
  draft: ReceiveRowDraft;
  errors: RowErrors;
};

export function JobWorkReceiveForm({
  companyId,
  initialDraft,
  lockedBoxIds = [],
  initialSendId = null,
  onBack,
  onSaved,
}: {
  companyId: string;
  initialDraft: JobWorkReceiveRecord | null;
  /** Batch ids of packed boxes already used on a challan; their rows lock. */
  lockedBoxIds?: readonly string[];
  /** `?sendId` from a deep link or a send's Receive back action. */
  initialSendId?: string | null;
  onBack: () => void;
  onSaved: () => void;
}) {
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const operationSave = useOperationSave("job_work_receive");
  const { save, locked, recovery } = operationSave;
  const parties = useMasters((state) => state.parties);
  const addParty = useMasters((state) => state.addParty);
  const qualities = useMasters((state) => state.qualities);

  const colorsQuery = useQuery({
    ...masterListQuery(account, "color"),
    enabled: Boolean(account),
  });
  const taresQuery = useQuery({
    ...masterListQuery(account, "tare_item"),
    enabled: Boolean(account),
  });
  const orderPicker = useOrderOptions(companyId);
  const orderOptions = orderPicker.options;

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
  const [jobWorkerId, setJobWorkerId] = useState<string | null>(
    initialDraft?.jobWorkerId ?? null,
  );
  const [workerChallanNo, setWorkerChallanNo] = useState(
    initialDraft?.workerChallanNo ?? "",
  );
  const [orderId, setOrderId] = useState<string | null>(
    initialDraft?.orderId ?? null,
  );
  const [orderNo, setOrderNo] = useState(initialDraft?.orderNo ?? "");
  const [sendLinks, setSendLinks] = useState<
    { sendId: string; sendNo: string }[]
  >(() =>
    initialDraft?.sendLinks.length
      ? initialDraft.sendLinks.map((link) => ({ ...link }))
      : initialSendId
        ? [{ sendId: initialSendId, sendNo: "" }]
        : [],
  );
  const [closeLinkedSends, setCloseLinkedSends] = useState(
    initialDraft?.closeLinkedSends ?? false,
  );
  const [alreadyPacked, setAlreadyPacked] = useState(
    initialDraft?.alreadyPacked ?? false,
  );
  const [remarks, setRemarks] = useState(initialDraft?.remarks ?? "");
  const [reason, setReason] = useState("");
  const [tareItems, setTareItems] = useState<TareItemSnapshot[]>(
    () => initialDraft?.tareItems ?? [],
  );
  const [rows, setRows] = useState<ReceiveRowDraft[]>(() =>
    initialDraft?.rows.length
      ? initialDraft.rows
      : phoneAtMount()
        ? []
        : [createReceiveRow()],
  );
  const [headerErrors, setHeaderErrors] = useState<{
    date?: string;
    jobWorkerId?: string;
  }>({});
  const [rowErrors, setRowErrors] = useState<Record<string, RowErrors>>({});
  const [rowsError, setRowsError] = useState<string | null>(null);
  const [rowSheet, setRowSheet] = useState<RowSheetState | null>(null);

  // A packed box already used on a challan keeps its row read-only: the
  // challan reads the same batch, so editing here would desync the two.
  const lockedSet = useMemo(() => new Set(lockedBoxIds), [lockedBoxIds]);
  const isRowLocked = useCallback(
    (row: ReceiveRowDraft) => row.batchId != null && lockedSet.has(row.batchId),
    [lockedSet],
  );
  const hasLockedRows = useMemo(
    () => rows.some(isRowLocked),
    [rows, isRowLocked],
  );

  // Pending sends at the chosen worker, newest first. The link checklist and
  // the difference summary read the same records.
  const sendsQuery = useOperationRegister("job_work_send", companyId, {
    jobWorker: jobWorkerId ?? undefined,
    pendingOnly: true,
    sort: "date",
    direction: "desc",
  });
  const pendingSends = useMemo(
    () => sendsQuery.data?.pages.flatMap((page) => page.records) ?? [],
    [sendsQuery.data],
  );
  // A lightweight local filter narrows the loaded pending sends by number,
  // worker, lot or denier.
  const [sendFilter, setSendFilter] = useState("");
  const filteredPendingSends = useMemo(() => {
    const needle = foldSearch(sendFilter.trim());
    if (!needle) return pendingSends;
    return pendingSends.filter((send) =>
      foldSearch(
        [
          send.sendNo,
          send.jobWorkerName,
          ...send.rows.map((row) => row.lotNo),
          ...send.rows.map((row) => row.denier),
        ].join(" "),
      ).includes(needle),
    );
  }, [pendingSends, sendFilter]);

  // Every linked send reads back by id, so a prefill link works before the
  // register page holding it loads and the summary has the real sent weight.
  const linkQueries = useQueries({
    queries: sendLinks.map((link) => ({
      queryKey: [
        "operations",
        account,
        companyId,
        "job_work_send",
        link.sendId,
      ],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        readOperationRecord("job_work_send", companyId, link.sendId, signal),
      enabled: Boolean(account && companyId),
      staleTime: 30_000,
    })),
  });
  const linkedRecords = useMemo(
    () =>
      linkQueries.flatMap((query) =>
        query.data?.record ? [query.data.record] : [],
      ),
    [linkQueries],
  );
  const recordById = useMemo(
    () => new Map(linkedRecords.map((record) => [record.id, record])),
    [linkedRecords],
  );

  const applySendDefaults = useCallback(
    (send: JobWorkSendRecord) => {
      if (!jobWorkerId) setJobWorkerId(send.jobWorkerId);
      if (!orderId && send.orderId) {
        setOrderId(send.orderId);
        setOrderNo(send.orderNo);
      }
      const first = send.rows[0];
      if (!first) return;
      // A phone entry starts with no rows, so a linked send opens one row
      // carrying its defaults instead of leaving the list empty.
      if (rows.length === 0) {
        setRows([
          {
            ...createReceiveRow(),
            lotNo: first.lotNo,
            denier: first.denier,
            colorId: first.colorId,
            colorLabel: first.colorLabel,
          },
        ]);
        setRowsError(null);
        return;
      }
      setRows((current) => {
        const row = current.length === 1 ? current[0] : undefined;
        if (!row || !isBlankReceiveRow(row)) return current;
        return [
          {
            ...row,
            lotNo: row.lotNo || first.lotNo,
            denier: row.denier || first.denier,
            colorId: row.colorId ?? first.colorId,
            colorLabel: row.colorLabel || first.colorLabel,
            // The send's box number stays behind: an already-packed receive
            // leaves boxNo blank so the server assigns a fresh unique one.
          },
        ];
      });
    },
    [jobWorkerId, orderId, rows],
  );

  // A send deep link fills its number and defaults once it reads back.
  const appliedInitialSend = useRef(false);
  const prefillBaseline = useRef(false);
  useEffect(() => {
    if (appliedInitialSend.current || !initialSendId) return;
    const record = recordById.get(initialSendId);
    if (!record) return;
    appliedInitialSend.current = true;
    prefillBaseline.current = true;
    setSendLinks((current) =>
      current.map((link) =>
        link.sendId === record.id
          ? { ...link, sendNo: link.sendNo || record.sendNo }
          : link,
      ),
    );
    applySendDefaults(record);
  }, [initialSendId, recordById, applySendDefaults]);

  const toggleSend = (send: JobWorkSendRecord, next: boolean) => {
    setSendLinks((current) =>
      next
        ? [...current, { sendId: send.id, sendNo: send.sendNo }]
        : current.filter((link) => link.sendId !== send.id),
    );
    if (next) applySendDefaults(send);
  };

  const snapshot = useMemo(
    () => [
      date,
      jobWorkerId,
      workerChallanNo,
      orderId,
      orderNo,
      sendLinks,
      closeLinkedSends,
      alreadyPacked,
      tareItems,
      remarks,
      rows,
      reason,
    ],
    [
      date,
      jobWorkerId,
      workerChallanNo,
      orderId,
      orderNo,
      sendLinks,
      closeLinkedSends,
      alreadyPacked,
      tareItems,
      remarks,
      rows,
      reason,
    ],
  );
  const [baseline, setBaseline] = useState(snapshot);
  // A send deep link fills the draft as it opens it, so the settled draft is
  // the starting point the discard guard compares against.
  useEffect(() => {
    if (!prefillBaseline.current) return;
    prefillBaseline.current = false;
    setBaseline(snapshot);
  }, [snapshot]);
  const { requestBack, dialog } = useDiscardGuard(
    isSnapshotDirty(baseline, snapshot),
    onBack,
  );
  const { confirm, dialog: closeConfirmDialog } = useConfirm();
  const closeConfirmOpenRef = useRef(false);

  const phone = useFormFactor();
  const formRef = useRef<HTMLFormElement>(null);
  const createdIdRef = useRef<string | null>(null);
  const workerChallanId = useId();
  const remarksId = useId();
  const reasonId = useId();
  const rowsErrorId = useId();

  const totals = useMemo(() => {
    let goodKg = 0;
    let rejectKg = 0;
    let cones = 0;
    let grossKg = 0;
    let lessKg = 0;
    let hasNegativeNet = false;
    for (const row of rows) {
      const weights = receiveRowMetrics(row, tareItems);
      cones += weights.cones;
      if (weights.grossKg === null || weights.netKg === null) continue;
      if (row.isReject) rejectKg += weights.netKg;
      else goodKg += weights.netKg;
      grossKg += weights.grossKg;
      lessKg += weights.lessKg;
      if (weights.negativeNet) hasNegativeNet = true;
    }
    return {
      goodKg: roundKg3(goodKg),
      rejectKg: roundKg3(rejectKg),
      cones,
      grossKg: roundKg3(grossKg),
      lessKg: roundKg3(lessKg),
      netKg: roundKg3(goodKg + rejectKg),
      hasNegativeNet,
    };
  }, [rows, tareItems]);

  const sentKg = useMemo(
    () => roundKg3(linkedRecords.reduce((sum, row) => sum + row.totalNetKg, 0)),
    [linkedRecords],
  );
  const linkedPendingKg = useMemo(
    () =>
      roundKg3(
        linkedRecords.reduce(
          (sum, row) =>
            sum +
            Math.max(
              0,
              row.totalNetKg -
                (row.receivedGoodKg ?? 0) -
                (row.receivedRejectKg ?? 0),
            ),
          0,
        ),
      ),
    [linkedRecords],
  );
  const sentCones = useMemo(
    () => linkedRecords.reduce((sum, row) => sum + row.totalCones, 0),
    [linkedRecords],
  );
  // On edit the linked sends already credited this saved receive, so add that
  // credit back to read the pending figure this draft is filling. Each send's
  // hydrated credit is capped at what it can hold, so an over-received saved
  // receive only adds back the weight the sends actually credited, and saved
  // sends still linked stay credited when another send is added or removed.
  const savedCreditKg = useMemo(() => {
    if (!initialDraft) return 0;
    const savedSendIds = new Set(
      initialDraft.sendLinks.map((link) => link.sendId),
    );
    const keptSavedCredit = linkedRecords.reduce(
      (sum, row) =>
        savedSendIds.has(row.id)
          ? sum + (row.receivedGoodKg ?? 0) + (row.receivedRejectKg ?? 0)
          : sum,
      0,
    );
    return roundKg3(Math.min(initialDraft.totalNetKg, keptSavedCredit));
  }, [initialDraft, linkedRecords]);
  const pendingBeforeReceiveKg = roundKg3(linkedPendingKg + savedCreditKg);
  const stillPendingKg = roundKg3(
    Math.max(0, pendingBeforeReceiveKg - totals.netKg),
  );
  const linksSettled =
    sendLinks.length > 0 &&
    linkQueries.every((query) => query.isSuccess && !query.isFetching);
  const linksError =
    sendLinks.length > 0 && linkQueries.some((query) => query.isError);
  const closeNeedsPendingCheck =
    closeLinkedSends && sendLinks.length > 0 && !linksSettled;
  const overReceived =
    linksSettled &&
    (totals.netKg > pendingBeforeReceiveKg || totals.netKg > sentKg);
  const closeWithPending =
    linksSettled &&
    closeLinkedSends &&
    sendLinks.length > 0 &&
    stillPendingKg > 0;

  const hasRowValues = useMemo(
    () => rows.some((row) => !isBlankReceiveRow(row)),
    [rows],
  );

  const patchRow = useCallback(
    (key: string, change: Partial<ReceiveRowDraft>) => {
      setRows((current) =>
        current.map((row) =>
          row.key === key && !isRowLocked(row) ? { ...row, ...change } : row,
        ),
      );
      setRowErrors((current) => {
        if (!current[key]) return current;
        const next = { ...current };
        delete next[key];
        return next;
      });
    },
    [isRowLocked],
  );

  const removeRow = useCallback(
    (key: string) => {
      setRows((current) =>
        current.filter((row) => row.key !== key || isRowLocked(row)),
      );
      setRowErrors((current) => {
        if (!current[key]) return current;
        const next = { ...current };
        delete next[key];
        return next;
      });
    },
    [isRowLocked],
  );

  const patchSheetDraft = useCallback(
    (change: Partial<ReceiveRowDraft>) => {
      setRowSheet((current) => {
        if (!current || isRowLocked(current.draft)) return current;
        const cleared = { ...current.errors };
        if ("boxNo" in change) cleared.boxNo = undefined;
        if ("lotNo" in change) cleared.lotNo = undefined;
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
        if ("rejectNote" in change) cleared.rejectNote = undefined;
        return {
          ...current,
          draft: { ...current.draft, ...change },
          errors: cleared,
        };
      });
    },
    [isRowLocked],
  );

  const commitRowSheet = () => {
    if (!rowSheet) return false;
    // A locked row keeps its saved values; the sheet just closes.
    if (isRowLocked(rowSheet.draft)) return true;
    const issues = validateReceiveRow(rowSheet.draft, tareItems, alreadyPacked);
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
    // A rejected draft keeps the island and its errors; a locked row only
    // closes the island, so it never reaches this button.
    if (!commitRowSheet()) return;
    setRowSheet({ key: null, draft: createReceiveRow(), errors: {} });
  };

  const handleSubmit = () => {
    if (locked) return;
    const nextHeader: { date?: string; jobWorkerId?: string } = {};
    if (invalidDate || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      nextHeader.date = "Choose a valid receive date.";
    }
    if (!jobWorkerId) nextHeader.jobWorkerId = "Choose a job worker.";
    const nextRows: Record<string, RowErrors> = {};
    for (const row of rows) {
      const issues = validateReceiveRow(row, tareItems, alreadyPacked);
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

    if (closeLinkedSends && sendLinks.length > 0 && !linksSettled) {
      toast.error(
        linksError
          ? "Could not check pending weight"
          : "Still checking pending weight",
        {
          description: linksError
            ? "Try again before closing the linked Job Work Challans."
            : "Wait for the linked sends to load, then save again.",
        },
      );
      return;
    }

    const jobWorkerName =
      parties.find((party) => party.id === jobWorkerId)?.name ??
      initialDraft?.jobWorkerName ??
      "";
    const parsed = jobWorkReceiveFieldsSchema.safeParse({
      companyId,
      date,
      jobWorkerId,
      jobWorkerName,
      workerChallanNo: workerChallanNo.trim(),
      orderId,
      orderNo: orderId ? orderNo : "",
      sendLinks: sendLinks.map((link) => ({
        sendId: link.sendId,
        sendNo: link.sendNo || recordById.get(link.sendId)?.sendNo || "",
      })),
      closeLinkedSends,
      alreadyPacked,
      tareItems,
      remarks: remarks.trim(),
      rows: rows.map((row) => ({
        key: row.key,
        boxNo: row.boxNo.trim(),
        lotNo: row.lotNo.trim(),
        denier: row.denier.trim(),
        colorId: row.colorId,
        colorLabel: row.colorLabel,
        bags: row.bags,
        cones: row.cones,
        grossKg: formatKgInput(parseDraftKg(row.grossKg) ?? 0),
        baseTareKg:
          row.baseTareKg.trim() === ""
            ? ""
            : formatKgInput(parseDraftKg(row.baseTareKg) ?? 0),
        lessKg:
          row.lessKg === null
            ? null
            : row.lessKg.trim() === ""
              ? ""
              : formatKgInput(parseDraftKg(row.lessKg) ?? 0),
        isReject: row.isReject,
        rejectNote: row.rejectNote,
      })),
    });
    if (!parsed.success) {
      toast.error("Check the job worker, linked sends and row weights");
      return;
    }
    const writeReceive = () =>
      save(
        {
          fields: parsed.data,
          revision: initialDraft?.revision ?? null,
          reason,
        },
        async (body, reference) => {
          const written = await saveOperationEntry(
            "job_work_receive",
            body,
            initialDraft?.id ?? null,
            reference,
          );
          createdIdRef.current = written.id;
          return written;
        },
        () => {
          onSaved();
          void invalidateOperations(companyId).catch(() => undefined);
          toast.success(initialDraft ? "Receive updated" : "Receive saved", {
            description: `${jobWorkerName || "Job worker"} · ${fmtKg(totals.goodKg)} kg good${totals.rejectKg > 0 ? ` · ${fmtKg(totals.rejectKg)} kg reject` : ""}`,
          });
        },
      );
    if (closeWithPending) {
      if (closeConfirmOpenRef.current) return;
      closeConfirmOpenRef.current = true;
      void confirm({
        title: "Close linked Job Work Challans?",
        description: `${fmtKg(stillPendingKg)} kg is still pending at the worker after this receive. Closing the linked Job Work Challans is still allowed.`,
        confirmLabel: "Close and save receive",
      }).then((confirmed) => {
        closeConfirmOpenRef.current = false;
        if (confirmed) writeReceive();
      });
      return;
    }
    writeReceive();
  };

  useEnterToNext(formRef);

  const addRowButton = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="self-start"
      aria-invalid={rowsError ? true : undefined}
      aria-describedby={rowsError ? rowsErrorId : undefined}
      onClick={() => {
        const next = createReceiveRow();
        if (phone) {
          setRowSheet({ key: null, draft: next, errors: {} });
        } else {
          setRows((current) => [...current, next]);
          setRowsError(null);
        }
      }}
    >
      <Plus aria-hidden />
      Add row
    </Button>
  );

  return (
    <WorkPage
      id="job-work-receive-form"
      width="wide"
      title={
        initialDraft
          ? `Edit receive ${initialDraft.receiveNo}`
          : "Receive from job worker"
      }
      onBack={requestBack}
      backDisabled={locked}
      actions={
        <>
          <OperationSaveRecovery {...operationSave} />
          {!recovery && (
            <LoadingButton
              type="submit"
              form="job-work-receive-fields"
              loading={operationSave.busy === "write"}
              disabled={locked}
            >
              {initialDraft ? "Save changes" : "Save receive"}
            </LoadingButton>
          )}
        </>
      }
    >
      {dialog}
      {closeConfirmDialog}
      <form
        ref={formRef}
        id="job-work-receive-fields"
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
            label="Receive date"
            value={date}
            description={
              initialDraft
                ? `${initialDraft.receiveNo} · financial year ${initialDraft.financialYear || "-"}`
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
          <Field>
            <FieldLabel htmlFor={workerChallanId}>Worker challan no</FieldLabel>
            <Input
              id={workerChallanId}
              value={workerChallanNo}
              enterKeyHint="next"
              maxLength={60}
              onChange={(event) => setWorkerChallanNo(event.target.value)}
            />
          </Field>
          <PickerField
            label="Order"
            value={orderId}
            options={orderOptions}
            placeholder="Link an order"
            description="An order never blocks a receive."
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
          <DisclosureRow
            summary={
              sendLinks.length
                ? `Linked sends (${sendLinks.length})`
                : "Link pending sends"
            }
            defaultOpen={sendLinks.length > 0}
          >
            <p className="job-field-hint">
              {jobWorkerId
                ? "Only sends still pending at this job worker are listed."
                : "Choose a job worker to narrow the list, or pick any pending send."}
            </p>
            {sendLinks.length > 0 && (
              <ul className="job-list" aria-label="Linked sends">
                {sendLinks.map((link) => (
                  <li key={link.sendId}>
                    <span className="job-list-name">
                      {link.sendNo ||
                        recordById.get(link.sendId)?.sendNo ||
                        "Linked send"}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setSendLinks((current) =>
                          current.filter(
                            (entry) => entry.sendId !== link.sendId,
                          ),
                        )
                      }
                    >
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {sendsQuery.isPending ? (
              <p className="job-detail-empty" role="status">
                Loading pending sends…
              </p>
            ) : sendsQuery.isError ? (
              <ScreenNotice tone="error">
                Could not load pending sends.
              </ScreenNotice>
            ) : pendingSends.length === 0 ? (
              <p className="job-detail-empty">
                No pending sends at this job worker.
              </p>
            ) : (
              <>
                <Input
                  type="search"
                  value={sendFilter}
                  placeholder="Filter by send no, lot or denier"
                  aria-label="Filter pending sends"
                  autoComplete="off"
                  enterKeyHint="search"
                  maxLength={160}
                  onChange={(event) => setSendFilter(event.target.value)}
                />
                {filteredPendingSends.length === 0 ? (
                  <p className="job-detail-empty">
                    No pending sends match this filter.
                  </p>
                ) : (
                  <ul className="draft-pick-list">
                    {filteredPendingSends.map((send) => (
                      <PendingSendOption
                        key={send.id}
                        send={send}
                        checked={sendLinks.some(
                          (link) => link.sendId === send.id,
                        )}
                        onToggle={(next) => toggleSend(send, next)}
                      />
                    ))}
                  </ul>
                )}
                {sendsQuery.hasNextPage && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={sendsQuery.isFetchingNextPage}
                    onClick={() => void sendsQuery.fetchNextPage()}
                  >
                    {sendsQuery.isFetchingNextPage
                      ? "Loading…"
                      : "Load more pending sends"}
                  </Button>
                )}
              </>
            )}
            {sendLinks.length > 0 && (
              <>
                <label className="job-check">
                  <Checkbox
                    checked={closeLinkedSends}
                    onChange={(event) =>
                      setCloseLinkedSends(event.target.checked)
                    }
                  />
                  Close the linked sends after this receive
                </label>
                {closeNeedsPendingCheck &&
                  (linksError ? (
                    <ScreenNotice tone="error">
                      Could not check pending weight. Try again before closing
                      the linked Job Work Challans.
                    </ScreenNotice>
                  ) : (
                    <p className="job-field-hint" role="status">
                      Checking pending weight…
                    </p>
                  ))}
                {closeWithPending && (
                  <ScreenNotice tone="warning">
                    {fmtKg(stillPendingKg)} kg will still be pending at the
                    worker after this receive. Closing the linked Job Work
                    Challans is allowed and asks for confirmation before saving.
                  </ScreenNotice>
                )}
              </>
            )}
          </DisclosureRow>

          <label className="job-check">
            <Checkbox
              checked={alreadyPacked}
              disabled={alreadyPacked && hasLockedRows}
              onChange={(event) => setAlreadyPacked(event.target.checked)}
            />
            Already packed for sale
          </label>
          {alreadyPacked && (
            <ScreenNotice tone="info">
              Packed cartons get a Box No. and can go straight to a challan from
              the receive page.
            </ScreenNotice>
          )}

          <TareHeaderStrip
            options={tareOptions}
            selected={tareItems}
            onChangeItems={setTareItems}
            disabled={hasLockedRows}
          />
        </div>

        {sendLinks.length > 0 && (
          <div className="job-weight-summary" aria-label="Sent versus received">
            <span>
              Sent
              <strong>{fmtKg(sentKg)} kg</strong>
              {fmtInt(sentCones)} cones
            </span>
            <span>
              Received good
              <strong>{fmtKg(totals.goodKg)} kg</strong>
              {fmtInt(totals.cones)} cones
            </span>
            <span>
              Reject
              <strong>{fmtKg(totals.rejectKg)} kg</strong>
            </span>
            <span>
              Still pending
              <strong data-empty={stillPendingKg === 0 ? "" : undefined}>
                {fmtKg(stillPendingKg)} kg
              </strong>
              {stillPendingKg === 0 ? "Nothing pending" : "At the worker"}
            </span>
          </div>
        )}

        {overReceived && (
          <ScreenNotice tone="warning">
            Received weight is above sent pending weight. Saving is allowed.
          </ScreenNotice>
        )}

        <div className="job-section">
          <h2 className="job-detail-title">Rows</h2>

          {hasRowValues && (
            <div
              className="draft-totals-bar"
              data-invalid={totals.hasNegativeNet ? "" : undefined}
              aria-live="polite"
              aria-label="Receive totals"
            >
              <div className="draft-total-cell">
                <span className="draft-total-label">Rows</span>
                <span className="draft-total-value">{fmtInt(rows.length)}</span>
              </div>
              <div className="draft-total-cell">
                <span className="draft-total-label">Good</span>
                <span className="draft-total-value">
                  {fmtKg(totals.goodKg)}{" "}
                  <span className="draft-total-unit">kg</span>
                </span>
              </div>
              <div className="draft-total-cell">
                <span className="draft-total-label">Reject</span>
                <span className="draft-total-value">
                  {fmtKg(totals.rejectKg)}{" "}
                  <span className="draft-total-unit">kg</span>
                </span>
              </div>
              <div className="draft-total-cell">
                <span className="draft-total-label">Cones</span>
                <span className="draft-total-value">
                  {fmtInt(totals.cones)}
                </span>
              </div>
              <div className="draft-total-cell">
                <span className="draft-total-label">Gross</span>
                <span className="draft-total-value">
                  {fmtKg(totals.grossKg)}{" "}
                  <span className="draft-total-unit">kg</span>
                </span>
              </div>
              <div className="draft-total-cell">
                <span className="draft-total-label">Tare</span>
                <span className="draft-total-value">
                  {fmtKg(totals.lessKg)}{" "}
                  <span className="draft-total-unit">kg</span>
                </span>
              </div>
              <div className="draft-total-cell">
                <span className="draft-total-label">Total net</span>
                <span
                  className="draft-total-value"
                  data-invalid={totals.hasNegativeNet ? "" : undefined}
                >
                  {fmtKg(totals.netKg)}{" "}
                  <span className="draft-total-unit">kg</span>
                </span>
              </div>
              {totals.hasNegativeNet && (
                <p className="draft-totals-warning">
                  <TriangleAlert aria-hidden />A row has a net weight below
                  zero. Check its gross and tare weight.
                </p>
              )}
            </div>
          )}

          {rowsError && <FieldError id={rowsErrorId}>{rowsError}</FieldError>}

          {phone ? (
            rows.map((row, index) => {
              const weights = receiveRowMetrics(row, tareItems);
              const firstError = Object.values(
                rowErrors[row.key] ?? EMPTY_ROW_ERRORS,
              ).find(Boolean);
              const blank = isBlankReceiveRow(row);
              const locked = isRowLocked(row);
              const colorText = row.colorId
                ? (colorOptions.find((option) => option.id === row.colorId)
                    ?.name ?? row.colorLabel)
                : "Undyed / Raw";
              return (
                <RowSummaryCard
                  key={row.key}
                  title={`Row ${index + 1}`}
                  label={`Row ${index + 1}`}
                  status={
                    locked || row.isReject ? (
                      <>
                        {row.isReject && (
                          <Badge variant="warning" className="status-badge">
                            Reject
                          </Badge>
                        )}
                        {locked && (
                          <Badge variant="secondary" className="status-badge">
                            Used on a challan
                          </Badge>
                        )}
                      </>
                    ) : undefined
                  }
                  quantity={
                    blank || weights.netKg === null
                      ? null
                      : { value: fmtKg(weights.netKg), unit: "kg net" }
                  }
                  facts={
                    blank
                      ? []
                      : [
                          row.boxNo && `Box ${row.boxNo}`,
                          row.lotNo && `Lot ${row.lotNo}`,
                          row.denier || "No denier",
                          colorText,
                          Number(row.cones) > 0 && `${row.cones} cones`,
                          row.isReject &&
                            row.rejectNote.trim() &&
                            `Note: ${row.rejectNote.trim()}`,
                        ]
                  }
                  emptyText="Lot, denier and weight not entered yet"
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
                  onRemove={locked ? undefined : () => removeRow(row.key)}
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
                    {alreadyPacked && (
                      <th scope="col" className="entry-col-code">
                        Box #
                      </th>
                    )}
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
                    <th
                      scope="col"
                      className={
                        alreadyPacked
                          ? "entry-th-num entry-th-required entry-col-count"
                          : "entry-th-num entry-col-count"
                      }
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
                  {rows.map((row, index) => (
                    <ReceiveEntryRow
                      key={row.key}
                      row={row}
                      index={index}
                      canRemove={rows.length > 1}
                      locked={isRowLocked(row)}
                      tareItems={tareItems}
                      alreadyPacked={alreadyPacked}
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

          {phone ? (
            addRowButton
          ) : (
            <div className="entry-table-toolbar">{addRowButton}</div>
          )}
        </div>

        <div className="job-section">
          <Field>
            <FieldLabel htmlFor={remarksId}>Remarks</FieldLabel>
            <Textarea
              id={remarksId}
              rows={2}
              maxLength={1000}
              value={remarks}
              placeholder="Shade splits, shortage or reject notes"
              onChange={(event) => setRemarks(event.target.value)}
            />
          </Field>
          {initialDraft && (
            <Field>
              <FieldLabel htmlFor={reasonId}>Reason for changes</FieldLabel>
              <Input
                id={reasonId}
                value={reason}
                enterKeyHint="next"
                maxLength={1000}
                placeholder="What changed on this receive"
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
            submitLabel={
              rowSheet && isRowLocked(rowSheet.draft)
                ? "Done"
                : rowSheet?.key == null
                  ? "Add row"
                  : "Save changes"
            }
            onSubmit={commitRowSheet}
          >
            {rowSheet && (
              <ReceiveRowInputs
                row={rowSheet.draft}
                tareItems={tareItems}
                alreadyPacked={alreadyPacked}
                locked={isRowLocked(rowSheet.draft)}
                qualityOptions={qualityOptions}
                colorOptions={colorOptions}
                errors={rowSheet.errors}
                onChange={patchSheetDraft}
              />
            )}
            {rowSheet?.key === null && !isRowLocked(rowSheet.draft) && (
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
function isBlankReceiveRow(row: ReceiveRowDraft): boolean {
  return !(
    row.boxNo.trim() ||
    row.lotNo.trim() ||
    row.denier.trim() ||
    row.colorId ||
    row.bags.trim() ||
    row.cones.trim() ||
    row.grossKg.trim() ||
    row.baseTareKg.trim() ||
    row.lessKg?.trim() ||
    row.isReject ||
    row.rejectNote.trim()
  );
}

export default JobWorkReceiveForm;
