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
  roundKg3,
  tareBreakdown,
  type TareBreakdown,
} from "@kataria-syntex/shared/challan-core";
import {
  jobWorkReceiveFieldsSchema,
  type JobWorkReceiveFields,
  type JobWorkReceiveRecord,
  type JobWorkSendRecord,
  type TareItemSnapshot,
} from "@kataria-syntex/shared/challan";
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
import {
  DeliveryAddressField,
  type AddressOption,
} from "@/ui/components/delivery-address-field";
import { Field, FieldLabel } from "@/ui/components/ui/field";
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
import { notifyFormErrors } from "@/ui/lib/form-errors";
import { animateRowRemoval } from "@/ui/hooks/use-added-row-motion";
import "@/ui/styles/job-work.css";
import "@/ui/styles/draft-forms.css";

type ReceiveRowDraft = JobWorkReceiveFields["rows"][number];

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
  const breakdown = tareBreakdown(row, tareItems);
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
  qualityOptions,
  colorOptions,
  errors,
  onChange,
}: {
  row: ReceiveRowDraft;
  tareItems: readonly TareItemSnapshot[];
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

  return (
    <div className="grid gap-(--space-grid)">
      <div className="job-field-grid">
        <Field>
          <FieldLabel htmlFor={boxId}>Box number</FieldLabel>
          <Input
            id={boxId}
            value={row.boxNo}
            enterKeyHint="next"
            maxLength={32}
            placeholder="Optional"
            className="tabular-nums"
            onChange={(event) => onChange({ boxNo: event.target.value })}
          />
        </Field>
        <Field data-invalid={Boolean(errors.lotNo) || undefined}>
          <FieldLabel htmlFor={lotId}>Lot number</FieldLabel>
          <Input
            id={lotId}
            value={row.lotNo}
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
          onChange={(denier) => onChange({ denier: denier ?? "" })}
        />
        <PickerField
          label="Color"
          value={row.colorId}
          options={colorOptions}
          placeholder="Undyed"
          optional
          clearLabel="Undyed"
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
            required
            value={row.grossKg}
            aria-invalid={grossInvalid || undefined}
            onChange={(grossKg) => onChange({ grossKg })}
          />
        </Field>
        <Field data-invalid={baseInvalid || undefined}>
          <FieldLabel htmlFor={baseId}>Base tare</FieldLabel>
          <UnitSuffixInput
            id={baseId}
            suffix="kg"
            inputMode="decimal"
            placeholder="0"
            value={row.baseTareKg}
            aria-invalid={baseInvalid || undefined}
            onChange={(baseTareKg) => onChange({ baseTareKg })}
          />
        </Field>
        <Field data-invalid={lessInvalid || undefined}>
          <FieldLabel htmlFor={lessId}>Tare weight</FieldLabel>
          <div className="tare-input-wrap">
            <UnitSuffixInput
              id={lessId}
              suffix="kg"
              inputMode="decimal"
              placeholder="0"
              value={tareValue}
              aria-invalid={lessInvalid || undefined}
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
        </Field>
        <Field data-invalid={Boolean(errors.bags) || undefined}>
          <FieldLabel htmlFor={bagsId}>Bags</FieldLabel>
          <UnitSuffixInput
            id={bagsId}
            suffix="bags"
            inputMode="numeric"
            value={row.bags}
            aria-invalid={Boolean(errors.bags) || undefined}
            onChange={(bags) => onChange({ bags })}
          />
        </Field>
        <Field data-invalid={Boolean(errors.cones) || undefined}>
          <FieldLabel htmlFor={conesId}>Cones</FieldLabel>
          <UnitSuffixInput
            id={conesId}
            suffix="cones"
            inputMode="numeric"
            value={row.cones}
            aria-invalid={Boolean(errors.cones) || undefined}
            onChange={(cones) => onChange({ cones })}
          />
        </Field>
      </div>

      <div className="grid gap-(--space-inline)">
        <label className="job-check">
          <Checkbox
            checked={row.isReject}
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
  tareItems,
  qualityOptions,
  colorOptions,
  errors,
  onPatch,
  onRemove,
}: {
  row: ReceiveRowDraft;
  index: number;
  canRemove: boolean;
  tareItems: readonly TareItemSnapshot[];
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
  const rowLabel = `Row ${index + 1}`;
  const onChange = (change: Partial<ReceiveRowDraft>) =>
    onPatch(row.key, change);
  // Base columns including Box #, for the reject-note sub-row. A lone row
  // cannot be removed, so the table drops its trailing actions column
  // (data-actions="none") and the sub-row spans one column fewer to match.
  const colSpan = 13 - (canRemove ? 0 : 1);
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
          </div>
        </td>
        <td>
          <Input
            id={boxId}
            aria-label={`Box number, ${rowLabel}`}
            value={row.boxNo}
            enterKeyHint="next"
            maxLength={32}
            placeholder="e.g. 12"
            className="tabular-nums"
            onChange={(event) => onChange({ boxNo: event.target.value })}
          />
        </td>
        <td>
          <Input
            id={lotId}
            aria-label={`Lot number, ${rowLabel}`}
            value={row.lotNo}
            enterKeyHint="next"
            maxLength={60}
            placeholder="e.g. KS-1"
            className="tabular-nums"
            aria-invalid={Boolean(errors.lotNo) || undefined}
            onChange={(event) => onChange({ lotNo: event.target.value })}
          />
        </td>
        <td className="entry-col-picker">
          <PickerField
            label="Denier / quality"
            accessibleLabel={`Denier / quality, ${rowLabel}`}
            hideLabel
            value={row.denier || null}
            options={qualityOptions}
            placeholder="Choose"
            error={errors.denier}
            required
            onChange={(denier) => onChange({ denier: denier ?? "" })}
          />
        </td>
        <td className="entry-col-picker">
          <PickerField
            label="Color"
            accessibleLabel={`Color, ${rowLabel}`}
            hideLabel
            value={row.colorId}
            options={colorOptions}
            placeholder="Undyed"
            optional
            clearLabel="Undyed"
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
          <Input
            id={grossId}
            aria-label={`Gross weight, ${rowLabel}`}
            inputMode="decimal"
            required
            value={row.grossKg}
            aria-invalid={grossInvalid || undefined}
            onChange={(event) => onChange({ grossKg: event.target.value })}
            className="entry-cell-num"
          />
        </td>
        <td className="entry-cell-num">
          <Input
            id={baseId}
            aria-label={`Base tare, ${rowLabel}`}
            inputMode="decimal"
            placeholder="0"
            value={row.baseTareKg}
            aria-invalid={baseInvalid || undefined}
            onChange={(event) => onChange({ baseTareKg: event.target.value })}
            className="entry-cell-num"
          />
        </td>
        <td className="entry-cell-num">
          <div className="tare-input-wrap">
            <Input
              id={lessId}
              aria-label={`Tare weight, ${rowLabel}`}
              inputMode="decimal"
              placeholder="0"
              value={tareValue}
              aria-invalid={lessInvalid || undefined}
              onChange={(event) => onChange({ lessKg: event.target.value })}
              className="entry-cell-num"
            />
            <TareBreakdownTrigger
              breakdown={breakdown}
              label={`Tare breakdown, ${rowLabel}`}
              onResetFormula={
                breakdown.mode === "direct" && breakdown.formulaLessKg > 0
                  ? () => onChange({ lessKg: null })
                  : undefined
              }
            />
          </div>
        </td>
        <td className="entry-cell-num">
          <output
            id={netId}
            className={cn(
              "entry-cell-derived",
              weights.netKg === null && "text-muted-foreground",
              netInvalid && "text-destructive",
            )}
            data-invalid={netInvalid ? "" : undefined}
            data-placeholder={weights.netKg === null ? "" : undefined}
            aria-live="polite"
          >
            <span>{weights.netKg === null ? "-" : fmtKg(weights.netKg)}</span>
          </output>
        </td>
        <td className="entry-cell-num">
          <Input
            id={bagsId}
            aria-label={`Bags, ${rowLabel}`}
            inputMode="numeric"
            value={row.bags}
            aria-invalid={Boolean(errors.bags) || undefined}
            onChange={(event) => onChange({ bags: event.target.value })}
            className="entry-cell-num"
          />
        </td>
        <td className="entry-cell-num">
          <Input
            id={conesId}
            aria-label={`Cones, ${rowLabel}`}
            inputMode="numeric"
            value={row.cones}
            aria-invalid={Boolean(errors.cones) || undefined}
            onChange={(event) => onChange({ cones: event.target.value })}
            className="entry-cell-num"
          />
        </td>
        <td>
          <div className="entry-cell-check">
            <Checkbox
              checked={row.isReject}
              aria-label="Mark as reject"
              onChange={(event) => onChange({ isReject: event.target.checked })}
            />
          </div>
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
      {row.isReject && (
        <tr className="entry-row-sub">
          <td colSpan={colSpan}>
            <Field>
              <FieldLabel htmlFor={rejectId}>Reject note</FieldLabel>
              <Input
                id={rejectId}
                value={row.rejectNote}
                enterKeyHint="next"
                maxLength={160}
                placeholder="e.g. oil stain"
                aria-invalid={Boolean(errors.rejectNote) || undefined}
                onChange={(event) =>
                  onChange({ rejectNote: event.target.value })
                }
              />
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
  initialSendId = null,
  onBack,
  onSaved,
}: {
  companyId: string;
  initialDraft: JobWorkReceiveRecord | null;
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
  const qualities = useMasters((state) => state.qualities);

  const colorsQuery = useQuery({
    ...masterListQuery(account, "color"),
    enabled: Boolean(account),
  });
  const taresQuery = useQuery({
    ...masterListQuery(account, "tare_item"),
    enabled: Boolean(account),
  });
  const partyMastersQuery = useQuery({
    ...masterListQuery(account, "party"),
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
  const [deliveryLocationId, setDeliveryLocationId] = useState<string | null>(
    initialDraft?.deliveryLocationId ?? null,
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
  const pendingDefaultWorkerRef = useRef<string | null>(null);
  const selectedWorkerRecord = useMemo(
    () =>
      (partyMastersQuery.data?.records ?? []).find(
        (record) => record.kind === "party" && record.id === jobWorkerId,
      ),
    [partyMastersQuery.data, jobWorkerId],
  );
  useEffect(() => {
    const waitingWorkerId = pendingDefaultWorkerRef.current;
    if (!waitingWorkerId || waitingWorkerId !== jobWorkerId) return;
    if (selectedWorkerRecord?.kind !== "party") return;
    pendingDefaultWorkerRef.current = null;
    setDeliveryLocationId(selectedWorkerRecord.locations[0]?.id ?? null);
  }, [jobWorkerId, selectedWorkerRecord]);
  const workerLocations = useMemo<AddressOption[]>(() => {
    const options: AddressOption[] =
      selectedWorkerRecord?.kind === "party"
        ? [...selectedWorkerRecord.locations]
        : [];
    if (
      initialDraft?.deliveryLocationId &&
      jobWorkerId === initialDraft.jobWorkerId &&
      !options.some((loc) => loc.id === initialDraft.deliveryLocationId) &&
      (initialDraft.deliveryLocationTitle || initialDraft.deliveryLocationLabel)
    ) {
      options.unshift({
        id: initialDraft.deliveryLocationId,
        title: initialDraft.deliveryLocationTitle || "Saved address",
        address: initialDraft.deliveryLocationLabel,
      });
    }
    return options;
  }, [selectedWorkerRecord, initialDraft, jobWorkerId]);
  const activeLocationId =
    !partyMastersQuery.isSuccess ||
    (deliveryLocationId !== null &&
      workerLocations.some((loc) => loc.id === deliveryLocationId))
      ? deliveryLocationId
      : null;
  const selectedLocation =
    activeLocationId === null
      ? null
      : (workerLocations.find((loc) => loc.id === activeLocationId) ?? null);
  const locationTitle =
    selectedLocation?.title ??
    (activeLocationId !== null &&
    activeLocationId === initialDraft?.deliveryLocationId
      ? (initialDraft?.deliveryLocationTitle ?? "")
      : "");
  const locationLabel =
    selectedLocation?.address ??
    (activeLocationId !== null &&
    activeLocationId === initialDraft?.deliveryLocationId
      ? (initialDraft?.deliveryLocationLabel ?? "")
      : "");
  const [headerErrors, setHeaderErrors] = useState<{
    date?: string;
    jobWorkerId?: string;
  }>({});
  const [rowErrors, setRowErrors] = useState<Record<string, RowErrors>>({});
  const [rowsError, setRowsError] = useState<string | null>(null);
  const [rowSheet, setRowSheet] = useState<RowSheetState | null>(null);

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
            // The send's box number is not copied; each receive row keeps its
            // own optional box number.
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
      deliveryLocationId,
      workerChallanNo,
      orderId,
      orderNo,
      sendLinks,
      closeLinkedSends,
      tareItems,
      remarks,
      rows,
      reason,
    ],
    [
      date,
      jobWorkerId,
      deliveryLocationId,
      workerChallanNo,
      orderId,
      orderNo,
      sendLinks,
      closeLinkedSends,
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

  const patchSheetDraft = useCallback((change: Partial<ReceiveRowDraft>) => {
    setRowSheet((current) => {
      if (!current) return current;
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
  }, []);

  const commitRowSheet = () => {
    if (!rowSheet) return false;
    const issues = validateReceiveRow(rowSheet.draft, tareItems);
    if (Object.values(issues).some(Boolean)) {
      setRowSheet({ ...rowSheet, errors: issues });
      notifyFormErrors(issues);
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
      const issues = validateReceiveRow(row, tareItems);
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
      notifyFormErrors([
        ...Object.values(nextHeader),
        nextRowsError,
        ...Object.values(nextRows).flatMap((issues) => Object.values(issues)),
      ]);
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
      deliveryLocationId: activeLocationId,
      deliveryLocationTitle: activeLocationId === null ? "" : locationTitle,
      deliveryLocationLabel: activeLocationId === null ? "" : locationLabel,
      sendLinks: sendLinks.map((link) => ({
        sendId: link.sendId,
        sendNo: link.sendNo || recordById.get(link.sendId)?.sendNo || "",
      })),
      closeLinkedSends,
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
      notifyFormErrors(parsed.error.issues.map((issue) => issue.message));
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
            error={headerErrors.date}
            onInvalidChange={setInvalidDate}
            required
            onChange={(value) => {
              setDate(value);
              setHeaderErrors((current) => ({ ...current, date: undefined }));
            }}
          />
          <div className="party-address-pair">
            <PickerField
              label="Job worker"
              value={jobWorkerId}
              options={jobWorkerOptions}
              placeholder="Choose job worker"
              error={headerErrors.jobWorkerId}
              required
              onChange={(id) => {
                setJobWorkerId(id);
                setHeaderErrors((current) => ({
                  ...current,
                  jobWorkerId: undefined,
                }));
                if (id !== jobWorkerId) {
                  const picked = id
                    ? (partyMastersQuery.data?.records ?? []).find(
                        (record) => record.kind === "party" && record.id === id,
                      )
                    : undefined;
                  if (picked?.kind === "party") {
                    pendingDefaultWorkerRef.current = null;
                    setDeliveryLocationId(picked.locations[0]?.id ?? null);
                  } else if (id && partyMastersQuery.isPending) {
                    pendingDefaultWorkerRef.current = id;
                    setDeliveryLocationId(null);
                  } else {
                    pendingDefaultWorkerRef.current = null;
                    setDeliveryLocationId(null);
                  }
                }
              }}
            />
            <DeliveryAddressField
              partyId={jobWorkerId}
              locations={workerLocations}
              value={activeLocationId}
              loading={partyMastersQuery.isPending}
              placeholder="Choose job worker first"
              onChange={(next) => {
                pendingDefaultWorkerRef.current = null;
                setDeliveryLocationId(next);
              }}
            />
          </div>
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

          <TareHeaderStrip
            options={tareOptions}
            selected={tareItems}
            onChangeItems={setTareItems}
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

          {phone ? (
            rows.map((row, index) => {
              const weights = receiveRowMetrics(row, tareItems);
              const firstError = Object.values(
                rowErrors[row.key] ?? EMPTY_ROW_ERRORS,
              ).find(Boolean);
              const blank = isBlankReceiveRow(row);
              const colorText = row.colorId
                ? (colorOptions.find((option) => option.id === row.colorId)
                    ?.name ?? row.colorLabel)
                : "Undyed";
              return (
                <RowSummaryCard
                  key={row.key}
                  title={`Row ${index + 1}`}
                  label={`Row ${index + 1}`}
                  status={
                    row.isReject ? (
                      <Badge variant="warning" className="status-badge">
                        Reject
                      </Badge>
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
                    <th scope="col" className="entry-col-picker">
                      Denier / quality
                    </th>
                    <th scope="col" className="entry-col-picker">
                      Color
                    </th>
                    <th scope="col" className="entry-th-num entry-col-num">
                      Gross (kg)
                    </th>
                    <th
                      scope="col"
                      className="entry-th-num entry-col-num entry-col-base-tare"
                    >
                      Base tare (kg)
                    </th>
                    <th scope="col" className="entry-th-num entry-col-num">
                      Tare (kg)
                    </th>
                    <th scope="col" className="entry-th-num">
                      Net (kg)
                    </th>
                    <th scope="col" className="entry-th-num entry-col-count">
                      Bags
                    </th>
                    <th scope="col" className="entry-th-num entry-col-count">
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
                      tareItems={tareItems}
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
            submitLabel={rowSheet?.key == null ? "Add row" : "Save changes"}
            onSubmit={commitRowSheet}
          >
            {rowSheet && (
              <ReceiveRowInputs
                row={rowSheet.draft}
                tareItems={tareItems}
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
