import { useId, useState, type ComponentProps, type ReactNode } from "react";
import { Check, Plus, Trash2, X } from "lucide-react";
import {
  IN_HOUSE_PARTY_ID,
  doseTextFromGramsPerKg,
  gramsPerKgFromDoseText,
  masterInputSchema,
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
  type MasterInput,
  type MasterRecipe,
} from "@kataria-syntex/shared";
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
import { DisclosureRow } from "@/ui/components/disclosure-row";
import { DyeSuggestionField } from "@/ui/components/dye-suggestion-field";
import { WeightInput } from "@/ui/components/weight-input";
import { cn } from "@/ui/lib/cn";
import { removeIndexedErrors } from "@/ui/lib/indexed-errors";
import { Checkbox } from "@/ui/components/ui/checkbox";
import { Badge } from "@/ui/components/ui/badge";
import { RowSheetDialog, RowSummaryCard } from "@/ui/components/ui/row-sheet";
import { animateRowRemoval } from "@/ui/hooks/use-added-row-motion";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { randomId } from "@kataria-syntex/app-core";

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

function TextField({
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
}

function NumberField({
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
  return (
    <TextField
      label={label}
      value={value === null || !Number.isFinite(value) ? "" : String(value)}
      onChange={(text) => onChange(text === "" ? null : Number(text))}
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
}

function numberText(value: number | null): string {
  return value === null || !Number.isFinite(value) ? "" : String(value);
}

/** A numeric weight that staff may type or scan; keeps partial typing like "1.". */
function WeightNumberField({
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
}

function Toggle({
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
}

function RemovePartButton({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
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
        await animateRowRemoval(
          event.currentTarget.closest<HTMLElement>(".master-subsection"),
        );
        onClick();
      }}
    >
      <X aria-hidden />
    </Button>
  );
}

function TagsField({
  value,
  onChange,
  error,
}: {
  value: string[];
  onChange: (value: string[]) => void;
  error?: string;
}) {
  const signature = value.join(", ");
  const [draft, setDraft] = useState({ signature, text: signature });
  if (draft.signature !== signature) setDraft({ signature, text: signature });
  const text = draft.signature === signature ? draft.text : signature;
  const setText = (next: string) =>
    setDraft({
      signature: next
        .split(",")
        .map((tag) => tag.trim().toLowerCase())
        .filter(Boolean)
        .filter((tag, index, rows) => rows.indexOf(tag) === index)
        .join(", "),
      text: next,
    });
  return (
    <div className="space-y-2">
      <TextField
        label="Tags"
        value={text}
        onChange={(next) => {
          setText(next);
          onChange([
            ...new Set(
              next
                .split(",")
                .map((tag) => tag.trim().toLowerCase())
                .filter(Boolean),
            ),
          ]);
        }}
        hint="Separate tags with commas. You can add your own."
        error={error}
      />
      <div className="flex flex-wrap gap-2">
        {PARTY_ROLE_TAGS.map((tag) => {
          const selected = value.includes(tag);
          return (
            <Button
              key={tag}
              type="button"
              size="sm"
              variant="outline"
              aria-pressed={selected}
              className={cn(
                selected &&
                  "border-primary bg-accent text-primary hover:border-primary hover:bg-accent hover:text-primary",
              )}
              onClick={() => {
                const next = selected
                  ? value.filter((item) => item !== tag)
                  : [...value, tag];
                setText(next.join(", "));
                onChange(next);
              }}
            >
              {selected && <Check className="size-3.5" aria-hidden />}
              {tag}
            </Button>
          );
        })}
      </div>
    </div>
  );
}

/** Comma-separated words such as other names; keeps half-typed commas while typing. */
function ListTextField({
  label,
  value,
  onChange,
  hint,
  error,
}: {
  label: string;
  value: readonly string[];
  onChange: (value: string[]) => void;
  hint: string;
  error?: string;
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
              .map((item) => item.trim())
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
}

type QualityValue = Extract<MasterInput, { kind: "quality" }>;
const NO_CHOICE = "none";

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
  return (
    <>
      <div className="master-field-grid">
        <RegisterFilterField
          label="Family"
          value={value.family ?? NO_CHOICE}
          options={[
            { value: NO_CHOICE, label: "Not set" },
            ...QUALITY_FAMILIES.map((family) => ({
              value: family,
              label: QUALITY_FAMILY_LABELS[family],
            })),
          ]}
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
          onChange={(qualityName) =>
            change({ qualityName: qualityName.toUpperCase() })
          }
          maxLength={40}
          hint="Such as LICHI, NEPS or SPUN"
          error={errors.qualityName}
        />
      </div>
      <div className="master-field-grid">
        <NumberField
          label={value.family === "spun" ? "Count" : "Denier"}
          value={value.denierOrCount}
          onChange={(denierOrCount) => change({ denierOrCount })}
          error={errors.denierOrCount}
        />
        {value.family === "spun" && (
          <NumberField
            label="Ply"
            value={value.ply}
            onChange={(ply) => change({ ply })}
            min={1}
            max={12}
            hint="2 for 2/40, 1 for 40/1"
            error={errors.ply}
          />
        )}
      </div>
      <div className="master-field-grid">
        <TextField
          label="HSN code"
          value={value.hsnCode}
          onChange={(hsnCode) => onChange({ ...value, hsnCode })}
          inputMode="numeric"
          maxLength={8}
          error={errors.hsnCode}
        />
        <TextField
          label="Tube nose color"
          value={value.tubeColor}
          onChange={(tubeColor) => onChange({ ...value, tubeColor })}
          maxLength={30}
          hint="The ring or dot that marks this quality in the shed"
          error={errors.tubeColor}
        />
      </div>
      <ListTextField
        label="Other names"
        value={value.aliases}
        onChange={(aliases) => onChange({ ...value, aliases })}
        hint="Separate with commas. 2-40, 40s and 300D already find 2/40, 40/1 and 300."
        error={errors.aliases}
      />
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
          hint="For example, polyester or viscose."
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
            <Button
              type="button"
              variant="destructive"
              size="sm"
              aria-label={`Remove chemical ${itemIndex + 1} from recipe ${index + 1}`}
              onClick={async (event) => {
                await animateRowRemoval(
                  event.currentTarget.closest<HTMLElement>(
                    ".master-ingredient-row",
                  ),
                );
                onChange({
                  ...recipe,
                  items: recipe.items.filter((_, i) => i !== itemIndex),
                });
                onRemoveItem?.(itemIndex);
              }}
            >
              <Trash2 aria-hidden />
              Remove
            </Button>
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
            <NumberField
              label="Dose (% on weight)"
              value={
                Number.isFinite(item.gramsPerKg)
                  ? Number(doseTextFromGramsPerKg(item.gramsPerKg, "percent"))
                  : null
              }
              onChange={(percent) =>
                onChange({
                  ...recipe,
                  items: recipe.items.map((row, i) =>
                    i === itemIndex
                      ? {
                          ...row,
                          // Shift the decimal point exactly; stored in g per kg.
                          gramsPerKg:
                            percent === null
                              ? Number.NaN
                              : (gramsPerKgFromDoseText(
                                  String(percent),
                                  "percent",
                                ) ?? Number.NaN),
                        }
                      : row,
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
        <Plus className="size-4" aria-hidden />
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
  return (
    <>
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
        <RegisterFilterField
          label="Weight unit"
          value={unit}
          options={[
            { value: "kg", label: "kg" },
            { value: "g", label: "g" },
          ]}
          onChange={(next) => {
            if (total !== null)
              setTotal((total * factor) / (next === "kg" ? 1000 : 1));
            setUnit(next);
          }}
        />
      </div>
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
  const sheetIndex = <Row extends { id: string }>(
    rows: readonly Row[],
    sheet: RowSheet<Row>,
  ) =>
    sheet.id === null
      ? rows.length
      : rows.findIndex((row) => row.id === sheet.id);
  return (
    <div className="master-fields">
      <TextField
        label="Name"
        value={value.name}
        onChange={(name) => onChange({ ...value, name })}
        readOnly={inHouse}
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
      {value.kind === "quality" && (
        <QualityDetailFields
          value={value}
          onChange={onChange}
          errors={errors}
        />
      )}
      {(value.kind === "company" || value.kind === "party") && (
        <>
          <TextField
            label="Address"
            value={value.address}
            onChange={(address) => onChange({ ...value, address })}
            multiline
            maxLength={1000}
            error={errors.address}
          />
          <div
            className={cn(
              "master-field-grid",
              value.kind === "company" && "master-field-grid-3",
            )}
          >
            <TextField
              label="GSTIN"
              value={value.gstin}
              onChange={(gstin) =>
                onChange({ ...value, gstin: gstin.toUpperCase() })
              }
              maxLength={15}
              error={errors.gstin}
            />
            <TextField
              label="Mobile number"
              value={value.mobile}
              onChange={(mobile) => onChange({ ...value, mobile })}
              type="tel"
              maxLength={24}
              error={errors.mobile}
            />
            {value.kind === "company" && (
              <TextField
                label="PAN"
                value={value.pan}
                onChange={(pan) =>
                  onChange({ ...value, pan: pan.toUpperCase() })
                }
                maxLength={10}
                error={errors.pan}
              />
            )}
          </div>
        </>
      )}
      {value.kind === "company" && (
        <>
          <TextField
            label="Challan terms"
            value={value.terms}
            onChange={(terms) => onChange({ ...value, terms })}
            multiline
            maxLength={4000}
            error={errors.terms}
          />
        </>
      )}
      {value.kind === "party" && (
        <>
          <div className="master-field-grid master-field-grid-3">
            <TextField
              label="Short code"
              value={value.shortCode}
              onChange={(shortCode) =>
                onChange({ ...value, shortCode: shortCode.toUpperCase() })
              }
              maxLength={12}
              error={errors.shortCode}
            />
            <TextField
              label="City"
              value={value.city}
              onChange={(city) => onChange({ ...value, city })}
              maxLength={60}
              error={errors.city}
            />
            <TextField
              label="State"
              value={value.state}
              onChange={(state) => onChange({ ...value, state })}
              maxLength={60}
              error={errors.state}
            />
          </div>
          <TagsField
            value={value.tags}
            onChange={(tags) =>
              onChange({
                ...value,
                tags: inHouse ? [...new Set([...tags, "job worker"])] : tags,
              })
            }
            error={errors.tags}
          />
          <Toggle
            checked={value.printNameOnDocument}
            onChange={(printNameOnDocument) =>
              onChange({ ...value, printNameOnDocument })
            }
            hint={
              value.printNameOnDocument
                ? undefined
                : "Challans and carton stickers leave the party name blank."
            }
          >
            Print name on challans and stickers
          </Toggle>
          {(value.tags.includes("customer") || value.defaultBrokerId) && (
            <PickerField
              label="Default broker"
              optional
              clearLabel="No broker"
              value={value.defaultBrokerId}
              options={parties.filter(
                (party) =>
                  party.id !== recordId &&
                  (party.tags.includes("broker") ||
                    party.id === value.defaultBrokerId),
              )}
              onChange={(defaultBrokerId) =>
                onChange({ ...value, defaultBrokerId })
              }
              addLabel="Add broker"
              onAdd={async (name) =>
                (await useMasters.getState().addParty(name, "broker")).id
              }
              placeholder="Choose or add a broker"
              error={errors.defaultBrokerId}
            />
          )}
          {value.tags.includes("transporter") && (
            <section
              className="master-subsection"
              aria-label="Transporter details"
            >
              <h3 className="form-section-title">Transporter details</h3>
              <div className="master-field-grid">
                <TextField
                  label="Booking station"
                  value={value.bookingStation}
                  onChange={(bookingStation) =>
                    onChange({ ...value, bookingStation })
                  }
                  maxLength={120}
                  error={errors.bookingStation}
                />
                <NumberField
                  label="Distance (km)"
                  value={value.distanceKm}
                  onChange={(distanceKm) => onChange({ ...value, distanceKm })}
                  min={1}
                  error={errors.distanceKm}
                />
              </div>
              <TextField
                label="Godown address"
                value={value.godownAddress}
                onChange={(godownAddress) =>
                  onChange({ ...value, godownAddress })
                }
                multiline
                maxLength={1000}
                error={errors.godownAddress}
              />
            </section>
          )}
          <section
            className="master-subsection"
            aria-label="Job worker details"
          >
            {!inHouse && (
              <Toggle
                checked={value.jobWorker !== null}
                onChange={(enabled) =>
                  onChange({
                    ...value,
                    tags: enabled
                      ? [...new Set([...value.tags, "job worker"])]
                      : value.tags,
                    jobWorker: enabled
                      ? {
                          capacityCones: null,
                          alertDays: null,
                        }
                      : null,
                  })
                }
              >
                Job worker details
              </Toggle>
            )}
            {inHouse && (
              <h3 className="form-section-title">Job worker details</h3>
            )}
            {value.jobWorker && (
              <div className="master-fields">
                <div className="master-field-grid">
                  <NumberField
                    label="Dye batch capacity (cones)"
                    value={value.jobWorker.capacityCones}
                    onChange={(capacityCones) =>
                      onChange({
                        ...value,
                        jobWorker: {
                          ...value.jobWorker,
                          capacityCones,
                          alertDays: value.jobWorker?.alertDays ?? null,
                        },
                      })
                    }
                    min={1}
                    error={errors["jobWorker.capacityCones"]}
                  />
                  <NumberField
                    label="Pending alert after (days)"
                    value={value.jobWorker.alertDays}
                    onChange={(alertDays) =>
                      onChange({
                        ...value,
                        jobWorker: {
                          ...value.jobWorker,
                          alertDays,
                          capacityCones: value.jobWorker?.capacityCones ?? null,
                        },
                      })
                    }
                    min={1}
                    error={errors["jobWorker.alertDays"]}
                  />
                </div>
              </div>
            )}
          </section>
          <section className="master-fields" aria-label="Delivery locations">
            <div className="master-section-heading">
              <h3 className="form-section-title">Delivery locations</h3>
              <Button
                type="button"
                size="sm"
                variant="outline"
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
                <Plus className="size-4" aria-hidden />
                Add location
              </Button>
            </div>
            {value.locations.length === 0 && (
              <p className="text-(length:--text-meta) text-muted-foreground">
                No delivery locations added.
              </p>
            )}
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
              options={SHADE_SYSTEMS.map((system) => ({
                value: system,
                label: SHADE_SYSTEM_LABELS[system],
              }))}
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
            <RegisterFilterField
              label="Depth"
              value={value.depth ?? NO_CHOICE}
              options={[
                { value: NO_CHOICE, label: "Not set" },
                ...SHADE_DEPTHS.map((depth) => ({
                  value: depth,
                  label: SHADE_DEPTH_LABELS[depth],
                })),
              ]}
              onChange={(depth) =>
                onChange({
                  ...value,
                  depth: depth === NO_CHOICE ? null : depth,
                })
              }
            />
          )}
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
              placeholder="Choose or add a party"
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
              placeholder="Choose or add a quality"
              error={errors.defaultQualityId}
            />
          </div>
          <ListTextField
            label="Other names"
            value={value.aliases}
            onChange={(aliases) => onChange({ ...value, aliases })}
            hint="Hindi names and other spellings, separated by commas (लाल, MEHANDI)."
            error={errors.aliases}
          />
          <Toggle
            checked={value.isDark}
            onChange={(isDark) => onChange({ ...value, isDark })}
          >
            Dark color
          </Toggle>
          <TextField
            label="Notes"
            value={value.notes}
            onChange={(notes) => onChange({ ...value, notes })}
            multiline
            maxLength={4000}
            error={errors.notes}
          />
          <section className="master-fields" aria-label="Recipes">
            <div className="master-section-heading items-start">
              <div className="min-w-0 flex-1 space-y-1">
                <h3 className="form-section-title">Dye recipes</h3>
                <p className="text-(length:--text-meta) text-muted-foreground">
                  Doses are % on weight of yarn. Saved recipe versions stay
                  readable in History.
                </p>
              </div>
              <Button
                size="sm"
                type="button"
                variant="outline"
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
                <Plus className="size-4" aria-hidden />
                Add recipe
              </Button>
            </div>
            {value.recipes.length === 0 && (
              <p className="text-(length:--text-meta) text-muted-foreground">
                No recipes added.
              </p>
            )}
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
        </>
      )}
      {value.kind === "tare_item" && (
        <>
          <div className="master-field-grid">
            <RegisterFilterField
              label="Item type"
              value={value.type}
              options={TARE_TYPES.map((type) => ({
                value: type,
                label: TARE_TYPE_LABELS[type],
              }))}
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
                options={[
                  { value: NO_CHOICE, label: "Not set" },
                  ...TUBE_MATERIALS.map((material) => ({
                    value: material,
                    label: TUBE_MATERIAL_LABELS[material],
                  })),
                ]}
                onChange={(material) =>
                  onChange({
                    ...value,
                    material: material === NO_CHOICE ? null : material,
                  })
                }
              />
            )}
          </div>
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
          <Toggle
            checked={value.active}
            onChange={(active) => onChange({ ...value, active })}
          >
            Active for use in forms
          </Toggle>
        </>
      )}
    </div>
  );
}
