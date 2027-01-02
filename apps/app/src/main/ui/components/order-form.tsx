import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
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
  isSameYarn,
  MAX_ORDERS_PER_SAVE,
} from "@kataria-syntex/shared/orders-core";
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
import { nextOrderNumbers, useOrderNumbering } from "@/lib/order-numbering";
import { parseNumberField } from "@/store/draft-workspaces";
import { useMasters } from "@/store/masters";
import { DeliveryAddressField } from "@/ui/components/delivery-address-field";
import { LoadingButton } from "@/ui/components/loading-button";
import {
  blankOrderRow,
  isBlankOrderRow,
  OrderRows,
  type OrderRowDraft,
  type OrderRowErrors,
} from "@/ui/components/order-rows";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { toast } from "@/ui/components/toast";
import { Button } from "@/ui/components/ui/button";
import { DateField } from "@/ui/components/ui/date-field";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { PickerField } from "@/ui/components/ui/picker";
import { focusFirstInvalid } from "@/ui/components/ui/row-sheet";
import { Textarea } from "@/ui/components/ui/textarea";
import { WorkPage } from "@/ui/components/work-page";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { useEnterToNext } from "@/ui/hooks/use-enter-to-next";
import { useEntryMasters } from "@/ui/hooks/use-entry-masters";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useOpenedRecord } from "@/ui/hooks/use-opened-record";
import { usePartyAddress } from "@/ui/hooks/use-party-address";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { todayIso } from "@/ui/lib/date-iso";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import "@/ui/styles/job-work.css";

const FORM_ID = "order-form-fields";

type OrderHead = { date: string; notes: string };
type HeadErrors = Partial<Record<"partyId" | keyof OrderHead, string>>;

/** Which field shows what the order rules refuse, and in which words. */
const HEAD_ISSUES: Record<string, { field: keyof HeadErrors; text: string }> = {
  partyId: { field: "partyId", text: "Choose a party." },
  date: { field: "date", text: "Choose a valid order date." },
  notes: { field: "notes", text: "Note is too long." },
};
const ROW_ISSUES: Record<
  string,
  { field?: keyof OrderRowErrors; text: string }
> = {
  denier: { field: "denier", text: "Choose a denier." },
  targetCones: { field: "cones", text: "Enter a whole number of cones." },
  targetKg: { field: "kg", text: "Enter a valid rough weight above zero." },
  jobWorkerId: { text: "Choose a job worker." },
};

const REMOVED_ROW_TOAST = "order-row-removed";

function savedRow(order: OrderRecord): OrderRowDraft {
  return {
    key: order.id,
    denier: order.denier,
    colorId: order.colorId,
    cones: order.targetCones?.toString() ?? "",
    kg: order.targetKg?.toString() ?? "",
    jobWorkerId: order.jobWorkerId,
    copiedWorkerId: null,
  };
}

