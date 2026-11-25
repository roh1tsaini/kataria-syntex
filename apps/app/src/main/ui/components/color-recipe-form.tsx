import { memo, useCallback, useId, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import type { MasterRecord } from "@kataria-syntex/shared";
import { useAuth } from "@kataria-syntex/app-core";
import { registerAccountKey } from "@/lib/query";
import { masterListQuery } from "@/lib/register-queries";
import {
  formatScaledWeight,
  parseNumberField,
  scaledWeightParts,
  useDraftWorkspaces,
  type ColorRecipeDraft,
  type IngredientRole,
  type RecipeIngredientDraft,
} from "@/store/draft-workspaces";
import { DyeSuggestionField } from "@/ui/components/dye-suggestion-field";
import { toast } from "@/ui/components/toast";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import { Checkbox } from "@/ui/components/ui/checkbox";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { PickerField, type PickerOption } from "@/ui/components/ui/picker";
import { RowSheetDialog, RowSummaryCard } from "@/ui/components/ui/row-sheet";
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
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import "@/ui/styles/job-work.css";
import "@/ui/styles/draft-forms.css";

type ColorRecord = Extract<MasterRecord, { kind: "color" }>;

const ROLE_ITEMS: { value: IngredientRole; label: string }[] = [
  { value: "dye", label: "Dye" },
  { value: "auxiliary", label: "Auxiliary" },
  { value: "salt_alkali", label: "Salt / Alkali" },
  { value: "other", label: "Other" },
];

export function roleLabel(role: IngredientRole): string {
  return ROLE_ITEMS.find((item) => item.value === role)?.label ?? "Dye";
}

type IngredientErrors = {
  name?: string;
  gramsPerKg?: string;
};

function createIngredient(): RecipeIngredientDraft {
  return {
    key: crypto.randomUUID(),
    name: "",
    role: "dye",
    gramsPerKg: "",
  };
}

/** Grams per kg of yarn, or null when blank, invalid or not above zero. */
function gramsPerKgOf(row: RecipeIngredientDraft): number | null {
  const grams = parseNumberField(row.gramsPerKg);
  return grams !== null && !Number.isNaN(grams) && grams > 0 ? grams : null;
}

function validateIngredient(row: RecipeIngredientDraft): IngredientErrors {
  const issues: IngredientErrors = {};
  if (!row.name.trim()) issues.name = "Enter a dye or chemical name.";
  const grams = parseNumberField(row.gramsPerKg);
  if (grams === null || Number.isNaN(grams) || grams <= 0) {
    issues.gramsPerKg = "Enter a quantity above zero.";
  }
  return issues;
}

/** Shared dye/chemical row inputs for wide cards and the phone RowSheetDialog. */
function IngredientInputs({
  item,
  batchKg,
  errors,
  onChange,
}: {
  item: RecipeIngredientDraft;
  batchKg: number | null;
  errors: IngredientErrors;
  onChange: (change: Partial<RecipeIngredientDraft>) => void;
}) {
  const roleLabelId = useId();
  const qtyId = useId();
  const gramsPerKg = gramsPerKgOf(item);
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
        <Field data-invalid={Boolean(errors.gramsPerKg) || undefined}>
          <FieldLabel htmlFor={qtyId}>Quantity</FieldLabel>
          <UnitSuffixInput
            id={qtyId}
            suffix="g/kg"
            inputMode="decimal"
            value={item.gramsPerKg}
            placeholder="0.00"
            aria-invalid={Boolean(errors.gramsPerKg) || undefined}
            aria-describedby={errors.gramsPerKg ? `${qtyId}-error` : undefined}
            onChange={(gramsPerKgValue) =>
              onChange({ gramsPerKg: gramsPerKgValue })
            }
          />
          {errors.gramsPerKg && (
            <FieldError id={`${qtyId}-error`}>{errors.gramsPerKg}</FieldError>
          )}
        </Field>
        <Field>
          <FieldLabel>
            {batchKg !== null
              ? `For ${batchKg.toLocaleString("en-IN")} kg batch`
              : "Batch amount"}
          </FieldLabel>
          <div className="draft-derived-value" aria-live="polite">
            <span>{scaled?.value ?? "—"}</span>
            <span className="draft-derived-unit">
              {scaled?.unit ?? (batchKg === null ? "Set batch weight" : "")}
            </span>
          </div>
        </Field>
      </div>
    </div>
  );
}

