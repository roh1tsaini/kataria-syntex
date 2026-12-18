import { memo, useCallback, useId, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, Trash } from "lucide-react";
import {
  DOSE_UNIT_LABEL,
  convertDoseText,
  doseTextFromGramsPerKg,
  formatDoseText,
  gramsPerKgFromDoseText,
  type DoseUnit,
} from "@kataria-syntex/shared/recipe-dose";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import { colorRecipeSaveSchema } from "@kataria-syntex/shared/color-recipe-save";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { randomId } from "@kataria-syntex/app-core/id";
import {
  saveColorRecipeEntry,
  deleteColorRecipeEntry,
} from "@kataria-syntex/app-core/operation-registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import { colorPickerOptions, qualityPickerOptions } from "@/lib/master-options";
import { useOperationSave } from "@/ui/hooks/use-operation-save";
import { OperationSaveRecovery } from "@/ui/components/operation-save-recovery";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { masterListQuery } from "@/lib/register-queries";
import {
  formatScaledWeight,
  parseNumberField,
  scaledWeightParts,
  useRecipeDoseUnit,
  type IngredientRole,
  type RecipeIngredientDraft,
} from "@/store/draft-workspaces";
import { useMasters } from "@/store/masters";
import { DyeSuggestionField } from "@/ui/components/dye-suggestion-field";
import { toast } from "@/ui/components/toast";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import { LoadingButton } from "@/ui/components/loading-button";
import { Checkbox } from "@/ui/components/ui/checkbox";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { PickerField, type PickerOption } from "@/ui/components/ui/picker";
import {
  focusFirstInvalid,
  RowSheetDialog,
  RowSummaryCard,
} from "@/ui/components/ui/row-sheet";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/ui/components/ui/select";
import { Textarea } from "@/ui/components/ui/textarea";
import { UnitSuffixInput } from "@/ui/components/suffix-input";
import { WorkPage } from "@/ui/components/work-page";
import { animateRowRemoval } from "@/ui/hooks/use-added-row-motion";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import "@/ui/styles/job-work.css";
import "@/ui/styles/draft-forms.css";
import { fmtInt } from "@kataria-syntex/shared/format";

type ColorRecord = Extract<MasterRecord, { kind: "color" }>;

function recipeShade(color: ColorRecord) {
  return { shadeName: color.name, shadeCode: color.code, isDark: color.isDark };
}

const ROLE_ITEMS: { value: IngredientRole; label: string }[] = [
  { value: "dye", label: "Dye" },
  { value: "auxiliary", label: "Auxiliary" },
  { value: "salt_alkali", label: "Salt / Alkali" },
  { value: "other", label: "Other" },
];

function roleLabel(role: IngredientRole): string {
  return ROLE_ITEMS.find((item) => item.value === role)?.label ?? "Dye";
}

type IngredientErrors = {
  name?: string;
  dose?: string;
};

/** A clean ingredient shares one empty errors object, so its memoized card
    keeps the same props while the rest of the form is edited. */
const EMPTY_ITEM_ERRORS: IngredientErrors = {};

const DOSE_UNITS: { value: DoseUnit; label: string }[] = [
  { value: "percent", label: "% on weight" },
  { value: "grams_per_kg", label: "g per kg" },
];

// Dose figures carry decimals, so they keep their own hoisted formatters: one
// instance for the session instead of one per rendered row.
const DOSE_PERCENT_FORMAT = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 3,
  maximumFractionDigits: 4,
});
const DOSE_GRAMS_FORMAT = new Intl.NumberFormat("en-IN", {
  maximumFractionDigits: 3,
});

/** A read-only dose: percent with three decimals, grams per kg as typed. */
function formatDose(gramsPerKg: number, unit: DoseUnit): string {
  return unit === "percent"
    ? DOSE_PERCENT_FORMAT.format(gramsPerKg / 10)
    : DOSE_GRAMS_FORMAT.format(gramsPerKg);
}

function createIngredient(): RecipeIngredientDraft {
  return {
    key: randomId(),
    name: "",
    role: "dye",
    dose: "",
  };
}

/** Grams per kg of yarn, or null when blank, invalid or not above zero. */
function gramsPerKgOf(
  row: RecipeIngredientDraft,
  unit: DoseUnit,
): number | null {
  const grams = gramsPerKgFromDoseText(row.dose, unit);
  return grams !== null && !Number.isNaN(grams) && grams > 0 ? grams : null;
}

function validateIngredient(
  row: RecipeIngredientDraft,
  unit: DoseUnit,
): IngredientErrors {
  const issues: IngredientErrors = {};
  if (!row.name.trim()) issues.name = "Enter a dye or chemical name.";
  if (gramsPerKgOf(row, unit) === null) {
    issues.dose = "Enter a dose above zero.";
  }
  return issues;
}

