import { useId, useMemo, useRef, useState } from "react";
import { Plus } from "lucide-react";

import { friendlyError } from "@kataria-syntex/app-core";

import { LoadingButton } from "@/ui/components/loading-button";
import { DialogIconButton } from "@/ui/components/icon-button";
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
  DialogDescription,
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
import { Spinner } from "@/ui/components/ui/spinner";
import { cn } from "@/ui/lib/cn";

/**
 * Reference pickers keep typing in the field. Their dropdown offers matches
 * and an explicit Add option, so a draft name is never saved as a selection.
 */

export type PickerOption = {
  id: string;
  name: string;
  /** Role chips (parties) — rendered after the name. */
  tags?: string[];
  /** Section head the row sits under; options arrive already grouped. */
  group?: string;
};

type PickerGroup = {
  label: string;
  options: PickerOption[];
};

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
  placeholder = "Name",
  submitLabel = "Add",
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  placeholder?: string;
  submitLabel?: string;
  /** Creates the record; rejects with the API error when saving fails. */
  onSubmit: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const fieldId = useId();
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
      <DialogContent showCloseButton={false} initialFocus={nameInputRef}>
        <DialogIconButton />
        <DialogHeader className="pr-16">
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            // Never let this submit reach an enclosing form through the React
            // tree — the picker opens inside the entry dialogs' forms.
            e.stopPropagation();
            void submit();
          }}
          noValidate
          className="flex flex-col gap-5"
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
            />
            {error && <FieldError>{error}</FieldError>}
          </Field>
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
              {submitLabel}
            </LoadingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Sentinel for the clear row — no record carries this id. */
const NONE_ID = "__none__";
const CREATE_ID = "__create__";

function groupOptions(options: PickerOption[]): PickerGroup[] | null {
  if (!options.every((option) => option.group)) return null;
  const groups = new Map<string, PickerOption[]>();
  for (const option of options) {
    const label = option.group ?? "";
    const existing = groups.get(label);
    if (existing) existing.push(option);
    else groups.set(label, [option]);
  }
  return [...groups].map(([label, grouped]) => ({ label, options: grouped }));
}

