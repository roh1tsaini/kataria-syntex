import {
  memo,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { flushSync } from "react-dom";
import { Plus, Trash, X } from "lucide-react";
import {
  TARE_APPLIES_TO,
  TARE_APPLIES_TO_LABELS,
  type MasterInput,
} from "@kataria-syntex/shared/masters";
import { Button } from "@/ui/components/ui/button";
import { Radio } from "@/ui/components/ui/checkbox";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { Textarea } from "@/ui/components/ui/textarea";
import { PhoneInput } from "@/ui/components/phone-field";
import { WeightInput } from "@/ui/components/weight-input";
import { removeIndexedErrors } from "@/ui/lib/indexed-errors";
import { animateRowRemoval } from "@/ui/hooks/use-added-row-motion";
import { randomId } from "@kataria-syntex/app-core/id";

type Errors = Record<string, string>;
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

/**
 * Fades a row out, removes it, and hands its focus to the row that takes its
 * place, or to the button that adds one, so a keyboard keeps its place.
 */
async function removePart(
  button: HTMLElement,
  rowSelector: string,
  remove: () => void,
) {
  const row = button.closest<HTMLElement>(rowSelector);
  const list = button.closest<HTMLElement>("[data-part-list]");
  const rows = () => [
    ...(list?.querySelectorAll<HTMLElement>(rowSelector) ?? []),
  ];
  await animateRowRemoval(row);
  const at = row ? rows().indexOf(row) : -1;
  const focused = row?.contains(document.activeElement);
  flushSync(remove);
  if (at < 0 || !focused) return;
  const left = rows();
  (
    left[Math.min(at, left.length - 1)]?.querySelector<HTMLElement>(
      "[data-remove-part]",
    ) ?? list?.querySelector<HTMLElement>("[data-add-part]")
  )?.focus({ preventScroll: true });
}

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
      data-remove-part=""
      onClick={(event) => void removePart(event.currentTarget, row, onClick)}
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
  // Each number keeps its own key, so removing one takes away its own row and
  // never the row of the number that moves up into its place.
  const [keys, setKeys] = useState<readonly string[]>(() =>
    rows.map(() => randomId()),
  );
  let rowKeys = keys;
  if (keys.length !== rowCount) {
    rowKeys = rows.map((_, index) => keys[index] ?? randomId());
    setKeys(rowKeys);
  }
  // A row leaves after its fade, and the list may have changed by then.
  const latest = useRef({ rows, rowKeys, onChange, onRemove });
  useEffect(() => {
    latest.current = { rows, rowKeys, onChange, onRemove };
  });
  const removeRow = (key: string) => {
    const now = latest.current;
    const index = now.rowKeys.indexOf(key);
    if (index < 0) return;
    const nextRows = now.rows.filter((_, at) => at !== index);
    const nextKeys = now.rowKeys.filter((_, at) => at !== index);
    latest.current = { ...now, rows: nextRows, rowKeys: nextKeys };
    setKeys(nextKeys);
    now.onRemove?.(index);
    now.onChange(nextRows);
  };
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
        data-part-list=""
      >
        {rows.map((phone, index) => {
          const error = errorFor(index);
          const inputId = `${id}-phone-${index}`;
          return (
            <div key={rowKeys[index]} className="master-phone-row">
              <div className="master-phone-entry">
                <PhoneInput
                  ref={(element) => {
                    inputRefs.current[index] = element;
                  }}
                  id={inputId}
                  value={phone}
                  onValueChange={(digits) => {
                    const next = rows.map((row, rowIndex) =>
                      rowIndex === index ? digits : row,
                    );
                    onChange(next);
                  }}
                  aria-label={`Phone number ${index + 1}`}
                  aria-invalid={Boolean(error)}
                />
                {rowCount > 1 && (
                  <RemovePartButton
                    label={`Remove phone number ${index + 1}`}
                    row=".master-phone-row"
                    onClick={() => removeRow(rowKeys[index])}
                  />
                )}
              </div>
            </div>
          );
        })}
        {rowCount < MAX_PHONES && (
          <div className="master-phone-add">
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-add-part=""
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
      </div>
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
    // The row leaves after its fade, and the draft may have changed by then.
    const draft = valueRef.current;
    if (draft.kind !== "party") return;
    const index = draft.locations.findIndex((row) => row.id === id);
    if (index < 0) return;
    shiftErrors("locations", index);
    onChangeRef.current({
      ...draft,
      locations: draft.locations.filter((row) => row.id !== id),
    });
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
  const mobileId = useId();
  const addressRefs = useRef<Map<string, HTMLTextAreaElement | null>>(
    new Map(),
  );
  const focusLocationId = useRef<string | null>(null);
  useEffect(() => {
    const targetId = focusLocationId.current;
    if (!targetId) return;
    focusLocationId.current = null;
    addressRefs.current.get(targetId)?.focus();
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
              label="GST number"
              value={value.gstin}
              onChange={fieldHandler("gstin")}
              maxLength={15}
              autoCapitalize="characters"
              spellCheck={false}
              error={errors.gstin}
            />
            <Field data-invalid={Boolean(errors.mobile)}>
              <FieldLabel htmlFor={mobileId}>Phone</FieldLabel>
              <PhoneInput
                id={mobileId}
                value={value.mobile}
                onValueChange={fieldHandler("mobile")}
                aria-invalid={Boolean(errors.mobile)}
              />
            </Field>
          </div>
          <section
            className="master-fields"
            aria-labelledby={`${sectionId}-locations`}
            data-part-list=""
          >
            <div className="master-section-head">
              <h3 id={`${sectionId}-locations`} className="sub-title">
                Addresses
              </h3>
              {value.locations.length > 1 && (
                <span className="master-section-hint">
                  First address is the default.
                </span>
              )}
            </div>
            {value.locations.length > 0 && (
              <div className="flex flex-col gap-(--space-3)">
                {value.locations.map((location, index) => {
                  const addressError = rowErrors[`locations.${index}.address`];
                  return (
                    <div
                      key={location.id}
                      className="entry-row flex items-start gap-(--space-2)"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="mb-1 flex items-center gap-(--space-2)">
                          <span className="text-caption font-medium text-muted-foreground">
                            Address {index + 1}
                            {index === 0 ? " (default)" : ""}
                          </span>
                        </div>
                        <Textarea
                          ref={(element) => {
                            if (element)
                              addressRefs.current.set(location.id, element);
                            else addressRefs.current.delete(location.id);
                          }}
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
                          aria-label={`Address ${index + 1}`}
                          aria-invalid={Boolean(addressError)}
                          required
                        />
                        {addressError && (
                          <p className="master-field-error" role="alert">
                            {addressError}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        className="entry-row-remove mt-6"
                        aria-label={`Remove address ${index + 1}`}
                        data-remove-part=""
                        onClick={(event) =>
                          void removePart(
                            event.currentTarget,
                            ".entry-row",
                            () => removeLocation(location.id),
                          )
                        }
                      >
                        <Trash aria-hidden />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
            {value.locations.length < MAX_LOCATIONS && (
              <div className="entry-table-toolbar">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-add-part=""
                  onClick={() => {
                    const id = randomId();
                    focusLocationId.current = id;
                    onChange({
                      ...value,
                      locations: [...value.locations, { id, address: "" }],
                    });
                  }}
                >
                  <Plus aria-hidden />
                  Add address
                </Button>
              </div>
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