const IngredientCard = memo(function IngredientCard({
  item,
  index,
  canRemove,
  batchKg,
  errors,
  onPatch,
  onRemove,
}: {
  item: RecipeIngredientDraft;
  index: number;
  canRemove: boolean;
  batchKg: number | null;
  errors: IngredientErrors;
  onPatch: (key: string, change: Partial<RecipeIngredientDraft>) => void;
  onRemove: (key: string) => void;
}) {
  return (
    <section className="job-batch" aria-label={`Ingredient ${index + 1}`}>
      <div className="draft-row-head">
        <div className="draft-row-title">
          <h3 className="form-section-title">Ingredient {index + 1}</h3>
          <Badge variant="secondary" className="status-badge">
            {roleLabel(item.role)}
          </Badge>
        </div>
        {canRemove && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Remove ingredient ${index + 1}`}
            onClick={() => onRemove(item.key)}
          >
            <Trash2 className="size-4" aria-hidden />
            Remove
          </Button>
        )}
      </div>
      <IngredientInputs
        item={item}
        batchKg={batchKg}
        errors={errors}
        onChange={(change) => onPatch(item.key, change)}
      />
    </section>
  );
});

type IngredientSheetState = {
  key: string | null;
  draft: RecipeIngredientDraft;
  errors: IngredientErrors;
};

export function ColorRecipeForm({
  initialDraft,
  seedColor,
  seedRecipeId,
  onBack,
  onSaved,
}: {
  initialDraft: ColorRecipeDraft | null;
  seedColor?: ColorRecord | null;
  seedRecipeId?: string | null;
  onBack: () => void;
  onSaved: () => void;
}) {
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const saveRecipeDraft = useDraftWorkspaces((state) => state.saveRecipeDraft);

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
    () =>
      [...colors]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((color) => ({
          id: color.id,
          name: color.code ? `${color.name} · ${color.code}` : color.name,
        })),
    [colors],
  );

  const seededRecipe = useMemo(() => {
    if (!seedColor) return null;
    if (seedRecipeId) {
      return (
        seedColor.recipes.find((recipe) => recipe.id === seedRecipeId) ?? null
      );
    }
    return seedColor.recipes[0] ?? null;
  }, [seedColor, seedRecipeId]);

  const [colorId, setColorId] = useState<string | null>(
    initialDraft?.colorId ?? seedColor?.id ?? null,
  );
  const [shadeName, setShadeName] = useState(
    initialDraft?.shadeName ?? seedColor?.name ?? "",
  );
  const [shadeCode, setShadeCode] = useState(
    initialDraft?.shadeCode ?? seedColor?.code ?? "",
  );
  const [isDark, setIsDark] = useState(
    initialDraft?.isDark ?? seedColor?.isDark ?? false,
  );
  const [yarnName, setYarnName] = useState(
    initialDraft?.yarnName ?? seededRecipe?.yarnName ?? "",
  );
  const [yarnType, setYarnType] = useState(
    initialDraft?.yarnType ?? seededRecipe?.yarnType ?? "",
  );
  const [timeMinutes, setTimeMinutes] = useState(
    initialDraft?.timeMinutes ??
      (seededRecipe?.timeMinutes != null
        ? String(seededRecipe.timeMinutes)
        : ""),
  );
  const [temperatureC, setTemperatureC] = useState(
    initialDraft?.temperatureC ??
      (seededRecipe?.temperatureC != null
        ? String(seededRecipe.temperatureC)
        : ""),
  );
  const [liquorRatio, setLiquorRatio] = useState(
    initialDraft?.liquorRatio ?? "",
  );
  const [bathPh, setBathPh] = useState(initialDraft?.bathPh ?? "");
  const [targetBatchKg, setTargetBatchKg] = useState(
    initialDraft?.targetBatchKg ?? "",
  );
  const [steps, setSteps] = useState(
    initialDraft?.steps ?? seededRecipe?.steps ?? "",
  );
  const [items, setItems] = useState<RecipeIngredientDraft[]>(() => {
    if (initialDraft?.items.length) return initialDraft.items;
    if (seededRecipe?.items.length) {
      return seededRecipe.items.map((item) => ({
        key: crypto.randomUUID(),
        name: item.name,
        role: "dye" as const,
        gramsPerKg: String(item.gramsPerKg),
      }));
    }
    return [createIngredient()];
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
  const [itemSheet, setItemSheet] = useState<IngredientSheetState | null>(null);

  const snapshot = JSON.stringify([
    colorId,
    shadeName,
    shadeCode,
    isDark,
    yarnName,
    yarnType,
    timeMinutes,
    temperatureC,
    liquorRatio,
    bathPh,
    targetBatchKg,
    steps,
    items,
  ]);
  const [baseline] = useState(snapshot);
  const { requestBack, dialog } = useDiscardGuard(
    snapshot !== baseline,
    onBack,
  );

  const phone = useFormFactor();
  const shadeNameId = useId();
  const shadeCodeId = useId();
  const yarnNameId = useId();
  const yarnTypeId = useId();
  const timeId = useId();
  const tempId = useId();
  const liquorId = useId();
  const phId = useId();
  const batchId = useId();
  const stepsId = useId();

  const parsedBatchKg = parseNumberField(targetBatchKg);
  const validBatchKg =
    parsedBatchKg !== null && !Number.isNaN(parsedBatchKg) && parsedBatchKg > 0
      ? parsedBatchKg
      : null;

  // The batch total comes from the same unrounded amounts as each row, so
  // the rows and the total always agree.
  const summary = useMemo(() => {
    let exactGramsPerKg = 0;
    for (const row of items) exactGramsPerKg += gramsPerKgOf(row) ?? 0;
    return {
      count: items.length,
      totalGramsPerKg: Math.round(exactGramsPerKg * 1000) / 1000,
      totalBatchGrams:
        validBatchKg !== null ? exactGramsPerKg * validBatchKg : null,
    };
  }, [items, validBatchKg]);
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
        if ("gramsPerKg" in change) cleared.gramsPerKg = undefined;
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
    const issues = validateIngredient(itemSheet.draft);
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

  const handleSubmit = () => {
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
      nextHeader.yarnName = "Enter the yarn or raw material name.";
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
      const issues = validateIngredient(row);
      if (Object.values(issues).some(Boolean)) nextItems[row.key] = issues;
    }
    setHeaderErrors(nextHeader);
    setItemErrors(nextItems);
    if (Object.keys(nextHeader).length || Object.keys(nextItems).length) return;

    saveRecipeDraft({
      id: initialDraft?.id ?? crypto.randomUUID(),
      colorId,
      shadeName: shadeName.trim(),
      shadeCode: shadeCode.trim(),
      isDark,
      yarnName: yarnName.trim(),
      yarnType: yarnType.trim(),
      timeMinutes: timeMinutes.trim(),
      temperatureC: temperatureC.trim(),
      liquorRatio: liquorRatio.trim(),
      bathPh: bathPh.trim(),
      targetBatchKg: targetBatchKg.trim(),
      steps: steps.trim(),
      items,
      totalGramsPerKg: summary.totalGramsPerKg,
      updatedAt: new Date().toISOString(),
    });
    toast.success(
      initialDraft ? "Color recipe draft updated" : "Color recipe draft saved",
      {
        description: `${shadeName.trim()}${shadeCode.trim() ? ` · ${shadeCode.trim()}` : ""} · ${summary.count} ${summary.count === 1 ? "ingredient" : "ingredients"}`,
      },
    );
    onSaved();
  };

  return (
    <WorkPage
      id="color-recipe-form"
      width="form"
      title={
        initialDraft
          ? `Edit recipe for ${initialDraft.shadeName}`
          : seedColor
            ? `Recipe for ${seedColor.name}`
            : "New color recipe"
      }
      description="Set the shade, bath settings and each dye or chemical. Batch amounts update as you type."
      onBack={requestBack}
    >
      {dialog}
      <form
        id="color-recipe-form-fields"
        className="work-page-form"
        noValidate
        onSubmit={(event) => {
          if (event.target !== event.currentTarget) return;
          event.preventDefault();
          handleSubmit();
        }}
      >
        <div className="job-section">
          <h2 className="job-detail-title">Shade and yarn</h2>
          <PickerField
            label="Color book shade"
            value={colorId}
            options={colorOptions}
            placeholder="Choose a saved color or type a new shade below"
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
              setHeaderErrors((current) => ({
                ...current,
                shadeName: undefined,
              }));
            }}
          />
          <div className="job-field-grid">
            <Field data-invalid={Boolean(headerErrors.shadeName) || undefined}>
              <FieldLabel htmlFor={shadeNameId}>Shade name</FieldLabel>
              <Input
                id={shadeNameId}
                value={shadeName}
                maxLength={120}
                placeholder="Maroon"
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
                placeholder="Optional"
                className="font-mono tracking-(--tracking-code)"
                onChange={(event) => setShadeCode(event.target.value)}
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
          <div className="job-field-grid">
            <Field data-invalid={Boolean(headerErrors.yarnName) || undefined}>
              <FieldLabel htmlFor={yarnNameId}>Yarn / raw material</FieldLabel>
              <Input
                id={yarnNameId}
                value={yarnName}
                maxLength={120}
                placeholder="150/48 textured polyester"
                aria-invalid={Boolean(headerErrors.yarnName) || undefined}
                aria-describedby={
                  headerErrors.yarnName ? `${yarnNameId}-error` : undefined
                }
                onChange={(event) => {
                  setYarnName(event.target.value);
                  setHeaderErrors((current) => ({
                    ...current,
                    yarnName: undefined,
                  }));
                }}
              />
              {headerErrors.yarnName && (
                <FieldError id={`${yarnNameId}-error`}>
                  {headerErrors.yarnName}
                </FieldError>
              )}
            </Field>
            <Field>
              <FieldLabel htmlFor={yarnTypeId}>Yarn type</FieldLabel>
              <Input
                id={yarnTypeId}
                value={yarnType}
                maxLength={60}
                placeholder="Polyester or viscose"
                onChange={(event) => setYarnType(event.target.value)}
              />
            </Field>
          </div>
        </div>

        <div className="job-section">
          <h2 className="job-detail-title">Bath settings</h2>
          <div className="job-field-grid">
            <Field
              data-invalid={Boolean(headerErrors.timeMinutes) || undefined}
            >
              <FieldLabel htmlFor={timeId}>Time</FieldLabel>
              <UnitSuffixInput
                id={timeId}
                suffix="min"
                inputMode="decimal"
                value={timeMinutes}
                placeholder="45"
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
                placeholder="130"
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
                placeholder="1:10"
                onChange={(event) => setLiquorRatio(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={phId}>Bath pH</FieldLabel>
              <Input
                id={phId}
                value={bathPh}
                maxLength={16}
                placeholder="4.5"
                inputMode="decimal"
                className="tabular-nums"
                onChange={(event) => setBathPh(event.target.value)}
              />
            </Field>
          </div>
        </div>

        <section
          className="ui-surface draft-calc-card"
          aria-label="Batch calculator"
        >
          <div className="draft-calc-head">
            <h2 className="form-section-title">Batch calculator</h2>
            {validBatchKg !== null && (
              <Badge variant="default" className="status-badge">
                Scaling for {validBatchKg.toLocaleString("en-IN")} kg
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
                placeholder="Optional"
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
              Shows how much of each dye and chemical this batch needs. The
              recipe itself stays in grams per kg.
            </p>
          </div>
        </section>

        <div className="job-section">
          <h2 className="job-detail-title">Dyes and chemicals</h2>
          <div
            className="draft-totals-bar"
            aria-live="polite"
            aria-label="Formula summary"
          >
            <div className="draft-total-cell">
              <span className="draft-total-label">Ingredients</span>
              <span className="draft-total-value">
                {summary.count.toLocaleString("en-IN")}
              </span>
            </div>
            <div className="draft-total-cell">
              <span className="draft-total-label">Recipe total</span>
              <span className="draft-total-value">
                {summary.totalGramsPerKg.toLocaleString("en-IN", {
                  maximumFractionDigits: 3,
                })}{" "}
                <span className="draft-total-unit">g/kg</span>
              </span>
            </div>
            {validBatchKg !== null && (
              <div className="draft-total-cell">
                <span className="draft-total-label">
                  For {validBatchKg.toLocaleString("en-IN")} kg batch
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
                    "—"
                  )}
                </span>
              </div>
            )}
          </div>

          {phone
            ? items.map((item, index) => {
                const grams = gramsPerKgOf(item);
                const scaledGrams =
                  validBatchKg !== null && grams !== null
                    ? grams * validBatchKg
                    : null;
                const firstError = Object.values(
                  itemErrors[item.key] ?? {},
                ).find(Boolean);
                const blank = !item.name.trim() && !item.gramsPerKg.trim();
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
                            value: grams.toLocaleString("en-IN", {
                              maximumFractionDigits: 3,
                            }),
                            unit: "g/kg",
                          }
                        : null
                    }
                    facts={
                      blank
                        ? []
                        : [
                            scaledGrams !== null && validBatchKg !== null
                              ? `${formatScaledWeight(scaledGrams)} for ${validBatchKg.toLocaleString("en-IN")} kg batch`
                              : grams !== null
                                ? "No batch weight set"
                                : "Quantity not entered yet",
                          ]
                    }
                    emptyText="Dye or chemical not chosen yet"
                    error={firstError}
                    editLabel={`Edit ingredient ${index + 1}`}
                    onEdit={() =>
                      setItemSheet({
                        key: item.key,
                        draft: item,
                        errors: itemErrors[item.key] ?? {},
                      })
                    }
                    removeLabel={`Remove ingredient ${index + 1}`}
                    onRemove={
                      items.length > 1 ? () => removeItem(item.key) : undefined
                    }
                  />
                );
              })
            : items.map((item, index) => (
                <IngredientCard
                  key={item.key}
                  item={item}
                  index={index}
                  canRemove={items.length > 1}
                  batchKg={validBatchKg}
                  errors={itemErrors[item.key] ?? {}}
                  onPatch={patchItem}
                  onRemove={removeItem}
                />
              ))}

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => {
              const next = createIngredient();
              if (phone) {
                setItemSheet({ key: null, draft: next, errors: {} });
              } else {
                setItems((current) => [...current, next]);
              }
            }}
          >
            <Plus className="size-4" aria-hidden />
            Add ingredient
          </Button>
        </div>

        <Field>
          <FieldLabel htmlFor={stepsId}>Steps</FieldLabel>
          <Textarea
            id={stepsId}
            rows={3}
            maxLength={4000}
            value={steps}
            placeholder="Optional dyeing stages, dosing order or wash-off notes"
            onChange={(event) => setSteps(event.target.value)}
          />
          <FieldDescription>
            Saved with this draft. The Color book in Masters does not change.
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
            description="Choose a dye or chemical and its grams per kg of yarn."
            submitLabel={
              itemSheet?.key == null ? "Add ingredient" : "Save changes"
            }
            onSubmit={commitItemSheet}
          >
            {itemSheet && (
              <IngredientInputs
                item={itemSheet.draft}
                batchKg={validBatchKg}
                errors={itemSheet.errors}
                onChange={patchSheetDraft}
              />
            )}
          </RowSheetDialog>
        )}
      </form>

      <div className="work-page-actions">
        <Button type="submit" form="color-recipe-form-fields">
          Save recipe draft
        </Button>
      </div>
    </WorkPage>
  );
}