/** The orders being filled in, new or saved, with their choices and errors. */
function useOrderDraft(saved: OrderRecord | null) {
  const [head, setHead] = useState<OrderHead>(() => ({
    date: saved?.date ?? todayIso(),
    notes: saved?.notes ?? "",
  }));
  const [rows, setRows] = useState<readonly OrderRowDraft[]>(() => [
    saved ? savedRow(saved) : blankOrderRow(),
  ]);
  const [invalidDate, setInvalidDate] = useState(false);
  const [errors, setErrors] = useState<HeadErrors>({});
  const [rowErrors, setRowErrors] = useState<Record<string, OrderRowErrors>>(
    {},
  );
  const masters = useEntryMasters({
    parties: saved
      ? [
          { id: saved.partyId, name: saved.partyName || "Unknown party" },
          { id: saved.jobWorkerId ?? "", name: saved.jobWorkerName ?? "" },
        ]
      : [],
    colors: [{ id: saved?.colorId ?? "", name: saved?.colorName ?? "" }],
  });
  const [savedAddress] = useState(
    () =>
      saved && {
        partyId: saved.partyId,
        addressId: saved.deliveryLocationId,
        address: saved.deliveryLocationAddress ?? "",
      },
  );
  const address = usePartyAddress(
    masters.partyRecords,
    masters.partiesReady,
    savedAddress,
  );
  // An empty row is never saved. When all are empty, the first says so.
  const filled = rows.filter((row) => !isBlankOrderRow(row));
  const toSave = filled.length ? filled : rows.slice(0, 1);

  const rowsRef = useRef<HTMLDivElement>(null);
  /** The row whose denier takes the caret once it is on screen. */
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    if (!focusNext.current) return;
    rowsRef.current
      ?.querySelector<HTMLElement>(
        `[data-order-row="${CSS.escape(focusNext.current)}"] [role="combobox"]`,
      )
      ?.focus();
    focusNext.current = null;
  }, [rows]);

  const patchRow = useCallback(
    (key: string, change: Partial<OrderRowDraft>) => {
      setRows((current) =>
        current.map((row) => (row.key === key ? { ...row, ...change } : row)),
      );
      setRowErrors((current) =>
        current[key]
          ? { ...current, [key]: without(current[key], Object.keys(change)) }
          : current,
      );
    },
    [],
  );
  const addRow = useCallback(() => {
    const key = randomId();
    focusNext.current = key;
    setRows((current) => [
      ...current,
      { ...blankOrderRow(current.at(-1)?.jobWorkerId), key },
    ]);
  }, []);
  const removeRow = (key: string) => {
    const index = rows.findIndex((row) => row.key === key);
    const row = rows[index];
    if (!row || rows.length === 1) return;
    setRows(rows.filter((other) => other.key !== key));
    if (isBlankOrderRow(row)) return;
    toast.success(`Row ${String(index + 1)} removed`, {
      id: REMOVED_ROW_TOAST,
      action: {
        label: "Undo",
        onClick: () =>
          setRows((current) =>
            current.length < MAX_ORDERS_PER_SAVE
              ? [...current.slice(0, index), row, ...current.slice(index)]
              : current,
          ),
      },
    });
  };
  const removeLatest = useRef(removeRow);
  useLayoutEffect(() => {
    removeLatest.current = removeRow;
  });
  // Undo belongs to this form, so it goes away with it.
  useEffect(() => () => toast.dismiss(REMOVED_ROW_TOAST), []);

  const snapshot = [
    address.chosen,
    head,
    filled.map(({ key: _key, copiedWorkerId: _copied, ...typed }) => typed),
  ];
  const [baseline] = useState(snapshot);
  return {
    head,
    rows,
    toSave,
    errors,
    rowErrors,
    rowsRef,
    masters,
    address,
    invalidDate,
    setInvalidDate,
    dirty: isSnapshotDirty(baseline, snapshot),
    patchHead: (change: Partial<OrderHead>) => {
      setHead((current) => ({ ...current, ...change }));
      setErrors((current) => without(current, Object.keys(change)));
    },
    patchRow,
    addRow,
    removeRow: useCallback((key: string) => removeLatest.current(key), []),
    chooseParty: (partyId: string | null) => {
      if (partyId === address.partyId) return;
      address.choose(partyId);
      setErrors((current) => without(current, ["partyId"]));
    },
    /** One order as the server takes it. */
    fields: (row: OrderRowDraft) => ({
      partyId: address.partyId ?? "",
      deliveryLocationId: address.addressId,
      denier: row.denier,
      colorId: row.colorId,
      jobWorkerId: row.jobWorkerId,
      targetCones: parseNumberField(row.cones),
      targetKg: parseNumberField(row.kg),
    }),
    /** Marks what stops a save. True when something does. */
    refuse: (
      issues: readonly { path: PropertyKey[]; message: string }[] = [],
    ): boolean => {
      const found: HeadErrors = {};
      const inRows: Record<string, OrderRowErrors> = {};
      const messages: string[] = [];
      for (const { path, message } of [
        ...issues,
        ...(invalidDate ? [{ path: ["date"], message: "" }] : []),
      ]) {
        const field = String(path.at(-1));
        const ofHead = HEAD_ISSUES[field];
        if (ofHead) {
          found[ofHead.field] ??= ofHead.text;
          messages.push(ofHead.text);
          continue;
        }
        const known = ROW_ISSUES[field];
        const at = path.find((part) => typeof part === "number") ?? 0;
        const row = toSave[at];
        if (row && known?.field)
          (inRows[row.key] ??= {})[known.field] ??= known.text;
        const text = known?.text ?? message;
        messages.push(
          row && rows.length > 1
            ? `Row ${String(rows.indexOf(row) + 1)}: ${text}`
            : text,
        );
      }
      setErrors(found);
      setRowErrors(inRows);
      return notifyFormErrors(messages);
    },
  };
}
type OrderDraft = ReturnType<typeof useOrderDraft>;

