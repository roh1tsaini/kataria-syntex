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
import { Eye, FlaskConical, PencilLine, Plus } from "lucide-react";
import { api } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import type { RegisterSort } from "@kataria-syntex/app-core/registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastSuccess, toastUpdate } from "@kataria-syntex/app-core/toast";
import {
  colorRecipeInputSchema,
  type ColorRecipeRecord,
} from "@kataria-syntex/shared/color-recipes";
import { foldSearch, fmtDay } from "@kataria-syntex/shared/format";
import { MASTER_NAME_MAX_LENGTH } from "@kataria-syntex/shared/master-normalize";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import { appQueryClient, registerAccountKey } from "@/lib/query";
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
  REGISTER_NO_MATCH_SEARCH,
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
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { Field, FieldError, FieldLabel } from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { focusFirstInvalid } from "@/ui/components/ui/row-sheet";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import "@/ui/styles/masters.css";

/** The account-scoped cache key every read and write of this register uses. */
function colorRecipesKey(account: string | null) {
  return ["color-recipes", account] as const;
}

function listColorRecipes(signal?: AbortSignal) {
  return api<{ items: ColorRecipeRecord[] }>("/color-recipes", { signal });
}

function createColorRecipe(colorName: string) {
  return api<{ item: ColorRecipeRecord }>("/color-recipes", {
    method: "POST",
    body: { colorName },
  });
}

function updateColorRecipe(id: string, colorName: string) {
  return api<{ item: ColorRecipeRecord }>(
    `/color-recipes/${encodeURIComponent(id)}`,
    { method: "PUT", body: { colorName } },
  );
}

/**
 * The list query, keyed by account like every register read: an account
 * switch moves the key, and the data cache wipe on logout clears the old
 * one, so one account's color names never leak into another's session.
 * Exported so the shell can seed the read when the route is prefetched.
 */
export function colorRecipesQueryOptions(account: string | null) {
  return queryOptions({
    queryKey: colorRecipesKey(account),
    queryFn: async ({ signal }) => (await listColorRecipes(signal)).items,
  });
}

const SORTS: RegisterSortOption<"name">[] = [
  { label: "Name: A to Z", sort: { key: "name", direction: "asc" } },
  { label: "Name: Z to A", sort: { key: "name", direction: "desc" } },
];

const DEFAULT_SORT: RegisterSort<"name"> = SORTS[0].sort;

const nameOrder = new Intl.Collator("en-IN", {
  numeric: true,
  sensitivity: "base",
});

type ColorRecipeRowProps = {
  record: ColorRecipeRecord;
  index: number;
  isLast: boolean;
  /** Defined on a phone card, undefined on a wide table row. */
  start?: number;
  measure: (element: HTMLElement | null) => void;
  canManage: boolean;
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
  canManage,
  onOpen,
  actionsFor,
}: ColorRecipeRowProps) {
  // The name opens the record itself; the menu carries the same action, the
  // way every register row works.
  const openLabel = `${canManage ? "Edit" : "View"} ${record.colorName}`;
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
        {/* A color recipe holds only its name, so the card leads with the
            name beside the menu on the title row, the facts line inside the
            same text block. */}
        <RegisterCardHead
          actions={
            <RegisterActions
              record={record.colorName}
              actions={actions}
              layout="card"
            />
          }
        >
          <button
            type="button"
            className="receipt-title text-left"
            aria-label={openLabel}
            onClick={() => onOpen(record)}
          >
            {record.colorName}
          </button>
          <RegisterCardFacts facts={[`Added ${fmtDay(record.createdAt)}`]} />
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
          {record.colorName}
        </button>
      </td>
      {/* The record's added date, the same fact the phone card states under
          the name, so the wide table keeps a second column instead of one
          name stretched across the page. */}
      <td className="register-col-date tabular-nums whitespace-nowrap">
        {fmtDay(record.createdAt)}
      </td>
      <td className="register-col-actions text-right" data-actions="">
        <div className="register-row-actions">
          <RegisterActions
            record={record.colorName}
            actions={actions}
            layout="row"
          />
        </div>
      </td>
    </tr>
  );
});

