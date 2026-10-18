import { Fragment, useId, useMemo, useState } from "react";
import { Check, ChevronDown, Plus } from "lucide-react";

import { friendlyError } from "@kataria-syntex/app-core";

import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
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
  const fieldId = useId();

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setName("");
      setError(null);
    }
    onOpenChange(next);
  };

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Enter a name.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSubmit(trimmed);
      setName("");
      onOpenChange(false);
    } catch (err) {
      setError(friendlyError(err, "Could not save. Try again."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader className="pr-8">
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
              onChange={(e) => setName(e.target.value)}
              placeholder={placeholder}
              autoComplete="off"
              aria-invalid={error ? true : undefined}
            />
            {error && <FieldError>{error}</FieldError>}
          </Field>
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              type="button"
              onClick={() => handleOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              {submitLabel}
            </Button>
          </div>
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
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "btn-motion flex min-h-11 w-full items-center gap-2 rounded-md px-3 py-2 text-left",
        !selected && "[@media(hover:hover)]:hover:bg-muted active:bg-muted",
      )}
    >
      <span
        className={cn(
          "min-w-0 flex-1 truncate text-[13px]",
          muted && "text-muted-foreground",
          selected && "font-medium",
        )}
      >
        {name}
      </span>
      {tags?.map((tag) => (
        <Badge key={tag} variant="secondary" className="shrink-0 font-medium">
          {tag}
        </Badge>
      ))}
      {selected && (
        <Check className="size-4 shrink-0 text-primary" aria-hidden />
      )}
    </button>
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
        className="field-control flex h-11 w-full items-center justify-between gap-2 rounded-md border border-input px-3 text-left text-[15px] touch-44 sm:h-10 sm:text-sm"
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
        <DialogContent className="flex max-h-[min(32rem,calc(100dvh-2rem))] max-w-sm flex-col gap-4 max-sm:max-h-[85dvh]">
          <DialogHeader className="pr-8">
            <DialogTitle>{dialogTitle}</DialogTitle>
            {dialogDescription && (
              <DialogDescription>{dialogDescription}</DialogDescription>
            )}
          </DialogHeader>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search"
            aria-label={`Search ${dialogTitle.toLowerCase()}`}
            autoComplete="off"
            className="field-control h-11 w-full rounded-md border border-input bg-card px-3 text-[15px] placeholder:text-muted-foreground sm:h-10 sm:text-sm"
          />
          <div className="-mx-2 min-h-0 flex-1 overflow-y-auto">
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
                    <div className="px-3 pb-1 pt-3">
                      <span className="micro-label">{option.group}</span>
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
              <p className="px-3 py-6 text-center text-[13px] text-muted-foreground">
                No matches.
              </p>
            )}
            {onAdd && addLabel && (
              <button
                type="button"
                onClick={() => setThinOpen(true)}
                className="btn-motion mt-1 flex min-h-11 w-full items-center gap-2 rounded-md px-3 py-2 text-left text-[13px] font-medium text-primary [@media(hover:hover)]:hover:bg-muted active:bg-muted"
              >
                <Plus className="size-4 shrink-0" aria-hidden />
                {addLabel}
              </button>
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