function PickerItem({ id, option }: { id: string; option: PickerOption }) {
  return (
    <ComboboxItem value={id} className="picker-option">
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
}

export function PickerField({
  label,
  value,
  options,
  onChange,
  placeholder,
  description,
  addLabel,
  onAdd,
  optional,
  clearLabel = "None",
  error,
}: {
  label: string;
  value: string | null;
  options: PickerOption[];
  onChange: (id: string | null) => void;
  /** Shown inside the input when nothing is picked. */
  placeholder: string;
  /** One-line hint under the input. */
  description?: string;
  /** Renders the `+ Add` row; the resolver creates the record and returns its
   *  id, which the picker then selects. */
  addLabel?: string;
  onAdd?: (name: string) => Promise<string>;
  /** Optional fields offer a clear row at the top of the list. */
  optional?: boolean;
  clearLabel?: string;
  error?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const creatingRef = useRef(false);
  const previousValueRef = useRef(value);
  const inputRef = useRef<HTMLInputElement>(null);
  const anchorRef = useComboboxAnchor();
  const fieldId = useId();
  const errorId = `${fieldId}-error`;
  const descriptionId = `${fieldId}-description`;
  const selected = options.find((option) => option.id === value) ?? null;
  const typedName = query?.trim() ?? "";
  const search = typedName.toLocaleLowerCase();
  const canCreate = Boolean(
    onAdd &&
    addLabel &&
    typedName &&
    !options.some(
      (option) => option.name.trim().toLocaleLowerCase() === search,
    ),
  );
  const visibleError = createError ?? error;

  const items = useMemo<PickerOption[]>(
    () =>
      [...(optional ? [{ id: NONE_ID, name: clearLabel }] : []), ...options]
        .filter(
          (option) =>
            !search || option.name.toLocaleLowerCase().includes(search),
        )
        .concat(canCreate ? [{ id: CREATE_ID, name: typedName }] : []),
    [optional, clearLabel, options, search, canCreate, typedName],
  );
  const optionById = useMemo(
    () =>
      new Map([
        ...options.map((option) => [option.id, option] as const),
        [NONE_ID, { id: NONE_ID, name: clearLabel }] as const,
        [CREATE_ID, { id: CREATE_ID, name: typedName }] as const,
      ]),
    [options, clearLabel, typedName],
  );
  const groups = useMemo(
    () => (optional ? null : groupOptions(items)),
    [items, optional],
  );
  const comboboxItems = useMemo<PickerComboboxGroup[] | string[]>(
    () =>
      groups
        ? groups.map((group) => ({
            label: group.label,
            items: group.options.map((option) => option.id),
          }))
        : items.map((option) => option.id),
    [groups, items],
  );

  const renderOption = (id: string) => {
    if (id === CREATE_ID) {
      return (
        <ComboboxItem
          key={id}
          value={id}
          disabled={creating}
          className="picker-create-option"
          data-only-option={items.length === 1 || undefined}
        >
          {creating ? (
            <Spinner aria-label="Adding" />
          ) : (
            <Plus className="size-4" aria-hidden />
          )}
          <span className="min-w-0 flex-1 whitespace-normal wrap-anywhere">
            {creating ? "Adding…" : `Add “${typedName}”`}
          </span>
        </ComboboxItem>
      );
    }
    const option = optionById.get(id);
    return option ? <PickerItem key={id} id={id} option={option} /> : null;
  };

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) previousValueRef.current = value;
    else if (!creatingRef.current) setQuery(null);
  };

  const createOption = async () => {
    if (!onAdd || !canCreate || creatingRef.current) return;
    creatingRef.current = true;
    setCreating(true);
    setCreateError(null);
    try {
      const id = await onAdd(typedName);
      onChange(id);
      setQuery(null);
      setOpen(false);
      inputRef.current?.focus();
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

  return (
    <Field data-invalid={visibleError ? true : undefined}>
      <FieldLabel htmlFor={fieldId}>{label}</FieldLabel>
      <Combobox
        items={comboboxItems}
        filter={null}
        autoHighlight
        value={value ?? (optional ? NONE_ID : null)}
        readOnly={creating}
        open={open}
        onOpenChange={(next, details) => {
          if (!next && details.reason === "escape-key" && query !== null) {
            onChange(previousValueRef.current);
          }
          handleOpenChange(next);
        }}
        inputValue={query ?? selected?.name ?? ""}
        onInputValueChange={(text, details) => {
          if (
            details.reason !== "input-change" &&
            details.reason !== "input-clear"
          )
            return;
          setQuery(text);
          setCreateError(null);
          if (value) onChange(null);
        }}
        itemToStringLabel={(id) => optionById.get(id)?.name ?? ""}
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
          aria-label={label}
          aria-invalid={visibleError ? true : undefined}
          aria-describedby={
            [description && descriptionId, visibleError && errorId]
              .filter(Boolean)
              .join(" ") || undefined
          }
          placeholder={placeholder}
          triggerLabel={`Show ${label.toLowerCase()} options`}
          autoComplete="off"
          maxLength={160}
          onFocus={(event) => event.currentTarget.select()}
          className="w-full"
        />
        <ComboboxContent
          anchor={anchorRef}
          presentation="dropdown"
          className="picker-dropdown"
          sheetOpen={open}
          onSheetOpenChange={handleOpenChange}
          sheetTitle={`Choose ${label.toLowerCase()}`}
        >
          <ComboboxEmpty>No matches.</ComboboxEmpty>
          {groups ? (
            <ComboboxList>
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
            <ComboboxList>{(id: string) => renderOption(id)}</ComboboxList>
          )}
        </ComboboxContent>
      </Combobox>
      {description && (
        <FieldDescription id={descriptionId}>{description}</FieldDescription>
      )}
      {visibleError && <FieldError id={errorId}>{visibleError}</FieldError>}
    </Field>
  );
}
