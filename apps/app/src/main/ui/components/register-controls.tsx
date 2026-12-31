import {
  Fragment,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowDownUp,
  ChevronDown,
  ChevronsUpDown,
  ChevronUp,
  ListFilter,
  Search,
  SearchX,
  X,
} from "lucide-react";
import { lazyRoute } from "@/lib/lazy-route";
import {
  defaultRangeExtractor,
  measureElement as measureVirtualElement,
  observeElementRect,
  useVirtualizer,
  type Rect,
  type VirtualItem,
  type Virtualizer,
} from "@tanstack/react-virtual";
import type {
  RegisterSort,
  RegisterPeriod,
} from "@kataria-syntex/app-core/registers";
import {
  makeCustomRegisterPeriod,
  registerPeriodParts,
} from "@kataria-syntex/app-core/registers";
import { fmtDay, fmtInt } from "@kataria-syntex/shared/format";

import {
  PhoneFilterActionHostContext,
  useAnchorVisible,
} from "@/ui/components/phone-bottom-search";
import { rememberRowHeights, rememberLoadedRows } from "@/ui/lib/loaded-shape";
import { CountSkeleton } from "@/ui/components/register-chrome";
import {
  RegisterFilterMenuFieldContext,
  type RegisterFilterMenuFieldProps,
} from "@/ui/components/register-filter-menu-context";
import { FieldActionSheet } from "@/ui/components/ui/action-sheet";
import { Button } from "@/ui/components/ui/button";
import { useTooltip } from "@/ui/components/ui/tooltip";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { DateField } from "@/ui/components/ui/date-field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/ui/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/ui/components/ui/select";
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { nearestScrollContainer } from "@/ui/lib/scroll-container";
import { cn } from "@/ui/lib/cn";
import { createLayoutFrame } from "@/ui/lib/layout-frame";
import { getMotionTiming } from "@/ui/lib/motion";

const RegisterFilterMenu = lazyRoute(() =>
  import("./register-filter-menu").then((module) => ({
    default: module.RegisterFilterMenu,
  })),
);

/**
 * The wide filter menu's submenu field. The menu chunk loads on hover, focus
 * or the first press of the Filters button, so register pages never carry the
 * overlay menu family until the filter menu opens. The loaded menu provides
 * its own field component through context, so the fields render with the menu
 * on the same frame instead of suspending inside it.
 */
function WideFilterMenuField<Value extends string>({
  label,
  value,
  options,
  onChange,
  period,
}: RegisterFilterMenuFieldProps<Value>) {
  const Field = useContext(RegisterFilterMenuFieldContext);
  if (!Field) return null;
  return (
    <Field
      label={label}
      value={value}
      options={options}
      onChange={(next) => onChange(next as Value)}
      period={period}
    />
  );
}

const REGISTER_PERIOD_OPTIONS = [
  { value: "all", label: "Any date" },
  { value: "today", label: "Today" },
  { value: "week", label: "Last 7 days" },
  { value: "month", label: "Last 30 days" },
  { value: "this-month", label: "This month" },
] as const;

export type RegisterSortOption<Key extends string> = {
  label: string;
  sort: RegisterSort<Key>;
};

/**
 * The direction pairs the sort labels speak: a text, lot or code field reads
 * A to Z and back, a weight high to low, a date newest first, a due date its
 * earliest date and latest date, and a queue of work its own count.
 *
 * The opposite of a label is read from its ending, so one label may close only
 * one pair: two pairs that both ended in "latest first" resolved to whichever
 * was written first, which turned "Due date: latest first" back into
 * "soonest first". A due date owns "latest first"; a queue of work ends at
 * "furthest first". `register-controls.test.ts` holds that apart.
 */
export const SORT_LABEL_PAIRS: readonly (readonly [string, string])[] = [
  ["A to Z", "Z to A"],
  ["high to low", "low to high"],
  ["newest first", "oldest first"],
  ["earliest first", "latest first"],
  ["soonest first", "furthest first"],
  ["most first", "fewest first"],
];

/**
 * The label the opposite direction reads, or `null` when a label does not
 * follow the shared grammar. A register that declares one direction still
 * offers the other through this, so toggling a column header never leaves the
 * picker showing no label at all.
 */
export function oppositeSortLabel(label: string): string | null {
  for (const [first, second] of SORT_LABEL_PAIRS) {
    if (label.endsWith(first))
      return `${label.slice(0, -first.length)}${second}`;
    if (label.endsWith(second))
      return `${label.slice(0, -second.length)}${first}`;
  }
  return null;
}

/**
 * Every declared sort, plus the direction it left out. Declared options keep
 * their own order, so the register's default sort stays first; a synthesized
 * opposite sits directly after its sibling.
 */
export function completeSortOptions<Key extends string>(
  options: readonly RegisterSortOption<Key>[],
): RegisterSortOption<Key>[] {
  const known = new Set(
    options.map((option) => `${option.sort.key}:${option.sort.direction}`),
  );
  const completed: RegisterSortOption<Key>[] = [];
  for (const option of options) {
    completed.push(option);
    const direction = option.sort.direction === "asc" ? "desc" : "asc";
    const value = `${option.sort.key}:${direction}`;
    if (known.has(value)) continue;
    const label = oppositeSortLabel(option.label);
    if (label === null) continue;
    known.add(value);
    completed.push({ label, sort: { key: option.sort.key, direction } });
  }
  return completed;
}

export function RegisterFilterField<Value extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: Value;
  options: readonly { value: Value; label: string }[];
  onChange: (value: Value) => void;
}) {
  const phone = useFormFactor();
  const id = useId();
  const items = useMemo(
    () =>
      options.map((option) => (
        <SelectItem key={option.value} value={option.value}>
          {option.label}
        </SelectItem>
      )),
    [options],
  );
  if (!phone) {
    return (
      <WideFilterMenuField
        label={label}
        value={value}
        options={options}
        onChange={onChange}
      />
    );
  }
  return (
    <Field>
      <FieldLabel id={id}>{label}</FieldLabel>
      <Select
        value={value}
        items={options}
        onValueChange={(next) => {
          if (next !== null) onChange(next);
        }}
        sheetTitle={label}
      >
        <SelectTrigger aria-labelledby={id} layout="field">
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>{items}</SelectContent>
      </Select>
    </Field>
  );
}

/** The active-filter chip text for a preset or an inclusive custom range. */
export function registerPeriodLabel(period: RegisterPeriod): string {
  const preset = REGISTER_PERIOD_OPTIONS.find(
    (option) => option.value === period,
  );
  if (preset) return preset.label;
  const custom = registerPeriodParts(period);
  if (!custom) return period;
  const first = custom.first ? fmtDay(custom.first) : "Any start";
  const last = custom.last ? fmtDay(custom.last) : "Any end";
  return `${first} to ${last}`;
}

