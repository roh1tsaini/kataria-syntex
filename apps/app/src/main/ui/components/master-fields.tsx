import {
  memo,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { Check, Plus, X } from "lucide-react";
import {
  masterInputSchema,
  type MasterInput,
  type MasterRecipe,
} from "@kataria-syntex/shared/masters";
import { IN_HOUSE_PARTY_ID } from "@kataria-syntex/shared/master-kinds";
import {
  doseTextFromGramsPerKg,
  gramsPerKgFromDoseText,
} from "@kataria-syntex/shared/recipe-dose";
import {
  colorDisplayName,
  PARTY_ROLE_TAGS,
  QUALITY_FAMILIES,
  QUALITY_FAMILY_LABELS,
  qualityFusedName,
  rajShadeParts,
  SHADE_DEPTH_LABELS,
  SHADE_DEPTHS,
  SHADE_SYSTEM_LABELS,
  SHADE_SYSTEMS,
  suggestShadeSystem,
  TARE_TYPE_LABELS,
  TARE_TYPES,
  TUBE_MATERIAL_LABELS,
  TUBE_MATERIALS,
} from "@kataria-syntex/shared/master-normalize";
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
import { PickerField } from "@/ui/components/ui/picker";
import { RegisterFilterField } from "@/ui/components/register-controls";
import { DisclosureGroup, DisclosureRow } from "@/ui/components/disclosure-row";
import { DyeSuggestionField } from "@/ui/components/dye-suggestion-field";
import { WeightInput } from "@/ui/components/weight-input";
import { removeIndexedErrors } from "@/ui/lib/indexed-errors";
import { Checkbox } from "@/ui/components/ui/checkbox";
import { Badge } from "@/ui/components/ui/badge";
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
const identityText = (item: string) => item;
/** Fields whose typed text is stored uppercased, applied by the stable
 *  per-field handlers in MasterFields and QualityDetailFields. */
const UPPERCASE_MASTER_FIELDS: ReadonlySet<string> = new Set([
  "shortCode",
  "gstin",
  "pan",
  "qualityName",
]);
/** One stable handler shape for every leaf field: wider than any single
 *  field's value type, so it assigns to each field's onChange. */
type MasterFieldHandler = (
  fieldValue: string | number | boolean | readonly string[] | null,
) => void;

/** Plain wording for a master validation issue. */
export function masterIssueMessage(
  path: readonly PropertyKey[],
  message: string,
): string {
  if (path.at(-1) === "gramsPerKg" && message.includes("expected number")) {
    return "Enter a dose above zero.";
  }
  return message;
}

/** Problems that belong to one row, such as `recipes.2`, keyed by full path. */
function rowIssues(value: MasterInput, prefix: string): Errors {
  const parsed = masterInputSchema.safeParse(value);
  const issues: Errors = {};
  if (!parsed.success)
    for (const issue of parsed.error.issues) {
      const key = issue.path.join(".");
      if (key.startsWith(`${prefix}.`))
        issues[key] = masterIssueMessage(issue.path, issue.message);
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

/**
 * A recipe dose kept as typed percent text, so "0.500" never loses its
 * trailing zeros through a number round-trip. Stored as grams per kg.
 */
const DoseField = memo(function DoseField({
  label,
  gramsPerKg,
  onGramsPerKg,
  error,
  required,
}: {
  label: string;
  gramsPerKg: number;
  onGramsPerKg: (gramsPerKg: number) => void;
  error?: string;
  required?: boolean;
}) {
  const [text, setText] = useState(() =>
    Number.isFinite(gramsPerKg)
      ? doseTextFromGramsPerKg(gramsPerKg, "percent")
      : "",
  );
  const [shown, setShown] = useState(gramsPerKg);
  if (!Object.is(gramsPerKg, shown)) {
    setShown(gramsPerKg);
    const typed = gramsPerKgFromDoseText(text, "percent");
    const same =
      typed !== null && Number.isFinite(typed) && Number.isFinite(gramsPerKg)
        ? Math.abs(typed - gramsPerKg) <=
          1e-9 * Math.max(1, Math.abs(gramsPerKg))
        : typed === null
          ? Number.isNaN(gramsPerKg)
          : Number.isNaN(typed);
    if (!same)
      setText(
        Number.isFinite(gramsPerKg)
          ? doseTextFromGramsPerKg(gramsPerKg, "percent")
          : "",
      );
  }
  return (
    <TextField
      label={label}
      value={text}
      onChange={(next) => {
        setText(next);
        // Shift the decimal point exactly; stored in g per kg.
        const grams = gramsPerKgFromDoseText(next, "percent") ?? Number.NaN;
        setShown(grams);
        onGramsPerKg(grams);
      }}
      type="text"
      inputMode="decimal"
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

const Toggle = memo(function Toggle({
  children,
  checked,
  onChange,
  disabled,
  hint,
}: {
  children: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  /** One short line explaining why the choice is fixed. */
  hint?: string;
}) {
  const id = useId();
  const toggle = (
    <label htmlFor={id} className="master-check">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(e) => onChange(e.target.checked)}
      />
      {children}
    </label>
  );
  if (!hint) return toggle;
  return (
    <div className="grid gap-(--space-1)">
      {toggle}
      <p
        id={`${id}-hint`}
        className="text-(length:--text-meta) text-muted-foreground"
      >
        {hint}
      </p>
    </div>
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

const PRESET_TAGS: ReadonlySet<string> = new Set(PARTY_ROLE_TAGS);

/**
 * The preset roles as one row of toggle chips. A role that brings its own
 * details (customer, transporter, job worker) reveals them right below.
 */
function PartyRolesField({
  value,
  onToggle,
  locked,
}: {
  value: readonly string[];
  onToggle: (tag: string, selected: boolean) => void;
  /** A role that cannot be removed, such as the In-house worker's. */
  locked?: string;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel id={id}>Roles</FieldLabel>
      <div role="group" aria-labelledby={id} className="master-role-chips">
        {PARTY_ROLE_TAGS.map((tag) => {
          const selected = value.includes(tag);
          return (
            <Button
              key={tag}
              type="button"
              size="sm"
              variant="outline"
              aria-pressed={selected}
              className="master-role-chip"
              disabled={tag === locked}
              onClick={() => onToggle(tag, !selected)}
            >
              {selected && <Check aria-hidden />}
              {tag}
            </Button>
          );
        })}
      </div>
    </Field>
  );
}

/** Comma-separated words such as other names; keeps half-typed commas while typing. */
const ListTextField = memo(function ListTextField({
  label,
  value,
  onChange,
  hint,
  error,
  normalize = identityText,
}: {
  label: string;
  value: readonly string[];
  onChange: (value: string[]) => void;
  hint: string;
  error?: string;
  /** Applied to each item, so the saved spelling matches what stays typed. */
  normalize?: (item: string) => string;
}) {
  const signature = value.join(", ");
  const [draft, setDraft] = useState({ signature, text: signature });
  const text = draft.signature === signature ? draft.text : signature;
  return (
    <TextField
      label={label}
      value={text}
      onChange={(next) => {
        const items = [
          ...new Set(
            next
              .split(",")
              .map((item) => normalize(item.trim()))
              .filter(Boolean),
          ),
        ];
        setDraft({ signature: items.join(", "), text: next });
        onChange(items);
      }}
      hint={hint}
      error={error}
    />
  );
});

type QualityValue = Extract<MasterInput, { kind: "quality" }>;
const NO_CHOICE = "none";

// These choice lists never change with the form, so they are built once and
// keep the same reference while staff type in the fields beside them.
const QUALITY_FAMILY_OPTIONS: {
  value: (typeof QUALITY_FAMILIES)[number] | typeof NO_CHOICE;
  label: string;
}[] = [
  { value: NO_CHOICE, label: "Not specified" },
  ...QUALITY_FAMILIES.map((family) => ({
    value: family,
    label: QUALITY_FAMILY_LABELS[family],
  })),
];
const SHADE_SYSTEM_OPTIONS = SHADE_SYSTEMS.map((system) => ({
  value: system,
  label: SHADE_SYSTEM_LABELS[system],
}));
const SHADE_DEPTH_OPTIONS: {
  value: (typeof SHADE_DEPTHS)[number] | typeof NO_CHOICE;
  label: string;
}[] = [
  { value: NO_CHOICE, label: "Not specified" },
  ...SHADE_DEPTHS.map((depth) => ({
    value: depth,
    label: SHADE_DEPTH_LABELS[depth],
  })),
];
const TARE_TYPE_OPTIONS = TARE_TYPES.map((type) => ({
  value: type,
  label: TARE_TYPE_LABELS[type],
}));
const TUBE_MATERIAL_OPTIONS: {
  value: (typeof TUBE_MATERIALS)[number] | typeof NO_CHOICE;
  label: string;
}[] = [
  { value: NO_CHOICE, label: "Not specified" },
  ...TUBE_MATERIALS.map((material) => ({
    value: material,
    label: TUBE_MATERIAL_LABELS[material],
  })),
];

/** The parts behind a fused quality name; the name follows them until staff change it. */
function QualityDetailFields({
  value,
  onChange,
  errors,
}: {
  value: QualityValue;
  onChange: (value: MasterInput) => void;
  errors: Errors;
}) {
  const change = (patch: Partial<QualityValue>) => {
    const next = { ...value, ...patch };
    const name = value.name.trim();
    onChange(
      !name || name === "Untitled" || name === qualityFusedName(value)
        ? { ...next, name: qualityFusedName(next) || value.name }
        : next,
    );
  };
  // Stable per-field handlers over the latest draft (through refs), so
  // typing in one quality field does not re-render the others. The fused
  // fields keep the name-following rule above; the rest patch directly.
  const valueRef = useRef(value);
  valueRef.current = value;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const fieldHandlers = useRef(new Map<string, MasterFieldHandler>());
  const fieldHandler = (field: string): MasterFieldHandler => {
    let handler = fieldHandlers.current.get(field);
    if (!handler) {
      handler = (fieldValue) => {
        const current = valueRef.current;
        const nextValue =
          typeof fieldValue === "string" && UPPERCASE_MASTER_FIELDS.has(field)
            ? fieldValue.toUpperCase()
            : fieldValue;
        if (
          field === "hsnCode" ||
          field === "tubeColor" ||
          field === "aliases"
        ) {
          onChangeRef.current({
            ...current,
            [field]: nextValue,
          } as MasterInput);
          return;
        }
        const next = { ...current, [field]: nextValue } as QualityValue;
        const name = current.name.trim();
        onChangeRef.current(
          !name || name === "Untitled" || name === qualityFusedName(current)
            ? { ...next, name: qualityFusedName(next) || current.name }
            : next,
        );
      };
      fieldHandlers.current.set(field, handler);
    }
    return handler;
  };
  return (
    <>
      <div className="master-field-grid">
        <RegisterFilterField
          label="Family"
          value={value.family ?? NO_CHOICE}
          options={QUALITY_FAMILY_OPTIONS}
          onChange={(family) =>
            change({
              family: family === NO_CHOICE ? null : family,
              ply: family === "spun" ? value.ply : null,
            })
          }
        />
        <TextField
          label="Quality word"
          value={value.qualityName}
          onChange={fieldHandler("qualityName")}
          maxLength={40}
          placeholder="e.g. LICHI"
          autoCapitalize="characters"
          spellCheck={false}
          error={errors.qualityName}
        />
      </div>
      <div className="master-field-grid">
        <NumberField
          label={value.family === "spun" ? "Count" : "Denier"}
          value={value.denierOrCount}
          onChange={fieldHandler("denierOrCount")}
          error={errors.denierOrCount}
        />
        {value.family === "spun" && (
          <NumberField
            label="Ply"
            value={value.ply}
            onChange={fieldHandler("ply")}
            min={1}
            max={12}
            hint="2 for 2/40, 1 for 40/1"
            error={errors.ply}
          />
        )}
      </div>
      <DisclosureGroup>
        <DisclosureRow
          summary="More details"
          defaultOpen={Boolean(
            value.hsnCode || value.tubeColor || value.aliases.length,
          )}
          openWhen={hasError(errors, "hsnCode", "tubeColor", "aliases")}
        >
          <div className="master-field-grid">
            <TextField
              label="HSN code"
              value={value.hsnCode}
              onChange={fieldHandler("hsnCode")}
              inputMode="numeric"
              maxLength={8}
              placeholder="e.g. 54023300"
              error={errors.hsnCode}
            />
            <TextField
              label="Tube nose color"
              value={value.tubeColor}
              onChange={fieldHandler("tubeColor")}
              maxLength={30}
              hint="The ring or dot that marks this quality in the shed."
              error={errors.tubeColor}
            />
          </div>
          <ListTextField
            label="Other names"
            value={value.aliases}
            onChange={fieldHandler("aliases")}
            hint="Separate with commas. 2-40, 40s and 300D already find 2/40, 40/1 and 300."
            error={errors.aliases ?? firstRowError(errors, "aliases")}
          />
        </DisclosureRow>
      </DisclosureGroup>
    </>
  );
}

function RecipeFields({
  recipe,
  onChange,
  onRemove,
  onRemoveItem,
  index,
  errors,
}: {
  recipe: MasterRecipe;
  onChange: (value: MasterRecipe) => void;
  onRemove: () => void;
  onRemoveItem?: (itemIndex: number) => void;
  index: number;
  errors: Errors;
}) {
  return (
    <section className="master-subsection" aria-label={`Recipe ${index + 1}`}>
      <div className="master-section-heading">
        <h3 className="form-section-title">
          Recipe {index + 1}{" "}
          <span className="text-(length:--text-meta) text-muted-foreground">
            · Version {recipe.version}
          </span>
        </h3>
        <RemovePartButton
          label={`Remove recipe ${index + 1}`}
          onClick={onRemove}
        />
      </div>
      <RecipeInputs
        recipe={recipe}
        onChange={onChange}
        onRemoveItem={onRemoveItem}
        index={index}
        errors={errors}
      />
    </section>
  );
}

/**
 * One recipe's fields with its dyes and chemicals. The same set fills a wide
 * card and the phone island, so a chemical never needs a second sheet.
 */
function RecipeInputs({
  recipe,
  onChange,
  onRemoveItem,
  index,
  errors,
}: {
  recipe: MasterRecipe;
  onChange: (value: MasterRecipe) => void;
  /** Called after a chemical is removed, so its errors can move with it. */
  onRemoveItem?: (itemIndex: number) => void;
  index: number;
  errors: Errors;
}) {
  const error = (field: string) => errors[`recipes.${index}.${field}`];
  return (
    <>
      <div className="master-field-grid">
        <TextField
          label="Denier / quality"
          value={recipe.yarnName}
          onChange={(yarnName) => onChange({ ...recipe, yarnName })}
          maxLength={120}
          error={error("yarnName")}
          required
        />
        <TextField
          label="Lab-dip reference"
          value={recipe.labDipRef}
          onChange={(labDipRef) => onChange({ ...recipe, labDipRef })}
          maxLength={40}
          error={error("labDipRef")}
        />
        <TextField
          label="Yarn type"
          value={recipe.yarnType}
          onChange={(yarnType) => onChange({ ...recipe, yarnType })}
          maxLength={60}
          placeholder="e.g. Polyester"
          error={error("yarnType")}
        />
        <NumberField
          label="Time (minutes)"
          value={recipe.timeMinutes}
          onChange={(timeMinutes) => onChange({ ...recipe, timeMinutes })}
          error={error("timeMinutes")}
        />
        <NumberField
          label="Temperature (°C)"
          value={recipe.temperatureC}
          onChange={(temperatureC) => onChange({ ...recipe, temperatureC })}
          max={300}
          error={error("temperatureC")}
        />
      </div>
      {recipe.items.map((item, itemIndex) => (
        <section
          key={itemIndex}
          className="master-ingredient-row"
          aria-label={`Chemical ${itemIndex + 1}`}
        >
          <div className="master-section-heading">
            <h4 className="form-section-title">Chemical {itemIndex + 1}</h4>
            <RemovePartButton
              label={`Remove chemical ${itemIndex + 1} from recipe ${index + 1}`}
              row=".master-ingredient-row"
              onClick={() => {
                onChange({
                  ...recipe,
                  items: recipe.items.filter((_, i) => i !== itemIndex),
                });
                onRemoveItem?.(itemIndex);
              }}
            />
          </div>
          <div className="master-ingredient">
            <DyeSuggestionField
              label={`Dye / chemical ${itemIndex + 1}`}
              value={item.name}
              onChange={(name) =>
                onChange({
                  ...recipe,
                  items: recipe.items.map((row, i) =>
                    i === itemIndex ? { ...row, name } : row,
                  ),
                })
              }
              error={error(`items.${itemIndex}.name`)}
              required
            />
            <DoseField
              label="Dose (% on weight)"
              gramsPerKg={item.gramsPerKg}
              onGramsPerKg={(gramsPerKg) =>
                onChange({
                  ...recipe,
                  items: recipe.items.map((row, i) =>
                    i === itemIndex ? { ...row, gramsPerKg } : row,
                  ),
                })
              }
              error={error(`items.${itemIndex}.gramsPerKg`)}
              required
            />
          </div>
        </section>
      ))}
      {error("items") && <FieldError>{error("items")}</FieldError>}
      <Button
        variant="outline"
        size="sm"
        type="button"
        onClick={() =>
          onChange({
            ...recipe,
            items: [...recipe.items, { name: "", gramsPerKg: Number.NaN }],
          })
        }
      >
        <Plus aria-hidden />
        Add chemical
      </Button>
      <TextField
        label="Steps / instructions"
        value={recipe.steps}
        onChange={(steps) => onChange({ ...recipe, steps })}
        multiline
        maxLength={4000}
        error={error("steps")}
      />
    </>
  );
}

function LocationTextFields({
  location,
  onChange,
  index,
  errors,
}: {
  location: Location;
  onChange: (change: Partial<Location>) => void;
  index: number;
  errors: Errors;
}) {
  return (
    <>
      <TextField
        label="Location name"
        value={location.name}
        onChange={(name) => onChange({ name })}
        maxLength={120}
        placeholder="e.g. Factory"
        error={errors[`locations.${index}.name`]}
        required
      />
      <TextField
        label="Delivery address"
        value={location.address}
        onChange={(address) => onChange({ address })}
        multiline
        maxLength={1000}
        error={errors[`locations.${index}.address`]}
        required
      />
    </>
  );
}

function TareWeightFields({
  value,
  onChange,
  hint,
  error,
}: {
  value: number | null;
  onChange: (grams: number | null) => void;
  hint: string;
  error?: string;
}) {
  const [unit, setUnit] = useState<"kg" | "g">("kg");
  const [pieces, setPieces] = useState<number | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const factor = unit === "kg" ? 1000 : 1;
  const switchUnit = (next: "kg" | "g") => {
    if (next === unit) return;
    if (total !== null) setTotal((total * factor) / (next === "kg" ? 1000 : 1));
    setUnit(next);
  };
  return (
    <>
      <div className="receipt-weights-head">
        <h3 className="form-section-title">Weight</h3>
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
                onClick={() => switchUnit(option)}
              >
                <SlidingChoiceIndicator active={active} />
                {option}
              </Button>
            );
          })}
        </SlidingChoiceGroup>
      </div>
      <div className="master-field-grid">
        <WeightNumberField
          label={`Weight per piece (${unit})`}
          unit={unit}
          value={value === null ? null : value / factor}
          onChange={(weight) =>
            onChange(weight === null ? null : weight * factor)
          }
          hint={
            value === null
              ? "Leave blank for a name-only item; fill it before using automatic tare."
              : hint
          }
          error={error}
        />
      </div>
      <DisclosureGroup>
        <DisclosureRow summary="Calculate from several pieces">
          <div className="master-field-grid">
            <NumberField
              label="Number of pieces"
              value={pieces}
              onChange={setPieces}
              min={1}
            />
            <WeightNumberField
              label={`Total measured weight (${unit})`}
              unit={unit}
              value={total}
              onChange={setTotal}
            />
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="justify-self-start"
            disabled={
              pieces === null ||
              !Number.isInteger(pieces) ||
              pieces <= 0 ||
              total === null ||
              total <= 0 ||
              !Number.isFinite(total)
            }
            onClick={() => {
              if (pieces && total) onChange((total * factor) / pieces);
            }}
          >
            Use average weight
          </Button>
        </DisclosureRow>
      </DisclosureGroup>
    </>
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
  const qualities = useMasters((s) => s.qualities);
  const defaultBrokerId = value.kind === "party" ? value.defaultBrokerId : null;
  const defaultBrokerOptions = useMemo(
    () =>
      parties.filter(
        (party) =>
          party.id !== recordId &&
          (party.tags.includes("broker") || party.id === defaultBrokerId),
      ),
    [parties, recordId, defaultBrokerId],
  );
  const inHouse = value.kind === "party" && recordId === IN_HOUSE_PARTY_ID;
  const phone = useFormFactor();
  const [locationSheet, setLocationSheet] = useState<RowSheet<Location> | null>(
    null,
  );
  const [recipeSheet, setRecipeSheet] = useState<RowSheet<MasterRecipe> | null>(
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
    const rows = value.locations.filter((row) => row.id !== id);
    onChange({
      ...value,
      locations:
        rows.length && !rows.some((row) => row.isDefault)
          ? rows.map((row, i) => ({ ...row, isDefault: i === 0 }))
          : rows,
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
    const next = {
      ...value,
      locations: draft.isDefault
        ? rows.map((row) => ({ ...row, isDefault: row.id === draft.id }))
        : rows,
    };
    const issues = rowIssues(next, `locations.${index}`);
    if (Object.keys(issues).length) {
      setLocationSheet({ ...locationSheet, errors: issues });
      return false;
    }
    onChange(next);
    markFixed(draft.id);
    return true;
  };
  const commitRecipe = () => {
    if (!recipeSheet || value.kind !== "color") return false;
    const { id, draft } = recipeSheet;
    const index =
      id === null
        ? value.recipes.length
        : value.recipes.findIndex((row) => row.id === id);
    const next = {
      ...value,
      recipes:
        id === null
          ? [...value.recipes, draft]
          : value.recipes.map((row) => (row.id === id ? draft : row)),
    };
    const issues = rowIssues(next, `recipes.${index}`);
    if (Object.keys(issues).length) {
      setRecipeSheet({ ...recipeSheet, errors: issues });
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
      maxLength={value.kind === "quality" ? 60 : 120}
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
      {value.kind === "party" ? (
        <div className="master-field-grid">
          {nameField}
          <TextField
            label="Short code"
            value={value.shortCode}
            onChange={fieldHandler("shortCode")}
            maxLength={12}
            autoCapitalize="characters"
            spellCheck={false}
            hint="Printed on reports and job-work papers."
            error={errors.shortCode}
          />
        </div>
      ) : (
        nameField
      )}
      {value.kind === "quality" && (
        <QualityDetailFields
          value={value}
          onChange={onChange}
          errors={errors}
        />
      )}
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
          <TextField
            label="Challan terms"
            value={value.terms}
            onChange={fieldHandler("terms")}
            multiline
            maxLength={4000}
            error={errors.terms}
          />
        </>
      )}
      {value.kind === "party" && (
        <>
          <PartyRolesField
            value={value.tags}
            locked={inHouse ? "job worker" : undefined}
            onToggle={(tag, selected) => {
              const dropped = !selected;
              onChange({
                ...value,
                tags: selected
                  ? [...value.tags, tag]
                  : value.tags.filter((item) => item !== tag),
                // A role's details belong to the role, so dropping the role
                // drops them too; the server stores them only while tagged.
                jobWorker:
                  tag === "job worker" && dropped ? null : value.jobWorker,
                bookingStation:
                  tag === "transporter" && dropped ? "" : value.bookingStation,
                distanceKm:
                  tag === "transporter" && dropped ? null : value.distanceKm,
                godownAddress:
                  tag === "transporter" && dropped ? "" : value.godownAddress,
              });
            }}
          />
          {(value.tags.includes("customer") || value.defaultBrokerId) && (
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
                (await useMasters.getState().addParty(name, "broker")).id
              }
              placeholder="Choose broker"
              error={errors.defaultBrokerId}
            />
          )}
          {value.tags.includes("transporter") && (
            <section
              className="master-role-section"
              aria-labelledby={`${sectionId}-transporter`}
            >
              <h3
                id={`${sectionId}-transporter`}
                className="form-section-title"
              >
                Transporter details
              </h3>
              <div className="master-field-grid">
                <TextField
                  label="Booking station"
                  value={value.bookingStation}
                  onChange={fieldHandler("bookingStation")}
                  maxLength={120}
                  error={errors.bookingStation}
                />
                <NumberField
                  label="Distance (km)"
                  value={value.distanceKm}
                  onChange={fieldHandler("distanceKm")}
                  min={1}
                  error={errors.distanceKm}
                />
              </div>
              <TextField
                label="Godown address"
                value={value.godownAddress}
                onChange={fieldHandler("godownAddress")}
                multiline
                maxLength={1000}
                error={errors.godownAddress}
              />
            </section>
          )}
          {(inHouse ||
            value.tags.includes("job worker") ||
            value.jobWorker !== null) && (
            <section
              className="master-role-section"
              aria-labelledby={`${sectionId}-job-worker`}
            >
              <h3 id={`${sectionId}-job-worker`} className="form-section-title">
                Job worker details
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
          )}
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
          <Toggle
            checked={value.printNameOnDocument}
            onChange={fieldHandler("printNameOnDocument")}
            hint={
              value.printNameOnDocument
                ? undefined
                : "Challans and carton stickers leave the party name blank."
            }
          >
            Print name on challans and stickers
          </Toggle>
          <section
            className="master-fields"
            aria-labelledby={`${sectionId}-locations`}
          >
            <h3 id={`${sectionId}-locations`} className="form-section-title">
              Delivery locations
            </h3>
            {phone &&
              value.locations.map((location, index) => (
                <RowSummaryCard
                  key={location.id}
                  title={location.name.trim() || `Location ${index + 1}`}
                  label={`Location ${index + 1}`}
                  status={
                    location.isDefault ? (
                      <Badge variant="secondary">Default</Badge>
                    ) : undefined
                  }
                  facts={[location.address.trim()]}
                  emptyText="No address yet"
                  error={
                    fixedIds.has(location.id)
                      ? undefined
                      : firstRowError(rowErrors, `locations.${index}`)
                  }
                  editLabel={`Edit location ${index + 1}`}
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
                  removeLabel={`Remove location ${index + 1}`}
                  onRemove={() => removeLocation(location.id)}
                />
              ))}
            {!phone &&
              value.locations.map((location, index) => (
                <div key={location.id} className="master-subsection">
                  <div className="master-section-heading">
                    <Toggle
                      checked={location.isDefault}
                      onChange={() =>
                        onChange({
                          ...value,
                          locations: value.locations.map((row) => ({
                            ...row,
                            isDefault: row.id === location.id,
                          })),
                        })
                      }
                    >
                      Default delivery location
                    </Toggle>
                    <RemovePartButton
                      label={`Remove location ${index + 1}`}
                      onClick={() => removeLocation(location.id)}
                    />
                  </div>
                  <LocationTextFields
                    location={location}
                    index={index}
                    errors={rowErrors}
                    onChange={(change) =>
                      onChange({
                        ...value,
                        locations: value.locations.map((row) =>
                          row.id === location.id ? { ...row, ...change } : row,
                        ),
                      })
                    }
                  />
                </div>
              ))}
            {errors.locations && <FieldError>{errors.locations}</FieldError>}
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="self-start"
              onClick={() => {
                const location = {
                  id: randomId(),
                  name: "",
                  address: "",
                  isDefault: value.locations.length === 0,
                };
                if (phone)
                  setLocationSheet({ id: null, draft: location, errors: {} });
                else
                  onChange({
                    ...value,
                    locations: [...value.locations, location],
                  });
              }}
            >
              <Plus aria-hidden />
              Add location
            </Button>
            {phone && (
              <RowSheetDialog
                open={locationSheet !== null}
                onOpenChange={(open) => {
                  if (!open) setLocationSheet(null);
                }}
                title={
                  locationSheet?.id == null
                    ? "Add location"
                    : `Edit location ${sheetIndex(value.locations, locationSheet) + 1}`
                }
                submitLabel={
                  locationSheet?.id == null ? "Add location" : "Save changes"
                }
                onSubmit={commitLocation}
              >
                {locationSheet && (
                  <>
                    <Toggle
                      checked={locationSheet.draft.isDefault}
                      disabled={value.locations.every(
                        (row) => row.id === locationSheet.id,
                      )}
                      hint={
                        value.locations.every(
                          (row) => row.id === locationSheet.id,
                        )
                          ? "The only location is the default."
                          : undefined
                      }
                      onChange={(checked) =>
                        setLocationSheet({
                          ...locationSheet,
                          draft: {
                            ...locationSheet.draft,
                            // The default moves by choosing another one.
                            isDefault:
                              checked ||
                              value.locations.every(
                                (row) => row.id === locationSheet.id,
                              ) ||
                              value.locations.some(
                                (row) =>
                                  row.id === locationSheet.id && row.isDefault,
                              ),
                          },
                        })
                      }
                    >
                      Default delivery location
                    </Toggle>
                    <LocationTextFields
                      location={locationSheet.draft}
                      index={sheetIndex(value.locations, locationSheet)}
                      errors={locationSheet.errors}
                      onChange={(change) =>
                        setLocationSheet({
                          ...locationSheet,
                          draft: { ...locationSheet.draft, ...change },
                          errors: {},
                        })
                      }
                    />
                  </>
                )}
              </RowSheetDialog>
            )}
          </section>
          <DisclosureGroup>
            <DisclosureRow
              summary="More details"
              defaultOpen={value.tags.some((tag) => !PRESET_TAGS.has(tag))}
              openWhen={hasError(errors, "tags")}
            >
              <ListTextField
                label="Other tags"
                value={value.tags.filter((tag) => !PRESET_TAGS.has(tag))}
                onChange={(custom) =>
                  onChange({
                    ...value,
                    tags: [
                      ...new Set([
                        ...value.tags.filter((tag) => PRESET_TAGS.has(tag)),
                        ...custom,
                      ]),
                    ],
                  })
                }
                normalize={(tag) => tag.toLowerCase()}
                hint="Your own labels for finding this party, separated by commas."
                error={errors.tags ?? firstRowError(errors, "tags")}
              />
            </DisclosureRow>
          </DisclosureGroup>
        </>
      )}
      {value.kind === "color" && (
        <>
          <div className="master-field-grid">
            <TextField
              label="Color code"
              value={value.code}
              onChange={(code) => {
                // Follow the code's shape until staff choose a system or depth.
                const shadeSystem =
                  value.shadeSystem === suggestShadeSystem(value.code)
                    ? suggestShadeSystem(code)
                    : value.shadeSystem;
                const oldDepth = rajShadeParts(value.code)?.depth ?? null;
                const depth =
                  value.depth === oldDepth
                    ? shadeSystem === "raj_card"
                      ? (rajShadeParts(code)?.depth ?? null)
                      : null
                    : value.depth;
                onChange({ ...value, code, shadeSystem, depth });
              }}
              maxLength={40}
              autoCapitalize="characters"
              spellCheck={false}
              placeholder="e.g. 1152 or SRE-101"
              hint={
                value.name.trim() && value.code.trim()
                  ? `Shows as ${colorDisplayName(value)}`
                  : undefined
              }
              error={errors.code}
            />
            <RegisterFilterField
              label="Shade system"
              value={value.shadeSystem}
              options={SHADE_SYSTEM_OPTIONS}
              onChange={(shadeSystem) =>
                onChange({
                  ...value,
                  shadeSystem,
                  depth:
                    shadeSystem === "raj_card"
                      ? (value.depth ??
                        rajShadeParts(value.code)?.depth ??
                        null)
                      : null,
                })
              }
            />
          </div>
          {value.shadeSystem === "raj_card" && (
            <div className="master-field-grid">
              <RegisterFilterField
                label="Depth"
                value={value.depth ?? NO_CHOICE}
                options={SHADE_DEPTH_OPTIONS}
                onChange={(depth) =>
                  onChange({
                    ...value,
                    depth: depth === NO_CHOICE ? null : depth,
                  })
                }
              />
            </div>
          )}
          <Toggle checked={value.isDark} onChange={fieldHandler("isDark")}>
            Dark color
          </Toggle>
          <div className="master-field-grid">
            <PickerField
              label="Party"
              optional
              clearLabel="No party"
              value={value.partyId}
              options={parties}
              onChange={(partyId) => onChange({ ...value, partyId })}
              addLabel="Add party"
              onAdd={async (name) =>
                (await useMasters.getState().addParty(name)).id
              }
              placeholder="Choose party"
              error={errors.partyId}
            />
            <PickerField
              label="Default quality"
              optional
              clearLabel="No default quality"
              value={value.defaultQualityId}
              options={qualities}
              onChange={(defaultQualityId) =>
                onChange({ ...value, defaultQualityId })
              }
              addLabel="Add quality"
              onAdd={async (name) =>
                (await useMasters.getState().addQuality(name)).id
              }
              placeholder="Choose quality"
              error={errors.defaultQualityId}
            />
          </div>
          <section
            className="master-fields"
            aria-labelledby={`${sectionId}-recipes`}
          >
            <div className="grid gap-(--space-1)">
              <h3 id={`${sectionId}-recipes`} className="form-section-title">
                Dye recipes
              </h3>
              <p className="text-(length:--text-meta) text-muted-foreground">
                Doses are % on weight of yarn. Saved recipe versions stay
                readable in History.
              </p>
            </div>
            {phone &&
              value.recipes.map((recipe, index) => (
                <RowSummaryCard
                  key={recipe.id}
                  title={`Recipe ${index + 1}`}
                  status={
                    <span className="text-(length:--text-meta) font-normal text-muted-foreground">
                      Version {recipe.version}
                    </span>
                  }
                  facts={[
                    recipe.yarnName.trim(),
                    recipe.yarnType.trim(),
                    recipe.timeMinutes !== null &&
                      Number.isFinite(recipe.timeMinutes) &&
                      `${recipe.timeMinutes} min`,
                    recipe.temperatureC !== null &&
                      Number.isFinite(recipe.temperatureC) &&
                      `${recipe.temperatureC} °C`,
                    recipe.items.filter((item) => item.name.trim()).length >
                      0 &&
                      `${recipe.items.filter((item) => item.name.trim()).length} dyes and chemicals`,
                  ]}
                  emptyText="No details yet"
                  error={
                    fixedIds.has(recipe.id)
                      ? undefined
                      : firstRowError(rowErrors, `recipes.${index}`)
                  }
                  editLabel={`Edit recipe ${index + 1}`}
                  onEdit={() =>
                    setRecipeSheet({
                      id: recipe.id,
                      draft: recipe,
                      errors: fixedIds.has(recipe.id)
                        ? {}
                        : Object.fromEntries(
                            Object.entries(rowErrors).filter(([key]) =>
                              key.startsWith(`recipes.${index}.`),
                            ),
                          ),
                    })
                  }
                  removeLabel={`Remove recipe ${index + 1}`}
                  onRemove={() => {
                    shiftErrors("recipes", index);
                    onChange({
                      ...value,
                      recipes: value.recipes.filter(
                        (row) => row.id !== recipe.id,
                      ),
                    });
                  }}
                />
              ))}
            {!phone &&
              value.recipes.map((recipe, index) => (
                <RecipeFields
                  key={recipe.id}
                  recipe={recipe}
                  index={index}
                  errors={rowErrors}
                  onRemoveItem={(itemIndex) =>
                    shiftErrors(`recipes.${index}.items`, itemIndex)
                  }
                  onChange={(next) =>
                    onChange({
                      ...value,
                      recipes: value.recipes.map((row) =>
                        row.id === recipe.id ? next : row,
                      ),
                    })
                  }
                  onRemove={() => {
                    shiftErrors("recipes", index);
                    onChange({
                      ...value,
                      recipes: value.recipes.filter(
                        (row) => row.id !== recipe.id,
                      ),
                    });
                  }}
                />
              ))}
            <Button
              size="sm"
              type="button"
              variant="outline"
              className="self-start"
              onClick={() => {
                const recipe = {
                  id: randomId(),
                  version: 1,
                  yarnName: "",
                  yarnType: "",
                  labDipRef: "",
                  timeMinutes: null,
                  temperatureC: null,
                  steps: "",
                  items: [{ name: "", gramsPerKg: Number.NaN }],
                };
                if (phone)
                  setRecipeSheet({ id: null, draft: recipe, errors: {} });
                else
                  onChange({ ...value, recipes: [...value.recipes, recipe] });
              }}
            >
              <Plus aria-hidden />
              Add recipe
            </Button>
            {phone && (
              <RowSheetDialog
                open={recipeSheet !== null}
                onOpenChange={(open) => {
                  if (!open) setRecipeSheet(null);
                }}
                title={
                  recipeSheet?.id == null
                    ? "Add recipe"
                    : `Edit recipe ${sheetIndex(value.recipes, recipeSheet) + 1}`
                }
                description="Doses are % on weight of yarn."
                submitLabel={
                  recipeSheet?.id == null ? "Add recipe" : "Save changes"
                }
                onSubmit={commitRecipe}
              >
                {recipeSheet && (
                  <RecipeInputs
                    recipe={recipeSheet.draft}
                    index={sheetIndex(value.recipes, recipeSheet)}
                    errors={recipeSheet.errors}
                    onChange={(draft) =>
                      setRecipeSheet({ ...recipeSheet, draft, errors: {} })
                    }
                  />
                )}
              </RowSheetDialog>
            )}
          </section>
          <DisclosureGroup>
            <DisclosureRow
              summary="More details"
              defaultOpen={Boolean(value.aliases.length || value.notes)}
              openWhen={hasError(errors, "aliases", "notes")}
            >
              <ListTextField
                label="Other names"
                value={value.aliases}
                onChange={fieldHandler("aliases")}
                hint="Hindi names and other spellings, separated by commas (लाल, MEHANDI)."
                error={errors.aliases ?? firstRowError(errors, "aliases")}
              />
              <TextField
                label="Notes"
                value={value.notes}
                onChange={fieldHandler("notes")}
                multiline
                maxLength={4000}
                error={errors.notes}
              />
            </DisclosureRow>
          </DisclosureGroup>
        </>
      )}
      {value.kind === "tare_item" && (
        <>
          <div className="master-field-grid">
            <RegisterFilterField
              label="Item type"
              value={value.type}
              options={TARE_TYPE_OPTIONS}
              onChange={(type) =>
                onChange({
                  ...value,
                  type,
                  material: type === "tube" ? value.material : null,
                })
              }
            />
            {value.type === "tube" && (
              <RegisterFilterField
                label="Tube material"
                value={value.material ?? NO_CHOICE}
                options={TUBE_MATERIAL_OPTIONS}
                onChange={(material) =>
                  onChange({
                    ...value,
                    material: material === NO_CHOICE ? null : material,
                  })
                }
              />
            )}
          </div>
          <Toggle
            checked={value.active}
            onChange={fieldHandler("active")}
            hint={
              value.active
                ? undefined
                : "Inactive items never fill in automatic tare."
            }
          >
            Active for use in forms
          </Toggle>
          <TareWeightFields
            value={value.grams}
            onChange={(grams) => onChange({ ...value, grams })}
            hint={
              value.type === "tube"
                ? "Packing works out the tare as cones × this weight plus the cover weight. Staff can still enter the tare by hand."
                : "Packing adds this cover weight once per box."
            }
            error={errors.grams}
          />
        </>
      )}
    </div>
  );
}
