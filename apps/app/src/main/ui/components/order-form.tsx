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
import { removeIndexedErrors } from "@/ui/lib/indexed-errors";
import { colorPickerOptions, qualityPickerOptions } from "@/lib/master-options";
import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { randomId } from "@kataria-syntex/app-core/id";
import {
  OrderCreateSaveController,
  type OrderCreateSaveState,
} from "@kataria-syntex/app-core/order-create-save";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import {
  findDuplicateOrderMatches,
  formatOrderNumber,
  MAX_ORDER_LINES,
  type OrderStatus,
} from "@kataria-syntex/shared/orders-core";
import {
  orderInputSchema,
  orderLineInputSchema,
  type OrderDuplicateMatch,
  type OrderRecord,
} from "@kataria-syntex/shared/orders";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import {
  checkDuplicateOrders,
  fetchOrder,
  saveMasterRecord,
  updateOrder,
} from "@/lib/business-api";
import { masterListQuery } from "@/lib/masters-api";
import { registerAccountKey } from "@/lib/query";
import { useMasters } from "@/store/masters";
import { Field, FieldError, FieldLabel } from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { Textarea } from "@/ui/components/ui/textarea";
import { LoadingButton } from "@/ui/components/loading-button";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Button } from "@/ui/components/ui/button";
import { Badge } from "@/ui/components/ui/badge";
import { DateField, todayIso } from "@/ui/components/ui/date-field";
import { PickerField, type PickerOption } from "@/ui/components/ui/picker";
import { useTooltip } from "@/ui/components/ui/tooltip";
import { useEnterToNext } from "@/ui/hooks/use-enter-to-next";
import { animateRowRemoval } from "@/ui/hooks/use-added-row-motion";
import {
  focusFirstInvalid,
  RowSheetDialog,
  RowSummaryCard,
} from "@/ui/components/ui/row-sheet";
import { WorkPage } from "@/ui/components/work-page";
import { UnitSuffixInput } from "@/ui/components/suffix-input";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
import { orderStatusBadgeVariant } from "@/ui/lib/order-status";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import "@/ui/styles/job-work.css";

type OrderFormProps = {
  companyId: string;
  order: OrderRecord | null;
  onBack: () => void;
  onSaved: (order: OrderRecord) => void;
  onReloaded?: (order: OrderRecord) => void;
};
type Line = {
  key: string;
  id?: string;
  denier: string;
  colorId: string | null;
  colorName: string | null;
  jobWorkerId: string | null;
  jobWorkerName: string | null;
  kg: string;
  cones: string;
  notes: string;
  status: OrderStatus;
};
const EMPTY_MASTER_RECORDS: MasterRecord[] = [];
const newLine = (
  worker?: Pick<Line, "jobWorkerId" | "jobWorkerName">,
): Line => ({
  key: randomId(),
  denier: "",
  colorId: null,
  colorName: null,
  jobWorkerId: worker?.jobWorkerId ?? null,
  jobWorkerName: worker?.jobWorkerName ?? null,
  kg: "",
  cones: "",
  notes: "",
  status: "open",
});
const number = (value: string) => (value.trim() ? Number(value) : null);
const sentenceCase = (tag: string) =>
  tag ? tag.charAt(0).toUpperCase() + tag.slice(1) : tag;

function mapOrderIssue(issue: {
  code: string;
  path: PropertyKey[];
  message: string;
}): string {
  const leaf = issue.path.at(-1);
  if (leaf === "partyId") return "Choose a party";
  if (leaf === "jobWorkerId") return "Choose a job worker";
  if (leaf === "denier") return "Choose a denier or quality";
  if (leaf === "date") return "Choose a valid order date.";
  if (leaf === "dueDate")
    return issue.code === "custom"
      ? issue.message
      : "Choose a valid delivery date.";
  if (leaf === "targetKg") return "Enter a valid weight above zero.";
  if (leaf === "targetCones") return "Enter a whole number of cones.";
  if (leaf === "notes") return "Note is too long.";
  if (leaf === "lines")
    return issue.code === "too_small"
      ? "Add at least one item."
      : issue.message;
  return issue.message;
}

function OrderTextField({
  label,
  value,
  onChange,
  error,
  maxLength,
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  maxLength?: number;
  className?: string;
}) {
  const id = useId();
  return (
    <Field data-invalid={error ? true : undefined} className={className}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        value={value}
        enterKeyHint="next"
        maxLength={maxLength}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </Field>
  );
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
        aria-describedby={error ? `${id}-error` : undefined}
      />
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </Field>
  );
}