/** An object without the fields that were just changed. */
function without<T extends object>(
  errors: T,
  fields: readonly string[],
): Partial<T> {
  return Object.fromEntries(
    Object.entries(errors).filter(([field]) => !fields.includes(field)),
  ) as Partial<T>;
}

/** Open orders of the same party, day and yarn, and the same yarn twice in
 *  this form: a warning, never a block. */
function DuplicateNotice({
  companyId,
  partyId,
  date,
  invalidDate,
  rows,
  excludeOrderId,
}: {
  companyId: string;
  partyId: string | null;
  date: string;
  invalidDate: boolean;
  rows: readonly OrderRowDraft[];
  excludeOrderId?: string;
}) {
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
  const notes = rows.flatMap((row, index) => {
    if (!row.denier) return [];
    const own = rows.length > 1 ? `Row ${String(index + 1)}: ` : "";
    const hits = findDuplicateOrderMatches(row, matches).map(
      (match) =>
        `${match.orderNo} · ${match.denier}${match.colorName ? ` · ${match.colorName}` : ""}`,
    );
    const twin = rows.findIndex((other) => isSameYarn(other, row));
    return [
      ...(hits.length
        ? [
            `${own}${own ? "possible" : "Possible"} duplicate: ${hits.join(", ")}.`,
          ]
        : []),
      ...(twin < index ? [`${own}same yarn as row ${String(twin + 1)}.`] : []),
    ];
  });
  if (notes.length === 0) return null;
  return (
    <ScreenNotice tone="warning">
      {notes.map((note, index) => (
        <p key={note}>
          {note}
          {index === notes.length - 1 && " You can still save."}
        </p>
      ))}
    </ScreenNotice>
  );
}