/** Shared period presets with the wide cascading custom-range editor. */
export function RegisterPeriodFilterField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: RegisterPeriod;
  onChange: (value: RegisterPeriod) => void;
}) {
  const phone = useFormFactor();
  const id = useId();
  const custom = registerPeriodParts(value);
  const customValue = custom ? value : makeCustomRegisterPeriod("", "");
  const options: { value: RegisterPeriod; label: string }[] = [
    ...REGISTER_PERIOD_OPTIONS,
    ...(phone && !custom
      ? []
      : [
          {
            value: customValue,
            label: phone ? registerPeriodLabel(value) : "Custom range…",
          },
        ]),
  ];
  if (!phone) {
    return (
      <WideFilterMenuField
        label={label}
        value={value}
        options={options}
        onChange={onChange}
        period
      />
    );
  }
  return (
    <>
      <Field>
        <FieldLabel id={id}>{label}</FieldLabel>
        <Select
          value={value}
          items={options}
          onValueChange={(next) => {
            if (next !== null) onChange(next);
          }}
          sheetTitle={label}
        >
          <SelectTrigger aria-labelledby={id} layout="field">
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {custom && (
        <>
          <DateField
            label="From date"
            value={custom?.first ?? ""}
            onChange={(first) =>
              onChange(makeCustomRegisterPeriod(first, custom?.last ?? ""))
            }
            optional
          />
          <DateField
            label="To date"
            value={custom?.last ?? ""}
            onChange={(last) =>
              onChange(makeCustomRegisterPeriod(custom?.first ?? "", last))
            }
            optional
          />
        </>
      )}
    </>
  );
}

/** What a register counts, in the words of its own page. */
export type RegisterNoun = { one: string; many: string };

/** The register heading: title, optional scope line and page actions. */
function RegisterHeading({
  title,
  description,
  srOnlyTitle = false,
  actions,
}: {
  title: string;
  description?: string;
  srOnlyTitle?: boolean;
  actions?: ReactNode;
}) {
  return (
    <div
      className="register-heading"
      data-title-hidden={srOnlyTitle ? "true" : undefined}
    >
      <h2>{title}</h2>
      {actions && <div className="register-heading-actions">{actions}</div>}
      {description && (
        <p className="register-heading-description">{description}</p>
      )}
    </div>
  );
}

/**
 * The one line directly above a register's rows: how many there are, in the
 * page's own words, then every active filter. It keeps to a single line and
 * scrolls sideways when the filters outgrow it.
 */
export function RegisterStatusLine({
  count,
  total,
  noun,
  detail,
  loading = false,
  knownCount,
  error = false,
  hideCount = false,
  countEnd,
  search = "",
  onSearchChange,
  filters,
  onClearAll,
  chipsRef,
}: {
  count?: number;
  total?: number;
  noun: RegisterNoun;
  /** Extra summary appended after the count with " · ". */
  detail?: string;
  /** Holds the count's place, so a stand-in zero never paints. */
  loading?: boolean;
  /** The count already known while its rows load, such as the chip's own. */
  knownCount?: number;
  /** Failed first load: leaves the count blank instead of showing zero. */
  error?: boolean;
  /** Omits the count text (keeps active filter chips and Clear all when set). */
  hideCount?: boolean;
  /** A control at the far end of the count line, such as Select. */
  countEnd?: ReactNode;
  search?: string;
  onSearchChange?: (value: string) => void;
  filters: readonly RegisterActiveFilter[];
  onClearAll: () => void;
  chipsRef?: RefObject<HTMLDivElement | null>;
}) {
  const words = search.trim();
  const active = filters.length > 0 || words.length > 0;
  const shown = loading ? knownCount : count;
  if (hideCount && !active) return null;
  return (
    <div className="register-status-line">
      {hideCount ? null : loading && knownCount === undefined ? (
        <span className="register-result-count">
          <CountSkeleton />
        </span>
      ) : shown === undefined || error ? null : (
        <span
          className="register-result-count"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          {registerCountLabel(noun, shown, active ? total : undefined)}
          {detail ? ` · ${detail}` : null}
        </span>
      )}
      {active && (
        <div
          className="register-filter-chips"
          ref={chipsRef}
          role="group"
          aria-label="Active filters"
        >
          {words.length > 0 && onSearchChange && (
            <RegisterFilterChip
              chipKey="__search__"
              label={`Search: ${words}`}
              onRemove={() => onSearchChange("")}
            />
          )}
          {filters.map((filter) => (
            <RegisterFilterChip
              key={filter.key}
              chipKey={filter.key}
              label={filter.label}
              onRemove={filter.onRemove}
            />
          ))}
          {count !== 0 && (
            <Button
              variant="ghost"
              size="sm"
              data-filter-chip="__clear_all__"
              onClick={onClearAll}
            >
              Clear all
            </Button>
          )}
        </div>
      )}
      {countEnd && <span className="register-count-end">{countEnd}</span>}
    </div>
  );
}

export type RegisterActiveFilter = {
  key: string;
  label: string;
  onRemove: () => void;
};

/** Where one filter chip or the Clear all button rested in the last snapshot. */
type RegisterFlipSpot = { left: number; top: number };

/**
 * The toolbar's last settled geometry, recorded only when the filter chips
 * change. `height` is the toolbar's own height rather than the chip row's,
 * because it carries the row and the gap above it: that total is exactly how
 * far the rows below have to travel.
 */
type RegisterFlipSnapshot = {
  signature: string;
  width: number;
  height: number;
  chips: Map<string, RegisterFlipSpot>;
};

/** The translate a computed transform still paints, `0` when it paints none. */
function paintedShift(element: HTMLElement): { x: number; y: number } {
  const transform = getComputedStyle(element).transform;
  if (!transform || transform === "none") return { x: 0, y: 0 };
  const values = transform
    .slice(transform.indexOf("(") + 1, transform.lastIndexOf(")"))
    .split(",");
  // `matrix()` reaches the translate at its fifth and sixth numbers,
  // `matrix3d()` at the thirteenth and fourteenth of its sixteen.
  const translate = transform.startsWith("matrix3d") ? 12 : 4;
  const x = Number(values[translate]);
  const y = Number(values[translate + 1]);
  return {
    x: Number.isFinite(x) ? x : 0,
    y: Number.isFinite(y) ? y : 0,
  };
}

/**
 * Stops a FLIP that is still in flight and reports the shift it was painting,
 * so a rapid toggle starts the next one from where the element is drawn.
 */
function takePaintedShift(
  element: HTMLElement,
  motions: Map<HTMLElement, Animation>,
): { x: number; y: number } {
  const motion = motions.get(element);
  if (!motion) return { x: 0, y: 0 };
  const painted = paintedShift(element);
  motion.cancel();
  motions.delete(element);
  return painted;
}

/**
 * One GPU-only FLIP: the element starts at the shift it lost and glides to its
 * new place on the compositor. The keyframes end on a zero translate and carry
 * no fill, so nothing keeps a resting transform once the travel ends and the
 * sticky register header, its scroll timeline and hit testing stay unbroken.
 */
function animateFlip(
  element: HTMLElement,
  from: { x: number; y: number },
  timing: { duration: number; easing: string },
  motions: Map<HTMLElement, Animation>,
) {
  if (typeof element.animate !== "function") return;
  const motion = element.animate(
    [
      { transform: `translate3d(${from.x}px, ${from.y}px, 0)` },
      { transform: "translate3d(0, 0, 0)" },
    ],
    { duration: timing.duration, easing: timing.easing },
  );
  motions.set(element, motion);
  const forget = () => {
    if (motions.get(element) === motion) motions.delete(element);
  };
  void motion.finished.then(forget, forget);
}