type LineErrors = {
  denier?: string;
  kg?: string;
  cones?: string;
  notes?: string;
};
type LineOptions = {
  qualityOptions: PickerOption[];
  colorOptions: PickerOption[];
  jobWorkerOptions: PickerOption[];
  jobWorkerNameFor?: (id: string) => string | null;
  onAddQuality?: (name: string) => Promise<string>;
  onAddColor?: (name: string) => Promise<string>;
  onAddJobWorker?: (name: string) => Promise<string>;
};
const lineErrors = (
  errors: Record<string, string>,
  prefix: string,
): LineErrors => ({
  denier: errors[`${prefix}denier`] || undefined,
  kg: errors[`${prefix}targetKg`] || undefined,
  cones: errors[`${prefix}targetCones`] || undefined,
  notes: errors[`${prefix}notes`] || undefined,
});
const lineTitle = (line: Line, index: number) =>
  `Item ${index + 1}${line.status !== "open" ? ` · ${line.status.replace("_", " ")}` : ""}`;

/** One item's fields inside the phone row sheet. */
function OrderLineInputs({
  line,
  onChange,
  errors,
  qualityOptions,
  colorOptions,
  jobWorkerOptions,
  jobWorkerNameFor,
  onAddQuality,
  onAddColor,
  onAddJobWorker,
}: LineOptions & {
  line: Line;
  onChange: (change: Partial<Line>) => void;
  errors: LineErrors;
}) {
  return (
    <div className="job-field-grid">
      <PickerField
        label="Denier / quality"
        value={line.denier || null}
        options={qualityOptions}
        placeholder="Choose denier"
        error={errors.denier}
        required
        onChange={(denier) => onChange({ denier: denier ?? "" })}
        addLabel="Add quality"
        onAdd={onAddQuality}
      />
      <PickerField
        label="Color"
        value={line.colorId}
        options={colorOptions}
        placeholder="Undyed / Raw"
        optional
        clearLabel="Undyed / Raw"
        onChange={(colorId) =>
          onChange({
            colorId,
            colorName: colorId
              ? (colorOptions.find((option) => option.id === colorId)?.name ??
                null)
              : null,
          })
        }
        addLabel="Add color"
        onAdd={onAddColor}
      />
      <PickerField
        label="Job worker"
        value={line.jobWorkerId}
        options={jobWorkerOptions}
        placeholder="None"
        optional
        clearLabel="None"
        onChange={(jobWorkerId) =>
          onChange({
            jobWorkerId,
            jobWorkerName: jobWorkerId
              ? (jobWorkerNameFor?.(jobWorkerId) ?? line.jobWorkerName)
              : null,
          })
        }
        addLabel="Add job worker"
        onAdd={onAddJobWorker}
      />
      <OrderSuffixField
        label="Target weight"
        suffix="kg"
        inputMode="decimal"
        value={line.kg}
        onChange={(kg) => onChange({ kg })}
        error={errors.kg}
      />
      <OrderSuffixField
        label="Target cones"
        suffix="cones"
        inputMode="numeric"
        value={line.cones}
        onChange={(cones) => onChange({ cones })}
        error={errors.cones}
      />
      <OrderTextField
        label="Item note"
        value={line.notes}
        onChange={(notes) => onChange({ notes })}
        error={errors.notes}
        maxLength={500}
        className="md:col-span-2"
      />
    </div>
  );
}

