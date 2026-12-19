import {
  memo,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { Plus, Trash, X } from "lucide-react";
import {
  masterInputSchema,
  type MasterInput,
} from "@kataria-syntex/shared/masters";
import { IN_HOUSE_PARTY_ID } from "@kataria-syntex/shared/master-kinds";
import { useMasters } from "@/store/masters";
import { Button } from "@/ui/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { Textarea } from "@/ui/components/ui/textarea";
import { PickerField, type PickerOption } from "@/ui/components/ui/picker";
import { WeightInput } from "@/ui/components/weight-input";
import { removeIndexedErrors } from "@/ui/lib/indexed-errors";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import { RowSheetDialog, RowSummaryCard } from "@/ui/components/ui/row-sheet";
import { animateRowRemoval } from "@/ui/hooks/use-added-row-motion";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { randomId } from "@kataria-syntex/app-core/id";

type Errors = Record<string, string>;
type Location = Extract<MasterInput, { kind: "party" }>["locations"][number];
type RowSheet<Row> = {
  /** Null while adding a new row. */
  id: string | null;
  draft: Row;
  errors: Errors;
};
const NO_IDS: ReadonlySet<string> = new Set();
const NO_ERRORS: Errors = {};
const MAX_PHONES = 10;
const MAX_LOCATIONS = 50;
/** Fields whose typed text is stored uppercased, applied by the stable
 *  per-field handlers in MasterFields. */
const UPPERCASE_MASTER_FIELDS: ReadonlySet<string> = new Set(["gstin", "pan"]);
/** One stable handler shape for every leaf field: wider than any single
 *  field's value type, so it assigns to each field's onChange. */
type MasterFieldHandler = (
  fieldValue: string | number | boolean | readonly string[] | null,
) => void;

/** Problems that belong to one row, such as `locations.2`, keyed by full path. */
function rowIssues(value: MasterInput, prefix: string): Errors {
  const parsed = masterInputSchema.safeParse(value);
  const issues: Errors = {};
  if (!parsed.success)
    for (const issue of parsed.error.issues) {
      const key = issue.path.join(".");
      if (key.startsWith(`${prefix}.`)) issues[key] = issue.message;
    }
  return issues;
}

function firstRowError(errors: Errors, prefix: string) {
  return Object.entries(errors).find(([key]) =>
    key.startsWith(`${prefix}.`),
  )?.[1];
}

/** Whether any listed field, or a row inside it, has a problem to show. */
function hasError(errors: Errors, ...fields: string[]) {
  return Object.keys(errors).some((key) =>
    fields.some((field) => key === field || key.startsWith(`${field}.`)),
  );
}

const TextField = memo(function TextField({
  label,
  value,
  onChange,
  multiline,
  error,
  hint,
  ...props
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  multiline?: boolean;
  error?: string;
  hint?: string;
} & Omit<ComponentProps<"input">, "value" | "onChange">) {
  const id = useId();
  return (
    <Field data-invalid={Boolean(error)}>
      <FieldLabel htmlFor={id} required={props.required}>
        {label}
      </FieldLabel>
      {multiline ? (
        <Textarea
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          rows={2}
          maxLength={props.maxLength}
          readOnly={props.readOnly}
          required={props.required}
          aria-invalid={Boolean(error)}
          aria-describedby={error || hint ? `${id}-help` : undefined}
        />
      ) : (
        <Input
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete="off"
          aria-invalid={Boolean(error)}
          aria-describedby={error || hint ? `${id}-help` : undefined}
          {...props}
        />
      )}
      {error ? (
        <FieldError id={`${id}-help`}>{error}</FieldError>
      ) : hint ? (
        <FieldDescription id={`${id}-help`}>{hint}</FieldDescription>
      ) : null}
    </Field>
  );
});

function numberText(value: number | null): string {
  return value === null || !Number.isFinite(value) ? "" : String(value);
}

/** A numeric field that keeps partial typing like "12." or "0.50" intact. */
const NumberField = memo(function NumberField({
  label,
  value,
  onChange,
  min = 0,
  max,
  hint,
  error,
  required,
}: {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
  min?: number;
  max?: number;
  hint?: string;
  error?: string;
  required?: boolean;
}) {
  const [text, setText] = useState(() => numberText(value));
  const [shown, setShown] = useState(value);
  if (!Object.is(value, shown)) {
    setShown(value);
    const typed = text.trim() === "" ? null : Number(text);
    // Keep what staff typed when it still matches the incoming value.
    const same =
      typed === null || value === null
        ? typed === value
        : Math.abs(typed - value) <= 1e-9 * Math.max(1, Math.abs(value));
    if (!same) setText(numberText(value));
  }
  return (
    <TextField
      label={label}
      value={text}
      onChange={(next) => {
        setText(next);
        const parsed = next.trim() === "" ? null : Number(next);
        setShown(parsed);
        onChange(parsed);
      }}
      type="number"
      inputMode="decimal"
      min={min}
      max={max}
      step="any"
      hint={hint}
      error={error}
      required={required}
    />
  );
});

/** A numeric weight that staff may type or scan; keeps partial typing like "1.". */
const WeightNumberField = memo(function WeightNumberField({
  label,
  value,
  onChange,
  unit,
  hint,
  error,
}: {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
  unit: "kg" | "g";
  hint?: string;
  error?: string;
}) {
  const id = useId();
  const [text, setText] = useState(() => numberText(value));
  const [shown, setShown] = useState(value);
  if (!Object.is(value, shown)) {
    setShown(value);
    const typed = text.trim() === "" ? null : Number(text);
    // Unit conversion can add float noise; keep what staff typed when it matches.
    const same =
      typed === null || value === null
        ? typed === value
        : Math.abs(typed - value) <= 1e-9 * Math.max(1, Math.abs(value));
    if (!same) setText(numberText(value));
  }
  return (
    <Field data-invalid={Boolean(error)}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <WeightInput
        id={id}
        label={label}
        unit={unit}
        value={text}
        onChange={(next) => {
          setText(next);
          const parsed = next.trim() === "" ? null : Number(next);
          setShown(parsed);
          onChange(parsed);
        }}
        aria-invalid={Boolean(error)}
        aria-describedby={error || hint ? `${id}-help` : undefined}
      />
      {error ? (
        <FieldError id={`${id}-help`}>{error}</FieldError>
      ) : hint ? (
        <FieldDescription id={`${id}-help`}>{hint}</FieldDescription>
      ) : null}
    </Field>
  );
});

function RemovePartButton({
  label,
  onClick,
  row = ".master-subsection",
}: {
  label: string;
  onClick: () => void;
  /** The row that fades out before it is removed. */
  row?: string;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      shape="circle"
      className="shrink-0 text-muted-foreground hover:bg-(--destructive-soft) hover:text-destructive"
      aria-label={label}
      onClick={async (event) => {
        await animateRowRemoval(event.currentTarget.closest<HTMLElement>(row));
        onClick();
      }}
    >
      <X aria-hidden />
    </Button>
  );
}

/** The first phone with any text; legacy mobile stays in sync with it. */
function firstNonEmptyPhone(phones: readonly string[]): string {
  for (const phone of phones) {
    const trimmed = phone.trim();
    if (trimmed) return trimmed;
  }
  return "";
}

function PhoneListField({
  value,
  onChange,
  onRemove,
  errors,
}: {
  value: readonly string[];
  onChange: (phones: string[]) => void;
  /** Called before a row leaves, so its errors move with the rows below. */
  onRemove?: (index: number) => void;
  errors: Errors;
}) {
  const id = useId();
  const rows = value.length ? value : [""];
  const rowCount = rows.length;
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const focusAt = useRef<number | null>(null);
  useEffect(() => {
    const index = focusAt.current;
    if (index === null) return;
    focusAt.current = null;
    inputRefs.current[index]?.focus();
  }, [rowCount]);
  const firstFilled = rows.findIndex((phone) => phone.trim().length > 0);
  const groupError = errors.phones;
  const errorFor = (index: number) =>
    errors[`phones.${index}`] ??
    // The schema still validates the legacy mobile field, which mirrors the
    // first non-empty phone, so show that message on the phone it came from.
    (index === firstFilled ? errors.mobile : undefined);
  const groupInvalid = Boolean(errors.mobile) || hasError(errors, "phones");
  return (
    <Field data-invalid={groupInvalid}>
      <FieldLabel id={`${id}-label`}>Phone numbers</FieldLabel>
      <div
        role="group"
        aria-labelledby={`${id}-label`}
        aria-describedby={groupError ? `${id}-error` : undefined}
        className="master-phone-list"
      >
        {rows.map((phone, index) => {
          const error = errorFor(index);
          const inputId = `${id}-phone-${index}`;
          const errorId = `${inputId}-error`;
          const describedBy =
            [Boolean(error) && errorId, Boolean(groupError) && `${id}-error`]
              .filter(Boolean)
              .join(" ") || undefined;
          return (
            <div key={index} className="master-phone-row">
              <div className="master-phone-entry">
                <Input
                  ref={(element) => {
                    inputRefs.current[index] = element;
                  }}
                  id={inputId}
                  type="tel"
                  value={phone}
                  onChange={(event) => {
                    const next = rows.map((row, rowIndex) =>
                      rowIndex === index ? event.target.value : row,
                    );
                    onChange(next);
                  }}
                  maxLength={24}
                  autoComplete="tel"
                  aria-label={`Phone number ${index + 1}`}
                  placeholder="e.g. 98765 43210"
                  aria-invalid={Boolean(error)}
                  aria-describedby={describedBy}
                />
                {rowCount > 1 && (
                  <RemovePartButton
                    label={`Remove phone number ${index + 1}`}
                    row=".master-phone-row"
                    onClick={() => {
                      onRemove?.(index);
                      onChange(
                        rows.filter((_, rowIndex) => rowIndex !== index),
                      );
                    }}
                  />
                )}
              </div>
              {error && <FieldError id={errorId}>{error}</FieldError>}
            </div>
          );
        })}
      </div>
      {groupError && <FieldError id={`${id}-error`}>{groupError}</FieldError>}
      {rowCount < MAX_PHONES && (
        <div className="master-phone-add">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              if (rowCount >= MAX_PHONES) return;
              focusAt.current = rowCount;
              onChange([...rows, ""]);
            }}
          >
            <Plus aria-hidden />
            Add phone
          </Button>
        </div>
      )}
    </Field>
  );
}

