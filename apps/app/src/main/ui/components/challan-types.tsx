import { useEffect, useId, useMemo, useRef, useState } from "react";
import { PencilLine, Plus, ReceiptText, Trash } from "lucide-react";
import {
  CHALLAN_TYPES,
  CHALLAN_TYPE_LABELS,
  MAX_CHALLAN_START_NUMBER,
  MAX_CHALLAN_TYPE_NAME_LENGTH,
  MAX_SERIES_PREFIX_LENGTH,
  MAX_SERIES_SUFFIX_LENGTH,
  formatOperationNumber,
  type ChallanType,
  type ChallanTypeSetting,
} from "@kataria-syntex/shared/challan-core";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import {
  deleteChallanType,
  saveChallanType,
} from "@kataria-syntex/app-core/operation-registers";
import { useChallanTypes } from "@/lib/challan-types";
import { invalidateOperations } from "@/lib/operation-queries";
import { useAccess } from "@/ui/hooks/use-access";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
import { rememberLoadedRows } from "@/ui/lib/loaded-shape";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import { useConfirm } from "./confirm-dialog";
import { LoadingButton } from "./loading-button";
import { RegisterActions, RegisterCard } from "./register-card";
import { ScreenNotice } from "./screen-notice";
import { toast } from "./toast";
import { Button } from "./ui/button";
import { Radio } from "./ui/checkbox";
import { todayIso } from "./ui/date-field";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "./ui/empty";
import { Field, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";
import { focusFirstInvalid } from "./ui/row-sheet";
import { Switch } from "./ui/switch";
import { Textarea } from "./ui/textarea";
import {
  CHALLAN_TYPES_LIST,
  ChallanTypeFormSkeleton,
  ChallanTypeRowsSkeleton,
} from "./work-layer-skeleton";
import { WorkPage } from "./work-page";
import "@/ui/styles/masters.css";
import "./settings-group.css";
import "./challan-types.css";

const PURPOSE_HINTS: Readonly<Record<ChallanType, string>> = {
  job_work: "Sends yarn to a job worker and tracks what comes back.",
  delivery: "Sends yarn to a party and updates their orders.",
  custom: "Prints a challan. Orders and job work stay as they are.",
};

/** The firm's challan types. Tapping one opens its form. */
export function ChallanTypesPage({
  companyId,
  onBack,
  onAdd,
  onOpen,
}: {
  companyId: string;
  onBack: () => void;
  onAdd: () => void;
  onOpen: (id: string) => void;
}) {
  const query = useChallanTypes(companyId, todayIso());
  const access = useAccess("challans");
  const { confirm, dialog } = useConfirm();
  const types = query.data?.types ?? [];
  const held = query.data?.types.length;
  useEffect(() => {
    if (held !== undefined) rememberLoadedRows(CHALLAN_TYPES_LIST, held);
  }, [held]);

  const remove = (type: ChallanTypeSetting) => {
    void confirm({
      title: `Delete ${type.name}?`,
      description:
        "Challans already made keep their name and number, but print without this type's terms. This cannot be undone.",
      confirmLabel: "Delete",
      destructive: true,
      onConfirm: async () => {
        try {
          await deleteChallanType(companyId, type.id);
          await invalidateOperations(companyId);
          toast.success(`${type.name} deleted`);
        } catch (error) {
          toast.error("Could not delete the challan type", {
            description: friendlyError(error),
          });
          throw error;
        }
      },
    });
  };

  return (
    <WorkPage
      id="challan-types"
      width="compact"
      title="Challan types"
      onBack={onBack}
      actions={
        <Button onClick={onAdd}>
          <Plus aria-hidden />
          Add type
        </Button>
      }
    >
      {dialog}
      {query.isError && !query.data ? (
        <ScreenNotice
          tone="error"
          action={
            <Button
              size="sm"
              variant="outline"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              Try again
            </Button>
          }
        >
          {friendlyError(query.error, "Could not load challan types.")}
        </ScreenNotice>
      ) : !query.data ? (
        <ChallanTypeRowsSkeleton />
      ) : types.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ReceiptText aria-hidden />
            </EmptyMedia>
            <EmptyTitle>No challan types yet</EmptyTitle>
            <EmptyDescription>
              Add one for each kind of challan you give out.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <RegisterCard>
          <ul className="draft-list" aria-label="Challan types">
            {types.map((type) => (
              <li key={type.id} className="draft-row">
                <div className="register-record draft-row-text">
                  <button
                    type="button"
                    className="record-link draft-row-title text-left"
                    onClick={() => onOpen(type.id)}
                  >
                    {type.name}
                  </button>
                  <p className="register-record-secondary">
                    {CHALLAN_TYPE_LABELS[type.challanType]}
                    {type.resetOnFinancialYear && " · Restarts every 1 April"}
                  </p>
                </div>
                <div className="challan-type-next">
                  <span className="challan-type-next-label">Next number</span>
                  <span className="challan-type-next-value">
                    {type.nextChallanNo}
                  </span>
                </div>
                <RegisterActions
                  record={type.name}
                  actions={[
                    {
                      label: "Edit",
                      name: `Edit ${type.name}`,
                      icon: PencilLine,
                      onSelect: () => onOpen(type.id),
                    },
                    ...(access.remove
                      ? [
                          {
                            label: "Delete",
                            name: `Delete ${type.name}`,
                            icon: Trash,
                            destructive: true,
                            onSelect: () => remove(type),
                          },
                        ]
                      : []),
                  ]}
                />
              </li>
            ))}
          </ul>
        </RegisterCard>
      )}
    </WorkPage>
  );
}