/** One item as a row of the wide entry table; the phone keeps RowSummaryCard. */
const OrderLineRow = memo(function OrderLineRow({
  line,
  index,
  canRemove,
  patch,
  remove,
  denierError,
  kgError,
  conesError,
  notesError,
  qualityOptions,
  colorOptions,
  jobWorkerOptions,
  jobWorkerNameFor,
  onAddQuality,
  onAddColor,
  onAddJobWorker,
}: LineOptions & {
  line: Line;
  index: number;
  canRemove: boolean;
  patch: (key: string, change: Partial<Line>) => void;
  remove: (key: string) => void;
  denierError?: string;
  kgError?: string;
  conesError?: string;
  notesError?: string;
}) {
  const kgErrorId = useId();
  const conesErrorId = useId();
  const notesErrorId = useId();
  const removeTooltip = useTooltip("Remove");
  return (
    <tr className="entry-row" aria-label={lineTitle(line, index)}>
      <td>
        <div className="entry-row-index">
          {index + 1}
          {line.status !== "open" && (
            <Badge
              variant={orderStatusBadgeVariant(line.status)}
              className="status-badge"
            >
              {sentenceCase(line.status.replace(/[_-]+/g, " "))}
            </Badge>
          )}
        </div>
      </td>
      <td>
        <PickerField
          label="Denier / quality"
          hideLabel
          value={line.denier || null}
          options={qualityOptions}
          placeholder="Choose denier"
          error={denierError}
          required
          onChange={(denier) => patch(line.key, { denier: denier ?? "" })}
          addLabel="Add quality"
          onAdd={onAddQuality}
        />
      </td>
      <td>
        <PickerField
          label="Color"
          hideLabel
          value={line.colorId}
          options={colorOptions}
          placeholder="Undyed / Raw"
          optional
          clearLabel="Undyed / Raw"
          onChange={(colorId) =>
            patch(line.key, {
              colorId,
              colorName: colorId
                ? (colorOptions.find((option) => option.id === colorId)?.name ??
                  null)
                : null,
            })
          }
          addLabel="Add color"
          onAdd={onAddColor}
        />
      </td>
      <td>
        <PickerField
          label="Job worker"
          hideLabel
          value={line.jobWorkerId}
          options={jobWorkerOptions}
          placeholder="None"
          optional
          clearLabel="None"
          onChange={(jobWorkerId) =>
            patch(line.key, {
              jobWorkerId,
              jobWorkerName: jobWorkerId
                ? (jobWorkerNameFor?.(jobWorkerId) ?? line.jobWorkerName)
                : null,
            })
          }
          addLabel="Add job worker"
          onAdd={onAddJobWorker}
        />
      </td>
      <td>
        <UnitSuffixInput
          suffix="kg"
          inputMode="decimal"
          value={line.kg}
          onChange={(kg) => patch(line.key, { kg })}
          aria-label="Target weight"
          aria-invalid={kgError ? true : undefined}
          aria-describedby={kgError ? kgErrorId : undefined}
          className="entry-cell-num"
        />
        <FieldError id={kgErrorId}>{kgError}</FieldError>
      </td>
      <td>
        <UnitSuffixInput
          suffix="cones"
          inputMode="numeric"
          value={line.cones}
          onChange={(cones) => patch(line.key, { cones })}
          aria-label="Target cones"
          aria-invalid={conesError ? true : undefined}
          aria-describedby={conesError ? conesErrorId : undefined}
          className="entry-cell-num"
        />
        <FieldError id={conesErrorId}>{conesError}</FieldError>
      </td>
      <td>
        <Input
          value={line.notes}
          enterKeyHint="next"
          maxLength={500}
          aria-label="Item note"
          aria-invalid={notesError ? true : undefined}
          aria-describedby={notesError ? notesErrorId : undefined}
          onChange={(event) => patch(line.key, { notes: event.target.value })}
        />
        <FieldError id={notesErrorId}>{notesError}</FieldError>
      </td>
      <td className="entry-cell-actions">
        {canRemove && (
          <button
            type="button"
            className="entry-row-remove"
            aria-label={`Remove item ${index + 1}`}
            {...removeTooltip}
            onClick={async (event) => {
              const row =
                event.currentTarget.closest<HTMLElement>(".entry-row");
              // The shared table CSS keeps a leaving row inert mid-fade.
              if (row) row.dataset.removing = "true";
              await animateRowRemoval(row);
              remove(line.key);
            }}
          >
            <Trash aria-hidden />
          </button>
        )}
      </td>
    </tr>
  );
});

/** Draft for the phone item island; `key` is null while adding. */
type LineSheet = { key: string | null; draft: Line; errors: LineErrors };

