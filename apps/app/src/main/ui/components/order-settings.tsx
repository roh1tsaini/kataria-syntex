import { useId, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import type { OrderNumbering } from "@kataria-syntex/shared/orders";
import { saveOrderNumbering, useOrderNumbering } from "@/lib/order-numbering";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { useEnterToNext } from "@/ui/hooks/use-enter-to-next";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import { LoadingButton } from "./loading-button";
import {
  NEXT_NUMBER_ERROR,
  NumberingFields,
  readNextNumber,
  type NumberingDraft,
} from "./numbering-fields";
import { ScreenNotice } from "./screen-notice";
import { toast } from "./toast";
import { Button } from "./ui/button";
import { todayIso } from "@/ui/lib/date-iso";
import { focusFirstInvalid } from "./ui/row-sheet";
import { OrderSettingsSkeleton } from "./work-layer-skeleton";
import { WorkPage } from "./work-page";

/** The Orders page's own settings: how the next orders are numbered. */
export function OrderSettingsPage({
  companyId,
  onBack,
}: {
  companyId: string;
  onBack: () => void;
}) {
  const query = useOrderNumbering(companyId, todayIso());
  if (query.data)
    return (
      <OrderSettingsForm
        companyId={companyId}
        numbering={query.data}
        onBack={onBack}
      />
    );
  if (query.isPending) return <OrderSettingsSkeleton onBack={onBack} />;
  return (
    <WorkPage
      id="order-settings"
      width="form"
      title="Settings"
      name="Order settings"
      onBack={onBack}
    >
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
        {friendlyError(query.error, "Could not load the order settings.")}
      </ScreenNotice>
    </WorkPage>
  );
}

function OrderSettingsForm({
  companyId,
  numbering,
  onBack,
}: {
  companyId: string;
  numbering: OrderNumbering;
  onBack: () => void;
}) {
  const id = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const queryClient = useQueryClient();
  const [initial] = useState<NumberingDraft>(() => ({
    prefix: numbering.prefix,
    suffix: numbering.suffix,
    nextNumber: String(numbering.nextNumber),
    resetOnFinancialYear: numbering.resetOnFinancialYear,
  }));
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  usePendingSaveGuard(saving);
  useEnterToNext(formRef);
  const { requestBack, dialog } = useDiscardGuard(
    isSnapshotDirty([initial], [draft]),
    onBack,
  );

  const submit = async () => {
    if (saving) return;
    const next = readNextNumber(draft.nextNumber);
    if (!next) {
      setError(NEXT_NUMBER_ERROR);
      notifyFormErrors([NEXT_NUMBER_ERROR]);
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    setSaving(true);
    try {
      const saved = await saveOrderNumbering({
        companyId,
        prefix: draft.prefix.trim(),
        suffix: draft.suffix.trim(),
        resetOnFinancialYear: draft.resetOnFinancialYear,
        ...(draft.nextNumber !== initial.nextNumber
          ? { nextNumber: next }
          : {}),
      });
      await queryClient.invalidateQueries({ queryKey: ["orders"] });
      toast.success(`Next order is ${saved.nextOrderNo}`);
      onBack();
    } catch (cause) {
      notifyFormErrors(
        friendlyError(cause, "Could not save the order settings."),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <WorkPage
      id="order-settings"
      width="form"
      title="Settings"
      name="Order settings"
      description="Orders already made keep their number."
      onBack={requestBack}
      backDisabled={saving}
      actions={
        <LoadingButton type="submit" form={`${id}-form`} loading={saving}>
          Save changes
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
        <fieldset disabled={saving} className="challan-type-section">
          <NumberingFields
            value={draft}
            nextLabel="Next number"
            previewLabel="Next order"
            error={error}
            onChange={(patch) => {
              setDraft((current) => ({ ...current, ...patch }));
              if ("nextNumber" in patch) setError(undefined);
            }}
          />
        </fieldset>
      </form>
    </WorkPage>
  );
}
