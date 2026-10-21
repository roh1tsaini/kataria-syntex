import { Fragment, useId, useMemo, useRef, useState } from "react";
import { ChevronDown, Plus } from "lucide-react";

import { friendlyError } from "@kataria-syntex/app-core";

import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/ui/components/ui/field";
import { Input, inputVariants } from "@/ui/components/ui/input";
import { RowButton } from "@/ui/components/ui/row-button";
import { SearchField } from "@/ui/components/ui/search-field";
import { cn } from "@/ui/lib/cn";

/**
 * Every reference picker (design.md "Pickers"): a searchable list with a
 * `+ Add` row at its end. `+ Add` opens the thin create dialog — name only —
 * and saving selects the new record and closes both surfaces; the open form
 * keeps every other field as typed.
 */

export type PickerOption = {
  id: string;
  name: string;
  /** Role chips (parties) — rendered after the name. */
  tags?: string[];
  /** Section head the row sits under; options arrive already grouped. */
  group?: string;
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
      <DialogContent className="max-w-sm">
        <DialogHeader>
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
          className="flex flex-col gap-4"
        >
          <Field data-invalid={error ? true : undefined}>
            <FieldLabel htmlFor={fieldId}>Name</FieldLabel>
            <Input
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
            <Button type="submit" loading={saving}>
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PickerRow({
  selected,
  muted,
  name,
  tags,
  onClick,
}: {
  selected: boolean;
  muted?: boolean;
  name: string;
  tags?: string[];
  onClick: () => void;
}) {
  return (
    <RowButton
      selected={selected}
      muted={muted}
      showCheck
      onClick={onClick}
      trailing={tags?.map((tag) => (
        <Badge key={tag} variant="secondary" className="shrink-0">
          {tag}
        </Badge>
      ))}
    >
      {name}
    </RowButton>
  );
}

export function PickerField({
  label,
  value,
  options,
  onChange,
  placeholder,
  dialogTitle,
  dialogDescription,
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
  dialogTitle: string;
  dialogDescription?: string;
  /** Renders the `+ Add` row; the resolver creates the record and returns its
   *  id, which the picker then selects before closing. */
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

  const selected = options.find((option) => option.id === value) ?? null;
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((option) => option.name.toLowerCase().includes(q));
  }, [options, query]);

  const select = (id: string | null) => {
    onChange(id);
    setOpen(false);
  };

  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={fieldId}>{label}</FieldLabel>
      <button
        id={fieldId}
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-invalid={error ? true : undefined}
        className={cn(
          inputVariants(),
          "flex items-center justify-between gap-2 text-left",
        )}
      >
        <span
          className={cn(
            "min-w-0 truncate",
            !selected && "text-muted-foreground",
          )}
        >
          {selected?.name ?? placeholder}
        </span>
        <ChevronDown
          className="size-4 shrink-0 text-muted-foreground"
          aria-hidden
        />
      </button>
      {error && <FieldError>{error}</FieldError>}

      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setQuery("");
        }}
      >
        <DialogContent className="flex max-h-[min(32rem,calc(100dvh-2rem))] max-w-sm flex-col gap-2 max-sm:max-h-[85dvh]">
          <DialogHeader>
            <DialogTitle>{dialogTitle}</DialogTitle>
            {dialogDescription && (
              <DialogDescription>{dialogDescription}</DialogDescription>
            )}
          </DialogHeader>
          <SearchField
            value={query}
            onChange={setQuery}
            label={`Search ${dialogTitle.toLowerCase()}`}
            placeholder="Search"
          />
          <div className="-mx-2 min-h-0 flex-1 overflow-y-auto p-2">
            {optional && (
              <PickerRow
                selected={value === null}
                muted
                name={clearLabel}
                onClick={() => select(null)}
              />
            )}
            {filtered.map((option, index) => (
              <Fragment key={option.id}>
                {option.group &&
                  option.group !== filtered[index - 1]?.group && (
                    <div className="px-2 pb-1 pt-2">
                      <span className="text-xs font-medium text-muted-foreground">
                        {option.group}
                      </span>
                    </div>
                  )}
                <PickerRow
                  selected={option.id === value}
                  name={option.name}
                  tags={option.tags}
                  onClick={() => select(option.id)}
                />
              </Fragment>
            ))}
            {filtered.length === 0 && (
              <p className="px-2 py-6 text-center text-sm text-muted-foreground">
                No matches.
              </p>
            )}
            {onAdd && addLabel && (
              <RowButton
                accent
                className="mt-1.5"
                onClick={() => setThinOpen(true)}
                leading={<Plus className="size-4 shrink-0" aria-hidden />}
              >
                {addLabel}
              </RowButton>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {onAdd && addLabel && (
        <ThinCreateDialog
          open={thinOpen}
          onOpenChange={setThinOpen}
          title={addLabel}
          onSubmit={async (name) => {
            const createdId = await onAdd(name);
            onChange(createdId);
            setOpen(false);
            setQuery("");
          }}
        />
      )}
    </Field>
  );
}
