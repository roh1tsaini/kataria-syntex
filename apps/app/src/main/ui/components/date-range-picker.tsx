import { Suspense, useEffect, useId, useRef, useState } from "react";
import { CalendarDays, ChevronDown } from "lucide-react";
import {
  rangeDays,
  rangeLabel,
  type DateRange,
} from "@kataria-syntex/app-core/date-range";
import { toastError } from "@kataria-syntex/app-core/toast";

import { lazyRoute } from "@/lib/lazy-route";
import { warmLater } from "@/lib/warm-code";
import { Button } from "@/ui/components/ui/button";
import { LazyLoadBoundary } from "@/ui/components/ui/lazy-boundary";
import { Spinner } from "@/ui/components/ui/spinner";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import "./date-range-picker.css";

// The popup, the sheet and the calendar load apart, so a register carries only
// this button at boot.
let overlayLoaded = false;
const DateRangeOverlay = lazyRoute(() =>
  import("@/ui/components/date-range-overlay").then((module) => {
    overlayLoaded = true;
    return { default: module.DateRangeOverlay };
  }),
);
warmLater(DateRangeOverlay.preload);

const preload = () => {
  if (!overlayLoaded) void DateRangeOverlay.preload().catch(() => {});
};

/**
 * The dates a list is read for: one button that reads the range in words and
 * opens a popup on a PC, or a sheet on a phone.
 */
export function DateRangePicker({
  label,
  value,
  onChange,
  disabled = false,
}: {
  /** What the date is, such as Order date. */
  label: string;
  value: DateRange;
  onChange: (value: DateRange) => void;
  disabled?: boolean;
}) {
  const phone = useFormFactor();
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [pending, setPending] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // The button shows as open only once the popup can paint in the same frame.
  const show = () => {
    setMounted(true);
    setOpen(true);
  };
  const toggle = () => {
    if (open) return setOpen(false);
    if (overlayLoaded) return show();
    if (pending) return;
    setPending(true);
    void DateRangeOverlay.preload()
      .then(() => {
        if (alive.current) show();
      })
      .catch(() => {
        if (alive.current)
          toastError("Could not open the calendar", "Try again.");
      })
      .finally(() => {
        if (alive.current) setPending(false);
      });
  };
  const shown = rangeLabel(value);
  return (
    <>
      <Button
        ref={triggerRef}
        id={id}
        type="button"
        variant="outline"
        size={phone ? "sm" : "default"}
        className="date-range-trigger"
        disabled={disabled}
        data-active={rangeDays(value) ? true : undefined}
        data-popup-open={open ? "" : undefined}
        aria-label={`${label}: ${shown}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-busy={pending || undefined}
        onPointerEnter={preload}
        onFocus={preload}
        onClick={toggle}
      >
        {pending ? <Spinner aria-hidden /> : <CalendarDays aria-hidden />}
        <span className="date-range-value">{shown}</span>
        <ChevronDown aria-hidden className="date-range-chevron" />
      </Button>
      {mounted && (
        <LazyLoadBoundary
          fallback={null}
          onError={() => {
            setMounted(false);
            setOpen(false);
          }}
        >
          <Suspense fallback={null}>
            <DateRangeOverlay
              open={open}
              onOpenChange={setOpen}
              triggerRef={triggerRef}
              triggerId={id}
              label={label}
              value={value}
              onChange={onChange}
            />
          </Suspense>
        </LazyLoadBoundary>
      )}
    </>
  );
}
