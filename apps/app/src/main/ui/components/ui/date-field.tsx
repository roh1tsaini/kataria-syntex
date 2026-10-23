import { useEffect, useId, useMemo, useState } from "react";

import { CalendarIcon } from "lucide-react";

import { fmtDay } from "@kataria-syntex/shared";

import { Button } from "@/ui/components/ui/button";
import { Calendar } from "@/ui/components/ui/calendar";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/ui/components/ui/popover";
import { cn } from "@/ui/lib/cn";

/**
 * The one date field (design.md "Date field"): a popover trigger naming the
 * selected day, quick picks (Today / Tomorrow / Yesterday) and the shadcn
 * calendar — day cells sized up to a 44px touch target on mobile. Values are
 * local-time `YYYY-MM-DD` strings; `Date.prototype.toISOString` is banned
 * here because it shifts the day for anyone east or west of UTC.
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
  return toIsoDate(new Date(year, month - 1, day + days));
}

function parseIso(iso: string): Date | undefined {
  const [year, month, day] = iso.split("-").map(Number);
  if (!year || !month || !day) return undefined;
  return new Date(year, month - 1, day);
}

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
  const triggerId = `${labelId}-date`;
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(() => parseIso(value));

  // External value changes (reset, edit) move the visible month.
  useEffect(() => {
    setView(parseIso(value));
  }, [value]);

  const selected = parseIso(value);
  const quickPicks = [
    { value: today, label: "Today" },
    { value: addDaysIso(today, 1), label: "Tomorrow" },
    { value: addDaysIso(today, -1), label: "Yesterday" },
  ];

  const pick = (iso: string) => {
    onChange(iso);
    setOpen(false);
  };

  return (
    <Field aria-labelledby={labelId}>
      <FieldLabel id={labelId}>{label}</FieldLabel>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          id={triggerId}
          render={
            <Button
              variant="outline"
              type="button"
              className={cn("w-full touch-44 justify-start font-normal")}
            />
          }
        >
          <CalendarIcon
            className="shrink-0 text-muted-foreground"
            aria-hidden
          />
          <span className="truncate">{fmtDay(value)}</span>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-auto p-3 [--cell-size:--spacing(11)]"
        >
          <div className="flex gap-1 pb-2">
            {quickPicks.map((pickOption) => (
              <Button
                key={pickOption.value}
                variant={pickOption.value === value ? "secondary" : "outline"}
                size="sm"
                className="flex-1 touch-44"
                onClick={() => pick(pickOption.value)}
              >
                {pickOption.label}
              </Button>
            ))}
          </div>
          <Calendar
            mode="single"
            selected={selected}
            month={view}
            onMonthChange={(date) => setView(date)}
            onSelect={(date) => {
              if (date) pick(toIsoDate(date));
            }}
          />
        </PopoverContent>
      </Popover>
    </Field>
  );
}
