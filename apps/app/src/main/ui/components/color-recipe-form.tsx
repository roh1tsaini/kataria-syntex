import { Suspense, useId, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Pipette } from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import {
  colorRecipeInputSchema,
  colorRecipeLabel,
  type ColorRecipeInput,
  type ColorRecipeRecord,
} from "@kataria-syntex/shared/color-recipes";
import {
  colorRecipesKey,
  createColorRecipe,
  updateColorRecipe,
} from "@/lib/color-recipes-api";
import { lazyRoute } from "@/lib/lazy-route";
import { colorPickerOptions } from "@/lib/master-options";
import { masterListQuery } from "@/lib/masters-api";
import { warmLater } from "@/lib/warm-code";
import { useMasters } from "@/store/masters";
import { useCameraScanSupported } from "@/ui/hooks/use-camera-available";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import { slashTitle } from "./heading-text";
import { LoadingButton } from "./loading-button";
import { ScreenNotice } from "./screen-notice";
import { Button } from "./ui/button";
import { Field, FieldLabel } from "./ui/field";
import { LazyLoadBoundary } from "./ui/lazy-boundary";
import { LazyOverlayError } from "./ui/lazy-overlay-error";
import { PickerField, type PickerOption } from "./ui/picker";
import { focusFirstInvalid } from "./ui/row-sheet";
import { Textarea } from "./ui/textarea";
import { WorkPage } from "./work-page";
import { YarnSwatch } from "./yarn-swatch";
import "@/ui/styles/job-work.css";
import "@/ui/styles/color-recipes.css";

const YarnColorScannerDialog = lazyRoute(() =>
  import("@/ui/components/yarn-color-scanner-dialog").then((module) => ({
    default: module.YarnColorScannerDialog,
  })),
);
warmLater(YarnColorScannerDialog.preload);
const preloadScanner = () => {
  void YarnColorScannerDialog.preload().catch(() => {});
};

type RecipeFieldErrors = {
  qualityId?: string;
  colorId?: string;
  note?: string;
};

/**
 * Add or edit one color recipe: required denier and color pickers, optional
 * yarn swatch (with phone-only camera/photo scanning) and optional note.
 */
