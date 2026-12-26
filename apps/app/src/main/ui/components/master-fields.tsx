import {
  memo,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { Plus, Trash, X } from "lucide-react";
import {
  masterInputSchema,
  TARE_APPLIES_TO,
  TARE_APPLIES_TO_LABELS,
  type MasterInput,
} from "@kataria-syntex/shared/masters";
import { Button } from "@/ui/components/ui/button";
import { Radio } from "@/ui/components/ui/checkbox";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { Textarea } from "@/ui/components/ui/textarea";
import { WeightInput } from "@/ui/components/weight-input";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import { removeIndexedErrors } from "@/ui/lib/indexed-errors";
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
  ...props
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  multiline?: boolean;
  error?: string;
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
        />
      ) : (
        <Input
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete="off"
          aria-invalid={Boolean(error)}
          {...props}
        />
      )}
    </Field>
  );
});

function numberText(value: number | null): string {
  return value === null || !Number.isFinite(value) ? "" : String(value);
}

/** A kilogram weight that staff may type; keeps partial typing like "1.". */
const WeightNumberField = memo(function WeightNumberField({
  label,
  value,
  onChange,
  error,
}: {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
  error?: string;
}) {
  const id = useId();
  const [text, setText] = useState(() => numberText(value));
  const [shown, setShown] = useState(value);
  if (!Object.is(value, shown)) {
    setShown(value);
    const typed = text.trim() === "" ? null : Number(text);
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
        value={text}
        onChange={(next) => {
          setText(next);
          const parsed = next.trim() === "" ? null : Number(next);
          setShown(parsed);
          onChange(parsed);
        }}
        aria-invalid={Boolean(error)}
      />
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
  const errorFor = (index: number) => errors[`phones.${index}`];
  const groupInvalid = hasError(errors, "phones");
  return (
    <Field data-invalid={groupInvalid}>
      <FieldLabel id={`${id}-label`}>Phone numbers</FieldLabel>
      <div
        role="group"
        aria-labelledby={`${id}-label`}
        className="master-phone-list"
      >
        {rows.map((phone, index) => {
          const error = errorFor(index);
          const inputId = `${id}-phone-${index}`;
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
            </div>
          );
        })}
      </div>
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

export function MasterFields({
  value,
  onChange,
  errors = NO_ERRORS,
}: {
  value: MasterInput;
  onChange: (value: MasterInput) => void;
  errors?: Errors;
}) {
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
      notifyFormErrors(issues);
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
  const appliesToId = useId();
  const addressTitleRefs = useRef<Map<string, HTMLInputElement | null>>(
    new Map(),
  );
  const focusLocationId = useRef<string | null>(null);
  useEffect(() => {
    const targetId = focusLocationId.current;
    if (!targetId) return;
    focusLocationId.current = null;
    addressTitleRefs.current.get(targetId)?.focus();
  });
  const nameField = (
    <TextField
      label="Name"
      value={value.name}
      onChange={fieldHandler("name")}
      maxLength={120}
      error={errors.name}
      required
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
      {value.kind !== "tare_item" && nameField}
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
            onChange={(phones) => onChange({ ...value, phones })}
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
          <div className="master-field-grid">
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
            <div className="master-section-head">
              <h3 id={`${sectionId}-locations`} className="form-section-title">
                Addresses
              </h3>
              {value.locations.length > 1 && (
                <span className="master-section-hint">
                  First address is the default.
                </span>
              )}
            </div>
            {phone &&
              value.locations.map((location, index) => (
                <RowSummaryCard
                  key={location.id}
                  title={location.title.trim() || `Address ${index + 1}`}
                  label={location.title.trim() || `Address ${index + 1}`}
                  facts={[
                    index === 0 ? "Default" : "",
                    location.address.trim(),
                  ]}
                  emptyText="No address yet"
                  error={
                    fixedIds.has(location.id)
                      ? undefined
                      : firstRowError(rowErrors, `locations.${index}`)
                  }
                  editLabel={`Edit ${location.title.trim() || `address ${index + 1}`}`}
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
                  removeLabel={`Remove ${location.title.trim() || `address ${index + 1}`}`}
                  onRemove={() => removeLocation(location.id)}
                />
              ))}
            {!phone && value.locations.length > 0 && (
              <div className="entry-table-wrap">
                <table
                  className="entry-table master-address-table"
                  aria-label="Addresses"
                >
                  <thead>
                    <tr>
                      <th scope="col">#</th>
                      <th scope="col" className="master-address-col-title">
                        Title
                      </th>
                      <th scope="col">Address</th>
                      <th scope="col" className="entry-th-actions">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {value.locations.map((location, index) => {
                      const titleError = rowErrors[`locations.${index}.title`];
                      const addressError =
                        rowErrors[`locations.${index}.address`];
                      return (
                        <tr
                          key={location.id}
                          className="entry-row"
                          aria-label={
                            location.title.trim() || `Address ${index + 1}`
                          }
                        >
                          <td className="align-top">
                            <span
                              className="entry-row-index"
                              title={
                                index === 0 ? "Default address" : undefined
                              }
                            >
                              {index + 1}
                            </span>
                          </td>
                          <td className="align-top">
                            <Input
                              ref={(element) => {
                                if (element)
                                  addressTitleRefs.current.set(
                                    location.id,
                                    element,
                                  );
                                else
                                  addressTitleRefs.current.delete(location.id);
                              }}
                              value={location.title}
                              onChange={(event) => {
                                const title = event.target.value;
                                onChange({
                                  ...value,
                                  locations: value.locations.map((row) =>
                                    row.id === location.id
                                      ? { ...row, title }
                                      : row,
                                  ),
                                });
                              }}
                              maxLength={120}
                              autoComplete="off"
                              enterKeyHint="next"
                              placeholder={
                                index === 0 ? "e.g. Office" : "e.g. Factory"
                              }
                              aria-label={`Title for address ${index + 1}`}
                              aria-invalid={Boolean(titleError)}
                              required
                            />
                            {titleError && (
                              <p className="master-field-error" role="alert">
                                {titleError}
                              </p>
                            )}
                          </td>
                          <td className="align-top">
                            <Textarea
                              value={location.address}
                              onChange={(event) => {
                                const address = event.target.value;
                                onChange({
                                  ...value,
                                  locations: value.locations.map((row) =>
                                    row.id === location.id
                                      ? { ...row, address }
                                      : row,
                                  ),
                                });
                              }}
                              rows={3}
                              maxLength={1000}
                              placeholder="Street, area, city, pincode"
                              aria-label={`Address text for address ${index + 1}`}
                              aria-invalid={Boolean(addressError)}
                              required
                            />
                            {addressError && (
                              <p className="master-field-error" role="alert">
                                {addressError}
                              </p>
                            )}
                          </td>
                          <td className="entry-cell-actions align-top">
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
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {!phone && value.locations.length < MAX_LOCATIONS && (
              <div className="entry-table-toolbar">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const id = randomId();
                    focusLocationId.current = id;
                    onChange({
                      ...value,
                      locations: [
                        ...value.locations,
                        { id, title: "", address: "" },
                      ],
                    });
                  }}
                >
                  <Plus aria-hidden />
                  Add address
                </Button>
              </div>
            )}
            {phone && value.locations.length < MAX_LOCATIONS && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="self-start"
                onClick={() => {
                  const location = { id: randomId(), title: "", address: "" };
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
            {phone && (
              <RowSheetDialog
                open={locationSheet !== null}
                onOpenChange={(open) => {
                  if (!open) setLocationSheet(null);
                }}
                title={
                  locationSheet?.id == null
                    ? "Add address"
                    : `Edit ${locationSheet.draft.title.trim() || `address ${sheetIndex(value.locations, locationSheet) + 1}`}`
                }
                submitLabel={
                  locationSheet?.id == null ? "Add address" : "Save changes"
                }
                onSubmit={commitLocation}
              >
                {locationSheet && (
                  <div className="master-fields">
                    <TextField
                      label="Title"
                      value={locationSheet.draft.title}
                      onChange={(title) =>
                        setLocationSheet({
                          ...locationSheet,
                          draft: { ...locationSheet.draft, title },
                          errors: {},
                        })
                      }
                      maxLength={120}
                      placeholder={
                        sheetIndex(value.locations, locationSheet) === 0
                          ? "e.g. Office"
                          : "e.g. Factory"
                      }
                      error={
                        locationSheet.errors[
                          `locations.${sheetIndex(value.locations, locationSheet)}.title`
                        ]
                      }
                      required
                    />
                    {locationSheet.errors[
                      `locations.${sheetIndex(value.locations, locationSheet)}.title`
                    ] && (
                      <p className="master-field-error" role="alert">
                        {
                          locationSheet.errors[
                            `locations.${sheetIndex(value.locations, locationSheet)}.title`
                          ]
                        }
                      </p>
                    )}
                    <TextField
                      label="Address"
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
                      placeholder="Street, area, city, pincode"
                      error={
                        locationSheet.errors[
                          `locations.${sheetIndex(value.locations, locationSheet)}.address`
                        ]
                      }
                      required
                    />
                  </div>
                )}
              </RowSheetDialog>
            )}
          </section>
        </>
      )}
      {value.kind === "tare_item" && (
        <>
          <div className="master-field-grid">
            {nameField}
            <WeightNumberField
              label="Weight (kg)"
              value={value.weightKg}
              onChange={(weightKg) => onChange({ ...value, weightKg })}
              error={errors.weightKg}
            />
          </div>
          <Field data-invalid={Boolean(errors.appliesTo) || undefined}>
            <FieldLabel id={appliesToId}>Applies to</FieldLabel>
            <div
              role="radiogroup"
              aria-labelledby={appliesToId}
              className="tick-choice-list"
            >
              {TARE_APPLIES_TO.map((option) => {
                const active = value.appliesTo === option;
                return (
                  <label key={option} className="tick-choice-row">
                    <Radio
                      name={`${appliesToId}-choice`}
                      value={option}
                      checked={active}
                      aria-invalid={Boolean(errors.appliesTo) || undefined}
                      onChange={() => onChange({ ...value, appliesTo: option })}
                    />
                    <span className="tick-choice-label">
                      {TARE_APPLIES_TO_LABELS[option]}
                    </span>
                  </label>
                );
              })}
            </div>
          </Field>
        </>
      )}
    </div>
  );
}
