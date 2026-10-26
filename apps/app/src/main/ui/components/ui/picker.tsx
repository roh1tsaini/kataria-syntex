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
  ComboboxTrigger,
  ComboboxValue,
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
import { cn } from "@/ui/lib/cn";

/**
 * Every reference picker (design.md "Option lists"): one searchable dropdown
 * with a `+ Add` row at its end. `+ Add` opens the thin create dialog — name
 * only — and saving selects the new record; the open form keeps every other
 * field as typed.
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

/** Name-only create dialog shared by every picker and the company switcher. */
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
      <DialogContent
        showCloseButton={false}
        presentation="form"
        initialFocus={nameInputRef}
      >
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
          className="flex min-h-0 flex-1 flex-col gap-4"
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
          <DialogFooter className="mt-auto pt-4">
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
    <ComboboxItem value={id}>
      <span
        className={cn(
          "min-w-0 flex-1 truncate",
          id === NONE_ID && "font-normal text-muted-foreground",
        )}
      >
        {option.name}
      </span>
      {option.tags?.map((tag) => (
        <Badge key={tag} variant="secondary" className="shrink-0">
          {tag}
        </Badge>
      ))}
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
  /** Shown inside the trigger when nothing is picked. */
  placeholder: string;
  /** One-line hint under the trigger. */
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
  const [thinOpen, setThinOpen] = useState(false);
  const [query, setQuery] = useState("");
  const fieldId = useId();

  const items = useMemo<PickerOption[]>(
    () =>
      optional ? [{ id: NONE_ID, name: clearLabel }, ...options] : options,
    [optional, clearLabel, options],
  );
  const optionById = useMemo(
    () => new Map(items.map((option) => [option.id, option])),
    [items],
  );
  const selected = options.find((option) => option.id === value) ?? null;
  const noneOption = optional ? items[0] : null;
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
    const option = optionById.get(id);
    return option ? <PickerItem key={id} id={id} option={option} /> : null;
  };

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) setQuery("");
  };

  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={fieldId}>{label}</FieldLabel>
      <Combobox
        items={comboboxItems}
        value={value ?? (optional ? NONE_ID : null)}
        open={open}
        onOpenChange={handleOpenChange}
        inputValue={query}
        onInputValueChange={setQuery}
        itemToStringLabel={(id) => optionById.get(id)?.name ?? ""}
        onValueChange={(next) => {
          handleOpenChange(false);
          onChange(!next || next === NONE_ID ? null : next);
        }}
      >
        <ComboboxTrigger
          id={fieldId}
          aria-label={`${label}: ${selected?.name ?? noneOption?.name ?? placeholder}`}
          aria-invalid={error ? true : undefined}
          render={
            <Button
              variant="outline"
              className={cn(
                "w-full justify-between font-normal text-left",
                !selected && "text-muted-foreground",
              )}
            />
          }
          className="w-full"
        >
          <ComboboxValue>
            {(selectedId) =>
              optionById.get(typeof selectedId === "string" ? selectedId : "")
                ?.name ?? placeholder
            }
          </ComboboxValue>
        </ComboboxTrigger>
        <ComboboxContent
          sheetOpen={open}
          onSheetOpenChange={handleOpenChange}
          sheetTitle={`Choose ${label.toLowerCase()}`}
        >
          <ComboboxInput
            showTrigger={false}
            placeholder="Search"
            aria-label={`Search ${label.toLowerCase()}`}
          />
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
          {onAdd && addLabel && (
            <div className="border-t border-border mt-1 pt-1">
              <Button
                type="button"
                variant="ghost"
                className="h-10 w-full justify-start gap-2 rounded-(--radius-inner) px-3 font-medium text-foreground hover:bg-muted touch-44"
                onClick={() => {
                  handleOpenChange(false);
                  setThinOpen(true);
                }}
              >
                <Plus className="size-4" aria-hidden />
                {addLabel}
              </Button>
            </div>
          )}
        </ComboboxContent>
      </Combobox>
      {description && <FieldDescription>{description}</FieldDescription>}
      {error && <FieldError>{error}</FieldError>}

      {onAdd && addLabel && (
        <ThinCreateDialog
          open={thinOpen}
          onOpenChange={setThinOpen}
          title={addLabel}
          onSubmit={async (name) => {
            const createdId = await onAdd(name);
            onChange(createdId);
          }}
        />
      )}
    </Field>
  );
}
