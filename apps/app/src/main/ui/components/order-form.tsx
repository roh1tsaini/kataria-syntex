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
import { Plus, Trash } from "lucide-react";
import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { randomId } from "@kataria-syntex/app-core/id";
import {
  OrderCreateSaveController,
  type OrderCreateSaveState,
} from "@kataria-syntex/app-core/order-create-save";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { formatOperationNumber } from "@kataria-syntex/shared/challan-core";
import { fmtDay, fmtInt } from "@kataria-syntex/shared/format";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import {
  findDuplicateOrderMatches,
  MAX_ORDERS_PER_SAVE,
} from "@kataria-syntex/shared/orders-core";
import {
  orderCreateInputSchema,
  orderUpdateInputSchema,
  type OrderDuplicateMatch,
  type OrderNumbering,
  type OrderRecord,
} from "@kataria-syntex/shared/orders";
import {
  checkDuplicateOrders,
  fetchOrder,
  updateOrder,
} from "@/lib/business-api";
import { colorPickerOptions, qualityPickerOptions } from "@/lib/master-options";
import { masterListQuery } from "@/lib/masters-api";
import { useOrderNumbering } from "@/lib/order-numbering";
import { registerAccountKey } from "@/lib/query";
import { useMasters } from "@/store/masters";
import {
  DeliveryAddressField,
  type AddressOption,
} from "@/ui/components/delivery-address-field";
import { slashTitle } from "@/ui/components/heading-text";
import { LoadingButton } from "@/ui/components/loading-button";
import { TextBar } from "@/ui/components/motion";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { UnitSuffixInput } from "@/ui/components/suffix-input";
import { Button } from "@/ui/components/ui/button";
import { DateField, todayIso } from "@/ui/components/ui/date-field";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { PickerField, type PickerOption } from "@/ui/components/ui/picker";
import {
  focusFirstInvalid,
  RowSheetDialog,
  RowSummaryCard,
} from "@/ui/components/ui/row-sheet";
import { Textarea } from "@/ui/components/ui/textarea";
import { useTooltip } from "@/ui/components/ui/tooltip";
import { WorkPage } from "@/ui/components/work-page";
import { animateRowRemoval } from "@/ui/hooks/use-added-row-motion";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { useEnterToNext } from "@/ui/hooks/use-enter-to-next";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import "@/ui/styles/job-work.css";

type OrderFormProps = {
  companyId: string;
  order: OrderRecord | null;
  onBack: () => void;
  onSaved: (orders: readonly OrderRecord[]) => void;
  onReloaded?: (order: OrderRecord) => void;
};

type OrderEntry = {
  key: string;
  /** Still exactly what was copied from the line above, so not an order yet. */
  untouched: boolean;
  partyId: string | null;
  deliveryLocationId: string | null;
  denier: string;
  colorId: string | null;
  colorName: string | null;
  cones: string;
  kg: string;
  jobWorkerId: string | null;
  jobWorkerName: string | null;
  dueDate: string;
};

type EntryErrors = {
  partyId?: string;
  denier?: string;
  cones?: string;
  kg?: string;
  dueDate?: string;
};

const EMPTY_MASTER_RECORDS: MasterRecord[] = [];
const EMPTY_ERRORS: EntryErrors = {};

/** Starts blank, or copies party, address, denier, job worker and delivery date from the order above. */
function newOrderEntry(previous?: OrderEntry): OrderEntry {
  return {
    key: randomId(),
    untouched: true,
    partyId: previous?.partyId ?? null,
    deliveryLocationId: previous?.deliveryLocationId ?? null,
    denier: previous?.denier ?? "",
    colorId: null,
    colorName: null,
    cones: "",
    kg: "",
    jobWorkerId: previous?.jobWorkerId ?? null,
    jobWorkerName: previous?.jobWorkerName ?? null,
    dueDate: previous?.dueDate ?? "",
  };
}

function entryFromRecord(order: OrderRecord): OrderEntry {
  return {
    key: order.id,
    untouched: false,
    partyId: order.partyId,
    deliveryLocationId: order.deliveryLocationId,
    denier: order.denier,
    colorId: order.colorId,
    colorName: order.colorName,
    cones: order.targetCones?.toString() ?? "",
    kg: order.targetKg?.toString() ?? "",
    jobWorkerId: order.jobWorkerId,
    jobWorkerName: order.jobWorkerName,
    dueDate: order.dueDate ?? "",
  };
}

function isEntryEmpty(entry: OrderEntry): boolean {
  if (entry.untouched) return true;
  return (
    !entry.partyId &&
    !entry.deliveryLocationId &&
    !entry.denier.trim() &&
    !entry.colorId &&
    !entry.cones.trim() &&
    !entry.kg.trim() &&
    !entry.jobWorkerId &&
    !entry.dueDate.trim()
  );
}

const parseOptionalNumber = (value: string) =>
  value.trim() ? Number(value) : null;

function mapOrderIssue(issue: {
  code: string;
  path: PropertyKey[];
  message: string;
}): string {
  const leaf = issue.path.at(-1);
  if (leaf === "partyId") return "Choose a party.";
  if (leaf === "jobWorkerId") return "Choose a job worker.";
  if (leaf === "denier") return "Choose a denier or quality.";
  if (leaf === "date") return "Choose a valid order date.";
  if (leaf === "dueDate") {
    return issue.code === "custom"
      ? issue.message
      : "Choose a valid delivery date.";
  }
  if (leaf === "targetKg") return "Enter a valid rough weight above zero.";
  if (leaf === "targetCones") return "Enter a whole number of cones.";
  if (leaf === "notes") return "Note is too long.";
  if (leaf === "orders") {
    return issue.code === "too_small"
      ? "Add at least one order."
      : issue.message;
  }
  return issue.message;
}

function errorFieldKey(
  leaf: PropertyKey | undefined,
): keyof EntryErrors | null {
  if (leaf === "partyId") return "partyId";
  if (leaf === "denier") return "denier";
  if (leaf === "targetCones") return "cones";
  if (leaf === "targetKg") return "kg";
  if (leaf === "dueDate") return "dueDate";
  return null;
}

/** The address a party starts with, the same in every form. */
function firstAddressId(
  records: readonly MasterRecord[],
  partyId: string | null,
): string | null {
  if (!partyId) return null;
  const party = records.find(
    (item) => item.kind === "party" && item.id === partyId,
  );
  if (party?.kind !== "party") return null;
  return party.locations[0]?.id ?? null;
}

function partyLocations(
  records: readonly MasterRecord[],
  partyId: string | null,
  savedOrder?: OrderRecord | null,
): AddressOption[] {
  const selected = partyId
    ? records.find((item) => item.kind === "party" && item.id === partyId)
    : undefined;
  const options: AddressOption[] =
    selected?.kind === "party" ? [...selected.locations] : [];
  if (
    savedOrder &&
    savedOrder.partyId === partyId &&
    savedOrder.deliveryLocationId &&
    !options.some((item) => item.id === savedOrder.deliveryLocationId) &&
    savedOrder.deliveryLocationAddress
  ) {
    options.unshift({
      id: savedOrder.deliveryLocationId,
      address: savedOrder.deliveryLocationAddress,
    });
  }
  return options;
}

