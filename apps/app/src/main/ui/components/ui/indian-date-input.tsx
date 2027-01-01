import { useState, type KeyboardEvent } from "react";
import { fmtDay, typedDay } from "@kataria-syntex/shared/format";

import { Input } from "@/ui/components/ui/input";

/** Parses a typed Indian day-month-year date into the stored ISO day. A phone's
 *  number keypad has no slash, so a dot, a dash or no mark at all reads too. */
function parseIndianDate(text: string): string | null {
  const match =
    /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text.trim()) ??
    /^(\d{2})(\d{2})(\d{4})$/.exec(text.trim());
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  )
    return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** A compact date field: typed in numbers as DD/MM/YYYY, and shown like every
 *  other date once the person moves on. */
export function IndianDateInput({
  label,
  value,
  onChange,
  onEnter,
}: {
  label: string;
  value: string;
  /** A whole date, or blank when the field was emptied. */
  onChange: (iso: string) => void;
  /** Enter on a field that holds a whole date or nothing. */
  onEnter?: () => void;
}) {
  /** What is being typed; null while the field is only showing its date. */
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className="ui-date-input">
      <span>{label}</span>
      <Input
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder="DD/MM/YYYY"
        aria-label={label}
        value={draft ?? (value ? fmtDay(value) : "")}
        onFocus={() => setDraft(value ? typedDay(value) : "")}
        onChange={(event) => {
          const next = event.currentTarget.value;
          setDraft(next);
          if (!next.trim()) return onChange("");
          const iso = parseIndianDate(next);
          if (iso) onChange(iso);
        }}
        onBlur={() => setDraft(null)}
        onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
          if (event.key !== "Escape") event.stopPropagation();
          if (event.key !== "Enter") return;
          event.preventDefault();
          const typed = event.currentTarget.value.trim();
          // A half-typed date stays in the field to be finished. A field left
          // showing its date has no draft and is always whole.
          if (draft === null || !typed || parseIndianDate(typed)) onEnter?.();
        }}
      />
    </label>
  );
}