export function RegisterToolbar<Key extends string>({
  title,
  list = title,
  description,
  count,
  total,
  noun,
  detail,
  loading = false,
  knownCount,
  error = false,
  srOnlyTitle = false,
  search,
  onSearchChange,
  searchLabel,
  placeholder,
  sort,
  sortOptions,
  onSortChange,
  filters,
  onClearFilters,
  onClearAll,
  viewControl,
  actions,
  lead,
  figures,
  hideCount = false,
  countEnd,
  rememberShape = true,
  children,
}: {
  title: string;
  /** Names this list where one title covers several, so each keeps its own
   *  row count for its next loading frame. */
  list?: string;
  /** One quiet scope line under the title, for a register that needs it. */
  description?: string;
  count?: number;
  /** Every record the filters choose from. */
  total?: number;
  /** What the rows are, such as an order and orders. */
  noun: RegisterNoun;
  /** Extra summary appended after the count with " · ". */
  detail?: string;
  /** The count already known while its rows load, such as the chip's own. */
  knownCount?: number;
  /**
   * True while the register's own figures load: the toolbar stays mounted in
   * place from the first frame instead of appearing once data arrives.
   * Counts that are still undefined imply the same state on their own.
   */
  loading?: boolean;
  /** True when the initial load failed, so no false zero or skeleton shows. */
  error?: boolean;
  /**
   * True when the page header or active tab already names the screen. The h2
   * stays mounted for assistive technology and is clipped to a 1px box.
   */
  srOnlyTitle?: boolean;
  search: string;
  onSearchChange: (value: string) => void;
  searchLabel: string;
  placeholder: string;
  /** Left out for a register with one fixed order, which draws no sort. */
  sort?: RegisterSort<Key>;
  sortOptions?: readonly RegisterSortOption<Key>[];
  onSortChange?: (value: RegisterSort<Key>) => void;
  filters: RegisterActiveFilter[];
  onClearFilters: () => void;
  onClearAll: () => void;
  /**
   * The screen's view switch, shown on wide only. Phone draws its own choice
   * above the list, and its Filter / Sort control floats as the circle beside
   * the Search circle.
   */
  viewControl?: ReactNode;
  /** Page actions that sit at the toolbar row's end on wide layouts. */
  actions?: ReactNode;
  /** Chips that sit above the control line at every width. */
  lead?: ReactNode;
  /** Figures strip, summary table or one-line note between the control line
   *  and the count line. */
  figures?: ReactNode;
  /** Omits the count text (keeps active filter chips and Clear all when set). */
  hideCount?: boolean;
  /** A control at the far end of the count line, such as Select. */
  countEnd?: ReactNode;
  /** Disable when the host remembers per-column row counts itself (Home board). */
  rememberShape?: boolean;
  children?: ReactNode;
}) {
  const phone = useFormFactor();
  // Phone's Filter / Sort control is a solid circle with a crisp hairline
  // border beside the bottom-left Search circle, portalled into the shell's
  // host outside the animated page frame. The hidden anchor in this toolbar keeps the circle tied to the
  // page that owns it, so a background work layer, an inactive layer or a
  // transition ghost clone never hijacks the floating circle.
  const filterHost = useContext(PhoneFilterActionHostContext);
  const filterAnchorRef = useRef<HTMLSpanElement | null>(null);
  const filterCircleRef = useRef<HTMLButtonElement | null>(null);
  // The anchor mounts with the first control, so a list that gains its filter
  // later still gets its circle.
  const filterPortaled =
    phone && filterHost !== null && (Boolean(children) || Boolean(sort));
  const filterVisible = useAnchorVisible(filterAnchorRef, filterPortaled);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filtersMounted, setFiltersMounted] = useState(false);
  const [filterMenuReady, setFilterMenuReady] = useState(false);
  const [filterMenuOpened, setFilterMenuOpened] = useState(false);
  const pendingFiltersOpen = useRef(false);
  const preloadFilterMenu = useCallback(() => {
    void RegisterFilterMenu.preload().catch(() => {});
  }, []);
  const openWideFilters = () => {
    setFiltersOpen(true);
    setFilterMenuOpened(true);
    if (filterMenuReady) return;
    void RegisterFilterMenu.preload()
      .then(() => setFilterMenuReady(true))
      .catch(() => {
        setFiltersOpen(false);
        setFilterMenuOpened(false);
      });
  };
  // Mount the phone Filter sheet lazily on first tap, flipping `filtersOpen`
  // before paint so Base UI keeps its entrance animation, and unmount it once
  // its exit animation finishes.
  useLayoutEffect(() => {
    if (!phone) {
      pendingFiltersOpen.current = false;
      setFiltersMounted(false);
      return;
    }
    if (!filtersMounted || !pendingFiltersOpen.current) return;
    pendingFiltersOpen.current = false;
    setFiltersOpen(true);
  }, [phone, filtersMounted]);
  const openPhoneFilters = () => {
    if (filtersMounted) {
      setFiltersOpen(true);
    } else {
      pendingFiltersOpen.current = true;
      setFiltersMounted(true);
    }
  };
  // The filter chip row mounts, unmounts and re-wraps in one frame, which
  // moves every row below it by a row height. These hold the resting geometry
  // and the motions in flight, so that travel becomes a GPU FLIP.
  const toolsRef = useRef<HTMLDivElement>(null);
  const chipsRef = useRef<HTMLDivElement>(null);
  const flipMotions = useRef<Map<HTMLElement, Animation>>(new Map());
  const flipSnapshot = useRef<RegisterFlipSnapshot | null>(null);
  // Keyed on the filter composition - each key with the label it shows, so
  // swapping a filter's value for one whose label wraps refreshes the snapshot
  // - plus whether `Clear all` is mounted (`count !== 0`): the things that
  // change the toolbar's height. Scrolling, resizing and routine data refreshes
  // must never start a FLIP.
  const filterSignature = `${filters
    .map((filter) => `${filter.key}=${filter.label}`)
    .join("\u0000")}|${String(count !== 0)}`;
  // A register whose counts have not arrived is still loading, so the toolbar
  // never unmounts for the wait and pops back in when the data lands.
  const pending =
    !error && (loading || (total === undefined && count === undefined));
  // The next loading frame of this register draws as many rows as it holds.
  const held =
    !rememberShape ||
    pending ||
    error ||
    filters.length > 0 ||
    search.length > 0
      ? undefined
      : (total ?? count);
  useEffect(() => {
    if (held !== undefined) rememberLoadedRows(list, held);
  }, [list, held]);
  // No records and no criteria: the controls stay in place to be read, and
  // every one of them states that it cannot act yet.
  const idle =
    !pending &&
    (total === 0 || (error && count === undefined)) &&
    filters.length === 0 &&
    search.length === 0;
  const controlsDisabled = pending || idle;
  const sortValue = sort ? `${sort.key}:${sort.direction}` : "";
  const needSortControls = Boolean(sort) && (!phone || filtersMounted);
  // Both directions of every declared sort: a blank label in the picker is a
  // dead control, so the picker never lacks the one the current sort reads.
  const completeSorts = useMemo(
    () => completeSortOptions(sortOptions ?? []),
    [sortOptions],
  );
  const sortItems = needSortControls
    ? completeSorts.map((option) => ({
        value: `${option.sort.key}:${option.sort.direction}`,
        label: option.label,
      }))
    : [];
  // One width for the sort control, that of its longest option label in this
  // register, so choosing a sort never widens the control, wraps the toolbar
  // onto another line and moves the table down. The count is all the
  // stylesheet needs: screens.css turns characters into `ch` at the trigger's
  // own font size, beside the trigger's icons, gaps and padding.
  const sortLabelChars = sortItems.reduce(
    (longest, item) => Math.max(longest, item.label.length),
    0,
  );
  const changeSort = (value: string | null) => {
    // The list the picker draws from, so a direction it synthesized is
    // reachable as well as the declared ones.
    const option = completeSorts.find(
      (item) => `${item.sort.key}:${item.sort.direction}` === value,
    );
    if (option) onSortChange?.(option.sort);
  };
  const sortChoices = needSortControls
    ? sortItems.map((item) => (
        <SelectItem key={item.value} value={item.value}>
          {item.label}
        </SelectItem>
      ))
    : null;
  // One control opens sort and any filter fields. A register that only sorts
  // names it Sort; wide reads Filters and phone reads Filter and sort.
  const hasFilters = Boolean(children);
  const hasControls = hasFilters || Boolean(sort);
  const filterName = phone
    ? hasFilters
      ? sort
        ? "Filter and sort"
        : "Filters"
      : "Sort"
    : "Filters";
  const filterButtonLabel = phone
    ? hasFilters
      ? "Filter"
      : "Sort"
    : "Filters";
  const filterButton = (
    <Button
      variant="outline"
      className="register-filter-button"
      disabled={controlsDisabled}
      data-active={filters.length > 0 || undefined}
      aria-label={
        filters.length ? `${filterName}, ${filters.length} active` : filterName
      }
      aria-haspopup={phone ? "dialog" : "menu"}
      aria-expanded={filtersOpen}
      onPointerEnter={phone ? undefined : preloadFilterMenu}
      onFocus={phone ? undefined : preloadFilterMenu}
      onClick={
        phone
          ? openPhoneFilters
          : filterMenuReady && filterMenuOpened
            ? undefined
            : openWideFilters
      }
    >
      {phone && !hasFilters ? (
        <ArrowDownUp aria-hidden />
      ) : (
        <ListFilter aria-hidden />
      )}
      {filterButtonLabel}
    </Button>
  );
  // Phone's own control: the solid circle with a crisp hairline border that
  // floats beside the bottom-left Search circle and opens the same sheet. The badge states the active
  // filter count as a figure, so the active state never reads by colour alone.
  const filterCircle = (
    <Button
      ref={filterCircleRef}
      variant="outline"
      size="icon"
      shape="circle"
      className="mobile-shell-circle mobile-filter-circle"
      disabled={controlsDisabled}
      data-active={filters.length > 0 ? "true" : undefined}
      aria-label={
        filters.length > 0
          ? `${filterName}, ${filters.length} active`
          : filterName
      }
      aria-haspopup="dialog"
      aria-expanded={filtersOpen}
      onClick={openPhoneFilters}
    >
      {hasFilters ? <ListFilter aria-hidden /> : <ArrowDownUp aria-hidden />}
      {filters.length > 0 && (
        <span className="mobile-filter-badge" aria-hidden="true">
          {filters.length}
        </span>
      )}
    </Button>
  );
  const filterContent = (
    <div className="register-filter-panel">
      {sort && (
        <RegisterSortField
          value={sortValue}
          items={sortItems}
          onChange={changeSort}
        >
          {sortChoices}
        </RegisterSortField>
      )}
      {children}
      {children && (
        <Button
          variant="destructive"
          className="self-start"
          onClick={onClearFilters}
          disabled={!filters.length}
        >
          Clear filters
        </Button>
      )}
    </div>
  );
  useLayoutEffect(() => {
    const tools = toolsRef.current;
    if (!tools) return;
    const chips = chipsRef.current;
    const bounds = tools.getBoundingClientRect();
    const chipElements = chips
      ? Array.from(chips.querySelectorAll<HTMLElement>("[data-filter-chip]"))
      : [];
    const measured = chipElements.map((element) => ({
      element,
      key: element.dataset.filterChip ?? "",
      // Layout offsets rather than painted rects: a chip still gliding from the
      // last FLIP reports where it belongs, and its own shift is read apart.
      spot: { left: element.offsetLeft, top: element.offsetTop },
    }));
    const prev = flipSnapshot.current;
    flipSnapshot.current = {
      signature: filterSignature,
      width: bounds.width,
      height: bounds.height,
      chips: new Map(measured.map(({ key, spot }) => [key, spot])),
    };
    // The first snapshot is simply the resting layout.
    if (!prev || prev.signature === filterSignature) return;
    // A width change is a window or breakpoint resize: the new layout stands.
    if (Math.abs(bounds.width - prev.width) > 1) return;
    const deltaY = prev.height - bounds.height;
    if (Math.abs(deltaY) >= 1) {
      // Growing content enters, shrinking content leaves. Reduced motion
      // resolves both to a zero duration, so neither starts.
      const timing = getMotionTiming(deltaY < 0 ? "enter" : "exit");
      // Everything after the toolbar in the same column travels with the row.
      const below: HTMLElement[] = [];
      let passed = false;
      for (const sibling of tools.parentElement?.children ?? []) {
        if (sibling === tools) passed = true;
        else if (passed && sibling instanceof HTMLElement) below.push(sibling);
      }
      for (const sibling of below) {
        const painted = takePaintedShift(sibling, flipMotions.current);
        if (timing.duration === 0) continue;
        animateFlip(
          sibling,
          { x: 0, y: deltaY + painted.y },
          timing,
          flipMotions.current,
        );
      }
    }
    // Chips that survive move when a neighbour arrives or leaves.
    const chipTiming = getMotionTiming("enter");
    for (const { element, key, spot } of measured) {
      const before = prev.chips.get(key);
      if (!before) continue;
      const painted = takePaintedShift(element, flipMotions.current);
      if (chipTiming.duration === 0) continue;
      const dx = before.left - spot.left + painted.x;
      const dy = before.top - spot.top + painted.y;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      animateFlip(element, { x: dx, y: dy }, chipTiming, flipMotions.current);
    }
  }, [filterSignature]);
  return (
    <div
      className="register-tools"
      ref={toolsRef}
      data-title-hidden={srOnlyTitle ? "true" : undefined}
      data-has-actions={actions ? "true" : undefined}
      data-has-lead={lead ? "true" : undefined}
    >
      {lead && <div className="register-lead">{lead}</div>}
      <RegisterHeading
        title={title}
        description={description}
        srOnlyTitle={srOnlyTitle}
        actions={actions}
      />
      <>
        {phone ? (
          hasControls ? (
            <>
              {/* The hidden anchor ties the floating Filter / Sort circle to
                  this page: the circle only portals into the shell's host while
                  the page holding the anchor is the one on screen, so a
                  background layer or a transition ghost never hijacks it. */}
              <span
                ref={filterAnchorRef}
                className="mobile-filter-action-anchor"
                aria-hidden="true"
                hidden
              />
              {filterHost && filterVisible
                ? createPortal(filterCircle, filterHost)
                : null}
              {filtersMounted && (
                <FieldActionSheet
                  open={filtersOpen}
                  onOpenChange={setFiltersOpen}
                  onOpenChangeComplete={(next) => {
                    if (!next && !pendingFiltersOpen.current)
                      setFiltersMounted(false);
                  }}
                  title={filterName}
                  // Focus returns to the floating circle the sheet opened from.
                  returnFocusRef={filterCircleRef}
                >
                  {filterContent}
                </FieldActionSheet>
              )}
            </>
          ) : null
        ) : (
          <div
            className="register-toolbar"
            data-loading={pending || undefined}
            aria-busy={pending || undefined}
            style={{ "--register-sort-ch": sortLabelChars } as CSSProperties}
          >
            <InputGroup className="register-search" role="search">
              <InputGroupAddon align="inline-start">
                <Search aria-hidden />
              </InputGroupAddon>
              <InputGroupInput
                type="search"
                aria-label={searchLabel}
                placeholder={placeholder}
                value={search}
                onChange={(event) => onSearchChange(event.target.value)}
                autoComplete="off"
                spellCheck={false}
                disabled={controlsDisabled}
              />
              {search.length > 0 && (
                <InputGroupButton
                  size="icon-sm"
                  shape="circle"
                  className="ui-search-clear"
                  aria-label="Clear search"
                  onClick={() => onSearchChange("")}
                >
                  <X aria-hidden />
                </InputGroupButton>
              )}
            </InputGroup>
            {children &&
              (filterMenuReady && filterMenuOpened ? (
                <Suspense fallback={filterButton}>
                  <RegisterFilterMenu
                    open={filtersOpen}
                    onOpenChange={setFiltersOpen}
                    trigger={filterButton}
                    activeCount={filters.length}
                    onClearFilters={onClearFilters}
                  >
                    {children}
                  </RegisterFilterMenu>
                </Suspense>
              ) : (
                filterButton
              ))}
            {sort && (
              <Select
                value={sortValue}
                items={sortItems}
                onValueChange={changeSort}
                sheetTitle="Sort records"
                disabled={controlsDisabled}
              >
                <SelectTrigger
                  className="register-sort-picker"
                  aria-label="Sort records"
                  layout="content"
                >
                  <ArrowDownUp
                    className="size-(--icon-size) text-muted-foreground"
                    aria-hidden
                  />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent
                  alignItemWithTrigger={false}
                  className="register-sort-menu"
                >
                  {sortChoices}
                </SelectContent>
              </Select>
            )}
            {viewControl}
          </div>
        )}
        {figures && <div className="register-figures">{figures}</div>}
        <RegisterStatusLine
          count={count}
          total={total}
          noun={noun}
          detail={detail}
          loading={pending}
          knownCount={knownCount}
          error={error}
          hideCount={hideCount}
          countEnd={countEnd}
          search={search}
          onSearchChange={onSearchChange}
          filters={filters}
          onClearAll={onClearAll}
          chipsRef={chipsRef}
        />
      </>
    </div>
  );
}