function formatPreviewNumber(
  numbering: OrderNumbering | undefined,
  sequenceIndex: number,
): string | null {
  if (!numbering) return null;
  return formatOperationNumber(
    numbering.prefix,
    numbering.nextNumber + sequenceIndex,
    numbering.suffix,
  );
}

const ENTRY_CONTROL_SELECTOR = [
  'input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="file"])',
  "textarea",
  "select",
  '[data-slot="select-trigger"]',
  '[role="combobox"]',
].join(", ");

function isFocusableControl(el: HTMLElement): boolean {
  if (el.closest("[hidden], [inert], [aria-hidden='true']")) return false;
  if (el.matches(':disabled, [aria-disabled="true"]')) return false;
  if (el.closest("fieldset:disabled")) return false;
  if (el.tabIndex < 0) return false;
  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden") return false;
  return el.getClientRects().length > 0;
}

function OrderSuffixField({
  label,
  suffix,
  inputMode,
  value,
  onChange,
  error,
}: {
  label: string;
  suffix: string;
  inputMode: "decimal" | "numeric";
  value: string;
  onChange: (value: string) => void;
  error?: string;
}) {
  const id = useId();
  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <UnitSuffixInput
        id={id}
        suffix={suffix}
        inputMode={inputMode}
        value={value}
        onChange={onChange}
        aria-invalid={error ? true : undefined}
      />
    </Field>
  );
}

type SharedOptions = {
  records: readonly MasterRecord[];
  partyOptions: PickerOption[];
  qualityOptions: PickerOption[];
  colorOptions: PickerOption[];
  jobWorkerOptions: PickerOption[];
  partiesPending: boolean;
  jobWorkerNameFor: (id: string) => string | null;
  colorNameFor: (id: string) => string | null;
};

/** One order as a row in the wide New order entry table. */
const OrderEntryRow = memo(function OrderEntryRow({
  entry,
  index,
  previewNo,
  numberingPending,
  canRemove,
  errors,
  invalidDue,
  options,
  onChange,
  onPartyChange,
  onRemove,
  onInvalidDueChange,
}: {
  entry: OrderEntry;
  index: number;
  previewNo: string | null;
  numberingPending: boolean;
  canRemove: boolean;
  errors: EntryErrors;
  invalidDue: boolean;
  options: SharedOptions;
  onChange: (key: string, patch: Partial<OrderEntry>) => void;
  onPartyChange: (key: string, nextPartyId: string | null) => void;
  onRemove: (key: string) => void;
  onInvalidDueChange: (key: string, invalid: boolean) => void;
}) {
  const removeTooltip = useTooltip("Remove");
  const labelNo = previewNo ?? `Order ${index + 1}`;
  const locations = useMemo(
    () => partyLocations(options.records, entry.partyId),
    [options.records, entry.partyId],
  );
  return (
    <tr className="entry-row" data-order-row={entry.key} aria-label={labelNo}>
      <td>
        <div className="entry-row-index">
          {numberingPending ? <TextBar className="w-12" /> : (previewNo ?? "-")}
        </div>
      </td>
      <td className="entry-col-picker" data-order-field="party">
        <PickerField
          label="Party"
          accessibleLabel={`Party, ${labelNo}`}
          hideLabel
          value={entry.partyId}
          options={options.partyOptions}
          placeholder="Choose party"
          error={errors.partyId}
          required
          onChange={(nextId) => onPartyChange(entry.key, nextId)}
        />
      </td>
      <td className="entry-col-picker" data-order-field="address">
        <DeliveryAddressField
          label="Address"
          accessibleLabel={`Address, ${labelNo}`}
          hideLabel
          partyId={entry.partyId}
          locations={locations}
          value={entry.deliveryLocationId}
          loading={options.partiesPending}
          onChange={(deliveryLocationId) =>
            onChange(entry.key, { deliveryLocationId })
          }
        />
      </td>
      <td className="entry-col-picker" data-order-field="denier">
        <PickerField
          label="Denier / quality"
          accessibleLabel={`Denier / quality, ${labelNo}`}
          hideLabel
          value={entry.denier || null}
          options={options.qualityOptions}
          placeholder="Choose"
          error={errors.denier}
          required
          onChange={(denier) => onChange(entry.key, { denier: denier ?? "" })}
        />
      </td>
      <td className="entry-col-picker" data-order-field="color">
        <PickerField
          label="Color"
          accessibleLabel={`Color, ${labelNo}`}
          hideLabel
          value={entry.colorId}
          options={options.colorOptions}
          placeholder="Choose"
          optional
          clearLabel="None"
          onChange={(colorId) =>
            onChange(entry.key, {
              colorId,
              colorName: colorId ? options.colorNameFor(colorId) : null,
            })
          }
        />
      </td>
      <td data-order-field="cones">
        <Input
          inputMode="numeric"
          value={entry.cones}
          onChange={(event) =>
            onChange(entry.key, { cones: event.target.value })
          }
          aria-label={`Cones, ${labelNo}`}
          aria-invalid={errors.cones ? true : undefined}
          className="entry-cell-num"
        />
      </td>
      <td data-order-field="kg">
        <Input
          inputMode="decimal"
          value={entry.kg}
          onChange={(event) => onChange(entry.key, { kg: event.target.value })}
          aria-label={`Rough weight, ${labelNo}`}
          aria-invalid={errors.kg ? true : undefined}
          className="entry-cell-num"
        />
      </td>
      <td className="entry-col-picker" data-order-field="jobWorker">
        <PickerField
          label="Job worker"
          accessibleLabel={`Job worker, ${labelNo}`}
          hideLabel
          value={entry.jobWorkerId}
          options={options.jobWorkerOptions}
          placeholder="None"
          optional
          clearLabel="None"
          onChange={(jobWorkerId) =>
            onChange(entry.key, {
              jobWorkerId,
              jobWorkerName: jobWorkerId
                ? (options.jobWorkerNameFor(jobWorkerId) ?? entry.jobWorkerName)
                : null,
            })
          }
        />
      </td>
      <td data-order-field="dueDate">
        <DateField
          label="Delivery date"
          accessibleLabel={`Delivery date, ${labelNo}`}
          hideLabel
          value={entry.dueDate}
          onChange={(dueDate) => onChange(entry.key, { dueDate })}
          optional
          error={errors.dueDate ?? (invalidDue ? "Invalid date" : undefined)}
          onInvalidChange={(invalid) => onInvalidDueChange(entry.key, invalid)}
        />
      </td>
      <td className="entry-cell-actions">
        {canRemove && (
          <button
            type="button"
            className="entry-row-remove"
            aria-label={`Remove ${labelNo}`}
            {...removeTooltip}
            onClick={async (event) => {
              const row =
                event.currentTarget.closest<HTMLElement>(".entry-row");
              if (row) row.dataset.removing = "true";
              await animateRowRemoval(row);
              onRemove(entry.key);
            }}
          >
            <Trash aria-hidden />
          </button>
        )}
      </td>
    </tr>
  );
});

