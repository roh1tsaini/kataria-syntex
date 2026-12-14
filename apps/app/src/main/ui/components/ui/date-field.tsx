import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
} from "react";

import { Calendar as CalendarGlyph, X } from "lucide-react";

import { fmtDay } from "@kataria-syntex/shared/format";

import { Button } from "@/ui/components/ui/button";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import { Calendar } from "@/ui/components/ui/calendar";
import { useScrollEdgeFade } from "@/ui/lib/scroll-edge-fades";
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
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/ui/components/ui/input-group";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/ui/components/ui/popover";

/**
 * Desktop date entry and the shared calendar. Values stay local-time
 * `YYYY-MM-DD` strings; converting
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

function toIsoDate(date: Date): string {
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

function addDaysIso(iso: string, days: number): string {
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
  optional = false,
  required = false,
  description,
  error,
}: {
  label: string;
  value: string;
  onChange: (iso: string) => void;
  onInvalidChange?: (invalid: boolean) => void;
  inputRef?: Ref<HTMLInputElement>;
  optional?: boolean;
  required?: boolean;
  description?: string;
  error?: string;
}) {
  const labelId = useId();
  const inputId = `${labelId}-input`;
  const noteId = `${labelId}-note`;
  const descriptionId = `${labelId}-description`;
  const errorId = `${labelId}-error`;
  const smallScreen = useSmallScreen();
  const selected = parseIso(value);
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const [view, setView] = useState(() => selected ?? new Date());
  const [draft, setDraft] = useState(() => (selected ? fmtDay(value) : ""));
  const [invalid, setInvalid] = useState(false);
  const effectiveInvalid = invalid || Boolean(error);
  const showHint = !smallScreen && focused && !effectiveInvalid;
  const groupRef = useRef<HTMLDivElement>(null);
  const pointerOutsideRef = useRef(false);
  const pickerRef = useRef<HTMLDivElement>(null);
  // The calendar rows scroll inside the popover, so that viewport states
  // its own edge fade.
  const calendarScrollRef = useRef<HTMLDivElement>(null);
  useScrollEdgeFade(calendarScrollRef);

  useEffect(() => {
    if (!focused || smallScreen) {
      pointerOutsideRef.current = false;
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !groupRef.current?.contains(event.target)
      ) {
        pointerOutsideRef.current = true;
      }
    };
    const onPointerEnd = () => {
      if (!pointerOutsideRef.current) return;
      pointerOutsideRef.current = false;
      if (!groupRef.current?.contains(document.activeElement))
        setFocused(false);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("pointerup", onPointerEnd, true);
    window.addEventListener("pointercancel", onPointerEnd, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("pointerup", onPointerEnd, true);
      window.removeEventListener("pointercancel", onPointerEnd, true);
    };
  }, [focused, smallScreen]);
  const today = todayIso();
  const focusSelectedDate = () =>
    pickerRef.current?.querySelector<HTMLElement>(
      '.calendar-day[tabindex="0"]',
    ) ?? null;

  useEffect(() => {
    const nextSelected = parseIso(value);
    const malformed = value.length > 0 && !nextSelected;
    const nextView = nextSelected ?? new Date();
    const nextDraft = nextSelected ? fmtDay(value) : malformed ? value : "";
    // A value that parses to what is already shown leaves state untouched, so
    // it schedules no render.
    setView((current) =>
      current.getTime() === nextView.getTime() ? current : nextView,
    );
    setDraft((current) => (current === nextDraft ? current : nextDraft));
    setInvalid((current) => (current === malformed ? current : malformed));
    onInvalidChange?.(malformed);
  }, [onInvalidChange, value]);

  const markInvalid = (nextInvalid: boolean) => {
    setInvalid(nextInvalid);
    onInvalidChange?.(nextInvalid);
  };

  const commit = (text = draft): boolean => {
    if (optional && !text.trim()) {
      onChange("");
      setDraft("");
      markInvalid(false);
      return true;
    }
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
    if (event.nativeEvent.isComposing || event.key !== "Enter") return;
    event.preventDefault();
    commit();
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
            setDraft("");
            markInvalid(false);
            setOpen(false);
          }}
        >
          Clear date
        </Button>
      )}
    </div>
  );

  return (
    <Field data-invalid={effectiveInvalid || undefined}>
      <FieldLabel id={labelId} htmlFor={inputId} required={required}>
        {label}
      </FieldLabel>
      <Popover open={open && !smallScreen} onOpenChange={handleOpenChange}>
        <InputGroup
          ref={groupRef}
          className="touch-44"
          onFocusCapture={() => setFocused(true)}
          onBlurCapture={(event) => {
            if (
              !event.currentTarget.contains(event.relatedTarget) &&
              !pointerOutsideRef.current
            )
              setFocused(false);
          }}
        >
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
                if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                  return;
                }
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  event.stopPropagation();
                  handleOpenChange(true);
                }
                return;
              }
              handleKeyDown(event);
            }}
            enterKeyHint={smallScreen ? undefined : "next"}
            aria-required={required ? "true" : undefined}
            aria-invalid={effectiveInvalid || undefined}
            aria-haspopup={smallScreen ? "dialog" : undefined}
            aria-expanded={smallScreen ? open : undefined}
            aria-describedby={
              [
                description && noteId,
                showHint && descriptionId,
                effectiveInvalid && errorId,
              ]
                .filter(Boolean)
                .join(" ") || undefined
            }
            autoComplete="off"
            /* Text, not a numeric keypad: Android's numeric board has no slash,
               and both accepted forms need one or a dash. The safer board is
               the one that can finish the field. */
            inputMode="text"
            placeholder={smallScreen ? "Choose date" : "DD/MM/YYYY"}
            spellCheck={false}
          />
          <InputGroupAddon align="inline-end" className="pr-1">
            {optional && (value.length > 0 || draft.trim().length > 0) && (
              <InputGroupButton
                type="button"
                size="icon-sm"
                aria-label={`Clear ${label.toLowerCase()}`}
                onClick={() => {
                  onChange("");
                  setDraft("");
                  markInvalid(false);
                }}
              >
                <X aria-hidden="true" />
              </InputGroupButton>
            )}
            <PopoverTrigger
              aria-label={`Choose ${label.toLowerCase()}, ${selected ? fmtDay(value) : "no date selected"}`}
              aria-haspopup={smallScreen ? "dialog" : undefined}
              aria-expanded={smallScreen ? open : undefined}
              render={<InputGroupButton size="icon-sm" className="shrink-0" />}
            >
              <CalendarGlyph aria-hidden="true" />
            </PopoverTrigger>
          </InputGroupAddon>
        </InputGroup>
        {description && (
          <FieldDescription id={noteId}>{description}</FieldDescription>
        )}
        {showHint && (
          <FieldDescription id={descriptionId}>
            Enter a date or choose one from the calendar.
          </FieldDescription>
        )}
        {effectiveInvalid && (
          <FieldError id={errorId}>
            {invalid ? "Enter a real date as DD/MM/YYYY or YYYY-MM-DD." : error}
          </FieldError>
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
          <div
            ref={calendarScrollRef}
            className="ui-popup-scroll scroll-edge-fade-y"
          >
            {pickerContent}
          </div>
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