/**
 * A chip fades and shrinks out before the removal drops it, so the chips
 * beside it move once instead of jumping. Returns at once under reduced motion
 * or when the exit timing is zero.
 */
async function animateFilterChipExit(element: HTMLElement): Promise<void> {
  if (typeof element.animate !== "function") return;
  // Reduced motion resolves this to a zero duration, so no motion starts.
  const { duration, easing } = getMotionTiming("exit");
  if (duration === 0) return;
  // A FLIP may still be gliding this chip. The chip's enter animation and that
  // FLIP both own `transform`, so both are dropped, and the exit starts from
  // the shift the chip was painting instead of snapping it sideways first.
  const painted = paintedShift(element);
  for (const running of element.getAnimations()) running.cancel();
  try {
    await element.animate(
      [
        {
          opacity: 1,
          transform: `translate3d(${painted.x}px, ${painted.y}px, 0) scale(1)`,
        },
        {
          opacity: 0,
          transform: `translate3d(${painted.x}px, ${painted.y}px, 0) scale(0.95)`,
        },
      ],
      // Hold the faded chip until the state update removes it.
      { duration, easing, fill: "forwards" },
    ).finished;
  } catch {
    // A cancelled animation means the chip already left; nothing to wait for.
  }
}

/**
 * Removes an applied filter chip after its exit motion, so the chip does not
 * vanish while the chips beside it jump. Focus is left where the browser puts
 * it today, and a second click during the exit is ignored.
 */