/** Shared fields for the phone sheet (New order) and Edit order form. */
function SingleOrderFields({
  entry,
  errors,
  options,
  savedOrder,
  onChange,
  onPartyChange,
  onInvalidDueChange,
}: {
  entry: OrderEntry;
  errors: EntryErrors;
  options: SharedOptions;
  savedOrder?: OrderRecord | null;
  onChange: (patch: Partial<OrderEntry>) => void;
  onPartyChange: (nextPartyId: string | null) => void;
  onInvalidDueChange?: (invalid: boolean) => void;
}) {
  const locations = useMemo(
    () => partyLocations(options.records, entry.partyId, savedOrder),
    [options.records, entry.partyId, savedOrder],
  );
  return (
    <div className="job-field-grid">
      <PickerField
        label="Party"
        value={entry.partyId}
        options={options.partyOptions}
        placeholder="Choose party"
        error={errors.partyId}
        required
        onChange={onPartyChange}
      />
      <DeliveryAddressField
        label="Address"
        partyId={entry.partyId}
        locations={locations}
        value={entry.deliveryLocationId}
        loading={options.partiesPending}
        onChange={(deliveryLocationId) => onChange({ deliveryLocationId })}
      />
      <PickerField
        label="Denier / quality"
        value={entry.denier || null}
        options={options.qualityOptions}
        placeholder="Choose denier"
        error={errors.denier}
        required
        onChange={(denier) => onChange({ denier: denier ?? "" })}
      />
      <PickerField
        label="Color"
        value={entry.colorId}
        options={options.colorOptions}
        placeholder="Choose color"
        optional
        clearLabel="None"
        onChange={(colorId) =>
          onChange({
            colorId,
            colorName: colorId ? options.colorNameFor(colorId) : null,
          })
        }
      />
      <OrderSuffixField
        label="Cones"
        suffix="cones"
        inputMode="numeric"
        value={entry.cones}
        onChange={(cones) => onChange({ cones })}
        error={errors.cones}
      />
      <OrderSuffixField
        label="Rough weight"
        suffix="kg"
        inputMode="decimal"
        value={entry.kg}
        onChange={(kg) => onChange({ kg })}
        error={errors.kg}
      />
      <PickerField
        label="Job worker"
        value={entry.jobWorkerId}
        options={options.jobWorkerOptions}
        placeholder="None"
        optional
        clearLabel="None"
        onChange={(jobWorkerId) =>
          onChange({
            jobWorkerId,
            jobWorkerName: jobWorkerId
              ? (options.jobWorkerNameFor(jobWorkerId) ?? entry.jobWorkerName)
              : null,
          })
        }
      />
      <DateField
        label="Delivery date"
        value={entry.dueDate}
        onChange={(dueDate) => onChange({ dueDate })}
        optional
        error={errors.dueDate}
        onInvalidChange={onInvalidDueChange}
      />
    </div>
  );
}

type EntrySheet = {
  key: string | null;
  draft: OrderEntry;
  errors: EntryErrors;
};

export function OrderForm({
  companyId,
  order,
  onBack,
  onSaved,
  onReloaded,
}: OrderFormProps) {
  if (order) {
    return (
      <EditOrderForm
        companyId={companyId}
        order={order}
        onBack={onBack}
        onSaved={onSaved}
        onReloaded={onReloaded}
      />
    );
  }
  return (
    <NewOrdersForm companyId={companyId} onBack={onBack} onSaved={onSaved} />
  );
}

function useOrderFormMasters(
  companyId: string,
  entries: readonly OrderEntry[],
  savedOrder?: OrderRecord | null,
) {
  const user = useAuth((state) => state.user);
  const parties = useMasters((state) => state.parties);
  const qualities = useMasters((state) => state.qualities);
  const account = registerAccountKey(user);

  const partyQuery = useQuery({
    ...masterListQuery(account, "party"),
    enabled: Boolean(account),
  });
  const colorQuery = useQuery({
    ...masterListQuery(account, "color"),
    enabled: Boolean(account),
  });
  const records = partyQuery.data?.records ?? EMPTY_MASTER_RECORDS;
  const colors = colorQuery.data?.records ?? EMPTY_MASTER_RECORDS;
  const mastersError = partyQuery.error ?? colorQuery.error;
  useEffect(() => {
    if (mastersError) notifyFormErrors(friendlyError(mastersError));
  }, [mastersError]);

  const partyOptions = useMemo<PickerOption[]>(() => {
    const list = [...parties]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((item) => ({ id: item.id, name: item.name }));
    if (
      savedOrder &&
      !list.some((option) => option.id === savedOrder.partyId)
    ) {
      list.unshift({
        id: savedOrder.partyId,
        name: savedOrder.partyName || "Unknown party",
      });
    }
    return list;
  }, [parties, savedOrder]);

  const qualityOptions = useMemo(
    () => qualityPickerOptions(qualities),
    [qualities],
  );

  const colorOptions = useMemo(() => {
    const list = colorPickerOptions(colors);
    for (const entry of entries) {
      if (
        entry.colorId &&
        entry.colorName &&
        !list.some((option) => option.id === entry.colorId)
      ) {
        list.unshift({ id: entry.colorId, name: entry.colorName });
      }
    }
    return list;
  }, [colors, entries]);

  const jobWorkerOptions = useMemo<PickerOption[]>(() => {
    const list = [...parties]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((item) => ({ id: item.id, name: item.name }));
    for (const entry of entries) {
      if (
        entry.jobWorkerId &&
        entry.jobWorkerName &&
        !list.some((option) => option.id === entry.jobWorkerId)
      ) {
        list.unshift({ id: entry.jobWorkerId, name: entry.jobWorkerName });
      }
    }
    return list;
  }, [parties, entries]);

  const partyNames = useMemo(
    () => new Map(partyOptions.map(({ id, name }) => [id, name])),
    [partyOptions],
  );
  const colorNames = useMemo(
    () => new Map(colorOptions.map(({ id, name }) => [id, name])),
    [colorOptions],
  );
  const jobWorkerNames = useMemo(
    () => new Map(jobWorkerOptions.map(({ id, name }) => [id, name])),
    [jobWorkerOptions],
  );

  const colorNameFor = useCallback(
    (id: string) => colorNames.get(id) ?? null,
    [colorNames],
  );
  const jobWorkerNameFor = useCallback(
    (id: string) => jobWorkerNames.get(id) ?? null,
    [jobWorkerNames],
  );

  const options = useMemo<SharedOptions>(
    () => ({
      records,
      partyOptions,
      qualityOptions,
      colorOptions,
      jobWorkerOptions,
      partiesPending: partyQuery.isPending,
      jobWorkerNameFor,
      colorNameFor,
    }),
    [
      records,
      partyOptions,
      qualityOptions,
      colorOptions,
      jobWorkerOptions,
      partyQuery.isPending,
      jobWorkerNameFor,
      colorNameFor,
    ],
  );

  return {
    records,
    partyQueryPending: partyQuery.isPending,
    partyNames,
    colorNames,
    options,
    companyId,
  };
}

