import { Autocomplete } from "@base-ui/react/autocomplete";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@kataria-syntex/app-core";
import { useEffect, useId, useState } from "react";
import { fetchDyeSuggestions } from "@/lib/business-api";
import { registerAccountKey } from "@/lib/query";
import { ComboboxContent, ComboboxList } from "@/ui/components/ui/combobox";
import { Field, FieldError, FieldLabel } from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";

export function DyeSuggestionField({
  label,
  value,
  onChange,
  error,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
}) {
  const id = useId();
  const account = registerAccountKey(useAuth((state) => state.user));
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(value.trim().toLowerCase());
  const inputQuery = value.trim().toLowerCase();
  useEffect(() => {
    if (!open || query === inputQuery) return;
    const timer = setTimeout(() => setQuery(inputQuery), 180);
    return () => clearTimeout(timer);
  }, [open, inputQuery, query]);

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

  return (
    <Field data-invalid={Boolean(error)}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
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
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-help` : undefined}
        />
        <ComboboxContent>
          <Autocomplete.Empty className="text-sm text-muted-foreground">
            <span className="block px-3 py-2">{status}</span>
          </Autocomplete.Empty>
          <ComboboxList>
            {(item: (typeof items)[number]) => (
              <Autocomplete.Item
                key={JSON.stringify([item.name, item.shade])}
                value={item}
                className="ui-menu-item flex min-h-(--row-h-menu) items-center gap-2 rounded-(--radius-menu-item) px-3 py-2 text-(length:--text-body) select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground"
              >
                <span className="min-w-0 flex-1 wrap-break-word">
                  {item.name}
                </span>
                {/^#[\da-f]{6}$/i.test(item.shade) && (
                  <span
                    aria-hidden="true"
                    className="size-4 shrink-0 rounded-full border border-border"
                    style={{ backgroundColor: item.shade }}
                  />
                )}
                <span className="text-xs text-muted-foreground">
                  {item.shade}
                </span>
              </Autocomplete.Item>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Autocomplete.Root>
      {error && <FieldError id={`${id}-help`}>{error}</FieldError>}
    </Field>
  );
}
