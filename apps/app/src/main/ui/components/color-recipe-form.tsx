import { Suspense, useId, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Pipette } from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import {
  colorRecipeLabel,
  type ColorRecipeInput,
  type ColorRecipeRecord,
} from "@kataria-syntex/shared/color-recipes";
import {
  colorRecipesKey,
  createColorRecipe,
  readColorRecipe,
  updateColorRecipe,
} from "@/lib/color-recipes-api";
import { lazyRoute } from "@/lib/lazy-route";
import { colorPickerOptions } from "@/lib/master-options";
import { masterListQuery } from "@/lib/masters-api";
import { warmLater } from "@/lib/warm-code";
import { useMasters } from "@/store/masters";
import { useCameraScanSupported } from "@/ui/hooks/use-camera-available";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { rebaseDraft, useSettingsDraft } from "@/ui/hooks/use-settings-draft";
import { useEnterToNext } from "@/ui/hooks/use-enter-to-next";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { notifyFormErrors } from "@/ui/lib/form-errors";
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

type Draft = {
  qualityId: string | null;
  colorId: string | null;
  note: string;
  swatchHex: string | null;
};
const BLANK: Draft = {
  qualityId: null,
  colorId: null,
  note: "",
  swatchHex: null,
};
const inputOf = ({
  qualityId,
  colorId,
  note,
  swatchHex,
}: ColorRecipeRecord): ColorRecipeInput => ({
  qualityId,
  colorId,
  note,
  swatchHex,
});

type RecipeFieldErrors = { qualityId?: string; colorId?: string };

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
  const saveMutation = useMutation({
    mutationKey: [...colorRecipesKey(account), "save"],
    mutationFn: async (input: ColorRecipeInput) => {
      if (record === null) return createColorRecipe(input);
      // Someone else may have saved this recipe since the form was filled.
      const latest = await readColorRecipe(record.id);
      return updateColorRecipe(
        record.id,
        latest ? rebaseDraft(inputOf(record), input, inputOf(latest)) : input,
      );
    },
  });
  const saving = saveMutation.isPending;
  const { draft, dirty, change } = useSettingsDraft<Draft>(
    record ? inputOf(record) : BLANK,
    saving,
  );
  const { qualityId, colorId, note, swatchHex } = draft;
  usePendingSaveGuard(saving);
  useEnterToNext(formRef);
  const { requestBack, dialog } = useDiscardGuard(dirty, onBack);
  const title = record ? "Edit recipe" : "Add recipe";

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
  const noActiveColors = colorsQuery.data?.records.length === 0;

  const clearError = (field: keyof RecipeFieldErrors) =>
    setFieldErrors((current) => ({ ...current, [field]: undefined }));

  async function submit() {
    if (pending.current) return;
    const errors: RecipeFieldErrors = {};
    if (!qualityId) errors.qualityId = "Choose a denier.";
    else if (mastersLoaded && !qualities.some(({ id }) => id === qualityId))
      errors.qualityId =
        "This denier is no longer active. Choose another denier.";
    if (!colorId) errors.colorId = "Choose a color.";
    else if (colorsQuery.data?.records.every(({ id }) => id !== colorId))
      errors.colorId = "This color is no longer active. Choose another color.";
    if (!qualityId || !colorId || errors.qualityId || errors.colorId) {
      setFieldErrors(errors);
      notifyFormErrors(errors);
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    pending.current = true;
    setNotice(null);
    setFieldErrors({});
    try {
      const { item } = await saveMutation.mutateAsync({
        qualityId,
        colorId,
        note: note.trim(),
        swatchHex,
      });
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
        name={record ? colorRecipeLabel(record) : undefined}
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
                change({ qualityId: next });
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
                change({ colorId: next });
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
                        onClick={() => change({ swatchHex: null })}
                      >
                        Remove
                      </Button>
                    )}
                  </div>
                </div>
              </Field>
            )}
            <Field>
              <FieldLabel htmlFor={noteId}>Note</FieldLabel>
              <Textarea
                id={noteId}
                rows={3}
                maxLength={1000}
                value={note}
                onChange={(event) => change({ note: event.target.value })}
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
                change({ swatchHex: hex });
                setScannerOpen(false);
              }}
            />
          </Suspense>
        </LazyLoadBoundary>
      )}
    </>
  );
}
