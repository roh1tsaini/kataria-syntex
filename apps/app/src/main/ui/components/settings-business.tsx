/** Settings of one firm: how its orders are numbered, and its challans. */
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import { Trash } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  MAX_CHALLAN_START_NUMBER,
  MAX_CHALLAN_TYPE_NAME_LENGTH,
  MAX_SERIES_PREFIX_LENGTH,
  MAX_SERIES_SUFFIX_LENGTH,
  isFixedChallan,
  type ChallanTypeSetting,
} from "@kataria-syntex/shared/challan-core";
import type { OrderNumbering } from "@kataria-syntex/shared/orders";
import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { deleteChallanType } from "@kataria-syntex/app-core/operation-registers";
import { useChallanTypes } from "@/lib/challan-types";
import { invalidateFlowQueries } from "@/lib/job-work-flow-queries";
import { saveOrderNumbering, useOrderNumbering } from "@/lib/order-numbering";
import { useMasters } from "@/store/masters";
import { useAccess } from "@/ui/hooks/use-access";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { useEnterToNext } from "@/ui/hooks/use-enter-to-next";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { rebaseDraft, useSettingsDraft } from "@/ui/hooks/use-settings-draft";
import { todayIso } from "@/ui/lib/date-iso";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import { rememberLoadedRows } from "@/ui/lib/loaded-shape";
import {
  TERMS_PLACEHOLDER,
  twinHint,
  useChallanSettings,
} from "./challan-settings-form";
import { useConfirm } from "./confirm-dialog";
import {
  NEXT_NUMBER_ERROR,
  previewNumber,
  readNextNumber,
  type NumberingDraft,
} from "./numbering-fields";
import { ScreenNotice } from "./screen-notice";
import {
  SettingsActionRow,
  SettingsAddRow,
  SettingsField,
  SettingsGroup,
  SettingsOpenRow,
  SettingsRow,
} from "./settings-group";
import {
  CHALLAN_HINT,
  CUSTOM_CHALLANS_LIST,
  ORDER_NUMBER_HINT,
  RESTART_HINT,
  RESTART_LABEL,
  SettingsPaneSkeleton,
} from "./settings-rows-skeleton";
import { toast } from "./toast";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { focusFirstInvalid } from "./ui/row-sheet";
import { Switch } from "./ui/switch";
import { Textarea } from "./ui/textarea";

/** What the open form needs at the foot of the pane. */
export type SettingsBar = {
  formId: string;
  saving: boolean;
  cancel: () => void;
};

/** How a form talks to the Settings window or page around it. */
export type SettingsFrame = {
  setBar: (bar: SettingsBar | null) => void;
  /** Asks about unsaved changes, then leaves. Null while nothing can be lost. */
  guardRef: RefObject<((leave: () => void) => void) | null>;
  /** The pane's own heading, where focus goes after a save. */
  focusHeading: () => void;
};

/**
 * Save and Cancel at the foot of the pane, and one question on every way out.
 * `setup` is a form that has not been saved yet: its buttons stand from the
 * start, and Cancel leaves it.
 */
function useSettingsForm(
  frame: SettingsFrame,
  form: { dirty: boolean; saving: boolean; reset: () => void },
  setup?: { onCancel: () => void },
) {
  const { setBar, guardRef, focusHeading } = frame;
  const { dirty, saving } = form;
  const formId = useId();
  const { confirmLeave, dialog } = useDiscardGuard(dirty, () => undefined);
  const latest = useRef({ form, setup, focusHeading });
  useLayoutEffect(() => {
    latest.current = { form, setup, focusHeading };
    guardRef.current = (leave) =>
      confirmLeave(() => {
        // The Back trap of the thrown away draft goes before the page moves.
        if (dirty) flushSync(form.reset);
        leave();
      });
  });
  useLayoutEffect(
    () => () => {
      guardRef.current = null;
    },
    [guardRef],
  );
  const shown = dirty || saving || Boolean(setup);
  useLayoutEffect(() => {
    setBar(
      shown
        ? {
            formId,
            saving,
            cancel: () => {
              const { form, setup, focusHeading } = latest.current;
              flushSync(form.reset);
              notifyFormErrors(null);
              if (setup) setup.onCancel();
              else focusHeading();
            },
          }
        : null,
    );
  }, [shown, formId, saving, setBar]);
  useLayoutEffect(() => () => setBar(null), [setBar]);
  return { formId, dialog };
}

/** A pane that could not be read. */
function PaneError({
  error,
  fallback,
  busy,
  onRetry,
}: {
  error: unknown;
  fallback: string;
  busy: boolean;
  onRetry: () => void;
}) {
  return (
    <ScreenNotice
      tone="error"
      action={
        <Button size="sm" variant="outline" disabled={busy} onClick={onRetry}>
          Try again
        </Button>
      }
    >
      {friendlyError(error, fallback)}
    </ScreenNotice>
  );
}