/** Owns the phone card virtualizer so scrolling never re-renders page chrome. */
const ColorRecipeCardList = memo(function ColorRecipeCardList({
  rows,
  windowKey,
  canManage,
  onOpen,
  actionsFor,
  footer,
}: {
  rows: readonly ColorRecipeRecord[];
  windowKey: string;
  canManage: boolean;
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
              canManage={canManage}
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
  canManage,
  onOpen,
  actionsFor,
  footer,
  sort,
  onSortChange,
}: {
  rows: readonly ColorRecipeRecord[];
  windowKey: string;
  canManage: boolean;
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
              Color name
            </SortableHeading>
            <th scope="col" className="register-col-date">
              Added
            </th>
            <th scope="col" className="register-col-actions text-right">
              Actions
            </th>
          </tr>
        </thead>
        <tbody ref={listRef}>
          <RegisterWindowRows
            items={tableItems}
            colSpan={3}
            renderRow={(virtualRow) => {
              const record = rows[virtualRow.index];
              return (
                <ColorRecipeRow
                  key={record.id}
                  record={record}
                  index={virtualRow.index}
                  isLast={virtualRow.index === rows.length - 1}
                  measure={tableWindow.measureElement}
                  canManage={canManage}
                  onOpen={onOpen}
                  actionsFor={actionsFor}
                />
              );
            }}
          />
          <RegisterVirtualSpacer height={tableBottom} colSpan={3} />
        </tbody>
      </table>
    </RegisterTable>
  );
});

/**
 * The one-field popup: add a color name, edit one, or view one read-only.
 * Opens over the register, which stays mounted and visible behind it, the
 * same dialog pattern the Masters forms use.
 */
