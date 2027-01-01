import { slashTitle } from "@/ui/components/heading-text";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { PencilLine, Plus, ReceiptText, Trash } from "lucide-react";
import {
  CHALLAN_TYPES,
  CHALLAN_TYPE_LABELS,
  MAX_CHALLAN_TYPE_NAME_LENGTH,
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
import { invalidateFlowQueries } from "@/lib/job-work-flow-queries";
import { useAccess } from "@/ui/hooks/use-access";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { useEnterToNext } from "@/ui/hooks/use-enter-to-next";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
import { rememberLoadedRows } from "@/ui/lib/loaded-shape";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import { useConfirm } from "./confirm-dialog";
import { LoadingButton } from "./loading-button";
import {
  NEXT_NUMBER_ERROR,
  NumberingFields,
  readNextNumber,
  type NumberingDraft,
} from "./numbering-fields";
import {
  RegisterActions,
  RegisterCard,
  RegisterCardFacts,
  RegisterCardHead,
} from "./register-card";
import { RecordFacts, RecordTable, type RecordColumn } from "./record-view";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { ScreenNotice } from "./screen-notice";
import { toast } from "./toast";
import { Button } from "./ui/button";
import { Radio } from "./ui/checkbox";
import { todayIso } from "@/ui/lib/date-iso";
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
import { Textarea } from "./ui/textarea";
import {
  CHALLAN_TYPES_LIST,
  CHALLAN_TYPE_PURPOSE_HINTS,
  ChallanTypeDetailsSkeleton,
  ChallanTypeFormSkeleton,
  ChallanTypeRowsSkeleton,
} from "./work-layer-skeleton";
import { WorkPage } from "./work-page";
import "@/ui/styles/masters.css";
import "./settings-group.css";
import "./challan-types.css";

function useDeleteChallanType(companyId: string, onDeleted?: () => void) {
  const { confirm, dialog } = useConfirm();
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
          onDeleted?.();
          await invalidateFlowQueries(companyId);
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
  return { remove, dialog };
}

/** The firm's challan types. Tapping a name opens its view; the menu keeps Edit and Delete. */
export function ChallanTypesPage({
  companyId,
  onBack,
  onAdd,
  onOpen,
  onEdit,
}: {
  companyId: string;
  onBack: () => void;
  onAdd: () => void;
  onOpen: (id: string) => void;
  onEdit: (id: string) => void;
}) {
  const query = useChallanTypes(companyId, todayIso());
  const access = useAccess("challans");
  const phone = useFormFactor();
  const { remove, dialog } = useDeleteChallanType(companyId);
  const types = query.data?.types ?? [];
  const held = query.data?.types.length;
  useLayoutEffect(() => {
    if (held !== undefined) rememberLoadedRows(CHALLAN_TYPES_LIST, held);
  }, [held, companyId]);

  const actionsFor = (type: ChallanTypeSetting) => [
    {
      label: "Edit",
      name: `Edit ${type.name}`,
      icon: PencilLine,
      onSelect: () => onEdit(type.id),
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
  ];

  const columns: readonly RecordColumn<ChallanTypeSetting>[] = [
    {
      key: "name",
      label: "Name",
      className: "challan-type-col-name",
      cell: (type) => (
        <button
          type="button"
          className="record-link text-left"
          onClick={() => onOpen(type.id)}
        >
          {type.name}
        </button>
      ),
    },
    {
      key: "type",
      label: "Type",
      className: "challan-type-col-type",
      cell: (type) => CHALLAN_TYPE_LABELS[type.challanType],
    },
    {
      key: "nextNumber",
      label: "Next number",
      numeric: true,
      cell: (type) => type.nextChallanNo,
    },
    {
      key: "actions",
      label: "Actions",
      numeric: true,
      className: "challan-type-col-actions",
      cell: (type) => (
        <div className="register-row-actions">
          <RegisterActions record={type.name} actions={actionsFor(type)} />
        </div>
      ),
    },
  ];

  return (
    <WorkPage
      id="challan-types"
      width="compact"
      title="Challan settings"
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
      ) : phone ? (
        <RegisterCard>
          <ul className="receipt-cards" aria-label="Challan types">
            {types.map((type, index) => (
              <li
                key={type.id}
                className="receipt-card"
                data-last={index === types.length - 1 ? "" : undefined}
              >
                <RegisterCardHead
                  actions={
                    <RegisterActions
                      record={type.name}
                      actions={actionsFor(type)}
                    />
                  }
                >
                  <button
                    type="button"
                    className="receipt-title text-left"
                    onClick={() => onOpen(type.id)}
                  >
                    {type.name}
                  </button>
                  <RegisterCardFacts
                    facts={[
                      CHALLAN_TYPE_LABELS[type.challanType],
                      `Next number ${type.nextChallanNo}`,
                    ]}
                  />
                </RegisterCardHead>
              </li>
            ))}
          </ul>
        </RegisterCard>
      ) : (
        <RecordTable
          label="Challan types"
          columns={columns}
          rows={types}
          rowKey={(type) => type.id}
        />
      )}
    </WorkPage>
  );
}

