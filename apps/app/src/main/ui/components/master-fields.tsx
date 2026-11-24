import { useId, useState, type ComponentProps, type ReactNode } from "react";
import { Plus, X } from "lucide-react";
import {
  IN_HOUSE_PARTY_ID,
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
import { DyeSuggestionField } from "@/ui/components/dye-suggestion-field";
import { WeightInput } from "@/ui/components/weight-input";
import { cn } from "@/ui/lib/cn";

type Errors = Record<string, string>;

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
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {multiline ? (
        <Textarea
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          rows={3}
          maxLength={props.maxLength}
          readOnly={props.readOnly}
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
}: {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
  min?: number;
  max?: number;
  hint?: string;
  error?: string;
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
}: {
  children: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <label htmlFor={id} className="master-check">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      {children}
    </label>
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
        {["supplier", "customer", "job worker"].map((tag) => (
          <Button
            key={tag}
            type="button"
            size="sm"
            variant={value.includes(tag) ? "secondary" : "outline"}
            aria-pressed={value.includes(tag)}
            onClick={() => {
              const next = value.includes(tag)
                ? value.filter((item) => item !== tag)
                : [...value, tag];
              setText(next.join(", "));
              onChange(next);
            }}
          >
            {tag}
          </Button>
        ))}
      </div>
    </div>
  );
}

function RecipeFields({
  recipe,
  onChange,
  onRemove,
  index,
  errors,
}: {
  recipe: MasterRecipe;
  onChange: (value: MasterRecipe) => void;
  onRemove: () => void;
  index: number;
  errors: Errors;
}) {
  const error = (field: string) => errors[`recipes.${index}.${field}`];
  return (
    <section className="master-subsection" aria-label={`Recipe ${index + 1}`}>
      <div className="master-section-heading">
        <h3 className="form-section-title">
          Recipe {index + 1}{" "}
          <span className="text-xs text-muted-foreground">
            · Version {recipe.version}
          </span>
        </h3>
        <Button
          variant="ghost"
          size="sm"
          type="button"
          onClick={onRemove}
          aria-label={`Remove recipe ${index + 1}`}
        >
          Remove
        </Button>
      </div>
      <div className="master-field-grid">
        <TextField
          label="Yarn / raw material"
          value={recipe.yarnName}
          onChange={(yarnName) => onChange({ ...recipe, yarnName })}
          maxLength={120}
          error={error("yarnName")}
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
        <div key={itemIndex} className="master-ingredient">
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
          />
          <NumberField
            label="Quantity (g per kg)"
            value={item.gramsPerKg}
            onChange={(grams) =>
              onChange({
                ...recipe,
                items: recipe.items.map((row, i) =>
                  i === itemIndex ? { ...row, gramsPerKg: grams ?? 0 } : row,
                ),
              })
            }
            error={error(`items.${itemIndex}.gramsPerKg`)}
          />
          <Button
            type="button"
            size="icon"
            variant="outline"
            shape="circle"
            aria-label={`Remove chemical ${itemIndex + 1} from recipe ${index + 1}`}
            onClick={() =>
              onChange({
                ...recipe,
                items: recipe.items.filter((_, i) => i !== itemIndex),
              })
            }
          >
            <X className="size-4" aria-hidden />
          </Button>
        </div>
      ))}
      {error("items") && <FieldError>{error("items")}</FieldError>}
      <Button
        variant="outline"
        size="sm"
        type="button"
        onClick={() =>
          onChange({
            ...recipe,
            items: [...recipe.items, { name: "", gramsPerKg: 0 }],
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
    </section>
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
          hint="Leave blank for a name-only item; fill it before using automatic tare."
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
      <details className="master-subsection">
        <summary>Calculate from several pieces</summary>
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
      </details>
    </>
  );
}

export function MasterFields({
  value,
  onChange,
  errors = {},
  recordId,
}: {
  value: MasterInput;
  onChange: (value: MasterInput) => void;
  errors?: Errors;
  recordId?: string;
}) {
  const parties = useMasters((s) => s.parties);
  const inHouse = value.kind === "party" && recordId === IN_HOUSE_PARTY_ID;
  return (
    <div className="master-fields">
      <TextField
        label="Name"
        value={value.name}
        onChange={(name) => onChange({ ...value, name })}
        readOnly={inHouse}
        maxLength={value.kind === "quality" ? 60 : 120}
        error={errors.name}
        hint={inHouse ? "Built-in worker for your own dyeing." : undefined}
      />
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
              label="Mobile"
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
              <h3 className="font-medium">Delivery locations</h3>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  onChange({
                    ...value,
                    locations: [
                      ...value.locations,
                      {
                        id: crypto.randomUUID(),
                        name: "",
                        address: "",
                        isDefault: value.locations.length === 0,
                      },
                    ],
                  })
                }
              >
                <Plus className="size-4" aria-hidden />
                Add location
              </Button>
            </div>
            {value.locations.length === 0 && (
              <p className="text-xs text-muted-foreground">
                No delivery locations added.
              </p>
            )}
            {value.locations.map((location, index) => (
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
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    shape="circle"
                    aria-label={`Remove location ${index + 1}`}
                    onClick={() => {
                      const rows = value.locations.filter(
                        (row) => row.id !== location.id,
                      );
                      onChange({
                        ...value,
                        locations:
                          rows.length && !rows.some((row) => row.isDefault)
                            ? rows.map((row, i) => ({
                                ...row,
                                isDefault: i === 0,
                              }))
                            : rows,
                      });
                    }}
                  >
                    <X className="size-4" aria-hidden />
                  </Button>
                </div>
                <TextField
                  label="Location name"
                  value={location.name}
                  onChange={(name) =>
                    onChange({
                      ...value,
                      locations: value.locations.map((row) =>
                        row.id === location.id ? { ...row, name } : row,
                      ),
                    })
                  }
                  maxLength={120}
                  error={errors[`locations.${index}.name`]}
                />
                <TextField
                  label="Delivery address"
                  value={location.address}
                  onChange={(address) =>
                    onChange({
                      ...value,
                      locations: value.locations.map((row) =>
                        row.id === location.id ? { ...row, address } : row,
                      ),
                    })
                  }
                  multiline
                  maxLength={1000}
                  error={errors[`locations.${index}.address`]}
                />
              </div>
            ))}
            {errors.locations && <FieldError>{errors.locations}</FieldError>}
          </section>
        </>
      )}
      {value.kind === "color" && (
        <>
          <div className="master-field-grid">
            <TextField
              label="Color code"
              value={value.code}
              onChange={(code) => onChange({ ...value, code })}
              maxLength={40}
              error={errors.code}
            />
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
          </div>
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
            <div className="master-section-heading">
              <h3 className="font-medium">Dye recipes</h3>
              <Button
                size="sm"
                type="button"
                variant="outline"
                onClick={() =>
                  onChange({
                    ...value,
                    recipes: [
                      ...value.recipes,
                      {
                        id: crypto.randomUUID(),
                        version: 1,
                        yarnName: "",
                        yarnType: "",
                        timeMinutes: null,
                        temperatureC: null,
                        steps: "",
                        items: [{ name: "", gramsPerKg: 0 }],
                      },
                    ],
                  })
                }
              >
                <Plus className="size-4" aria-hidden />
                Add recipe
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Quantities are grams per kg of yarn. Saved recipe versions stay
              readable in History.
            </p>
            {value.recipes.map((recipe, index) => (
              <RecipeFields
                key={recipe.id}
                recipe={recipe}
                index={index}
                errors={errors}

                onChange={(next) =>
                  onChange({
                    ...value,
                    recipes: value.recipes.map((row) =>
                      row.id === recipe.id ? next : row,
                    ),
                  })
                }
                onRemove={() =>
                  onChange({
                    ...value,
                    recipes: value.recipes.filter(
                      (row) => row.id !== recipe.id,
                    ),
                  })
                }
              />
            ))}
          </section>
        </>
      )}
      {value.kind === "tare_item" && (
        <>
          <RegisterFilterField
            label="Item type"
            value={value.type}
            options={[
              { value: "tube", label: "Tube" },
              { value: "box", label: "Box" },
              { value: "bag", label: "Bag" },
            ]}
            onChange={(type) => onChange({ ...value, type })}
          />
          <TareWeightFields
            value={value.grams}
            onChange={(grams) => onChange({ ...value, grams })}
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
