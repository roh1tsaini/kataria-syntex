import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";

import { Calendar, ChevronLeft, ChevronRight } from "lucide-react";

import {
  FieldActionSheet,
  useSmallScreen,
} from "@/ui/components/ui/action-sheet";
import { Button } from "@/ui/components/ui/button";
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
import { getMotionTiming, reducedMotionList } from "@/ui/lib/motion";
import { useScrollEdgeFade } from "@/ui/lib/scroll-edge-fades";

/**
 * Month entry in the app's own style and the shared month grid. Values stay
 * local `YYYY-MM` strings and print as "November 2026"; the grid holds the
 * twelve months of one year behind a year stepper, and the field accepts a
 * typed month such as "Nov 2026" or "2026-11".
 */

/** Calendar months the app records. Both steppers stop at these edges. */
const FIRST_YEAR = 2000;
const LAST_YEAR = 2100;

const MONTH_LABEL_FORMAT = new Intl.DateTimeFormat("en-IN", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

const MONTH_NAME_FORMAT = new Intl.DateTimeFormat("en-IN", {
  month: "long",
  timeZone: "UTC",
});

type MonthParts = { year: number; month: number };

function monthParts(year: number, month: number): MonthParts | undefined {
  if (!Number.isInteger(year) || year < FIRST_YEAR || year > LAST_YEAR)
    return undefined;
  if (!Number.isInteger(month) || month < 1 || month > 12) return undefined;
  return { year, month };
}

function parseMonth(value: string): MonthParts | undefined {
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  return match ? monthParts(Number(match[1]), Number(match[2])) : undefined;
}

function toMonthValue({ year, month }: MonthParts): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
}

/** "2026-11" reads as "November 2026"; anything else reads as empty. */
export function formatMonth(value: string): string {
  const parts = parseMonth(value);
  if (!parts) return "";
  return MONTH_LABEL_FORMAT.format(
    new Date(Date.UTC(parts.year, parts.month - 1, 1)),
  );
}

function monthName(month: number): string {
  return MONTH_NAME_FORMAT.format(new Date(Date.UTC(2000, month - 1, 1)));
}

const MONTH_WORDS = Array.from({ length: 12 }, (_, index) =>
  monthName(index + 1).toLowerCase(),
);

function parseTypedMonth(text: string): MonthParts | undefined {
  const value = text.trim().toLowerCase().replace(/\s+/g, " ");
  if (!value) return undefined;

  const iso = /^(\d{4})[-/.](\d{1,2})$/.exec(value);
  if (iso) return monthParts(Number(iso[1]), Number(iso[2]));

  const numeric = /^(\d{1,2})[-/.](\d{4})$/.exec(value);
  if (numeric) return monthParts(Number(numeric[2]), Number(numeric[1]));

  const named = /^([a-z]{3,9})\.?[\s,/-]+(\d{4})$/.exec(value);
  if (!named) return undefined;

  const word = named[1];
  const index = MONTH_WORDS.findIndex(
    (name) => name === word || name.startsWith(word),
  );
  return index === -1 ? undefined : monthParts(Number(named[2]), index + 1);
}

