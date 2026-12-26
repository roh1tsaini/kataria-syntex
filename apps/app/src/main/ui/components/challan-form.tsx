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
import {
  CHALLAN_SERIES,
  JOB_WORK_SERIES,
  challanTareBreakdown,
  type ChallanTareBreakdown,
} from "@kataria-syntex/shared/challan-core";
import {
  challanDraftFieldsSchema,
  challanFieldsSchema,
  type ChallanDraftRecord,
  type TareItemSnapshot,
} from "@kataria-syntex/shared/challan";
import { RESERVED_COUNTER_CODES } from "@kataria-syntex/shared/flow-core";
import type { OrderRowItem } from "@kataria-syntex/shared/job-work-flow";
import { fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import {
  formatKgInput,
  isTooPreciseWeight,
  weightPrecisionError,
} from "@kataria-syntex/shared/weight";
import { randomId } from "@kataria-syntex/app-core/id";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import {
  listJobWorkLots,
  listOrderRows,
} from "@kataria-syntex/app-core/job-work-flow";
import {
  listChallanSeriesSettings,
  saveChallanDraft,
  saveOperationEntry,
} from "@kataria-syntex/app-core/operation-registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import {
  invalidateFlowQueries,
  nextJobWorkNumbersQuery,
} from "@/lib/job-work-flow-queries";
import {
  invalidateOperations,
  storeChallanDraft,
} from "@/lib/operation-queries";
import { CHALLAN_TYPE_ITEMS } from "@/lib/challan-type-items";
import { colorPickerOptions, qualityPickerOptions } from "@/lib/master-options";
import { animateRowRemoval } from "@/ui/hooks/use-added-row-motion";
import { useEnterToNext } from "@/ui/hooks/use-enter-to-next";
import { useOperationSave } from "@/ui/hooks/use-operation-save";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { OperationSaveRecovery } from "@/ui/components/operation-save-recovery";
import { ScreenNotice } from "@/ui/components/screen-notice";
import {
  TareBreakdownTrigger,
  TareHeaderStrip,
} from "@/ui/components/tare-controls";
import {
  DeliveryGroupCard,
  ReadyOrderRowsPicker,
  TareItemsButton,
  computeBoxMetrics,
  defaultConesForOrderRow,
  groupChallanRows,
  groupProgressSummary,
  isOrderRowReady,
  pickDefaultReturnedLot,
  quietTotalsLine,
  reopenCountForEdit,
  reopenWarningText,
  typedKg,
  validateDeliveryBox,
  type DeliveryBoxDraft,
  type DeliveryBoxErrors,
  type DeliveryGroup,
} from "@/ui/components/challan-delivery-groups";
import { BoxTable } from "@/ui/components/box-rows";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/ui/components/ui/select";
import { Textarea } from "@/ui/components/ui/textarea";
import { UnitSuffixInput } from "@/ui/components/suffix-input";
import { WeightInput } from "@/ui/components/weight-input";
import { WorkPage } from "@/ui/components/work-page";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import "@/ui/styles/job-work.css";
import "@/ui/styles/draft-forms.css";

const SERIES_PATTERN = /^[A-Za-z0-9/-]{1,16}$/;
const RESERVED_SERIES_CODES = new Set<string>([
  CHALLAN_SERIES.delivery,
  JOB_WORK_SERIES.send,
  ...RESERVED_COUNTER_CODES,
]);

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

const EMPTY_ROW_ERRORS: RowErrors = {};
const EMPTY_BOX_ERRORS: Record<string, DeliveryBoxErrors> = {};

function createCustomItemRow(): ChallanItemDraft {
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
    orderId: null,
    orderLineId: null,
    lotId: null,
  };
}

function createBlankDeliveryBox(
  from?: Pick<DeliveryBoxDraft, "cones" | "lessKg" | "baseTareKg">,
): DeliveryBoxDraft {
  return {
    key: randomId(),
    boxNo: "",
    cones: from?.cones ?? "",
    grossKg: "",
    baseTareKg: from?.baseTareKg ?? "",
    lessKg: from?.lessKg ?? null,
    bags: "",
  };
}

function createBlankDeliveryGroup(): DeliveryGroup {
  return {
    key: randomId(),
    orderId: null,
    orderLineId: null,
    orderNo: "",
    partyName: "",
    denier: "",
    colorId: null,
    colorLabel: "",
    lotId: null,
    lotNo: "",
    returnedLots: [],
    progress: null,
    priorThisChallan: { cones: 0, netKg: 0 },
    finishRow: false,
    finishManual: false,
    boxes: [createBlankDeliveryBox()],
  };
}

function isGroupBlankStandalone(group: DeliveryGroup): boolean {
  if (group.orderLineId || group.lotId) return false;
  if (group.denier.trim() || group.colorId || group.lotNo.trim()) return false;
  return group.boxes.every(
    (box) =>
      !box.boxNo.trim() &&
      !box.cones.trim() &&
      !box.grossKg.trim() &&
      !box.baseTareKg.trim() &&
      !box.lessKg?.trim(),
  );
}

function phoneAtMount(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(width < 768px)").matches
  );
}