/** Prefix, next number, suffix, the yearly restart and how the number reads. */
function NumberingRows({
  anchor,
  value,
  nextLabel = "Next number",
  previewLabel,
  previewHint,
  error,
  onChange,
}: {
  /** Starts the ids a search hit scrolls to. */
  anchor?: string;
  value: NumberingDraft;
  nextLabel?: string;
  previewLabel: string;
  previewHint?: string;
  error?: string;
  onChange: (patch: Partial<NumberingDraft>) => void;
}) {
  const id = useId();
  const row = (name: string) => anchor && `${anchor}-${name}`;
  const restart = `${id}-restart`;
  return (
    <>
      <SettingsField id={row("prefix")} fieldId={`${id}-prefix`} label="Prefix">
        {(field) => (
          <Input
            {...field}
            value={value.prefix}
            maxLength={MAX_SERIES_PREFIX_LENGTH}
            placeholder="None"
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => onChange({ prefix: event.target.value })}
          />
        )}
      </SettingsField>
      <SettingsField
        id={row("next")}
        fieldId={`${id}-next`}
        label={nextLabel}
        required
        error={error}
      >
        {(field) => (
          <Input
            {...field}
            value={value.nextNumber}
            inputMode="numeric"
            maxLength={String(MAX_CHALLAN_START_NUMBER).length}
            autoComplete="off"
            required
            className="tabular-nums"
            onChange={(event) => onChange({ nextNumber: event.target.value })}
          />
        )}
      </SettingsField>
      <SettingsField id={row("suffix")} fieldId={`${id}-suffix`} label="Suffix">
        {(field) => (
          <Input
            {...field}
            value={value.suffix}
            maxLength={MAX_SERIES_SUFFIX_LENGTH}
            placeholder="None"
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => onChange({ suffix: event.target.value })}
          />
        )}
      </SettingsField>
      <SettingsRow
        id={row("restart")}
        label={RESTART_LABEL}
        labelId={restart}
        hint={RESTART_HINT}
        hintId={`${restart}-hint`}
      >
        <Switch
          aria-labelledby={restart}
          aria-describedby={`${restart}-hint`}
          checked={value.resetOnFinancialYear}
          onCheckedChange={(resetOnFinancialYear) =>
            onChange({ resetOnFinancialYear })
          }
        />
      </SettingsRow>
      <SettingsRow label={previewLabel} hint={previewHint}>
        <output className="settings-row-value" data-strong="">
          {previewNumber(value)}
        </output>
      </SettingsRow>
    </>
  );
}

/** How this firm numbers its orders. */
export function OrdersPane({
  companyId,
  frame,
}: {
  companyId: string;
  frame: SettingsFrame;
}) {
  const query = useOrderNumbering(companyId, todayIso());
  if (query.data)
    return (
      <OrderNumberingForm
        companyId={companyId}
        numbering={query.data}
        reread={async () => (await query.refetch({ throwOnError: true })).data}
        frame={frame}
      />
    );
  if (query.isPending) return <SettingsPaneSkeleton pane="orders" />;
  return (
    <PaneError
      error={query.error}
      fallback="Could not load the order settings."
      busy={query.isFetching}
      onRetry={() => void query.refetch()}
    />
  );
}

const numberingDraftOf = (numbering: OrderNumbering): NumberingDraft => ({
  prefix: numbering.prefix,
  suffix: numbering.suffix,
  nextNumber: String(numbering.nextNumber),
  resetOnFinancialYear: numbering.resetOnFinancialYear,
});

