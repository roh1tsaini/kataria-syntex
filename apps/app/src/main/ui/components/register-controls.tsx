import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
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
import {
  defaultRangeExtractor,
  measureElement as measureVirtualElement,
  observeElementRect,
  useVirtualizer,
  type VirtualItem,
} from "@tanstack/react-virtual";
import type { RegisterSort } from "@kataria-syntex/app-core";

import { CountPill } from "@/ui/components/register-card";
import { CountPillSkeleton } from "@/ui/components/register-chrome";
import { FieldActionSheet } from "@/ui/components/ui/action-sheet";
import { Button } from "@/ui/components/ui/button";
import { Field, FieldLabel } from "@/ui/components/ui/field";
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
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { nearestScrollContainer } from "@/ui/components/work-page";
import { PhonePageSearchAnchor } from "@/ui/components/phone-bottom-search";
import { cn } from "@/ui/lib/cn";
import { getMotionTiming } from "@/ui/lib/motion";

export const REGISTER_PERIOD_OPTIONS = [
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

/**
 * The register heading: title, count pill and one optional scope line. Built
 * once so Home's queue and every register read the same.
 */
export function RegisterHeading({
  id,
  title,
  count,
  total,
  description,
  countLabel = "matching records",
  loading = false,
  trailing,
}: {
  /** Set when the section names itself through aria-labelledby. */
  id?: string;
  title: string;
  count?: number;
  total?: number;
  /** One quiet scope line under the title, for a register that needs it. */
  description?: string;
  /** What the pill counts, read after it by screen readers. */
  countLabel?: string;
  /**
   * True while the counted rows load: holds the count pill's slot with a
   * placeholder of its exact height, so the heading never jumps when the
   * count arrives. Loading wins over any count a caller substitutes (such
   * as a `?? 0` fallback), so a fake zero never paints before the real
   * figure is known.
   */
  loading?: boolean;
  /**
   * A control that belongs on the heading's own line, at its end. Phone puts
   * the compact Filter or Sort button here when the register has no view
   * switch: the search left the toolbar for the shell's bottom bar, so a lone
   * button under the heading would sit in a half-empty row above the list. A
   * register with a view switch keeps the heading clean and shares one toolbar
   * row with it instead.
   */
  trailing?: ReactNode;
}) {
  const label = loading ? null : registerCountLabel(count, total);
  return (
    <div className="register-heading">
      <h2 id={id}>{title}</h2>
      {label !== null ? (
        <span
          className="register-result-count"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          <CountPill>{label}</CountPill>
          <span className="sr-only">{countLabel}</span>
        </span>
      ) : (
        loading && <CountPillSkeleton />
      )}
      {trailing}
      {description && (
        <p className="register-heading-description">{description}</p>
      )}
    </div>
  );
}

export function RegisterToolbar<Key extends string>({
  title,
  description,
  count,
  total,
  loading = false,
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
  children,
}: {
  title: string;
  /** One quiet scope line under the title, for a register that needs it. */
  description?: string;
  count?: number;
  total?: number;
  /**
   * True while the register's own figures load: the toolbar stays mounted in
   * place from the first frame instead of appearing once data arrives.
   * Counts that are still undefined imply the same state on their own.
   */
  loading?: boolean;
  search: string;
  onSearchChange: (value: string) => void;
  searchLabel: string;
  placeholder: string;
  sort: RegisterSort<Key>;
  sortOptions: readonly RegisterSortOption<Key>[];
  onSortChange: (value: RegisterSort<Key>) => void;
  filters: { key: string; label: string; onRemove: () => void }[];
  onClearFilters: () => void;
  onClearAll: () => void;
  /**
   * The List/Board switch. Wide puts it beside sort; phone puts it on the
   * page's own toolbar row beside the compact Filter or Sort button, so the
   * Filter and sort sheet holds only sort and the filter fields.
   */
  viewControl?: ReactNode;
  children?: ReactNode;
}) {
  const phone = useFormFactor();
  const [filtersOpen, setFiltersOpen] = useState(false);
  // A register whose counts have not arrived is still loading, so the toolbar
  // never unmounts for the wait and pops back in when the data lands.
  const pending = loading || (total === undefined && count === undefined);
  // Criteria keep the controls in place even when nothing matches them.
  const enabled =
    pending ||
    (total !== undefined && total > 0) ||
    filters.length > 0 ||
    search.length > 0;
  const sortValue = `${sort.key}:${sort.direction}`;
  const sortItems = sortOptions.map((option) => ({
    value: `${option.sort.key}:${option.sort.direction}`,
    label: option.label,
  }));
  const changeSort = (value: string | null) => {
    const option = sortOptions.find(
      (item) => `${item.sort.key}:${item.sort.direction}` === value,
    );
    if (option) onSortChange(option.sort);
  };
  const sortChoices = sortItems.map((item) => (
    <SelectItem key={item.value} value={item.value}>
      {item.label}
    </SelectItem>
  ));
  // Phone puts one compact button on the page, which opens sort and any filter
  // fields. A register that only sorts names it Sort.
  const hasFilters = Boolean(children);
  const filterName = phone
    ? hasFilters
      ? "Filter and sort"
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
      disabled={pending}
      data-active={filters.length > 0 || undefined}
      aria-label={
        filters.length ? `${filterName}, ${filters.length} active` : filterName
      }
      aria-haspopup="dialog"
      aria-expanded={filtersOpen}
      onClick={phone ? () => setFiltersOpen(true) : undefined}
    >
      {phone && !hasFilters ? (
        <ArrowDownUp aria-hidden />
      ) : (
        <ListFilter aria-hidden />
      )}
      {filterButtonLabel}
      {filters.length > 0 && <CountPill>{filters.length}</CountPill>}
    </Button>
  );
  const filterContent = (
    <div className="register-filter-panel">
      {phone && (
        <RegisterSortField
          value={sortValue}
          items={sortItems}
          onChange={changeSort}
        >
          {sortChoices}
        </RegisterSortField>
      )}
      {children}
      {phone ? (
        children && (
          <Button
            variant="ghost"
            onClick={onClearFilters}
            disabled={!filters.length}
          >
            Clear filters
          </Button>
        )
      ) : (
        <div className="register-filter-footer">
          {children ? (
            <Button
              variant="ghost"
              onClick={onClearFilters}
              disabled={!filters.length}
            >
              Clear filters
            </Button>
          ) : (
            <span />
          )}
          <Button onClick={() => setFiltersOpen(false)}>Done</Button>
        </div>
      )}
    </div>
  );
  return (
    <div className="register-tools">
      {/* Phone search lives in the shell's bottom bar, and this hidden marker
          carries this register's own visibility with it: a background register
          or a work page on top never claims the circle. */}
      <PhonePageSearchAnchor
        enabled={enabled}
        value={search}
        onChange={onSearchChange}
        label={searchLabel}
        placeholder={placeholder}
        disabled={pending}
      />
      <RegisterHeading
        title={title}
        count={count}
        total={total}
        description={description}
        loading={pending}
        /* Phone pairs the compact Filter or Sort button with the heading when
           the register has no view switch, so no half-empty toolbar row sits
           above the list. A register with one shares the row below instead. */
        trailing={phone && !viewControl && enabled ? filterButton : undefined}
      />
      {enabled && (
        <>
          {phone ? (
            <>
              {/* A register with a view switch gives its first phone control a
                  row of its own under the heading: the switch at the start
                  edge and the Filter or Sort button at the end. */}
              {viewControl && (
                <div
                  className="register-toolbar"
                  data-loading={pending || undefined}
                  aria-busy={pending || undefined}
                >
                  {viewControl}
                  {filterButton}
                </div>
              )}
              <FieldActionSheet
                open={filtersOpen}
                onOpenChange={setFiltersOpen}
                title={filterName}
              >
                {filterContent}
              </FieldActionSheet>
            </>
          ) : (
            <div
              className="register-toolbar"
              data-loading={pending || undefined}
              aria-busy={pending || undefined}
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
                  disabled={pending}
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
              {children && (
                <Popover open={filtersOpen} onOpenChange={setFiltersOpen}>
                  <PopoverTrigger render={filterButton} />
                  <PopoverContent
                    align="end"
                    collisionPadding={12}
                    className="register-filter-popover"
                  >
                    <PopoverTitle>Filter records</PopoverTitle>
                    {filterContent}
                  </PopoverContent>
                </Popover>
              )}
              <Select
                value={sortValue}
                items={sortItems}
                onValueChange={changeSort}
                sheetTitle="Sort records"
                disabled={pending}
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
                <SelectContent alignItemWithTrigger={false}>
                  {sortChoices}
                </SelectContent>
              </Select>
              {viewControl}
            </div>
          )}
          {filters.length > 0 && (
            <div
              className="register-filter-chips"
              role="group"
              aria-label="Active filters"
            >
              {filters.map((filter) => (
                <RegisterFilterChip
                  key={filter.key}
                  label={filter.label}
                  onRemove={filter.onRemove}
                />
              ))}
              {count !== 0 && (
                <Button variant="ghost" size="sm" onClick={onClearAll}>
                  Clear all
                </Button>
              )}
            </div>
          )}
        </>
      )}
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
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  if (reduced?.matches) return;
  const { duration, easing } = getMotionTiming("exit");
  if (duration === 0) return;
  // The chip's enter animation owns the same properties; drop it so the exit
  // is the one on screen.
  for (const running of element.getAnimations()) running.cancel();
  try {
    await element.animate(
      [
        { opacity: 1, transform: "none" },
        { opacity: 0, transform: "scale(0.95)" },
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
  label,
  onRemove,
}: {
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
      onRemove();
    })();
  };
  return (
    <Button
      variant="secondary"
      size="sm"
      shape="capsule"
      className="register-filter-chip"
      aria-label={`Remove ${label} filter`}
      onClick={handleRemove}
    >
      <span>{label}</span>
      <X aria-hidden />
    </Button>
  );
}

/** One count in one pill: "8", or "3 of 8" while criteria narrow it. */
function registerCountLabel(count?: number, total?: number) {
  if (count === undefined) return null;
  const number = (value: number) => value.toLocaleString("en-IN");
  return total === undefined || count === total
    ? number(count)
    : `${number(count)} of ${number(total)}`;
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
      className="sort-icon size-3.5"
      data-idle={active ? undefined : ""}
      aria-hidden
    />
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
        title={`${active ? `Sorted ${sort.direction === "asc" ? "ascending" : "descending"}. ` : ""}Sort ${direction === "asc" ? "ascending" : "descending"}`}
        onClick={() => onSortChange({ key: column, direction })}
      >
        {numeric && sortIcon}
        {children}
        {!numeric && sortIcon}
      </button>
    </th>
  );
}