function useDuplicateMatchesByParty(
  companyId: string,
  date: string,
  invalidDate: boolean,
  partyIds: readonly string[],
  excludeOrderId?: string,
) {
  const [matchesByParty, setMatchesByParty] = useState<
    ReadonlyMap<string, readonly OrderDuplicateMatch[]>
  >(() => new Map());
  const partyKey = useMemo(
    () => [...new Set(partyIds.filter(Boolean))].sort().join(","),
    [partyIds],
  );

  useEffect(() => {
    setMatchesByParty(new Map());
    if (!partyKey || !/^\d{4}-\d{2}-\d{2}$/.test(date) || invalidDate) return;
    const ids = partyKey.split(",");
    const controller = new AbortController();
    void Promise.all(
      ids.map(async (partyId) => {
        try {
          const matches = await checkDuplicateOrders(
            {
              companyId,
              partyId,
              date,
              exclude: excludeOrderId,
            },
            controller.signal,
          );
          return [partyId, matches] as const;
        } catch {
          return [partyId, [] as OrderDuplicateMatch[]] as const;
        }
      }),
    ).then((results) => {
      if (controller.signal.aborted) return;
      setMatchesByParty(new Map(results));
    });
    return () => controller.abort();
  }, [companyId, date, invalidDate, partyKey, excludeOrderId]);

  return matchesByParty;
}

