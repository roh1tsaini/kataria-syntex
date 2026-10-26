import {
  useEffect,
  useId,
  useState,
  type KeyboardEvent,
  type Ref,
} from "react";

import { enIN } from "date-fns/locale/en-IN";
import { CalendarIcon } from "lucide-react";

import { fmtDay } from "@kataria-syntex/shared";

import { Button } from "@/ui/components/ui/button";
import { Calendar } from "@/ui/components/ui/calendar";
import {
  FieldActionSheet,
  useSmallScreen,
} from "@/ui/components/ui/action-sheet";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/ui/components/ui/field";
import {
  InputGroup,
  InputGroupButton,
  InputGroupInput,
} from "@/ui/components/ui/input-group";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/ui/components/ui/popover";
import { cn } from "@/ui/lib/cn";

/**
 * The one date field (design.md "Date field"): desktop date entry and the
 * shared calendar. Values stay local-time `YYYY-MM-DD` strings; converting
 * through `toISOString` shifts the day for timezones east or west of UTC.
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

export function toIsoDate(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function todayIso(): string {
  return toIsoDate(new Date());
}

function parseIso(iso: string): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return undefined;

  return makeLocalDate(Number(match[1]), Number(match[2]), Number(match[3]));
}

export function addDaysIso(iso: string, days: number): string {
  const date = parseIso(iso) ?? new Date();
  date.setDate(date.getDate() + days);
  return toIsoDate(date);
}

function parseTypedDate(text: string): string | undefined {
  const value = text.trim();
  let year: number;
  let month: number;
  let day: number;

  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value);
  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else {
    const numericMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
    if (numericMatch) {
      day = Number(numericMatch[1]);
      month = Number(numericMatch[2]);
      year = Number(numericMatch[3]);
    } else {
      const namedMatch = /^(\d{1,2})\s+([a-z]{3,9})\s+(\d{4})$/i.exec(value);
      if (!namedMatch) return undefined;

      const monthNames = [
        ["jan", "january"],
        ["feb", "february"],
        ["mar", "march"],
        ["apr", "april"],
        ["may"],
        ["jun", "june"],
        ["jul", "july"],
        ["aug", "august"],
        ["sep", "sept", "september"],
        ["oct", "october"],
        ["nov", "november"],
        ["dec", "december"],
      ];
      const monthIndex = monthNames.findIndex((names) =>
        names.includes(namedMatch[2].toLowerCase()),
      );
      if (monthIndex === -1) return undefined;

      day = Number(namedMatch[1]);
      month = monthIndex + 1;
      year = Number(namedMatch[3]);
    }
  }

  const date = makeLocalDate(year, month, day);
  return date ? toIsoDate(date) : undefined;
}

export function DateField({
  label,
  value,
  onChange,
  onInvalidChange,
  inputRef,
}: {
  label: string;
  value: string;
  onChange: (iso: string) => void;
  onInvalidChange?: (invalid: boolean) => void;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const labelId = useId();
  const inputId = `${labelId}-input`;
  const descriptionId = `${labelId}-description`;
  const errorId = `${labelId}-error`;
  const smallScreen = useSmallScreen();
  const selected = parseIso(value);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(() => selected ?? new Date());
  const [draft, setDraft] = useState(() => (selected ? fmtDay(value) : ""));
  const [invalid, setInvalid] = useState(false);
  const today = todayIso();

  useEffect(() => {
    const nextSelected = parseIso(value);
    const malformed = value.length > 0 && !nextSelected;
    setView(nextSelected ?? new Date());
    setDraft(nextSelected ? fmtDay(value) : malformed ? value : "");
    setInvalid(malformed);
    onInvalidChange?.(malformed);
  }, [onInvalidChange, value]);

  const markInvalid = (nextInvalid: boolean) => {
    setInvalid(nextInvalid);
    onInvalidChange?.(nextInvalid);
  };

  const commit = (text = draft): boolean => {
    const iso = parseTypedDate(text);
    if (!iso) {
      markInvalid(true);
      return false;
    }

    const date = parseIso(iso);
    if (!date) {
      markInvalid(true);
      return false;
    }

    onChange(iso);
    setView(date);
    setDraft(fmtDay(iso));
    markInvalid(false);
    return true;
  };

  const pick = (iso: string) => {
    const date = parseIso(iso);
    if (!date) return;

    onChange(iso);
    setDraft(fmtDay(iso));
    setView(date);
    markInvalid(false);
    setOpen(false);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) setView(selected ?? new Date());
    setOpen(nextOpen);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    commit();
  };

  const quickPicks = [
    { offset: 0, label: "Today" },
    { offset: 1, label: "Tomorrow" },
    { offset: -1, label: "Yesterday" },
  ];
  const pickerContent = (
    <div
      className={cn(
        "flex min-h-0 flex-col gap-2",
        !smallScreen && "ring-room overflow-y-auto",
      )}
    >
      <div className="flex gap-1.5 px-3 max-[360px]:px-0">
        {quickPicks.map((pickOption) => {
          const iso = addDaysIso(today, pickOption.offset);
          const active = iso === value;
          return (
            <Button
              key={pickOption.label}
              type="button"
              variant="outline"
              size="sm"
              aria-pressed={active}
              className={cn(
                "flex-1 touch-44",
                active && "font-medium text-primary",
              )}
              onClick={() => pick(addDaysIso(todayIso(), pickOption.offset))}
            >
              {pickOption.label}
            </Button>
          );
        })}
      </div>
      <Calendar
        mode="single"
        weekStartsOn={0}
        locale={enIN}
        showOutsideDays={false}
        className={cn("max-[360px]:px-0", smallScreen && "max-[360px]:p-0")}
        selected={selected}
        month={view}
        onMonthChange={setView}
        onSelect={(date) => {
          if (date) pick(toIsoDate(date));
        }}
      />
    </div>
  );

  return (
    <Field data-invalid={invalid || undefined}>
      <FieldLabel id={labelId} htmlFor={inputId}>
        {label}
      </FieldLabel>
      <Popover open={open && !smallScreen} onOpenChange={handleOpenChange}>
        <InputGroup className="touch-44">
          <InputGroupInput
            ref={inputRef}
            id={inputId}
            value={draft}
            readOnly={smallScreen}
            onChange={(event) => {
              setDraft(event.currentTarget.value);
              if (invalid) markInvalid(false);
            }}
            onBlur={() => {
              if (!smallScreen) commit();
            }}
            onClick={() => {
              if (smallScreen) handleOpenChange(true);
            }}
            onKeyDown={(event) => {
              if (smallScreen) {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  handleOpenChange(true);
                }
                return;
              }
              handleKeyDown(event);
            }}
            aria-invalid={invalid || undefined}
            aria-haspopup={smallScreen ? "dialog" : undefined}
            aria-expanded={smallScreen ? open : undefined}
            aria-describedby={
              invalid ? `${descriptionId} ${errorId}` : descriptionId
            }
            autoComplete="off"
            inputMode="text"
            placeholder="DD/MM/YYYY"
            spellCheck={false}
          />
          <PopoverTrigger
            aria-label={`Choose ${label.toLowerCase()}, ${selected ? fmtDay(value) : "no date selected"}`}
            aria-haspopup={smallScreen ? "dialog" : undefined}
            aria-expanded={smallScreen ? open : undefined}
            render={
              <InputGroupButton size="icon-sm" className="touch-44 shrink-0" />
            }
          >
            <CalendarIcon aria-hidden="true" />
          </PopoverTrigger>
        </InputGroup>
        <FieldDescription id={descriptionId}>
          {smallScreen
            ? "Choose a date from the calendar."
            : "Enter a date or choose one from the calendar."}
        </FieldDescription>
        {invalid && (
          <FieldError id={errorId}>
            Enter a valid date, such as 26/10/2026.
          </FieldError>
        )}
        <PopoverContent
          align="end"
          collisionPadding={4}
          className={cn(
            "w-auto gap-2 overflow-visible max-h-[calc(100dvh-2rem)]",
            "max-[360px]:px-0",
          )}
        >
          <PopoverTitle className="sr-only">
            {`Choose ${label.toLowerCase()}`}
          </PopoverTitle>
          {/* The scroller owns the max-height so it can keep 4px of focus-ring
              room at every width, including the zero-inset <360px popover. */}
          {pickerContent}
        </PopoverContent>
      </Popover>
      {smallScreen && (
        <FieldActionSheet
          open={open}
          onOpenChange={handleOpenChange}
          title={`Choose ${label.toLowerCase()}`}
          bodyClassName="px-1 py-0"
        >
          {pickerContent}
        </FieldActionSheet>
      )}
    </Field>
  );
}