export function MonthField({
  label,
  value,
  onChange,
  required = false,
  description,
  error,
  className,
}: {
  label: string;
  /** A `YYYY-MM` month, or an empty string while nothing is chosen. */
  value: string;
  onChange: (month: string) => void;
  required?: boolean;
  description?: string;
  error?: string;
  className?: string;
}) {
  const labelId = useId();
  const inputId = `${labelId}-input`;
  const headingId = `${labelId}-heading`;
  const noteId = `${labelId}-note`;
  const errorId = `${labelId}-error`;
  const smallScreen = useSmallScreen();
  const selected = parseMonth(value);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(() => formatMonth(value));
  const [invalid, setInvalid] = useState(false);
  const [viewYear, setViewYear] = useState(
    () => selected?.year ?? new Date().getFullYear(),
  );
  const [focusMonth, setFocusMonth] = useState(
    () => selected?.month ?? new Date().getMonth() + 1,
  );
  const effectiveInvalid = invalid || Boolean(error);
  const pickerRef = useRef<HTMLDivElement>(null);
  // The month rows scroll inside the popover, so that viewport states its
  // own edge fade.
  const monthScrollRef = useRef<HTMLDivElement>(null);
  useScrollEdgeFade(monthScrollRef);
  const inputRef = useRef<HTMLInputElement>(null);
  const focusPending = useRef(false);
  // Which way the grid travels on the next year change; 0 means stay still.
  const yearDirection = useRef(0);
  const gridNudge = useRef<Animation | null>(null);

  useEffect(() => {
    const next = parseMonth(value);
    const malformed = value.length > 0 && !next;
    setDraft(next ? formatMonth(value) : malformed ? value : "");
    setInvalid(malformed);
    if (!next) return;
    setViewYear(next.year);
    setFocusMonth(next.month);
  }, [value]);

  // Arrow keys move the grid's one tab stop, which the next render focuses.
  useEffect(() => {
    if (!focusPending.current) return;
    focusPending.current = false;
    pickerRef.current
      ?.querySelector<HTMLElement>('[data-month-cell][tabindex="0"]')
      ?.focus();
  }, [focusMonth, viewYear]);

  // A year step nudges the twelve months in from the side it travelled, so the
  // new set reads as new. The first render and routine value changes carry no
  // direction and stay still, and reduced motion skips the nudge.
  useLayoutEffect(() => {
    const direction = yearDirection.current;
    yearDirection.current = 0;
    if (direction === 0) return;
    const grid =
      pickerRef.current?.querySelector<HTMLElement>(".month-picker-grid");
    if (!grid || typeof grid.animate !== "function") return;
    if (reducedMotionList()?.matches) return;
    const { duration, easing } = getMotionTiming("enter");
    if (duration === 0) return;
    const shift =
      getComputedStyle(document.documentElement)
        .getPropertyValue("--space-2")
        .trim() || "0px";
    gridNudge.current?.cancel();
    gridNudge.current = grid.animate(
      [
        {
          opacity: 0.4,
          transform: `translateX(${direction > 0 ? shift : `-${shift}`})`,
        },
        { opacity: 1, transform: "none" },
      ],
      { duration, easing },
    );
  }, [viewYear]);

  useEffect(
    () => () => {
      gridNudge.current?.cancel();
      gridNudge.current = null;
    },
    [],
  );

  const focusActiveCell = () =>
    pickerRef.current?.querySelector<HTMLElement>(
      '[data-month-cell][tabindex="0"]',
    ) ?? null;

  const commit = (text = draft): boolean => {
    const next = parseTypedMonth(text);
    if (!next) {
      setInvalid(true);
      return false;
    }

    const nextValue = toMonthValue(next);
    onChange(nextValue);
    setDraft(formatMonth(nextValue));
    setViewYear(next.year);
    setFocusMonth(next.month);
    setInvalid(false);
    return true;
  };

  const pick = (month: number) => {
    const next = monthParts(viewYear, month);
    if (!next) return;

    const nextValue = toMonthValue(next);
    onChange(nextValue);
    setDraft(formatMonth(nextValue));
    setFocusMonth(month);
    setInvalid(false);
    setOpen(false);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      setViewYear(selected?.year ?? new Date().getFullYear());
      setFocusMonth(selected?.month ?? new Date().getMonth() + 1);
    }
    setOpen(nextOpen);
  };

  const moveFocus = (
    event: KeyboardEvent<HTMLButtonElement>,
    month: number,
  ) => {
    let steps = 0;
    let years = 0;
    switch (event.key) {
      case "ArrowLeft":
        steps = -1;
        years = 0;
        break;
      case "ArrowRight":
        steps = 1;
        years = 0;
        break;
      case "ArrowUp":
        steps = -3;
        years = 0;
        break;
      case "ArrowDown":
        steps = 3;
        years = 0;
        break;
      case "Home":
        steps = 1 - month;
        years = 0;
        break;
      case "End":
        steps = 12 - month;
        years = 0;
        break;
      case "PageUp":
        steps = 0;
        years = -1;
        break;
      case "PageDown":
        steps = 0;
        years = 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    const index = month - 1 + steps;
    const carry = Math.floor(index / 12);
    const nextMonth = (((index % 12) + 12) % 12) + 1;
    const nextYear = viewYear + years + carry;
    if (nextYear < FIRST_YEAR || nextYear > LAST_YEAR) return;
    focusPending.current = true;
    yearDirection.current = Math.sign(nextYear - viewYear);
    setFocusMonth(nextMonth);
    setViewYear(nextYear);
  };

  // The year steppers stop at the recorded edges and travel the grid with them.
  const stepYear = (delta: number) => {
    const nextYear = Math.min(
      LAST_YEAR,
      Math.max(FIRST_YEAR, viewYear + delta),
    );
    if (nextYear === viewYear) return;
    yearDirection.current = Math.sign(nextYear - viewYear);
    setViewYear(nextYear);
  };

  const today = new Date();
  const todayYear = today.getFullYear();
  const todayMonth = today.getMonth() + 1;

  const pickerContent = (
    <div ref={pickerRef} className="month-picker">
      <div className="month-picker-header">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          shape="circle"
          className="month-picker-navigation"
          aria-label="Previous year"
          disabled={viewYear <= FIRST_YEAR}
          onClick={() => stepYear(-1)}
        >
          <ChevronLeft aria-hidden />
        </Button>
        <div id={headingId} aria-live="polite" className="month-picker-heading">
          {viewYear}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          shape="circle"
          className="month-picker-navigation"
          aria-label="Next year"
          disabled={viewYear >= LAST_YEAR}
          onClick={() => stepYear(1)}
        >
          <ChevronRight aria-hidden />
        </Button>
      </div>
      <div
        role="grid"
        aria-labelledby={headingId}
        className="month-picker-grid"
      >
        {[0, 1, 2, 3].map((row) => (
          <div role="row" className="month-picker-row" key={row}>
            {[0, 1, 2].map((column) => {
              const month = row * 3 + column + 1;
              const active =
                selected !== undefined &&
                selected.year === viewYear &&
                selected.month === month;
              const current = viewYear === todayYear && month === todayMonth;
              return (
                <div role="gridcell" aria-selected={active} key={month}>
                  <Button
                    type="button"
                    variant={active ? "default" : "ghost"}
                    size="sm"
                    shape="control"
                    className="month-picker-cell"
                    data-month-cell=""
                    data-selected={active || undefined}
                    tabIndex={month === focusMonth ? 0 : -1}
                    aria-label={`${monthName(month)} ${viewYear}`}
                    aria-current={current ? "date" : undefined}
                    onFocus={() => setFocusMonth(month)}
                    onKeyDown={(event) => moveFocus(event, month)}
                    onClick={() => pick(month)}
                  >
                    {monthName(month)}
                  </Button>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <Field data-invalid={effectiveInvalid || undefined} className={className}>
      <FieldLabel id={labelId} htmlFor={inputId} required={required}>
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
              if (invalid) setInvalid(false);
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
                  event.stopPropagation();
                  handleOpenChange(true);
                }
                return;
              }
              if (event.nativeEvent.isComposing || event.key !== "Enter")
                return;
              event.preventDefault();
              commit();
            }}
            enterKeyHint={smallScreen ? undefined : "next"}
            aria-required={required ? "true" : undefined}
            aria-invalid={effectiveInvalid || undefined}
            aria-haspopup={smallScreen ? "dialog" : undefined}
            aria-expanded={smallScreen ? open : undefined}
            aria-describedby={
              [description && noteId, effectiveInvalid && errorId]
                .filter(Boolean)
                .join(" ") || undefined
            }
            autoComplete="off"
            inputMode="text"
            placeholder={smallScreen ? "Choose month" : "Nov 2026"}
            spellCheck={false}
          />
          <InputGroupAddon align="inline-end" className="pr-1">
            <PopoverTrigger
              aria-label={`Choose ${label.toLowerCase()}, ${
                selected ? formatMonth(value) : "no month selected"
              }`}
              aria-haspopup={smallScreen ? "dialog" : undefined}
              aria-expanded={smallScreen ? open : undefined}
              render={<InputGroupButton size="icon-sm" className="shrink-0" />}
            >
              <Calendar aria-hidden="true" />
            </PopoverTrigger>
          </InputGroupAddon>
        </InputGroup>
        {description && (
          <FieldDescription id={noteId}>{description}</FieldDescription>
        )}
        {effectiveInvalid && (
          <FieldError id={errorId}>
            {invalid ? "Enter a month, like Nov 2026." : error}
          </FieldError>
        )}
        <PopoverContent
          align="end"
          collisionPadding={12}
          className="month-picker-popover"
          initialFocus={focusActiveCell}
        >
          <PopoverTitle className="sr-only">
            {`Choose ${label.toLowerCase()}`}
          </PopoverTitle>
          <div
            ref={monthScrollRef}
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
          initialFocus={focusActiveCell}
          returnFocusRef={inputRef}
        >
          {pickerContent}
        </FieldActionSheet>
      )}
    </Field>
  );
}