function RegisterFilterChip({
  chipKey,
  label,
  onRemove,
}: {
  chipKey: string;
  label: string;
  onRemove: () => void;
}) {
  const leaving = useRef(false);
  const handleRemove = (event: MouseEvent<HTMLButtonElement>) => {
    if (leaving.current) return;
    leaving.current = true;
    const element = event.currentTarget;
    void (async () => {
      await animateFilterChipExit(element);
      // `Clear all` can unmount this chip during its own exit, and a removed
      // chip must never fire the filter state change after the row it belonged
      // to is already gone.
      if (element.isConnected) onRemove();
    })();
  };
  return (
    <Button
      variant="outline"
      size="sm"
      shape="capsule"
      className="register-filter-chip"
      data-filter-chip={chipKey}
      aria-label={`Remove ${label} filter`}
      onClick={handleRemove}
    >
      <span>{label}</span>
      <X aria-hidden />
    </Button>
  );
}

/** "2 orders", or "Showing 2 of 8 orders" while filters narrow the list. */
function registerCountLabel(noun: RegisterNoun, count: number, total?: number) {
  const words = (value: number) =>
    `${fmtInt(value)} ${value === 1 ? noun.one : noun.many}`;
  return total === undefined
    ? words(count)
    : `Showing ${fmtInt(count)} of ${words(total)}`;
}

/** Sort as a labelled field inside the phone Filter and sort sheet. */
function RegisterSortField({
  value,
  items,
  onChange,
  children,
}: {
  value: string;
  items: { value: string; label: string }[];
  onChange: (value: string | null) => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel id={id}>Sort by</FieldLabel>
      <Select
        value={value}
        items={items}
        onValueChange={onChange}
        sheetTitle="Sort by"
      >
        <SelectTrigger aria-labelledby={id} layout="field">
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>{children}</SelectContent>
      </Select>
    </Field>
  );
}

export function SortableHeading<Key extends string>({
  column,
  children,
  sort,
  onSortChange,
  numeric = false,
  className,
}: {
  column: Key;
  children: string;
  sort: RegisterSort<Key>;
  onSortChange: (value: RegisterSort<Key>) => void;
  numeric?: boolean;
  className?: string;
}) {
  const active = sort.key === column;
  const direction = active && sort.direction === "asc" ? "desc" : "asc";
  const Icon = active
    ? sort.direction === "asc"
      ? ChevronUp
      : ChevronDown
    : ChevronsUpDown;
  const sortIcon = (
    <Icon
      className="sort-icon size-(--icon-size-sm)"
      data-idle={active ? undefined : ""}
      aria-hidden
    />
  );
  // The sort state and the next direction ride the app's own tooltip on
  // hover and keyboard focus, never the browser's native bubble. The
  // button's aria-label and aria-sort already announce the state, so the
  // label stays decorative and out of the accessible name.
  const sortTooltip = useTooltip(
    `${active ? `Sorted ${sort.direction === "asc" ? "ascending" : "descending"}. ` : ""}Sort ${direction === "asc" ? "ascending" : "descending"}`,
  );
  return (
    <th
      scope="col"
      className={cn("sortable-heading", numeric && "numeric", className)}
      aria-sort={
        active
          ? sort.direction === "asc"
            ? "ascending"
            : "descending"
          : undefined
      }
    >
      <button
        type="button"
        className="table-sort-button"
        data-active={active || undefined}
        aria-label={`Sort by ${children}`}
        {...sortTooltip}
        onClick={() => onSortChange({ key: column, direction })}
      >
        {numeric && sortIcon}
        {children}
        {!numeric && sortIcon}
      </button>
    </th>
  );
}