function OrderNumberingForm({
  companyId,
  numbering,
  reread,
  frame,
}: {
  companyId: string;
  numbering: OrderNumbering;
  /** The numbering as it is saved now. */
  reread: () => Promise<OrderNumbering | undefined>;
  frame: SettingsFrame;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const { initial, draft, dirty, change, reset, settle } =
    useSettingsDraft<NumberingDraft>(numberingDraftOf(numbering), saving);
  usePendingSaveGuard(saving);
  useEnterToNext(formRef);
  const { formId, dialog } = useSettingsForm(frame, {
    dirty,
    saving,
    reset: () => {
      reset();
      setError(undefined);
    },
  });
  const refuse = (message: string) => {
    // The fields open again and the refused one is marked before it is focused.
    flushSync(() => {
      setSaving(false);
      setError(message);
    });
    focusFirstInvalid(formRef.current);
  };

  const submit = async () => {
    if (saving || !dirty) return;
    const next = readNextNumber(draft.nextNumber);
    if (!next) {
      refuse(NEXT_NUMBER_ERROR);
      return;
    }
    notifyFormErrors(null);
    setSaving(true);
    try {
      const latest = await reread();
      const values = latest
        ? rebaseDraft(initial, draft, numberingDraftOf(latest))
        : draft;
      const saved = await saveOrderNumbering({
        companyId,
        prefix: values.prefix.trim(),
        suffix: values.suffix.trim(),
        resetOnFinancialYear: values.resetOnFinancialYear,
        ...(draft.nextNumber !== initial.nextNumber
          ? { nextNumber: next }
          : {}),
      });
      await queryClient.invalidateQueries({ queryKey: ["orders"] });
      flushSync(() => {
        settle();
        setSaving(false);
      });
      toast.success(`Next order is ${saved.nextOrderNo}`);
      frame.focusHeading();
    } catch (cause) {
      setSaving(false);
      const message = friendlyError(
        cause,
        "Could not save the order settings.",
      );
      if (cause instanceof ApiError && cause.code === "order_number_used")
        refuse(message);
      else notifyFormErrors(message);
    }
  };

  return (
    <form
      ref={formRef}
      id={formId}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {dialog}
      <fieldset disabled={saving} className="min-w-0">
        <SettingsGroup hint={ORDER_NUMBER_HINT}>
          <NumberingRows
            anchor="setting-order"
            value={draft}
            previewLabel="Next order"
            error={error}
            onChange={(patch) => {
              change(patch);
              if ("nextNumber" in patch || "prefix" in patch)
                setError(undefined);
            }}
          />
        </SettingsGroup>
      </fieldset>
    </form>
  );
}

/** This firm's challans, or the settings of the one that is open. */
export function ChallansPane({
  companyId,
  challan,
  frame,
  onOpen,
  onClose,
}: {
  companyId: string;
  /** A challan's id, `new` for one being added, null for the list. */
  challan: string | null;
  frame: SettingsFrame;
  onOpen: (challan: string) => void;
  /** Back to the list, with nothing left to lose. */
  onClose: () => void;
}) {
  const query = useChallanTypes(companyId, todayIso());
  const { edit, view } = useAccess("challans");
  const types = query.data?.types;
  // A deleted one leaves the list at once; its own pane stays until it closes.
  const [deleted, setDeleted] = useState<string | null>(null);
  const held = types?.filter((type) => type.challanType === "custom").length;
  useEffect(() => {
    // The waiting list is remembered for the firm in use only.
    if (
      held !== undefined &&
      companyId === useMasters.getState().activeCompanyId
    )
      rememberLoadedRows(CUSTOM_CHALLANS_LIST, held);
  }, [held, companyId]);

  if (!types)
    return query.isError ? (
      <PaneError
        error={query.error}
        fallback="Could not load the challan settings."
        busy={query.isFetching}
        onRetry={() => void query.refetch()}
      />
    ) : (
      <SettingsPaneSkeleton pane="challans" challan={challan} />
    );

  if (challan) {
    const type = types.find((row) => row.id === challan) ?? null;
    if (!type && !(challan === "new" && edit))
      return <ScreenNotice>This challan is not here any more.</ScreenNotice>;
    return edit ? (
      <ChallanSettingsPane
        key={challan}
        companyId={companyId}
        type={type}
        frame={frame}
        onClose={onClose}
        onDeleted={() => {
          setDeleted(challan);
          onClose();
        }}
      />
    ) : (
      type && <ChallanSettingsView type={type} />
    );
  }

  const row = (type: ChallanTypeSetting) => (
    <SettingsOpenRow
      key={type.id}
      id={`setting-challan-${type.id}`}
      label={type.name}
      hint={
        type.ready ? (
          <>
            Next <span className="settings-number">{type.nextChallanNo}</span>
          </>
        ) : (
          "Not set up yet"
        )
      }
      action={type.ready ? undefined : "Set up"}
      onOpen={type.ready || edit ? () => onOpen(type.id) : undefined}
    />
  );
  const custom = types.filter(
    (type) => type.challanType === "custom" && type.id !== deleted,
  );
  return (
    <div className="settings-stack">
      <SettingsGroup id="setting-challan-fixed" title="Standard challans">
        {types.filter((type) => type.challanType !== "custom").map(row)}
      </SettingsGroup>
      {view && (custom.length > 0 || edit) && (
        <SettingsGroup id="setting-challan-custom" title="Custom challans">
          {custom.map(row)}
          {edit && (
            <SettingsAddRow
              id="setting-challan-new"
              label="Add custom challan"
              onAdd={() => onOpen("new")}
            />
          )}
        </SettingsGroup>
      )}
    </div>
  );
}

/** The open challan's name, which leads its pane and takes the focus. */
function PaneTitle({ children }: { children: ReactNode }) {
  return (
    <h2 className="settings-pane-title" tabIndex={-1} data-settings-heading>
      {children}
    </h2>
  );
}

/** One challan's settings for someone who may only look. */
function ChallanSettingsView({ type }: { type: ChallanTypeSetting }) {
  const value = (text: string) => (
    <span className="settings-row-value">{text || "None"}</span>
  );
  return (
    <div className="settings-stack">
      <PaneTitle>{type.name}</PaneTitle>
      <SettingsGroup>
        <SettingsRow label="Prefix">{value(type.prefix)}</SettingsRow>
        <SettingsRow label="Next number">
          {value(String(type.nextNumber))}
        </SettingsRow>
        <SettingsRow label="Suffix">{value(type.suffix)}</SettingsRow>
        <SettingsRow label={RESTART_LABEL} hint={RESTART_HINT}>
          {value(type.resetOnFinancialYear ? "On" : "Off")}
        </SettingsRow>
        <SettingsRow label="Prints as">
          <span className="settings-row-value" data-strong="">
            {type.nextChallanNo}
          </span>
        </SettingsRow>
        <SettingsRow label="Terms">
          {type.terms ? (
            <span className="settings-row-value" data-block="">
              {type.terms}
            </span>
          ) : (
            value("")
          )}
        </SettingsRow>
      </SettingsGroup>
    </div>
  );
}

/** Sets a fixed challan up, adds a custom one, or changes either. */
function ChallanSettingsPane({
  companyId,
  type,
  frame,
  onClose,
  onDeleted,
}: {
  companyId: string;
  type: ChallanTypeSetting | null;
  frame: SettingsFrame;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const id = useId();
  const access = useAccess("challans");
  const custom = !type || !isFixedChallan(type.id);
  const form = useChallanSettings({
    companyId,
    type,
    fieldErrors: true,
    onSaved: (name) => {
      if (name) toast.success(type ? `${name} saved` : `${name} added`);
      if (form.first) onClose();
      else frame.focusHeading();
    },
  });
  const { formRef, draft, errors, set, twin, first, saving, submit } = form;
  const { formId, dialog } = useSettingsForm(
    frame,
    form,
    first ? { onCancel: onClose } : undefined,
  );
  const { confirm, dialog: deleteDialog } = useConfirm();
  const remove = (target: ChallanTypeSetting) => {
    void confirm({
      title: `Delete ${target.name}?`,
      description:
        "Challans already made keep their name and number, but print without these terms. This cannot be undone.",
      confirmLabel: "Delete",
      destructive: true,
      onConfirm: async () => {
        try {
          await deleteChallanType(companyId, target.id);
        } catch (error) {
          toast.error("Could not delete the challan", {
            description: friendlyError(error),
          });
          throw error;
        }
      },
    }).then((deleted) => {
      if (!deleted) return;
      flushSync(form.reset);
      onDeleted();
      toast.success(`${target.name} deleted`);
      void invalidateFlowQueries(companyId);
    });
  };

  return (
    <div className="settings-stack">
      {dialog}
      {deleteDialog}
      <PaneTitle>{type ? type.name : "Add custom challan"}</PaneTitle>
      <form
        ref={formRef}
        id={formId}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (first || form.dirty) void submit();
        }}
      >
        <fieldset disabled={saving} className="min-w-0">
          <SettingsGroup hint={first ? undefined : CHALLAN_HINT}>
            {custom && (
              <SettingsField
                fieldId={`${id}-name`}
                label="Name"
                required
                error={errors.name}
              >
                {(field) => (
                  <Input
                    {...field}
                    value={draft.name}
                    maxLength={MAX_CHALLAN_TYPE_NAME_LENGTH}
                    placeholder="Printed at the top"
                    autoComplete="off"
                    required
                    onChange={(event) => set({ name: event.target.value })}
                  />
                )}
              </SettingsField>
            )}
            <NumberingRows
              value={draft}
              nextLabel={first ? "Start from" : undefined}
              previewLabel={first ? "First number" : "Prints as"}
              previewHint={twin && twinHint(twin.name)}
              error={errors.nextNumber}
              onChange={set}
            />
            <SettingsField fieldId={`${id}-terms`} label="Terms" wide>
              {(field) => (
                <Textarea
                  {...field}
                  value={draft.terms}
                  rows={4}
                  maxLength={4000}
                  placeholder={TERMS_PLACEHOLDER}
                  onChange={(event) => set({ terms: event.target.value })}
                />
              )}
            </SettingsField>
          </SettingsGroup>
        </fieldset>
      </form>
      {type && custom && access.remove && (
        <SettingsGroup>
          <SettingsActionRow
            icon={<Trash />}
            label="Delete custom challan"
            destructive
            busy={saving}
            onClick={() => remove(type)}
          />
        </SettingsGroup>
      )}
    </div>
  );
}
