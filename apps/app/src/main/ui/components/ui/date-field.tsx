import {
  Suspense,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

import { CalendarDays, X } from "lucide-react";

import { fmtDay } from "@kataria-syntex/shared/format";

import { toastError } from "@kataria-syntex/app-core/toast";
import { lazyRoute } from "@/lib/lazy-route";
import { warmLater } from "@/lib/warm-code";
import { Button } from "@/ui/components/ui/button";
import { LazyLoadBoundary } from "@/ui/components/ui/lazy-boundary";
import { Spinner } from "@/ui/components/ui/spinner";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import { Calendar } from "@/ui/components/ui/calendar";
import {
  FieldActionSheet,
  useSmallScreen,
} from "@/ui/components/ui/action-sheet";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { InputGroup, InputGroupButton } from "@/ui/components/ui/input-group";
import { addDays } from "@kataria-syntex/shared/india-time";
import { todayIso } from "../../lib/date-iso";

export { todayIso } from "../../lib/date-iso";

let datePopoverLoaded = false;
const DateFieldPopover = lazyRoute(() =>
  import("@/ui/components/ui/date-field-popover").then((module) => {
    datePopoverLoaded = true;
    return { default: module.DateFieldPopover };
  }),
);
warmLater(DateFieldPopover.preload);

/**
 * Date field and the shared calendar. The field is one button that opens the
 * calendar (a popover on wide, a sheet on phone), with the CalendarDays glyph
 * at the leading edge, the date text left-aligned after it and the optional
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

/** Today in India, as the calendar's own local-midnight day. */
const todayDate = () => parseIso(todayIso()) ?? new Date();

export function DateField({
  label,
  accessibleLabel,
  hideLabel = false,
  value,
  onChange,
  onInvalidChange,
  optional = false,
  required = false,
  error,
}: {
  label: string;
  accessibleLabel?: string;
  hideLabel?: boolean;
  value: string;
  onChange: (iso: string) => void;
  onInvalidChange?: (invalid: boolean) => void;
  optional?: boolean;
  required?: boolean;
  error?: string;
}) {
  const labelId = useId();
  const inputId = `${labelId}-input`;
  const smallScreen = useSmallScreen();
  const selected = parseIso(value);
  const [open, setOpen] = useState(false);
  const [popoverMounted, setPopoverMounted] = useState(false);
  const [popoverPending, setPopoverPending] = useState(false);
  const [view, setView] = useState(() => selected ?? todayDate());
  const [invalid, setInvalid] = useState(false);
  const effectiveInvalid = invalid || Boolean(error);
  const pickerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const preloadPopover = useCallback(() => {
    if (smallScreen || datePopoverLoaded) return;
    void DateFieldPopover.preload().catch(() => {});
  }, [smallScreen]);
  const openPopover = () => {
    if (open) {
      setOpen(false);
      return;
    }
    setView(selected ?? todayDate());
    if (smallScreen) {
      setOpen(true);
      return;
    }
    if (datePopoverLoaded) {
      setPopoverMounted(true);
      setOpen(true);
      return;
    }
    if (popoverPending) return;
    setPopoverPending(true);
    void DateFieldPopover.preload()
      .then(() => {
        if (!mountedRef.current) return;
        setPopoverMounted(true);
        setOpen(true);
      })
      .catch(() => {
        if (mountedRef.current)
          toastError("Could not open the calendar. Try again.");
      })
      .finally(() => {
        if (mountedRef.current) setPopoverPending(false);
      });
  };

  const today = todayIso();
  const focusSelectedDate = () =>
    pickerRef.current?.querySelector<HTMLElement>(
      '.calendar-day[tabindex="0"]',
    ) ?? null;

  useEffect(() => {
    const nextSelected = parseIso(value);
    const malformed = value.length > 0 && !nextSelected;
    const nextView = nextSelected ?? todayDate();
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
    if (nextOpen) setView(selected ?? todayDate());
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
          const iso = addDays(today, pickOption.offset);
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
              onClick={() => pick(addDays(todayIso(), pickOption.offset))}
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
  const clearDate = () => {
    onChange("");
    markInvalid(false);
  };
  const triggerButton = (
    <InputGroup className="touch-44 date-field-group">
      {/* eslint-disable-next-line jsx-a11y/role-supports-aria-props -- Matches the loaded PopoverTrigger's attributes on the same button. */}
      <button
        ref={triggerRef}
        id={inputId}
        type="button"
        data-slot="input-group-control"
        className="date-field-trigger"
        aria-label={
          accessibleLabel ??
          `Choose ${label.toLowerCase()}, ${selected ? fmtDay(value) : "no date selected"}`
        }
        aria-required={required ? "true" : undefined}
        aria-invalid={effectiveInvalid || undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-busy={popoverPending || undefined}
        data-popup-open={open ? "" : undefined}
        disabled={popoverPending}
        onPointerEnter={preloadPopover}
        onFocus={preloadPopover}
        onClick={openPopover}
      >
        {popoverPending ? (
          <Spinner aria-hidden className="date-field-icon" />
        ) : (
          <CalendarDays aria-hidden="true" className="date-field-icon" />
        )}
        <span
          className="date-field-value"
          data-placeholder={displayText ? undefined : ""}
        >
          {displayText || "Choose date"}
        </span>
      </button>
      {optional && value.length > 0 && (
        <InputGroupButton
          type="button"
          size="icon-sm"
          className="date-field-clear"
          aria-label={`Clear ${label.toLowerCase()}`}
          onClick={clearDate}
        >
          <X aria-hidden="true" />
        </InputGroupButton>
      )}
    </InputGroup>
  );

  return (
    <Field data-invalid={effectiveInvalid || undefined}>
      <FieldLabel
        id={labelId}
        htmlFor={inputId}
        required={required}
        className={hideLabel ? "sr-only" : undefined}
      >
        {label}
      </FieldLabel>
      {triggerButton}
      {!smallScreen && popoverMounted && (
        <LazyLoadBoundary
          fallback={null}
          onError={() => {
            setPopoverMounted(false);
            setOpen(false);
          }}
        >
          <Suspense fallback={null}>
            <DateFieldPopover
              open={open}
              onOpenChange={handleOpenChange}
              anchorRef={triggerRef}
              triggerId={inputId}
              label={label}
              initialFocus={focusSelectedDate}
            >
              {pickerContent}
            </DateFieldPopover>
          </Suspense>
        </LazyLoadBoundary>
      )}
      {smallScreen && (
        <FieldActionSheet
          open={open}
          onOpenChange={handleOpenChange}
          title={`Choose ${label.toLowerCase()}`}
          returnFocusRef={triggerRef}
          initialFocus={focusSelectedDate}
        >
          {pickerContent}
        </FieldActionSheet>
      )}
    </Field>
  );
}
