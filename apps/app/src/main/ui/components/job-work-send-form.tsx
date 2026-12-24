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
import { Plus, Printer, Trash, TriangleAlert } from "lucide-react";
import {
  JOB_WORK_SERIES,
  directRowWeights,
  roundKg3,
} from "@kataria-syntex/shared/challan-core";
import {
  challanDraftFieldsSchema,
  jobWorkSendFieldsSchema,
  type ChallanDraftRecord,
  type JobWorkSendFields,
  type JobWorkSendRecord,
} from "@kataria-syntex/shared/challan";
import { deliveryChallanHtml } from "@kataria-syntex/shared/delivery-challan-html";
import { colorMap, jobWorkSendView } from "@kataria-syntex/shared/challan-view";
import { fmtKg } from "@kataria-syntex/shared/format";
import {
  formatKgInput,
  isTooPreciseWeight,
  weightPrecisionError,
} from "@kataria-syntex/shared/weight";
import type { MasterKind } from "@kataria-syntex/shared/master-kinds";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import { formatOrderNumber } from "@kataria-syntex/shared/orders-core";
import { printDocument } from "@kataria-syntex/app-core/adapter";
import { randomId } from "@kataria-syntex/app-core/id";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import {
  readOperationRecord,
  saveChallanDraft,
  saveOperationEntry,
} from "@kataria-syntex/app-core/operation-registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { savedPartyMaster, seriesTerms } from "@/lib/operation-print";
import {
  invalidateOperations,
  storeChallanDraft,
  useNextJobWorkSendNumber,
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
import { Button } from "@/ui/components/ui/button";
import { LoadingButton } from "@/ui/components/loading-button";
import { DateField, todayIso } from "@/ui/components/ui/date-field";
import {
  DeliveryAddressField,
  NONE_LOCATION,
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
import { WeightInput } from "@/ui/components/weight-input";
import { WorkPage } from "@/ui/components/work-page";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { useEnterToNext } from "@/ui/hooks/use-enter-to-next";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useOperationSave } from "@/ui/hooks/use-operation-save";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import { animateRowRemoval } from "@/ui/hooks/use-added-row-motion";
import { fmtInt } from "@kataria-syntex/shared/format";
import "@/ui/styles/job-work.css";
import "@/ui/styles/draft-forms.css";

/** A save row from the shared Job Work Challan fields. */
export type SendRowDraft = JobWorkSendFields["rows"][number];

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
function typedKg(text: string): number | null {
  if (isTooPreciseWeight(text)) return null;
  const value = parseNumberField(text);
  return value === null || Number.isNaN(value) ? null : roundKg3(value);
}

function computeRowMetrics(row: SendRowDraft): RowMetrics {
  const rawBags = parseNumberField(row.bags);
  const bags =
    rawBags !== null && Number.isInteger(rawBags) && rawBags >= 0 ? rawBags : 0;
  const rawCones = parseNumberField(row.cones);
  const cones =
    rawCones !== null && Number.isInteger(rawCones) && rawCones >= 0
      ? rawCones
      : 0;
  const gross = typedKg(row.grossKg);
  const less = typedKg(row.lessKg);
  const weights = directRowWeights(
    gross === null ? "" : String(gross),
    less === null ? "" : String(less),
  );
  const grossKg = gross === null ? null : weights.grossKg;
  const netKg = grossKg === null ? null : weights.netKg;
  return {
    bags,
    cones,
    grossKg,
    lessKg: weights.lessKg,
    netKg,
    negativeNet: grossKg !== null && netKg !== null && netKg < 0,
  };
}

function validateSendRow(row: SendRowDraft): RowErrors {
  const issues: RowErrors = {};
  const metrics = computeRowMetrics(row);
  if (!row.lotNo.trim() && !row.boxNo.trim()) {
    issues.lotNo = "Enter a lot number or box number.";
  }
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
  if (isTooPreciseWeight(row.lessKg)) {
    issues.lessKg = weightPrecisionError();
  } else {
    const rawLess = parseNumberField(row.lessKg);
    if (rawLess !== null && (Number.isNaN(rawLess) || rawLess < 0)) {
      issues.lessKg = "Enter zero or a valid tare weight.";
    }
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
      savedPartyMaster(record.jobWorkerId, record.jobWorkerName, {
        id: record.deliveryLocationId ?? "",
        label: record.deliveryLocationLabel,
      }),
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
  qualityOptions,
  colorOptions,
  errors,
  onChange,
}: {
  row: SendRowDraft;
  qualityOptions: PickerOption[];
  colorOptions: PickerOption[];
  errors: RowErrors;
  onChange: (change: Partial<SendRowDraft>) => void;
}) {
  const boxNoId = useId();
  const lotNoId = useId();
  const bagsId = useId();
  const conesId = useId();
  const grossId = useId();
  const lessId = useId();
  const netId = useId();
  const metrics = computeRowMetrics(row);
  const lessInvalid = Boolean(errors.lessKg) || Boolean(errors.netKg);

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
            placeholder="Optional"
            className="tabular-nums"
            onChange={(event) => onChange({ boxNo: event.target.value })}
          />
        </Field>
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
          placeholder="Undyed / Raw"
          optional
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
        <Field data-invalid={lessInvalid || undefined}>
          <FieldLabel htmlFor={lessId}>Tare weight</FieldLabel>
          <UnitSuffixInput
            id={lessId}
            suffix="kg"
            inputMode="decimal"
            placeholder="0"
            value={row.lessKg}
            aria-invalid={lessInvalid || undefined}
            onChange={(lessKg) => onChange({ lessKg })}
          />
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

/**
 * One wide entry-table row. Phone keeps RowSummaryCard + RowSheetDialog; on
 * wide the Rows section reads as a single shared .entry-table, so the column
 * headers name each field and every control carries its full name plus the
 * row as an aria-label. The business logic matches SendRowInputs exactly.
 */
const SendRowTableRow = memo(function SendRowTableRow({
  row,
  index,
  canRemove,
  qualityOptions,
  colorOptions,
  errors,
  onPatch,
  onRemove,
}: {
  row: SendRowDraft;
  index: number;
  canRemove: boolean;
  qualityOptions: PickerOption[];
  colorOptions: PickerOption[];
  errors: RowErrors;
  onPatch: (key: string, change: Partial<SendRowDraft>) => void;
  onRemove: (key: string) => void;
}) {
  const boxNoId = useId();
  const lotNoId = useId();
  const bagsId = useId();
  const conesId = useId();
  const grossId = useId();
  const lessId = useId();
  const netId = useId();
  const metrics = computeRowMetrics(row);
  // A negative net is fixed in the tare weight.
  const lessInvalid = Boolean(errors.lessKg) || Boolean(errors.netKg);
  const rowLabel = `Row ${index + 1}`;
  const patch = (change: Partial<SendRowDraft>) => onPatch(row.key, change);

  return (
    <tr className="entry-row" aria-label={rowLabel}>
      <td>
        <div className="entry-row-index">{index + 1}</div>
      </td>
      <td>
        <Input
          id={boxNoId}
          aria-label={`Box number, ${rowLabel}`}
          value={row.boxNo}
          enterKeyHint="next"
          maxLength={32}
          placeholder="No. e.g. 12"
          className="tabular-nums"
          onChange={(event) => patch({ boxNo: event.target.value })}
        />
      </td>
      <td>
        <Input
          id={lotNoId}
          aria-label={`Lot number, ${rowLabel}`}
          value={row.lotNo}
          required={!row.boxNo.trim()}
          enterKeyHint="next"
          maxLength={60}
          placeholder="e.g. KS-1"
          className="tabular-nums"
          aria-invalid={Boolean(errors.lotNo) || undefined}
          onChange={(event) => patch({ lotNo: event.target.value })}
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
          onChange={(denier) => patch({ denier: denier ?? "" })}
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
          clearLabel="Undyed / Raw"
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
          aria-label={`Gross weight, ${rowLabel}`}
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
          id={lessId}
          aria-label={`Tare weight, ${rowLabel}`}
          inputMode="decimal"
          placeholder="0"
          value={row.lessKg}
          aria-invalid={lessInvalid || undefined}
          onChange={(event) => patch({ lessKg: event.target.value })}
          className="entry-cell-num"
        />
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
          aria-label={`Bags, ${rowLabel}`}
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
          aria-label={`Cones, ${rowLabel}`}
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

export function JobWorkSendForm({
  companyId,
  initialDraft,
  draft = null,
  initialOrderId = null,
  onBack,
  onSaved,
}: {
  companyId: string;
  initialDraft: JobWorkSendRecord | null;
  /** Server-stored draft being edited or converted. */
  draft?: ChallanDraftRecord | null;
  /** `?orderId` from a deep link, used only for a new send. */
  initialOrderId?: string | null;
  onBack: () => void;
  onSaved: () => void;
}) {
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const operationSave = useOperationSave("job_work_send");
  const { save, locked, recovery } = operationSave;
  const draftRecord = draft;
  const draftFields = draftRecord;
  const [draftSaving, setDraftSaving] = useState(false);
  usePendingSaveGuard(draftSaving);
  const parties = useMasters((state) => state.parties);
  const addParty = useMasters((state) => state.addParty);
  const qualities = useMasters((state) => state.qualities);

  const colorsQuery = useQuery({
    ...masterListQuery(account, "color"),
    enabled: Boolean(account),
  });
  const partyMastersQuery = useQuery({
    ...masterListQuery(account, "party"),
    enabled: Boolean(account),
  });
  const orderPicker = useOrderOptions(companyId);

  const jobWorkerOptions = useMemo<PickerOption[]>(() => {
    const options = [...parties]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((party) => ({ id: party.id, name: party.name }));
    const savedWorkerId = draftFields?.jobWorkerId ?? initialDraft?.jobWorkerId;
    const savedWorkerName =
      draftFields?.jobWorkerName ?? initialDraft?.jobWorkerName;
    if (
      savedWorkerId &&
      !options.some((option) => option.id === savedWorkerId)
    ) {
      options.unshift({
        id: savedWorkerId,
        name: savedWorkerName || "Job worker",
      });
    }
    return options;
  }, [
    parties,
    draftFields?.jobWorkerId,
    draftFields?.jobWorkerName,
    initialDraft?.jobWorkerId,
    initialDraft?.jobWorkerName,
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

  const [date, setDate] = useState(
    draftFields ? draftFields.date : (initialDraft?.date ?? todayIso()),
  );
  const [invalidDate, setInvalidDate] = useState(false);
  const [dueDate, setDueDate] = useState(
    draftFields ? (draftFields.dueDate ?? "") : (initialDraft?.dueDate ?? ""),
  );
  const [invalidDueDate, setInvalidDueDate] = useState(false);
  const [jobWorkerId, setJobWorkerId] = useState<string | null>(
    draftFields?.jobWorkerId ?? initialDraft?.jobWorkerId ?? null,
  );
  const [deliveryLocationId, setDeliveryLocationId] = useState<string>(
    draftFields?.deliveryLocationId ??
      initialDraft?.deliveryLocationId ??
      NONE_LOCATION,
  );
  const [orderId, setOrderId] = useState<string | null>(
    draftFields?.orderId ?? initialDraft?.orderId ?? initialOrderId ?? null,
  );
  const [orderNo, setOrderNo] = useState(
    draftFields?.orderNo ?? initialDraft?.orderNo ?? "",
  );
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
  const [remarks, setRemarks] = useState(
    draftFields?.remarks ?? initialDraft?.remarks ?? "",
  );
  const [reason, setReason] = useState("");
  const [rows, setRows] = useState<SendRowDraft[]>(() => {
    if (draftFields) {
      if (!draftFields.rows.length)
        return phoneAtMount() ? [] : [createSendRow()];
      return draftFields.rows.map((row) => ({
        key: row.key || randomId(),
        boxNo: row.boxNo,
        lotNo: row.lotNo,
        denier: row.denier,
        colorId: row.colorId,
        colorLabel: row.colorLabel,
        bags: row.bags,
        cones: row.cones,
        grossKg: row.grossKg,
        lessKg: row.lessKg ?? "",
      }));
    }
    return initialDraft?.rows.length
      ? initialDraft.rows
      : phoneAtMount()
        ? []
        : [createSendRow()];
  });
  const selectedWorkerRecord = useMemo(
    () =>
      (partyMastersQuery.data?.records ?? []).find(
        (record) => record.kind === "party" && record.id === jobWorkerId,
      ),
    [partyMastersQuery.data, jobWorkerId],
  );
  const workerLocations = useMemo(() => {
    if (selectedWorkerRecord?.kind === "party")
      return selectedWorkerRecord.locations;
    const savedLocationId =
      draftFields?.deliveryLocationId ?? initialDraft?.deliveryLocationId;
    const savedLocationLabel =
      draftFields?.deliveryLocationLabel ?? initialDraft?.deliveryLocationLabel;
    const savedWorkerId = draftFields?.jobWorkerId ?? initialDraft?.jobWorkerId;
    if (
      savedLocationId &&
      savedLocationLabel &&
      jobWorkerId === savedWorkerId &&
      deliveryLocationId === savedLocationId
    ) {
      return [{ id: savedLocationId, address: savedLocationLabel }];
    }
    return [];
  }, [
    selectedWorkerRecord,
    draftFields?.deliveryLocationId,
    draftFields?.deliveryLocationLabel,
    draftFields?.jobWorkerId,
    initialDraft,
    jobWorkerId,
    deliveryLocationId,
  ]);
  const activeLocationId =
    !partyMastersQuery.isSuccess ||
    workerLocations.some((loc) => loc.id === deliveryLocationId)
      ? deliveryLocationId
      : NONE_LOCATION;
  const selectedLocation =
    workerLocations.find((loc) => loc.id === activeLocationId) ?? null;
  const locationLabel =
    selectedLocation?.address ??
    (activeLocationId ===
    (draftFields?.deliveryLocationId ?? initialDraft?.deliveryLocationId)
      ? (draftFields?.deliveryLocationLabel ??
        initialDraft?.deliveryLocationLabel ??
        "")
      : "");
  const [headerErrors, setHeaderErrors] = useState<{
    date?: string;
    dueDate?: string;
    jobWorkerId?: string;
  }>({});
  const [rowErrors, setRowErrors] = useState<Record<string, RowErrors>>({});
  const [rowsError, setRowsError] = useState<string | null>(null);
  const [rowSheet, setRowSheet] = useState<RowSheetState | null>(null);

  const nextNumber = useNextJobWorkSendNumber(companyId, date);

  // Set when a deep-link prefill changes the draft, so the discard guard can
  // take the settled draft as its baseline instead of calling it unsaved.
  const prefillBaseline = useRef(false);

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
      deliveryLocationId,
      orderId,
      orderNo,
      remarks,
      rows,
      reason,
    ],
    [
      date,
      dueDate,
      jobWorkerId,
      deliveryLocationId,
      orderId,
      orderNo,
      remarks,
      rows,
      reason,
    ],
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
  const formRef = useRef<HTMLFormElement>(null);
  const createdIdRef = useRef<string | null>(null);
  const printAfterSave = useRef(false);
  const remarksId = useId();
  const reasonId = useId();
  const locationLabelId = useId();

  const totals = useMemo(() => {
    let totalBags = 0;
    let totalCones = 0;
    let totalGrossKg = 0;
    let totalLessKg = 0;
    let totalNetKg = 0;
    let hasNegativeNet = false;
    for (const row of rows) {
      const metrics = computeRowMetrics(row);
      totalBags += metrics.bags;
      totalCones += metrics.cones;
      if (metrics.grossKg === null) continue;
      totalGrossKg += metrics.grossKg;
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
  }, [rows]);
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
    const issues = validateSendRow(rowSheet.draft);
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
    setRowSheet({ key: null, draft: createSendRow(), errors: {} });
  };

  const handleSaveDraft = () => {
    if (locked || draftSaving) return;
    const jobWorkerName =
      parties.find((party) => party.id === jobWorkerId)?.name ??
      draftFields?.jobWorkerName ??
      initialDraft?.jobWorkerName ??
      "";
    const parsed = challanDraftFieldsSchema.safeParse({
      companyId,
      challanType: "job_work_send",
      date,
      dueDate: dueDate || null,
      jobWorkerId,
      jobWorkerName,
      orderId,
      orderNo: orderId ? orderNo : "",
      deliveryLocationId:
        activeLocationId === NONE_LOCATION ? null : activeLocationId,
      deliveryLocationLabel:
        activeLocationId === NONE_LOCATION ? "" : locationLabel,
      remarks: remarks.trim(),
      closedManually: initialDraft?.closedManually ?? false,
      rows: rows.map((row) => ({
        ...row,
        colorLabel: row.colorId
          ? (colorNameById.get(row.colorId) ?? row.colorLabel)
          : "",
      })),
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
    const print = printAfterSave.current;
    printAfterSave.current = false;
    if (locked || draftSaving) return;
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
      const issues = validateSendRow(row);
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

    const jobWorkerName =
      parties.find((party) => party.id === jobWorkerId)?.name ??
      draftFields?.jobWorkerName ??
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
      deliveryLocationId:
        activeLocationId === NONE_LOCATION ? null : activeLocationId,
      deliveryLocationLabel:
        activeLocationId === NONE_LOCATION ? "" : locationLabel,
      remarks: remarks.trim(),
      closedManually: initialDraft?.closedManually ?? false,
      rows: rows.map((row) => ({
        key: row.key,
        boxNo: row.boxNo.trim(),
        lotNo: row.lotNo.trim(),
        denier: row.denier.trim(),
        colorId: row.colorId,
        colorLabel: row.colorId
          ? (colorNameById.get(row.colorId) ?? row.colorLabel)
          : "",
        bags: row.bags,
        cones: row.cones,
        grossKg: formatKgInput(typedKg(row.grossKg) ?? 0),
        lessKg: formatKgInput(typedKg(row.lessKg) ?? 0),
      })),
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
        ...(draftRecord ? { draftId: draftRecord.id } : {}),
      },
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
          : draftRecord
            ? "Edit Job Work Challan draft"
            : "New Job Work Challan"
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
                Save &amp; print challan
              </Button>
              <LoadingButton
                type="submit"
                form="job-work-send-fields"
                loading={operationSave.busy === "write"}
                disabled={locked || draftSaving}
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
        inert={locked || draftSaving}
        onSubmit={(event) => {
          if (event.target !== event.currentTarget) return;
          event.preventDefault();
          handleSubmit();
        }}
      >
        <div className="receipt-details-grid job-work-send-header-grid">
          <DateField
            label="Send date"
            value={date}
            description={
              initialDraft
                ? `${initialDraft.sendNo} · financial year ${initialDraft.financialYear || "-"}`
                : draftRecord
                  ? "Draft · no number yet"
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
          <div className="party-address-pair">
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
                if (id !== jobWorkerId) setDeliveryLocationId(NONE_LOCATION);
              }}
            />
            <DeliveryAddressField
              labelId={locationLabelId}
              partyId={jobWorkerId}
              locations={workerLocations}
              value={activeLocationId}
              onChange={setDeliveryLocationId}
            />
          </div>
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
          <h2 className="job-detail-title">Rows</h2>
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

          {phone ? (
            rows.map((row, index) => {
              const metrics = computeRowMetrics(row);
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
                          row.boxNo && `Box ${row.boxNo}`,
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
                      Gross weight (kg)
                    </th>
                    <th scope="col" className="entry-th-num entry-col-num">
                      Tare weight (kg)
                    </th>
                    <th scope="col" className="entry-th-num">
                      Net weight (kg)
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
              Add row
            </Button>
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

/** True while a row still holds nothing staff typed. */
function isBlankSendRow(row: SendRowDraft): boolean {
  return !(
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
