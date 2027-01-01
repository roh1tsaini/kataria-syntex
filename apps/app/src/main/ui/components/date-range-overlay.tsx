import {
  useCallback,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { ArrowRight, Search } from "lucide-react";
import {
  daysRange,
  rangeChoices,
  rangeDays,
  suggestRanges,
  type DateRange,
  type RangeChoice,
} from "@kataria-syntex/app-core/date-range";

import { FieldActionSheet } from "@/ui/components/ui/action-sheet";
import { Button } from "@/ui/components/ui/button";
import { Calendar } from "@/ui/components/ui/calendar";
import { IndianDateInput } from "@/ui/components/ui/indian-date-input";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useCloseOnChoiceOpen } from "@/ui/lib/choice-open";
import { parseIso, todayIso, toIsoDate } from "@/ui/lib/date-iso";

type OverlayProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  triggerRef: RefObject<HTMLButtonElement | null>;
  triggerId: string;
  label: string;
  value: DateRange;
  onChange: (value: DateRange) => void;
};

function freshState(value: DateRange) {
  const days = rangeDays(value);
  return {
    text: "",
    /** The row the arrows or the pointer are on. */
    active: null as number | null,
    /** The days being chosen; null while the current range stands. */
    draft: null as { from: string; to: string } | null,
    month: parseIso(days?.last || days?.first || todayIso()) ?? new Date(),
  };
}

/** Everything the popup and the sheet share: the typed text, the list it
 *  gives, the two days being chosen and what each control does with them. */
function useRangeState({ open, onOpenChange, value, onChange }: OverlayProps) {
  const [state, setState] = useState(() => freshState(value));
  const [wasOpen, setWasOpen] = useState(open);
  // Each opening starts from the range that stands. A closing popup keeps what
  // it shows while it fades.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setState(freshState(value));
  }
  const days = rangeDays(value);
  const shown = state.draft ?? {
    from: days?.first ?? "",
    to: days?.last ?? "",
  };
  const typing = state.text.trim().length > 0;
  const { recent, years } = rangeChoices();
  const options = typing ? suggestRanges(state.text) : [...recent, ...years];
  const highlighted = state.active ?? (typing && options.length ? 0 : -1);
  const listId = useId();

  const pick = (next: DateRange) => {
    onChange(next);
    onOpenChange(false);
  };
  // With one end alone, that one day is meant.
  const apply = () => {
    const { draft } = state;
    if (draft)
      onChange(daysRange(draft.from || draft.to, draft.to || draft.from));
    onOpenChange(false);
  };
  const clickDay = (date: Date) => {
    const day = toIsoDate(date);
    setState((current) => {
      const { from = "", to = "" } = current.draft ?? {};
      // One end waits for the other, in either order. Anything else, a whole
      // range included, starts again.
      const draft =
        from && !to
          ? day < from
            ? { from: day, to: from }
            : { from, to: day }
          : !from && to
            ? day > to
              ? { from: to, to: day }
              : { from: day, to }
            : { from: day, to: "" };
      return { ...current, draft };
    });
  };
  const typeDay = (end: "from" | "to", iso: string) =>
    setState((current) => ({
      ...current,
      draft: { ...shown, [end]: iso },
      month: parseIso(iso) ?? current.month,
    }));
  const setActive = useCallback(
    (active: number) =>
      setState((current) =>
        current.active === active ? current : { ...current, active },
      ),
    [],
  );
  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    const count = options.length;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!count) return;
      const down = event.key === "ArrowDown";
      const next =
        highlighted < 0
          ? down
            ? 0
            : count - 1
          : (highlighted + (down ? 1 : count - 1)) % count;
      setActive(next);
      document
        .getElementById(`${listId}-${next}`)
        ?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") {
      event.preventDefault();
      const choice = options[highlighted];
      if (choice) pick(choice.value);
    }
  };

  return {
    /** The ready choice to mark: none while other days are being chosen. */
    current: state.draft ? null : value,
    text: state.text,
    month: state.month,
    typing,
    recent,
    years,
    options,
    highlighted,
    listId,
    shown,
    pick,
    apply,
    clickDay,
    typeDay,
    setActive,
    onSearchKey,
    setText: (text: string) =>
      setState((current) => ({ ...current, text, active: null })),
    setMonth: (month: Date) => setState((current) => ({ ...current, month })),
  };
}

