import {
  memo,
  Suspense,
  useCallback,
  useDeferredValue,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useMutation, useQuery, queryOptions } from "@tanstack/react-query";
import { Palette, PencilLine, Plus, Pipette, Trash } from "lucide-react";
import { api } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import type { RegisterSort } from "@kataria-syntex/app-core/registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import {
  toastError,
  toastSuccess,
  toastUpdate,
} from "@kataria-syntex/app-core/toast";
import {
  colorRecipeInputSchema,
  colorRecipeLabel,
  sortColorRecipes,
  type ColorRecipeInput,
  type ColorRecipeRecord,
} from "@kataria-syntex/shared/color-recipes";
import { foldSearch } from "@kataria-syntex/shared/format";
import { lazyRoute } from "@/lib/lazy-route";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import { masterListQuery } from "@/lib/masters-api";
import { colorPickerOptions } from "@/lib/master-options";
import { useMasters } from "@/store/masters";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { RECIPE_NOUN } from "@/ui/lib/register-nouns";
import { CloseButton } from "@/ui/components/icon-button";
import {
  ColorRecipeViewControl,
  type ColorRecipeView,
} from "@/ui/components/color-recipe-view-control";
import { LoadingButton } from "@/ui/components/loading-button";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { PagePrimaryAction } from "@/ui/components/page-primary-action";
import { useAccess } from "@/ui/hooks/use-access";
import {
  RegisterActions,
  type RegisterAction,
} from "@/ui/components/register-card";
import { RegisterCard } from "@/ui/components/register-chrome";
import {
  RegisterNoMatches,
  RegisterToolbar,
  useRegisterReveal,
  useRegisterRevealEnd,
  useRegisterWindow,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
import { ColorRecipeGridSkeleton } from "@/ui/components/register-loading";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { LazyLoadBoundary } from "@/ui/components/ui/lazy-boundary";
import { LazyOverlayError } from "@/ui/components/ui/lazy-overlay-error";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { PickerField, type PickerOption } from "@/ui/components/ui/picker";
import { Textarea } from "@/ui/components/ui/textarea";
import { focusFirstInvalid } from "@/ui/components/ui/row-sheet";
import { SheetTopBar } from "@/ui/components/ui/sheet-top-bar";
import { YarnSwatch } from "@/ui/components/yarn-swatch";
import { useCameraScanSupported } from "@/ui/hooks/use-camera-available";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useRestartState } from "@/ui/hooks/use-restart-state";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import "@/ui/styles/color-recipes.css";
import "@/ui/styles/masters.css";

/** The account-scoped cache key every read and write of this register uses. */
const YarnColorScannerDialog = lazyRoute(() =>
  import("@/ui/components/yarn-color-scanner-dialog").then((module) => ({
    default: module.YarnColorScannerDialog,
  })),
);
const preloadScanner = () => {
  void YarnColorScannerDialog.preload().catch(() => {});
};

function colorRecipesKey(account: string | null) {
  return ["color-recipes", account] as const;
}

function listColorRecipes(signal?: AbortSignal) {
  return api<{ items: ColorRecipeRecord[] }>("/color-recipes", { signal });
}

function createColorRecipe(input: ColorRecipeInput) {
  return api<{ item: ColorRecipeRecord }>("/color-recipes", {
    method: "POST",
    body: input,
  });
}

function updateColorRecipe(id: string, input: ColorRecipeInput) {
  return api<{ item: ColorRecipeRecord }>(
    `/color-recipes/${encodeURIComponent(id)}`,
    { method: "PUT", body: input },
  );
}