/** One zero-match state for every register. */
export function RegisterNoMatches({ onClear }: { onClear: () => void }) {
  return (
    <Empty className="register-empty">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SearchX aria-hidden />
        </EmptyMedia>
        <EmptyTitle>No matching records</EmptyTitle>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" onClick={onClear}>
          Clear all
        </Button>
      </EmptyContent>
    </Empty>
  );
}

const REVEAL_STEP = 25;

/**
 * Reveal a fetched register list near the end of its scroll area. Every
 * matching record stays available for filtering, sorting and totals; this
 * only controls how many rows mount. Pass a viewKey that changes with the
 * company, search, filters and sort; revealing resets to the first batch
 * then, and keeps the mounted rows and scroll position in between.
 */
export function useRegisterReveal<T>(
  records: readonly T[],
  viewKey: string,
  presentation: "table" | "cards",
) {
  const step = REVEAL_STEP;
  const [state, setState] = useState({ key: viewKey, shown: step });
  // Records the reset so clearing criteria cannot revive an older slice.
  if (state.key !== viewKey) {
    setState({ key: viewKey, shown: step });
  }
  const shown =
    state.key === viewKey
      ? Math.min(state.shown, records.length)
      : Math.min(step, records.length);
  const allShown = shown >= records.length;
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const viewKeyRef = useRef(viewKey);
  viewKeyRef.current = viewKey;
  const recordsLengthRef = useRef(records.length);
  recordsLengthRef.current = records.length;
  const observerRef = useRef<IntersectionObserver | null>(null);
  const armedRef = useRef(false);

  useEffect(() => {
    if (allShown) return;
    const node = sentinelRef.current;
    if (!node) return;
    const root = nearestScrollContainer(node);
    let observer: IntersectionObserver | null = null;
    let frame: number | null = null;
    const start = () => {
      if (observer) return;
      observer = new IntersectionObserver(
        (entries) => {
          // Hidden retained registers report empty rootBounds or no client rects;
          // check IO geometry first and fall back to getClientRects() only when
          // the sentinel is a zero-size box inside an intersecting container.
          const visible = entries.some(
            (entry) =>
              entry.isIntersecting &&
              (entry.rootBounds === null ||
                (entry.rootBounds.width > 0 && entry.rootBounds.height > 0)) &&
              (entry.boundingClientRect.width > 0 ||
                entry.boundingClientRect.height > 0 ||
                node.getClientRects().length > 0),
          );
          if (visible) {
            const key = viewKeyRef.current;
            const total = recordsLengthRef.current;
            setState((current) => {
              const currentShown = current.key === key ? current.shown : step;
              const nextShown = Math.min(currentShown + step, total);
              if (current.key === key && nextShown === current.shown) {
                return current;
              }
              return { key, shown: nextShown };
            });
          }
        },
        // Reveal the next batch before the end of the list reaches the edge.
        { root, rootMargin: "0px 0px 600px 0px" },
      );
      observerRef.current = observer;
      armedRef.current = false;
      // A criteria change first updates the virtual window. Observe its
      // settled geometry rather than the briefly collapsed retained list.
      frame = requestAnimationFrame(() => {
        frame = null;
        armedRef.current = true;
        observer?.observe(node);
      });
    };
    const stop = () => {
      armedRef.current = false;
      observerRef.current = null;
      observer?.disconnect();
      observer = null;
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
    };
    // A hidden tab or an offline device delivers no useful intersections;
    // pause rather than reveal stale batches.
    const sync = () => {
      if (document.visibilityState === "visible" && navigator.onLine) start();
      else stop();
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, [allShown, viewKey, presentation, step]);

  // If a revealed batch leaves the sentinel inside the 600px margin (short rows
  // or tall viewport), re-evaluate intersection without recreating the observer.
  useEffect(() => {
    if (!armedRef.current || allShown) return;
    const observer = observerRef.current;
    const node = sentinelRef.current;
    if (!observer || !node) return;
    const frame = requestAnimationFrame(() => {
      if (!armedRef.current || observerRef.current !== observer) return;
      observer.unobserve(node);
      observer.observe(node);
    });
    return () => cancelAnimationFrame(frame);
  }, [allShown, shown, records.length]);

  return {
    rows: useMemo(
      () => (allShown ? records : records.slice(0, shown)),
      [allShown, records, shown],
    ),
    shown,
    total: records.length,
    allShown,
    sentinelRef,
  };
}

/**
 * Starting height for a wide table row before it is measured: a typical
 * two-line row at the standard 48px minimum. Measured heights replace it.
 */
export const TABLE_ROW_ESTIMATE = 56;

function observeVisibleElementRect<T extends Element>(
  instance: Virtualizer<T, Element>,
  onRect: (rect: Rect) => void,
) {
  return observeElementRect(instance, (rect) => {
    // A work page hides its register. A zero-sized hidden scroller must
    // not empty the visible window when the register is revealed again.
    if (rect.width > 0 && rect.height > 0) onRect(rect);
  });
}

/**
 * Observes only the scroll container and preceding siblings above `list` so
 * virtualized item height updates inside `list` never feed back into
 * `ResizeObserver`. Multiple notifications coalesce into one measurement per
 * animation frame via `createLayoutFrame`.
 */
function observeScrollMargin(
  list: HTMLElement,
  root: HTMLElement,
  measure: () => void,
): () => void {
  const frame = createLayoutFrame(measure);
  const observedTargets = new Set<Element>();
  const resizeObserver = new ResizeObserver(frame.schedule);
  resizeObserver.observe(root);
  observedTargets.add(root);

  const syncPrecedingSiblings = () => {
    const nextTargets = new Set<Element>([root]);
    for (
      let cursor: Element | null = list;
      cursor && cursor !== root;
      cursor = cursor.parentElement
    ) {
      for (
        let sibling = cursor.previousElementSibling;
        sibling;
        sibling = sibling.previousElementSibling
      ) {
        nextTargets.add(sibling);
      }
    }
    for (const target of observedTargets) {
      if (!nextTargets.has(target)) {
        resizeObserver.unobserve(target);
        observedTargets.delete(target);
      }
    }
    for (const target of nextTargets) {
      if (!observedTargets.has(target)) {
        resizeObserver.observe(target);
        observedTargets.add(target);
      }
    }
  };

  syncPrecedingSiblings();

  // Direct-child (non-subtree) observation on ancestors between `list` and
  // `root` catches dynamically mounted notices, filter chip rows or edge
  // banners without ever firing on virtualized row updates inside `list`.
  const mutationObserver = new MutationObserver(() => {
    syncPrecedingSiblings();
    frame.schedule();
  });
  for (
    let parent = list.parentElement;
    parent;
    parent = parent === root ? null : parent.parentElement
  ) {
    mutationObserver.observe(parent, { childList: true });
    if (parent === root) break;
  }

  return () => {
    frame.cancel();
    resizeObserver.disconnect();
    mutationObserver.disconnect();
  };
}

/** Plain data: an object literal or a parsed payload, whose value lives in its
 * enumerable string keys. A `Date`, `Map`, `Set`, `File` or class instance
 * keeps its value outside them, and a symbol key hides one, so comparing keys
 * would call two different values equal. */
function isPlainData(value: object): boolean {
  const prototype = Object.getPrototypeOf(value);
  return (
    (prototype === Object.prototype || prototype === null) &&
    Object.getOwnPropertySymbols(value).length === 0
  );
}

/** Values a register row renders: primitives, arrays and plain data, compared
 * by value so a read that repeats the same numbers can keep its previous
 * identity, and anything else compared by reference so a changed `Date` or
 * `Map` still reaches the rows. */
function sameRegisterValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) return false;
    return (
      left.length === right.length &&
      left.every((item, index) => sameRegisterValue(item, right[index]))
    );
  }
  if (
    typeof left !== "object" ||
    typeof right !== "object" ||
    left === null ||
    right === null
  ) {
    return false;
  }
  if (!isPlainData(left) || !isPlainData(right)) return Object.is(left, right);
  const before = left as Record<string, unknown>;
  const after = right as Record<string, unknown>;
  const keys = Object.keys(after);
  return (
    keys.length === Object.keys(before).length &&
    keys.every((key) => sameRegisterValue(before[key], after[key]))
  );
}

