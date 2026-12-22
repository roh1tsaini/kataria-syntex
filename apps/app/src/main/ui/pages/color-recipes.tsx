import {
  memo,
  useCallback,
  useDeferredValue,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useMutation, useQuery, queryOptions } from "@tanstack/react-query";
import { FlaskConical, PencilLine, Plus, ScanLine, Trash } from "lucide-react";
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
import { foldSearch, fmtDay } from "@kataria-syntex/shared/format";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import { masterListQuery } from "@/lib/register-queries";
import { colorPickerOptions } from "@/lib/master-options";
import { useMasters } from "@/store/masters";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { CloseButton } from "@/ui/components/icon-button";
import { LoadingButton } from "@/ui/components/loading-button";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { PagePrimaryAction } from "@/ui/components/page-primary-action";
import {
  RegisterActions,
  RegisterCardHead,
  RegisterTable,
  type RegisterAction,
} from "@/ui/components/register-card";
import {
  RegisterCard,
  RegisterCardFacts,
} from "@/ui/components/register-chrome";
import {
  RegisterNoMatches,
  RegisterToolbar,
  RegisterVirtualSpacer,
  RegisterWindowRows,
  SortableHeading,
  TABLE_ROW_ESTIMATE,
  useRegisterReveal,
  useRegisterRevealEnd,
  useRegisterWindow,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
import { RegisterRowsSkeleton } from "@/ui/components/register-loading";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { Field, FieldError, FieldLabel } from "@/ui/components/ui/field";
import { PickerField, type PickerOption } from "@/ui/components/ui/picker";
import { Textarea } from "@/ui/components/ui/textarea";
import { focusFirstInvalid } from "@/ui/components/ui/row-sheet";
import { YarnColorScannerDialog } from "@/ui/components/yarn-color-scanner-dialog";
import { YarnSwatch } from "@/ui/components/yarn-swatch";
import { useCameraScanSupported } from "@/ui/hooks/use-camera-available";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import "@/ui/styles/color-recipes.css";
import "@/ui/styles/masters.css";

/** The account-scoped cache key every read and write of this register uses. */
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

type ColorRecipeRowProps = {
  record: ColorRecipeRecord;
  index: number;
  isLast: boolean;
  /** Defined on a phone card, undefined on a wide table row. */
  start?: number;
  measure: (element: HTMLElement | null) => void;
  onOpen: (record: ColorRecipeRecord) => void;
  actionsFor: (record: ColorRecipeRecord) => readonly RegisterAction[];
};

/** One row for both layouts, so the card and the table never drift apart. */
const ColorRecipeRow = memo(function ColorRecipeRow({
  record,
  index,
  isLast,
  start,
  measure,
  onOpen,
  actionsFor,
}: ColorRecipeRowProps) {
  // The denier and color open the record itself; the menu carries the same
  // action, the way every register row works.
  const label = colorRecipeLabel(record);
  const openLabel = `Edit ${label}`;
  const actions = actionsFor(record);
  if (start !== undefined) {
    return (
      <li
        data-index={index}
        data-last={isLast ? "" : undefined}
        ref={measure}
        className="receipt-card"
        style={{ transform: `translateY(${start}px)` }}
      >
        {/* The card leads with the denier and color beside the menu on the
            title row; the note and the added date ride the facts line, so a
            long note wraps there instead of stretching the title. */}
        <RegisterCardHead
          actions={<RegisterActions record={label} actions={actions} />}
        >
          <button
            type="button"
            className="receipt-title text-left"
            aria-label={openLabel}
            onClick={() => onOpen(record)}
          >
            {label}
          </button>
          {record.swatchHex && (
            <YarnSwatch
              hex={record.swatchHex}
              rowHeight={20}
              seed={record.id}
              className="color-recipe-card-swatch"
            />
          )}
          <RegisterCardFacts
            facts={[record.note || null, `Added ${fmtDay(record.createdAt)}`]}
          />
        </RegisterCardHead>
      </li>
    );
  }
  return (
    <tr data-index={index} ref={measure} data-opens-record="">
      <td>
        <button
          type="button"
          className="record-link text-left"
          aria-label={openLabel}
          onClick={() => onOpen(record)}
        >
          {record.denier}
        </button>
      </td>
      <td>
        <div className="color-recipe-color-cell">
          <span>{record.colorName}</span>
          {record.swatchHex && (
            <YarnSwatch
              hex={record.swatchHex}
              rowHeight={18}
              seed={record.id}
              className="color-recipe-cell-swatch"
            />
          )}
        </div>
      </td>
      {/* A blank note reads as a quiet dash rather than an empty cell. */}
      <td className="register-col-note">
        {record.note ? (
          <p>{record.note}</p>
        ) : (
          <p className="text-muted-foreground">-</p>
        )}
      </td>
      <td className="register-col-actions text-right" data-actions="">
        <div className="register-row-actions">
          <RegisterActions record={label} actions={actions} />
        </div>
      </td>
    </tr>
  );
});

/** Owns the phone card virtualizer so scrolling never re-renders page chrome. */
const ColorRecipeCardList = memo(function ColorRecipeCardList({
  rows,
  windowKey,
  onOpen,
  actionsFor,
  footer,
}: {
  rows: readonly ColorRecipeRecord[];
  windowKey: string;
  onOpen: (record: ColorRecipeRecord) => void;
  actionsFor: (record: ColorRecipeRecord) => readonly RegisterAction[];
  footer: ReactNode;
}) {
  const listRef = useRef<HTMLUListElement | null>(null);
  const cardsWindow = useRegisterWindow(rows, listRef, 132, {
    enabled: true,
    anchorIsList: true,
    windowKey,
  });
  const cardsItems = cardsWindow.getVirtualItems();
  const cardsHeight = cardsWindow.getTotalSize();
  return (
    <>
      <ul
        ref={listRef}
        className="receipt-cards register-virtual-list"
        style={{ height: cardsHeight }}
      >
        {cardsItems.map((virtualRow) => {
          const record = rows[virtualRow.index];
          return (
            <ColorRecipeRow
              key={record.id}
              record={record}
              index={virtualRow.index}
              isLast={virtualRow.index === rows.length - 1}
              start={virtualRow.start}
              measure={cardsWindow.measureElement}
              onOpen={onOpen}
              actionsFor={actionsFor}
            />
          );
        })}
      </ul>
      {footer}
    </>
  );
});

/** Owns the wide table virtualizer so scrolling never re-renders page chrome. */
const ColorRecipeTableList = memo(function ColorRecipeTableList({
  rows,
  windowKey,
  onOpen,
  actionsFor,
  footer,
  sort,
  onSortChange,
}: {
  rows: readonly ColorRecipeRecord[];
  windowKey: string;
  onOpen: (record: ColorRecipeRecord) => void;
  actionsFor: (record: ColorRecipeRecord) => readonly RegisterAction[];
  footer: ReactNode;
  sort: RegisterSort<"name">;
  onSortChange: (next: RegisterSort<"name">) => void;
}) {
  const listRef = useRef<HTMLTableSectionElement | null>(null);
  const tableWindow = useRegisterWindow(rows, listRef, TABLE_ROW_ESTIMATE, {
    enabled: true,
    anchorIsList: true,
    windowKey,
  });
  const tableItems = tableWindow.getVirtualItems();
  const tableBottom =
    tableWindow.getTotalSize() - (tableItems.at(-1)?.end ?? 0);
  return (
    <RegisterTable
      label="Color recipes"
      criteriaKey={windowKey}
      footer={footer}
    >
      <table className="data-table">
        <thead>
          <tr>
            <SortableHeading
              column="name"
              sort={sort}
              onSortChange={onSortChange}
            >
              Denier
            </SortableHeading>
            <th scope="col">Color</th>
            <th scope="col">Note</th>
            <th scope="col" className="register-col-actions text-right">
              Actions
            </th>
          </tr>
        </thead>
        <tbody ref={listRef}>
          <RegisterWindowRows
            items={tableItems}
            colSpan={4}
            renderRow={(virtualRow) => {
              const record = rows[virtualRow.index];
              return (
                <ColorRecipeRow
                  key={record.id}
                  record={record}
                  index={virtualRow.index}
                  isLast={virtualRow.index === rows.length - 1}
                  measure={tableWindow.measureElement}
                  onOpen={onOpen}
                  actionsFor={actionsFor}
                />
              );
            }}
          />
          <RegisterVirtualSpacer height={tableBottom} colSpan={4} />
        </tbody>
      </table>
    </RegisterTable>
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
  // Packing forms read; a reopened record keeps its saved denier and color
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
      setNotice(
        Object.keys(errors).length
          ? null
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
                    <FieldLabel id={swatchLabelId}>Color swatch</FieldLabel>
                    <div
                      className="color-recipe-swatch-field"
                      role="group"
                      aria-labelledby={swatchLabelId}
                    >
                      {swatchHex && (
                        <YarnSwatch
                          hex={swatchHex}
                          rowHeight={32}
                          seed={record?.id ?? "new-recipe"}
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
                            onClick={() => setScannerOpen(true)}
                          >
                            <ScanLine aria-hidden />
                            Scan color
                          </Button>
                        )}
                        {swatchHex && (
                          <Button
                            type="button"
                            variant="ghost"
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
                    aria-describedby={
                      fieldErrors.note ? `${noteId}-error` : undefined
                    }
                    onChange={(event) => {
                      setNote(event.target.value);
                      clearError("note");
                    }}
                  />
                  {fieldErrors.note && (
                    <FieldError id={`${noteId}-error`}>
                      {fieldErrors.note}
                    </FieldError>
                  )}
                </Field>
              </fieldset>
            </form>
          </div>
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
        </DialogContent>
      </Dialog>
      {scannerOpen && scanSupported && (
        <YarnColorScannerDialog
          open={scannerOpen}
          onOpenChange={setScannerOpen}
          finalFocus={() => scanButtonRef.current ?? false}
          onUseColor={(hex) => {
            setSwatchHex(hex);
            setScannerOpen(false);
          }}
        />
      )}
    </>
  );
}

export function ColorRecipesPage() {
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const phone = useFormFactor();
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<RegisterSort<"name">>(DEFAULT_SORT);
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
  const presentation = phone ? "cards" : "table";
  const reveal = useRegisterReveal(filtered, viewKey, presentation);
  const revealEnd = useRegisterRevealEnd(reveal);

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
        description: "The recipe moves to the Recycle bin for 30 days.",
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
    (record: ColorRecipeRecord): RegisterAction[] => [
      {
        label: "Edit",
        name: `Edit ${colorRecipeLabel(record)}`,
        icon: PencilLine,
        onSelect: () => openRecord(record),
      },
      {
        label: "Delete",
        name: `Delete ${colorRecipeLabel(record)}`,
        icon: Trash,
        destructive: true,
        onSelect: () => deleteRecipe(record),
      },
    ],
    [deleteRecipe, openRecord],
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
              <PagePrimaryAction
                onClick={openCreate}
                icon={<Plus aria-hidden />}
                label="Add recipe"
              />
            }
          />

          <section className="register-section">
            <RegisterToolbar
              srOnlyTitle
              title="Color recipes"
              loading={loading}
              count={loading || failed ? undefined : filtered.length}
              total={loading || failed ? undefined : items.length}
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
                  <RegisterRowsSkeleton
                    kind="colorRecipes"
                    rows={3}
                    cardMenu="title"
                    label="Loading color recipes…"
                  />
                </DelayedSkeleton>
              ) : items.length === 0 ? (
                <Empty className="register-empty">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <FlaskConical aria-hidden />
                    </EmptyMedia>
                    <EmptyTitle>No color recipes yet</EmptyTitle>
                  </EmptyHeader>
                </Empty>
              ) : filtered.length === 0 ? (
                <RegisterNoMatches onClear={() => setSearch("")} />
              ) : phone ? (
                <ColorRecipeCardList
                  rows={reveal.rows}
                  windowKey={viewKey}
                  onOpen={openRecord}
                  actionsFor={actionsFor}
                  footer={revealEnd}
                />
              ) : (
                <ColorRecipeTableList
                  rows={reveal.rows}
                  windowKey={viewKey}
                  onOpen={openRecord}
                  actionsFor={actionsFor}
                  footer={revealEnd}
                  sort={sort}
                  onSortChange={setSort}
                />
              )}
            </RegisterCard>
          </section>
        </PageLayout>
      </div>

      {dialog && (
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
