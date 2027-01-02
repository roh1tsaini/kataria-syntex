/** The settings one challan prints with: their form state and save, which
 *  Settings shares, and the small popup that asks for them the first time a
 *  fixed challan is made. */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  formatOperationNumber,
  type ChallanTypeSetting,
} from "@kataria-syntex/shared/challan-core";
import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { saveChallanType } from "@kataria-syntex/app-core/operation-registers";
import { useChallanTypes } from "@/lib/challan-types";
import { invalidateFlowQueries } from "@/lib/job-work-flow-queries";
import { useEnterToNext } from "@/ui/hooks/use-enter-to-next";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { rebaseDraft, useSettingsDraft } from "@/ui/hooks/use-settings-draft";
import { todayIso } from "@/ui/lib/date-iso";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import { LoadingButton } from "./loading-button";
import {
  NEXT_NUMBER_ERROR,
  NumberingFields,
  readNextNumber,
  type NumberingDraft,
} from "./numbering-fields";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Field, FieldLabel } from "./ui/field";
import { focusFirstInvalid } from "./ui/row-sheet";
import { Textarea } from "./ui/textarea";

type Draft = { name: string; terms: string } & NumberingDraft;
export const TERMS_PLACEHOLDER = "Printed at the bottom of the challan";

type DraftErrors = { name?: string; nextNumber?: string };

const draftOf = (type: ChallanTypeSetting | null): Draft => ({
  name: type?.name ?? "",
  prefix: type?.prefix ?? "",
  suffix: type?.suffix ?? "",
  nextNumber: String(type?.nextNumber ?? 1),
  resetOnFinancialYear: type?.resetOnFinancialYear ?? false,
  terms: type?.terms ?? "",
});

/**
 * One challan's settings and their save. `type` is null for a new custom
 * challan, and not `ready` for a fixed one being set up. `onSaved` runs once
 * the list has it, with null when someone else set it up first and theirs
 * stands.
 */