/** The page New order and Edit order share: date and party, then the orders. */
function OrderFormPage({
  draft,
  companyId,
  title,
  number,
  name,
  savedId,
  busy,
  actions,
  notices,
  footnote,
  onBack,
  onSubmit,
}: {
  draft: OrderDraft;
  companyId: string;
  title: string;
  /** The next number, or the first and last of several. */
  number?: string;
  name?: string;
  /** The order being edited: one row, and a note. */
  savedId?: string;
  busy: boolean;
  actions: ReactNode;
  notices?: ReactNode;
  footnote?: ReactNode;
  onBack: () => void;
  onSubmit: () => void;
}) {
  const { head, rows, errors, masters, address, patchHead, addRow } = draft;
  const notesId = useId();
  const phone = useFormFactor();
  const formRef = useRef<HTMLFormElement>(null);
  const { requestBack, dialog } = useDiscardGuard(draft.dirty, onBack);
  useEnterToNext(formRef, () => {
    if (savedId || busy || rows.length >= MAX_ORDERS_PER_SAVE) return false;
    addRow();
    return true;
  });
  return (
    <WorkPage
      id="order-form"
      width="form"
      title={title}
      number={number ? { text: number } : undefined}
      name={name}
      onBack={() => {
        if (!busy) requestBack();
      }}
      backDisabled={busy}
      actions={actions}
    >
      {dialog}
      <form
        ref={formRef}
        id={FORM_ID}
        className="work-page-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
          requestAnimationFrame(() => focusFirstInvalid(formRef.current));
        }}
      >
        <fieldset disabled={busy} className="min-w-0">
          <div className="work-page-form">
            {notices}
            <div className="form-head receipt-details-grid order-header-grid">
              <DateField
                label="Order date"
                value={head.date}
                error={errors.date}
                onInvalidChange={draft.setInvalidDate}
                required
                onChange={(date) => patchHead({ date })}
              />
              <div className="party-address-pair">
                <PickerField
                  label="Party"
                  value={address.partyId}
                  options={masters.partyOptions}
                  placeholder="Choose party"
                  error={errors.partyId}
                  required
                  onChange={draft.chooseParty}
                />
                <DeliveryAddressField
                  partyId={address.partyId}
                  locations={address.locations}
                  value={address.addressId}
                  loading={masters.partiesPending}
                  onChange={address.setAddressId}
                />
              </div>
            </div>
            <div className="job-section">
              <h2 className="section-title">Orders</h2>
              <OrderRows
                rows={rows}
                errors={draft.rowErrors}
                phone={phone}
                yarn={masters.yarn}
                workers={masters.partyOptions}
                rootRef={draft.rowsRef}
                onPatch={draft.patchRow}
                onRemove={draft.removeRow}
                onAdd={savedId ? undefined : addRow}
              />
            </div>
            {savedId && (
              <Field data-invalid={Boolean(errors.notes) || undefined}>
                <FieldLabel htmlFor={notesId}>Note</FieldLabel>
                <Textarea
                  id={notesId}
                  value={head.notes}
                  maxLength={1000}
                  aria-invalid={Boolean(errors.notes) || undefined}
                  onChange={(event) => patchHead({ notes: event.target.value })}
                />
              </Field>
            )}
            <DuplicateNotice
              companyId={companyId}
              partyId={address.partyId}
              date={head.date}
              invalidDate={draft.invalidDate}
              rows={rows}
              excludeOrderId={savedId}
            />
          </div>
        </fieldset>
      </form>
      {footnote}
    </WorkPage>
  );
}

type FormProps = {
  companyId: string;
  onBack: () => void;
  /** Every order the save made, in row order. */
  onSaved: (orders: readonly OrderRecord[]) => void;
};

/** New order, or Edit order when there is one. */
export function OrderForm({
  order,
  onReloaded,
  ...props
}: FormProps & {
  order: OrderRecord | null;
  onReloaded?: (order: OrderRecord) => void;
}) {
  const { opened, setTouched } = useOpenedRecord(order);
  const [reloads, setReloads] = useState(0);
  if (!opened) return <NewOrderForm {...props} />;
  return (
    <EditOrderForm
      key={`${opened.revision}:${reloads}`}
      {...props}
      order={opened}
      onTouched={setTouched}
      onReloaded={(reloaded) => {
        // What was typed is given up, so the form starts from the newer one.
        setTouched(false);
        setReloads((count) => count + 1);
        onReloaded?.(reloaded);
      }}
    />
  );
}