/** Opens one saved type once the list has loaded. */
export function EditChallanTypePage({
  companyId,
  id,
  onBack,
  onSaved,
}: {
  companyId: string;
  id: string;
  onBack: () => void;
  onSaved: () => void;
}) {
  const query = useChallanTypes(companyId, todayIso());
  const type = query.data?.types.find((row) => row.id === id);
  if (type)
    return (
      <ChallanTypeForm
        companyId={companyId}
        type={type}
        onBack={onBack}
        onSaved={onSaved}
      />
    );
  if (query.isPending)
    return <ChallanTypeFormSkeleton editing onBack={onBack} />;
  return (
    <WorkPage
      id="challan-type"
      width="form"
      title="Challan type"
      onBack={onBack}
    >
      <ScreenNotice
        tone="error"
        action={
          <Button size="sm" variant="outline" onClick={onBack}>
            Close
          </Button>
        }
      >
        {query.isError
          ? friendlyError(query.error, "Could not load this challan type.")
          : "This challan type was deleted."}
      </ScreenNotice>
    </WorkPage>
  );
}

type Draft = {
  name: string;
  challanType: ChallanType | null;
  prefix: string;
  suffix: string;
  nextNumber: string;
  resetOnFinancialYear: boolean;
  terms: string;
};

/**
 * Adds or edits one type. `first` explains itself when someone reaches it from
 * New challan because the firm has no type yet; `use` fixes what the type does
 * when the task they came from already decides it.
 */
