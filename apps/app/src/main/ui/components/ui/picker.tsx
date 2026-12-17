import {
  memo,
  useCallback,
  useContext,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Combobox as ComboboxPrimitive } from "@base-ui/react/combobox";
import { ChevronDown, Plus } from "lucide-react";

import { friendlyError } from "@kataria-syntex/app-core/errors";

import { LoadingButton } from "@/ui/components/loading-button";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import {
  Combobox,
  ComboboxCollection,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxInput,
  ComboboxItem,
  ComboboxLabel,
  ComboboxList,
  useComboboxAnchor,
} from "@/ui/components/ui/combobox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { FieldActionSheet } from "@/ui/components/ui/action-sheet";
import { SheetTopBar } from "@/ui/components/ui/sheet-top-bar";
import { SELECT_TRIGGER_CLASS } from "@/ui/components/ui/select";
import { SheetHostContext } from "@/ui/components/ui/sheet-morph";
import { Spinner } from "@/ui/components/ui/spinner";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { cn } from "@/ui/lib/cn";
import { foldSearch } from "@kataria-syntex/shared/format";

/**
 * Reference pickers keep typing in the field. Their dropdown offers matches
 * and an explicit Add option, so a draft name is never saved as a selection.
 */

export type PickerOption = {
  id: string;
  name: string;
  /** Role chips (parties), rendered after the name. */
  tags?: string[];
  /** Section head the row sits under; options arrive already grouped. */
  group?: string;
  /** Other spellings typing also matches ("2-40", "COFFEE-1006", Hindi names). */
  keywords?: readonly string[];
};

/** Every option row is one line of the same height; a stable reference keeps
    the virtualizer from treating the estimate as changed on each render. */
const PICKER_OPTION_SIZE = () => 44;

/** Group shape handed to Combobox: leaves are ids, labels come from the map. */
type PickerComboboxGroup = {
  label: string;
  items: string[];
};

