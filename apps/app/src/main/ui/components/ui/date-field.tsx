import { useEffect, useId, useRef, useState } from "react";

import { CalendarDays, X } from "lucide-react";

import { fmtDay } from "@kataria-syntex/shared/format";

import { Button } from "@/ui/components/ui/button";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import { Calendar } from "@/ui/components/ui/calendar";
import {
  FieldActionSheet,
  useSmallScreen,
} from "@/ui/components/ui/action-sheet";
import { Field, FieldDescription, FieldLabel } from "@/ui/components/ui/field";
import { InputGroup, InputGroupButton } from "@/ui/components/ui/input-group";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/ui/components/ui/popover";
import { todayIso } from "../../lib/date-iso";

export { todayIso } from "../../lib/date-iso";

/**
 * Date field and the shared calendar. The field is one button that opens the
 * calendar (a popover on wide, a sheet on phone), with the CalendarDays glyph
 * at the leading edge, the date text centered in the field and the optional
 * clear button at the trailing edge; the chosen day fills the field.
 * Values stay local-time `YYYY-MM-DD` strings; converting through
 * `toISOString` shifts the day for timezones east or west of UTC.
 */

function makeLocalDate(
  year: number,
  month: number,
  day: number,
): Date | undefined {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    year < 1 ||
    year > 9999 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return undefined;
  }

  const date = new Date(0);
  date.setHours(0, 0, 0, 0);
  date.setFullYear(year, month - 1, day);

  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return undefined;
  }

  return date;
}

function toIsoDate(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseIso(iso: string): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return undefined;

  return makeLocalDate(Number(match[1]), Number(match[2]), Number(match[3]));
}

function addDaysIso(iso: string, days: number): string {
  const date = parseIso(iso) ?? new Date();
  date.setDate(date.getDate() + days);
  return toIsoDate(date);
}

export function DateField({
  label,
  value,
  onChange,
  onInvalidChange,
  optional = false,
  required = false,
  description,
  error,
}: {
  label: string;
  value: string;
  onChange: (iso: string) => void;
  onInvalidChange?: (invalid: boolean) => void;
  optional?: boolean;
  required?: boolean;
  description?: string;
  error?: string;
}) {
  const labelId = useId();
  const inputId = `${labelId}-input`;
  const noteId = `${labelId}-note`;
  const smallScreen = useSmallScreen();
  const selected = parseIso(value);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(() => selected ?? new Date());
  const [invalid, setInvalid] = useState(false);
  const effectiveInvalid = invalid || Boolean(error);
  const pickerRef = useRef<HTMLDivElement>(null);

  const today = todayIso();
  const focusSelectedDate = () =>
    pickerRef.current?.querySelector<HTMLElement>(
      '.calendar-day[tabindex="0"]',
    ) ?? null;

  useEffect(() => {
    const nextSelected = parseIso(value);
    const malformed = value.length > 0 && !nextSelected;
    const nextView = nextSelected ?? new Date();
    // A value that parses to what is already shown leaves state untouched, so
    // it schedules no render.
    setView((current) =>
      current.getTime() === nextView.getTime() ? current : nextView,
    );
    setInvalid((current) => (current === malformed ? current : malformed));
    onInvalidChange?.(malformed);
  }, [onInvalidChange, value]);

  const markInvalid = (nextInvalid: boolean) => {
    setInvalid(nextInvalid);
    onInvalidChange?.(nextInvalid);
  };

  const pick = (iso: string) => {
    const date = parseIso(iso);
    if (!date) return;

    onChange(iso);
    setView(date);
    markInvalid(false);
    setOpen(false);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) setView(selected ?? new Date());
    setOpen(nextOpen);
  };

  const quickPicks = [
    { offset: -1, label: "Yesterday" },
    { offset: 0, label: "Today" },
    { offset: 1, label: "Tomorrow" },
  ];
  const pickerContent = (
    <div ref={pickerRef} className="date-picker">
      <Calendar
        selected={selected}
        month={view}
        onMonthChange={setView}
        onSelect={(date) => pick(toIsoDate(date))}
      />
      <SlidingChoiceGroup
        className="calendar-shortcuts"
        role="group"
        aria-label="Quick dates"
      >
        {quickPicks.map((pickOption) => {
          const iso = addDaysIso(today, pickOption.offset);
          const active = iso === value;
          return (
            <Button
              key={pickOption.label}
              type="button"
              variant="ghost"
              size="sm"
              aria-pressed={active}
              data-active={active || undefined}
              className="calendar-shortcut"
              data-choice-item=""
              onClick={() => pick(addDaysIso(todayIso(), pickOption.offset))}
            >
              <SlidingChoiceIndicator active={active} />
              {pickOption.label}
            </Button>
          );
        })}
      </SlidingChoiceGroup>
      {optional && value && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            onChange("");
            markInvalid(false);
            setOpen(false);
          }}
        >
          Clear date
        </Button>
      )}
    </div>
  );

  const displayText = selected ? fmtDay(value) : value;

  return (
    <Field data-invalid={effectiveInvalid || undefined}>
      <FieldLabel id={labelId} htmlFor={inputId} required={required}>
        {label}
      </FieldLabel>
      <Popover open={open && !smallScreen} onOpenChange={handleOpenChange}>
        <InputGroup className="touch-44 date-field-group">
          <PopoverTrigger
            id={inputId}
            className="date-field-trigger"
            aria-label={`Choose ${label.toLowerCase()}, ${selected ? fmtDay(value) : "no date selected"}`}
            aria-required={required ? "true" : undefined}
            aria-invalid={effectiveInvalid || undefined}
            aria-describedby={description ? noteId : undefined}
            {...(smallScreen ? { "aria-expanded": open } : {})}
            render={<button type="button" data-slot="input-group-control" />}
          >
            <CalendarDays aria-hidden="true" className="date-field-icon" />
            <span
              className="date-field-value"
              data-placeholder={displayText ? undefined : ""}
            >
              {displayText || "Choose date"}
            </span>
          </PopoverTrigger>
          {optional && value.length > 0 && (
            <InputGroupButton
              type="button"
              size="icon-sm"
              className="date-field-clear"
              aria-label={`Clear ${label.toLowerCase()}`}
              onClick={() => {
                onChange("");
                markInvalid(false);
              }}
            >
              <X aria-hidden="true" />
            </InputGroupButton>
          )}
        </InputGroup>
        {description && (
          <FieldDescription id={noteId}>{description}</FieldDescription>
        )}
        <PopoverContent
          align="end"
          collisionPadding={12}
          className="date-picker-popover"
          initialFocus={focusSelectedDate}
        >
          <PopoverTitle className="sr-only">
            {`Choose ${label.toLowerCase()}`}
          </PopoverTitle>
          <div className="ui-popup-scroll">{pickerContent}</div>
        </PopoverContent>
      </Popover>
      {smallScreen && (
        <FieldActionSheet
          open={open}
          onOpenChange={handleOpenChange}
          title={`Choose ${label.toLowerCase()}`}
          initialFocus={focusSelectedDate}
        >
          {pickerContent}
        </FieldActionSheet>
      )}
    </Field>
  );
}