function TareWeightFields({
  value,
  onChange,
  error,
}: {
  value: number | null;
  onChange: (grams: number | null) => void;
  error?: string;
}) {
  const [unit, setUnit] = useState<"kg" | "g">("kg");
  const factor = unit === "kg" ? 1000 : 1;
  const headId = useId();
  // The section head (the Weight title with the kg/g switch) and the weight
  // input stay in one tight stack, so the switch always reads as attached to
  // the field it units instead of orphaned above a section gap. The input
  // takes the section's full width, so a wide form never leaves a half-empty
  // grid row beside a lone weight field.
  return (
    <section className="master-weight-section" aria-labelledby={headId}>
      <div className="receipt-weights-head">
        <h3 id={headId} className="form-section-title">
          Weight
        </h3>
        <SlidingChoiceGroup
          role="group"
          aria-label="Weight unit"
          className="receipt-unit-switch"
        >
          {(["kg", "g"] as const).map((option) => {
            const active = unit === option;
            return (
              <Button
                key={option}
                type="button"
                variant="ghost"
                size="sm"
                aria-pressed={active}
                data-choice-item=""
                onClick={() => setUnit(option)}
              >
                <SlidingChoiceIndicator active={active} />
                {option}
              </Button>
            );
          })}
        </SlidingChoiceGroup>
      </div>
      <WeightNumberField
        label={`Weight per piece (${unit})`}
        unit={unit}
        value={value === null ? null : value / factor}
        onChange={(weight) =>
          onChange(weight === null ? null : weight * factor)
        }
        hint={value === null ? "Leave blank until weighed." : undefined}
        error={error}
      />
    </section>
  );
}

