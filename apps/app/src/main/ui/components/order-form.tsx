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
import { colorPickerOption, qualityPickerOptions } from "@/lib/master-options";
import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { randomId } from "@kataria-syntex/app-core/id";
import {
  OrderCreateSaveController,
  type OrderCreateSaveState,
} from "@kataria-syntex/app-core/order-create-save";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import {
  findDuplicateOrderMatches,
  formatOrderNumber,
  MAX_ORDER_LINES,
  type OrderYarnType,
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
  listMasterRecords,
  saveMasterRecord,
  updateOrder,
} from "@/lib/business-api";
import { masterListQuery } from "@/lib/masters-api";
import { registerAccountKey } from "@/lib/query";
import { useMasters } from "@/store/masters";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/ui/components/ui/select";
import { Textarea } from "@/ui/components/ui/textarea";
import { LoadingButton } from "@/ui/components/loading-button";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Button } from "@/ui/components/ui/button";
import { DateField, todayIso } from "@/ui/components/ui/date-field";
import { PickerField, type PickerOption } from "@/ui/components/ui/picker";
import { useEnterToNext } from "@/ui/hooks/use-enter-to-next";
import { animateRowRemoval } from "@/ui/hooks/use-added-row-motion";
import {
  focusFirstInvalid,
  RowSheetDialog,
  RowSummaryCard,
} from "@/ui/components/ui/row-sheet";
import { DisclosureGroup, DisclosureRow } from "@/ui/components/disclosure-row";
import { WorkPage } from "@/ui/components/work-page";
import { UnitSuffixInput } from "@/ui/components/suffix-input";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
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
  kg: string;
  cones: string;
  notes: string;
  status: string;
};
const ORDER_TYPE_ITEMS = [
  { value: "unspecified", label: "Not specified" },
  { value: "own_yarn", label: "Our yarn" },
  { value: "party_yarn", label: "Party's yarn" },
];
const newLine = (): Line => ({
  key: randomId(),
  denier: "",
  colorId: null,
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
  if (leaf === "denier") return "Choose a denier or quality";
  if (leaf === "date") return "Choose a valid order date.";
  if (leaf === "dueDate")
    return issue.code === "custom"
      ? issue.message
      : "Choose a valid delivery date.";
  if (leaf === "targetKg") return "Enter a valid weight above zero.";
  if (leaf === "targetCones") return "Enter a whole number of cones.";
  if (leaf === "partyReference") return "Party reference is too long.";
  if (leaf === "notes") return "Note is too long.";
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
  onAddQuality?: (name: string) => Promise<string>;
  onAddColor?: (name: string) => Promise<string>;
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

/** One item's fields; the same set fills a wide card and the phone island. */
function OrderLineInputs({
  line,
  onChange,
  errors,
  qualityOptions,
  colorOptions,
  onAddQuality,
  onAddColor,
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
        onChange={(colorId) => onChange({ colorId })}
        addLabel="Add color"
        onAdd={onAddColor}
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

const OrderLineFields = memo(function OrderLineFields({
  line,
  index,
  canRemove,
  patch,
  remove,
  denierError,
  kgError,
  conesError,
  notesError,
  ...options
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
  return (
    <section className="job-batch" aria-label={`Item ${index + 1}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="form-section-title">{lineTitle(line, index)}</h3>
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
              remove(line.key);
            }}
          >
            <Trash aria-hidden />
            Remove
          </Button>
        )}
      </div>
      <OrderLineInputs
        {...options}
        line={line}
        errors={{
          denier: denierError,
          kg: kgError,
          cones: conesError,
          notes: notesError,
        }}
        onChange={(change) => patch(line.key, change)}
      />
    </section>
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
  const orderTypeLabelId = useId();
  const notesId = useId();
  const [records, setRecords] = useState<MasterRecord[]>([]);
  const [colors, setColors] = useState<MasterRecord[]>([]);
  const [party, setParty] = useState<string | null>(order?.partyId ?? null);
  const [date, setDate] = useState(order?.date ?? todayIso());
  const [due, setDue] = useState(order?.dueDate ?? "");
  const [invalidDate, setInvalidDate] = useState(false);
  const [invalidDue, setInvalidDue] = useState(false);
  const [location, setLocation] = useState<string | null>(
    order?.deliveryLocationId ?? null,
  );
  const [type, setType] = useState<OrderYarnType | "">(order?.orderType ?? "");
  const [reference, setReference] = useState(order?.partyReference ?? "");
  const [notes, setNotes] = useState(order?.notes ?? "");
  const [lines, setLines] = useState<Line[]>(() =>
    order
      ? order.lines.map((line) => ({
          key: line.id,
          id: line.id,
          denier: line.denier,
          colorId: line.colorId,
          kg: line.targetKg?.toString() ?? "",
          cones: line.targetCones?.toString() ?? "",
          notes: line.notes ?? "",
          status: line.status,
        }))
      : [newLine()],
  );
  const phone = useFormFactor();
  const [lineSheet, setLineSheet] = useState<LineSheet | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [matches, setMatches] = useState<OrderDuplicateMatch[]>([]);
  const [save, setSave] = useState<OrderCreateSaveState>({ status: "idle" });
  const [currentOrder, setCurrentOrder] = useState(order);
  const [revisionConflict, setRevisionConflict] = useState(false);
  const recordsRef = useRef(records);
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
    () => [party, date, due, location, type, reference, notes, lines],
    [party, date, due, location, type, reference, notes, lines],
  );
  const [baseline, setBaseline] = useState(snapshot);
  const { requestBack, dialog } = useDiscardGuard(
    isSnapshotDirty(baseline, snapshot),
    onBack,
  );
  // Party and colour picks come from the shared cached master queries:
  // parties stay full (the form reads their delivery locations) while
  // colours are the summary shape, since the picker never reads recipes.
  const account = registerAccountKey(user);
  const partyQuery = useQuery({
    ...masterListQuery(account, "party"),
    enabled: Boolean(account),
  });
  const colorQuery = useQuery({
    ...masterListQuery(account, "color", { summary: true }),
    enabled: Boolean(account),
  });
  useEffect(() => {
    if (partyQuery.data) {
      recordsRef.current = partyQuery.data.records;
      setRecords(partyQuery.data.records);
    }
  }, [partyQuery.data]);
  useEffect(() => {
    if (colorQuery.data) setColors(colorQuery.data.records);
  }, [colorQuery.data]);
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
  const locations =
    selectedParty?.kind === "party" ? selectedParty.locations : [];
  const selectedLocation = locations.find((item) => item.id === location);
  // The optional order details stay folded until one of them holds something.
  const orderDetailsFilled = Boolean(type || reference.trim() || notes.trim());
  const orderDetailsInvalid = Boolean(errors.partyReference || errors.notes);
  const partyOptions = useMemo<PickerOption[]>(
    () =>
      [...parties]
        .sort((a, b) => {
          const aCustomer = a.tags.includes("customer") ? 0 : 1;
          const bCustomer = b.tags.includes("customer") ? 0 : 1;
          return aCustomer - bCustomer || a.name.localeCompare(b.name);
        })
        .map((item) => ({
          id: item.id,
          name: item.name,
          tags: item.tags.length ? item.tags.map(sentenceCase) : undefined,
        })),
    [parties],
  );
  const qualityOptions = useMemo(
    () => qualityPickerOptions(qualities),
    [qualities],
  );
  const partyNames = useMemo(
    () => new Map(parties.map(({ id, name }) => [id, name])),
    [parties],
  );
  const colorOptions = useMemo(() => {
    const rank = (id: string | null) =>
      id === party && id !== null ? 0 : id === null ? 1 : 2;
    return colors
      .filter((item) => item.kind === "color")
      .sort(
        (a, b) =>
          rank(a.partyId) - rank(b.partyId) || a.name.localeCompare(b.name),
      )
      .map((item) => {
        const owner =
          item.partyId && item.partyId !== party
            ? (partyNames.get(item.partyId) ?? "Other party")
            : null;
        return colorPickerOption(item, owner ? ` (${owner})` : "");
      });
  }, [colors, party, partyNames]);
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
    // The row is valid now; drop the page errors it carried.
    setErrors((current) =>
      Object.fromEntries(
        Object.entries(current).filter(
          ([field]) => !field.startsWith(`lines.${index}.`),
        ),
      ),
    );
    return true;
  };
  const canAddMasters = canWork(user, "masters.manage");
  const addLineQuality = useCallback(
    async (name: string) => (await addQuality(name)).name,
    [addQuality],
  );
  const addLineColor = useCallback(
    async (name: string) => {
      const result = await saveMasterRecord({
        kind: "color",
        name,
        code: "",
        partyId: party,
        notes: "",
        isDark: false,
        shadeSystem: "customer_name",
        depth: null,
        defaultQualityId: null,
        aliases: [],
        recipes: [],
      });
      acceptRecord(result.record);
      setColors((current) => [...current, result.record]);
      return result.record.id;
    },
    [party, acceptRecord],
  );
  function getController() {
    if (!controller.current)
      controller.current = new OrderCreateSaveController({
        readCurrentContext: () => {
          const auth = useAuth.getState();
          const active = useMasters.getState().activeCompanyId;
          if (
            auth.status !== "authed" ||
            !auth.user ||
            active !== companyId ||
            !canWork(auth.user, "orders.manage")
          )
            return null;
          return {
            userId: auth.user.id,
            companyId,
            permissionVersion: auth.user.permissionVersion,
            role: auth.user.role,
            workRoleVersion: auth.user.workRole?.version ?? 0,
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
      orderType: type || null,
      deliveryLocationId: location,
      partyReference: reference,
      notes,
      lines: lines.map((line) => ({
        ...(line.id ? { id: line.id } : {}),
        denier: line.denier,
        colorId: line.colorId,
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
      void updateOrder(order.id, {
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
  return (
    <WorkPage
      id="order-form"
      width="form"
      title={order ? `Edit ${formatOrderNumber(order.number)}` : "New order"}
      onBack={() => {
        if (!locked) requestBack();
      }}
      backDisabled={locked}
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
                          setType(latest.orderType ?? "");
                          setReference(latest.partyReference ?? "");
                          setNotes(latest.notes ?? "");
                          const reloadedLines = latest.lines.map((line) => ({
                            key: line.id,
                            id: line.id,
                            denier: line.denier,
                            colorId: line.colorId,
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
                            latest.orderType ?? "",
                            latest.partyReference ?? "",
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
                  const record = recordsRef.current.find(
                    (item) => item.kind === "party" && item.id === id,
                  );
                  setLocation(
                    record?.kind === "party"
                      ? (record.locations.find((item) => item.isDefault)?.id ??
                          null)
                      : null,
                  );
                }}
                addLabel="Add party"
                onAdd={
                  canWork(user, "masters.manage")
                    ? async (name) => {
                        const created = await addParty(name, "customer");
                        const result = await listMasterRecords("party");
                        recordsRef.current = result.records;
                        setRecords(result.records);
                        return created.id;
                      }
                    : undefined
                }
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
            {locations.length > 0 && (
              <div className="grid gap-1">
                <PickerField
                  label="Delivery location"
                  value={location}
                  options={locations}
                  placeholder="None"
                  optional
                  onChange={setLocation}
                />
                {selectedLocation && (
                  <FieldDescription>
                    {selectedLocation.address}
                  </FieldDescription>
                )}
              </div>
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
              {phone
                ? lines.map((line, index) => {
                    // Every order needs an item, so item 1 stays inline and the
                    // rest are summary cards that open the phone island.
                    if (index === 0) {
                      return (
                        <OrderLineFields
                          key={line.key}
                          line={line}
                          index={index}
                          canRemove={lines.length > 1}
                          qualityOptions={qualityOptions}
                          colorOptions={colorOptions}
                          onAddQuality={
                            canAddMasters ? addLineQuality : undefined
                          }
                          onAddColor={canAddMasters ? addLineColor : undefined}
                          patch={patch}
                          remove={removeLine}
                          denierError={errors[`lines.${index}.denier`]}
                          kgError={errors[`lines.${index}.targetKg`]}
                          conesError={errors[`lines.${index}.targetCones`]}
                          notesError={errors[`lines.${index}.notes`]}
                        />
                      );
                    }
                    const lineError = Object.values(
                      lineErrors(errors, `lines.${index}.`),
                    ).find(Boolean);
                    const blank =
                      !line.denier &&
                      !line.colorId &&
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
                                  ? (colorNames.get(line.colorId) ?? "Color")
                                  : "Undyed / Raw",
                                line.cones.trim() &&
                                  `${line.cones.trim()} cones`,
                                line.notes.trim(),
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
                        onRemove={
                          lines.length > 1
                            ? () => removeLine(line.key)
                            : undefined
                        }
                      />
                    );
                  })
                : lines.map((line, index) => (
                    <OrderLineFields
                      key={line.key}
                      line={line}
                      index={index}
                      canRemove={lines.length > 1}
                      qualityOptions={qualityOptions}
                      colorOptions={colorOptions}
                      onAddQuality={canAddMasters ? addLineQuality : undefined}
                      onAddColor={canAddMasters ? addLineColor : undefined}
                      patch={patch}
                      remove={removeLine}
                      denierError={errors[`lines.${index}.denier`]}
                      kgError={errors[`lines.${index}.targetKg`]}
                      conesError={errors[`lines.${index}.targetCones`]}
                      notesError={errors[`lines.${index}.notes`]}
                    />
                  ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="self-start"
                disabled={lines.length >= MAX_ORDER_LINES}
                onClick={() =>
                  phone
                    ? setLineSheet({ key: null, draft: newLine(), errors: {} })
                    : setLines((current) => [...current, newLine()])
                }
              >
                <Plus aria-hidden />
                Add item
              </Button>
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
                    onAddQuality={canAddMasters ? addLineQuality : undefined}
                    onAddColor={canAddMasters ? addLineColor : undefined}
                  />
                )}
              </RowSheetDialog>
            )}
            <DisclosureGroup>
              <DisclosureRow
                summary="Order details"
                defaultOpen={orderDetailsFilled}
                openWhen={orderDetailsFilled || orderDetailsInvalid}
              >
                <div className="job-field-grid">
                  <Field>
                    <FieldLabel id={orderTypeLabelId}>Order type</FieldLabel>
                    <Select
                      items={ORDER_TYPE_ITEMS}
                      value={type || "unspecified"}
                      onValueChange={(value) => {
                        if (value === "unspecified") setType("");
                        else if (value === "own_yarn" || value === "party_yarn")
                          setType(value);
                      }}
                      sheetTitle="Order type"
                    >
                      <SelectTrigger
                        aria-labelledby={orderTypeLabelId}
                        layout="field"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {ORDER_TYPE_ITEMS.map((item) => (
                          <SelectItem key={item.value} value={item.value}>
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  <OrderTextField
                    label="Party reference / PO"
                    value={reference}
                    onChange={setReference}
                    error={errors.partyReference}
                    maxLength={60}
                  />
                  <Field
                    className="md:col-span-2"
                    data-invalid={errors.notes ? true : undefined}
                  >
                    <FieldLabel htmlFor={notesId}>Notes</FieldLabel>
                    <Textarea
                      id={notesId}
                      value={notes}
                      maxLength={1000}
                      aria-invalid={errors.notes ? true : undefined}
                      aria-describedby={
                        errors.notes ? `${notesId}-error` : undefined
                      }
                      onChange={(event) => setNotes(event.target.value)}
                    />
                    {errors.notes && (
                      <FieldError id={`${notesId}-error`}>
                        {errors.notes}
                      </FieldError>
                    )}
                  </Field>
                </div>
              </DisclosureRow>
            </DisclosureGroup>
          </div>
        </fieldset>
      </form>
      <div className="work-page-actions">
        {blocked &&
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
            {(save.status === "rejected" ||
              (save.status === "uncertain" && save.retryBlocked)) && (
              <p className="text-(length:--text-meta) text-muted-foreground">
                The original save can no longer be retried. Use Check save
                status to see whether it was saved.
              </p>
            )}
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
        )}
      </div>
    </WorkPage>
  );
}
