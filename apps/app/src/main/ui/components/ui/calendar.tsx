import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/ui/lib/cn";
import { Button } from "@/ui/components/ui/button";

type CalendarProps = {
  selected?: Date;
  month: Date;
  onMonthChange: (date: Date) => void;
  onSelect: (date: Date) => void;
  className?: string;
};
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
  const today = new Date();
  const headingId = useId();
  const [focused, setFocused] = useState(() => selected ?? today);
  const focusPending = useRef(false);
  const grid = useRef<HTMLDivElement>(null);
  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  const first = localDate(year, monthIndex, 1).getDay();
  const activeDate =
    focused.getFullYear() === year && focused.getMonth() === monthIndex
      ? focused
      : selected &&
          selected.getFullYear() === year &&
          selected.getMonth() === monthIndex
        ? selected
        : localDate(year, monthIndex, 1);
  useEffect(() => {
    if (focusPending.current) {
      grid.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus();
      focusPending.current = false;
    }
  }, [focused, month]);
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
    if (next.getMonth() !== monthIndex || next.getFullYear() !== year)
      onMonthChange(next);
  };
  const label = month.toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
  });
  const shortLabel = month.toLocaleDateString("en-IN", {
    month: "short",
    year: "numeric",
  });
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
          onClick={() => onMonthChange(localDate(year, monthIndex - 1, 1))}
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
          onClick={() => onMonthChange(localDate(year, monthIndex + 1, 1))}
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
                    aria-label={date.toLocaleDateString("en-IN", {
                      weekday: "long",
                      day: "numeric",
                      month: "long",
                      year: "numeric",
                    })}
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