export function ChallanTypeForm({
  companyId,
  type = null,
  first = false,
  use = null,
  onBack,
  onSaved,
}: {
  companyId: string;
  type?: ChallanTypeSetting | null;
  first?: boolean;
  use?: ChallanType | null;
  onBack: () => void;
  onSaved: (id: string) => void;
}) {
  const id = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const typesQuery = useChallanTypes(companyId, todayIso());
  const [initial] = useState<Draft>(() => ({
    name: type?.name ?? "",
    challanType: type?.challanType ?? use,
    prefix: type?.prefix ?? "",
    suffix: type?.suffix ?? "",
    nextNumber: String(type?.nextNumber ?? 1),
    resetOnFinancialYear: type?.resetOnFinancialYear ?? false,
    terms: type?.terms ?? "",
  }));
  const [draft, setDraft] = useState(initial);
  const [errors, setErrors] = useState<{
    challanType?: string;
    name?: string;
    nextNumber?: string;
  }>({});
  const [saving, setSaving] = useState(false);
  usePendingSaveGuard(saving);
  const set = (patch: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setErrors((current) => ({
      ...current,
      ...Object.fromEntries(Object.keys(patch).map((key) => [key, undefined])),
    }));
  };
  const { requestBack, dialog } = useDiscardGuard(
    isSnapshotDirty([initial], [draft]),
    onBack,
  );

  const next = /^\d{1,9}$/.test(draft.nextNumber.trim())
    ? Number(draft.nextNumber)
    : 0;
  const preview = next
    ? formatOperationNumber(draft.prefix, next, draft.suffix)
    : "…";
  // Two types may share a prefix, but the person should know what it means.
  const twin = useMemo(
    () =>
      (typesQuery.data?.types ?? []).find(
        (row) =>
          row.id !== type?.id &&
          formatOperationNumber(row.prefix, 1, row.suffix) ===
            formatOperationNumber(draft.prefix, 1, draft.suffix),
      ),
    [draft.prefix, draft.suffix, type?.id, typesQuery.data],
  );

  const submit = async () => {
    if (saving) return;
    const found = {
      challanType: draft.challanType ? undefined : "Choose what it does.",
      name: draft.name.trim() ? undefined : "Enter a name.",
      nextNumber: next
        ? undefined
        : `Enter a whole number from 1 to ${MAX_CHALLAN_START_NUMBER}.`,
    };
    setErrors(found);
    if (!draft.challanType || Object.values(found).some(Boolean)) {
      notifyFormErrors(Object.values(found));
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    setSaving(true);
    try {
      const saved = await saveChallanType(
        {
          companyId,
          name: draft.name.trim(),
          challanType: draft.challanType,
          prefix: draft.prefix.trim(),
          suffix: draft.suffix.trim(),
          terms: draft.terms.trim(),
          resetOnFinancialYear: draft.resetOnFinancialYear,
          ...(!type || draft.nextNumber !== initial.nextNumber
            ? { nextNumber: next }
            : {}),
        },
        type?.id ?? null,
      );
      await invalidateOperations(companyId);
      toast.success(type ? "Challan type saved" : `${draft.name.trim()} added`);
      onSaved(saved.id);
    } catch (error) {
      notifyFormErrors(
        friendlyError(error, "Could not save the challan type."),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <WorkPage
      id="challan-type"
      width="form"
      title={type ? `Edit ${type.name}` : "Add challan type"}
      description={
        first ? "Set this up once, then your challan opens." : undefined
      }
      onBack={requestBack}
      backDisabled={saving}
      actions={
        <LoadingButton type="submit" form={`${id}-form`} loading={saving}>
          {type ? "Save changes" : "Add type"}
        </LoadingButton>
      }
    >
      {dialog}
      <form
        ref={formRef}
        id={`${id}-form`}
        noValidate
        className="work-page-form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <fieldset disabled={saving} className="work-page-form">
          {type || use ? (
            draft.challanType && (
              <p className="challan-type-hint">
                {CHALLAN_TYPE_LABELS[draft.challanType]}:{" "}
                {PURPOSE_HINTS[draft.challanType]}
              </p>
            )
          ) : (
            <Field data-invalid={Boolean(errors.challanType) || undefined}>
              <FieldLabel id={`${id}-use`} required>
                What it does
              </FieldLabel>
              <div
                role="radiogroup"
                aria-labelledby={`${id}-use`}
                className="tick-choice-list"
              >
                {CHALLAN_TYPES.map((option) => (
                  <label key={option} className="tick-choice-row">
                    <Radio
                      name={`${id}-use`}
                      value={option}
                      checked={draft.challanType === option}
                      aria-invalid={Boolean(errors.challanType) || undefined}
                      aria-describedby={`${id}-${option}`}
                      onChange={() => set({ challanType: option })}
                    />
                    <span className="challan-type-text">
                      <span className="tick-choice-label">
                        {CHALLAN_TYPE_LABELS[option]}
                      </span>
                      <span
                        id={`${id}-${option}`}
                        className="challan-type-hint"
                      >
                        {PURPOSE_HINTS[option]}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </Field>
          )}

          <Field data-invalid={Boolean(errors.name) || undefined}>
            <FieldLabel htmlFor={`${id}-name`} required>
              Name
            </FieldLabel>
            <Input
              id={`${id}-name`}
              value={draft.name}
              maxLength={MAX_CHALLAN_TYPE_NAME_LENGTH}
              placeholder="Printed at the top of the challan"
              autoComplete="off"
              required
              aria-invalid={Boolean(errors.name) || undefined}
              onChange={(event) => set({ name: event.target.value })}
            />
          </Field>

          <section
            className="challan-type-section"
            aria-labelledby={`${id}-numbers`}
          >
            <h2 id={`${id}-numbers`} className="sub-title">
              Numbering
            </h2>
            <div className="challan-type-numbers">
              <Field>
                <FieldLabel htmlFor={`${id}-prefix`}>Prefix</FieldLabel>
                <Input
                  id={`${id}-prefix`}
                  value={draft.prefix}
                  maxLength={MAX_SERIES_PREFIX_LENGTH}
                  placeholder="None"
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) => set({ prefix: event.target.value })}
                />
              </Field>
              <Field data-invalid={Boolean(errors.nextNumber) || undefined}>
                <FieldLabel htmlFor={`${id}-next`} required>
                  {type ? "Next number" : "Start from"}
                </FieldLabel>
                <Input
                  id={`${id}-next`}
                  value={draft.nextNumber}
                  inputMode="numeric"
                  maxLength={9}
                  autoComplete="off"
                  required
                  className="tabular-nums"
                  aria-invalid={Boolean(errors.nextNumber) || undefined}
                  onChange={(event) => set({ nextNumber: event.target.value })}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={`${id}-suffix`}>Suffix</FieldLabel>
                <Input
                  id={`${id}-suffix`}
                  value={draft.suffix}
                  maxLength={MAX_SERIES_SUFFIX_LENGTH}
                  placeholder="None"
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) => set({ suffix: event.target.value })}
                />
              </Field>
            </div>
            <div className="challan-type-preview" role="status">
              <span className="challan-type-hint">Next challan prints as</span>
              <span className="challan-type-preview-value">{preview}</span>
            </div>
            {twin && (
              <p className="challan-type-hint">
                {twin.name} is numbered the same way, so both can print the same
                number.
              </p>
            )}
            <div className="settings-list">
              <div className="settings-list-row">
                <p
                  id={`${id}-reset`}
                  className="settings-list-title settings-list-main"
                >
                  Start again from 1 every 1 April
                </p>
                <Switch
                  aria-labelledby={`${id}-reset`}
                  checked={draft.resetOnFinancialYear}
                  onCheckedChange={(resetOnFinancialYear) =>
                    set({ resetOnFinancialYear })
                  }
                />
              </div>
            </div>
          </section>

          <Field>
            <FieldLabel htmlFor={`${id}-terms`}>Terms</FieldLabel>
            <Textarea
              id={`${id}-terms`}
              value={draft.terms}
              rows={4}
              maxLength={4000}
              placeholder="Printed at the bottom of the challan"
              onChange={(event) => set({ terms: event.target.value })}
            />
          </Field>
        </fieldset>
      </form>
    </WorkPage>
  );
}