function ColorRecipeFormDialog({
  record,
  account,
  onClose,
  onSaved,
}: {
  /** Null opens the create form; a record opens edit or read-only view. */
  record: ColorRecipeRecord | null;
  account: string | null;
  onClose: () => void;
  onSaved: (item: ColorRecipeRecord, editing: boolean) => void;
}) {
  const user = useAuth((state) => state.user);
  const canManage = canWork(user, "masters.manage");
  const [colorName, setColorName] = useState(record?.colorName ?? "");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const pending = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const formId = useId();
  const inputId = useId();
  // The saved name the draft is compared against, so retyping the same name
  // (or only its spacing) never asks to discard nothing.
  const [baseline] = useState(() => (record?.colorName ?? "").trim());
  const saveMutation = useMutation({
    mutationKey: [...colorRecipesKey(account), "save"],
    mutationFn: (name: string) =>
      record === null
        ? createColorRecipe(name)
        : updateColorRecipe(record.id, name),
  });
  const saving = saveMutation.isPending;
  // A pending save holds the browser-history trap and blocks navigation.
  usePendingSaveGuard(saving);
  const { requestBack, dialog } = useDiscardGuard(
    canManage && colorName.trim() !== baseline,
    onClose,
  );
  const title = `${canManage ? (record ? "Edit" : "Add") : "View"} color`;

  async function submit() {
    if (!canWork(useAuth.getState().user, "masters.manage") || pending.current)
      return;
    const parsed = colorRecipeInputSchema.safeParse({ colorName });
    if (!parsed.success) {
      setFieldError(parsed.error.issues[0]?.message ?? "Enter a color name.");
      setNotice(null);
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    pending.current = true;
    setNotice(null);
    setFieldError(null);
    try {
      const { item } = await saveMutation.mutateAsync(parsed.data.colorName);
      onSaved(item, record !== null);
    } catch (cause) {
      // The failed save shows one error notice above the field.
      setNotice(friendlyError(cause));
    } finally {
      pending.current = false;
    }
  }

  return (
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
              <CloseButton className="master-dialog-close" disabled={saving} />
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
            <fieldset
              disabled={saving || !canManage}
              className="work-page-form"
            >
              {notice && <ScreenNotice tone="error">{notice}</ScreenNotice>}
              <Field data-invalid={Boolean(fieldError)}>
                <FieldLabel htmlFor={inputId} required>
                  Color name
                </FieldLabel>
                <Input
                  id={inputId}
                  value={colorName}
                  onChange={(event) => {
                    setColorName(event.target.value);
                    if (fieldError) setFieldError(null);
                  }}
                  maxLength={MASTER_NAME_MAX_LENGTH}
                  autoComplete="off"
                  required
                  aria-invalid={Boolean(fieldError)}
                  aria-describedby={fieldError ? `${inputId}-error` : undefined}
                />
                {fieldError && (
                  <FieldError id={`${inputId}-error`}>{fieldError}</FieldError>
                )}
              </Field>
            </fieldset>
          </form>
        </div>
        <div className="master-dialog-footer">
          <DialogClose
            render={
              <Button variant="outline" disabled={saving}>
                {canManage ? "Cancel" : "Close"}
              </Button>
            }
          />
          {canManage && (
            <LoadingButton
              type="submit"
              form={formId}
              loading={saving}
              disabled={saving}
            >
              {record ? "Save changes" : "Add color"}
            </LoadingButton>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function ColorRecipesPage() {
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const canManage = canWork(user, "masters.manage");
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

  // One folded haystack per color name, rebuilt only when the list changes,
  // so a keystroke never re-folds every row.
  const haystacks = useMemo(
    () =>
      new Map(
        items.map(
          (record) => [record.id, foldSearch(record.colorName)] as const,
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
    const direction = sort.direction === "asc" ? 1 : -1;
    return [...list].sort(
      (a, b) => nameOrder.compare(a.colorName, b.colorName) * direction,
    );
  }, [items, deferredSearch, haystacks, sort]);

  const viewKey = useMemo(
    () => JSON.stringify([account, deferredSearch, sort]),
    [account, deferredSearch, sort],
  );
  const presentation = phone ? "cards" : "table";
  const reveal = useRegisterReveal(filtered, viewKey, presentation);
  const revealEnd = useRegisterRevealEnd(reveal);

  const openCreate = useCallback(() => {
    if (!canWork(useAuth.getState().user, "masters.manage")) return;
    setDialog({ record: null });
  }, []);
  const openRecord = useCallback((record: ColorRecipeRecord) => {
    setDialog({ record });
  }, []);
  const actionsFor = useCallback(
    (record: ColorRecipeRecord): RegisterAction[] => [
      {
        label: canManage ? "Edit" : "View",
        name: `${canManage ? "Edit" : "View"} ${record.colorName}`,
        icon: canManage ? PencilLine : Eye,
        onSelect: () => openRecord(record),
      },
    ],
    [canManage, openRecord],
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
      if (editing) toastUpdate("Color name saved");
      else toastSuccess("Color added");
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
              canManage && (
                <PagePrimaryAction
                  onClick={openCreate}
                  icon={<Plus aria-hidden />}
                  label="Add color"
                />
              )
            }
          />

          <section className="register-section">
            <RegisterToolbar
              title="Color recipes"
              loading={loading}
              count={loading || failed ? undefined : filtered.length}
              total={loading || failed ? undefined : items.length}
              search={search}
              onSearchChange={setSearch}
              searchLabel="Search color names"
              placeholder="Search color names"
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
                    Could not load saved colors. Check the connection and try
                    again.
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
                    <EmptyTitle>No saved colors yet</EmptyTitle>
                    <EmptyDescription>
                      Saved color names appear here once added.
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : filtered.length === 0 ? (
                <RegisterNoMatches
                  description={REGISTER_NO_MATCH_SEARCH}
                  onClear={() => setSearch("")}
                />
              ) : phone ? (
                <ColorRecipeCardList
                  rows={reveal.rows}
                  windowKey={viewKey}
                  canManage={canManage}
                  onOpen={openRecord}
                  actionsFor={actionsFor}
                  footer={revealEnd}
                />
              ) : (
                <ColorRecipeTableList
                  rows={reveal.rows}
                  windowKey={viewKey}
                  canManage={canManage}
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
    </>
  );
}
