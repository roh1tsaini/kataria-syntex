import { todayIso } from "../../lib/date-iso";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/ui/lib/cn";
import { getMotionTiming, reducedMotionList } from "@/ui/lib/motion";
import { Button } from "@/ui/components/ui/button";

type CalendarProps = {
  selected?: Date;
  month: Date;
  onMonthChange: (date: Date) => void;
  onSelect: (date: Date) => void;
  className?: string;
};
const dayLabelFormat = new Intl.DateTimeFormat("en-IN", {
  weekday: "long",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});
// Month headings format once per month, not per render: the formatters are
// built here so a keystroke or an arrow-key move never rebuilds one.
const monthLabelFormat = new Intl.DateTimeFormat("en-IN", {
  month: "long",
  year: "numeric",
});
const shortMonthLabelFormat = new Intl.DateTimeFormat("en-IN", {
  month: "short",
  year: "numeric",
});
// A calendar formats 42 day labels per render, including every arrow-key move.
// The label depends only on the local calendar day, so it is cached by that day
// and never read from a UTC-based key.
const DAY_LABEL_CACHE_LIMIT = 512;
const dayLabels = new Map<string, string>();
function dayLabelKey(date: Date) {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}
function dayLabel(date: Date) {
  const key = dayLabelKey(date);
  const cached = dayLabels.get(key);
  if (cached !== undefined) return cached;
  const label = dayLabelFormat.format(date);
  if (dayLabels.size >= DAY_LABEL_CACHE_LIMIT) dayLabels.clear();
  dayLabels.set(key, label);
  return label;
}
const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();
function localDate(year: number, month: number, day: number) {
  const date = new Date(0);
  date.setHours(0, 0, 0, 0);
  date.setFullYear(year, month, day);
  return date;
}
function shiftMonth(date: Date, offset: number) {
  const next = localDate(date.getFullYear(), date.getMonth() + offset, 1);
  next.setDate(
    Math.min(
      date.getDate(),
      localDate(next.getFullYear(), next.getMonth() + 1, 0).getDate(),
    ),
  );
  return next;
}
function Calendar({
  selected,
  month,
  onMonthChange,
  onSelect,
  className,
}: CalendarProps) {
  const [year0, month0, day0] = todayIso().split("-").map(Number);
  const today = localDate(year0, month0 - 1, day0);
  const headingId = useId();
  const [focused, setFocused] = useState(() => selected ?? today);
  const focusPending = useRef(false);
  const grid = useRef<HTMLDivElement>(null);
  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  // Which way the week rows travel on the next month change; 0 means the
  // month moved without a user step, so the rows stay still.
  const monthKey = year * 12 + monthIndex;
  const slideDirection = useRef<-1 | 0 | 1>(0);
  const monthSlide = useRef<Animation[]>([]);
  const first = localDate(year, monthIndex, 1).getDay();
  const activeDate =
    focused.getFullYear() === year && focused.getMonth() === monthIndex
      ? focused
      : selected &&
          selected.getFullYear() === year &&
          selected.getMonth() === monthIndex
        ? selected
        : localDate(year, monthIndex, 1);
  // The roving day follows an arrow key in the same commit that painted the
  // new month, never one frame later: a passive effect would leave the caret
  // on the old day for a frame, and a held arrow key would then read as two
  // separate moves.
  useLayoutEffect(() => {
    if (focusPending.current) {
      grid.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus();
      focusPending.current = false;
    }
  }, [focused, month]);

  // A month step slides the six week rows in from the side the calendar
  // travelled, so the next month reads as new. Only a user's own step carries
  // a direction: a reopened picker that resets to the selected month, or a
  // value changed while closed, renders still. Reduced motion skips the slide.
  useLayoutEffect(() => {
    const direction = slideDirection.current;
    slideDirection.current = 0;
    if (direction === 0) return;
    const rows = Array.from(
      grid.current?.querySelectorAll<HTMLElement>(
        ".calendar-week:not(.calendar-weekdays)",
      ) ?? [],
    );
    if (rows.length === 0 || typeof rows[0].animate !== "function") return;
    if (reducedMotionList()?.matches) return;
    const { duration, easing } = getMotionTiming("enter");
    if (duration === 0) return;
    const shift =
      getComputedStyle(document.documentElement)
        .getPropertyValue("--space-2")
        .trim() || "0px";
    for (const animation of monthSlide.current) animation.cancel();
    monthSlide.current = rows.map((row) =>
      row.animate(
        [
          {
            opacity: 0.4,
            transform: `translateX(${direction > 0 ? shift : `-${shift}`})`,
          },
          { opacity: 1, transform: "none" },
        ],
        { duration, easing },
      ),
    );
  }, [monthKey]);

  // A mid-flight slide outlives nothing: a rapid month click replaces it
  // above, and an unmount cancels it outright.
  useEffect(
    () => () => {
      for (const animation of monthSlide.current) animation.cancel();
    },
    [],
  );
  const move = (event: KeyboardEvent<HTMLButtonElement>, date: Date) => {
    let next = new Date(date);
    switch (event.key) {
      case "ArrowLeft":
        next.setDate(next.getDate() - 1);
        break;
      case "ArrowRight":
        next.setDate(next.getDate() + 1);
        break;
      case "ArrowUp":
        next.setDate(next.getDate() - 7);
        break;
      case "ArrowDown":
        next.setDate(next.getDate() + 7);
        break;
      case "Home":
        next.setDate(next.getDate() - next.getDay());
        break;
      case "End":
        next.setDate(next.getDate() + 6 - next.getDay());
        break;
      case "PageUp":
        next = shiftMonth(next, event.shiftKey ? -12 : -1);
        break;
      case "PageDown":
        next = shiftMonth(next, event.shiftKey ? 12 : 1);
        break;
      default:
        return;
    }
    event.preventDefault();
    focusPending.current = true;
    setFocused(next);
    if (next.getMonth() !== monthIndex || next.getFullYear() !== year) {
      slideDirection.current =
        (next.getFullYear() - year) * 12 + (next.getMonth() - monthIndex) > 0
          ? 1
          : -1;
      onMonthChange(next);
    }
  };
  const label = monthLabelFormat.format(month);
  const shortLabel = shortMonthLabelFormat.format(month);
  return (
    <div className={cn("ui-calendar", className)}>
      <div className="calendar-header">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          shape="circle"
          className="calendar-navigation"
          aria-label="Previous month"
          onClick={() => {
            slideDirection.current = -1;
            onMonthChange(localDate(year, monthIndex - 1, 1));
          }}
        >
          <ChevronLeft />
        </Button>
        <div id={headingId} aria-live="polite" className="calendar-heading">
          <span className="sr-only">{label}</span>
          <span className="calendar-heading-full" aria-hidden>
            {label}
          </span>
          <span className="calendar-heading-short" aria-hidden>
            {shortLabel}
          </span>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          shape="circle"
          className="calendar-navigation"
          aria-label="Next month"
          onClick={() => {
            slideDirection.current = 1;
            onMonthChange(localDate(year, monthIndex + 1, 1));
          }}
        >
          <ChevronRight />
        </Button>
      </div>
      <div
        ref={grid}
        role="grid"
        aria-labelledby={headingId}
        className="calendar-grid"
      >
        <div role="row" className="calendar-week calendar-weekdays">
          {Array.from({ length: 7 }, (_, i) => (
            <div
              key={i}
              role="columnheader"
              aria-label={
                [
                  "Sunday",
                  "Monday",
                  "Tuesday",
                  "Wednesday",
                  "Thursday",
                  "Friday",
                  "Saturday",
                ][i]
              }
            >
              {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"][i]}
            </div>
          ))}
        </div>
        {Array.from({ length: 6 }, (_, week) => (
          <div role="row" className="calendar-week" key={week}>
            {Array.from({ length: 7 }, (_, weekday) => {
              const day = week * 7 + weekday - first + 1;
              const date = localDate(year, monthIndex, day);
              const outside = date.getMonth() !== monthIndex;
              const isSelected = !!selected && sameDay(date, selected);
              return (
                <div role="gridcell" aria-selected={isSelected} key={weekday}>
                  <Button
                    type="button"
                    variant={isSelected ? "default" : "ghost"}
                    size="icon"
                    shape="circle"
                    className="calendar-day"
                    data-outside={outside || undefined}
                    data-selected={isSelected || undefined}
                    tabIndex={sameDay(date, activeDate) ? 0 : -1}
                    aria-label={dayLabel(date)}
                    aria-current={sameDay(date, today) ? "date" : undefined}
                    onFocus={() => setFocused(date)}
                    onKeyDown={(event) => move(event, date)}
                    onClick={() => onSelect(date)}
                  >
                    {date.getDate()}
                  </Button>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
export { Calendar };