function NewOrderForm({ companyId, onBack, onSaved }: FormProps) {
  const draft = useOrderDraft(null);
  const [save, setSave] = useState<OrderCreateSaveState>({ status: "idle" });
  const controller = useRef<OrderCreateSaveController | null>(null);
  const { data: numbering } = useOrderNumbering(companyId, draft.head.date);
  useEffect(() => () => controller.current?.dispose(), []);

  const running =
    save.status === "saving" ||
    save.status === "checking" ||
    save.status === "committed";
  const unsettled =
    save.status === "uncertain" ||
    (save.status === "rejected" &&
      (save.reason === "conflict" || save.reason === "expired"));
  const blocked = running || unsettled;
  const retryBlocked =
    save.status === "rejected" ||
    (save.status === "uncertain" && Boolean(save.retryBlocked));
  usePendingSaveGuard(blocked);

  async function run(
    action: (value: OrderCreateSaveController) => Promise<OrderCreateSaveState>,
  ) {
    const instance = (controller.current ??= new OrderCreateSaveController({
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
    }));
    const promise = action(instance);
    setSave(instance.getState());
    const result = await promise;
    if (controller.current !== instance) return;
    setSave(result);
    if (result.status === "committed") onSaved(result.orders);
  }

  function submit() {
    if (blocked) return;
    const parsed = orderCreateInputSchema.safeParse({
      companyId,
      date: draft.head.date,
      orders: draft.toSave.map((row) => ({
        ...draft.fields(row),
        notes: null,
      })),
    });
    if (draft.refuse(parsed.error?.issues) || !parsed.success) return;
    const { date, orders } = parsed.data;
    // A row cannot come back into a save that is on its way.
    toast.dismiss(REMOVED_ROW_TOAST);
    void run((instance) => instance.submit({ date, orders }));
  }

  return (
    <OrderFormPage
      draft={draft}
      companyId={companyId}
      title="New order"
      number={
        numbering ? nextOrderNumbers(numbering, draft.toSave.length) : "…"
      }
      busy={blocked}
      onBack={onBack}
      onSubmit={submit}
      actions={
        unsettled ? (
          <>
            <Button
              variant="outline"
              onClick={() => void run((instance) => instance.checkStatus())}
            >
              Check save status
            </Button>
            <Button
              variant="outline"
              disabled={retryBlocked}
              onClick={() => void run((instance) => instance.retryOriginal())}
            >
              Retry original save
            </Button>
          </>
        ) : (
          <LoadingButton
            type="submit"
            form={FORM_ID}
            loading={running}
            disabled={running}
          >
            {draft.toSave.length > 1 ? "Save orders" : "Save order"}
          </LoadingButton>
        )
      }
      notices={
        (save.status === "uncertain" || save.status === "rejected") && (
          <ScreenNotice tone="error">{save.error.message}</ScreenNotice>
        )
      }
      footnote={
        retryBlocked && (
          <p className="text-(length:--text-meta) text-muted-foreground">
            The original save can no longer be retried. Use Check save status to
            see whether it was saved.
          </p>
        )
      }
    />
  );
}

function EditOrderForm({
  companyId,
  order,
  onBack,
  onSaved,
  onReloaded,
  onTouched,
}: FormProps & {
  order: OrderRecord;
  onTouched: (touched: boolean) => void;
  onReloaded: (order: OrderRecord) => void;
}) {
  const draft = useOrderDraft(order);
  const [changedElsewhere, setChangedElsewhere] = useState(false);
  const [busy, setBusy] = useState(false);
  usePendingSaveGuard(busy);
  const touched = draft.dirty || busy;
  useEffect(() => onTouched(touched), [onTouched, touched]);

  function submit() {
    if (busy || changedElsewhere) return;
    const parsed = orderUpdateInputSchema.safeParse({
      ...draft.fields(draft.rows[0]),
      date: draft.head.date,
      notes: draft.head.notes,
      revision: order.revision,
    });
    if (draft.refuse(parsed.error?.issues) || !parsed.success) return;
    setBusy(true);
    void updateOrder(companyId, order.id, parsed.data)
      .then((saved) => onSaved([saved]))
      .catch((cause: unknown) => {
        if (
          cause instanceof ApiError &&
          cause.code === "order_revision_conflict"
        )
          setChangedElsewhere(true);
        else notifyFormErrors(friendlyError(cause));
      })
      .finally(() => setBusy(false));
  }
  function reload() {
    setBusy(true);
    void fetchOrder(companyId, order.id)
      .then(onReloaded)
      .catch((cause: unknown) => notifyFormErrors(friendlyError(cause)))
      .finally(() => setBusy(false));
  }

  return (
    <OrderFormPage
      draft={draft}
      companyId={companyId}
      title={`Edit ${order.orderNo}`}
      name={order.orderNo}
      savedId={order.id}
      busy={busy}
      onBack={onBack}
      onSubmit={submit}
      actions={
        <LoadingButton
          type="submit"
          form={FORM_ID}
          loading={busy}
          disabled={changedElsewhere}
        >
          Save changes
        </LoadingButton>
      }
      notices={
        changedElsewhere && (
          <ScreenNotice
            tone="error"
            action={
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={reload}
              >
                Reload order
              </Button>
            }
          >
            This order changed elsewhere. Reload it before saving again. Your
            unsaved changes will be replaced.
          </ScreenNotice>
        )
      }
    />
  );
}
