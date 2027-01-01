/** What the delivery, print-only and job work challan forms share around their
 *  boxes: the head fields, the save buttons and an unconfirmed save. */
import { useEffect, useRef, type ComponentProps, type ReactNode } from "react";
import { Printer } from "lucide-react";
import type { useOperationSave } from "@/ui/hooks/use-operation-save";
import type { usePartyAddress } from "@/ui/hooks/use-party-address";
import { ChallanTypeField } from "./challan-type-field";
import { DeliveryAddressField } from "./delivery-address-field";
import { LoadingButton } from "./loading-button";
import { OperationSaveRecovery } from "./operation-save-recovery";
import { ScreenNotice } from "./screen-notice";
import { Button } from "./ui/button";
import { DateField } from "./ui/date-field";
import { PickerField, type PickerOption } from "./ui/picker";
import "@/ui/styles/draft-forms.css";

export type HeadErrors = {
  type?: string;
  date?: string;
  party?: string;
  reason?: string;
};

/** The head's own checks, the same words on every form. */
export function headErrors({
  needsType,
  date,
  invalidDate,
  partyId,
  party,
}: {
  needsType: boolean;
  date: string;
  invalidDate: boolean;
  partyId: string | null;
  party: string;
}): HeadErrors {
  return {
    ...(needsType ? { type: "Choose a challan type." } : {}),
    ...(invalidDate || !/^\d{4}-\d{2}-\d{2}$/.test(date)
      ? { date: "Choose a valid challan date." }
      : {}),
    ...(partyId ? {} : { party: `Choose a ${party.toLowerCase()}.` }),
  };
}

/** Type, date, and who it goes to: first on every challan form. */
export function ChallanHead({
  type,
  date,
  onDate,
  onInvalidDate,
  party,
  partyOptions,
  partiesPending,
  address,
  onParty,
  errors,
}: {
  type: ComponentProps<typeof ChallanTypeField>;
  date: string;
  onDate: (date: string) => void;
  onInvalidDate: (invalid: boolean) => void;
  /** "Party" or "Job worker". */
  party: string;
  partyOptions: PickerOption[];
  partiesPending: boolean;
  address: ReturnType<typeof usePartyAddress>;
  onParty: (partyId: string | null) => void;
  errors: HeadErrors;
}) {
  return (
    <div className="receipt-details-grid challan-header-grid">
      <ChallanTypeField {...type} error={errors.type} />
      <DateField
        label="Challan date"
        value={date}
        error={errors.date}
        onInvalidChange={onInvalidDate}
        required
        onChange={onDate}
      />
      <div className="party-address-pair">
        <PickerField
          label={party}
          value={address.partyId}
          options={partyOptions}
          placeholder={`Choose ${party.toLowerCase()}`}
          error={errors.party}
          required
          onChange={onParty}
        />
        <DeliveryAddressField
          partyId={address.partyId}
          locations={address.locations}
          value={address.addressId}
          loading={partiesPending}
          placeholder={`Choose ${party.toLowerCase()} first`}
          onChange={address.setAddressId}
        />
      </div>
    </div>
  );
}

/** Save draft, Save & print and Save. An unconfirmed save takes their place. */
export function ChallanFormActions({
  formId,
  operation,
  draftSaving,
  saveLabel,
  onDraft,
  onPrint,
}: {
  formId: string;
  operation: ReturnType<typeof useOperationSave>;
  draftSaving: boolean;
  saveLabel: string;
  /** Left out where there is no draft to keep: on a saved challan. */
  onDraft?: () => void;
  /** Left out where there is no paper. */
  onPrint?: () => void;
}) {
  if (operation.recovery) return <OperationSaveRecovery {...operation} />;
  const busy = operation.locked || draftSaving;
  return (
    <>
      {onDraft && (
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={onDraft}
        >
          {draftSaving ? "Saving draft…" : "Save draft"}
        </Button>
      )}
      {onPrint && (
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={onPrint}
        >
          <Printer aria-hidden />
          Save &amp; print
        </Button>
      )}
      <LoadingButton
        type="submit"
        form={formId}
        loading={operation.busy === "write"}
        disabled={busy}
      >
        {saveLabel}
      </LoadingButton>
    </>
  );
}

/** Says why the save buttons changed, and comes into view by itself. */
export function UnconfirmedSave({ message }: { message: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // In braces: a browser may answer a scroll with a promise, which React would
  // call as the effect's cleanup.
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "center", behavior: "instant" });
  }, []);
  return (
    <div ref={ref}>
      <ScreenNotice tone="error">{message}</ScreenNotice>
    </div>
  );
}