export function MasterFields({
  value,
  onChange,
  errors = NO_ERRORS,
  recordId,
}: {
  value: MasterInput;
  onChange: (value: MasterInput) => void;
  errors?: Errors;
  recordId?: string;
}) {
  const parties = useMasters((s) => s.parties);
  const defaultBrokerOptions = useMemo<PickerOption[]>(
    () =>
      parties
        .filter((party) => party.id !== recordId)
        .map((party) => ({ id: party.id, name: party.name })),
    [parties, recordId],
  );
  const inHouse = value.kind === "party" && recordId === IN_HOUSE_PARTY_ID;
  const phone = useFormFactor();
  const [locationSheet, setLocationSheet] = useState<RowSheet<Location> | null>(
    null,
  );
  // Rows fixed in their island since the page last checked the form.
  const [fixed, setFixed] = useState({ errors, ids: NO_IDS });
  if (fixed.errors !== errors) setFixed({ errors, ids: NO_IDS });
  const fixedIds = fixed.errors === errors ? fixed.ids : NO_IDS;
  const markFixed = (id: string) =>
    setFixed({ errors, ids: new Set([...fixedIds, id]) });
  // Page errors are keyed by row position. Removing a row moves the errors of
  // later rows up with them until the page checks the form again.
  const [shifted, setShifted] = useState({ source: errors, value: errors });
  if (shifted.source !== errors) setShifted({ source: errors, value: errors });
  const rowErrors = shifted.source === errors ? shifted.value : errors;
  const shiftErrors = (prefix: string, index: number) =>
    setShifted({
      source: errors,
      value: removeIndexedErrors(rowErrors, prefix, index),
    });
  const removeLocation = (id: string) => {
    if (value.kind !== "party") return;
    const index = value.locations.findIndex((row) => row.id === id);
    if (index >= 0) shiftErrors("locations", index);
    onChange({
      ...value,
      locations: value.locations.filter((row) => row.id !== id),
    });
  };
  const commitLocation = () => {
    if (!locationSheet || value.kind !== "party") return false;
    const { id, draft } = locationSheet;
    const index =
      id === null
        ? value.locations.length
        : value.locations.findIndex((row) => row.id === id);
    const rows =
      id === null
        ? [...value.locations, draft]
        : value.locations.map((row) => (row.id === id ? draft : row));
    const next = { ...value, locations: rows };
    const issues = rowIssues(next, `locations.${index}`);
    if (Object.keys(issues).length) {
      setLocationSheet({ ...locationSheet, errors: issues });
      return false;
    }
    onChange(next);
    markFixed(draft.id);
    return true;
  };
  // Stable per-field handlers over the latest draft (through refs), so a
  // keystroke re-renders only the field being edited, not every picker
  // and text field in the form. Code fields are uppercased as typed.
  const valueRef = useRef(value);
  valueRef.current = value;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const fieldHandlers = useRef(new Map<string, MasterFieldHandler>());
  const fieldHandler = (field: string): MasterFieldHandler => {
    let handler = fieldHandlers.current.get(field);
    if (!handler) {
      handler = (fieldValue) => {
        onChangeRef.current({
          ...valueRef.current,
          [field]:
            typeof fieldValue === "string" && UPPERCASE_MASTER_FIELDS.has(field)
              ? fieldValue.toUpperCase()
              : fieldValue,
        } as MasterInput);
      };
      fieldHandlers.current.set(field, handler);
    }
    return handler;
  };
  const sectionId = useId();
  const nameField = (
    <TextField
      label="Name"
      value={value.name}
      onChange={fieldHandler("name")}
      readOnly={inHouse}
      data-readonly={inHouse || undefined}
      maxLength={120}
      error={errors.name}
      required
      hint={
        inHouse
          ? "Built-in worker for your own dyeing."
          : value.kind === "quality"
            ? "The name staff pick, such as 300 LICHI or 2/40 SPUN."
            : undefined
      }
    />
  );
  const sheetIndex = <Row extends { id: string }>(
    rows: readonly Row[],
    sheet: RowSheet<Row>,
  ) =>
    sheet.id === null
      ? rows.length
      : rows.findIndex((row) => row.id === sheet.id);
  return (
    <div className="master-fields">
      {nameField}
      {value.kind === "company" && (
        <>
          <TextField
            label="Address"
            value={value.address}
            onChange={fieldHandler("address")}
            multiline
            maxLength={1000}
            error={errors.address}
          />
          <PhoneListField
            value={value.phones}
            onChange={(phones) =>
              onChange({
                ...value,
                phones,
                mobile: firstNonEmptyPhone(phones),
              })
            }
            onRemove={(index) => shiftErrors("phones", index)}
            errors={rowErrors}
          />
          <div className="master-field-grid">
            <TextField
              label="Email"
              value={value.email}
              onChange={fieldHandler("email")}
              type="email"
              maxLength={254}
              placeholder="e.g. accounts@company.com"
              error={errors.email}
            />
            <TextField
              label="Website"
              value={value.website}
              onChange={fieldHandler("website")}
              type="text"
              inputMode="url"
              maxLength={254}
              placeholder="e.g. www.company.com"
              error={errors.website}
            />
          </div>
          <div className="master-field-grid">
            <TextField
              label="GST number"
              value={value.gstin}
              onChange={fieldHandler("gstin")}
              maxLength={15}
              autoCapitalize="characters"
              spellCheck={false}
              error={errors.gstin}
            />
            <TextField
              label="PAN number"
              value={value.pan}
              onChange={fieldHandler("pan")}
              maxLength={10}
              autoCapitalize="characters"
              spellCheck={false}
              error={errors.pan}
            />
          </div>
        </>
      )}
      {value.kind === "party" && (
        <>
          <PickerField
            label="Default broker"
            optional
            clearLabel="No broker"
            value={value.defaultBrokerId}
            options={defaultBrokerOptions}
            onChange={(defaultBrokerId) =>
              onChange({ ...value, defaultBrokerId })
            }
            addLabel="Add broker"
            onAdd={async (name) =>
              (await useMasters.getState().addParty(name)).id
            }
            placeholder="Choose broker"
            error={errors.defaultBrokerId}
          />
          <section
            className="master-role-section"
            aria-labelledby={`${sectionId}-job-worker`}
          >
            <h3 id={`${sectionId}-job-worker`} className="form-section-title">
              Job worker settings
            </h3>
            <div className="master-field-grid">
              <NumberField
                label="Dye batch capacity (cones)"
                value={value.jobWorker?.capacityCones ?? null}
                onChange={(capacityCones) =>
                  onChange({
                    ...value,
                    jobWorker: {
                      alertDays: value.jobWorker?.alertDays ?? null,
                      capacityCones,
                    },
                  })
                }
                min={1}
                error={errors["jobWorker.capacityCones"]}
              />
              <NumberField
                label="Pending alert after (days)"
                value={value.jobWorker?.alertDays ?? null}
                onChange={(alertDays) =>
                  onChange({
                    ...value,
                    jobWorker: {
                      capacityCones: value.jobWorker?.capacityCones ?? null,
                      alertDays,
                    },
                  })
                }
                min={1}
                hint="Sends still pending after this many days show as Overdue."
                error={errors["jobWorker.alertDays"]}
              />
            </div>
          </section>
          <TextField
            label="Address"
            value={value.address}
            onChange={fieldHandler("address")}
            multiline
            maxLength={1000}
            error={errors.address}
          />
          <div className="master-field-grid">
            <TextField
              label="City"
              value={value.city}
              onChange={fieldHandler("city")}
              maxLength={60}
              error={errors.city}
            />
            <TextField
              label="State"
              value={value.state}
              onChange={fieldHandler("state")}
              maxLength={60}
              error={errors.state}
            />
            <TextField
              label="GSTIN"
              value={value.gstin}
              onChange={fieldHandler("gstin")}
              maxLength={15}
              autoCapitalize="characters"
              spellCheck={false}
              error={errors.gstin}
            />
            <TextField
              label="Mobile number"
              value={value.mobile}
              onChange={fieldHandler("mobile")}
              type="tel"
              maxLength={24}
              error={errors.mobile}
            />
          </div>
          <section
            className="master-fields"
            aria-labelledby={`${sectionId}-locations`}
          >
            <h3 id={`${sectionId}-locations`} className="form-section-title">
              Delivery addresses
            </h3>
            {phone &&
              value.locations.map((location, index) => (
                <RowSummaryCard
                  key={location.id}
                  title={`Address ${index + 1}`}
                  label={`Address ${index + 1}`}
                  facts={[location.address.trim()]}
                  emptyText="No address yet"
                  error={
                    fixedIds.has(location.id)
                      ? undefined
                      : firstRowError(rowErrors, `locations.${index}`)
                  }
                  editLabel={`Edit address ${index + 1}`}
                  onEdit={() =>
                    setLocationSheet({
                      id: location.id,
                      draft: location,
                      errors: fixedIds.has(location.id)
                        ? {}
                        : Object.fromEntries(
                            Object.entries(rowErrors).filter(([key]) =>
                              key.startsWith(`locations.${index}.`),
                            ),
                          ),
                    })
                  }
                  removeLabel={`Remove address ${index + 1}`}
                  onRemove={() => removeLocation(location.id)}
                />
              ))}
            {!phone && (
              <>
                <div className="entry-table-wrap">
                  <table
                    className="entry-table"
                    aria-label="Delivery addresses"
                  >
                    <thead>
                      <tr>
                        <th scope="col">#</th>
                        <th scope="col" className="entry-th-required">
                          Address
                        </th>
                        <th scope="col" className="entry-th-actions">
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {value.locations.map((location, index) => (
                        <tr
                          key={location.id}
                          className="entry-row"
                          aria-label={`Address ${index + 1}`}
                        >
                          <td>
                            <span className="entry-row-index">{index + 1}</span>
                          </td>
                          <td className="[&_[data-slot=field-label]]:sr-only">
                            <TextField
                              label="Delivery address"
                              value={location.address}
                              onChange={(address) =>
                                onChange({
                                  ...value,
                                  locations: value.locations.map((row) =>
                                    row.id === location.id
                                      ? { ...row, address }
                                      : row,
                                  ),
                                })
                              }
                              multiline
                              maxLength={1000}
                              error={rowErrors[`locations.${index}.address`]}
                              required
                            />
                          </td>
                          <td className="entry-cell-actions">
                            <button
                              type="button"
                              className="entry-row-remove"
                              aria-label={`Remove address ${index + 1}`}
                              onClick={async (event) => {
                                await animateRowRemoval(
                                  event.currentTarget.closest<HTMLElement>(
                                    ".entry-row",
                                  ),
                                );
                                removeLocation(location.id);
                              }}
                            >
                              <Trash aria-hidden />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {errors.locations && (
                  <FieldError>{errors.locations}</FieldError>
                )}
                {value.locations.length < MAX_LOCATIONS && (
                  <div className="entry-table-toolbar">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const location = { id: randomId(), address: "" };
                        onChange({
                          ...value,
                          locations: [...value.locations, location],
                        });
                      }}
                    >
                      <Plus aria-hidden />
                      Add address
                    </Button>
                  </div>
                )}
              </>
            )}
            {phone && (
              <>
                {errors.locations && (
                  <FieldError>{errors.locations}</FieldError>
                )}
                {value.locations.length < MAX_LOCATIONS && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="self-start"
                    onClick={() => {
                      const location = { id: randomId(), address: "" };
                      setLocationSheet({
                        id: null,
                        draft: location,
                        errors: {},
                      });
                    }}
                  >
                    <Plus aria-hidden />
                    Add address
                  </Button>
                )}
              </>
            )}
            {phone && (
              <RowSheetDialog
                open={locationSheet !== null}
                onOpenChange={(open) => {
                  if (!open) setLocationSheet(null);
                }}
                title={
                  locationSheet?.id == null
                    ? "Add address"
                    : `Edit address ${sheetIndex(value.locations, locationSheet) + 1}`
                }
                submitLabel={
                  locationSheet?.id == null ? "Add address" : "Save changes"
                }
                onSubmit={commitLocation}
              >
                {locationSheet && (
                  <TextField
                    label="Delivery address"
                    value={locationSheet.draft.address}
                    onChange={(address) =>
                      setLocationSheet({
                        ...locationSheet,
                        draft: { ...locationSheet.draft, address },
                        errors: {},
                      })
                    }
                    multiline
                    maxLength={1000}
                    error={
                      locationSheet.errors[
                        `locations.${sheetIndex(value.locations, locationSheet)}.address`
                      ]
                    }
                    required
                  />
                )}
              </RowSheetDialog>
            )}
          </section>
        </>
      )}
      {value.kind === "tare_item" && (
        <TareWeightFields
          value={value.grams}
          onChange={(grams) => onChange({ ...value, grams })}
          error={errors.grams}
        />
      )}
    </div>
  );
}
