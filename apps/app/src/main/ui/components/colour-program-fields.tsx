import { DateField } from "@/ui/components/ui/date-field";
import { Field, FieldError, FieldLabel } from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { PickerField, type PickerOption } from "@/ui/components/ui/picker";
import { UnitSuffixInput } from "@/ui/components/suffix-input";

/**
 * The planned-facts fields of a color program entry. Planning and editing
 * collect the same facts, so both work pages render this one block; the
 * `idPrefix` keeps the input ids unique per page.
 */
export function ColourProgramFields({
  idPrefix,
  date,
  plannedKg,
  denier,
  colorId,
  deliveryPartyId,
  brokerId,
  workerId,
  notes,
  errors,
  workerOptions,
  deliveryPartyOptions,
  brokerOptions,
  colorOptions,
  qualityOptions,
  onAddQuality,
  onDate,
  onPlannedKg,
  onDenier,
  onColorId,
  onDeliveryPartyId,
  onBrokerId,
  onWorkerId,
  onNotes,
  onInvalidDateChange,
}: {
  idPrefix: string;
  date: string;
  plannedKg: string;
  denier: string;
  colorId: string | null;
  deliveryPartyId: string | null;
  brokerId: string | null;
  workerId: string | null;
  notes: string;
  errors: Record<string, string>;
  workerOptions: PickerOption[];
  deliveryPartyOptions: PickerOption[];
  brokerOptions: PickerOption[];
  colorOptions: PickerOption[];
  qualityOptions: PickerOption[];
  /** Present only when the user may manage masters. */
  onAddQuality?: (name: string) => Promise<string>;
  onDate: (value: string) => void;
  onPlannedKg: (value: string) => void;
  onDenier: (value: string) => void;
  onColorId: (value: string | null) => void;
  onDeliveryPartyId: (value: string | null) => void;
  onBrokerId: (value: string | null) => void;
  onWorkerId: (value: string | null) => void;
  onNotes: (value: string) => void;
  onInvalidDateChange: (invalid: boolean) => void;
}) {
  const plannedKgErrorId = `${idPrefix}-planned-kg-error`;
  const notesErrorId = `${idPrefix}-notes-error`;
  return (
    <>
      <div className="job-field-grid">
        <DateField
          label="Program date"
          value={date}
          onChange={onDate}
          error={errors.date}
          onInvalidChange={onInvalidDateChange}
        />
        <Field data-invalid={Boolean(errors.plannedKg)}>
          <FieldLabel htmlFor={`${idPrefix}-planned-kg`}>
            Planned weight
          </FieldLabel>
          {/* A planned target is never weighed, so no scale scan. */}
          <UnitSuffixInput
            id={`${idPrefix}-planned-kg`}
            suffix="kg"
            value={plannedKg}
            onChange={onPlannedKg}
            aria-invalid={Boolean(errors.plannedKg)}
            aria-describedby={errors.plannedKg ? plannedKgErrorId : undefined}
            placeholder="e.g. 240"
          />
          {errors.plannedKg && (
            <FieldError id={plannedKgErrorId}>{errors.plannedKg}</FieldError>
          )}
        </Field>
      </div>
      <div className="job-field-grid">
        <PickerField
          label="Denier / quality"
          value={denier || null}
          onChange={(next) => onDenier(next ?? "")}
          options={qualityOptions}
          optional
          placeholder="Choose denier"
          error={errors.denier}
          addLabel={onAddQuality ? "Add quality" : undefined}
          onAdd={onAddQuality}
        />
        <PickerField
          label="Shade"
          value={colorId}
          onChange={onColorId}
          options={colorOptions}
          optional
          placeholder="Choose shade"
          error={errors.colorId}
        />
      </div>
      <PickerField
        label="Delivery party"
        value={deliveryPartyId}
        onChange={onDeliveryPartyId}
        options={deliveryPartyOptions}
        optional
        placeholder="Choose delivery party"
        error={errors.deliveryPartyId}
      />
      <div className="job-field-grid">
        <PickerField
          label="Broker"
          value={brokerId}
          onChange={onBrokerId}
          options={brokerOptions}
          optional
          placeholder="Choose broker"
          error={errors.brokerId}
        />
        <PickerField
          label="Worker"
          value={workerId}
          onChange={onWorkerId}
          options={workerOptions}
          optional
          placeholder="Choose worker"
          error={errors.workerId}
        />
      </div>
      <Field data-invalid={Boolean(errors.notes)}>
        <FieldLabel htmlFor={`${idPrefix}-notes`}>Notes</FieldLabel>
        <Input
          id={`${idPrefix}-notes`}
          value={notes}
          onChange={(event) => onNotes(event.target.value)}
          maxLength={500}
          aria-invalid={Boolean(errors.notes)}
          aria-describedby={errors.notes ? notesErrorId : undefined}
          placeholder="Tube, batch or delivery note"
        />
        {errors.notes && (
          <FieldError id={notesErrorId}>{errors.notes}</FieldError>
        )}
      </Field>
    </>
  );
}
