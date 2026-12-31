import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import {
  OrderCreateSaveController,
  type OrderCreateSaveState,
} from "@kataria-syntex/app-core/order-create-save";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { formatOperationNumber } from "@kataria-syntex/shared/challan-core";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import { findDuplicateOrderMatches } from "@kataria-syntex/shared/orders-core";
import {
  orderCreateInputSchema,
  orderUpdateInputSchema,
  type OrderDuplicateMatch,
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
import { ScreenNotice } from "@/ui/components/screen-notice";
import { UnitSuffixInput } from "@/ui/components/suffix-input";
import { Button } from "@/ui/components/ui/button";
import { DateField, todayIso } from "@/ui/components/ui/date-field";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { PickerField, type PickerOption } from "@/ui/components/ui/picker";
import { focusFirstInvalid } from "@/ui/components/ui/row-sheet";
import { Textarea } from "@/ui/components/ui/textarea";
import { WorkPage } from "@/ui/components/work-page";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { useEnterToNext } from "@/ui/hooks/use-enter-to-next";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import "@/ui/styles/job-work.css";

type OrderFormProps = {
  companyId: string;
  order: OrderRecord | null;
  onBack: () => void;
  onSaved: (order: OrderRecord) => void;
  onReloaded?: (order: OrderRecord) => void;
};

type OrderEntry = {
  partyId: string | null;
  deliveryLocationId: string | null;
  denier: string;
  colorId: string | null;
  colorName: string | null;
  cones: string;
  kg: string;
  jobWorkerId: string | null;
  jobWorkerName: string | null;
};

type EntryErrors = {
  partyId?: string;
  denier?: string;
  cones?: string;
  kg?: string;
};

const EMPTY_MASTER_RECORDS: MasterRecord[] = [];
const EMPTY_ERRORS: EntryErrors = {};

const NEW_ENTRY: OrderEntry = {
  partyId: null,
  deliveryLocationId: null,
  denier: "",
  colorId: null,
  colorName: null,
  cones: "",
  kg: "",
  jobWorkerId: null,
  jobWorkerName: null,
};

function entryFromRecord(order: OrderRecord): OrderEntry {
  return {
    partyId: order.partyId,
    deliveryLocationId: order.deliveryLocationId,
    denier: order.denier,
    colorId: order.colorId,
    colorName: order.colorName,
    cones: order.targetCones?.toString() ?? "",
    kg: order.targetKg?.toString() ?? "",
    jobWorkerId: order.jobWorkerId,
    jobWorkerName: order.jobWorkerName,
  };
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
  if (leaf === "targetKg") return "Enter a valid rough weight above zero.";
  if (leaf === "targetCones") return "Enter a whole number of cones.";
  if (leaf === "notes") return "Note is too long.";
  return issue.message;
}

function errorFieldKey(
  leaf: PropertyKey | undefined,
): keyof EntryErrors | null {
  if (leaf === "partyId") return "partyId";
  if (leaf === "denier") return "denier";
  if (leaf === "targetCones") return "cones";
  if (leaf === "targetKg") return "kg";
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

/** The order's own fields as the server takes them. */
const orderFields = (entry: OrderEntry) => ({
  partyId: entry.partyId ?? "",
  deliveryLocationId: entry.deliveryLocationId,
  denier: entry.denier,
  colorId: entry.colorId,
  jobWorkerId: entry.jobWorkerId,
  targetCones: parseOptionalNumber(entry.cones),
  targetKg: parseOptionalNumber(entry.kg),
});

type FormProblems = {
  errors: EntryErrors;
  dateError?: string;
  notesError?: string;
  messages: string[];
};

/** What stops a save, on its own field and as the messages to show. */
function readProblems(
  issues: readonly { code: string; path: PropertyKey[]; message: string }[],
  invalidDate: boolean,
): FormProblems {
  const found: FormProblems = { errors: {}, messages: [] };
  if (invalidDate) found.dateError = "Choose a valid order date.";
  for (const issue of issues) {
    const leaf = issue.path.at(-1);
    const message = mapOrderIssue(issue);
    const field = errorFieldKey(leaf);
    if (leaf === "date") found.dateError ??= message;
    else if (leaf === "notes") found.notesError = message;
    else {
      if (field) found.errors[field] ??= message;
      found.messages.push(message);
    }
  }
  if (found.dateError) found.messages.push(found.dateError);
  if (found.notesError) found.messages.push(found.notesError);
  return found;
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

/**
 * The fields New order and Edit order share: who it is for first, then what
 * they ordered.
 */
function OrderFields({
  draft,
  date,
  dateError,
  onDate,
  onInvalidDate,
  savedOrder,
}: {
  draft: OrderDraft;
  date: string;
  dateError?: string;
  onDate: (date: string) => void;
  onInvalidDate: (invalid: boolean) => void;
  savedOrder?: OrderRecord | null;
}) {
  const { entry, errors, options, patch, changeParty } = draft;
  const locations = useMemo(
    () => partyLocations(options.records, entry.partyId, savedOrder),
    [options.records, entry.partyId, savedOrder],
  );
  return (
    <>
      <div className="job-field-grid order-party-fields">
        <PickerField
          label="Party"
          value={entry.partyId}
          options={options.partyOptions}
          placeholder="Choose party"
          error={errors.partyId}
          required
          onChange={changeParty}
        />
        <DeliveryAddressField
          label="Address"
          partyId={entry.partyId}
          locations={locations}
          value={entry.deliveryLocationId}
          loading={options.partiesPending}
          onChange={(deliveryLocationId) => patch({ deliveryLocationId })}
        />
      </div>
      <div className="job-field-grid">
        <PickerField
          label="Denier / quality"
          value={entry.denier || null}
          options={options.qualityOptions}
          placeholder="Choose denier"
          error={errors.denier}
          required
          onChange={(denier) => patch({ denier: denier ?? "" })}
        />
        <PickerField
          label="Color"
          value={entry.colorId}
          options={options.colorOptions}
          placeholder="Choose color"
          optional
          clearLabel="None"
          onChange={(colorId) =>
            patch({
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
          onChange={(cones) => patch({ cones })}
          error={errors.cones}
        />
        <OrderSuffixField
          label="Rough weight"
          suffix="kg"
          inputMode="decimal"
          value={entry.kg}
          onChange={(kg) => patch({ kg })}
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
            patch({
              jobWorkerId,
              jobWorkerName: jobWorkerId
                ? (options.jobWorkerNameFor(jobWorkerId) ?? entry.jobWorkerName)
                : null,
            })
          }
        />
        <DateField
          label="Order date"
          value={date}
          onChange={onDate}
          error={dateError}
          onInvalidChange={onInvalidDate}
          required
        />
      </div>
    </>
  );
}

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
    <NewOrderForm companyId={companyId} onBack={onBack} onSaved={onSaved} />
  );
}

function useOrderFormMasters(
  entry: OrderEntry,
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
    if (
      entry.colorId &&
      entry.colorName &&
      !list.some((option) => option.id === entry.colorId)
    ) {
      list.unshift({ id: entry.colorId, name: entry.colorName });
    }
    return list;
  }, [colors, entry.colorId, entry.colorName]);

  const jobWorkerOptions = useMemo<PickerOption[]>(() => {
    const list = [...parties]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((item) => ({ id: item.id, name: item.name }));
    if (
      entry.jobWorkerId &&
      entry.jobWorkerName &&
      !list.some((option) => option.id === entry.jobWorkerId)
    ) {
      list.unshift({ id: entry.jobWorkerId, name: entry.jobWorkerName });
    }
    return list;
  }, [parties, entry.jobWorkerId, entry.jobWorkerName]);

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

  return options;
}

/** One order being filled in, new or saved, with its choices and its errors. */
function useOrderDraft(start: OrderEntry, savedOrder?: OrderRecord | null) {
  const [entry, setEntry] = useState(start);
  const [errors, setErrors] = useState<EntryErrors>({});
  const options = useOrderFormMasters(entry, savedOrder);
  const { records, partiesPending } = options;
  /** The party chosen before the party list arrived, still without address. */
  const waitingParty = useRef<string | null>(null);

  useEffect(() => {
    const waited = waitingParty.current;
    if (!waited || waited !== entry.partyId || partiesPending) return;
    waitingParty.current = null;
    setEntry((current) => ({
      ...current,
      deliveryLocationId: firstAddressId(records, current.partyId),
    }));
  }, [partiesPending, entry.partyId, records]);

  const patch = (change: Partial<OrderEntry>) => {
    setEntry((current) => ({ ...current, ...change }));
    setErrors((current) => {
      const next = { ...current };
      for (const field of Object.keys(change) as (keyof EntryErrors)[])
        delete next[field];
      return next;
    });
  };
  const changeParty = (partyId: string | null) => {
    if (partyId === entry.partyId) return;
    waitingParty.current = partiesPending ? partyId : null;
    patch({ partyId, deliveryLocationId: firstAddressId(records, partyId) });
  };
  return { entry, setEntry, errors, setErrors, options, patch, changeParty };
}
type OrderDraft = ReturnType<typeof useOrderDraft>;

/** Open orders of the same party, day and yarn: a warning, never a block. */
function DuplicateNotice({
  companyId,
  date,
  invalidDate,
  entry,
  excludeOrderId,
}: {
  companyId: string;
  date: string;
  invalidDate: boolean;
  entry: OrderEntry;
  excludeOrderId?: string;
}) {
  const { partyId, denier, colorId } = entry;
  const [matches, setMatches] = useState<readonly OrderDuplicateMatch[]>([]);
  useEffect(() => {
    setMatches([]);
    if (!partyId || invalidDate || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    const controller = new AbortController();
    checkDuplicateOrders(
      { companyId, partyId, date, exclude: excludeOrderId },
      controller.signal,
    )
      .then((found) => {
        if (!controller.signal.aborted) setMatches(found);
      })
      .catch(() => {
        // Only a hint: a check that could not run says nothing.
      });
    return () => controller.abort();
  }, [companyId, partyId, date, invalidDate, excludeOrderId]);
  const hits = denier.trim()
    ? findDuplicateOrderMatches({ denier, colorId }, matches)
    : [];
  if (hits.length === 0) return null;
  return (
    <ScreenNotice tone="warning">
      Possible duplicate:{" "}
      {hits
        .map(
          (match) =>
            `${match.orderNo} · ${match.denier}${match.colorName ? ` · ${match.colorName}` : ""}`,
        )
        .join(", ")}
      . You can still save.
    </ScreenNotice>
  );
}

function NewOrderForm({
  companyId,
  onBack,
  onSaved,
}: {
  companyId: string;
  onBack: () => void;
  onSaved: (order: OrderRecord) => void;
}) {
  const [date, setDate] = useState(todayIso());
  const [invalidDate, setInvalidDate] = useState(false);
  const [dateError, setDateError] = useState<string | undefined>(undefined);
  const draft = useOrderDraft(NEW_ENTRY);
  const { entry, setErrors } = draft;
  const [save, setSave] = useState<OrderCreateSaveState>({ status: "idle" });
  const formRef = useRef<HTMLFormElement>(null);
  const controller = useRef<OrderCreateSaveController | null>(null);
  const { data: numbering } = useOrderNumbering(companyId, date);
  const orderNo = numbering
    ? formatOperationNumber(
        numbering.prefix,
        numbering.nextNumber,
        numbering.suffix,
      )
    : "…";
  useEnterToNext(formRef);
  useEffect(() => () => controller.current?.dispose(), []);

  const blocked =
    save.status === "uncertain" ||
    save.status === "saving" ||
    save.status === "checking" ||
    save.status === "committed" ||
    (save.status === "rejected" &&
      (save.reason === "conflict" || save.reason === "expired"));
  usePendingSaveGuard(blocked);

  const snapshot = useMemo(() => [date, entry], [date, entry]);
  const [baseline] = useState(snapshot);
  const { requestBack, dialog } = useDiscardGuard(
    isSnapshotDirty(baseline, snapshot),
    onBack,
  );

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
    const saved = result.status === "committed" && result.orders[0];
    if (saved) onSaved(saved);
  }

  function submit() {
    if (blocked) return;
    const parsed = orderCreateInputSchema.safeParse({
      companyId,
      date,
      orders: [{ ...orderFields(entry), notes: null }],
    });
    const problems = readProblems(parsed.error?.issues ?? [], invalidDate);
    setDateError(problems.dateError);
    setErrors(problems.errors);
    if (!parsed.success || problems.messages.length > 0) {
      notifyFormErrors(problems.messages);
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    const { date: validDate, orders } = parsed.data;
    void run((instance) => instance.submit({ date: validDate, orders }));
  }

  return (
    <WorkPage
      id="order-form"
      width="form"
      title={slashTitle("New order", orderNo)}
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
              Save order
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
            <OrderFields
              draft={draft}
              date={date}
              dateError={dateError}
              onDate={(value) => {
                setDate(value);
                setDateError(undefined);
              }}
              onInvalidDate={setInvalidDate}
            />
            <DuplicateNotice
              companyId={companyId}
              date={date}
              invalidDate={invalidDate}
              entry={entry}
            />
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
  onSaved: (order: OrderRecord) => void;
  onReloaded?: (order: OrderRecord) => void;
}) {
  const notesId = useId();
  const [currentOrder, setCurrentOrder] = useState(order);
  const [date, setDate] = useState(order.date);
  const [invalidDate, setInvalidDate] = useState(false);
  const [notes, setNotes] = useState(order.notes ?? "");
  const [dateError, setDateError] = useState<string | undefined>(undefined);
  const [notesError, setNotesError] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [revisionConflict, setRevisionConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  const draft = useOrderDraft(entryFromRecord(order), currentOrder);
  const { entry, setEntry, setErrors } = draft;

  usePendingSaveGuard(busy);
  const snapshot = useMemo(() => [date, entry, notes], [date, entry, notes]);
  const [baseline, setBaseline] = useState(snapshot);
  const { requestBack, dialog } = useDiscardGuard(
    isSnapshotDirty(baseline, snapshot),
    onBack,
  );

  useEnterToNext(formRef);

  function submit() {
    if (busy || revisionConflict) return;
    const parsed = orderUpdateInputSchema.safeParse({
      date,
      revision: currentOrder.revision,
      ...orderFields(entry),
      notes,
    });
    const problems = readProblems(parsed.error?.issues ?? [], invalidDate);
    setDateError(problems.dateError);
    setNotesError(problems.notesError);
    setErrors(problems.errors);
    if (!parsed.success || problems.messages.length > 0) {
      notifyFormErrors(problems.messages);
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    setBusy(true);
    void updateOrder(companyId, order.id, parsed.data)
      .then((saved) => onSaved(saved))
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
            <OrderFields
              key={currentOrder.revision}
              draft={draft}
              date={date}
              dateError={dateError}
              onDate={(value) => {
                setDate(value);
                setDateError(undefined);
              }}
              onInvalidDate={setInvalidDate}
              savedOrder={currentOrder}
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
            <DuplicateNotice
              companyId={companyId}
              date={date}
              invalidDate={invalidDate}
              entry={entry}
              excludeOrderId={order.id}
            />
          </div>
        </fieldset>
      </form>
    </WorkPage>
  );
}