/** Shared dye/chemical row inputs for wide cards and the phone RowSheetDialog. */
function IngredientInputs({
  item,
  unit,
  batchKg,
  errors,
  onChange,
}: {
  item: RecipeIngredientDraft;
  unit: DoseUnit;
  batchKg: number | null;
  errors: IngredientErrors;
  onChange: (change: Partial<RecipeIngredientDraft>) => void;
}) {
  const roleLabelId = useId();
  const qtyId = useId();
  const gramsPerKg = gramsPerKgOf(item, unit);
  const scaled =
    batchKg !== null && gramsPerKg !== null
      ? scaledWeightParts(gramsPerKg * batchKg)
      : null;

  return (
    <div className="grid gap-(--space-grid)">
      <div className="draft-recipe-fields">
        <DyeSuggestionField
          label="Dye / chemical"
          value={item.name}
          error={errors.name}
          required
          onChange={(name) => onChange({ name })}
        />
        <Field>
          <FieldLabel id={roleLabelId}>Role</FieldLabel>
          <Select
            items={ROLE_ITEMS}
            value={item.role}
            onValueChange={(value) => {
              if (
                value === "dye" ||
                value === "auxiliary" ||
                value === "salt_alkali" ||
                value === "other"
              ) {
                onChange({ role: value });
              }
            }}
            sheetTitle="Ingredient role"
          >
            <SelectTrigger aria-labelledby={roleLabelId} layout="field">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ROLE_ITEMS.map((role) => (
                <SelectItem key={role.value} value={role.value}>
                  {role.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>

      <div className="job-field-grid">
        <Field data-invalid={Boolean(errors.dose) || undefined}>
          <FieldLabel htmlFor={qtyId} required>
            Dose
          </FieldLabel>
          <UnitSuffixInput
            id={qtyId}
            suffix={DOSE_UNIT_LABEL[unit]}
            inputMode="decimal"
            value={item.dose}
            required
            placeholder={unit === "percent" ? "0.000" : "0.00"}
            aria-invalid={Boolean(errors.dose) || undefined}
            aria-describedby={errors.dose ? `${qtyId}-error` : undefined}
            onChange={(dose) => onChange({ dose })}
            onBlur={() => {
              // The card form 0.000.500 settles to 0.500 once typed.
              const tidy = formatDoseText(item.dose, unit);
              if (tidy !== item.dose) onChange({ dose: tidy });
            }}
          />
          {errors.dose && (
            <FieldError id={`${qtyId}-error`}>{errors.dose}</FieldError>
          )}
        </Field>
        <Field>
          <FieldLabel>
            {batchKg !== null
              ? `For ${fmtInt(batchKg)} kg batch`
              : "Batch amount"}
          </FieldLabel>
          <div
            className="draft-derived-value"
            data-placeholder={!scaled ? "" : undefined}
            aria-live="polite"
          >
            <span>{scaled?.value ?? "-"}</span>
            <span className="draft-derived-unit">
              {scaled?.unit ?? (batchKg === null ? "Set batch weight" : "")}
            </span>
          </div>
        </Field>
      </div>
    </div>
  );
}

const IngredientRow = memo(function IngredientRow({
  item,
  index,
  canRemove,
  unit,
  batchKg,
  errors,
  onPatch,
  onRemove,
}: {
  item: RecipeIngredientDraft;
  index: number;
  canRemove: boolean;
  unit: DoseUnit;
  batchKg: number | null;
  errors: IngredientErrors;
  onPatch: (key: string, change: Partial<RecipeIngredientDraft>) => void;
  onRemove: (key: string) => void;
}) {
  const qtyId = useId();
  const gramsPerKg = gramsPerKgOf(item, unit);
  const scaled =
    batchKg !== null && gramsPerKg !== null
      ? scaledWeightParts(gramsPerKg * batchKg)
      : null;

  return (
    <tr className="entry-row" aria-label={`Ingredient ${index + 1}`}>
      <td>
        <span className="entry-row-index">{index + 1}</span>
      </td>
      <td className="[&_[data-slot=field-label]]:sr-only">
        <DyeSuggestionField
          label="Dye / chemical"
          accessibleLabel={`Dye / chemical for ingredient ${index + 1}`}
          value={item.name}
          error={errors.name}
          required
          onChange={(name) => onPatch(item.key, { name })}
        />
      </td>
      <td>
        <Select
          items={ROLE_ITEMS}
          value={item.role}
          onValueChange={(value) => {
            if (
              value === "dye" ||
              value === "auxiliary" ||
              value === "salt_alkali" ||
              value === "other"
            ) {
              onPatch(item.key, { role: value });
            }
          }}
          sheetTitle="Ingredient role"
        >
          <SelectTrigger
            aria-label={`Role for ingredient ${index + 1}`}
            layout="field"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ROLE_ITEMS.map((role) => (
              <SelectItem key={role.value} value={role.value}>
                {role.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </td>
      <td className="entry-cell-num">
        <UnitSuffixInput
          id={qtyId}
          suffix={DOSE_UNIT_LABEL[unit]}
          inputMode="decimal"
          value={item.dose}
          required
          placeholder={unit === "percent" ? "0.000" : "0.00"}
          aria-label={`Dose for ingredient ${index + 1}`}
          aria-invalid={Boolean(errors.dose) || undefined}
          aria-describedby={errors.dose ? `${qtyId}-error` : undefined}
          onChange={(dose) => onPatch(item.key, { dose })}
          onBlur={() => {
            // The card form 0.000.500 settles to 0.500 once typed.
            const tidy = formatDoseText(item.dose, unit);
            if (tidy !== item.dose) onPatch(item.key, { dose: tidy });
          }}
        />
        {errors.dose && (
          <FieldError id={`${qtyId}-error`}>{errors.dose}</FieldError>
        )}
      </td>
      <td>
        <div className="entry-cell-derived" aria-live="polite">
          {scaled ? `${scaled.value} ${scaled.unit}` : "-"}
        </div>
      </td>
      <td className="entry-cell-actions">
        {canRemove && (
          <button
            type="button"
            className="entry-row-remove"
            aria-label={`Remove ingredient ${index + 1}`}
            onClick={async (event) => {
              await animateRowRemoval(
                event.currentTarget.closest<HTMLElement>(".entry-row"),
              );
              onRemove(item.key);
            }}
          >
            <Trash aria-hidden />
          </button>
        )}
      </td>
    </tr>
  );
});

type IngredientSheetState = {
  key: string | null;
  draft: RecipeIngredientDraft;
  errors: IngredientErrors;
};

export function ColorRecipeForm({
  seedColor,
  seedRecipeId,
  onBack,
  onSaved,
  onDeleted,
}: {
  seedColor?: ColorRecord | null;
  seedRecipeId?: string | null;
  onBack: () => void;
  onSaved: () => void;
  onDeleted?: () => void;
}) {
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const canSave = canWork(user, "masters.manage");
  const operationSave = useOperationSave("color_recipe");
  const { save, locked, recovery } = operationSave;
  const { confirm, dialog: deleteDialog } = useConfirm();
  const [recipeId] = useState(() => seedRecipeId ?? randomId());

  const colorsQuery = useQuery({
    ...masterListQuery(account, "color"),
    enabled: Boolean(account),
  });
  const colors = useMemo(
    () =>
      (colorsQuery.data?.records ?? []).filter(
        (record): record is ColorRecord => record.kind === "color",
      ),
    [colorsQuery.data],
  );
  const colorOptions = useMemo<PickerOption[]>(
    () => colorPickerOptions(colors),
    [colors],
  );

  const seededRecipe = useMemo(() => {
    if (!seedColor) return null;
    if (seedRecipeId) {
      return (
        seedColor.recipes.find((recipe) => recipe.id === seedRecipeId) ?? null
      );
    }
    return null;
  }, [seedColor, seedRecipeId]);

  const [colorId, setColorId] = useState<string | null>(seedColor?.id ?? null);
  const [expectedShade] = useState(() =>
    seedColor ? recipeShade(seedColor) : undefined,
  );
  const [shadeName, setShadeName] = useState(seedColor?.name ?? "");
  const [shadeCode, setShadeCode] = useState(seedColor?.code ?? "");
  const [isDark, setIsDark] = useState(seedColor?.isDark ?? false);
  const [yarnName, setYarnName] = useState(seededRecipe?.yarnName ?? "");
  const [yarnType, setYarnType] = useState(seededRecipe?.yarnType ?? "");
  const [labDipRef, setLabDipRef] = useState(seededRecipe?.labDipRef ?? "");
  const qualities = useMasters((state) => state.qualities);
  const addQuality = useMasters((state) => state.addQuality);
  const qualityOptions = useMemo<PickerOption[]>(() => {
    const options: PickerOption[] = qualityPickerOptions(qualities);
    // An older recipe may name a yarn that is not in the quality list.
    const saved = seededRecipe?.yarnName.trim();
    if (saved && !options.some((option) => option.id === saved))
      options.unshift({ id: saved, name: saved });
    return options;
  }, [qualities, seededRecipe]);
  // Each open form keeps its own unit, so a hidden form never misreads its
  // typed doses when another form switches.
  const rememberedUnit = useRecipeDoseUnit((state) => state.unit);
  const rememberUnit = useRecipeDoseUnit((state) => state.setUnit);
  const [unit, setUnit] = useState<DoseUnit>(rememberedUnit);
  const [timeMinutes, setTimeMinutes] = useState(
    seededRecipe?.timeMinutes != null ? String(seededRecipe.timeMinutes) : "",
  );
  const [temperatureC, setTemperatureC] = useState(
    seededRecipe?.temperatureC != null ? String(seededRecipe.temperatureC) : "",
  );
  const [liquorRatio, setLiquorRatio] = useState(
    seededRecipe?.liquorRatio ?? "",
  );
  const [bathPh, setBathPh] = useState(seededRecipe?.bathPh ?? "");
  const [targetBatchKg, setTargetBatchKg] = useState(
    seededRecipe?.targetBatchKg?.toString() ?? "",
  );
  const [steps, setSteps] = useState(seededRecipe?.steps ?? "");
  const [items, setItems] = useState<RecipeIngredientDraft[]>(() => {
    if (seededRecipe?.items.length) {
      return seededRecipe.items.map((item) => ({
        key: randomId(),
        name: item.name,
        role: item.role ?? "dye",
        dose: doseTextFromGramsPerKg(item.gramsPerKg, unit),
      }));
    }
    // A new recipe starts with no ingredient on a phone, where every
    // ingredient is added through the row sheet, and with one ready row on
    // wide. Read the breakpoint directly so the first paint matches the
    // layout.
    const narrow =
      typeof window !== "undefined" &&
      window.matchMedia("(width < 768px)").matches;
    return narrow ? [] : [createIngredient()];
  });

  const [headerErrors, setHeaderErrors] = useState<{
    shadeName?: string;
    yarnName?: string;
    timeMinutes?: string;
    temperatureC?: string;
    targetBatchKg?: string;
  }>({});
  const [itemErrors, setItemErrors] = useState<
    Record<string, IngredientErrors>
  >({});
  const [itemsError, setItemsError] = useState<string | null>(null);
  const [itemSheet, setItemSheet] = useState<IngredientSheetState | null>(null);

  const snapshot = useMemo(
    () => [
      colorId,
      shadeName,
      shadeCode,
      isDark,
      yarnName,
      yarnType,
      labDipRef,
      timeMinutes,
      temperatureC,
      liquorRatio,
      bathPh,
      targetBatchKg,
      steps,
      // Compared as grams per kg, so switching the unit alone is not a change.
      items.map((row) => [
        row.name,
        row.role,
        gramsPerKgFromDoseText(row.dose, unit),
      ]),
    ],
    [
      colorId,
      shadeName,
      shadeCode,
      isDark,
      yarnName,
      yarnType,
      labDipRef,
      timeMinutes,
      temperatureC,
      liquorRatio,
      bathPh,
      targetBatchKg,
      steps,
      unit,
      items,
    ],
  );
  const [baseline] = useState(snapshot);
  const { requestBack, dialog } = useDiscardGuard(
    isSnapshotDirty(baseline, snapshot),
    onBack,
  );

  const phone = useFormFactor();
  const formRef = useRef<HTMLFormElement>(null);
  const shadeNameId = useId();
  const shadeCodeId = useId();
  const labDipId = useId();
  const yarnTypeId = useId();
  const timeId = useId();
  const tempId = useId();
  const liquorId = useId();
  const phId = useId();
  const batchId = useId();
  const stepsId = useId();
  const itemsErrorId = useId();

  const parsedBatchKg = parseNumberField(targetBatchKg);
  const validBatchKg =
    parsedBatchKg !== null && !Number.isNaN(parsedBatchKg) && parsedBatchKg > 0
      ? parsedBatchKg
      : null;

  // The batch total comes from the same unrounded amounts as each row, so
  // the rows and the total always agree.
  const summary = useMemo(() => {
    let exactGramsPerKg = 0;
    for (const row of items) exactGramsPerKg += gramsPerKgOf(row, unit) ?? 0;
    return {
      count: items.length,
      totalGramsPerKg: Math.round(exactGramsPerKg * 1000) / 1000,
      totalBatchGrams:
        validBatchKg !== null ? exactGramsPerKg * validBatchKg : null,
    };
  }, [items, unit, validBatchKg]);
  const batchTotal =
    summary.totalBatchGrams === null
      ? null
      : scaledWeightParts(summary.totalBatchGrams);

  const patchItem = useCallback(
    (key: string, change: Partial<RecipeIngredientDraft>) => {
      setItems((current) =>
        current.map((row) => (row.key === key ? { ...row, ...change } : row)),
      );
      setItemErrors((current) => {
        if (!current[key]) return current;
        const next = { ...current };
        delete next[key];
        return next;
      });
    },
    [],
  );

  const removeItem = useCallback((key: string) => {
    setItems((current) => current.filter((row) => row.key !== key));
    setItemErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }, []);

  const patchSheetDraft = useCallback(
    (change: Partial<RecipeIngredientDraft>) => {
      setItemSheet((current) => {
        if (!current) return current;
        const cleared = { ...current.errors };
        if ("name" in change) cleared.name = undefined;
        if ("dose" in change) cleared.dose = undefined;
        return {
          ...current,
          draft: { ...current.draft, ...change },
          errors: cleared,
        };
      });
    },
    [],
  );

  const commitItemSheet = () => {
    if (!itemSheet) return false;
    const issues = validateIngredient(itemSheet.draft, unit);
    if (Object.values(issues).some(Boolean)) {
      setItemSheet({ ...itemSheet, errors: issues });
      return false;
    }
    const { key, draft } = itemSheet;
    setItems((current) =>
      key === null
        ? [...current, draft]
        : current.map((row) => (row.key === key ? draft : row)),
    );
    // A committed ingredient means the list is no longer empty.
    setItemsError(null);
    if (key !== null) {
      setItemErrors((current) => {
        if (!current[key]) return current;
        const next = { ...current };
        delete next[key];
        return next;
      });
    }
    return true;
  };

  /**
   * Add & next commits the draft and leaves the island open on a fresh one,
   * so several ingredients are added without closing and reopening the sheet.
   */
  const commitItemAndNext = () => {
    if (!itemSheet) return;
    // A rejected draft keeps the island and its errors.
    if (!commitItemSheet()) return;
    setItemSheet({ key: null, draft: createIngredient(), errors: {} });
  };

  const switchUnit = (next: DoseUnit) => {
    if (next === unit) return;
    setItems((current) =>
      current.map((row) => ({
        ...row,
        dose: convertDoseText(row.dose, unit, next),
      })),
    );
    setItemSheet(
      (current) =>
        current && {
          ...current,
          draft: {
            ...current.draft,
            dose: convertDoseText(current.draft.dose, unit, next),
          },
        },
    );
    setUnit(next);
    rememberUnit(next);
  };

  const handleSubmit = () => {
    if (!canSave || locked) return;
    const nextHeader: {
      shadeName?: string;
      yarnName?: string;
      timeMinutes?: string;
      temperatureC?: string;
      targetBatchKg?: string;
    } = {};
    if (!shadeName.trim()) {
      nextHeader.shadeName = "Choose a color or enter a shade name.";
    }
    if (!yarnName.trim()) {
      nextHeader.yarnName = "Choose the denier / quality.";
    }
    const parsedTime = parseNumberField(timeMinutes);
    if (parsedTime !== null && (Number.isNaN(parsedTime) || parsedTime < 0)) {
      nextHeader.timeMinutes = "Enter zero or a valid time in minutes.";
    }
    const parsedTemp = parseNumberField(temperatureC);
    if (
      parsedTemp !== null &&
      (Number.isNaN(parsedTemp) || parsedTemp < 0 || parsedTemp > 300)
    ) {
      nextHeader.temperatureC = "Enter a temperature between 0 and 300 °C.";
    }
    if (
      parsedBatchKg !== null &&
      (Number.isNaN(parsedBatchKg) || parsedBatchKg <= 0)
    ) {
      nextHeader.targetBatchKg = "Enter a batch weight above zero.";
    }
    const nextItems: Record<string, IngredientErrors> = {};
    for (const row of items) {
      const issues = validateIngredient(row, unit);
      if (Object.values(issues).some(Boolean)) nextItems[row.key] = issues;
    }
    const nextItemsError =
      items.length === 0 ? "Add at least one dye or chemical." : null;
    setHeaderErrors(nextHeader);
    setItemErrors(nextItems);
    setItemsError(nextItemsError);
    if (
      Object.keys(nextHeader).length ||
      Object.keys(nextItems).length ||
      nextItemsError
    ) {
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }

    const parsed = colorRecipeSaveSchema.safeParse({
      colorId,
      expectedVersion: seededRecipe?.version ?? null,
      ...(expectedShade ? { expectedShade } : {}),
      shadeName,
      shadeCode,
      isDark,
      recipe: {
        id: recipeId,
        yarnName,
        yarnType,
        labDipRef,
        timeMinutes: parsedTime,
        temperatureC: parsedTemp,
        liquorRatio,
        bathPh,
        targetBatchKg: parsedBatchKg,
        steps,
        items: items.map(({ name, role, dose }) => ({
          name,
          role,
          gramsPerKg: gramsPerKgFromDoseText(dose, unit),
        })),
      },
    });
    if (!parsed.success) {
      // A group-level item problem (such as an empty list) belongs beside the
      // Add ingredient button, not only in a toast.
      const groupIssue = parsed.error.issues.find(
        (issue) => issue.path.join(".") === "recipe.items",
      );
      if (groupIssue) setItemsError(groupIssue.message);
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      toast.error("Check the recipe fields and ingredient quantities");
      return;
    }
    save(parsed.data, saveColorRecipeEntry, () => {
      refreshColors();
      toast.success(
        seededRecipe ? "Color recipe updated" : "Color recipe saved",
        {
          description: `${shadeName.trim()}${shadeCode.trim() ? ` · ${shadeCode.trim()}` : ""} · ${summary.count} ${summary.count === 1 ? "ingredient" : "ingredients"}`,
        },
      );
      onSaved();
    });
  };

  function refreshColors() {
    void Promise.all([
      appQueryClient.invalidateQueries({
        queryKey: ["master-list", account, "color"],
      }),
      appQueryClient.invalidateQueries({
        queryKey: ["master-register", account, "color"],
      }),
      appQueryClient.invalidateQueries({
        queryKey: ["master-detail", account, "color"],
      }),
    ]).catch(() => undefined);
  }

  function removeRecipe() {
    if (!seedColor || !seededRecipe || !canSave) return;
    void confirm({
      title: "Delete this recipe?",
      description:
        "The recipe moves to the Recycle bin. The shade and its other recipes stay in the Color book.",
      confirmLabel: "Delete recipe",
      destructive: true,
      onConfirm: async () => {
        try {
          await deleteColorRecipeEntry({
            colorId: seedColor.id,
            recipeId: seededRecipe.id,
            version: seededRecipe.version,
          });
          refreshColors();
          void appQueryClient
            .invalidateQueries({ queryKey: ["recycle-bin", account] })
            .catch(() => undefined);
          toast.success("Recipe moved to the Recycle bin");
          (onDeleted ?? onSaved)();
        } catch (error) {
          toast.error("Could not delete the recipe", {
            description: friendlyError(error),
          });
          throw error;
        }
      },
    });
  }

  return (
    <WorkPage
      id="color-recipe-form"
      width="standard"
      title={seedColor ? `Recipe for ${seedColor.name}` : "New color recipe"}
      onBack={requestBack}
      backDisabled={locked}
    >
      {dialog}
      {deleteDialog}
      <form
        ref={formRef}
        id="color-recipe-form-fields"
        className="work-page-form"
        noValidate
        inert={!canSave || locked}
        onSubmit={(event) => {
          if (event.target !== event.currentTarget) return;
          event.preventDefault();
          handleSubmit();
        }}
      >
        <div className="job-section">
          <h2 className="job-detail-title">Quality and shade</h2>
          <PickerField
            label="Denier / quality"
            value={yarnName.trim() || null}
            options={qualityOptions}
            placeholder="Choose quality"
            required
            addLabel="Add quality"
            onAdd={async (name) => (await addQuality(name)).name}
            error={headerErrors.yarnName}
            onChange={(name) => {
              setYarnName(name ?? "");
              setHeaderErrors((current) => ({
                ...current,
                yarnName: undefined,
              }));
            }}
          />
          {!seededRecipe && (
            <PickerField
              label="Color book shade"
              value={colorId}
              options={colorOptions}
              placeholder="Choose saved color"
              optional
              clearLabel="New / custom shade"
              onChange={(id) => {
                setColorId(id);
                if (!id) return;
                const chosen = colors.find((row) => row.id === id);
                if (!chosen) return;
                setShadeName(chosen.name);
                setShadeCode(chosen.code);
                setIsDark(chosen.isDark);
                // The shade's usual quality, else the one it was last dyed on.
                const lastQuality =
                  qualities.find(
                    (quality) => quality.id === chosen.defaultQualityId,
                  )?.name ?? chosen.recipes.at(-1)?.yarnName;
                const fillQuality = !yarnName.trim() && Boolean(lastQuality);
                if (fillQuality && lastQuality) setYarnName(lastQuality);
                setHeaderErrors((current) => ({
                  ...current,
                  shadeName: undefined,
                  yarnName: fillQuality ? undefined : current.yarnName,
                }));
              }}
            />
          )}
          <div className="job-field-grid">
            <Field data-invalid={Boolean(headerErrors.shadeName) || undefined}>
              <FieldLabel htmlFor={shadeNameId} required>
                Shade name
              </FieldLabel>
              <Input
                id={shadeNameId}
                value={shadeName}
                maxLength={120}
                placeholder="e.g. Off white"
                required
                aria-invalid={Boolean(headerErrors.shadeName) || undefined}
                aria-describedby={
                  headerErrors.shadeName ? `${shadeNameId}-error` : undefined
                }
                onChange={(event) => {
                  setShadeName(event.target.value);
                  setHeaderErrors((current) => ({
                    ...current,
                    shadeName: undefined,
                  }));
                }}
              />
              {headerErrors.shadeName && (
                <FieldError id={`${shadeNameId}-error`}>
                  {headerErrors.shadeName}
                </FieldError>
              )}
            </Field>
            <Field>
              <FieldLabel htmlFor={shadeCodeId}>Shade code</FieldLabel>
              <Input
                id={shadeCodeId}
                value={shadeCode}
                maxLength={40}
                className="tabular-nums"
                onChange={(event) => setShadeCode(event.target.value)}
              />
            </Field>
          </div>
          <div className="job-field-grid">
            <Field>
              <FieldLabel htmlFor={labDipId}>Lab-dip reference</FieldLabel>
              <Input
                id={labDipId}
                value={labDipRef}
                maxLength={40}
                placeholder="e.g. 115/10"
                className="tabular-nums"
                onChange={(event) => setLabDipRef(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={yarnTypeId}>Yarn type</FieldLabel>
              <Input
                id={yarnTypeId}
                value={yarnType}
                maxLength={60}
                placeholder="e.g. Polyester"
                onChange={(event) => setYarnType(event.target.value)}
              />
            </Field>
          </div>
          <label className="job-check">
            <Checkbox
              checked={isDark}
              onChange={(event) => setIsDark(event.target.checked)}
            />
            Dark color
          </label>
        </div>

        <div className="job-section">
          <h2 className="job-detail-title">Bath settings</h2>
          <div className="draft-pair-grid">
            <Field
              data-invalid={Boolean(headerErrors.timeMinutes) || undefined}
            >
              <FieldLabel htmlFor={timeId}>Time</FieldLabel>
              <UnitSuffixInput
                id={timeId}
                suffix="min"
                inputMode="decimal"
                value={timeMinutes}
                placeholder="e.g. 45"
                aria-invalid={Boolean(headerErrors.timeMinutes) || undefined}
                aria-describedby={
                  headerErrors.timeMinutes ? `${timeId}-error` : undefined
                }
                onChange={(value) => {
                  setTimeMinutes(value);
                  setHeaderErrors((current) => ({
                    ...current,
                    timeMinutes: undefined,
                  }));
                }}
              />
              {headerErrors.timeMinutes && (
                <FieldError id={`${timeId}-error`}>
                  {headerErrors.timeMinutes}
                </FieldError>
              )}
            </Field>
            <Field
              data-invalid={Boolean(headerErrors.temperatureC) || undefined}
            >
              <FieldLabel htmlFor={tempId}>Temperature</FieldLabel>
              <UnitSuffixInput
                id={tempId}
                suffix="°C"
                inputMode="decimal"
                value={temperatureC}
                placeholder="e.g. 130"
                aria-invalid={Boolean(headerErrors.temperatureC) || undefined}
                aria-describedby={
                  headerErrors.temperatureC ? `${tempId}-error` : undefined
                }
                onChange={(value) => {
                  setTemperatureC(value);
                  setHeaderErrors((current) => ({
                    ...current,
                    temperatureC: undefined,
                  }));
                }}
              />
              {headerErrors.temperatureC && (
                <FieldError id={`${tempId}-error`}>
                  {headerErrors.temperatureC}
                </FieldError>
              )}
            </Field>
            <Field>
              <FieldLabel htmlFor={liquorId}>Liquor ratio</FieldLabel>
              <Input
                id={liquorId}
                value={liquorRatio}
                maxLength={32}
                placeholder="e.g. 1:10"
                onChange={(event) => setLiquorRatio(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={phId}>Bath pH</FieldLabel>
              <Input
                id={phId}
                value={bathPh}
                maxLength={16}
                placeholder="e.g. 4.5"
                inputMode="decimal"
                className="tabular-nums"
                onChange={(event) => setBathPh(event.target.value)}
              />
            </Field>
          </div>
        </div>

        {/* The calculator is its own card between the bath fields and the
            ingredient list, so it states the base grid step on all four sides
            and its target figure never sits on the card's border. */}
        <section
          className="ui-surface draft-calc-card p-(--space-4)"
          aria-label="Batch calculator"
        >
          <div className="draft-calc-head">
            <h2 className="form-section-title">Batch calculator</h2>
            {validBatchKg !== null && (
              <Badge variant="default" className="status-badge">
                Scaling for {fmtInt(validBatchKg)} kg
              </Badge>
            )}
          </div>
          <div className="draft-calc-row">
            <Field
              data-invalid={Boolean(headerErrors.targetBatchKg) || undefined}
            >
              <FieldLabel htmlFor={batchId}>Target batch weight</FieldLabel>
              <UnitSuffixInput
                id={batchId}
                suffix="kg"
                inputMode="decimal"
                value={targetBatchKg}
                aria-invalid={Boolean(headerErrors.targetBatchKg) || undefined}
                aria-describedby={
                  headerErrors.targetBatchKg ? `${batchId}-error` : undefined
                }
                onChange={(value) => {
                  setTargetBatchKg(value);
                  setHeaderErrors((current) => ({
                    ...current,
                    targetBatchKg: undefined,
                  }));
                }}
              />
              {headerErrors.targetBatchKg && (
                <FieldError id={`${batchId}-error`}>
                  {headerErrors.targetBatchKg}
                </FieldError>
              )}
            </Field>
            <p className="draft-calc-hint">
              Shows how much of each dye and chemical this batch needs.
            </p>
          </div>
        </section>

        <div className="job-section">
          <div className="draft-row-head">
            <h2 className="job-detail-title">Dyes and chemicals</h2>
            <SlidingChoiceGroup
              role="group"
              aria-label="Dose unit"
              className="segmented-choice"
            >
              {DOSE_UNITS.map((option) => (
                <Button
                  key={option.value}
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-pressed={unit === option.value}
                  data-choice-item=""
                  onClick={() => switchUnit(option.value)}
                >
                  <SlidingChoiceIndicator active={unit === option.value} />
                  {option.label}
                </Button>
              ))}
            </SlidingChoiceGroup>
          </div>
          <div
            className="draft-totals-bar"
            aria-live="polite"
            aria-label="Formula summary"
          >
            <div className="draft-total-cell">
              <span className="draft-total-label">Ingredients</span>
              <span className="draft-total-value">{fmtInt(summary.count)}</span>
            </div>
            <div className="draft-total-cell">
              <span className="draft-total-label">Recipe total</span>
              <span className="draft-total-value">
                {formatDose(summary.totalGramsPerKg, unit)}{" "}
                <span className="draft-total-unit">
                  {DOSE_UNIT_LABEL[unit]}
                </span>
              </span>
            </div>
            {validBatchKg !== null && (
              <div className="draft-total-cell">
                <span className="draft-total-label">
                  For {fmtInt(validBatchKg)} kg batch
                </span>
                <span className="draft-total-value">
                  {batchTotal ? (
                    <>
                      {batchTotal.value}{" "}
                      <span className="draft-total-unit">
                        {batchTotal.unit}
                      </span>
                    </>
                  ) : (
                    "-"
                  )}
                </span>
              </div>
            )}
          </div>

          {phone ? (
            <>
              {items.map((item, index) => {
                const grams = gramsPerKgOf(item, unit);
                const scaledGrams =
                  validBatchKg !== null && grams !== null
                    ? grams * validBatchKg
                    : null;
                const firstError = Object.values(
                  itemErrors[item.key] ?? EMPTY_ITEM_ERRORS,
                ).find(Boolean);
                const blank = !item.name.trim() && !item.dose.trim();
                return (
                  <RowSummaryCard
                    key={item.key}
                    title={item.name.trim() || `Ingredient ${index + 1}`}
                    label={`Ingredient ${index + 1}`}
                    status={
                      <Badge variant="secondary" className="status-badge">
                        {roleLabel(item.role)}
                      </Badge>
                    }
                    quantity={
                      grams !== null
                        ? {
                            value: formatDose(grams, unit),
                            unit: DOSE_UNIT_LABEL[unit],
                          }
                        : null
                    }
                    facts={
                      blank
                        ? []
                        : [
                            scaledGrams !== null && validBatchKg !== null
                              ? `${formatScaledWeight(scaledGrams)} for ${fmtInt(validBatchKg)} kg batch`
                              : grams !== null
                                ? "No batch weight set"
                                : "Dose not entered yet",
                          ]
                    }
                    emptyText="Dye or chemical not chosen yet"
                    error={firstError}
                    editLabel={`Edit ingredient ${index + 1}`}
                    onEdit={() =>
                      setItemSheet({
                        key: item.key,
                        draft: item,
                        errors: itemErrors[item.key] ?? EMPTY_ITEM_ERRORS,
                      })
                    }
                    removeLabel={`Remove ingredient ${index + 1}`}
                    // On a phone even the last ingredient can be removed,
                    // back to the empty Add ingredient state.
                    onRemove={() => removeItem(item.key)}
                  />
                );
              })}
              {itemsError && (
                <FieldError id={itemsErrorId}>{itemsError}</FieldError>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="self-start"
                aria-invalid={itemsError ? true : undefined}
                aria-describedby={itemsError ? itemsErrorId : undefined}
                onClick={() => {
                  const next = createIngredient();
                  setItemSheet({ key: null, draft: next, errors: {} });
                }}
              >
                <Plus aria-hidden />
                Add ingredient
              </Button>
            </>
          ) : (
            <>
              <div className="entry-table-wrap">
                <table className="entry-table" aria-label="Dyes and chemicals">
                  <thead>
                    <tr>
                      <th scope="col">#</th>
                      <th scope="col" className="entry-th-required">
                        Dye / chemical
                      </th>
                      <th scope="col">Role</th>
                      <th
                        scope="col"
                        className="entry-th-required entry-th-num entry-col-dose"
                      >
                        Dose ({DOSE_UNIT_LABEL[unit]})
                      </th>
                      <th scope="col" className="entry-th-num">
                        {validBatchKg !== null
                          ? `For ${fmtInt(validBatchKg)} kg batch`
                          : "Batch amount"}
                      </th>
                      <th scope="col" className="entry-th-actions">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item, index) => (
                      <IngredientRow
                        key={item.key}
                        item={item}
                        index={index}
                        canRemove={items.length > 1}
                        unit={unit}
                        batchKg={validBatchKg}
                        errors={itemErrors[item.key] ?? EMPTY_ITEM_ERRORS}
                        onPatch={patchItem}
                        onRemove={removeItem}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
              {itemsError && (
                <FieldError id={itemsErrorId}>{itemsError}</FieldError>
              )}
              <div className="entry-table-toolbar">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-invalid={itemsError ? true : undefined}
                  aria-describedby={itemsError ? itemsErrorId : undefined}
                  onClick={() => {
                    const next = createIngredient();
                    setItems((current) => [...current, next]);
                    setItemsError(null);
                  }}
                >
                  <Plus aria-hidden />
                  Add ingredient
                </Button>
              </div>
            </>
          )}
        </div>

        <Field>
          <FieldLabel htmlFor={stepsId}>Steps</FieldLabel>
          <Textarea
            id={stepsId}
            rows={3}
            maxLength={4000}
            value={steps}
            placeholder="Dyeing stages, dosing order or wash-off notes"
            onChange={(event) => setSteps(event.target.value)}
          />
          <FieldDescription>
            Saved with the recipe in the Color book.
          </FieldDescription>
        </Field>

        {phone && (
          <RowSheetDialog
            open={itemSheet !== null}
            onOpenChange={(open) => {
              if (!open) setItemSheet(null);
            }}
            title={
              itemSheet?.key == null
                ? "Add ingredient"
                : `Edit ingredient ${items.findIndex((row) => row.key === itemSheet.key) + 1}`
            }
            description="Choose a dye or chemical and its dose on the weight of yarn."
            submitLabel={
              itemSheet?.key == null ? "Add ingredient" : "Save changes"
            }
            onSubmit={commitItemSheet}
          >
            {itemSheet && (
              <IngredientInputs
                item={itemSheet.draft}
                unit={unit}
                batchKg={validBatchKg}
                errors={itemSheet.errors}
                onChange={patchSheetDraft}
              />
            )}
            {itemSheet?.key === null && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={commitItemAndNext}
              >
                <Plus aria-hidden />
                Add &amp; next
              </Button>
            )}
          </RowSheetDialog>
        )}
      </form>

      {recovery && <ScreenNotice tone="error">{recovery.message}</ScreenNotice>}
      <div className="work-page-actions">
        {canSave && <OperationSaveRecovery {...operationSave} />}
        {canSave && !recovery && seededRecipe && (
          <Button
            variant="destructive-outline"
            type="button"
            onClick={removeRecipe}
            disabled={locked}
            className="md:mr-auto"
          >
            <Trash aria-hidden />
            <span>Delete recipe</span>
          </Button>
        )}
        {canSave && !recovery && (
          <LoadingButton
            type="submit"
            form="color-recipe-form-fields"
            loading={operationSave.busy === "write"}
            disabled={locked}
          >
            Save recipe
          </LoadingButton>
        )}
      </div>
    </WorkPage>
  );
}