const NO_MATCH_FILTERED =
  "Try another search or remove a filter to see more records.";

/** Zero-match wording for a register that has search but no filter fields. */
export const REGISTER_NO_MATCH_SEARCH =
  "Try a different search to see more records.";

/** One zero-match state for every register. The description names only the
 * criteria the register has, so a register without filters never tells someone
 * to remove a filter. */
export function RegisterNoMatches({
  onClear,
  description = NO_MATCH_FILTERED,
}: {
  onClear: () => void;
  description?: string;
}) {
  return (
    <Empty className="m-3 border-0 md:m-4">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SearchX aria-hidden />
        </EmptyMedia>
        <EmptyTitle>No matching records</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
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
  presentation: "table" | "cards" | "board",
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
          const list = node
            .closest(".ui-register")
            ?.querySelector(".register-virtual-list, tbody");
          if (
            node.getClientRects().length &&
            (list?.getBoundingClientRect().height ?? 0) > 0 &&
            entries.some((entry) => entry.isIntersecting)
          ) {
            setState((current) => {
              const currentShown =
                current.key === viewKey ? current.shown : step;
              return {
                key: viewKey,
                shown: Math.min(currentShown + step, records.length),
              };
            });
          }
        },
        // Reveal the next batch before the end of the list reaches the edge.
        { root, rootMargin: "0px 0px 600px 0px" },
      );
      // A criteria change first updates the virtual window. Observe its
      // settled geometry rather than the briefly collapsed retained list.
      frame = requestAnimationFrame(() => {
        frame = null;
        observer?.observe(node);
      });
    };
    const stop = () => {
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
  }, [allShown, viewKey, presentation, shown, records.length, step]);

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
  }: { enabled?: boolean; anchorIsList?: boolean; windowKey?: string } = {},
) {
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
    register: Element;
    list: HTMLElement;
    root: HTMLElement;
    observer: ResizeObserver;
  } | null>(null);
  const currentRows = useRef(rows);
  currentRows.current = rows;
  const rowIndexById = useMemo(
    () => new Map(enabled ? rows.map((row, index) => [row.id, index]) : []),
    [enabled, rows],
  );
  // Re-resolve without depending on the ref's identity: the sentinel mounts
  // with the list, which is often after the page's first render. Measure before
  // paint so the first virtual window never flashes an empty table or card list.
  useLayoutEffect(() => {
    const observed = observedRef.current;
    const anchor = enabled ? sentinelRef.current : null;
    const register = anchorIsList
      ? anchor?.parentElement
      : anchor?.closest(".ui-register");
    const list = anchorIsList
      ? anchor
      : register?.querySelector<HTMLElement>(".register-virtual-list, tbody");
    const root = nearestScrollContainer(anchor);
    if (
      observed &&
      observed.register === register &&
      observed.list === list &&
      observed.root === root
    )
      return;
    observed?.observer.disconnect();
    observedRef.current = null;
    if (!root || !list || !register) {
      if (geometry.root) updateGeometry(null, null, 0);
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
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    observer.observe(register);
    // The page scrolls the list, so content above it (summary, notices,
    // toolbar) moves it too. Each ancestor up to the page resizes then.
    for (
      let parent = register.parentElement;
      parent && parent !== root;
      parent = parent.parentElement
    )
      observer.observe(parent);
    const heading = register.querySelector("thead");
    if (heading) observer.observe(heading);
    observedRef.current = { register, list, root, observer };
  });
  useEffect(
    () => () => {
      observedRef.current?.observer.disconnect();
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
  const getItemKey = useCallback((index: number) => rows[index].id, [rows]);
  const virtualizer = useVirtualizer({
    enabled: enabled && geometry.root !== null,
    count: rows.length,
    getScrollElement: () => geometry.root,
    scrollMargin: geometry.margin,
    estimateSize: () => estimateSize,
    overscan: 8,
    // Leave the scroll event free to finish before rendering the next window.
    useFlushSync: false,
    useAnimationFrameWithResizeObserver: true,
    observeElementRect: (instance, onRect) =>
      observeElementRect(instance, (rect) => {
        // A work page hides its register. A zero-sized hidden scroller must
        // not empty the visible window when the register is revealed again.
        if (rect.width > 0 && rect.height > 0) onRect(rect);
      }),
    measureElement: (element, entry, instance) => {
      const previous = measuredSizes.current.get(element) ?? estimateSize;
      // Retained registers are hidden behind work pages. Their zero-height
      // observations must not erase real row sizes or the parent's scroll.
      const size = measureVirtualElement(element, entry, instance);
      if (size > 0) {
        measuredSizes.current.set(element, size);
        const index = Number((element as HTMLElement).dataset.index);
        const id = currentRows.current[index]?.id;
        if (id) rowHeights.current.set(id, size);
        return size;
      }
      return previous;
    },
    getItemKey,
    rangeExtractor,
  });
  useLayoutEffect(() => {
    const previous = previousWindow.current;
    previousWindow.current = { rows, key: windowKey };
    if (
      !enabled ||
      !geometry.root ||
      previous.key !== windowKey ||
      previous.rows.length === 0 ||
      rows.length === 0 ||
      previous.rows[0]?.id === rows[0]?.id
    )
      return;
    const dropped = previous.rows.findIndex((row) => row.id === rows[0]?.id);
    if (
      dropped > 0 &&
      (rows.length === 1 || previous.rows[dropped + 1]?.id === rows[1]?.id)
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
    const prepended = rows.findIndex((row) => row.id === previous.rows[0]?.id);
    if (
      prepended > 0 &&
      (previous.rows.length === 1 ||
        rows[prepended + 1]?.id === previous.rows[1]?.id)
    ) {
      const delta = rows
        .slice(0, prepended)
        .reduce(
          (sum, row) => sum + (rowHeights.current.get(row.id) ?? estimateSize),
          0,
        );
      geometry.root.scrollTop += delta;
      virtualizer.measure();
    }
  }, [enabled, estimateSize, geometry.root, rows, virtualizer, windowKey]);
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

/** Quiet end-of-list marker for register lists; revealing is synchronous, so
 * there is no spinner, only the accurate shown/matching counts. */
export function RegisterRevealEnd({
  shown,
  total,
  allShown,
  sentinelRef,
}: {
  shown: number;
  total: number;
  allShown: boolean;
  sentinelRef: RefObject<HTMLDivElement | null>;
}) {
  const number = (value: number) => value.toLocaleString("en-IN");
  return (
    <div className="register-reveal-end">
      <div ref={sentinelRef} aria-hidden="true" />
      <p role="status" aria-atomic="true" aria-live="polite">
        {allShown
          ? total === 1
            ? "Showing 1 record"
            : `Showing all ${number(total)} records`
          : `Showing ${number(shown)} of ${number(total)} records`}
      </p>
    </div>
  );
}