function deleteColorRecipe(id: string) {
  return api<void>(`/color-recipes/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

/**
 * The list query, keyed by account like every register read: an account
 * switch moves the key, and the data cache wipe on logout clears the old
 * one, so one account's color recipes never leak into another's session.
 * Exported so the shell can seed the read when the route is prefetched.
 */
export function colorRecipesQueryOptions(account: string | null) {
  return queryOptions({
    queryKey: colorRecipesKey(account),
    queryFn: async ({ signal }) => (await listColorRecipes(signal)).items,
  });
}

const SORTS: RegisterSortOption<"name">[] = [
  { label: "Denier: A to Z", sort: { key: "name", direction: "asc" } },
  { label: "Denier: Z to A", sort: { key: "name", direction: "desc" } },
];

const DEFAULT_SORT: RegisterSort<"name"> = SORTS[0].sort;

/** The box grid columns the CSS paints at each width. */
const GRID_COLUMNS_QUERIES = [
  "(min-width: 768px)",
  "(min-width: 1280px)",
] as const;

let gridColumnsMedia: readonly [MediaQueryList, MediaQueryList] | null = null;

function gridColumnsLists() {
  gridColumnsMedia ??= [
    window.matchMedia(GRID_COLUMNS_QUERIES[0]),
    window.matchMedia(GRID_COLUMNS_QUERIES[1]),
  ];
  return gridColumnsMedia;
}

function subscribeGridColumns(onChange: () => void) {
  const [wide, extraWide] = gridColumnsLists();
  wide.addEventListener("change", onChange);
  extraWide.addEventListener("change", onChange);
  return () => {
    wide.removeEventListener("change", onChange);
    extraWide.removeEventListener("change", onChange);
  };
}

function gridColumnsSnapshot() {
  if (typeof window === "undefined") return 2;
  const [wide, extraWide] = gridColumnsLists();
  return extraWide.matches ? 5 : wide.matches ? 4 : 2;
}

function useColorRecipeColumns() {
  return useSyncExternalStore(
    subscribeGridColumns,
    gridColumnsSnapshot,
    () => 2,
  );
}

type ColorRecipeGridRow = {
  id: string;
  records: ColorRecipeRecord[];
};

function groupRecipeRows(
  records: readonly ColorRecipeRecord[],
  columns: number,
  keyPrefix: string,
): ColorRecipeGridRow[] {
  const rows: ColorRecipeGridRow[] = [];
  for (let index = 0; index < records.length; index += columns) {
    const first = records[index];
    if (!first) break;
    rows.push({
      id: `${keyPrefix}${first.id}`,
      records: records.slice(index, index + columns),
    });
  }
  return rows;
}

function recipeRowEstimate(view: ColorRecipeView, columns: number) {
  if (view === "list") return 124;
  if (columns >= 5) return 340;
  if (columns === 4) return 320;
  return 250;
}

type ColorRecipeTileProps = {
  record: ColorRecipeRecord;
  /** Null without Edit: the record is read only. */
  onOpen: ((record: ColorRecipeRecord) => void) | null;
  actionsFor: (record: ColorRecipeRecord) => readonly RegisterAction[];
};

/**
 * One recipe record: a thick row in List view or a shade-card tile in Grid
 * view. With Edit the title button stretches over the whole record, so tapping
 * the yarn opens edit too. Memo keeps unchanged records still during scrolling.
 */
const ColorRecipeTile = memo(function ColorRecipeTile({
  record,
  onOpen,
  actionsFor,
}: ColorRecipeTileProps) {
  const label = colorRecipeLabel(record);
  const openLabel = `Edit ${label}`;
  const actions = actionsFor(record);
  const name = (
    <>
      <span className="color-recipe-tile-denier">{record.denier}</span>
      <span className="color-recipe-tile-color">{record.colorName}</span>
    </>
  );
  return (
    <article
      className="color-recipe-tile"
      role="listitem"
      data-static={onOpen ? undefined : "true"}
    >
      <div className="color-recipe-tile-swatch-frame">
        {record.swatchHex ? (
          <YarnSwatch
            hex={record.swatchHex}
            rowHeight={5}
            className="color-recipe-tile-swatch"
          />
        ) : (
          <span aria-hidden="true" className="color-recipe-tile-swatch-empty">
            No swatch
          </span>
        )}
      </div>
      <div className="color-recipe-tile-head">
        {onOpen ? (
          <button
            type="button"
            className="color-recipe-tile-title"
            aria-label={openLabel}
            onClick={() => onOpen(record)}
          >
            {name}
          </button>
        ) : (
          <div className="color-recipe-tile-title">{name}</div>
        )}
        <div className="color-recipe-tile-actions">
          <RegisterActions record={label} actions={actions} />
        </div>
      </div>
      {record.note && <p className="color-recipe-tile-note">{record.note}</p>}
    </article>
  );
});

/**
 * Owns both virtualized presentations so scrolling never re-renders page
 * chrome. List windows one thick row per record; Grid windows responsive
 * groups of records. Only the visible window mounts, even for large lists.
 */
const ColorRecipeGrid = memo(function ColorRecipeGrid({
  records,
  view,
  columns,
  windowKey,
  onOpen,
  actionsFor,
  footer,
}: {
  records: readonly ColorRecipeRecord[];
  view: ColorRecipeView;
  columns: number;
  windowKey: string;
  onOpen: ((record: ColorRecipeRecord) => void) | null;
  actionsFor: (record: ColorRecipeRecord) => readonly RegisterAction[];
  footer: ReactNode;
}) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const rowColumns = view === "list" ? 1 : columns;
  // A list row and a grid row with the same first record have different
  // heights. Prefixing the virtual key keeps one presentation's measurement
  // from clipping the next presentation while ResizeObserver catches up.
  const rows = useMemo(
    () => groupRecipeRows(records, rowColumns, `${view}:${rowColumns}:`),
    [records, rowColumns, view],
  );
  const gridWindow = useRegisterWindow(
    rows,
    listRef,
    recipeRowEstimate(view, columns),
    { enabled: true, anchorIsList: true, windowKey },
  );
  const items = gridWindow.getVirtualItems();
  const height = gridWindow.getTotalSize();
  return (
    <>
      <div
        ref={listRef}
        className="color-recipe-grid register-virtual-list"
        data-view={view}
        role="list"
        aria-label="Color recipes"
        style={{ height }}
      >
        {items.map((virtualRow) => {
          const row = rows[virtualRow.index];
          if (!row) return null;
          return (
            <div
              key={row.id}
              className="color-recipe-grid-row"
              role="none"
              data-index={virtualRow.index}
              data-last={
                virtualRow.index === rows.length - 1 ? "true" : undefined
              }
              ref={gridWindow.measureElement}
              style={
                {
                  transform: `translateY(${virtualRow.start}px)`,
                  "--color-recipe-columns": rowColumns,
                } as CSSProperties
              }
            >
              {row.records.map((record) => (
                <ColorRecipeTile
                  key={record.id}
                  record={record}
                  onOpen={onOpen}
                  actionsFor={actionsFor}
                />
              ))}
            </div>
          );
        })}
      </div>
      {footer}
    </>
  );
});

type RecipeFieldErrors = {
  qualityId?: string;
  colorId?: string;
  note?: string;
};

/**
 * The recipe popup: add a denier and color pair with an optional note, or
 * edit one. Opens over the register, which stays mounted and visible behind
 * it, the same dialog pattern the Masters forms use.
 */
function ColorRecipeFormDialog({
  record,
  account,
  onClose,
  onSaved,
}: {
  /** Null opens the create form; a record opens the edit form. */
  record: ColorRecipeRecord | null;
  account: string | null;
  onClose: () => void;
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
  const phone = useFormFactor();
  const scanSupported = useCameraScanSupported();
  const [fieldErrors, setFieldErrors] = useState<RecipeFieldErrors>({});
  const [notice, setNotice] = useState<string | null>(null);
  const pending = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const scanButtonRef = useRef<HTMLButtonElement | null>(null);
  const formId = useId();
  const noteId = useId();
  const swatchLabelId = useId();
  // The saved recipe the draft is compared against, so reopening a record and
  // changing nothing never asks to discard nothing.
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
  // A pending save holds the browser-history trap and blocks navigation.
  usePendingSaveGuard(saving);
  const { requestBack, dialog } = useDiscardGuard(
    JSON.stringify([qualityId, colorId, note, swatchHex]) !== baseline,
    onClose,
  );
  const title = `${record ? "Edit" : "Add"} recipe`;

  // Both pickers list the active masters, the same stores the Orders and
  // Challan and order forms read these; a reopened record keeps its saved denier and color
  // selectable even when a master was deleted since it was saved.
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
          (record) => record.kind === "color" && record.id === colorId,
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
      // The failed save shows one error notice above the fields.
      setNotice(friendlyError(cause));
    } finally {
      pending.current = false;
    }
  }

  return (
    <>
      <Dialog
        open
        onOpenChange={(next) => {
          if (!next) requestBack();
        }}
      >
        <DialogContent
          presentation="form"
          className="master-dialog"
          showCloseButton={false}
          data-work-page="color-recipe-form"
          aria-describedby={undefined}
        >
          {dialog}
          {phone ? (
            <SheetTopBar
              title={title}
              back={{
                label: "Cancel",
                onClick: requestBack,
                disabled: saving,
              }}
              action={{
                label: record ? "Save changes" : "Add recipe",
                form: formId,
                loading: saving,
                disabled: saving,
              }}
            />
          ) : (
            <div className="master-dialog-header">
              <DialogTitle>{title}</DialogTitle>
              <DialogClose
                render={
                  <CloseButton
                    className="master-dialog-close"
                    disabled={saving}
                  />
                }
              />
            </div>
          )}
          <div className="master-dialog-body">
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
                        <span className="color-recipe-swatch-hex">
                          {swatchHex}
                        </span>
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
          </div>
          {!phone && (
            <div className="master-dialog-footer">
              <DialogClose
                render={
                  <Button variant="outline" disabled={saving}>
                    Cancel
                  </Button>
                }
              />
              <LoadingButton
                type="submit"
                form={formId}
                loading={saving}
                disabled={saving}
              >
                {record ? "Save changes" : "Add recipe"}
              </LoadingButton>
            </div>
          )}
        </DialogContent>
      </Dialog>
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

export function ColorRecipesPage() {
  const user = useAuth((state) => state.user);
  const access = useAccess("color_recipes");
  const account = registerAccountKey(user);
  const columns = useColorRecipeColumns();
  const phone = useFormFactor();
  const [view, setView] = useRestartState<ColorRecipeView>(
    "/color-recipes:view",
    "list",
  );
  const [search, setSearch] = useRestartState("/color-recipes:search", "");
  const [sort, setSort] = useRestartState<RegisterSort<"name">>(
    "/color-recipes:sort",
    DEFAULT_SORT,
  );
  const deferredSearch = useDeferredValue(search);
  // Null closes the popup; a null record inside opens the create form.
  const [dialog, setDialog] = useState<{
    record: ColorRecipeRecord | null;
  } | null>(null);

  const recipesQuery = useQuery({
    ...colorRecipesQueryOptions(account),
    enabled: account !== null,
  });
  const items = useMemo(() => recipesQuery.data ?? [], [recipesQuery.data]);

  // One folded haystack per recipe, rebuilt only when the list changes, so a
  // keystroke never re-folds every row. A search reads the denier, the color
  // name and the note together.
  const haystacks = useMemo(
    () =>
      new Map(
        items.map(
          (record) =>
            [
              record.id,
              foldSearch(`${record.denier} ${record.colorName} ${record.note}`),
            ] as const,
        ),
      ),
    [items],
  );

  const filtered = useMemo(() => {
    const words = foldSearch(deferredSearch.trim())
      .split(/\s+/)
      .filter(Boolean);
    const list = items.filter((record) => {
      if (!words.length) return true;
      const haystack = haystacks.get(record.id) ?? "";
      return words.every((word) => haystack.includes(word));
    });
    return sortColorRecipes(list, sort.direction);
  }, [items, deferredSearch, haystacks, sort]);

  const viewKey = useMemo(
    () => JSON.stringify([account, deferredSearch, sort]),
    [account, deferredSearch, sort],
  );
  const reveal = useRegisterReveal(filtered, viewKey, "cards");
  const revealEnd = useRegisterRevealEnd(reveal);
  const gridKey = `${viewKey}|${view}|${columns}`;

  const openCreate = useCallback(() => {
    setDialog({ record: null });
  }, []);
  const openRecord = useCallback((record: ColorRecipeRecord) => {
    setDialog({ record });
  }, []);
  const { confirm, dialog: confirmDialog } = useConfirm();
  const deleteRecipe = useCallback(
    (record: ColorRecipeRecord) => {
      void confirm({
        title: "Delete this recipe?",
        description: "It moves to the Recycle bin.",
        confirmLabel: "Delete",
        destructive: true,
        onConfirm: async () => {
          try {
            await deleteColorRecipe(record.id);
            const current = registerAccountKey(useAuth.getState().user);
            if (current === account) {
              appQueryClient.setQueryData<ColorRecipeRecord[]>(
                colorRecipesKey(account),
                (existing) =>
                  existing === undefined
                    ? existing
                    : existing.filter((row) => row.id !== record.id),
              );
            }
            await appQueryClient.invalidateQueries({
              queryKey: ["recycle-bin"],
            });
            toastSuccess("Moved to the Recycle bin");
          } catch (error) {
            toastError("Could not delete the recipe", friendlyError(error));
            throw error;
          }
        },
      });
    },
    [account, confirm],
  );
  const actionsFor = useCallback(
    (record: ColorRecipeRecord): RegisterAction[] => {
      const actions: RegisterAction[] = [];
      if (access.edit)
        actions.push({
          label: "Edit",
          name: `Edit ${colorRecipeLabel(record)}`,
          icon: PencilLine,
          onSelect: () => openRecord(record),
        });
      if (access.remove)
        actions.push({
          label: "Delete",
          name: `Delete ${colorRecipeLabel(record)}`,
          icon: Trash,
          destructive: true,
          onSelect: () => deleteRecipe(record),
        });
      return actions;
    },
    [access.edit, access.remove, deleteRecipe, openRecord],
  );

  // A save lands in the cache of the account that opened the dialog; an
  // account switch in between drops the write instead of leaking it across.
  const handleSaved = useCallback(
    (item: ColorRecipeRecord, editing: boolean) => {
      const current = registerAccountKey(useAuth.getState().user);
      setDialog(null);
      if (current !== account) return;
      appQueryClient.setQueryData<ColorRecipeRecord[]>(
        colorRecipesKey(account),
        (existing) => {
          if (existing === undefined) return existing;
          return editing
            ? existing.map((row) => (row.id === item.id ? item : row))
            : [...existing, item];
        },
      );
      if (editing) toastUpdate("Color recipe saved");
      else toastSuccess("Color recipe added");
    },
    [account],
  );

  const loading = recipesQuery.isPending;
  const failed = recipesQuery.isError;

  return (
    <>
      <div className="work-page-host">
        <PageLayout>
          <PageHeader
            title="Color recipes"
            action={
              access.edit && (
                <PagePrimaryAction
                  onClick={openCreate}
                  icon={<Plus aria-hidden />}
                  label="Add recipe"
                />
              )
            }
          />

          <section className="register-section">
            <RegisterToolbar
              srOnlyTitle
              title="Color recipes"
              loading={loading && !failed}
              count={failed ? 0 : loading ? undefined : filtered.length}
              total={failed ? 0 : loading ? undefined : items.length}
              search={search}
              onSearchChange={setSearch}
              searchLabel="Search color recipes"
              placeholder="Search denier, color or note"
              sort={sort}
              sortOptions={SORTS}
              onSortChange={setSort}
              filters={[]}
              onClearFilters={() => undefined}
              onClearAll={() => setSearch("")}
              viewControl={
                <ColorRecipeViewControl value={view} onChange={setView} />
              }
              noun={RECIPE_NOUN}
              lead={
                phone && (
                  <div className="color-recipe-view-bar">
                    <ColorRecipeViewControl value={view} onChange={setView} />
                  </div>
                )
              }
            />

            <RegisterCard>
              {failed ? (
                <div className="m-3 md:m-4">
                  <ScreenNotice
                    tone="error"
                    action={
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void recipesQuery.refetch()}
                      >
                        Try again
                      </Button>
                    }
                  >
                    Could not load saved color recipes. Check the connection and
                    try again.
                  </ScreenNotice>
                </div>
              ) : loading ? (
                <DelayedSkeleton
                  reserve={
                    <div className="register-loading-reserve" aria-hidden />
                  }
                >
                  <ColorRecipeGridSkeleton
                    view={view}
                    label="Loading color recipes…"
                  />
                </DelayedSkeleton>
              ) : items.length === 0 ? (
                <Empty className="register-empty">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <Palette aria-hidden />
                    </EmptyMedia>
                    <EmptyTitle>No color recipes yet</EmptyTitle>
                  </EmptyHeader>
                </Empty>
              ) : filtered.length === 0 ? (
                <RegisterNoMatches onClear={() => setSearch("")} />
              ) : (
                <ColorRecipeGrid
                  records={reveal.rows}
                  view={view}
                  columns={columns}
                  windowKey={gridKey}
                  onOpen={access.edit ? openRecord : null}
                  actionsFor={actionsFor}
                  footer={revealEnd}
                />
              )}
            </RegisterCard>
          </section>
        </PageLayout>
      </div>

      {dialog && access.edit && (
        <ColorRecipeFormDialog
          key={dialog.record?.id ?? "new"}
          record={dialog.record}
          account={account}
          onClose={() => setDialog(null)}
          onSaved={handleSaved}
        />
      )}
      {confirmDialog}
    </>
  );
}