/** Shows one saved challan type's details before editing. */
export function ChallanTypeDetailsPage({
  companyId,
  id,
  onBack,
  onEdit,
  onDeleted,
}: {
  companyId: string;
  id: string;
  onBack: () => void;
  onEdit: () => void;
  onDeleted: () => void;
}) {
  const query = useChallanTypes(companyId, todayIso());
  const access = useAccess("challans");
  const { remove, dialog } = useDeleteChallanType(companyId, onDeleted);
  const type = query.data?.types.find((row) => row.id === id);
  if (type) {
    return (
      <WorkPage
        id="challan-type-details"
        width="compact"
        view
        title={type.name}
        within="Challan settings"
        onBack={onBack}
        actions={
          access.edit ? (
            <Button onClick={onEdit}>
              <PencilLine aria-hidden />
              Edit
            </Button>
          ) : undefined
        }
        danger={
          access.remove ? (
            <Button variant="destructive-outline" onClick={() => remove(type)}>
              <Trash aria-hidden />
              Delete
            </Button>
          ) : undefined
        }
      >
        {dialog}
        <RecordFacts
          facts={[
            { label: "Type", value: CHALLAN_TYPE_LABELS[type.challanType] },
            { label: "Next number", value: type.nextChallanNo },
            {
              label: "Restarts every 1 April",
              value: type.resetOnFinancialYear ? "Yes" : "No",
            },
            ...(type.terms
              ? [{ label: "Terms", value: type.terms, wide: true }]
              : []),
          ]}
        />
      </WorkPage>
    );
  }
  if (query.isPending) return <ChallanTypeDetailsSkeleton onBack={onBack} />;
  return (
    <WorkPage
      id="challan-type-details"
      width="compact"
      title="Challan type"
      within="Challan settings"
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
      within="Challan settings"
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
  terms: string;
} & NumberingDraft;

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
  useEnterToNext(formRef);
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

  const next = readNextNumber(draft.nextNumber);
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
      nextNumber: next ? undefined : NEXT_NUMBER_ERROR,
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
      await invalidateFlowQueries(companyId);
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
      title={type ? slashTitle(type.name, "Edit") : "Add challan type"}
      within="Challan settings"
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
                {CHALLAN_TYPE_PURPOSE_HINTS[draft.challanType]}
              </p>
            )
          ) : (
            <Field data-invalid={Boolean(errors.challanType) || undefined}>
              <FieldLabel id={`${id}-use`} required>
                Type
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
                        {CHALLAN_TYPE_PURPOSE_HINTS[option]}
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
            <NumberingFields
              value={draft}
              nextLabel={type ? "Next number" : "Start from"}
              previewLabel="Next challan prints as"
              error={errors.nextNumber}
              onChange={set}
            />
            {twin && (
              <p className="challan-type-hint">
                {twin.name} is numbered the same way, so both can print the same
                number.
              </p>
            )}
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