export function OrderForm({
  companyId,
  order,
  onBack,
  onSaved,
  onReloaded,
}: OrderFormProps) {
  const user = useAuth((state) => state.user);
  const parties = useMasters((state) => state.parties);
  const qualities = useMasters((state) => state.qualities);
  const addParty = useMasters((state) => state.addParty);
  const addQuality = useMasters((state) => state.addQuality);
  const acceptRecord = useMasters((state) => state.acceptRecord);
  const notesId = useId();
  const linesErrorId = useId();
  const [party, setParty] = useState<string | null>(order?.partyId ?? null);
  const [date, setDate] = useState(order?.date ?? todayIso());
  const [due, setDue] = useState(order?.dueDate ?? "");
  const [invalidDate, setInvalidDate] = useState(false);
  const [invalidDue, setInvalidDue] = useState(false);
  const [location, setLocation] = useState<string | null>(
    order?.deliveryLocationId ?? null,
  );
  // Quick-add Party draft: an optional first delivery address, plus the
  // location ids quick-adds created, so the picker's follow-up onChange
  // selects the new location instead of clearing it.
  const [quickAddAddress, setQuickAddAddress] = useState("");
  const quickAddLocationIds = useRef(new Map<string, string>());
  const addedJobWorkerNames = useRef(new Map<string, string>());
  const [notes, setNotes] = useState(order?.notes ?? "");
  const [lines, setLines] = useState<Line[]>(() => {
    if (order) {
      return order.lines.map((line) => ({
        key: line.id,
        id: line.id,
        denier: line.denier,
        colorId: line.colorId,
        colorName: line.colorName ?? null,
        jobWorkerId: line.jobWorkerId,
        jobWorkerName: line.jobWorkerName,
        kg: line.targetKg?.toString() ?? "",
        cones: line.targetCones?.toString() ?? "",
        notes: line.notes ?? "",
        status: line.status,
      }));
    }
    // A new order starts with no item on a phone, where every item is added
    // through the row sheet, and with one ready line on wide. Read the
    // breakpoint directly so the first paint already matches the layout.
    const narrow =
      typeof window !== "undefined" &&
      window.matchMedia("(width < 768px)").matches;
    return narrow ? [] : [newLine()];
  });
  const phone = useFormFactor();
  const [lineSheet, setLineSheet] = useState<LineSheet | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [matches, setMatches] = useState<OrderDuplicateMatch[]>([]);
  const [save, setSave] = useState<OrderCreateSaveState>({ status: "idle" });
  const [currentOrder, setCurrentOrder] = useState(order);
  const [revisionConflict, setRevisionConflict] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const controller = useRef<OrderCreateSaveController | null>(null);
  const blocked =
    save.status === "uncertain" ||
    save.status === "saving" ||
    save.status === "checking" ||
    save.status === "committed" ||
    (save.status === "rejected" &&
      (save.reason === "conflict" || save.reason === "expired"));
  const locked = busy || blocked;
  usePendingSaveGuard(locked);
  const snapshot = useMemo(
    () => [party, date, due, location, notes, lines],
    [party, date, due, location, notes, lines],
  );
  const [baseline, setBaseline] = useState(snapshot);
  const { requestBack, dialog } = useDiscardGuard(
    isSnapshotDirty(baseline, snapshot),
    onBack,
  );
  // Party and colour picks come from the shared cached master queries:
  // parties stay full (the form reads their delivery locations).
  const account = registerAccountKey(user);
  const partyQuery = useQuery({
    ...masterListQuery(account, "party"),
    enabled: Boolean(account),
  });
  const colorQuery = useQuery({
    ...masterListQuery(account, "color"),
    enabled: Boolean(account),
  });
  // Records derive straight from the cached queries. Quick-add patches the
  // same cache (acceptRecord for color, addParty for party), so no local
  // mirror is needed.
  const records = partyQuery.data?.records ?? EMPTY_MASTER_RECORDS;
  const colors = colorQuery.data?.records ?? EMPTY_MASTER_RECORDS;
  const mastersError = partyQuery.error ?? colorQuery.error;
  useEffect(() => {
    if (mastersError) setError(friendlyError(mastersError));
  }, [mastersError]);
  useEffect(
    () => () => {
      controller.current?.dispose();
    },
    [],
  );
  useEffect(() => {
    setMatches([]);
    if (!party || !/^\d{4}-\d{2}-\d{2}$/.test(date) || invalidDate) return;
    const check = new AbortController();
    void checkDuplicateOrders(
      {
        companyId,
        partyId: party,
        date,
        exclude: order?.id,
      },
      check.signal,
    )
      .then((result) => {
        if (!check.signal.aborted) setMatches(result);
      })
      .catch(() => {
        if (!check.signal.aborted) setMatches([]);
      });
    return () => check.abort();
  }, [companyId, party, date, invalidDate, order?.id]);
  const selectedParty = records.find(
    (item) => item.kind === "party" && item.id === party,
  );
  const savedOrder =
    currentOrder?.partyId === party
      ? currentOrder
      : order?.partyId === party
        ? order
        : null;
  const locationOptions = useMemo<PickerOption[]>(() => {
    if (selectedParty?.kind === "party") {
      return selectedParty.locations.map((item) => ({
        id: item.id,
        name: item.address,
      }));
    }
    if (
      savedOrder?.deliveryLocationId &&
      (savedOrder.deliveryLocationAddress || savedOrder.deliveryLocationName)
    ) {
      return [
        {
          id: savedOrder.deliveryLocationId,
          name:
            savedOrder.deliveryLocationAddress ||
            savedOrder.deliveryLocationName ||
            "",
        },
      ];
    }
    return [];
  }, [selectedParty, savedOrder]);
  const partyOptions = useMemo<PickerOption[]>(() => {
    const options = [...parties]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((item) => ({ id: item.id, name: item.name }));
    if (
      savedOrder &&
      !options.some((option) => option.id === savedOrder.partyId)
    ) {
      options.unshift({
        id: savedOrder.partyId,
        name: savedOrder.partyName || "Unknown party",
      });
    }
    return options;
  }, [parties, savedOrder]);
  const qualityOptions = useMemo(
    () => qualityPickerOptions(qualities),
    [qualities],
  );
  const colorOptions = useMemo(() => {
    const options = colorPickerOptions(colors);
    for (const line of lines) {
      if (
        line.colorId &&
        line.colorName &&
        !options.some((option) => option.id === line.colorId)
      ) {
        options.unshift({ id: line.colorId, name: line.colorName });
      }
    }
    return options;
  }, [colors, lines]);
  const jobWorkerOptions = useMemo<PickerOption[]>(() => {
    const options = [...parties]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((party) => ({ id: party.id, name: party.name }));
    for (const line of lines) {
      if (
        line.jobWorkerId &&
        line.jobWorkerName &&
        !options.some((option) => option.id === line.jobWorkerId)
      ) {
        options.unshift({ id: line.jobWorkerId, name: line.jobWorkerName });
      }
    }
    return options;
  }, [parties, lines]);
  const duplicates = useMemo(
    () => findDuplicateOrderMatches(lines, matches),
    [lines, matches],
  );
  const patch = useCallback(
    (key: string, change: Partial<Line>) =>
      setLines((current) =>
        current.map((line) =>
          line.key === key ? { ...line, ...change } : line,
        ),
      ),
    [],
  );
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const removeLine = useCallback((key: string) => {
    const index = linesRef.current.findIndex((line) => line.key === key);
    if (index < 0) return;
    setLines((current) => current.filter((line) => line.key !== key));
    // Errors are keyed by row position; keep each one with its row.
    setErrors((current) => removeIndexedErrors(current, "lines", index));
  }, []);
  const colorNames = useMemo(
    () => new Map(colorOptions.map(({ id, name }) => [id, name])),
    [colorOptions],
  );
  const patchDraft = useCallback(
    (change: Partial<Line>) =>
      setLineSheet((current) => {
        if (!current) return current;
        const cleared = { ...current.errors };
        if ("denier" in change) cleared.denier = undefined;
        if ("kg" in change) cleared.kg = undefined;
        if ("cones" in change) cleared.cones = undefined;
        if ("notes" in change) cleared.notes = undefined;
        return {
          ...current,
          draft: { ...current.draft, ...change },
          errors: cleared,
        };
      }),
    [],
  );
  const commitLineSheet = () => {
    if (!lineSheet) return false;
    const { key, draft } = lineSheet;
    const parsed = orderLineInputSchema.safeParse({
      ...(draft.id ? { id: draft.id } : {}),
      denier: draft.denier,
      colorId: draft.colorId,
      jobWorkerId: draft.jobWorkerId,
      targetKg: number(draft.kg),
      targetCones: number(draft.cones),
      notes: draft.notes,
    });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues)
        next[issue.path.join(".")] = mapOrderIssue(issue);
      setLineSheet({ ...lineSheet, errors: lineErrors(next, "") });
      return false;
    }
    const index =
      key === null ? lines.length : lines.findIndex((line) => line.key === key);
    setLines((current) =>
      key === null
        ? [...current, draft]
        : current.map((line) => (line.key === key ? draft : line)),
    );
    // The row is valid now; drop the page errors it carried. Adding a line
    // also clears the group error for an empty item list.
    setErrors((current) =>
      Object.fromEntries(
        Object.entries(current).filter(
          ([field]) =>
            !field.startsWith(`lines.${index}.`) &&
            !(key === null && field === "lines"),
        ),
      ),
    );
    return true;
  };
  /**
   * Add & next commits the draft and leaves the island open on a fresh one,
   * so several items are added without closing and reopening the sheet.
   */
  const commitLineAndNext = () => {
    if (!lineSheet) return;
    // A rejected draft keeps the island and its errors.
    if (!commitLineSheet()) return;
    setLineSheet({ key: null, draft: newLine(lineSheet.draft), errors: {} });
  };
  const addLineQuality = useCallback(
    async (name: string) => (await addQuality(name)).name,
    [addQuality],
  );
  const addJobWorker = useCallback(
    async (name: string) => {
      const party = await addParty(name);
      addedJobWorkerNames.current.set(party.id, party.name);
      return party.id;
    },
    [addParty],
  );
  const jobWorkerNameFor = useCallback(
    (id: string) =>
      jobWorkerOptions.find((option) => option.id === id)?.name ??
      addedJobWorkerNames.current.get(id) ??
      null,
    [jobWorkerOptions],
  );
  const addLineColor = useCallback(
    async (name: string) => {
      const result = await saveMasterRecord({ kind: "color", name });
      // acceptRecord patches the master-list query cache, so the derived
      // colors pick the new record up without a local state write.
      acceptRecord(result.record);
      return result.record.id;
    },
    [acceptRecord],
  );
  function getController() {
    if (!controller.current)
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
    if (result.status === "committed") onSaved(result.order);
  }
  const clearError = (...keys: string[]) => {
    setErrors((current) => {
      if (!keys.some((key) => key in current)) return current;
      const next = { ...current };
      for (const key of keys) delete next[key];
      return next;
    });
  };
  function submit() {
    if (locked || revisionConflict) return;
    const parsed = orderInputSchema.safeParse({
      date,
      dueDate: due || null,
      partyId: party ?? "",
      deliveryLocationId: location,
      notes,
      lines: lines.map((line) => ({
        ...(line.id ? { id: line.id } : {}),
        denier: line.denier,
        colorId: line.colorId,
        jobWorkerId: line.jobWorkerId,
        targetKg: number(line.kg),
        targetCones: number(line.cones),
        notes: line.notes,
      })),
    });
    const next: Record<string, string> = {};
    if (!parsed.success)
      for (const issue of parsed.error.issues)
        next[issue.path.join(".")] = mapOrderIssue(issue);
    if (invalidDate) next.date = "Choose a valid order date.";
    if (invalidDue) next.dueDate = "Choose a valid delivery date.";
    setErrors(next);
    setError(null);
    if (!parsed.success || Object.keys(next).length) {
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    if (order) {
      setBusy(true);
      void updateOrder(companyId, order.id, {
        ...parsed.data,
        revision: currentOrder?.revision ?? order.revision,
      })
        .then(onSaved)
        .catch((cause: unknown) => {
          if (
            cause instanceof ApiError &&
            cause.code === "order_revision_conflict"
          )
            setRevisionConflict(true);
          else setError(friendlyError(cause));
        })
        .finally(() => setBusy(false));
    } else void run((instance) => instance.submit(parsed.data));
  }
  useEnterToNext(formRef);
  const addItemButton = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="self-start"
      disabled={lines.length >= MAX_ORDER_LINES}
      aria-invalid={errors["lines"] ? true : undefined}
      aria-describedby={errors["lines"] ? linesErrorId : undefined}
      onClick={() => {
        if (phone) {
          setLineSheet({
            key: null,
            draft: newLine(lines.at(-1)),
            errors: {},
          });
        } else {
          setLines((current) => [...current, newLine(current.at(-1))]);
          clearError("lines");
        }
      }}
    >
      <Plus aria-hidden />
      Add item
    </Button>
  );
  return (
    <WorkPage
      id="order-form"
      width="standard"
      title={order ? `Edit ${formatOrderNumber(order.number)}` : "New order"}
      onBack={() => {
        if (!locked) requestBack();
      }}
      backDisabled={locked}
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
            <LoadingButton
              type="submit"
              form="order-form-fields"
              loading={busy}
              disabled={revisionConflict}
            >
              {order ? "Save changes" : "Save order"}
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
        <fieldset disabled={locked} className="min-w-0">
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
                      if (!order) return;
                      setBusy(true);
                      void fetchOrder(companyId, order.id)
                        .then((latest) => {
                          setCurrentOrder(latest);
                          onReloaded?.(latest);
                          setParty(latest.partyId);
                          setDate(latest.date);
                          setDue(latest.dueDate ?? "");
                          setLocation(latest.deliveryLocationId);
                          setNotes(latest.notes ?? "");
                          const reloadedLines = latest.lines.map((line) => ({
                            key: line.id,
                            id: line.id,
                            denier: line.denier,
                            colorId: line.colorId,
                            colorName: line.colorName ?? null,
                            jobWorkerId: line.jobWorkerId,
                            jobWorkerName: line.jobWorkerName,
                            kg: line.targetKg?.toString() ?? "",
                            cones: line.targetCones?.toString() ?? "",
                            notes: line.notes ?? "",
                            status: line.status,
                          }));
                          setLines(reloadedLines);
                          setBaseline([
                            latest.partyId,
                            latest.date,
                            latest.dueDate ?? "",
                            latest.deliveryLocationId,
                            latest.notes ?? "",
                            reloadedLines,
                          ]);
                          setErrors({});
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
            {(save.status === "uncertain" || save.status === "rejected") && (
              <ScreenNotice tone="error">{save.error.message}</ScreenNotice>
            )}
            <div className="receipt-details-grid">
              <DateField
                key={`date:${currentOrder?.revision ?? "new"}`}
                label="Order date"
                value={date}
                onChange={(value) => {
                  setDate(value);
                  clearError("date", "dueDate");
                }}
                error={errors.date}
                onInvalidChange={setInvalidDate}
                required
              />
              <PickerField
                label="Party"
                value={party}
                options={partyOptions}
                placeholder="Choose party"
                error={errors.partyId}
                required
                onChange={(id) => {
                  setParty(id);
                  clearError("partyId");
                  if (id !== party) {
                    // A just-quick-added party keeps the location its add
                    // created; switching to any other party clears it.
                    const added =
                      id === null
                        ? undefined
                        : quickAddLocationIds.current.get(id);
                    if (id !== null && added !== undefined) {
                      quickAddLocationIds.current.delete(id);
                      setLocation(added);
                    } else {
                      setLocation(null);
                    }
                  }
                }}
                addLabel="Add party"
                onAdd={async (name) => {
                  // addParty patches the full record, locations included,
                  // into the master-list cache, so the new address is
                  // selectable without a refetch.
                  const created = await addParty(name, quickAddAddress);
                  setQuickAddAddress("");
                  const locationId = created.locations[0]?.id;
                  if (locationId)
                    quickAddLocationIds.current.set(created.id, locationId);
                  return created.id;
                }}
                addExtraField={{
                  label: "Delivery address",
                  value: quickAddAddress,
                  onChange: setQuickAddAddress,
                  maxLength: 1000,
                }}
              />
              <DateField
                key={`due:${currentOrder?.revision ?? "new"}`}
                label="Due / Delivery date"
                value={due}
                onChange={(value) => {
                  setDue(value);
                  clearError("dueDate");
                }}
                optional
                error={errors.dueDate}
                onInvalidChange={setInvalidDue}
              />
            </div>
            {locationOptions.length > 0 && (
              <PickerField
                label="Delivery address"
                value={location}
                options={locationOptions}
                placeholder="None"
                optional
                onChange={setLocation}
              />
            )}
            {duplicates.length > 0 && (
              <ScreenNotice tone="warning">
                Possible duplicate:{" "}
                {duplicates
                  .map(
                    (match) =>
                      `${formatOrderNumber(match.orderNumber)} · ${match.denier} · ${match.colorName || "Undyed / Raw"}`,
                  )
                  .join(", ")}
                . You can still save.
              </ScreenNotice>
            )}
            <div className="job-section">
              <h2 className="job-detail-title">Items</h2>
              {phone ? (
                lines.map((line, index) => {
                  const lineError = Object.values(
                    lineErrors(errors, `lines.${index}.`),
                  ).find(Boolean);
                  const blank =
                    !line.denier &&
                    !line.colorId &&
                    !line.jobWorkerId &&
                    !line.kg.trim() &&
                    !line.cones.trim() &&
                    !line.notes.trim();
                  return (
                    <RowSummaryCard
                      key={line.key}
                      title={lineTitle(line, index)}
                      label={`Item ${index + 1}`}
                      quantity={
                        line.kg.trim()
                          ? { value: line.kg.trim(), unit: "kg" }
                          : null
                      }
                      facts={
                        blank
                          ? []
                          : [
                              line.denier || "No denier",
                              line.colorId
                                ? (colorNames.get(line.colorId) ??
                                  line.colorName ??
                                  "Color")
                                : "Undyed / Raw",
                              line.jobWorkerName
                                ? `Job worker: ${line.jobWorkerName}`
                                : "",
                              line.cones.trim() && `${line.cones.trim()} cones`,
                              line.notes.trim()
                                ? `Note: ${line.notes.trim()}`
                                : "",
                            ]
                      }
                      emptyText="Not filled in yet"
                      error={lineError}
                      editLabel={`Edit item ${index + 1}`}
                      onEdit={() =>
                        setLineSheet({
                          key: line.key,
                          draft: line,
                          errors: lineErrors(errors, `lines.${index}.`),
                        })
                      }
                      removeLabel={`Remove item ${index + 1}`}
                      // On a phone even the last item can be removed, back
                      // to the empty Add item state.
                      onRemove={() => removeLine(line.key)}
                    />
                  );
                })
              ) : (
                <div className="entry-table-wrap">
                  <table
                    className="entry-table order-entry-table"
                    aria-label="Items"
                    data-actions={lines.length > 1 ? undefined : "none"}
                  >
                    <thead>
                      <tr>
                        <th scope="col">#</th>
                        <th
                          scope="col"
                          className="entry-th-required entry-col-picker"
                        >
                          Denier / quality
                        </th>
                        <th scope="col" className="entry-col-picker">
                          Color
                        </th>
                        <th scope="col" className="entry-col-picker">
                          Job worker
                        </th>
                        <th scope="col" className="entry-th-num entry-col-num">
                          Target weight
                        </th>
                        <th
                          scope="col"
                          className="entry-th-num entry-col-count"
                        >
                          Target cones
                        </th>
                        <th scope="col" className="entry-col-note">
                          Item note
                        </th>
                        <th scope="col" className="entry-th-actions">
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((line, index) => (
                        <OrderLineRow
                          key={line.key}
                          line={line}
                          index={index}
                          canRemove={lines.length > 1}
                          qualityOptions={qualityOptions}
                          colorOptions={colorOptions}
                          jobWorkerOptions={jobWorkerOptions}
                          jobWorkerNameFor={jobWorkerNameFor}
                          onAddQuality={addLineQuality}
                          onAddColor={addLineColor}
                          onAddJobWorker={addJobWorker}
                          patch={patch}
                          remove={removeLine}
                          denierError={errors[`lines.${index}.denier`]}
                          kgError={errors[`lines.${index}.targetKg`]}
                          conesError={errors[`lines.${index}.targetCones`]}
                          notesError={errors[`lines.${index}.notes`]}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {errors["lines"] && (
                <FieldError id={linesErrorId}>{errors["lines"]}</FieldError>
              )}
              {phone ? (
                addItemButton
              ) : (
                <div className="entry-table-toolbar">{addItemButton}</div>
              )}
            </div>
            {phone && (
              <RowSheetDialog
                open={lineSheet !== null}
                onOpenChange={(open) => {
                  if (!open) setLineSheet(null);
                }}
                title={
                  lineSheet?.key == null
                    ? "Add item"
                    : `Edit item ${lines.findIndex((line) => line.key === lineSheet.key) + 1}`
                }
                submitLabel={
                  lineSheet?.key == null ? "Add item" : "Save changes"
                }
                onSubmit={commitLineSheet}
              >
                {lineSheet && (
                  <OrderLineInputs
                    line={lineSheet.draft}
                    onChange={patchDraft}
                    errors={lineSheet.errors}
                    qualityOptions={qualityOptions}
                    colorOptions={colorOptions}
                    jobWorkerOptions={jobWorkerOptions}
                    jobWorkerNameFor={jobWorkerNameFor}
                    onAddQuality={addLineQuality}
                    onAddColor={addLineColor}
                    onAddJobWorker={addJobWorker}
                  />
                )}
                {lineSheet?.key === null && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={commitLineAndNext}
                  >
                    <Plus aria-hidden />
                    Add &amp; next
                  </Button>
                )}
              </RowSheetDialog>
            )}
            <Field data-invalid={errors.notes ? true : undefined}>
              <FieldLabel htmlFor={notesId}>Notes</FieldLabel>
              <Textarea
                id={notesId}
                value={notes}
                maxLength={1000}
                aria-invalid={errors.notes ? true : undefined}
                aria-describedby={errors.notes ? `${notesId}-error` : undefined}
                onChange={(event) => setNotes(event.target.value)}
              />
              {errors.notes && (
                <FieldError id={`${notesId}-error`}>{errors.notes}</FieldError>
              )}
            </Field>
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