function computeCustomRowMetrics(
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

function validateCustomRow(
  row: ChallanItemDraft,
  tareItems: readonly TareItemSnapshot[],
): RowErrors {
  const issues: RowErrors = {};
  const metrics = computeCustomRowMetrics(row, tareItems);
  if (!row.denier.trim()) {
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

/** Walks `GET /orders/rows` pages until all target ids are found or exhausted. */
async function fetchOrderRowsByIds(
  companyId: string,
  ids: readonly string[],
  signal?: AbortSignal,
): Promise<OrderRowItem[]> {
  const wanted = new Set(ids);
  const found = new Map<string, OrderRowItem>();
  let cursor: Parameters<typeof listOrderRows>[1] = undefined;
  for (let page = 0; page < 20 && found.size < wanted.size; page += 1) {
    const result = await listOrderRows(
      { company: companyId, sort: "date", direction: "desc" },
      cursor,
      signal,
    );
    for (const row of result.rows) {
      if (wanted.has(row.id)) found.set(row.id, row);
    }
    if (!result.next) break;
    cursor = result.next;
  }
  return ids.flatMap((id) => {
    const item = found.get(id);
    return item ? [item] : [];
  });
}

async function fetchPartyOrderRows(
  companyId: string,
  partyId: string,
  needs: "ready" | undefined,
  signal?: AbortSignal,
): Promise<OrderRowItem[]> {
  const collected: OrderRowItem[] = [];
  let cursor: Parameters<typeof listOrderRows>[1] = undefined;
  for (let page = 0; page < 10; page += 1) {
    const result = await listOrderRows(
      {
        company: companyId,
        party: partyId,
        ...(needs ? { needs } : {}),
        sort: "date",
        direction: "desc",
      },
      cursor,
      signal,
    );
    collected.push(...result.rows);
    if (!result.next) break;
    cursor = result.next;
  }
  return collected;
}

async function buildGroupFromOrderRow(
  companyId: string,
  row: OrderRowItem,
  tareItems: readonly TareItemSnapshot[],
  signal?: AbortSignal,
): Promise<DeliveryGroup> {
  let returnedLots: DeliveryGroup["returnedLots"] = [];
  try {
    const lotsPage = await listJobWorkLots(
      {
        company: companyId,
        orderLine: row.id,
        state: "all",
        unassigned: false,
      },
      undefined,
      signal,
    );
    returnedLots = lotsPage.lots.filter((lot) => lot.hasReturn);
  } catch {
    returnedLots = [];
  }
  const pickedLot = pickDefaultReturnedLot(returnedLots);
  const firstBox = createBlankDeliveryBox({
    cones: defaultConesForOrderRow(row),
    lessKg: null,
    baseTareKg: "",
  });
  const baseGroup: DeliveryGroup = {
    key: randomId(),
    orderId: row.orderId,
    orderLineId: row.id,
    orderNo: row.orderNo,
    partyName: row.partyName,
    denier: row.denier,
    colorId: row.colorId,
    colorLabel: row.colorId ? (row.colorName ?? "") : "",
    lotId: pickedLot?.id ?? null,
    lotNo: pickedLot?.lotNo ?? "",
    returnedLots,
    progress: row.progress,
    priorThisChallan: { cones: 0, netKg: 0 },
    finishRow: false,
    finishManual: false,
    boxes: [firstBox],
  };
  const summary = groupProgressSummary(baseGroup, tareItems);
  return {
    ...baseGroup,
    finishRow: summary.suggest === "finish",
  };
}

function groupsFromSavedRows(
  rows: readonly ChallanItemDraft[],
  tareItems: readonly TareItemSnapshot[],
  originalFinishLineIds: readonly string[],
  isEdit: boolean,
): DeliveryGroup[] {
  const finishedSet = new Set(originalFinishLineIds);
  const grouped = groupChallanRows(rows);
  if (!grouped.length) return [createBlankDeliveryGroup()];
  return grouped.map((g) => {
    const boxes: DeliveryBoxDraft[] = g.rows.map((row) => ({
      key: row.key || randomId(),
      boxNo: row.boxNo,
      cones: row.cones,
      grossKg: row.grossKg,
      baseTareKg: row.baseTareKg,
      lessKg: row.lessKg,
      bags: row.bags,
    }));
    let priorCones = 0;
    let priorNetKg = 0;
    if (isEdit) {
      for (const box of boxes) {
        const m = computeBoxMetrics(box, tareItems);
        priorCones += m.cones;
        if (m.netKg !== null && m.netKg > 0) priorNetKg += m.netKg;
      }
    }
    return {
      key: randomId(),
      orderId: g.orderId,
      orderLineId: g.orderLineId,
      orderNo: "",
      partyName: "",
      denier: g.denier,
      colorId: g.colorId,
      colorLabel: g.colorLabel,
      lotId: g.lotId,
      lotNo: g.lotNo,
      returnedLots: [],
      progress: null,
      priorThisChallan: { cones: priorCones, netKg: roundKg3(priorNetKg) },
      finishRow: Boolean(g.orderLineId && finishedSet.has(g.orderLineId)),
      finishManual: isEdit,
      boxes,
    };
  });
}

function CustomChallanRowInputs({
  row,
  qualityOptions,
  colorOptions,
  errors,
  tareItems,
  onChange,
}: {
  row: ChallanItemDraft;
  qualityOptions: PickerOption[];
  colorOptions: PickerOption[];
  errors: RowErrors;
  tareItems: readonly TareItemSnapshot[];
  onChange: (change: Partial<ChallanItemDraft>) => void;
}) {
  const boxNoId = useId();
  const lotNoId = useId();
  const bagsId = useId();
  const conesId = useId();
  const grossId = useId();
  const baseId = useId();
  const lessId = useId();
  const netId = useId();
  const metrics = computeCustomRowMetrics(row, tareItems);
  const breakdown = metrics.breakdown;
  const tareValue =
    row.lessKg !== null
      ? row.lessKg
      : breakdown.mode === "formula" && breakdown.formulaLessKg > 0
        ? formatKgInput(breakdown.formulaLessKg)
        : "";
  const lessInvalid = Boolean(errors.lessKg) || Boolean(errors.netKg);
  const baseInvalid = Boolean(errors.baseTareKg);

  return (
    <div className="grid gap-(--space-grid)">
      <div className="job-field-grid">
        <Field>
          <FieldLabel htmlFor={boxNoId}>Box number</FieldLabel>
          <Input
            id={boxNoId}
            value={row.boxNo}
            enterKeyHint="next"
            maxLength={32}
            placeholder="Auto"
            className="tabular-nums"
            onChange={(event) => onChange({ boxNo: event.target.value })}
          />
        </Field>
        <Field data-invalid={Boolean(errors.lotNo) || undefined}>
          <FieldLabel htmlFor={lotNoId}>Lot number</FieldLabel>
          <Input
            id={lotNoId}
            value={row.lotNo}
            enterKeyHint="next"
            maxLength={60}
            placeholder="Auto"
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
          placeholder="Choose color"
          optional
          clearLabel="None"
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
        <Field data-invalid={Boolean(errors.grossKg) || undefined}>
          <FieldLabel htmlFor={grossId} required>
            Gross weight
          </FieldLabel>
          <WeightInput
            id={grossId}
            label="Gross weight"
            showUnit
            required
            value={row.grossKg}
            aria-invalid={Boolean(errors.grossKg) || undefined}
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
    </div>
  );
}

const CustomEntryRow = memo(function CustomEntryRow({
  row,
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
  const bagsId = useId();
  const conesId = useId();
  const grossId = useId();
  const baseId = useId();
  const lessId = useId();
  const netId = useId();
  const metrics = computeCustomRowMetrics(row, tareItems);
  const breakdown = metrics.breakdown;
  const tareValue =
    row.lessKg !== null
      ? row.lessKg
      : breakdown.mode === "formula" && breakdown.formulaLessKg > 0
        ? formatKgInput(breakdown.formulaLessKg)
        : "";
  const lessInvalid = Boolean(errors.lessKg) || Boolean(errors.netKg);
  const baseInvalid = Boolean(errors.baseTareKg);

  const itemLabel = `Item ${index + 1}`;
  const patch = (change: Partial<ChallanItemDraft>) => onPatch(row.key, change);

  return (
    <tr className="entry-row" aria-label={itemLabel}>
      <td>
        <div className="entry-row-index">{index + 1}</div>
      </td>
      <td>
        <Input
          id={boxNoId}
          aria-label={`Box number, ${itemLabel}`}
          value={row.boxNo}
          enterKeyHint="next"
          maxLength={32}
          placeholder="Auto"
          className="tabular-nums"
          onChange={(event) => patch({ boxNo: event.target.value })}
        />
      </td>
      <td>
        <Input
          id={lotNoId}
          aria-label={`Lot number, ${itemLabel}`}
          value={row.lotNo}
          enterKeyHint="next"
          maxLength={60}
          placeholder="Auto"
          className="tabular-nums"
          aria-invalid={Boolean(errors.lotNo) || undefined}
          onChange={(event) => patch({ lotNo: event.target.value })}
        />
      </td>
      <td className="entry-col-picker">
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
      </td>
      <td className="entry-col-picker">
        <PickerField
          label="Color"
          accessibleLabel={`Color, ${itemLabel}`}
          hideLabel
          value={row.colorId}
          options={colorOptions}
          placeholder="Choose color"
          optional
          clearLabel="None"
          onChange={(colorId) =>
            patch({
              colorId,
              colorLabel: colorId
                ? (colorOptions.find((option) => option.id === colorId)?.name ??
                  "")
                : "",
            })
          }
        />
      </td>
      <td className="entry-cell-num">
        <Input
          id={grossId}
          aria-label={`Gross weight, ${itemLabel}`}
          inputMode="decimal"
          required
          value={row.grossKg}
          aria-invalid={Boolean(errors.grossKg) || undefined}
          onChange={(event) => patch({ grossKg: event.target.value })}
          className="entry-cell-num"
        />
      </td>
      <td className="entry-cell-num">
        <Input
          id={baseId}
          aria-label={`Base tare, ${itemLabel}`}
          inputMode="decimal"
          placeholder="0"
          value={row.baseTareKg}
          aria-invalid={baseInvalid || undefined}
          onChange={(event) => patch({ baseTareKg: event.target.value })}
          className="entry-cell-num"
        />
      </td>
      <td className="entry-cell-num">
        <div className="tare-input-wrap">
          <Input
            id={lessId}
            aria-label={`Tare weight, ${itemLabel}`}
            inputMode="decimal"
            placeholder="0"
            value={tareValue}
            aria-invalid={lessInvalid || undefined}
            onChange={(event) => patch({ lessKg: event.target.value })}
            className="entry-cell-num"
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
      </td>
      <td className="entry-cell-num">
        <div
          className="entry-cell-derived"
          id={netId}
          data-invalid={metrics.negativeNet || errors.netKg ? "" : undefined}
          data-placeholder={metrics.netKg === null ? "" : undefined}
          aria-live="polite"
        >
          <span>{metrics.netKg === null ? "-" : fmtKg(metrics.netKg)}</span>
        </div>
      </td>
      <td className="entry-cell-num">
        <Input
          id={bagsId}
          aria-label={`Bags, ${itemLabel}`}
          inputMode="numeric"
          value={row.bags}
          aria-invalid={Boolean(errors.bags) || undefined}
          onChange={(event) => patch({ bags: event.target.value })}
          className="entry-cell-num"
        />
      </td>
      <td className="entry-cell-num">
        <Input
          id={conesId}
          aria-label={`Cones, ${itemLabel}`}
          inputMode="numeric"
          value={row.cones}
          aria-invalid={Boolean(errors.cones) || undefined}
          onChange={(event) => patch({ cones: event.target.value })}
          className="entry-cell-num"
        />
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

export function ChallanForm({
  companyId,
  initialDraft,
  draft = null,
  prefillRowIds = null,
  onBack,
  onSaved,
  onPrintSaved,
}: {
  companyId: string;
  initialDraft: ChallanDraft | null;
  draft?: ChallanDraftRecord | null;
  /** Order line ids passed via `/challans?task=new&rows=<ids>`. */
  prefillRowIds?: readonly string[] | null;
  onBack: () => void;
  onSaved: () => void;
  onPrintSaved?: (id: string) => void;
}) {
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const parties = useMasters((state) => state.parties);
  const qualities = useMasters((state) => state.qualities);
  const operationSave = useOperationSave("challan");
  const { save, locked, recovery } = operationSave;
  const draftRecord = draft;
  const draftFields = draftRecord;
  const [reason, setReason] = useState("");
  const [draftSaving, setDraftSaving] = useState(false);
  usePendingSaveGuard(draftSaving);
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

  const [challanType, setChallanType] = useState<ChallanType>(
    draftFields
      ? draftFields.challanType === "custom"
        ? "custom"
        : "delivery"
      : (initialDraft?.challanType ?? "delivery"),
  );
  const [pickedSeries, setPickedSeries] = useState<string | null>(() => {
    if (draftFields) {
      const code = draftFields.seriesCode;
      return code && !RESERVED_SERIES_CODES.has(code) ? code : null;
    }
    if (!initialDraft) return null;
    const code = initialDraft.seriesCode;
    return code && !RESERVED_SERIES_CODES.has(code) ? code : null;
  });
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
  const [deliveryLocationId, setDeliveryLocationId] = useState<string | null>(
    draftFields?.deliveryLocationId ?? initialDraft?.deliveryLocationId ?? null,
  );
  const [remarks, setRemarks] = useState(
    draftFields?.remarks ?? initialDraft?.remarks ?? "",
  );
  const [tareItems, setTareItems] = useState<TareItemSnapshot[]>(
    () => draftFields?.tareItems ?? initialDraft?.tareItems ?? [],
  );

  // Delivery grouped state (for challanType === "delivery")
  const originalFinishLineIds = useMemo(
    () => initialDraft?.finishLineIds ?? [],
    [initialDraft?.finishLineIds],
  );
  const [deliveryGroups, setDeliveryGroups] = useState<DeliveryGroup[]>(() => {
    const sourceRows = draftFields?.rows ?? initialDraft?.rows ?? [];
    if (sourceRows.length) {
      return groupsFromSavedRows(
        sourceRows,
        draftFields?.tareItems ?? initialDraft?.tareItems ?? [],
        initialDraft?.finishLineIds ?? [],
        Boolean(initialDraft),
      );
    }
    return [createBlankDeliveryGroup()];
  });
  const [deliveryGroupDenierErrors, setDeliveryGroupDenierErrors] = useState<
    Record<string, string>
  >({});
  const [deliveryBoxErrors, setDeliveryBoxErrors] = useState<
    Record<string, Record<string, DeliveryBoxErrors>>
  >({});
  const [prefillNotice, setPrefillNotice] = useState<string | null>(null);
  const [showOtherOpenRows, setShowOtherOpenRows] = useState(false);
  const [readyPickerExpanded, setReadyPickerExpanded] = useState(false);
  const [addedStandalone, setAddedStandalone] = useState(false);

  // Custom challan row state (for challanType === "custom")
  const [customRows, setCustomRows] = useState<ChallanItemDraft[]>(() => {
    if (draftFields?.challanType === "custom") {
      if (!draftFields.rows.length) {
        return phoneAtMount() ? [] : [createCustomItemRow()];
      }
      return draftFields.rows.map((row) => ({
        ...row,
        key: row.key || randomId(),
        orderId: null,
        orderLineId: null,
        lotId: null,
      }));
    }
    if (initialDraft?.challanType === "custom" && initialDraft.rows.length) {
      return initialDraft.rows;
    }
    return phoneAtMount() ? [] : [createCustomItemRow()];
  });
  const [customRowErrors, setCustomRowErrors] = useState<
    Record<string, RowErrors>
  >({});
  const [rowsError, setRowsError] = useState<string | null>(null);
  const [rowSheet, setRowSheet] = useState<RowSheetState | null>(null);

  const [headerErrors, setHeaderErrors] = useState<{
    date?: string;
    partyId?: string;
    customHeading?: string;
    customSeries?: string;
    reason?: string;
  }>({});

  const seriesSettingsQuery = useQuery({
    queryKey: [
      "operations",
      account,
      companyId,
      "challan",
      "series-settings",
      date || todayIso(),
    ],
    enabled: Boolean(account && companyId),
    queryFn: ({ signal }) =>
      listChallanSeriesSettings(companyId, date || todayIso(), signal),
    staleTime: 30_000,
  });
  const customSeriesSettings = useMemo(
    () =>
      (seriesSettingsQuery.data?.settings ?? []).filter(
        (setting) => setting.isCustom,
      ),
    [seriesSettingsQuery.data],
  );

  const nextNumbersQuery = useQuery({
    ...nextJobWorkNumbersQuery(account, companyId, date || todayIso()),
    enabled: Boolean(account && companyId && challanType === "delivery"),
  });

  // Capture handoff row ids once per mount.
  const [capturedRowIds] = useState<readonly string[]>(() =>
    !initialDraft && !draftRecord && prefillRowIds?.length
      ? [...new Set(prefillRowIds.map((id) => id.trim()).filter(Boolean))]
      : [],
  );
  const prefillActive = capturedRowIds.length > 0;
  const [prefillDone, setPrefillDone] = useState(!prefillActive);
  const shouldFocusFirstGrossRef = useRef(prefillActive);
  const formRef = useRef<HTMLFormElement>(null);

  const focusBoxField = useCallback(
    (groupKey: string, boxKey: string, field: string) => {
      const container = formRef.current;
      if (!container) return;
      const selector = `[data-dc-group="${CSS.escape(groupKey)}"][data-dc-box="${CSS.escape(boxKey)}"][data-dc-field="${CSS.escape(field)}"]`;
      const el = container.querySelector<HTMLInputElement>(selector);
      el?.focus();
    },
    [],
  );

  // Load prefilled order rows when opened with `?rows=<ids>`.
  useEffect(() => {
    if (!prefillActive) return;
    const controller = new AbortController();
    let live = true;
    void (async () => {
      try {
        const matched = await fetchOrderRowsByIds(
          companyId,
          capturedRowIds,
          controller.signal,
        );
        if (!live) return;
        if (!matched.length) {
          setPrefillNotice("Could not find those order rows.");
          setPrefillDone(true);
          return;
        }
        const firstPartyId = matched[0]?.partyId ?? null;
        const sameParty = matched.filter((row) => row.partyId === firstPartyId);
        const skipped = matched.length - sameParty.length;
        if (skipped > 0) {
          setPrefillNotice(
            `Skipped ${fmtInt(skipped)} ${skipped === 1 ? "row" : "rows"} from another party. One delivery challan holds one party.`,
          );
        }
        if (firstPartyId) setPartyId(firstPartyId);
        const firstLoc =
          sameParty.find((row) => row.deliveryLocationId)?.deliveryLocationId ??
          null;
        if (firstLoc) setDeliveryLocationId(firstLoc);
        const groups = await Promise.all(
          sameParty.map((row) =>
            buildGroupFromOrderRow(
              companyId,
              row,
              tareItems,
              controller.signal,
            ),
          ),
        );
        if (!live) return;
        setDeliveryGroups(groups);
        setPrefillDone(true);
      } catch {
        if (!live) return;
        setPrefillNotice("Could not load the selected order rows.");
        setPrefillDone(true);
      }
    })();
    return () => {
      live = false;
      controller.abort();
    };
    // Run once on mount for the captured handoff row ids.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefillActive, companyId]);

  // Focus the first box's gross weight input once prefill settles.
  useEffect(() => {
    if (!prefillDone || !shouldFocusFirstGrossRef.current) return;
    const firstGroup = deliveryGroups[0];
    const firstBox = firstGroup?.boxes[0];
    if (!firstGroup || !firstBox) return;
    shouldFocusFirstGrossRef.current = false;
    requestAnimationFrame(() => {
      focusBoxField(firstGroup.key, firstBox.key, "grossKg");
    });
  }, [prefillDone, deliveryGroups, focusBoxField]);

  // Hydrate live order row progress and returned lots when editing a saved challan
  // or reopening a draft whose rows link to order lines.
  const hydratedEditRef = useRef(false);
  useEffect(() => {
    if (hydratedEditRef.current || prefillActive || challanType !== "delivery")
      return;
    const linkedIds = [
      ...new Set(
        deliveryGroups.flatMap((g) => (g.orderLineId ? [g.orderLineId] : [])),
      ),
    ];
    if (!linkedIds.length) {
      hydratedEditRef.current = true;
      return;
    }
    hydratedEditRef.current = true;
    const controller = new AbortController();
    let live = true;
    void (async () => {
      try {
        const orderRows = await fetchOrderRowsByIds(
          companyId,
          linkedIds,
          controller.signal,
        );
        const byLine = new Map(orderRows.map((row) => [row.id, row]));
        const lotsByLine = new Map<string, DeliveryGroup["returnedLots"]>();
        await Promise.all(
          linkedIds.map(async (lineId) => {
            try {
              const page = await listJobWorkLots(
                {
                  company: companyId,
                  orderLine: lineId,
                  state: "all",
                  unassigned: false,
                },
                undefined,
                controller.signal,
              );
              lotsByLine.set(
                lineId,
                page.lots.filter((lot) => lot.hasReturn),
              );
            } catch {
              lotsByLine.set(lineId, []);
            }
          }),
        );
        if (!live) return;
        setDeliveryGroups((current) =>
          current.map((group) => {
            if (!group.orderLineId) return group;
            const row = byLine.get(group.orderLineId);
            if (!row) return group;
            return {
              ...group,
              orderNo: row.orderNo,
              partyName: row.partyName,
              progress: row.progress,
              returnedLots: lotsByLine.get(group.orderLineId) ?? [],
            };
          }),
        );
      } catch {
        // Leave saved labels intact if live progress could not refresh.
      }
    })();
    return () => {
      live = false;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, challanType, prefillActive]);

  // Load party's ready rows (via needs=ready) and fetch other open rows on demand.
  const partyReadyRowsQuery = useQuery({
    queryKey: ["challan-party-ready-rows", account, companyId, partyId ?? ""],
    enabled: Boolean(
      account && companyId && partyId && challanType === "delivery",
    ),
    queryFn: ({ signal }) =>
      fetchPartyOrderRows(companyId, partyId ?? "", "ready", signal),
    staleTime: 10_000,
  });
  const partyAllRowsQuery = useQuery({
    queryKey: ["challan-party-all-rows", account, companyId, partyId ?? ""],
    enabled: Boolean(
      account &&
      companyId &&
      partyId &&
      challanType === "delivery" &&
      showOtherOpenRows,
    ),
    queryFn: ({ signal }) =>
      fetchPartyOrderRows(companyId, partyId ?? "", undefined, signal),
    staleTime: 10_000,
  });

  // Reset party-change default location pending ref.
  const pendingDefaultPartyRef = useRef<string | null>(null);
  const selectedPartyRecord = useMemo(
    () =>
      (partyMastersQuery.data?.records ?? []).find(
        (record) => record.kind === "party" && record.id === partyId,
      ),
    [partyMastersQuery.data, partyId],
  );
  useEffect(() => {
    const waitingPartyId = pendingDefaultPartyRef.current;
    if (!waitingPartyId || waitingPartyId !== partyId) return;
    if (selectedPartyRecord?.kind !== "party") return;
    pendingDefaultPartyRef.current = null;
    setDeliveryLocationId(selectedPartyRecord.locations[0]?.id ?? null);
  }, [partyId, selectedPartyRecord]);

  const partyLocations = useMemo<AddressOption[]>(() => {
    const options: AddressOption[] =
      selectedPartyRecord?.kind === "party"
        ? [...selectedPartyRecord.locations]
        : [];
    const savedLocationId =
      draftFields?.deliveryLocationId ?? initialDraft?.deliveryLocationId;
    const savedLocationLabel =
      draftFields?.deliveryLocationLabel ?? initialDraft?.deliveryLocationLabel;
    const savedPartyId = draftFields?.partyId ?? initialDraft?.partyId;
    if (
      savedLocationId &&
      partyId === savedPartyId &&
      !options.some((loc) => loc.id === savedLocationId) &&
      savedLocationLabel
    ) {
      options.unshift({
        id: savedLocationId,
        address: savedLocationLabel,
      });
    }
    return options;
  }, [
    selectedPartyRecord,
    draftFields?.deliveryLocationId,
    draftFields?.deliveryLocationLabel,
    draftFields?.partyId,
    initialDraft,
    partyId,
  ]);
  const activeLocationId =
    !partyMastersQuery.isSuccess ||
    (deliveryLocationId !== null &&
      partyLocations.some((loc) => loc.id === deliveryLocationId))
      ? deliveryLocationId
      : null;
  const selectedLocation =
    activeLocationId === null
      ? null
      : (partyLocations.find((loc) => loc.id === activeLocationId) ?? null);
  const locationLabel =
    selectedLocation?.address ??
    (activeLocationId !== null &&
    activeLocationId ===
      (draftFields?.deliveryLocationId ?? initialDraft?.deliveryLocationId)
      ? (draftFields?.deliveryLocationLabel ??
        initialDraft?.deliveryLocationLabel ??
        "")
      : "");

  // Keep finishRow synced with suggestFinished while user has not flipped it manually.
  const applyAutoFinish = useCallback(
    (group: DeliveryGroup, nextTareItems: readonly TareItemSnapshot[]) => {
      if (!group.orderLineId || !group.progress || group.finishManual) {
        return group;
      }
      const summary = groupProgressSummary(group, nextTareItems);
      const shouldFinish = summary.suggest === "finish";
      return group.finishRow === shouldFinish
        ? group
        : { ...group, finishRow: shouldFinish };
    },
    [],
  );

  // Build snapshot for discard guard (ignore live returnedLots/progress metadata).
  const snapshot = useMemo(
    () => [
      challanType,
      pickedSeries,
      customHeading,
      customSeries,
      date,
      partyId,
      deliveryLocationId,
      remarks,
      tareItems,
      challanType === "delivery"
        ? deliveryGroups.map((g) => ({
            key: g.key,
            orderLineId: g.orderLineId,
            lotId: g.lotId,
            lotNo: g.lotNo,
            denier: g.denier,
            colorId: g.colorId,
            finishRow: g.finishRow,
            boxes: g.boxes,
          }))
        : customRows,
      reason,
    ],
    [
      challanType,
      pickedSeries,
      customHeading,
      customSeries,
      date,
      partyId,
      deliveryLocationId,
      remarks,
      tareItems,
      deliveryGroups,
      customRows,
      reason,
    ],
  );
  const [baseline, setBaseline] = useState<unknown[] | null>(
    prefillActive ? null : snapshot,
  );
  useEffect(() => {
    if (prefillDone && baseline === null) setBaseline(snapshot);
  }, [prefillDone, baseline, snapshot]);
  const isDirty = baseline !== null && isSnapshotDirty(baseline, snapshot);
  const pendingSavedLeaveRef = useRef(false);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  useEffect(() => {
    if (!pendingSavedLeaveRef.current || isDirty) return;
    pendingSavedLeaveRef.current = false;
    onSavedRef.current();
  }, [isDirty]);
  const finishSaveAndLeave = useCallback(() => {
    // Wait for React to drop the discard guard history trap before onSaved()
    // calls navigate(-1) back to Orders.
    if (!isDirty) {
      onSavedRef.current();
      return;
    }
    pendingSavedLeaveRef.current = true;
    setBaseline(snapshot);
  }, [isDirty, snapshot]);
  const { requestBack, dialog } = useDiscardGuard(isDirty, onBack);

  const phone = useFormFactor();
  const typeLabelId = useId();
  const headingId = useId();
  const seriesId = useId();
  const remarksId = useId();
  const reasonId = useId();
  const createdIdRef = useRef<string | null>(null);
  const printAfterSave = useRef(false);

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

  // Compute sequential auto previews for LOT and DCBOX.
  const autoPreviews = useMemo(() => {
    const nextLotStart = nextNumbersQuery.data?.lot ?? null;
    const nextBoxStart = nextNumbersQuery.data?.deliveryBox ?? null;
    let lotOffset = 0;
    let boxOffset = 0;
    const groupLotPreview = new Map<string, string | null>();
    const groupBoxPreviews = new Map<string, string[]>();
    for (const group of deliveryGroups) {
      if (!group.lotNo.trim() && !group.lotId && nextLotStart !== null) {
        groupLotPreview.set(group.key, String(nextLotStart + lotOffset));
        lotOffset += 1;
      } else {
        groupLotPreview.set(group.key, null);
      }
      const boxList: string[] = [];
      for (const box of group.boxes) {
        if (!box.boxNo.trim() && nextBoxStart !== null) {
          boxList.push(String(nextBoxStart + boxOffset));
          boxOffset += 1;
        } else {
          boxList.push("");
        }
      }
      groupBoxPreviews.set(group.key, boxList);
    }
    return { groupLotPreview, groupBoxPreviews };
  }, [deliveryGroups, nextNumbersQuery.data]);

  const deliveryTotals = useMemo(() => {
    let totalBoxes = 0;
    let totalCones = 0;
    let totalGrossKg = 0;
    let totalLessKg = 0;
    let totalNetKg = 0;
    let hasNegativeNet = false;
    let hasAnyValue = false;
    for (const group of deliveryGroups) {
      if (group.denier || group.orderLineId || group.lotNo.trim()) {
        hasAnyValue = true;
      }
      for (const box of group.boxes) {
        totalBoxes += 1;
        const m = computeBoxMetrics(box, tareItems);
        totalCones += m.cones;
        if (box.grossKg.trim() || box.cones.trim() || box.boxNo.trim()) {
          hasAnyValue = true;
        }
        if (m.grossKg === null) continue;
        totalGrossKg += m.grossKg;
        totalLessKg += m.lessKg;
        totalNetKg += m.netKg ?? 0;
        if (m.negativeNet) hasNegativeNet = true;
      }
    }
    return {
      totalGroups: deliveryGroups.length,
      totalBoxes,
      totalCones,
      totalGrossKg: roundKg3(totalGrossKg),
      totalLessKg: roundKg3(totalLessKg),
      totalNetKg: roundKg3(totalNetKg),
      hasNegativeNet,
      hasAnyValue,
    };
  }, [deliveryGroups, tareItems]);

  const customTotals = useMemo(() => {
    let totalBags = 0;
    let totalCones = 0;
    let totalGrossKg = 0;
    let totalLessKg = 0;
    let totalNetKg = 0;
    let hasNegativeNet = false;
    let hasAnyValue = false;
    for (const row of customRows) {
      if (
        row.boxNo.trim() ||
        row.lotNo.trim() ||
        row.denier.trim() ||
        row.colorId ||
        row.bags.trim() ||
        row.cones.trim() ||
        row.grossKg.trim() ||
        row.baseTareKg.trim() ||
        row.lessKg?.trim()
      ) {
        hasAnyValue = true;
      }
      const m = computeCustomRowMetrics(row, tareItems);
      totalBags += m.bags;
      totalCones += m.cones;
      if (m.grossKg === null) continue;
      totalGrossKg += m.grossKg;
      totalLessKg += m.lessKg;
      totalNetKg += m.netKg ?? 0;
      if (m.negativeNet) hasNegativeNet = true;
    }
    return {
      totalRows: customRows.length,
      totalBags,
      totalCones,
      totalGrossKg: roundKg3(totalGrossKg),
      totalLessKg: roundKg3(totalLessKg),
      totalNetKg: roundKg3(totalNetKg),
      hasNegativeNet,
      hasAnyValue,
    };
  }, [customRows, tareItems]);

  const activeTotalsNetKg =
    challanType === "delivery"
      ? deliveryTotals.totalNetKg
      : customTotals.totalNetKg;

  const reopenCount = useMemo(
    () =>
      initialDraft && challanType === "delivery"
        ? reopenCountForEdit(originalFinishLineIds, deliveryGroups)
        : 0,
    [initialDraft, challanType, originalFinishLineIds, deliveryGroups],
  );

  const selectedOrderLineIds = useMemo(
    () =>
      new Set(
        deliveryGroups.flatMap((g) => (g.orderLineId ? [g.orderLineId] : [])),
      ),
    [deliveryGroups],
  );

  const selectedPartyName =
    parties.find((p) => p.id === partyId)?.name ??
    draftFields?.partyName ??
    (initialDraft?.partyId === partyId ? initialDraft.partyName : "") ??
    "";

  // Delivery group handlers
  const patchGroup = useCallback(
    (groupKey: string, change: Partial<DeliveryGroup>) => {
      setDeliveryGroups((current) =>
        current.map((group) =>
          group.key === groupKey ? { ...group, ...change } : group,
        ),
      );
      if ("denier" in change) {
        setDeliveryGroupDenierErrors((current) => {
          if (!current[groupKey]) return current;
          const next = { ...current };
          delete next[groupKey];
          return next;
        });
      }
    },
    [],
  );

  const removeGroup = useCallback((groupKey: string) => {
    setDeliveryGroups((current) => {
      const next = current.filter((g) => g.key !== groupKey);
      return next.length ? next : [createBlankDeliveryGroup()];
    });
    setDeliveryGroupDenierErrors((current) => {
      if (!current[groupKey]) return current;
      const next = { ...current };
      delete next[groupKey];
      return next;
    });
    setDeliveryBoxErrors((current) => {
      if (!current[groupKey]) return current;
      const next = { ...current };
      delete next[groupKey];
      return next;
    });
  }, []);

  const patchBox = useCallback(
    (groupKey: string, boxKey: string, change: Partial<DeliveryBoxDraft>) => {
      setDeliveryGroups((current) =>
        current.map((group) => {
          if (group.key !== groupKey) return group;
          const nextBoxes = group.boxes.map((box) =>
            box.key === boxKey ? { ...box, ...change } : box,
          );
          return applyAutoFinish({ ...group, boxes: nextBoxes }, tareItems);
        }),
      );
      setDeliveryBoxErrors((current) => {
        if (!current[groupKey]?.[boxKey]) return current;
        const groupMap = { ...current[groupKey] };
        delete groupMap[boxKey];
        return { ...current, [groupKey]: groupMap };
      });
    },
    [applyAutoFinish, tareItems],
  );

  const addBox = useCallback(
    (groupKey: string) => {
      let addedBoxKey = "";
      setDeliveryGroups((current) =>
        current.map((group) => {
          if (group.key !== groupKey) return group;
          const lastBox = group.boxes.at(-1);
          const nextBox = createBlankDeliveryBox(lastBox);
          addedBoxKey = nextBox.key;
          const nextBoxes = [...group.boxes, nextBox];
          return applyAutoFinish({ ...group, boxes: nextBoxes }, tareItems);
        }),
      );
      requestAnimationFrame(() => {
        if (addedBoxKey) focusBoxField(groupKey, addedBoxKey, "grossKg");
      });
    },
    [applyAutoFinish, focusBoxField, tareItems],
  );

  const removeBox = useCallback(
    (groupKey: string, boxKey: string) => {
      setDeliveryGroups((current) =>
        current.map((group) => {
          if (group.key !== groupKey) return group;
          if (group.boxes.length <= 1) return group;
          const nextBoxes = group.boxes.filter((b) => b.key !== boxKey);
          return applyAutoFinish({ ...group, boxes: nextBoxes }, tareItems);
        }),
      );
      setDeliveryBoxErrors((current) => {
        if (!current[groupKey]?.[boxKey]) return current;
        const groupMap = { ...current[groupKey] };
        delete groupMap[boxKey];
        return { ...current, [groupKey]: groupMap };
      });
    },
    [applyAutoFinish, tareItems],
  );

  const toggleFinish = useCallback((groupKey: string, next: boolean) => {
    setDeliveryGroups((current) =>
      current.map((group) =>
        group.key === groupKey
          ? { ...group, finishRow: next, finishManual: true }
          : group,
      ),
    );
  }, []);

  const handleToggleOrderRow = useCallback(
    (row: OrderRowItem) => {
      if (selectedOrderLineIds.has(row.id)) {
        setDeliveryGroups((current) => {
          const next = current.filter((g) => g.orderLineId !== row.id);
          return next.length ? next : [createBlankDeliveryGroup()];
        });
        return;
      }
      if (!deliveryLocationId && row.deliveryLocationId) {
        setDeliveryLocationId(row.deliveryLocationId);
      }
      void buildGroupFromOrderRow(companyId, row, tareItems).then((group) => {
        setDeliveryGroups((current) => {
          if (current.some((g) => g.orderLineId === row.id)) return current;
          const nonBlank = current.filter((g) => !isGroupBlankStandalone(g));
          return [...nonBlank, group];
        });
        const firstBox = group.boxes[0];
        if (firstBox) {
          requestAnimationFrame(() =>
            focusBoxField(group.key, firstBox.key, "grossKg"),
          );
        }
      });
    },
    [
      companyId,
      deliveryLocationId,
      focusBoxField,
      selectedOrderLineIds,
      tareItems,
    ],
  );

  const handleChangeTareItems = useCallback(
    (next: TareItemSnapshot[]) => {
      setTareItems(next);
      setDeliveryGroups((current) =>
        current.map((group) => applyAutoFinish(group, next)),
      );
    },
    [applyAutoFinish],
  );

  // Custom challan row handlers
  const patchCustomRow = useCallback(
    (key: string, change: Partial<ChallanItemDraft>) => {
      setCustomRows((current) =>
        current.map((row) => (row.key === key ? { ...row, ...change } : row)),
      );
      setCustomRowErrors((current) => {
        if (!current[key]) return current;
        const next = { ...current };
        delete next[key];
        return next;
      });
    },
    [],
  );

  const removeCustomRow = useCallback((key: string) => {
    setCustomRows((current) => current.filter((row) => row.key !== key));
    setCustomRowErrors((current) => {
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
    const issues = validateCustomRow(rowSheet.draft, tareItems);
    if (Object.values(issues).some(Boolean)) {
      setRowSheet({ ...rowSheet, errors: issues });
      notifyFormErrors(issues);
      return false;
    }
    const { key, draft: sheetDraft } = rowSheet;
    setCustomRows((current) =>
      key === null
        ? [...current, sheetDraft]
        : current.map((row) => (row.key === key ? sheetDraft : row)),
    );
    setRowsError(null);
    if (key !== null) {
      setCustomRowErrors((current) => {
        if (!current[key]) return current;
        const next = { ...current };
        delete next[key];
        return next;
      });
    }
    return true;
  };

  const commitRowAndNext = () => {
    if (!rowSheet) return;
    if (!commitRowSheet()) return;
    setRowSheet({ key: null, draft: createCustomItemRow(), errors: {} });
  };

  const flattenDeliveryRows = (forSave: boolean) => {
    const out: ChallanItemDraft[] = [];
    for (const group of deliveryGroups) {
      const colorLabel = group.colorId
        ? (colorNameById.get(group.colorId) ?? group.colorLabel)
        : "";
      const typedLot = group.lotNo.trim();
      const useLotKey =
        forSave && !typedLot && !group.lotId && group.boxes.length > 1;
      for (const box of group.boxes) {
        out.push({
          key: box.key,
          boxNo: box.boxNo.trim(),
          lotNo: typedLot,
          denier: group.denier.trim(),
          colorId: group.colorId,
          colorLabel,
          bags: box.bags,
          cones: box.cones.trim(),
          grossKg: forSave
            ? formatKgInput(typedKg(box.grossKg) ?? 0)
            : box.grossKg,
          baseTareKg: forSave
            ? box.baseTareKg.trim() === ""
              ? ""
              : formatKgInput(typedKg(box.baseTareKg) ?? 0)
            : box.baseTareKg,
          lessKg: forSave
            ? box.lessKg === null
              ? null
              : box.lessKg.trim() === ""
                ? ""
                : formatKgInput(typedKg(box.lessKg) ?? 0)
            : box.lessKg,
          orderId: group.orderId,
          orderLineId: group.orderLineId,
          lotId: group.lotId,
          lotKey: useLotKey ? group.key : null,
        });
      }
    }
    return out;
  };

  const handleSaveDraft = () => {
    if (locked || draftSaving) return;
    const partyName = selectedPartyName;
    const rowsForDraft =
      challanType === "delivery"
        ? flattenDeliveryRows(false)
        : customRows.map((row) => ({
            ...row,
            orderId: null,
            orderLineId: null,
            lotId: null,
            colorLabel: row.colorId
              ? (colorNameById.get(row.colorId) ?? row.colorLabel)
              : "",
          }));
    const parsed = challanDraftFieldsSchema.safeParse({
      companyId,
      challanType,
      seriesCode,
      customHeading: customHeading.trim(),
      date,
      partyId,
      partyName,
      orderId: null,
      orderNo: "",
      deliveryLocationId: activeLocationId,
      deliveryLocationLabel: activeLocationId === null ? "" : locationLabel,
      tareItems,
      remarks: remarks.trim(),
      rows: rowsForDraft,
    });
    if (!parsed.success) {
      notifyFormErrors(parsed.error.issues.map((issue) => issue.message));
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
        finishSaveAndLeave();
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
      if (!pickedSeries) {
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
      for (const row of customRows) {
        const issues = validateCustomRow(row, tareItems);
        if (Object.values(issues).some(Boolean)) nextRows[row.key] = issues;
      }
      const nextRowsError =
        customRows.length === 0 ? "Add at least one item." : null;
      setHeaderErrors(nextHeader);
      setCustomRowErrors(nextRows);
      setRowsError(nextRowsError);
      if (
        Object.keys(nextHeader).length ||
        Object.keys(nextRows).length ||
        nextRowsError
      ) {
        notifyFormErrors([
          ...Object.values(nextHeader),
          ...Object.values(nextRows).flatMap((issues) => Object.values(issues)),
          nextRowsError,
        ]);
        requestAnimationFrame(() => focusFirstInvalid(formRef.current));
        return;
      }
    } else {
      const nextDenierErrors: Record<string, string> = {};
      const nextBoxErrors: Record<
        string,
        Record<string, DeliveryBoxErrors>
      > = {};
      const allMessages: string[] = [];
      for (const group of visibleDeliveryGroups) {
        if (!group.denier.trim()) {
          nextDenierErrors[group.key] = "Choose a denier.";
          allMessages.push("Choose a denier.");
        }
        const gBoxErrors: Record<string, DeliveryBoxErrors> = {};
        for (const box of group.boxes) {
          const issues = validateDeliveryBox(box, tareItems);
          if (Object.values(issues).some(Boolean)) {
            gBoxErrors[box.key] = issues;
            allMessages.push(
              ...Object.values(issues).filter((v): v is string => Boolean(v)),
            );
          }
        }
        if (Object.keys(gBoxErrors).length) {
          nextBoxErrors[group.key] = gBoxErrors;
        }
      }
      if (visibleDeliveryGroups.length === 0) {
        allMessages.push("Choose an order row or add yarn.");
      }
      setHeaderErrors(nextHeader);
      setDeliveryGroupDenierErrors(nextDenierErrors);
      setDeliveryBoxErrors(nextBoxErrors);
      if (Object.keys(nextHeader).length || allMessages.length) {
        notifyFormErrors([...Object.values(nextHeader), ...allMessages]);
        requestAnimationFrame(() => focusFirstInvalid(formRef.current));
        return;
      }
    }

    const partyName = selectedPartyName || "Party";
    const rowsToSave =
      challanType === "delivery"
        ? flattenDeliveryRows(true)
        : customRows.map((row) => ({
            ...row,
            orderId: null,
            orderLineId: null,
            lotId: null,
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
            colorLabel: row.colorId
              ? (colorNameById.get(row.colorId) ?? row.colorLabel)
              : "",
          }));
    const finishLineIds =
      challanType === "delivery"
        ? [
            ...new Set(
              deliveryGroups.flatMap((group) =>
                group.orderLineId && group.finishRow ? [group.orderLineId] : [],
              ),
            ),
          ]
        : [];

    const parsed = challanFieldsSchema.safeParse({
      companyId,
      challanType,
      customHeading: challanType === "custom" ? customHeading.trim() : "",
      seriesCode,
      date,
      partyId,
      partyName,
      deliveryLocationId: activeLocationId,
      deliveryLocationLabel: activeLocationId === null ? "" : locationLabel,
      tareItems,
      remarks: remarks.trim(),
      rows: rowsToSave,
    });
    if (!parsed.success) {
      notifyFormErrors(parsed.error.issues.map((issue) => issue.message));
      return;
    }
    save(
      {
        fields: parsed.data,
        revision: initialDraft?.revision ?? null,
        reason,
        finishLineIds,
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
        finishSaveAndLeave();
        void invalidateOperations(companyId).catch(() => undefined);
        void invalidateFlowQueries(companyId).catch(() => undefined);
        toast.success(initialDraft ? "Challan updated" : "Challan saved", {
          description: `${partyName} · ${fmtKg(activeTotalsNetKg)} kg net`,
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

  const partyReadyRows = useMemo(
    () => partyReadyRowsQuery.data ?? [],
    [partyReadyRowsQuery.data],
  );
  const partyAllRows = useMemo(
    () => partyAllRowsQuery.data ?? [],
    [partyAllRowsQuery.data],
  );
  const readyIdSet = useMemo(
    () => new Set(partyReadyRows.map((row) => row.id)),
    [partyReadyRows],
  );
  const partyOtherOpenRows = useMemo(
    () =>
      partyAllRows.filter(
        (row) =>
          row.status !== "completed" &&
          row.status !== "cancelled" &&
          !readyIdSet.has(row.id) &&
          !isOrderRowReady(row),
      ),
    [partyAllRows, readyIdSet],
  );
  const hasOrderRowsPicked = selectedOrderLineIds.size > 0;
  const hideBlankStarterCard =
    Boolean(partyId) &&
    !initialDraft &&
    !draftRecord &&
    !addedStandalone &&
    !hasOrderRowsPicked &&
    partyReadyRows.length > 0 &&
    deliveryGroups.length === 1 &&
    isGroupBlankStandalone(deliveryGroups[0]);
  const visibleDeliveryGroups = hideBlankStarterCard ? [] : deliveryGroups;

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
        <div className="receipt-details-grid challan-header-grid">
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
                } else if (value === "delivery" || value === "custom") {
                  setPickedSeries(null);
                  setChallanType(value);
                }
                setHeaderErrors((current) => ({
                  ...current,
                  customHeading: undefined,
                  customSeries: undefined,
                }));
              }}
              sheetTitle="Challan type"
            >
              <SelectTrigger aria-labelledby={typeLabelId} layout="field">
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
          </Field>

          <div className="party-address-pair">
            <PickerField
              label="Party"
              value={partyId}
              options={partyOptions}
              placeholder="Choose party"
              error={headerErrors.partyId}
              required
              onChange={(id) => {
                setPartyId(id);
                setHeaderErrors((current) => ({
                  ...current,
                  partyId: undefined,
                }));
                if (id !== partyId) {
                  // Drop order rows from a previous party when switching party.
                  setDeliveryGroups((current) => {
                    const remaining = current.filter((g) => !g.orderLineId);
                    return remaining.length
                      ? remaining
                      : [createBlankDeliveryGroup()];
                  });
                  setShowOtherOpenRows(false);
                  setReadyPickerExpanded(false);
                  setAddedStandalone(false);
                  const picked = id
                    ? (partyMastersQuery.data?.records ?? []).find(
                        (record) => record.kind === "party" && record.id === id,
                      )
                    : undefined;
                  if (picked?.kind === "party") {
                    pendingDefaultPartyRef.current = null;
                    setDeliveryLocationId(picked.locations[0]?.id ?? null);
                  } else if (id && partyMastersQuery.isPending) {
                    pendingDefaultPartyRef.current = id;
                    setDeliveryLocationId(null);
                  } else {
                    pendingDefaultPartyRef.current = null;
                    setDeliveryLocationId(null);
                  }
                }
              }}
            />
            <DeliveryAddressField
              partyId={partyId}
              locations={partyLocations}
              value={activeLocationId}
              loading={partyMastersQuery.isPending}
              onChange={(next) => {
                pendingDefaultPartyRef.current = null;
                setDeliveryLocationId(next);
              }}
            />
          </div>
        </div>

        {challanType === "custom" ? (
          <>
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
                  aria-invalid={
                    Boolean(headerErrors.customHeading) || undefined
                  }
                  onChange={(event) => {
                    setCustomHeading(event.target.value);
                    setHeaderErrors((current) => ({
                      ...current,
                      customHeading: undefined,
                    }));
                  }}
                />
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
                  onChange={(event) => {
                    setCustomSeries(event.target.value.toUpperCase());
                    setHeaderErrors((current) => ({
                      ...current,
                      customSeries: undefined,
                    }));
                  }}
                />
              </Field>
            </div>

            <div className="job-section">
              <h2 className="job-detail-title">Challan items</h2>
              <TareHeaderStrip
                options={tareOptions}
                selected={tareItems}
                onChangeItems={handleChangeTareItems}
                disabled={locked}
              />
              {customTotals.hasAnyValue && (
                <div
                  className="draft-totals-bar"
                  data-invalid={customTotals.hasNegativeNet ? "" : undefined}
                  aria-live="polite"
                  aria-label="Challan totals"
                >
                  <div className="draft-total-cell">
                    <span className="draft-total-label">Items</span>
                    <span className="draft-total-value">
                      {fmtInt(customTotals.totalRows)}
                    </span>
                  </div>
                  <div className="draft-total-cell">
                    <span className="draft-total-label">Bags</span>
                    <span className="draft-total-value">
                      {fmtInt(customTotals.totalBags)}
                    </span>
                  </div>
                  <div className="draft-total-cell">
                    <span className="draft-total-label">Cones</span>
                    <span className="draft-total-value">
                      {fmtInt(customTotals.totalCones)}
                    </span>
                  </div>
                  <div className="draft-total-cell">
                    <span className="draft-total-label">Gross</span>
                    <span className="draft-total-value">
                      {fmtKg(customTotals.totalGrossKg)}{" "}
                      <span className="draft-total-unit">kg</span>
                    </span>
                  </div>
                  <div className="draft-total-cell">
                    <span className="draft-total-label">Tare</span>
                    <span className="draft-total-value">
                      {fmtKg(customTotals.totalLessKg)}{" "}
                      <span className="draft-total-unit">kg</span>
                    </span>
                  </div>
                  <div className="draft-total-cell">
                    <span className="draft-total-label">Total net</span>
                    <span
                      className="draft-total-value"
                      data-invalid={
                        customTotals.hasNegativeNet ? "" : undefined
                      }
                    >
                      {fmtKg(customTotals.totalNetKg)}{" "}
                      <span className="draft-total-unit">kg</span>
                    </span>
                  </div>
                  {customTotals.hasNegativeNet && (
                    <p className="draft-totals-warning">
                      <TriangleAlert aria-hidden />
                      An item has more tare weight than gross weight. Check its
                      weights.
                    </p>
                  )}
                </div>
              )}

              {phone ? (
                customRows.map((row, index) => {
                  const metrics = computeCustomRowMetrics(row, tareItems);
                  const firstError = Object.values(
                    customRowErrors[row.key] ?? {},
                  ).find(Boolean);
                  const colorText = row.colorId
                    ? (colorNameById.get(row.colorId) ?? row.colorLabel)
                    : "-";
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
                      emptyText="Denier and weight not entered yet"
                      error={firstError}
                      editLabel={`Edit item ${index + 1}`}
                      onEdit={() =>
                        setRowSheet({
                          key: row.key,
                          draft: row,
                          errors: customRowErrors[row.key] ?? EMPTY_ROW_ERRORS,
                        })
                      }
                      removeLabel={`Remove item ${index + 1}`}
                      onRemove={() => removeCustomRow(row.key)}
                    />
                  );
                })
              ) : (
                <>
                  <div className="entry-table-wrap">
                    <table
                      className="entry-table challan-entry-table"
                      aria-label="Challan items"
                      data-actions={customRows.length > 1 ? undefined : "none"}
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
                          <th
                            scope="col"
                            className="entry-th-num entry-col-num"
                          >
                            Gross (kg)
                          </th>
                          <th
                            scope="col"
                            className="entry-th-num entry-col-num entry-col-base-tare"
                          >
                            Base tare (kg)
                          </th>
                          <th
                            scope="col"
                            className="entry-th-num entry-col-num"
                          >
                            Tare (kg)
                          </th>
                          <th
                            scope="col"
                            className="entry-th-num entry-col-num"
                          >
                            Net (kg)
                          </th>
                          <th
                            scope="col"
                            className="entry-th-num entry-col-count"
                          >
                            Bags
                          </th>
                          <th
                            scope="col"
                            className="entry-th-num entry-col-count"
                          >
                            Cones
                          </th>
                          <th scope="col" className="entry-th-actions">
                            <span className="sr-only">Actions</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {customRows.map((row, index) => (
                          <CustomEntryRow
                            key={row.key}
                            row={row}
                            index={index}
                            canRemove={customRows.length > 1}
                            qualityOptions={qualityOptions}
                            colorOptions={colorOptions}
                            errors={
                              customRowErrors[row.key] ?? EMPTY_ROW_ERRORS
                            }
                            tareItems={tareItems}
                            onPatch={patchCustomRow}
                            onRemove={removeCustomRow}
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
                      onClick={() => {
                        const next = createCustomItemRow();
                        setCustomRows((current) => [...current, next]);
                        setRowsError(null);
                      }}
                    >
                      <Plus aria-hidden />
                      Add item
                    </Button>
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
                    onClick={() => {
                      const next = createCustomItemRow();
                      setRowSheet({ key: null, draft: next, errors: {} });
                    }}
                  >
                    <Plus aria-hidden />
                    Add item
                  </Button>
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="job-section">
            <div className="dc-section-head">
              <h2 className="job-detail-title">Yarn</h2>
              <TareItemsButton
                options={tareOptions}
                selected={tareItems}
                phone={phone}
                disabled={locked}
                onChangeItems={handleChangeTareItems}
              />
            </div>
            {prefillNotice && (
              <ScreenNotice tone="warning">{prefillNotice}</ScreenNotice>
            )}
            {reopenCount > 0 && (
              <ScreenNotice tone="info">
                {reopenWarningText(reopenCount, "edit")}
              </ScreenNotice>
            )}

            {partyId && !initialDraft && (
              <ReadyOrderRowsPicker
                partyName={selectedPartyName || "party"}
                readyRows={partyReadyRows}
                otherOpenRows={partyOtherOpenRows}
                selectedLineIds={selectedOrderLineIds}
                loading={
                  partyReadyRowsQuery.isPending ||
                  (showOtherOpenRows && partyAllRowsQuery.isPending)
                }
                collapsed={hasOrderRowsPicked}
                expanded={readyPickerExpanded}
                showOtherOpen={showOtherOpenRows}
                onToggleExpanded={() => setReadyPickerExpanded((prev) => !prev)}
                onToggleShowOtherOpen={() =>
                  setShowOtherOpenRows((prev) => !prev)
                }
                onToggleRow={handleToggleOrderRow}
              />
            )}

            {visibleDeliveryGroups.length > 0 &&
              (() => {
                const cards = visibleDeliveryGroups.map((group, index) => (
                  <DeliveryGroupCard
                    key={group.key}
                    group={group}
                    groupIndex={index}
                    canRemoveGroup={visibleDeliveryGroups.length > 1}
                    phone={phone}
                    locked={locked}
                    qualityOptions={qualityOptions}
                    colorOptions={colorOptions}
                    tareItems={tareItems}
                    boxErrors={deliveryBoxErrors[group.key] ?? EMPTY_BOX_ERRORS}
                    groupDenierError={deliveryGroupDenierErrors[group.key]}
                    previewLotNo={
                      autoPreviews.groupLotPreview.get(group.key) ?? null
                    }
                    previewBoxNos={
                      autoPreviews.groupBoxPreviews.get(group.key) ?? []
                    }
                    onPatchGroup={patchGroup}
                    onRemoveGroup={removeGroup}
                    onPatchBox={patchBox}
                    onAddBox={addBox}
                    onRemoveBox={removeBox}
                    onToggleFinish={toggleFinish}
                  />
                ));
                return phone ? (
                  <div className="dc-groups">{cards}</div>
                ) : (
                  <BoxTable label="Yarn and boxes">{cards}</BoxTable>
                );
              })()}

            <div className="dc-groups-toolbar">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={locked}
                onClick={() => {
                  if (hideBlankStarterCard) {
                    setAddedStandalone(true);
                    return;
                  }
                  const next = createBlankDeliveryGroup();
                  setDeliveryGroups((current) => [...current, next]);
                }}
              >
                <Plus aria-hidden />
                Add yarn without an order
              </Button>
              {visibleDeliveryGroups.length > 0 &&
                deliveryTotals.hasAnyValue && (
                  <p
                    className="dc-totals-line"
                    data-invalid={
                      deliveryTotals.hasNegativeNet ? "true" : undefined
                    }
                    aria-live="polite"
                  >
                    {quietTotalsLine(deliveryTotals)}
                    {deliveryTotals.hasNegativeNet
                      ? " · Tare exceeds gross on a box."
                      : ""}
                  </p>
                )}
            </div>
          </div>
        )}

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
                onChange={(event) => {
                  setReason(event.target.value);
                  setHeaderErrors((current) => ({
                    ...current,
                    reason: undefined,
                  }));
                }}
              />
            </Field>
          )}
        </div>

        {phone && challanType === "custom" && (
          <RowSheetDialog
            open={rowSheet !== null}
            onOpenChange={(open) => {
              if (!open) setRowSheet(null);
            }}
            title={
              rowSheet?.key == null
                ? "Add item"
                : `Edit item ${customRows.findIndex((row) => row.key === rowSheet.key) + 1}`
            }
            submitLabel={rowSheet?.key == null ? "Add item" : "Save changes"}
            onSubmit={commitRowSheet}
          >
            {rowSheet && (
              <CustomChallanRowInputs
                row={rowSheet.draft}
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