/** A compact name-only create dialog shared by pickers and the company switcher. */
export function ThinCreateDialog({
  open,
  onOpenChange,
  title,
  placeholder,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  placeholder?: string;
  /** Creates the record; rejects with the API error when saving fails. */
  onSubmit: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const fieldId = useId();
  const formId = useId();
  const errorId = `${fieldId}-error`;
  const phone = useFormFactor();
  const nameInputRef = useRef<HTMLInputElement>(null);

  // A save closes on its own; every user dismissal waits for it to land.
  const handleOpenChange = (next: boolean) => {
    if (!next && savingRef.current) return;
    if (!next) {
      setName("");
      setError(null);
    }
    onOpenChange(next);
  };

  const submit = async () => {
    if (savingRef.current) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Enter a name.");
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      await onSubmit(trimmed);
      setName("");
      onOpenChange(false);
    } catch (err) {
      setError(friendlyError(err, "Could not save. Try again."));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        presentation="form"
        className="ui-compact-dialog"
        showCloseButton={!phone}
        initialFocus={nameInputRef}
      >
        {phone ? (
          <SheetTopBar
            title={title}
            // While the save lands the island holds its draft, so the bar says
            // so instead of leaving a backdrop tap with no visible answer.
            hint={saving ? "Saving…" : undefined}
            back={{
              label: "Cancel",
              onClick: () => handleOpenChange(false),
              disabled: saving,
            }}
            action={{ label: "Add", form: formId, loading: saving }}
          />
        ) : (
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
        )}
        <form
          id={formId}
          onSubmit={(e) => {
            e.preventDefault();
            // Never let this submit reach an enclosing form through the React
            // tree, because the picker opens inside the entry dialogs' forms.
            e.stopPropagation();
            void submit();
          }}
          noValidate
          className="flex flex-col gap-(--overlay-padding)"
        >
          <Field data-invalid={error ? true : undefined}>
            <FieldLabel htmlFor={fieldId}>Name</FieldLabel>
            <Input
              ref={nameInputRef}
              id={fieldId}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (error) setError(null);
              }}
              placeholder={placeholder}
              autoComplete="off"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
            />
            {error && <FieldError id={errorId}>{error}</FieldError>}
          </Field>
          {!phone && (
            <DialogFooter>
              <Button
                variant="outline"
                type="button"
                onClick={() => handleOpenChange(false)}
                disabled={saving}
              >
                Cancel
              </Button>
              <LoadingButton type="submit" loading={saving}>
                Add
              </LoadingButton>
            </DialogFooter>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Sentinel for the clear row: no record carries this id. */
const NONE_ID = "__none__";
const CREATE_ID = "__create__";

function groupOptions(options: PickerOption[]): PickerComboboxGroup[] | null {
  if (!options.length || !options.every((option) => option.group)) return null;
  const groups = new Map<string, string[]>();
  for (const option of options) {
    const label = option.group ?? "";
    const existing = groups.get(label);
    if (existing) existing.push(option.id);
    else groups.set(label, [option.id]);
  }
  return [...groups].map(([label, items]) => ({ label, items }));
}

function indexOptions(options: PickerOption[]) {
  const entries = options.map((option) => ({
    option,
    searchName: option.keywords?.length
      ? foldSearch([option.name, ...option.keywords].join("|"))
      : foldSearch(option.name),
  }));
  const ids = options.map((option) => option.id);
  return {
    entries,
    ids,
    optionalIds: [NONE_ID, ...ids],
    groups: groupOptions(options),
    byId: new Map(options.map((option) => [option.id, option])),
    exactNames: new Set(
      options.map((option) => foldSearch(option.name.trim())),
    ),
  };
}

// Line editors share option arrays. Cache by array identity so old masters and
// send lists can be collected as soon as their forms release them.
const indexedOptions = new WeakMap<
  PickerOption[],
  ReturnType<typeof indexOptions>
>();

function getOptionIndex(options: PickerOption[]) {
  const cached = indexedOptions.get(options);
  if (cached) return cached;
  const index = indexOptions(options);
  indexedOptions.set(options, index);
  return index;
}

const PickerItem = memo(function PickerItem({
  option,
  index,
  size,
  focusable,
}: {
  option: PickerOption;
  index?: number;
  size?: number;
  /** A short phone list without search moves real focus between options. */
  focusable?: boolean;
}) {
  const { id } = option;
  return (
    <ComboboxItem
      value={id}
      index={index}
      tabIndex={focusable ? -1 : undefined}
      aria-setsize={size}
      aria-posinset={index === undefined ? undefined : index + 1}
      className="picker-option"
    >
      <span
        className={cn(
          "picker-option-name",
          id === NONE_ID && "font-normal text-muted-foreground",
        )}
      >
        {option.name}
      </span>
      {option.tags && (
        <span className="picker-option-tags">
          {option.tags.map((tag) => (
            <Badge key={tag} variant="secondary" className="shrink-0">
              {tag}
            </Badge>
          ))}
        </span>
      )}
    </ComboboxItem>
  );
});

const VIRTUALIZE_OPTIONS_AT = 100;
/** Phone choice islands show a search field above this many options. */
const SHEET_SEARCH_OVER = 8;

/** Arrow keys, Home and End move between focusable options; Enter picks. */
function moveOptionFocus(event: KeyboardEvent<HTMLElement>) {
  const current = event.target;
  if (
    !(current instanceof HTMLElement) ||
    current.getAttribute("role") !== "option"
  )
    return;
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    current.click();
    return;
  }
  const options = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(
      '[role="option"]:not([aria-disabled="true"])',
    ),
  );
  const at = options.indexOf(current);
  const next =
    event.key === "ArrowDown"
      ? options[Math.min(at + 1, options.length - 1)]
      : event.key === "ArrowUp"
        ? options[Math.max(at - 1, 0)]
        : event.key === "Home"
          ? options[0]
          : event.key === "End"
            ? options.at(-1)
            : undefined;
  if (!next) return;
  event.preventDefault();
  next.focus();
  next.scrollIntoView({ block: "nearest", behavior: "instant" });
}
type ScrollToOption = (index: number) => void;
type PickerRow = {
  key: string;
  group: string | null;
  item?: { id: string; index: number };
};

function VirtualPickerList({
  ids,
  groups,
  search,
  scrollToOption,
  renderOption,
  className,
}: {
  ids: string[];
  groups: PickerComboboxGroup[] | null;
  search: string;
  scrollToOption: RefObject<ScrollToOption | null>;
  renderOption: (id: string, index: number) => React.ReactNode;
  className?: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  // Base UI indexes options only. The scroll window also includes headings.
  const { rows, itemRows } = useMemo(() => {
    const rows: PickerRow[] = [];
    const itemRows: number[] = [];
    const add = (id: string, group: string | null) => {
      rows.push({
        key: `item:${id}`,
        group,
        item: { id, index: itemRows.length },
      });
      itemRows.push(rows.length - 1);
    };
    if (groups) {
      for (const group of groups) {
        rows.push({ key: `group:${group.label}`, group: group.label });
        for (const id of group.items) add(id, group.label);
      }
    } else {
      for (const id of ids) add(id, null);
    }
    return { rows, itemRows };
  }, [groups, ids]);
  const getItemKey = useCallback(
    (index: number) => rows[index]?.key ?? index,
    [rows],
  );
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: rows.length,
    getScrollElement: () => list.current,
    getItemKey,
    estimateSize: PICKER_OPTION_SIZE,
    overscan: 6,
  });
  useImperativeHandle(
    scrollToOption,
    () => (index) => {
      const row = itemRows[index];
      if (index === 0) virtualizer.scrollToOffset(0);
      else if (row !== undefined)
        virtualizer.scrollToIndex(row, { align: "auto" });
    },
    [itemRows, virtualizer],
  );
  useLayoutEffect(() => {
    virtualizer.scrollToOffset(0);
  }, [search, virtualizer]);
  const visible = new Map<string | null, React.ReactNode[]>();
  for (const row of virtualizer.getVirtualItems()) {
    const data = rows[row.index];
    if (!data) continue;
    const element = (
      <div
        key={row.key}
        role="presentation"
        data-index={row.index}
        ref={virtualizer.measureElement}
        className={cn(
          "absolute inset-x-0 top-0",
          row.index < rows.length - 1 && "pb-1",
        )}
        style={{ transform: `translateY(${row.start}px)` }}
      >
        {data.item ? (
          renderOption(data.item.id, data.item.index)
        ) : (
          <ComboboxLabel>{data.group}</ComboboxLabel>
        )}
      </div>
    );
    const group = visible.get(data.group);
    if (group) group.push(element);
    else visible.set(data.group, [element]);
  }
  return (
    <ComboboxList ref={list} className={className}>
      {rows.length > 0 && (
        <div
          role="presentation"
          data-virtual-list="picker"
          className="relative shrink-0"
          style={{ height: virtualizer.getTotalSize() }}
        >
          {[...visible].map(([group, elements]) =>
            group === null ? (
              elements
            ) : (
              <ComboboxGroup key={group} aria-label={group}>
                {elements}
              </ComboboxGroup>
            ),
          )}
        </div>
      )}
    </ComboboxList>
  );
}