function NewOrdersForm({
  companyId,
  onBack,
  onSaved,
}: {
  companyId: string;
  onBack: () => void;
  onSaved: (orders: readonly OrderRecord[]) => void;
}) {
  const phone = useFormFactor();
  const [date, setDate] = useState(todayIso());
  const [invalidDate, setInvalidDate] = useState(false);
  const [entries, setEntries] = useState<OrderEntry[]>(() => {
    const narrow =
      typeof window !== "undefined" &&
      window.matchMedia("(width < 768px)").matches;
    return narrow ? [] : [newOrderEntry()];
  });
  const [sheet, setSheet] = useState<EntrySheet | null>(null);
  const [dateError, setDateError] = useState<string | undefined>(undefined);
  const [rowErrors, setRowErrors] = useState<Record<string, EntryErrors>>({});
  const [invalidDueByKey, setInvalidDueByKey] = useState<
    Record<string, boolean>
  >({});
  const [save, setSave] = useState<OrderCreateSaveState>({ status: "idle" });
  const formRef = useRef<HTMLFormElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const controller = useRef<OrderCreateSaveController | null>(null);
  const focusColorKeyRef = useRef<string | null>(null);
  const pendingPartyByRowRef = useRef<Map<string, string>>(new Map());
  const pendingSheetPartyRef = useRef<string | null>(null);

  const numberingQuery = useOrderNumbering(companyId, date);
  const { records, partyQueryPending, partyNames, colorNames, options } =
    useOrderFormMasters(companyId, entries);

  // Fill address automatically once the party list finishes loading, if a
  // line picked a party while it was still pending.
  useEffect(() => {
    if (partyQueryPending) return;
    if (pendingPartyByRowRef.current.size > 0) {
      const pending = [...pendingPartyByRowRef.current.entries()];
      pendingPartyByRowRef.current.clear();
      setEntries((current) =>
        current.map((entry) => {
          const waited = pending.find(([key]) => key === entry.key)?.[1];
          if (!waited || waited !== entry.partyId) return entry;
          return {
            ...entry,
            deliveryLocationId: firstAddressId(records, entry.partyId),
          };
        }),
      );
    }
    if (pendingSheetPartyRef.current) {
      const waited = pendingSheetPartyRef.current;
      pendingSheetPartyRef.current = null;
      setSheet((current) => {
        if (!current || current.draft.partyId !== waited) return current;
        return {
          ...current,
          draft: {
            ...current.draft,
            deliveryLocationId: firstAddressId(records, waited),
          },
        };
      });
    }
  }, [partyQueryPending, records]);

  useEffect(
    () => () => {
      controller.current?.dispose();
    },
    [],
  );

  // Focus Color after adding a new row on wide screens.
  useEffect(() => {
    const key = focusColorKeyRef.current;
    if (!key) return;
    focusColorKeyRef.current = null;
    requestAnimationFrame(() => {
      const input = formRef.current?.querySelector<HTMLInputElement>(
        `[data-order-row="${CSS.escape(key)}"][data-order-field="color"] input, [data-order-row="${CSS.escape(key)}"] [data-order-field="color"] input`,
      );
      input?.focus();
    });
  }, [entries]);

  const blocked =
    save.status === "uncertain" ||
    save.status === "saving" ||
    save.status === "checking" ||
    save.status === "committed" ||
    (save.status === "rejected" &&
      (save.reason === "conflict" || save.reason === "expired"));
  usePendingSaveGuard(blocked);

  // Typing in a line and clearing it again leaves nothing to lose.
  const snapshot = useMemo(
    () => [date, entries.map((entry) => ({ ...entry, untouched: undefined }))],
    [date, entries],
  );
  const [baseline] = useState(snapshot);
  const { requestBack, dialog } = useDiscardGuard(
    isSnapshotDirty(baseline, snapshot),
    onBack,
  );

  const activeEntries = useMemo(
    () => entries.filter((entry) => !isEntryEmpty(entry)),
    [entries],
  );

  // Preview numbers follow the order entries will be saved in. The line being
  // started at the end shows the number it would get; other empty lines "-".
  const previewByKey = useMemo(() => {
    const map = new Map<string, string | null>();
    let seq = 0;
    for (const entry of entries) {
      if (isEntryEmpty(entry) && entry !== entries.at(-1)) {
        map.set(entry.key, null);
      } else {
        map.set(entry.key, formatPreviewNumber(numberingQuery.data, seq));
        seq += 1;
      }
    }
    return map;
  }, [entries, numberingQuery.data]);

  const partyIds = useMemo(
    () =>
      activeEntries.flatMap((entry) => (entry.partyId ? [entry.partyId] : [])),
    [activeEntries],
  );
  const matchesByParty = useDuplicateMatchesByParty(
    companyId,
    date,
    invalidDate,
    partyIds,
  );

  const duplicateWarnings = useMemo(() => {
    const warnings: { key: string; label: string; text: string }[] = [];
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      if (
        !entry ||
        isEntryEmpty(entry) ||
        !entry.partyId ||
        !entry.denier.trim()
      )
        continue;
      const partyMatches = matchesByParty.get(entry.partyId) ?? [];
      if (!partyMatches.length) continue;
      const hits = findDuplicateOrderMatches(
        { denier: entry.denier, colorId: entry.colorId },
        partyMatches,
      );
      if (!hits.length) continue;
      const label = previewByKey.get(entry.key) ?? `Order ${i + 1}`;
      const matchText = hits
        .map(
          (match) =>
            `${match.orderNo} · ${match.denier}${match.colorName ? ` · ${match.colorName}` : ""}`,
        )
        .join(", ");
      warnings.push({ key: entry.key, label, text: matchText });
    }
    return warnings;
  }, [entries, matchesByParty, previewByKey]);

  const clearRowFieldErrors = useCallback(
    (key: string, fields: (keyof EntryErrors)[]) => {
      setRowErrors((current) => {
        const existing = current[key];
        if (!existing || !fields.some((field) => field in existing))
          return current;
        const next = { ...existing };
        for (const field of fields) delete next[field];
        const copy = { ...current };
        if (Object.keys(next).length === 0) delete copy[key];
        else copy[key] = next;
        return copy;
      });
    },
    [],
  );

  const patchEntry = useCallback(
    (key: string, patch: Partial<OrderEntry>) => {
      setEntries((current) =>
        current.map((entry) => {
          if (entry.key !== key) return entry;
          // Closing a picker without a choice reports the same value again.
          const same = (Object.keys(patch) as (keyof OrderEntry)[]).every(
            (field) => entry[field] === patch[field],
          );
          return same ? entry : { ...entry, ...patch, untouched: false };
        }),
      );
      const cleared: (keyof EntryErrors)[] = [];
      if ("denier" in patch) cleared.push("denier");
      if ("cones" in patch) cleared.push("cones");
      if ("kg" in patch) cleared.push("kg");
      if ("dueDate" in patch) cleared.push("dueDate");
      if (cleared.length) clearRowFieldErrors(key, cleared);
    },
    [clearRowFieldErrors],
  );

  const recordsRef = useRef(records);
  recordsRef.current = records;
  const partyPendingRef = useRef(partyQueryPending);
  partyPendingRef.current = partyQueryPending;

  const handleRowPartyChange = useCallback(
    (key: string, nextPartyId: string | null) => {
      setEntries((current) =>
        current.map((entry) => {
          if (entry.key !== key) return entry;
          if (entry.partyId === nextPartyId) return entry;
          if (!nextPartyId) {
            pendingPartyByRowRef.current.delete(key);
            return {
              ...entry,
              untouched: false,
              partyId: null,
              deliveryLocationId: null,
            };
          }
          const found = recordsRef.current.find(
            (item) => item.kind === "party" && item.id === nextPartyId,
          );
          if (found?.kind === "party") {
            pendingPartyByRowRef.current.delete(key);
            return {
              ...entry,
              untouched: false,
              partyId: nextPartyId,
              deliveryLocationId: found.locations[0]?.id ?? null,
            };
          }
          if (partyPendingRef.current) {
            pendingPartyByRowRef.current.set(key, nextPartyId);
          } else {
            pendingPartyByRowRef.current.delete(key);
          }
          return {
            ...entry,
            untouched: false,
            partyId: nextPartyId,
            deliveryLocationId: null,
          };
        }),
      );
      clearRowFieldErrors(key, ["partyId"]);
    },
    [clearRowFieldErrors],
  );

  const removeEntry = useCallback((key: string) => {
    pendingPartyByRowRef.current.delete(key);
    setEntries((current) => current.filter((entry) => entry.key !== key));
    setRowErrors((current) => {
      if (!(key in current)) return current;
      const copy = { ...current };
      delete copy[key];
      return copy;
    });
    setInvalidDueByKey((current) => {
      if (!(key in current)) return current;
      const copy = { ...current };
      delete copy[key];
      return copy;
    });
  }, []);

  const handleInvalidDueChange = useCallback(
    (key: string, invalid: boolean) => {
      setInvalidDueByKey((current) => {
        if (Boolean(current[key]) === invalid) return current;
        const copy = { ...current };
        if (invalid) copy[key] = true;
        else delete copy[key];
        return copy;
      });
    },
    [],
  );

  const addOrderLine = useCallback(() => {
    setEntries((current) => {
      if (current.length >= MAX_ORDERS_PER_SAVE) return current;
      const next = newOrderEntry(current.at(-1));
      focusColorKeyRef.current = next.key;
      return [...current, next];
    });
  }, []);

  const handleTableKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing || event.key !== "Enter") return;
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      formRef.current?.requestSubmit();
      return;
    }
    if (event.altKey || event.shiftKey) return;
    const target = event.target;
    const table = tableRef.current;
    if (!(target instanceof HTMLElement) || !table) return;
    if (
      target.getAttribute("aria-expanded") === "true" ||
      target.closest('[role="listbox"], [role="menu"]')
    ) {
      return;
    }
    if (!(target instanceof HTMLInputElement)) return;
    const controls = Array.from(
      table.querySelectorAll<HTMLElement>(ENTRY_CONTROL_SELECTOR),
    ).filter(isFocusableControl);
    const at = controls.indexOf(target);
    if (at === -1) return;

    event.preventDefault();
    const last = entries.at(-1);
    const canAdd =
      last !== undefined &&
      !isEntryEmpty(last) &&
      entries.length < MAX_ORDERS_PER_SAVE;
    // The job worker and date are already copied, so the weight is where a
    // line is finished: Enter there goes straight on to the next order.
    const endsLastLine =
      target.closest('[data-order-field="kg"]') !== null &&
      target.closest<HTMLElement>("[data-order-row]")?.dataset.orderRow ===
        last?.key;
    if (endsLastLine && canAdd) {
      addOrderLine();
      return;
    }
    const next = controls[at + 1];
    if (next) {
      next.focus();
      return;
    }
    // Last editable control in the last line: add another order line copied from it.
    if (canAdd) addOrderLine();
  };
  const tableKeyDownRef = useRef(handleTableKeyDown);
  tableKeyDownRef.current = handleTableKeyDown;

  // Bind directly on the table so Enter advances fields and never triggers a
  // jsx-a11y warning on a non-interactive element.
  useEffect(() => {
    const table = tableRef.current;
    if (!table) return;
    const listener = (event: KeyboardEvent) => tableKeyDownRef.current(event);
    table.addEventListener("keydown", listener);
    return () => table.removeEventListener("keydown", listener);
  }, [phone]);

  function getController() {
    if (!controller.current) {
      controller.current = new OrderCreateSaveController({
        readCurrentContext: () => {
          const auth = useAuth.getState();
          const active = useMasters.getState().activeCompanyId;
          if (auth.status !== "authed" || !auth.user || active !== companyId)
            return null;
          return {
            userId: auth.user.id,
            companyId,
            authVersion: auth.user.authVersion,
          };
        },
      });
    }
    return controller.current;
  }

  async function run(
    action: (value: OrderCreateSaveController) => Promise<OrderCreateSaveState>,
  ) {
    const instance = getController();
    const promise = action(instance);
    setSave(instance.getState());
    const result = await promise;
    if (controller.current !== instance) return;
    setSave(result);
    if (result.status === "committed") onSaved(result.orders);
  }

  const patchSheetDraft = useCallback((patch: Partial<OrderEntry>) => {
    setSheet((current) => {
      if (!current) return current;
      const cleared = { ...current.errors };
      if ("denier" in patch) delete cleared.denier;
      if ("cones" in patch) delete cleared.cones;
      if ("kg" in patch) delete cleared.kg;
      if ("dueDate" in patch) delete cleared.dueDate;
      return {
        ...current,
        draft: { ...current.draft, ...patch },
        errors: cleared,
      };
    });
  }, []);

  const handleSheetPartyChange = useCallback((nextPartyId: string | null) => {
    setSheet((current) => {
      if (!current) return current;
      if (current.draft.partyId === nextPartyId) return current;
      const cleared = { ...current.errors };
      delete cleared.partyId;
      if (!nextPartyId) {
        pendingSheetPartyRef.current = null;
        return {
          ...current,
          draft: {
            ...current.draft,
            partyId: null,
            deliveryLocationId: null,
          },
          errors: cleared,
        };
      }
      const found = recordsRef.current.find(
        (item) => item.kind === "party" && item.id === nextPartyId,
      );
      if (found?.kind === "party") {
        pendingSheetPartyRef.current = null;
        return {
          ...current,
          draft: {
            ...current.draft,
            partyId: nextPartyId,
            deliveryLocationId: found.locations[0]?.id ?? null,
          },
          errors: cleared,
        };
      }
      pendingSheetPartyRef.current = partyPendingRef.current
        ? nextPartyId
        : null;
      return {
        ...current,
        draft: {
          ...current.draft,
          partyId: nextPartyId,
          deliveryLocationId: null,
        },
        errors: cleared,
      };
    });
  }, []);

  const commitSheet = () => {
    if (!sheet) return false;
    const { key } = sheet;
    const draft = { ...sheet.draft, untouched: false };
    const parsed = orderCreateInputSchema.safeParse({
      companyId,
      date,
      orders: [
        {
          partyId: draft.partyId ?? "",
          deliveryLocationId: draft.deliveryLocationId,
          denier: draft.denier,
          colorId: draft.colorId,
          jobWorkerId: draft.jobWorkerId,
          targetCones: parseOptionalNumber(draft.cones),
          targetKg: parseOptionalNumber(draft.kg),
          dueDate: draft.dueDate || null,
          notes: null,
        },
      ],
    });
    if (!parsed.success) {
      const next: EntryErrors = {};
      const messages: string[] = [];
      for (const issue of parsed.error.issues) {
        if (issue.path[0] === "date") continue;
        const field = errorFieldKey(issue.path.at(-1));
        const message = mapOrderIssue(issue);
        if (field && !next[field]) next[field] = message;
        if (!messages.includes(message)) messages.push(message);
      }
      if (messages.length > 0) {
        notifyFormErrors(messages);
        setSheet({ ...sheet, errors: next });
        return false;
      }
    }
    setEntries((current) =>
      key === null
        ? [...current, draft]
        : current.map((entry) => (entry.key === key ? draft : entry)),
    );
    if (key !== null) {
      setRowErrors((current) => {
        if (!(key in current)) return current;
        const copy = { ...current };
        delete copy[key];
        return copy;
      });
    }
    return true;
  };

  const commitSheetAndNext = () => {
    if (!sheet || !commitSheet()) return;
    setSheet({ key: null, draft: newOrderEntry(sheet.draft), errors: {} });
  };

  function submit() {
    if (blocked) return;
    const nextDateError = invalidDate
      ? "Choose a valid order date."
      : undefined;
    const nextRowErrors: Record<string, EntryErrors> = {};
    const messages: string[] = [];

    if (nextDateError) messages.push(nextDateError);

    if (activeEntries.length === 0) {
      messages.push("Add at least one order.");
      setDateError(nextDateError);
      setRowErrors({});
      notifyFormErrors(messages);
      return;
    }

    const parsed = orderCreateInputSchema.safeParse({
      companyId,
      date,
      orders: activeEntries.map((entry) => ({
        partyId: entry.partyId ?? "",
        deliveryLocationId: entry.deliveryLocationId,
        denier: entry.denier,
        colorId: entry.colorId,
        jobWorkerId: entry.jobWorkerId,
        targetCones: parseOptionalNumber(entry.cones),
        targetKg: parseOptionalNumber(entry.kg),
        dueDate: entry.dueDate || null,
        notes: null,
      })),
    });

    const addRowError = (
      entryKey: string,
      label: string,
      field: keyof EntryErrors | null,
      message: string,
    ) => {
      if (field) {
        nextRowErrors[entryKey] = {
          ...nextRowErrors[entryKey],
          [field]: message,
        };
      }
      messages.push(`${label}: ${message}`);
    };

    let resolvedDateError = nextDateError;
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        if (issue.path[0] === "date") {
          const msg = mapOrderIssue(issue);
          if (!resolvedDateError) {
            resolvedDateError = msg;
            messages.push(msg);
          }
          continue;
        }
        if (issue.path[0] === "orders" && typeof issue.path[1] === "number") {
          const entry = activeEntries[issue.path[1]];
          if (!entry) continue;
          const label =
            previewByKey.get(entry.key) ?? `Order ${issue.path[1] + 1}`;
          addRowError(
            entry.key,
            label,
            errorFieldKey(issue.path.at(-1)),
            mapOrderIssue(issue),
          );
          continue;
        }
        messages.push(mapOrderIssue(issue));
      }
    }

    activeEntries.forEach((entry, idx) => {
      if (invalidDueByKey[entry.key] && !nextRowErrors[entry.key]?.dueDate) {
        const label = previewByKey.get(entry.key) ?? `Order ${idx + 1}`;
        addRowError(
          entry.key,
          label,
          "dueDate",
          "Choose a valid delivery date.",
        );
      }
    });

    setDateError(resolvedDateError);
    setRowErrors(nextRowErrors);
    if (!parsed.success || messages.length > 0) {
      notifyFormErrors(messages);
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }

    const { date: validDate, orders: validOrders } = parsed.data;
    void run((instance) =>
      instance.submit({ date: validDate, orders: validOrders }),
    );
  }

  const saveLabel =
    activeEntries.length > 1
      ? `Save ${fmtInt(activeEntries.length)} orders`
      : "Save order";

  const addOrderButton = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="self-start"
      disabled={entries.length >= MAX_ORDERS_PER_SAVE}
      onClick={() => {
        if (phone) {
          setSheet({
            key: null,
            draft: newOrderEntry(entries.at(-1)),
            errors: {},
          });
        } else {
          addOrderLine();
        }
      }}
    >
      <Plus aria-hidden />
      Add order
    </Button>
  );

  return (
    <WorkPage
      id="order-form"
      width="wide"
      title="New order"
      onBack={() => {
        if (!blocked) requestBack();
      }}
      backDisabled={blocked}
      actions={
        blocked &&
        save.status !== "saving" &&
        save.status !== "checking" &&
        save.status !== "committed" ? (
          <>
            <Button
              variant="outline"
              onClick={() => void run((instance) => instance.checkStatus())}
            >
              Check save status
            </Button>
            <Button
              variant="outline"
              disabled={
                save.status === "rejected" ||
                (save.status === "uncertain" && Boolean(save.retryBlocked))
              }
              onClick={() => void run((instance) => instance.retryOriginal())}
            >
              Retry original save
            </Button>
          </>
        ) : (
          !blocked && (
            <LoadingButton type="submit" form="order-form-fields">
              {saveLabel}
            </LoadingButton>
          )
        )
      }
    >
      {dialog}
      <form
        ref={formRef}
        id="order-form-fields"
        className="work-page-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <fieldset disabled={blocked} className="min-w-0">
          <div className="work-page-form">
            {(save.status === "uncertain" || save.status === "rejected") && (
              <ScreenNotice tone="error">{save.error.message}</ScreenNotice>
            )}
            <div className="max-w-xs">
              <DateField
                label="Order date"
                value={date}
                onChange={(value) => {
                  setDate(value);
                  setDateError(undefined);
                }}
                error={dateError}
                onInvalidChange={setInvalidDate}
                required
              />
            </div>

            {phone ? (
              <div className="job-section">
                {entries.map((entry, index) => {
                  const previewNo = previewByKey.get(entry.key) ?? null;
                  const title = previewNo ?? `Order ${index + 1}`;
                  const err = rowErrors[entry.key];
                  const firstErr = err
                    ? Object.values(err).find(Boolean)
                    : undefined;
                  const partyLabel = entry.partyId
                    ? (partyNames.get(entry.partyId) ?? "Party")
                    : "";
                  const colorLabel = entry.colorId
                    ? (colorNames.get(entry.colorId) ??
                      entry.colorName ??
                      "Color")
                    : "";
                  return (
                    <RowSummaryCard
                      key={entry.key}
                      title={title}
                      label={title}
                      quantity={
                        entry.kg.trim()
                          ? { value: entry.kg.trim(), unit: "kg" }
                          : null
                      }
                      facts={
                        isEntryEmpty(entry)
                          ? []
                          : [
                              partyLabel,
                              entry.denier,
                              colorLabel,
                              entry.cones.trim() &&
                                `${entry.cones.trim()} cones`,
                              entry.jobWorkerName
                                ? `Job worker: ${entry.jobWorkerName}`
                                : "",
                              entry.dueDate
                                ? `Due ${fmtDay(entry.dueDate)}`
                                : "",
                            ]
                      }
                      emptyText="Not filled in yet"
                      error={firstErr}
                      editLabel={`Edit ${title}`}
                      onEdit={() =>
                        setSheet({
                          key: entry.key,
                          draft: entry,
                          errors: rowErrors[entry.key] ?? {},
                        })
                      }
                      removeLabel={`Remove ${title}`}
                      onRemove={() => removeEntry(entry.key)}
                    />
                  );
                })}
                {addOrderButton}
              </div>
            ) : (
              <div className="grid gap-(--space-3)">
                <div className="entry-table-frame">
                  <div className="entry-table-wrap">
                    <table
                      ref={tableRef}
                      className="entry-table order-entry-table"
                      aria-label="Orders"
                      data-actions={entries.length > 1 ? undefined : "none"}
                    >
                      <thead>
                        <tr>
                          <th scope="col">No.</th>
                          <th scope="col" className="entry-col-picker">
                            Party
                          </th>
                          <th scope="col" className="entry-col-picker">
                            Address
                          </th>
                          <th scope="col" className="entry-col-picker">
                            Denier / quality
                          </th>
                          <th scope="col" className="entry-col-picker">
                            Color
                          </th>
                          <th
                            scope="col"
                            className="entry-th-num entry-col-count"
                          >
                            Cones
                          </th>
                          <th
                            scope="col"
                            className="entry-th-num entry-col-num"
                          >
                            Rough weight (kg)
                          </th>
                          <th scope="col" className="entry-col-picker">
                            Job worker
                          </th>
                          <th scope="col">Delivery date</th>
                          <th scope="col" className="entry-th-actions">
                            <span className="sr-only">Actions</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {entries.map((entry, index) => (
                          <OrderEntryRow
                            key={entry.key}
                            entry={entry}
                            index={index}
                            previewNo={previewByKey.get(entry.key) ?? null}
                            numberingPending={numberingQuery.isPending}
                            canRemove={entries.length > 1}
                            errors={rowErrors[entry.key] ?? EMPTY_ERRORS}
                            invalidDue={Boolean(invalidDueByKey[entry.key])}
                            options={options}
                            onChange={patchEntry}
                            onPartyChange={handleRowPartyChange}
                            onRemove={removeEntry}
                            onInvalidDueChange={handleInvalidDueChange}
                          />
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
                <div className="entry-table-toolbar">{addOrderButton}</div>
              </div>
            )}

            {phone && (
              <RowSheetDialog
                open={sheet !== null}
                onOpenChange={(open) => {
                  if (!open) setSheet(null);
                }}
                title={
                  sheet?.key == null
                    ? "Add order"
                    : `Edit ${previewByKey.get(sheet.key) ?? `order ${entries.findIndex((entry) => entry.key === sheet.key) + 1}`}`
                }
                submitLabel={sheet?.key == null ? "Add order" : "Save changes"}
                onSubmit={commitSheet}
              >
                {sheet && (
                  <SingleOrderFields
                    entry={sheet.draft}
                    errors={sheet.errors}
                    options={options}
                    onChange={patchSheetDraft}
                    onPartyChange={handleSheetPartyChange}
                  />
                )}
                {sheet?.key === null && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={commitSheetAndNext}
                  >
                    <Plus aria-hidden />
                    Add &amp; next
                  </Button>
                )}
              </RowSheetDialog>
            )}

            {duplicateWarnings.map((warning) => (
              <ScreenNotice key={warning.key} tone="warning">
                Possible duplicate for {warning.label}: {warning.text}. You can
                still save.
              </ScreenNotice>
            ))}
          </div>
        </fieldset>
      </form>
      {(save.status === "rejected" ||
        (save.status === "uncertain" && save.retryBlocked)) && (
        <p className="text-(length:--text-meta) text-muted-foreground">
          The original save can no longer be retried. Use Check save status to
          see whether it was saved.
        </p>
      )}
    </WorkPage>
  );
}

function EditOrderForm({
  companyId,
  order,
  onBack,
  onSaved,
  onReloaded,
}: {
  companyId: string;
  order: OrderRecord;
  onBack: () => void;
  onSaved: (orders: readonly OrderRecord[]) => void;
  onReloaded?: (order: OrderRecord) => void;
}) {
  const notesId = useId();
  const [currentOrder, setCurrentOrder] = useState(order);
  const [date, setDate] = useState(order.date);
  const [invalidDate, setInvalidDate] = useState(false);
  const [invalidDue, setInvalidDue] = useState(false);
  const [entry, setEntry] = useState<OrderEntry>(() => entryFromRecord(order));
  const [notes, setNotes] = useState(order.notes ?? "");
  const [dateError, setDateError] = useState<string | undefined>(undefined);
  const [notesError, setNotesError] = useState<string | undefined>(undefined);
  const [errors, setErrors] = useState<EntryErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [revisionConflict, setRevisionConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const pendingPartyRef = useRef<string | null>(null);

  const entryList = useMemo(() => [entry], [entry]);
  const { records, partyQueryPending, options } = useOrderFormMasters(
    companyId,
    entryList,
    currentOrder,
  );

  useEffect(() => {
    const waited = pendingPartyRef.current;
    if (!waited || waited !== entry.partyId || partyQueryPending) return;
    pendingPartyRef.current = null;
    setEntry((current) => ({
      ...current,
      deliveryLocationId: firstAddressId(records, current.partyId),
    }));
  }, [partyQueryPending, entry.partyId, records]);

  usePendingSaveGuard(busy);
  const snapshot = useMemo(() => [date, entry, notes], [date, entry, notes]);
  const [baseline, setBaseline] = useState(snapshot);
  const { requestBack, dialog } = useDiscardGuard(
    isSnapshotDirty(baseline, snapshot),
    onBack,
  );

  const partyIds = useMemo(
    () => (entry.partyId ? [entry.partyId] : []),
    [entry.partyId],
  );
  const matchesByParty = useDuplicateMatchesByParty(
    companyId,
    date,
    invalidDate,
    partyIds,
    order.id,
  );
  const duplicates = useMemo(() => {
    if (!entry.partyId || !entry.denier.trim()) return [];
    return findDuplicateOrderMatches(
      { denier: entry.denier, colorId: entry.colorId },
      matchesByParty.get(entry.partyId) ?? [],
    );
  }, [entry.partyId, entry.denier, entry.colorId, matchesByParty]);

  useEnterToNext(formRef);

  const patchEntry = (patch: Partial<OrderEntry>) => {
    setEntry((current) => ({ ...current, ...patch }));
    setErrors((current) => {
      const copy = { ...current };
      if ("denier" in patch) delete copy.denier;
      if ("cones" in patch) delete copy.cones;
      if ("kg" in patch) delete copy.kg;
      if ("dueDate" in patch) delete copy.dueDate;
      return copy;
    });
  };

  const handlePartyChange = (nextPartyId: string | null) => {
    setErrors((current) => {
      const copy = { ...current };
      delete copy.partyId;
      return copy;
    });
    if (nextPartyId === entry.partyId) return;
    if (!nextPartyId) {
      pendingPartyRef.current = null;
      setEntry((current) => ({
        ...current,
        partyId: null,
        deliveryLocationId: null,
      }));
      return;
    }
    const found = records.find(
      (item) => item.kind === "party" && item.id === nextPartyId,
    );
    if (found?.kind === "party") {
      pendingPartyRef.current = null;
      setEntry((current) => ({
        ...current,
        partyId: nextPartyId,
        deliveryLocationId: found.locations[0]?.id ?? null,
      }));
      return;
    }
    pendingPartyRef.current = partyQueryPending ? nextPartyId : null;
    setEntry((current) => ({
      ...current,
      partyId: nextPartyId,
      deliveryLocationId: null,
    }));
  };

  function submit() {
    if (busy || revisionConflict) return;
    const parsed = orderUpdateInputSchema.safeParse({
      date,
      revision: currentOrder.revision,
      partyId: entry.partyId ?? "",
      deliveryLocationId: entry.deliveryLocationId,
      denier: entry.denier,
      colorId: entry.colorId,
      jobWorkerId: entry.jobWorkerId,
      targetCones: parseOptionalNumber(entry.cones),
      targetKg: parseOptionalNumber(entry.kg),
      dueDate: entry.dueDate || null,
      notes,
    });
    const nextErrors: EntryErrors = {};
    let nextDateError = invalidDate ? "Choose a valid order date." : undefined;
    let nextNotesError: string | undefined;
    const messages: string[] = [];
    if (nextDateError) messages.push(nextDateError);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const leaf = issue.path.at(-1);
        const msg = mapOrderIssue(issue);
        if (leaf === "date") {
          nextDateError = msg;
          messages.push(msg);
        } else if (leaf === "notes") {
          nextNotesError = msg;
          messages.push(msg);
        } else {
          const field = errorFieldKey(leaf);
          if (field && !nextErrors[field]) nextErrors[field] = msg;
          messages.push(msg);
        }
      }
    }
    if (invalidDue && !nextErrors.dueDate) {
      nextErrors.dueDate = "Choose a valid delivery date.";
      messages.push(nextErrors.dueDate);
    }
    setDateError(nextDateError);
    setNotesError(nextNotesError);
    setErrors(nextErrors);
    if (!parsed.success || messages.length > 0) {
      notifyFormErrors(messages);
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    setBusy(true);
    void updateOrder(companyId, order.id, parsed.data)
      .then((saved) => onSaved([saved]))
      .catch((cause: unknown) => {
        if (
          cause instanceof ApiError &&
          cause.code === "order_revision_conflict"
        ) {
          setRevisionConflict(true);
        } else {
          notifyFormErrors(friendlyError(cause));
        }
      })
      .finally(() => setBusy(false));
  }

  return (
    <WorkPage
      id="order-form"
      width="form"
      title={slashTitle(currentOrder.orderNo, "Edit")}
      onBack={() => {
        if (!busy) requestBack();
      }}
      backDisabled={busy}
      actions={
        <LoadingButton
          type="submit"
          form="order-edit-fields"
          loading={busy}
          disabled={revisionConflict}
        >
          Save changes
        </LoadingButton>
      }
    >
      {dialog}
      <form
        ref={formRef}
        id="order-edit-fields"
        className="work-page-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <fieldset disabled={busy} className="min-w-0">
          <div className="work-page-form">
            {revisionConflict && (
              <ScreenNotice
                tone="error"
                action={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => {
                      setBusy(true);
                      void fetchOrder(companyId, order.id)
                        .then((latest) => {
                          setCurrentOrder(latest);
                          onReloaded?.(latest);
                          const reloadedEntry = entryFromRecord(latest);
                          setDate(latest.date);
                          setEntry(reloadedEntry);
                          setNotes(latest.notes ?? "");
                          setBaseline([
                            latest.date,
                            reloadedEntry,
                            latest.notes ?? "",
                          ]);
                          setErrors({});
                          setDateError(undefined);
                          setNotesError(undefined);
                          setError(null);
                          setInvalidDate(false);
                          setInvalidDue(false);
                          setRevisionConflict(false);
                        })
                        .catch((cause: unknown) =>
                          setError(friendlyError(cause)),
                        )
                        .finally(() => setBusy(false));
                    }}
                  >
                    Reload order
                  </Button>
                }
              >
                This order changed elsewhere. Reload it before saving again.
                Your unsaved changes will be replaced.
              </ScreenNotice>
            )}
            {error && <ScreenNotice tone="error">{error}</ScreenNotice>}
            <DateField
              key={`date:${currentOrder.revision}`}
              label="Order date"
              value={date}
              onChange={(value) => {
                setDate(value);
                setDateError(undefined);
                setErrors((current) => {
                  const copy = { ...current };
                  delete copy.dueDate;
                  return copy;
                });
              }}
              error={dateError}
              onInvalidChange={setInvalidDate}
              required
            />
            <SingleOrderFields
              key={`fields:${currentOrder.revision}`}
              entry={entry}
              errors={errors}
              options={options}
              savedOrder={currentOrder}
              onChange={patchEntry}
              onPartyChange={handlePartyChange}
              onInvalidDueChange={setInvalidDue}
            />
            <Field data-invalid={notesError ? true : undefined}>
              <FieldLabel htmlFor={notesId}>Note</FieldLabel>
              <Textarea
                id={notesId}
                value={notes}
                maxLength={1000}
                aria-invalid={notesError ? true : undefined}
                onChange={(event) => {
                  setNotes(event.target.value);
                  setNotesError(undefined);
                }}
              />
            </Field>
            {duplicates.length > 0 && (
              <ScreenNotice tone="warning">
                Possible duplicate:{" "}
                {duplicates
                  .map(
                    (match) =>
                      `${match.orderNo} · ${match.denier}${match.colorName ? ` · ${match.colorName}` : ""}`,
                  )
                  .join(", ")}
                . You can still save.
              </ScreenNotice>
            )}
          </div>
        </fieldset>
      </form>
    </WorkPage>
  );
}