/**
 * Whether a register read repeated the rows already on screen. A refresh that
 * changed nothing a row renders keeps the previous array, so the virtual
 * window, the derive helpers and every mounted row keep their identity. A new
 * id, a changed field or a different length answers false, so a real change
 * still reaches the rows.
 */
export function sameRegisterRows<T extends { id: string }>(
  before: readonly T[] | null,
  after: readonly T[] | null,
): boolean {
  if (before === after) return true;
  if (!before || !after || before.length !== after.length) return false;
  return after.every((row, index) => {
    const previous = before[index];
    return (
      previous !== undefined &&
      previous.id === row.id &&
      sameRegisterValue(previous, row)
    );
  });
}

/**
 * The kept value for one render: the previous one while `same` answers true,
 * otherwise the new one. Pure, so the keeper hooks and their tests share one
 * rule.
 */
export function keepRegisterRead<T>(
  kept: T,
  next: T,
  same: (before: T, after: T) => boolean,
): T {
  return kept !== next && !same(kept, next) ? next : kept;
}

/**
 * Window the revealed rows to the scroll area instead of mounting them all.
 * Table rows and phone cards keep their native elements and measured,
 * variable heights; a spacer keeps the scroll anchor while the window moves.
 */
export function useRegisterWindow<T extends { id: string }>(
  rows: readonly T[],
  sentinelRef: RefObject<HTMLElement | null>,
  estimateSize: number,
  {
    enabled = true,
    anchorIsList = false,
    windowKey,
    list: listName,
  }: {
    enabled?: boolean;
    anchorIsList?: boolean;
    windowKey?: string;
    /** The name its loading frame goes by, to remember its rows' heights. */
    list?: string;
  } = {},
) {
  const phone = useFormFactor();
  // A register read hands over a new array whenever its payload reloads. The
  // rows it renders are usually the same ones, so the window, the derive maps
  // and the row keys work from the array that is already on screen. The write
  // stays in render for the reason `keepRegisterRead` gives above.
  const rowsKept = useRef(rows);
  rowsKept.current = keepRegisterRead(rowsKept.current, rows, sameRegisterRows);
  const windowRows = rowsKept.current;
  const rowHeights = useRef(new Map<string, number>());
  const previousWindow = useRef<{ rows: readonly T[]; key?: string }>({
    rows: [],
    key: windowKey,
  });
  const [geometry, setGeometry] = useState<{
    root: HTMLElement | null;
    register: Element | null;
    margin: number;
  }>({ root: null, register: null, margin: 0 });
  const updateGeometry = useCallback(
    (root: HTMLElement | null, register: Element | null, margin: number) => {
      setGeometry((current) =>
        current.root === root &&
        current.register === register &&
        Math.abs(current.margin - margin) < 0.5
          ? current
          : { root, register, margin },
      );
    },
    [],
  );
  const focusedKey = useRef<string | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const measuredSizes = useRef(new WeakMap<Element, number>());
  const observedRef = useRef<{
    anchor: HTMLElement;
    anchorIsList: boolean;
    register: Element;
    list: HTMLElement;
    root: HTMLElement;
    cleanup: () => void;
  } | null>(null);
  const currentRows = useRef(windowRows);
  currentRows.current = windowRows;
  const rowIndexById = useMemo(
    () =>
      new Map(enabled ? windowRows.map((row, index) => [row.id, index]) : []),
    [enabled, windowRows],
  );
  const resolveGeometry = useCallback(() => {
    const observed = observedRef.current;
    const anchor = enabled ? sentinelRef.current : null;
    if (
      observed &&
      anchor === observed.anchor &&
      anchorIsList === observed.anchorIsList &&
      observed.root.isConnected &&
      observed.list.isConnected &&
      observed.register.isConnected
    ) {
      return;
    }
    const register = anchor
      ? anchorIsList
        ? (anchor.closest(".ui-register") ?? anchor.parentElement)
        : anchor.closest(".ui-register")
      : null;
    const list = anchor
      ? anchorIsList
        ? anchor
        : (register?.querySelector<HTMLElement>(
            ".register-virtual-list, tbody",
          ) ?? null)
      : null;
    const root = anchor ? nearestScrollContainer(anchor) : null;
    if (
      observed &&
      observed.register === register &&
      observed.list === list &&
      observed.root === root
    ) {
      return;
    }
    observed?.cleanup();
    observedRef.current = null;
    if (!anchor || !root || !list || !register) {
      updateGeometry(null, null, 0);
      return;
    }
    const measure = () => {
      const rect = list.getBoundingClientRect();
      if (!rect.width) return;
      const margin =
        rect.top -
        root.getBoundingClientRect().top +
        root.scrollTop -
        root.clientTop;
      updateGeometry(root, register, margin);
    };
    measure();
    const cleanup = observeScrollMargin(list, root, measure);
    observedRef.current = {
      anchor,
      anchorIsList,
      register,
      list,
      root,
      cleanup,
    };
  }, [enabled, anchorIsList, sentinelRef, updateGeometry]);
  // Re-resolve when the list's inputs or rows change so a sentinel mounted
  // after initial loading attaches before paint without re-running on every
  // virtualized scroll render. A post-commit effect catches a sibling sentinel
  // mounted after this component in the same render pass.
  useLayoutEffect(() => {
    resolveGeometry();
  }, [resolveGeometry, windowRows, windowKey]);
  useEffect(() => {
    if (enabled && !observedRef.current && sentinelRef.current) {
      resolveGeometry();
    }
  }, [enabled, resolveGeometry, sentinelRef, windowKey, windowRows]);
  useEffect(
    () => () => {
      observedRef.current?.cleanup();
      observedRef.current = null;
    },
    [],
  );
  const { register } = geometry;
  useEffect(() => {
    if (!enabled || !register) return;
    let mounted = true;
    const updateFocus = () => {
      if (!mounted) return;
      const active = document.activeElement;
      const row =
        active instanceof Element && register.contains(active)
          ? active.closest<HTMLElement>("[data-index]")
          : null;
      const index = row ? Number(row.dataset.index) : -1;
      const next = currentRows.current[index]?.id ?? null;
      if (focusedKey.current !== next) {
        focusedKey.current = next;
        setFocusedId(next);
      }
    };
    const afterBlur = () => queueMicrotask(updateFocus);
    register.addEventListener("focusin", updateFocus);
    register.addEventListener("focusout", afterBlur);
    updateFocus();
    return () => {
      mounted = false;
      register.removeEventListener("focusin", updateFocus);
      register.removeEventListener("focusout", afterBlur);
    };
  }, [enabled, register]);
  const rangeExtractor = useMemo(() => {
    // Capture the committed focus to invalidate the virtualizer's cached
    // range, and also read the live focus when a scroll precedes that commit.
    return (range: Parameters<typeof defaultRangeExtractor>[0]) => {
      const indexes = defaultRangeExtractor(range);
      const id = focusedKey.current ?? focusedId;
      if (id === null) return indexes;
      const index = rowIndexById.get(id);
      if (index === undefined) return indexes;
      const first = indexes[0];
      const last = indexes.at(-1);
      if (first === undefined || index < first) indexes.unshift(index);
      else if (last !== undefined && index > last) indexes.push(index);
      return indexes;
    };
  }, [focusedId, rowIndexById]);
  const getItemKey = useCallback(
    (index: number) => windowRows[index]?.id ?? index,
    [windowRows],
  );
  const getScrollElement = useCallback(() => geometry.root, [geometry.root]);
  const getEstimateSize = useCallback(() => estimateSize, [estimateSize]);
  const measureElement = useCallback(
    (
      element: Element,
      entry: ResizeObserverEntry | undefined,
      instance: Virtualizer<HTMLElement, Element>,
    ) => {
      const previous = measuredSizes.current.get(element) ?? estimateSize;
      // Retained registers are hidden behind work pages. Their zero-height
      // observations must not erase real row sizes or the parent's scroll.
      const size = measureVirtualElement(element, entry, instance);
      if (size > 0) {
        measuredSizes.current.set(element, size);
        const index =
          element instanceof HTMLElement
            ? Number(element.dataset.index)
            : Number.NaN;
        const id = currentRows.current[index]?.id;
        if (id) rowHeights.current.set(id, size);
        return size;
      }
      return previous;
    },
    [estimateSize],
  );
  // Overscan covers at least one extra viewport beyond the visible window:
  // a fixed item count leaves the tail of a short list (tall phone cards,
  // a list starting halfway down the screen) unrendered until the person
  // scrolls, even when the whole list is only a screenful of rows.
  const overscan = useMemo(
    () =>
      8 +
      (geometry.root && estimateSize > 0
        ? Math.ceil(geometry.root.clientHeight / estimateSize)
        : 0),
    [geometry.root, estimateSize],
  );
  const virtualizer = useVirtualizer({
    enabled: enabled && geometry.root !== null,
    count: windowRows.length,
    getScrollElement,
    // The list starts from where the page already is: a person can scroll
    // before the rows arrive, and a start at zero would throw them to the top.
    initialOffset: () => geometry.root?.scrollTop ?? 0,
    scrollMargin: geometry.margin,
    estimateSize: getEstimateSize,
    overscan,
    // Leave the scroll event free to finish before rendering the next window.
    useFlushSync: false,
    useAnimationFrameWithResizeObserver: true,
    observeElementRect: observeVisibleElementRect,
    measureElement,
    getItemKey,
    rangeExtractor,
  });
  useLayoutEffect(() => {
    const previous = previousWindow.current;
    previousWindow.current = { rows: windowRows, key: windowKey };
    if (
      !enabled ||
      !geometry.root ||
      previous.key !== windowKey ||
      previous.rows.length === 0 ||
      windowRows.length === 0 ||
      previous.rows[0]?.id === windowRows[0]?.id
    )
      return;
    const dropped = previous.rows.findIndex(
      (row) => row.id === windowRows[0]?.id,
    );
    if (
      dropped > 0 &&
      (windowRows.length === 1 ||
        previous.rows[dropped + 1]?.id === windowRows[1]?.id)
    ) {
      const delta = previous.rows
        .slice(0, dropped)
        .reduce(
          (sum, row) => sum + (rowHeights.current.get(row.id) ?? estimateSize),
          0,
        );
      geometry.root.scrollTop = Math.max(0, geometry.root.scrollTop - delta);
      virtualizer.measure();
      return;
    }
    const prepended = windowRows.findIndex(
      (row) => row.id === previous.rows[0]?.id,
    );
    if (
      prepended > 0 &&
      (previous.rows.length === 1 ||
        windowRows[prepended + 1]?.id === previous.rows[1]?.id)
    ) {
      const delta = windowRows
        .slice(0, prepended)
        .reduce(
          (sum, row) => sum + (rowHeights.current.get(row.id) ?? estimateSize),
          0,
        );
      geometry.root.scrollTop += delta;
      virtualizer.measure();
    }
  }, [
    enabled,
    estimateSize,
    geometry.root,
    virtualizer,
    windowKey,
    windowRows,
  ]);
  // The rows mount one pass after the list has found its scroller.
  const drawn = virtualizer.getVirtualItems().length > 0;
  useLayoutEffect(() => {
    const body = sentinelRef.current;
    if (listName && body)
      rememberRowHeights(
        listName,
        phone,
        body.querySelectorAll(":scope > [data-index]"),
      );
  }, [listName, phone, sentinelRef, windowRows, drawn]);
  return {
    getTotalSize: virtualizer.getTotalSize,
    measureElement: virtualizer.measureElement,
    getVirtualItems: () =>
      virtualizer.getVirtualItems().map((item) => ({
        ...item,
        start: item.start - geometry.margin,
        end: item.end - geometry.margin,
      })),
  };
}

