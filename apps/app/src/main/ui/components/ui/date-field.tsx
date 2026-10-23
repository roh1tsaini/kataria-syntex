import { useEffect, useId, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { fmtDay } from "@kataria-syntex/shared";

import { Button } from "@/ui/components/ui/button";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/ui/components/ui/select";
import { cn } from "@/ui/lib/cn";

/**
 * The one date field (design.md "Date field"): one quick-pick dropdown
 * (Today / Tomorrow / Yesterday) plus a built-in month calendar — never the
 * OS picker. Values are local-time `YYYY-MM-DD` strings;
 * `Date.prototype.toISOString` is banned here because it shifts the day for
 * anyone east or west of UTC.
 */

export function toIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function todayIso(): string {
  return toIsoDate(new Date());
}

export function addDaysIso(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(year, month - 1, day + days);
  return toIsoDate(date);
}

function monthOf(iso: string): { year: number; month: number } {
  const [year, month] = iso.split("-").map(Number);
  return { year, month: month - 1 };
}

function isoOf(year: number, month: number, day: number): string {
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

export function DateField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (iso: string) => void;
}) {
  const today = useMemo(() => todayIso(), []);
  const labelId = useId();
  const [view, setView] = useState(() => monthOf(value));

  // Quick picks (and any outside change) move the calendar to that month.
  useEffect(() => {
    setView(monthOf(value));
  }, [value]);

  const quickPicks = [
    { value: today, label: "Today" },
    { value: addDaysIso(today, 1), label: "Tomorrow" },
    { value: addDaysIso(today, -1), label: "Yesterday" },
  ];
  // A date picked from the calendar is not one of the quick picks — show it
  // as its own option so the trigger always names the selected day.
  const picks = quickPicks.some((pick) => pick.value === value)
    ? quickPicks
    : [{ value, label: fmtDay(value) }, ...quickPicks];

  const cells = useMemo(() => {
    const firstWeekday = new Date(view.year, view.month, 1).getDay();
    const daysInMonth = new Date(view.year, view.month + 1, 0).getDate();
    return [
      ...Array.from({ length: firstWeekday }, () => null),
      ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
    ];
  }, [view]);

  const changeMonth = (delta: number) => {
    setView((current) => {
      const date = new Date(current.year, current.month + delta, 1);
      return { year: date.getFullYear(), month: date.getMonth() };
    });
  };

  const monthLabel = new Date(view.year, view.month, 1).toLocaleDateString(
    "en-IN",
    { month: "long", year: "numeric" },
  );

  return (
    <Field aria-labelledby={labelId}>
      <div className="flex items-center justify-between gap-2">
        <FieldLabel id={labelId}>{label}</FieldLabel>
        <Select
          items={picks}
          value={value}
          onValueChange={(next) => {
            if (next) onChange(next);
          }}
        >
          <SelectTrigger
            size="sm"
            aria-label={`${label} quick picks: ${
              picks.find((pick) => pick.value === value)?.label ?? fmtDay(value)
            }`}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {picks.map((pick) => (
              <SelectItem key={pick.value} value={pick.value}>
                {pick.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="rounded-2xl bg-popover p-3 shadow-lg ring-1 ring-foreground/5 dark:ring-foreground/10">
        <div className="flex items-center justify-between gap-2">
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => changeMonth(-1)}
            aria-label="Previous month"
            title="Previous month"
          >
            <ChevronLeft aria-hidden />
          </Button>
          <span className="text-sm font-semibold">{monthLabel}</span>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => changeMonth(1)}
            aria-label="Next month"
            title="Next month"
          >
            <ChevronRight aria-hidden />
          </Button>
        </div>
        <div className="mt-1 grid grid-cols-7 gap-0.5">
          {WEEKDAYS.map((day, index) => (
            <span
              key={index}
              aria-hidden
              className="grid place-items-center py-1 text-xs font-medium text-muted-foreground"
            >
              {day}
            </span>
          ))}
          {cells.map((day, index) => {
            if (day === null) return <span key={`blank-${index}`} />;
            const iso = isoOf(view.year, view.month, day);
            const selected = iso === value;
            const isToday = iso === today;
            return (
              <button
                key={iso}
                type="button"
                onClick={() => onChange(iso)}
                aria-pressed={selected}
                aria-label={fmtDay(iso)}
                className={cn(
                  "grid size-9 touch-44 place-items-center rounded-md text-sm tabular-nums outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30",
                  selected
                    ? "bg-primary font-semibold text-primary-foreground"
                    : cn(
                        "text-foreground active:bg-muted",
                        !isToday && "[@media(hover:hover)]:hover:bg-muted",
                        isToday && "ring-1 ring-border",
                      ),
                )}
              >
                {day}
              </button>
            );
          })}
        </div>
      </div>
    </Field>
  );
}