export function ColorRecipeFormPage({
  record,
  account,
  onBack,
  onSaved,
}: {
  /** Null adds a new recipe; a record edits it. */
  record: ColorRecipeRecord | null;
  account: string | null;
  onBack: () => void;
  onSaved: (item: ColorRecipeRecord, editing: boolean) => void;
}) {
  const [qualityId, setQualityId] = useState<string | null>(
    record?.qualityId ?? null,
  );
  const [colorId, setColorId] = useState<string | null>(
    record?.colorId ?? null,
  );
  const [note, setNote] = useState(record?.note ?? "");
  const [swatchHex, setSwatchHex] = useState<string | null>(
    record?.swatchHex ?? null,
  );
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerRetry, setScannerRetry] = useState(0);
  const scanSupported = useCameraScanSupported();
  const [fieldErrors, setFieldErrors] = useState<RecipeFieldErrors>({});
  const [notice, setNotice] = useState<string | null>(null);
  const pending = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const scanButtonRef = useRef<HTMLButtonElement | null>(null);
  const formId = useId();
  const noteId = useId();
  const swatchLabelId = useId();
  const [baseline] = useState(() =>
    JSON.stringify([
      record?.qualityId ?? null,
      record?.colorId ?? null,
      record?.note ?? "",
      record?.swatchHex ?? null,
    ]),
  );
  const saveMutation = useMutation({
    mutationKey: [...colorRecipesKey(account), "save"],
    mutationFn: (input: ColorRecipeInput) =>
      record === null
        ? createColorRecipe(input)
        : updateColorRecipe(record.id, input),
  });
  const saving = saveMutation.isPending;
  usePendingSaveGuard(saving);
  const { requestBack, dialog } = useDiscardGuard(
    JSON.stringify([qualityId, colorId, note, swatchHex]) !== baseline,
    onBack,
  );
  const title = record
    ? slashTitle(colorRecipeLabel(record), "Edit")
    : "Add recipe";

  const qualities = useMasters((state) => state.qualities);
  const mastersLoaded = useMasters((state) => state.loaded);
  const qualityOptions = useMemo<PickerOption[]>(() => {
    const options = [...qualities]
      .sort((a, b) =>
        a.name.localeCompare(b.name, "en-IN", {
          numeric: true,
          sensitivity: "base",
        }),
      )
      .map((quality) => ({ id: quality.id, name: quality.name }));
    if (record && !options.some((option) => option.id === record.qualityId)) {
      options.unshift({ id: record.qualityId, name: record.denier });
    }
    return options;
  }, [qualities, record]);
  const colorsQuery = useQuery({
    ...masterListQuery(account, "color"),
    enabled: Boolean(account),
  });
  const colorOptions = useMemo<PickerOption[]>(() => {
    const options = colorPickerOptions(colorsQuery.data?.records);
    if (record && !options.some((option) => option.id === record.colorId)) {
      options.unshift({ id: record.colorId, name: record.colorName });
    }
    return options;
  }, [colorsQuery.data, record]);
  const noActiveQualities = mastersLoaded && qualities.length === 0;
  const noActiveColors =
    colorsQuery.isSuccess &&
    colorPickerOptions(colorsQuery.data?.records).length === 0;

  const clearError = (field: keyof RecipeFieldErrors) =>
    setFieldErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });

  async function submit() {
    if (pending.current) return;
    const parsed = colorRecipeInputSchema.safeParse({
      qualityId: qualityId ?? "",
      colorId: colorId ?? "",
      note,
      swatchHex,
    });
    const errors: RecipeFieldErrors = {};
    if (!parsed.success) {
      if (!qualityId) errors.qualityId = "Choose a denier.";
      if (!colorId) errors.colorId = "Choose a color.";
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (field === "qualityId")
          errors.qualityId ??= "Choose a denier from the list.";
        else if (field === "colorId")
          errors.colorId ??= "Choose a color from the list.";
        else if (field === "note")
          errors.note ??= "Note must be 1,000 characters or fewer.";
      }
    } else {
      if (
        mastersLoaded &&
        qualityId &&
        !qualities.some((quality) => quality.id === qualityId)
      ) {
        errors.qualityId =
          "This denier is no longer active. Choose another denier.";
      }
      if (
        colorsQuery.isSuccess &&
        colorId &&
        !(colorsQuery.data?.records ?? []).some(
          (item) => item.kind === "color" && item.id === colorId,
        )
      ) {
        errors.colorId =
          "This color is no longer active. Choose another color.";
      }
    }
    if (!parsed.success || Object.keys(errors).length) {
      setFieldErrors(errors);
      notifyFormErrors(
        Object.keys(errors).length
          ? errors
          : "Check the recipe fields and try again.",
      );
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    pending.current = true;
    setNotice(null);
    setFieldErrors({});
    try {
      const { item } = await saveMutation.mutateAsync(parsed.data);
      onSaved(item, record !== null);
    } catch (cause) {
      setNotice(friendlyError(cause));
    } finally {
      pending.current = false;
    }
  }

  return (
    <>
      <WorkPage
        id="color-recipe-form"
        width="form"
        title={title}
        onBack={requestBack}
        backDisabled={saving}
        actions={
          <LoadingButton
            type="submit"
            form={formId}
            loading={saving}
            disabled={saving}
          >
            {record ? "Save changes" : "Add recipe"}
          </LoadingButton>
        }
      >
        {dialog}
        <form
          ref={formRef}
          id={formId}
          noValidate
          className="work-page-form"
          onSubmit={(event) => {
            if (event.target !== event.currentTarget) return;
            event.preventDefault();
            void submit();
          }}
        >
          <fieldset disabled={saving} className="work-page-form">
            {notice && <ScreenNotice tone="error">{notice}</ScreenNotice>}
            {(noActiveQualities || noActiveColors) && (
              <ScreenNotice tone="info">
                {noActiveQualities && <p>Add a denier in Masters first.</p>}
                {noActiveColors && <p>Add a color in Masters first.</p>}
              </ScreenNotice>
            )}
            <PickerField
              label="Denier"
              required
              value={qualityId}
              options={qualityOptions}
              placeholder="Choose denier"
              error={fieldErrors.qualityId}
              onChange={(next) => {
                setQualityId(next);
                clearError("qualityId");
              }}
            />
            <PickerField
              label="Color"
              required
              value={colorId}
              options={colorOptions}
              placeholder="Choose color"
              error={fieldErrors.colorId}
              onChange={(next) => {
                setColorId(next);
                clearError("colorId");
              }}
            />
            {(swatchHex || scanSupported) && (
              <Field>
                <div className="color-recipe-swatch-head">
                  <FieldLabel id={swatchLabelId}>Color swatch</FieldLabel>
                  {swatchHex && (
                    <span className="color-recipe-swatch-hex">{swatchHex}</span>
                  )}
                </div>
                <div
                  className="color-recipe-swatch-field"
                  role="group"
                  aria-labelledby={swatchLabelId}
                >
                  {swatchHex && (
                    <YarnSwatch
                      hex={swatchHex}
                      rowHeight={8}
                      className="color-recipe-form-swatch"
                    />
                  )}
                  <div className="color-recipe-swatch-actions">
                    {scanSupported && (
                      <Button
                        ref={scanButtonRef}
                        type="button"
                        variant="outline"
                        disabled={saving}
                        onPointerEnter={preloadScanner}
                        onFocus={preloadScanner}
                        onClick={() => setScannerOpen(true)}
                      >
                        <Pipette aria-hidden />
                        Scan color
                      </Button>
                    )}
                    {swatchHex && (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={saving}
                        onClick={() => setSwatchHex(null)}
                      >
                        Remove
                      </Button>
                    )}
                  </div>
                </div>
              </Field>
            )}
            <Field data-invalid={Boolean(fieldErrors.note) || undefined}>
              <FieldLabel htmlFor={noteId}>Note</FieldLabel>
              <Textarea
                id={noteId}
                rows={3}
                maxLength={1000}
                value={note}
                aria-invalid={Boolean(fieldErrors.note) || undefined}
                onChange={(event) => {
                  setNote(event.target.value);
                  clearError("note");
                }}
              />
            </Field>
          </fieldset>
        </form>
      </WorkPage>
      {scannerOpen && scanSupported && (
        <LazyLoadBoundary
          resetKey={scannerRetry}
          fallback={
            <LazyOverlayError
              open={scannerOpen}
              onOpenChange={(open) => {
                if (!open) setScannerOpen(false);
              }}
              title="Scan color"
              onRetry={() => setScannerRetry((value) => value + 1)}
            />
          }
        >
          <Suspense fallback={null}>
            <YarnColorScannerDialog
              open={scannerOpen}
              onOpenChange={setScannerOpen}
              finalFocus={() => scanButtonRef.current ?? false}
              onUseColor={(hex) => {
                setSwatchHex(hex);
                setScannerOpen(false);
              }}
            />
          </Suspense>
        </LazyLoadBoundary>
      )}
    </>
  );
}