type RangeState = ReturnType<typeof useRangeState>;

function RangeSearch({
  state,
  inputRef,
  expanded,
}: {
  state: RangeState;
  inputRef?: RefObject<HTMLInputElement | null>;
  /** Whether the list the field drives is on screen. */
  expanded: boolean;
}) {
  return (
    <label className="bare-search date-range-search">
      <Search className="bare-search-icon" aria-hidden />
      <input
        ref={inputRef}
        type="text"
        className="bare-search-input"
        role="combobox"
        aria-label="Type a date range"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={expanded ? state.listId : undefined}
        aria-activedescendant={
          expanded && state.highlighted >= 0
            ? `${state.listId}-${state.highlighted}`
            : undefined
        }
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="done"
        placeholder="Type 30, Dec or 2026-27"
        value={state.text}
        onChange={(event) => state.setText(event.currentTarget.value)}
        onKeyDown={state.onSearchKey}
      />
    </label>
  );
}

/** One row of a list; `index` is its place in the whole list. */
function RangeOption({
  state,
  listId = state.listId,
  choice,
  index,
}: {
  state: RangeState;
  listId?: string;
  choice: RangeChoice;
  index: number;
}) {
  return (
    <button
      id={`${listId}-${index}`}
      type="button"
      role="option"
      tabIndex={-1}
      className="date-range-option"
      aria-selected={choice.value === state.current}
      data-highlighted={index === state.highlighted ? "" : undefined}
      onPointerMove={() => state.setActive(index)}
      // The text field keeps the keyboard while the pointer chooses.
      onPointerDown={(event) => event.preventDefault()}
      onClick={() => state.pick(choice.value)}
    >
      {choice.label}
    </button>
  );
}

/** What the typed text may mean, best guess first. */
function RangeGuesses({ state, label }: { state: RangeState; label: string }) {
  return (
    <div>
      {state.options.length === 0 && (
        <p className="date-range-empty" role="status">
          No match
        </p>
      )}
      <div
        id={state.listId}
        role="listbox"
        aria-label={`${label} choices`}
        className="date-range-choices"
      >
        {state.options.map((choice, index) => (
          <RangeOption
            key={choice.value}
            state={state}
            choice={choice}
            index={index}
          />
        ))}
      </div>
    </div>
  );
}

/** The popup's ready choices and financial years. While text is typed they
 *  stay in place, unseen, to hold the popup's height. */
function RangeReady({ state, label }: { state: RangeState; label: string }) {
  const id = state.typing ? `${state.listId}-held` : state.listId;
  const headingId = `${id}-years`;
  const option = (choice: RangeChoice, index: number) => (
    <RangeOption
      key={choice.value}
      state={state}
      listId={id}
      choice={choice}
      index={index}
    />
  );
  return (
    <div
      id={id}
      role="listbox"
      aria-label={`${label} choices`}
      className="date-range-choices"
      data-typing={state.typing ? "" : undefined}
    >
      {state.recent.map(option)}
      <div role="group" aria-labelledby={headingId}>
        <div id={headingId} role="presentation" className="date-range-heading">
          Financial year
        </div>
        {state.years.map((choice, index) =>
          option(choice, state.recent.length + index),
        )}
      </div>
    </div>
  );
}

function RangeCalendar({ state }: { state: RangeState }) {
  return (
    <Calendar
      range={{
        first: parseIso(state.shown.from),
        last: parseIso(state.shown.to),
      }}
      month={state.month}
      onMonthChange={state.setMonth}
      onSelect={state.clickDay}
    />
  );
}

function RangeFields({ state }: { state: RangeState }) {
  return (
    <div className="date-range-fields">
      <IndianDateInput
        label="From"
        value={state.shown.from}
        onChange={(iso) => state.typeDay("from", iso)}
        onEnter={state.apply}
      />
      <ArrowRight aria-hidden />
      <IndianDateInput
        label="To"
        value={state.shown.to}
        onChange={(iso) => state.typeDay("to", iso)}
        onEnter={state.apply}
      />
    </div>
  );
}