/** Gaps also account for a focused row pinned outside the visible window. */
export function RegisterWindowRows({
  items,
  colSpan,
  renderRow,
}: {
  items: readonly VirtualItem[];
  colSpan: number;
  renderRow: (item: VirtualItem) => ReactNode;
}) {
  return items.map((item, index) => (
    <Fragment key={item.key}>
      <RegisterVirtualSpacer
        height={item.start - (items[index - 1]?.end ?? 0)}
        colSpan={colSpan}
      />
      {renderRow(item)}
    </Fragment>
  ));
}

/**
 * Placeholder row keeping a virtualized table's total height honest while
 * rows mount in a window. It carries no content and must not catch events.
 */
export function RegisterVirtualSpacer({
  height,
  colSpan,
}: {
  height: number;
  colSpan: number;
}) {
  if (height <= 0) return null;
  return (
    <tr
      aria-hidden="true"
      className="register-virtual-spacer"
      style={{ height }}
    >
      <td colSpan={colSpan} />
    </tr>
  );
}

/**
 * The end band as one element for as long as its own inputs stay the same.
 *
 * A register list is memoized, and memo compares every prop by identity, so a
 * freshly built `<RegisterRevealEnd />` in a page body makes the whole list
 * re-render on any page render: a keystroke in the search field included. The
 * band draws nothing and reads three stable inputs, so holding its element
 * keeps the list still while the person types.
 */
export function useRegisterRevealEnd(reveal: {
  shown: number;
  total: number;
  sentinelRef: RefObject<HTMLDivElement | null>;
}) {
  const { shown, total, sentinelRef } = reveal;
  return useMemo(
    () => (
      <RegisterRevealEnd
        shown={shown}
        total={total}
        sentinelRef={sentinelRef}
      />
    ),
    [sentinelRef, shown, total],
  );
}

/**
 * End-of-list anchor for register lists. Revealing is synchronous, so the
 * register states no total here: the heading count pill owns it. The empty box
 * keeps the virtual window's scroll anchor and this list's reveal trigger, and
 * draws nothing.
 */
function RegisterRevealEnd({
  shown,
  total,
  sentinelRef,
}: {
  shown: number;
  total: number;
  sentinelRef: RefObject<HTMLDivElement | null>;
}) {
  return (
    <div
      ref={sentinelRef}
      aria-hidden="true"
      className="register-server-end"
      data-shown={shown}
      data-total={total}
    />
  );
}