export function useChallanSettings({
  companyId,
  type,
  fieldErrors = false,
  onSaved,
}: {
  companyId: string;
  type: ChallanTypeSetting | null;
  /** The form says each problem under its field, so no notice repeats it. */
  fieldErrors?: boolean;
  onSaved?: (name: string | null) => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const typesQuery = useChallanTypes(companyId, todayIso());
  const [first] = useState(!type?.ready);
  const [saving, setSaving] = useState(false);
  const { initial, draft, dirty, change, reset, settle } = useSettingsDraft(
    draftOf(type),
    saving,
  );
  const [errors, setErrors] = useState<DraftErrors>({});
  usePendingSaveGuard(saving);
  useEnterToNext(formRef);
  const set = (patch: Partial<Draft>) => {
    change(patch);
    setErrors((current) => ({
      ...current,
      ...Object.fromEntries(Object.keys(patch).map((key) => [key, undefined])),
    }));
  };
  const refuse = (found: DraftErrors) => {
    // The fields open again and the refused one is marked before it is focused.
    flushSync(() => {
      setSaving(false);
      setErrors(found);
    });
    if (!fieldErrors) notifyFormErrors(Object.values(found));
    focusFirstInvalid(formRef.current);
  };

  // Two challans may share a prefix, but the person should know what it means.
  const twin = useMemo(
    () =>
      (typesQuery.data?.types ?? []).find(
        (row) =>
          row.ready &&
          row.id !== type?.id &&
          formatOperationNumber(row.prefix, 1, row.suffix) ===
            formatOperationNumber(draft.prefix, 1, draft.suffix),
      ),
    [draft.prefix, draft.suffix, type?.id, typesQuery.data],
  );

  const finish = async (name: string | null) => {
    await invalidateFlowQueries(companyId);
    // The form holds nothing more before its owner leaves it.
    flushSync(() => {
      settle();
      setSaving(false);
    });
    onSaved?.(name);
  };

  const submit = async () => {
    if (saving) return;
    const name = draft.name.trim();
    const next = readNextNumber(draft.nextNumber);
    if (!name || !next) {
      refuse({
        name: name ? undefined : "Enter a name.",
        nextNumber: next ? undefined : NEXT_NUMBER_ERROR,
      });
      return;
    }
    notifyFormErrors(null);
    setSaving(true);
    try {
      const latest = first
        ? undefined
        : (await typesQuery.refetch({ throwOnError: true })).data?.types.find(
            (row) => row.id === type?.id,
          );
      const values = latest
        ? rebaseDraft(initial, draft, draftOf(latest))
        : draft;
      await saveChallanType(
        {
          companyId,
          name: values.name.trim(),
          prefix: values.prefix.trim(),
          suffix: values.suffix.trim(),
          terms: values.terms.trim(),
          resetOnFinancialYear: values.resetOnFinancialYear,
          ...(first || draft.nextNumber !== initial.nextNumber
            ? { nextNumber: next }
            : {}),
        },
        type?.id ?? null,
        first,
      );
      await finish(values.name.trim());
    } catch (error) {
      setSaving(false);
      const code = error instanceof ApiError ? error.code : null;
      const message = friendlyError(
        error,
        "Could not save the challan settings.",
      );
      if (code === "challan_type_taken") refuse({ name: message });
      else if (code === "challan_number_used") refuse({ nextNumber: message });
      else notifyFormErrors(message);
      if (code === "challan_type_ready") await finish(null);
    }
  };

  return {
    formRef,
    draft,
    errors,
    set,
    twin,
    first,
    saving,
    dirty,
    reset: () => {
      reset();
      setErrors({});
    },
    submit,
  };
}

/** Said while two challans can print the same number. */
export const twinHint = (name: string) =>
  `${name} is numbered the same way, so both can print the same number.`;

/**
 * Asks a fixed challan's settings the first time one is made. It goes away by
 * itself once the firm's list says the challan is set up, by this person or by
 * someone else at the same moment.
 */
export function ChallanSetupDialog({
  companyId,
  type,
  onCancel,
}: {
  companyId: string;
  type: ChallanTypeSetting;
  onCancel: () => void;
}) {
  const id = useId();
  const formId = `${id}-form`;
  const { formRef, draft, errors, set, twin, saving, submit } =
    useChallanSettings({ companyId, type });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onCancel();
      }}
    >
      <DialogContent
        presentation="form"
        showCloseButton={false}
        className="challan-setup"
      >
        <DialogHeader>
          <DialogTitle>{type.name}</DialogTitle>
          <DialogDescription>
            Asked once. Change it later in Settings.
          </DialogDescription>
        </DialogHeader>
        <div className="challan-setup-body ring-room">
          <form
            ref={formRef}
            id={formId}
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              event.stopPropagation();
              void submit();
            }}
          >
            <fieldset disabled={saving} className="work-page-form">
              <div className="challan-type-section">
                <NumberingFields
                  value={draft}
                  error={errors.nextNumber}
                  onChange={set}
                />
                {twin && (
                  <p className="challan-type-hint">{twinHint(twin.name)}</p>
                )}
              </div>
              <Field>
                <FieldLabel htmlFor={`${id}-terms`}>Terms</FieldLabel>
                <Textarea
                  id={`${id}-terms`}
                  value={draft.terms}
                  rows={3}
                  maxLength={4000}
                  placeholder={TERMS_PLACEHOLDER}
                  onChange={(event) => set({ terms: event.target.value })}
                />
              </Field>
            </fieldset>
          </form>
        </div>
        <DialogFooter className="ui-responsive-footer">
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={onCancel}
          >
            Cancel
          </Button>
          <LoadingButton type="submit" form={formId} loading={saving}>
            Save and continue
          </LoadingButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Holds a step of a form back until its fixed challan is set up, asking for
 *  the settings over the form, which keeps everything typed. */
export function useChallanSetup(
  companyId: string,
  types: readonly ChallanTypeSetting[],
) {
  const [asked, setAsked] = useState<{
    typeId: string;
    then: () => void;
  } | null>(null);
  const type = types.find((row) => row.id === asked?.typeId);
  const ready = Boolean(type?.ready);
  useEffect(() => {
    if (!asked || !ready) return;
    setAsked(null);
    asked.then();
  }, [asked, ready]);
  return {
    whenReady: (wanted: ChallanTypeSetting, then: () => void) => {
      if (wanted.ready) then();
      else setAsked({ typeId: wanted.id, then });
    },
    setupDialog: type && !ready && (
      <ChallanSetupDialog
        key={type.id}
        companyId={companyId}
        type={type}
        onCancel={() => setAsked(null)}
      />
    ),
  };
}