function RangePopover(props: OverlayProps) {
  const { open, onOpenChange, triggerRef, triggerId, label } = props;
  const state = useRangeState(props);
  const inputRef = useRef<HTMLInputElement>(null);
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  useCloseOnChoiceOpen(close, open);
  return (
    <PopoverPrimitive.Root
      data-slot="popover"
      open={open}
      triggerId={triggerId}
      onOpenChange={(next, details) => {
        // The trigger closes it itself.
        if (
          !next &&
          details.reason === "outside-press" &&
          details.event.target instanceof Node &&
          triggerRef.current?.contains(details.event.target)
        )
          return;
        onOpenChange(next);
      }}
    >
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner
          anchor={triggerRef}
          align="start"
          side="bottom"
          sideOffset={4}
          collisionPadding={12}
          // Where neither side has room, it slides over its button and stays
          // whole instead of being cut.
          collisionAvoidance={{ side: "shift", align: "shift" }}
          className="isolate z-(--z-popover)"
        >
          <PopoverPrimitive.Popup
            data-slot="popover-content"
            className="ui-popover date-range-popover z-(--z-popover) flex origin-(--transform-origin) flex-col rounded-(--radius-surface) border border-border bg-popover text-(length:--text-body) text-popover-foreground outline-hidden"
            initialFocus={inputRef}
            finalFocus={triggerRef}
          >
            <PopoverPrimitive.Title className="sr-only">
              {label}
            </PopoverPrimitive.Title>
            <div className="ui-popup-scroll">
              <RangeSearch state={state} inputRef={inputRef} expanded />
              <div className="date-range-columns">
                <div className="date-range-stack date-range-rail">
                  <RangeReady state={state} label={label} />
                  {state.typing && <RangeGuesses state={state} label={label} />}
                </div>
                <div className="date-picker date-range-main">
                  <RangeCalendar state={state} />
                  <div className="date-range-foot">
                    <RangeFields state={state} />
                    <Button type="button" onClick={state.apply}>
                      Apply
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          </PopoverPrimitive.Popup>
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

function RangeSheet(props: OverlayProps) {
  const { open, onOpenChange, triggerRef, label } = props;
  const state = useRangeState(props);
  const chipsRef = useRef<HTMLDivElement>(null);
  const headingId = `${state.listId}-years`;
  const chips = (choices: RangeChoice[]) =>
    choices.map((choice) => (
      <button
        key={choice.value}
        type="button"
        className="section-chip"
        aria-pressed={choice.value === state.current}
        onClick={() => state.pick(choice.value)}
      >
        {choice.label}
      </button>
    ));
  return (
    <FieldActionSheet
      open={open}
      onOpenChange={onOpenChange}
      title={label}
      returnFocusRef={triggerRef}
      // A chip, never the text field: the keyboard stays down until asked for.
      initialFocus={() =>
        chipsRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]') ??
        chipsRef.current?.querySelector<HTMLElement>("button") ??
        true
      }
      footer={
        <Button type="button" onClick={state.apply}>
          Apply
        </Button>
      }
    >
      <div className="date-range-sheet">
        <RangeSearch state={state} expanded={state.typing} />
        {/* The guesses lie over the chips, which keep their room, so nothing
            below moves while someone types. */}
        <div className="date-range-stack">
          <div
            ref={chipsRef}
            className="date-range-chips"
            data-typing={state.typing ? "" : undefined}
          >
            <div
              role="group"
              aria-label="Ready choices"
              className="date-range-chip-grid"
            >
              {chips(state.recent)}
            </div>
            <p id={headingId} className="date-range-heading">
              Financial year
            </p>
            <div
              role="group"
              aria-labelledby={headingId}
              className="date-range-chip-grid"
            >
              {chips(state.years)}
            </div>
          </div>
          {state.typing && (
            <div className="date-range-guesses">
              <RangeGuesses state={state} label={label} />
            </div>
          )}
        </div>
        <div className="date-picker">
          <RangeCalendar state={state} />
        </div>
        <RangeFields state={state} />
      </div>
    </FieldActionSheet>
  );
}

/** The date range popup on a PC and the bottom sheet on a phone. */
export function DateRangeOverlay(props: OverlayProps) {
  const phone = useFormFactor();
  return phone ? <RangeSheet {...props} /> : <RangePopover {...props} />;
}
