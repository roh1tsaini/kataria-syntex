import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import {
  OrderCreateSaveController,
  type OrderCreateSaveState,
} from "@kataria-syntex/app-core/order-create-save";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { formatOperationNumber } from "@kataria-syntex/shared/challan-core";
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
import { useOrderNumbering } from "@/lib/order-numbering";
import { parseNumberField } from "@/store/draft-workspaces";
import { useMasters } from "@/store/masters";
import { DeliveryAddressField } from "@/ui/components/delivery-address-field";
import { slashTitle } from "@/ui/components/heading-text";
import { LoadingButton } from "@/ui/components/loading-button";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { UnitSuffixInput } from "@/ui/components/suffix-input";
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
import { usePartyAddress } from "@/ui/hooks/use-party-address";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { todayIso } from "@/ui/lib/date-iso";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import "@/ui/styles/job-work.css";

const FORM_ID = "order-form-fields";

type OrderEntry = {
  denier: string;
  colorId: string | null;
  cones: string;
  kg: string;
  jobWorkerId: string | null;
  date: string;
  notes: string;
};

type EntryErrors = Partial<
  Record<"partyId" | "denier" | "cones" | "kg" | "date" | "notes", string>
>;

/** Which field shows what the order rules refuse, and in which words. */
const ISSUES: Record<string, { field?: keyof EntryErrors; text: string }> = {
  partyId: { field: "partyId", text: "Choose a party." },
  denier: { field: "denier", text: "Choose a denier or quality." },
  targetCones: { field: "cones", text: "Enter a whole number of cones." },
  targetKg: { field: "kg", text: "Enter a valid rough weight above zero." },
  jobWorkerId: { text: "Choose a job worker." },
  date: { field: "date", text: "Choose a valid order date." },
  notes: { field: "notes", text: "Note is too long." },
};

/** One order being filled in, new or saved, with its choices and its errors. */
function useOrderDraft(saved: OrderRecord | null) {
  const [entry, setEntry] = useState<OrderEntry>(() => ({
    denier: saved?.denier ?? "",
    colorId: saved?.colorId ?? null,
    cones: saved?.targetCones?.toString() ?? "",
    kg: saved?.targetKg?.toString() ?? "",
    jobWorkerId: saved?.jobWorkerId ?? null,
    date: saved?.date ?? todayIso(),
    notes: saved?.notes ?? "",
  }));
  const [invalidDate, setInvalidDate] = useState(false);
  const [errors, setErrors] = useState<EntryErrors>({});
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
  const settle = (...fields: string[]) =>
    setErrors((current) =>
      Object.fromEntries(
        Object.entries(current).filter(([field]) => !fields.includes(field)),
      ),
    );
  const snapshot = [address.chosen, entry];
  const [baseline] = useState(snapshot);
  return {
    entry,
    errors,
    masters,
    address,
    invalidDate,
    setInvalidDate,
    dirty: isSnapshotDirty(baseline, snapshot),
    patch: (change: Partial<OrderEntry>) => {
      setEntry((current) => ({ ...current, ...change }));
      settle(...Object.keys(change));
    },
    chooseParty: (partyId: string | null) => {
      if (partyId === address.partyId) return;
      address.choose(partyId);
      settle("partyId");
    },
    /** The order's own fields as the server takes them. */
    fields: () => ({
      partyId: address.partyId ?? "",
      deliveryLocationId: address.addressId,
      denier: entry.denier,
      colorId: entry.colorId,
      jobWorkerId: entry.jobWorkerId,
      targetCones: parseNumberField(entry.cones),
      targetKg: parseNumberField(entry.kg),
    }),
    /** Marks what stops a save. True when something does. */
    refuse: (
      issues: readonly { path: PropertyKey[]; message: string }[] = [],
    ): boolean => {
      const found: EntryErrors = {};
      const messages: string[] = [];
      for (const { path, message } of [
        ...issues,
        ...(invalidDate ? [{ path: ["date"], message: "" }] : []),
      ]) {
        const known = ISSUES[String(path.at(-1))];
        if (known?.field) found[known.field] ??= known.text;
        messages.push(known?.text ?? message);
      }
      setErrors(found);
      return notifyFormErrors(messages);
    },
  };
}
type OrderDraft = ReturnType<typeof useOrderDraft>;