export function PickerField({
  label,
  accessibleLabel,
  value,
  options,
  onChange,
  placeholder,
  description,
  addLabel,
  onAdd,
  optional,
  required,
  clearLabel = "None",
  error,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  onSearchChange,
}: {
  label: string;
  /** Names the field for assistive tech when rows repeat the same label. */
  accessibleLabel?: string;
  value: string | null;
  options: PickerOption[];
  onChange: (id: string | null) => void;
  /** Shown inside the input when nothing is picked. */
  placeholder?: string;
  /** One-line hint under the input. */
  description?: string;
  /** Renders the `+ Add` row; the resolver creates the record and returns its
   *  id, which the picker then selects. */
  addLabel?: string;
  onAdd?: (name: string) => Promise<string>;
  /** Optional fields offer a clear row at the top of the list. */
  optional?: boolean;
  required?: boolean;
  clearLabel?: string;
  error?: string;
  /** More rows wait on the server; shows a Load more footer button. */
  hasMore?: boolean;
  /** True while the next page is on its way. */
  loadingMore?: boolean;
  /** Fetches the next page of options. */
  onLoadMore?: () => void;
  /** Lifts every typed query so the parent can search the server; the local
   *  foldSearch filter keeps narrowing the loaded rows on top. */
  onSearchChange?: (query: string) => void;
}) {
  // Inside a phone island the options take over that island, so the list is
  // never a cramped popup floating over the sheet.
  const host = useContext(SheetHostContext);
  const phone = useFormFactor();
  const sheet = Boolean(host) && phone;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const creatingRef = useRef(false);
  const previousValueRef = useRef(value);
  const inputRef = useRef<HTMLInputElement>(null);
  // True while the field's own focus came from a tap, so the whole name is
  // never selected out from under a finger that meant to place the caret.
  const pointerFocusRef = useRef(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const optionsRef = useRef<HTMLDivElement>(null);
  const anchorRef = useComboboxAnchor();
  const scrollToOption = useRef<ScrollToOption | null>(null);
  const fieldId = useId();
  const errorId = `${fieldId}-error`;
  const descriptionId = `${fieldId}-description`;
  const optionIndex = getOptionIndex(options);
  const selected = value === null ? null : optionIndex.byId.get(value);
  const typedName = query?.trim() ?? "";
  const search = foldSearch(typedName);
  const canCreate = Boolean(
    onAdd && addLabel && typedName && !optionIndex.exactNames.has(search),
  );
  const visibleError = createError ?? error;
  const describedBy =
    [description && descriptionId, visibleError && errorId]
      .filter(Boolean)
      .join(" ") || undefined;

  const clearOption = useMemo(
    () => ({ id: NONE_ID, name: clearLabel }),
    [clearLabel],
  );
  const { ids, groups } = useMemo(() => {
    if (!search)
      return {
        ids: optional ? optionIndex.optionalIds : optionIndex.ids,
        groups: optional ? null : optionIndex.groups,
      };

    // Words match in any order, as in the registers: "syntex kataria" still
    // finds KATARIA SYNTEX instead of offering to create it as a duplicate.
    const searchWords = search.split(/\s+/).filter(Boolean);
    const matching: PickerOption[] = [];
    if (
      optional &&
      searchWords.every((word) => foldSearch(clearLabel).includes(word))
    )
      matching.push(clearOption);
    for (const { option, searchName } of optionIndex.entries) {
      if (searchWords.every((word) => searchName.includes(word)))
        matching.push(option);
    }
    const ids = matching.map((option) => option.id);
    if (canCreate) ids.push(CREATE_ID);
    return {
      ids,
      groups: optional || canCreate ? null : groupOptions(matching),
    };
  }, [optional, clearLabel, clearOption, optionIndex, search, canCreate]);
  const virtualized = options.length >= VIRTUALIZE_OPTIONS_AT;
  // On a phone island a short list needs no search: focusing one would raise
  // the keyboard over half the island. Search stays for long lists and for
  // fields that can add a new name.
  const longList = options.length > SHEET_SEARCH_OVER;
  const sheetSearch = longList || Boolean(onAdd && addLabel);
  const focusableOptions = sheet && !longList;

  const renderOption = (id: string, index?: number) => {
    const size = index === undefined ? undefined : ids.length;
    if (id === CREATE_ID) {
      return (
        <ComboboxItem
          key={id}
          value={id}
          index={index}
          aria-setsize={size}
          aria-posinset={index === undefined ? undefined : index + 1}
          disabled={creating}
          className="picker-create-option ui-menu-add-row"
          data-only-option={ids.length === 1 || undefined}
        >
          {creating ? <Spinner aria-label="Adding…" /> : <Plus aria-hidden />}
          <span className="min-w-0 flex-1 whitespace-normal wrap-anywhere">
            {creating ? "Adding…" : `Add “${typedName}”`}
          </span>
        </ComboboxItem>
      );
    }
    const option = id === NONE_ID ? clearOption : optionIndex.byId.get(id);
    return option ? (
      <PickerItem
        key={id}
        option={option}
        index={index}
        size={size}
        focusable={focusableOptions}
      />
    ) : null;
  };

  const handleOpenChange = (next: boolean) => {
    // A sheet stays open until a pending Add lands, so its result is visible.
    if (!next && sheet && creatingRef.current) return;
    setOpen(next);
    if (next) previousValueRef.current = value;
    else if (!creatingRef.current) {
      setQuery(null);
      if (sheet) setCreateError(null);
    }
  };

  const createOption = async () => {
    if (!onAdd || !canCreate || creatingRef.current) return;
    creatingRef.current = true;
    setCreating(true);
    setCreateError(null);
    try {
      const id = await onAdd(typedName);
      // The new pick becomes the value a later close would restore.
      previousValueRef.current = id;
      onChange(id);
      setQuery(null);
      setOpen(false);
      if (!sheet) inputRef.current?.focus();
    } catch (cause) {
      setCreateError(
        friendlyError(cause, "Could not add this name. Try again."),
      );
      setOpen(true);
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  };

  const listClassName = sheet ? "picker-sheet-list" : undefined;
  const list = virtualized ? (
    <VirtualPickerList
      ids={ids}
      groups={groups}
      search={search}
      scrollToOption={scrollToOption}
      renderOption={renderOption}
      className={listClassName}
    />
  ) : groups ? (
    <ComboboxList className={listClassName}>
      {(group: PickerComboboxGroup) => (
        <ComboboxGroup key={group.label} items={group.items}>
          <ComboboxLabel>{group.label}</ComboboxLabel>
          <ComboboxCollection>
            {(id: string) => renderOption(id)}
          </ComboboxCollection>
        </ComboboxGroup>
      )}
    </ComboboxList>
  ) : (
    <ComboboxList className={listClassName}>
      {(id: string) => renderOption(id)}
    </ComboboxList>
  );

  const loadMoreFooter =
    hasMore && onLoadMore ? (
      <div className="flex justify-center px-3 pt-1 pb-1">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={loadingMore}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onLoadMore();
          }}
        >
          {loadingMore ? "Loading…" : "Load more"}
        </Button>
      </div>
    ) : null;

  const highlight = virtualized
    ? (
        id: string | undefined,
        { index, reason }: { index: number; reason: string },
      ) => {
        if (id === undefined || reason === "pointer") return;
        queueMicrotask(() => scrollToOption.current?.(index));
      }
    : undefined;
  const itemToStringLabel = (id: string) =>
    id === CREATE_ID
      ? typedName
      : id === NONE_ID
        ? clearLabel
        : (optionIndex.byId.get(id)?.name ?? "");
  const pickedValue = value ?? (optional ? NONE_ID : null);
  // An optional field whose clear label names a real default (an undyed color,
  // say) reads as filled rather than as an empty prompt. The sheet trigger
  // already shows that label as its value; the inline input shows it in the
  // foreground instead of the muted placeholder colour. A genuine "Choose …"
  // prompt keeps the muted look.
  const defaultLabel =
    optional && value === null && !selected && placeholder === clearLabel
      ? clearLabel
      : null;

  if (sheet) {
    return (
      <Field data-invalid={visibleError ? true : undefined}>
        <FieldLabel htmlFor={fieldId} required={required}>
          {label}
        </FieldLabel>
        <button
          ref={triggerRef}
          type="button"
          id={fieldId}
          role="combobox"
          aria-label={accessibleLabel ?? label}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? `${fieldId}-options` : undefined}
          aria-required={required ? "true" : undefined}
          aria-invalid={visibleError ? true : undefined}
          aria-describedby={describedBy}
          data-layout="field"
          data-placeholder={selected || optional ? undefined : ""}
          className={cn(SELECT_TRIGGER_CLASS, "w-full text-left")}
          onClick={() => handleOpenChange(true)}
        >
          <span className="ui-select-value">
            {selected?.name ?? (optional ? clearLabel : placeholder)}
          </span>
          <ChevronDown
            className="ui-trigger-chevron size-(--icon-size) text-muted-foreground"
            aria-hidden
          />
        </button>
        <FieldActionSheet
          open={open}
          onOpenChange={handleOpenChange}
          title={label}
          returnFocusRef={triggerRef}
          initialFocus={
            longList
              ? searchRef
              : () =>
                  optionsRef.current?.querySelector<HTMLElement>(
                    '[role="option"][aria-selected="true"]',
                  ) ??
                  optionsRef.current?.querySelector<HTMLElement>(
                    '[role="option"]:not([aria-disabled="true"])',
                  ) ??
                  true
          }
        >
          <Combobox
            inline
            open={open}
            items={groups ?? ids}
            filter={null}
            virtualized={virtualized}
            autoHighlight
            value={pickedValue}
            readOnly={creating}
            onItemHighlighted={highlight}
            itemToStringLabel={itemToStringLabel}
            inputValue={query ?? ""}
            onInputValueChange={(text, details) => {
              if (
                details.reason !== "input-change" &&
                details.reason !== "input-clear"
              )
                return;
              setQuery(text);
              setCreateError(null);
              onSearchChange?.(text);
            }}
            onValueChange={(next) => {
              if (next === CREATE_ID) {
                void createOption();
                return;
              }
              setCreateError(null);
              onChange(!next || next === NONE_ID ? null : next);
              handleOpenChange(false);
            }}
          >
            {/* Keys move between options only when they hold real focus. */}
            {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- Arrow keys and Enter act on the focused option inside. */}
            <div
              ref={optionsRef}
              className="picker-sheet"
              id={`${fieldId}-options`}
              onKeyDown={focusableOptions ? moveOptionFocus : undefined}
            >
              {sheetSearch && (
                <div className="picker-sheet-search">
                  <ComboboxPrimitive.Input
                    ref={searchRef}
                    render={<Input type="search" />}
                    aria-label={`Search ${label.toLowerCase()}`}
                    placeholder={
                      onAdd && addLabel ? "Search or type a new name" : "Search"
                    }
                    autoComplete="off"
                    enterKeyHint="search"
                    maxLength={160}
                  />
                  {createError && <FieldError>{createError}</FieldError>}
                </div>
              )}
              <ComboboxEmpty className="picker-sheet-empty">
                No matches.
              </ComboboxEmpty>
              {list}
              {loadMoreFooter}
            </div>
          </Combobox>
        </FieldActionSheet>
        {description && (
          <FieldDescription id={descriptionId}>{description}</FieldDescription>
        )}
        {visibleError && <FieldError id={errorId}>{visibleError}</FieldError>}
      </Field>
    );
  }

  return (
    <Field data-invalid={visibleError ? true : undefined}>
      <FieldLabel htmlFor={fieldId} required={required}>
        {label}
      </FieldLabel>
      <Combobox
        items={groups ?? ids}
        filter={null}
        virtualized={virtualized}
        autoHighlight
        value={pickedValue}
        readOnly={creating}
        open={open}
        onItemHighlighted={highlight}
        onOpenChange={(next, details) => {
          // Closing without picking restores the value the field opened
          // with, whatever dismissed the list; searching alone never clears
          // it, so dependent defaults stay put while staff type.
          if (!next && query !== null && details.reason !== "item-press") {
            onChange(previousValueRef.current);
          }
          handleOpenChange(next);
        }}
        inputValue={query ?? selected?.name ?? defaultLabel ?? ""}
        onInputValueChange={(text, details) => {
          if (
            details.reason !== "input-change" &&
            details.reason !== "input-clear"
          )
            return;
          setQuery(text);
          setCreateError(null);
          onSearchChange?.(text);
        }}
        itemToStringLabel={itemToStringLabel}
        onValueChange={(next, details) => {
          if (next === CREATE_ID) {
            details.cancel();
            void createOption();
            return;
          }
          if (
            details.reason === "input-change" ||
            details.reason === "input-clear"
          )
            return;
          handleOpenChange(false);
          setCreateError(null);
          onChange(!next || next === NONE_ID ? null : next);
        }}
      >
        <ComboboxInput
          ref={inputRef}
          anchorRef={anchorRef}
          id={fieldId}
          aria-label={accessibleLabel ?? label}
          aria-required={required ? "true" : undefined}
          aria-invalid={visibleError ? true : undefined}
          aria-describedby={describedBy}
          placeholder={placeholder}
          triggerLabel={`Show ${label.toLowerCase()} options`}
          autoComplete="off"
          enterKeyHint="next"
          maxLength={160}
          onPointerDown={() => {
            pointerFocusRef.current = true;
          }}
          onPointerUp={() => {
            pointerFocusRef.current = false;
          }}
          // A press can also end in a cancel or leave the field, and a flag
          // left standing would keep the next keyboard focus from selecting
          // the whole name for replacing.
          onPointerCancel={() => {
            pointerFocusRef.current = false;
          }}
          onBlur={() => {
            pointerFocusRef.current = false;
          }}
          onFocus={(event) => {
            // A tap keeps the caret where the finger landed; only a keyboard
            // or programmatic focus selects the whole name for replacing.
            if (pointerFocusRef.current) {
              pointerFocusRef.current = false;
              return;
            }
            event.currentTarget.select();
          }}
          className="w-full"
        />
        <ComboboxContent anchor={anchorRef} className="picker-dropdown">
          <ComboboxEmpty>No matches.</ComboboxEmpty>
          {list}
          {loadMoreFooter}
        </ComboboxContent>
      </Combobox>
      {description && (
        <FieldDescription id={descriptionId}>{description}</FieldDescription>
      )}
      {visibleError && <FieldError id={errorId}>{visibleError}</FieldError>}
    </Field>
  );
}
