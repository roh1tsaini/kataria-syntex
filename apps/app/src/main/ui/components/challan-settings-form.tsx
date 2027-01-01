/** The settings one challan prints with: in a window from Challan settings, and
 *  in a small popup the first time a fixed challan is made. */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  MAX_CHALLAN_TYPE_NAME_LENGTH,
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
import { todayIso } from "@/ui/lib/date-iso";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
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
import { Input } from "./ui/input";
import { focusFirstInvalid } from "./ui/row-sheet";
import { Textarea } from "./ui/textarea";

type Draft = { name: string; terms: string } & NumberingDraft;

/**
 * The form and its save. `type` is null for a new custom challan, and not
 * `ready` for a fixed one being set up. `onSaved` runs once the list has it,
 * with null when someone else set it up first and theirs stands.
 */
export function useChallanSettings({
  companyId,
  type,
  onSaved,
}: {
  companyId: string;
  type: ChallanTypeSetting | null;
  onSaved?: (name: string | null) => void;
}) {
  const id = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const typesQuery = useChallanTypes(companyId, todayIso());
  const custom = !type || type.challanType === "custom";
  const [first] = useState(!type?.ready);
  const [initial] = useState<Draft>(() => ({
    name: type?.name ?? "",
    prefix: type?.prefix ?? "",
    suffix: type?.suffix ?? "",
    nextNumber: String(type?.nextNumber ?? 1),
    resetOnFinancialYear: type?.resetOnFinancialYear ?? false,
    terms: type?.terms ?? "",
  }));
  const [draft, setDraft] = useState(initial);
  const [errors, setErrors] = useState<{ name?: string; nextNumber?: string }>(
    {},
  );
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

  const next = readNextNumber(draft.nextNumber);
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

  const submit = async () => {
    if (saving) return;
    const name = draft.name.trim();
    const found = {
      name: name ? undefined : "Enter a name.",
      nextNumber: next ? undefined : NEXT_NUMBER_ERROR,
    };
    setErrors(found);
    if (notifyFormErrors(Object.values(found))) {
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    setSaving(true);
    try {
      await saveChallanType(
        {
          companyId,
          name,
          prefix: draft.prefix.trim(),
          suffix: draft.suffix.trim(),
          terms: draft.terms.trim(),
          resetOnFinancialYear: draft.resetOnFinancialYear,
          ...(first || draft.nextNumber !== initial.nextNumber
            ? { nextNumber: next }
            : {}),
        },
        type?.id ?? null,
        first,
      );
      await invalidateFlowQueries(companyId);
      onSaved?.(name);
    } catch (error) {
      notifyFormErrors(
        friendlyError(error, "Could not save the challan settings."),
      );
      const code = error instanceof ApiError ? error.code : null;
      if (code === "challan_type_taken")
        setErrors({ name: friendlyError(error) });
      if (code === "challan_type_ready") {
        await invalidateFlowQueries(companyId);
        onSaved?.(null);
      }
    } finally {
      setSaving(false);
    }
  };

  const form = (
    <form
      ref={formRef}
      id={`${id}-form`}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void submit();
      }}
    >
      <fieldset disabled={saving} className="work-page-form">
        {custom && (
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
        )}
        <div className="challan-type-section">
          <NumberingFields
            value={draft}
            nextLabel={first ? "Start from" : "Next number"}
            previewLabel={first ? "First number" : "Prints as"}
            error={errors.nextNumber}
            onChange={set}
          />
          {twin && (
            <p className="challan-type-hint">
              {twin.name} is numbered the same way, so both can print the same
              number.
            </p>
          )}
        </div>
        <Field>
          <FieldLabel htmlFor={`${id}-terms`}>Terms</FieldLabel>
          <Textarea
            id={`${id}-terms`}
            value={draft.terms}
            rows={custom ? 4 : 3}
            maxLength={4000}
            placeholder="Printed at the bottom of the challan"
            onChange={(event) => set({ terms: event.target.value })}
          />
        </Field>
      </fieldset>
    </form>
  );
  return {
    form,
    formId: `${id}-form`,
    first,
    saving,
    dirty: isSnapshotDirty([initial], [draft]),
  };
}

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
  const { form, formId, saving } = useChallanSettings({ companyId, type });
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
            Asked once. Change it later in Challan settings.
          </DialogDescription>
        </DialogHeader>
        <div className="challan-setup-body ring-room">{form}</div>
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