/** Open orders of the same party, day and yarn: a warning, never a block. */
function DuplicateNotice({
  companyId,
  partyId,
  date,
  invalidDate,
  denier,
  colorId,
  excludeOrderId,
}: {
  companyId: string;
  partyId: string | null;
  date: string;
  invalidDate: boolean;
  denier: string;
  colorId: string | null;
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

/** The page New order and Edit order share: who it is for, then the yarn. */
function OrderFormPage({
  draft,
  companyId,
  title,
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
  /** The order being edited, which may hold a note. */
  savedId?: string;
  busy: boolean;
  actions: ReactNode;
  notices?: ReactNode;
  footnote?: ReactNode;
  onBack: () => void;
  onSubmit: () => void;
}) {
  const { entry, errors, masters, address, patch } = draft;
  const id = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const { requestBack, dialog } = useDiscardGuard(draft.dirty, onBack);
  useEnterToNext(formRef);
  const quantity = (
    field: "cones" | "kg",
    label: string,
    inputMode: "numeric" | "decimal",
  ) => (
    <Field data-invalid={Boolean(errors[field]) || undefined}>
      <FieldLabel htmlFor={`${id}-${field}`}>{label}</FieldLabel>
      <UnitSuffixInput
        id={`${id}-${field}`}
        suffix={field}
        inputMode={inputMode}
        maxLength={24}
        value={entry[field]}
        aria-invalid={Boolean(errors[field]) || undefined}
        onChange={(value) => patch({ [field]: value })}
      />
    </Field>
  );
  return (
    <WorkPage
      id="order-form"
      width="form"
      title={title}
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
            <div className="job-field-grid order-party-fields">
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
            <div className="job-field-grid">
              <PickerField
                label="Denier / quality"
                value={entry.denier || null}
                options={masters.yarn.qualityOptions}
                placeholder="Choose denier"
                error={errors.denier}
                required
                onChange={(denier) => patch({ denier: denier ?? "" })}
              />
              <PickerField
                label="Color"
                value={entry.colorId}
                options={masters.yarn.colorOptions}
                placeholder="Choose color"
                optional
                onChange={(colorId) => patch({ colorId })}
              />
              {quantity("cones", "Cones", "numeric")}
              {quantity("kg", "Rough weight", "decimal")}
              <PickerField
                label="Job worker"
                value={entry.jobWorkerId}
                options={masters.partyOptions}
                placeholder="None"
                optional
                onChange={(jobWorkerId) => patch({ jobWorkerId })}
              />
              <DateField
                label="Order date"
                value={entry.date}
                error={errors.date}
                onInvalidChange={draft.setInvalidDate}
                required
                onChange={(date) => patch({ date })}
              />
            </div>
            {savedId && (
              <Field data-invalid={Boolean(errors.notes) || undefined}>
                <FieldLabel htmlFor={`${id}-notes`}>Note</FieldLabel>
                <Textarea
                  id={`${id}-notes`}
                  value={entry.notes}
                  maxLength={1000}
                  aria-invalid={Boolean(errors.notes) || undefined}
                  onChange={(event) => patch({ notes: event.target.value })}
                />
              </Field>
            )}
            <DuplicateNotice
              companyId={companyId}
              partyId={address.partyId}
              date={entry.date}
              invalidDate={draft.invalidDate}
              denier={entry.denier}
              colorId={entry.colorId}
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
  onSaved: (order: OrderRecord) => void;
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
  const [{ latest, reloads }, setLatest] = useState({
    latest: order,
    reloads: 0,
  });
  if (!latest) return <NewOrderForm {...props} />;
  return (
    <EditOrderForm
      // A reloaded order starts the form again from what is saved now.
      key={reloads}
      {...props}
      order={latest}
      onReloaded={(reloaded) => {
        setLatest({ latest: reloaded, reloads: reloads + 1 });
        onReloaded?.(reloaded);
      }}
    />
  );
}

function NewOrderForm({ companyId, onBack, onSaved }: FormProps) {
  const draft = useOrderDraft(null);
  const [save, setSave] = useState<OrderCreateSaveState>({ status: "idle" });
  const controller = useRef<OrderCreateSaveController | null>(null);
  const { data: numbering } = useOrderNumbering(companyId, draft.entry.date);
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
    const saved = result.status === "committed" && result.orders[0];
    if (saved) onSaved(saved);
  }

  function submit() {
    if (blocked) return;
    const parsed = orderCreateInputSchema.safeParse({
      companyId,
      date: draft.entry.date,
      orders: [{ ...draft.fields(), notes: null }],
    });
    if (draft.refuse(parsed.error?.issues) || !parsed.success) return;
    const { date, orders } = parsed.data;
    void run((instance) => instance.submit({ date, orders }));
  }

  return (
    <OrderFormPage
      draft={draft}
      companyId={companyId}
      title={slashTitle(
        "New order",
        numbering
          ? formatOperationNumber(
              numbering.prefix,
              numbering.nextNumber,
              numbering.suffix,
            )
          : "…",
      )}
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
            Save order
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
}: FormProps & {
  order: OrderRecord;
  onReloaded: (order: OrderRecord) => void;
}) {
  const draft = useOrderDraft(order);
  const [changedElsewhere, setChangedElsewhere] = useState(false);
  const [busy, setBusy] = useState(false);
  usePendingSaveGuard(busy);

  function submit() {
    if (busy || changedElsewhere) return;
    const parsed = orderUpdateInputSchema.safeParse({
      ...draft.fields(),
      date: draft.entry.date,
      notes: draft.entry.notes,
      revision: order.revision,
    });
    if (draft.refuse(parsed.error?.issues) || !parsed.success) return;
    setBusy(true);
    void updateOrder(companyId, order.id, parsed.data)
      .then(onSaved)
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
      title={slashTitle(order.orderNo, "Edit")}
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
