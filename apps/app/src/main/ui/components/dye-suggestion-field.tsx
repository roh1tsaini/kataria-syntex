import { Autocomplete } from "@base-ui/react/autocomplete";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import type { DyeSuggestion } from "@kataria-syntex/shared/dye-catalog";
import { foldSearch } from "@kataria-syntex/shared/format";
import { useContext, useId, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { fetchDyeSuggestions } from "@/lib/business-api";
import { registerAccountKey } from "@/lib/query";
import { FieldActionSheet } from "@/ui/components/ui/action-sheet";
import { ComboboxContent, ComboboxList } from "@/ui/components/ui/combobox";
import { Field, FieldError, FieldLabel } from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { SELECT_TRIGGER_CLASS } from "@/ui/components/ui/select";
import { SheetHostContext } from "@/ui/components/ui/sheet-morph";
import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { cn } from "@/ui/lib/cn";

const SHADE_CODE = /^#[\da-f]{6}$/i;

/** A pause in typing before the suggestion list searches again. */
const DYE_SUGGESTION_DELAY_MS = 180;

/** Supplier code, strength and any non-powder form, else the shade text. */
function suggestionFacts(item: DyeSuggestion): string {
  const form =
    item.form === "liquid"
      ? "Liquid"
      : item.form === "grains"
        ? "Grains"
        : null;
  return (
    [item.code, item.strength, form].filter(Boolean).join(" · ") ||
    (SHADE_CODE.test(item.shade) ? item.shade : "")
  );
}
const OPTION_CLASS =
  "ui-menu-item flex min-h-(--row-h-menu) items-center gap-2 rounded-(--radius-menu-item) px-3 py-2 text-(length:--text-body) select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground";

export function DyeSuggestionField({
  label,
  accessibleLabel,
  value,
  onChange,
  error,
  required,
}: {
  label: string;
  /** Row-numbered accessible name for entry-table cells, matching PickerField. */
  accessibleLabel?: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  required?: boolean;
}) {
  const id = useId();
  const account = registerAccountKey(useAuth((state) => state.user));
  // Inside a phone island the suggestions take over that island instead of
  // floating a popup over it.
  const host = useContext(SheetHostContext);
  const phone = useFormFactor();
  const sheet = Boolean(host) && phone;
  const searchRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const highlighted = useRef<string | null>(null);
  const [open, setOpen] = useState(false);
  // The phone island searches with its own text; the field changes only when
  // staff pick a dye, keep the typed name or press Enter. Back leaves it.
  const [search, setSearch] = useState(value);
  const text = sheet ? search : value;
  const inputQuery = foldSearch(text.trim());
  // The suggestions wait for a pause in typing, and settle nothing while the
  // picker is closed.
  const query = useDebouncedValue(inputQuery, DYE_SUGGESTION_DELAY_MS, open);

  const matchesQuery = inputQuery === query;
  const suggestions = useQuery({
    queryKey: ["dye-suggestions", account, query],
    queryFn: ({ signal }) => fetchDyeSuggestions(query, signal),
    enabled: Boolean(account) && open && matchesQuery,
    staleTime: 15 * 60_000,
  });
  const items = matchesQuery ? (suggestions.data ?? []) : [];
  const status =
    !matchesQuery || suggestions.isPending
      ? "Looking up dyes…"
      : suggestions.isError
        ? "Dye suggestions are unavailable."
        : "No matching dyes.";
  const current = value.trim();
  const typed = text.trim();
  const exact = items.some(
    (item) => foldSearch(item.name.trim()) === foldSearch(typed),
  );

  const openSheet = () => {
    setSearch(value);
    setOpen(true);
  };
  // An inline list never fills its input, so the island commits the pick.
  const pick = (name: string) => {
    onChange(name);
    setOpen(false);
  };
  const options = (
    <ComboboxList className={sheet ? "picker-sheet-list" : undefined}>
      {(item: (typeof items)[number]) => (
        <Autocomplete.Item
          key={JSON.stringify([item.name, item.shade, item.code])}
          value={item}
          className={OPTION_CLASS}
          onClick={sheet ? () => pick(item.name) : undefined}
        >
          {SHADE_CODE.test(item.shade) && (
            <span
              aria-hidden="true"
              className="size-(--icon-size) shrink-0 rounded-full border border-border"
              style={{ backgroundColor: item.shade }}
            />
          )}
          <span className="min-w-0 flex-1 wrap-break-word">{item.name}</span>
          <span className="font-mono text-(length:--text-meta) tracking-(--tracking-code) text-muted-foreground">
            {suggestionFacts(item)}
          </span>
        </Autocomplete.Item>
      )}
    </ComboboxList>
  );

  if (sheet) {
    return (
      <Field data-invalid={Boolean(error)}>
        <FieldLabel htmlFor={id} required={required}>
          {label}
        </FieldLabel>
        <button
          ref={triggerRef}
          type="button"
          id={id}
          role="combobox"
          aria-label={accessibleLabel ?? label}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? `${id}-options` : undefined}
          aria-required={required ? "true" : undefined}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-help` : undefined}
          data-layout="field"
          data-placeholder={current ? undefined : ""}
          className={cn(SELECT_TRIGGER_CLASS, "w-full text-left")}
          onClick={openSheet}
        >
          <span className="ui-select-value">
            {current || "Choose or type a dye"}
          </span>
          <ChevronDown
            className="ui-trigger-chevron size-(--icon-size) text-muted-foreground"
            aria-hidden
          />
        </button>
        <FieldActionSheet
          open={open}
          onOpenChange={setOpen}
          title={label}
          initialFocus={searchRef}
          returnFocusRef={triggerRef}
        >
          <Autocomplete.Root
            inline
            open={open}
            items={items}
            filter={null}
            itemToStringValue={(item) => item.name}
            value={search}
            onValueChange={setSearch}
            onItemHighlighted={(item) => {
              highlighted.current = item?.name ?? null;
            }}
          >
            <div className="picker-sheet" id={`${id}-options`}>
              <div className="picker-sheet-search">
                <Autocomplete.Input
                  ref={searchRef}
                  render={<Input type="search" />}
                  aria-label={`Search ${label.toLowerCase()}`}
                  placeholder="Name, short name or code"
                  maxLength={120}
                  autoComplete="off"
                  enterKeyHint="done"
                  onKeyDown={(event) => {
                    if (event.key !== "Enter") return;
                    // Enter picks the highlighted dye, or keeps the typed name.
                    event.preventDefault();
                    if (
                      highlighted.current &&
                      event.currentTarget.getAttribute("aria-activedescendant")
                    )
                      pick(highlighted.current);
                    else if (typed) pick(typed);
                    else setOpen(false);
                  }}
                />
              </div>
              <Autocomplete.Empty className="picker-sheet-empty text-muted-foreground">
                {status}
              </Autocomplete.Empty>
              {options}
              {typed && !exact && (
                <button
                  type="button"
                  className={cn(
                    OPTION_CLASS,
                    // The island's own list clips an outside outline, so the
                    // create row draws its focus ring inside its edge.
                    "picker-create-option ui-menu-add-row relative w-full shrink-0 focus-visible:outline-solid focus-visible:outline-(length:--focus-outline-w) focus-visible:-outline-offset-(length:--focus-outline-w) focus-visible:outline-ring",
                  )}
                  data-only-option={items.length === 0 || undefined}
                  onClick={() => pick(typed)}
                >
                  <Check className="size-(--icon-size)" aria-hidden />
                  <span className="min-w-0 flex-1 text-left wrap-anywhere">
                    Use “{typed}”
                  </span>
                </button>
              )}
            </div>
          </Autocomplete.Root>
        </FieldActionSheet>
        {error && <FieldError id={`${id}-help`}>{error}</FieldError>}
      </Field>
    );
  }

  return (
    <Field data-invalid={Boolean(error)}>
      <FieldLabel htmlFor={id} required={required}>
        {label}
      </FieldLabel>
      <Autocomplete.Root
        items={items}
        filter={null}
        itemToStringValue={(item) => item.name}
        value={value}
        onValueChange={onChange}
        open={open}
        onOpenChange={setOpen}
        openOnInputClick
      >
        <Autocomplete.Input
          render={<Input />}
          id={id}
          maxLength={120}
          autoComplete="off"
          aria-label={accessibleLabel ?? label}
          aria-required={required ? "true" : undefined}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-help` : undefined}
        />
        <ComboboxContent>
          <Autocomplete.Empty className="text-(length:--text-body) text-muted-foreground">
            <span className="block px-3 py-2">{status}</span>
          </Autocomplete.Empty>
          {options}
        </ComboboxContent>
      </Autocomplete.Root>
      {error && <FieldError id={`${id}-help`}>{error}</FieldError>}
    </Field>
  );
}
