import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  ArrowDownUp,
  ChevronDown,
  ChevronLeft,
  ChevronsUpDown,
  ChevronUp,
  ListFilter,
  Search,
  SearchX,
  X,
} from "lucide-react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import {
  defaultRangeExtractor,
  measureElement as measureVirtualElement,
  observeElementRect,
  useVirtualizer,
  type VirtualItem,
} from "@tanstack/react-virtual";
import type { RegisterSort } from "@kataria-syntex/app-core";

import { CountPill } from "@/ui/components/register-card";
import { IconButton } from "@/ui/components/icon-button";
import { useCloseOnChoiceOpen } from "@/ui/components/choice-page";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import {
  SheetHostContext,
  useSheetChoiceHost,
  useSheetResizeMotion,
} from "@/ui/components/ui/sheet-morph";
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
import { cn } from "@/ui/lib/cn";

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

export function RegisterToolbar<Key extends string>({
  title,
  count,
  total,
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
  compact = viewControl !== undefined,
  children,
}: {
  title: string;
  count?: number;
  total?: number;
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
  viewControl?: ReactNode;
  /** Phone: search and one Filter and sort button, with no title row. */
  compact?: boolean;
  children?: ReactNode;
}) {
  const phone = useFormFactor();
  const [filtersOpen, setFiltersOpen] = useState(false);
  // Criteria keep the controls in place even when nothing matches them.
  const enabled =
    (total !== undefined && total > 0) ||
    filters.length > 0 ||
    search.length > 0;
  const sheet = phone && compact;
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
  const filterLabel = sheet ? "Filter and sort" : "Filters";
  const filterButton = (
    <Button
      variant="outline"
      className="register-filter-button"
      data-active={filters.length > 0 || undefined}
      aria-label={
        filters.length
          ? `${filterLabel}, ${filters.length} active`
          : filterLabel
      }
      aria-haspopup="dialog"
      aria-expanded={filtersOpen}
      onClick={phone ? () => setFiltersOpen(true) : undefined}
    >
      <ListFilter aria-hidden />
      {filterLabel}
      {filters.length > 0 && <CountPill>{filters.length}</CountPill>}
    </Button>
  );
  const filterContent = (
    <div className="register-filter-panel">
      {sheet && viewControl && (
        <div className="register-sheet-view">
          <p className="register-sheet-label">View</p>
          {viewControl}
        </div>
      )}
      {sheet && (
        <RegisterSortField
          value={sortValue}
          items={sortItems}
          onChange={changeSort}
        >
          {sortChoices}
        </RegisterSortField>
      )}
      {children}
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
    </div>
  );
  const countLabel = registerCountLabel(count, total);

  return (
    <div className="register-tools">
      {sheet ? (
        <>
          <h2 className="sr-only">{title}</h2>
          {countLabel !== null && (
            <span
              className="register-result-count sr-only"
              role="status"
              aria-live="polite"
              aria-atomic="true"
            >
              {countLabel} matching records
            </span>
          )}
        </>
      ) : (
        <div className="register-heading-row">
          <div className="register-heading">
            <h2>{title}</h2>
            {countLabel !== null && (
              <span
                className="register-result-count"
                role="status"
                aria-live="polite"
                aria-atomic="true"
              >
                <CountPill>{countLabel}</CountPill>
                <span className="sr-only">matching records</span>
              </span>
            )}
          </div>
          {enabled && phone && viewControl}
        </div>
      )}
      {enabled && (
        <>
          <div className="register-toolbar" data-compact={sheet || undefined}>
            <InputGroup className="register-search" role="search">
              <InputGroupAddon align="inline-start">
                <Search aria-hidden className="size-4" />
              </InputGroupAddon>
              <InputGroupInput
                type="search"
                aria-label={searchLabel}
                placeholder={placeholder}
                value={search}
                onChange={(event) => onSearchChange(event.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
              {search.length > 0 && (
                <InputGroupButton
                  size="icon-sm"
                  shape="circle"
                  aria-label="Clear search"
                  onClick={() => onSearchChange("")}
                >
                  <X className="size-4" aria-hidden />
                </InputGroupButton>
              )}
            </InputGroup>
            {(children || sheet) &&
              (phone ? (
                <>
                  {filterButton}
                  <RegisterFilterSheet
                    open={filtersOpen}
                    onOpenChange={setFiltersOpen}
                    title={
                      filterLabel === "Filters" ? "Filter records" : filterLabel
                    }
                  >
                    {filterContent}
                  </RegisterFilterSheet>
                </>
              ) : (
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
              ))}
            {!sheet && (
              <Select
                value={sortValue}
                items={sortItems}
                onValueChange={changeSort}
                sheetTitle="Sort records"
              >
                <SelectTrigger
                  className="register-sort-picker"
                  aria-label="Sort records"
                  layout={phone ? "field" : "content"}
                >
                  <ArrowDownUp
                    className="size-4 text-muted-foreground"
                    aria-hidden
                  />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  {sortChoices}
                </SelectContent>
              </Select>
            )}
            {!phone && viewControl}
          </div>
          {filters.length > 0 && (
            <div
              className="register-filter-chips"
              role="group"
              aria-label="Active filters"
            >
              {filters.map((filter) => (
                <Button
                  key={filter.key}
                  variant="secondary"
                  size="sm"
                  shape="capsule"
                  className="register-filter-chip"
                  aria-label={`Remove ${filter.label} filter`}
                  onClick={filter.onRemove}
                >
                  <span>{filter.label}</span>
                  <X className="size-3.5" aria-hidden />
                </Button>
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

/** One count in one pill: "8", or "3 of 8" while criteria narrow it. */
export function registerCountLabel(count?: number, total?: number) {
  if (count === undefined) return null;
  const number = (value: number) => value.toLocaleString("en-IN");
  return total === undefined || count === total
    ? number(count)
    : `${number(count)} of ${number(total)}`;
}

/**
 * Phone filter/sort sheet. Uses the soft close button at the top level
 * (not a back chevron) while keeping the shared SheetHostContext so nested
 * Select fields morph cleanly inside the same floating island.
 */
function RegisterFilterSheet({
  open,
  onOpenChange,
  title,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: ReactNode;
}) {
  const { choice, slot, context } = useSheetChoiceHost(open);
  const popup = useSheetResizeMotion(open);
  const closeOnChoice = useCallback(() => onOpenChange(false), [onOpenChange]);
  useCloseOnChoiceOpen(closeOnChoice, open);

  return (
    <Dialog
      open={open}
      onOpenChange={(next, details) => {
        if (!next && details.reason === "escape-key")
          details.event.preventDefault();
        onOpenChange(next);
      }}
    >
      <DialogPortal keepMounted>
        <DialogOverlay
          forceRender
          data-slot="field-action-sheet-overlay"
          className="w-screen"
        />
        <DialogPrimitive.Popup
          ref={popup}
          data-slot="field-action-sheet-content"
          data-choosing={choice ? "true" : undefined}
          className="ui-field-sheet fixed z-50 flex flex-col overflow-hidden border border-border bg-popover text-(length:--text-body) text-popover-foreground shadow-(--shadow-float) outline-none"
        >
          <div
            className={
              choice ? "ui-field-sheet-header" : "register-filter-sheet-header"
            }
          >
            {choice ? (
              <>
                <IconButton
                  type="button"
                  aria-label={`Back to ${title}`}
                  variant="secondary"
                  shape="circle"
                  onClick={choice.close}
                >
                  <ChevronLeft
                    className="size-5.5 -translate-x-px"
                    aria-hidden="true"
                  />
                </IconButton>
                <DialogTitle className="ui-field-sheet-title">
                  {choice.title}
                </DialogTitle>
                {choice.selectedLabel !== undefined && (
                  <p className="ui-field-sheet-selection">
                    Current: {choice.selectedLabel}
                  </p>
                )}
              </>
            ) : (
              <>
                <DialogTitle className="ui-field-sheet-title">
                  {title}
                </DialogTitle>
                <DialogPrimitive.Close
                  render={
                    <IconButton
                      type="button"
                      aria-label="Close"
                      variant="secondary"
                      shape="circle"
                    />
                  }
                >
                  <X aria-hidden="true" />
                </DialogPrimitive.Close>
              </>
            )}
          </div>
          <SheetHostContext.Provider value={context}>
            <div className="ui-field-sheet-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain">
              <div className="ui-field-sheet-primary" hidden={Boolean(choice)}>
                <div className="ui-field-sheet-body">
                  <div className="ring-room">{children}</div>
                </div>
              </div>
              <div
                className="ui-field-sheet-choice"
                hidden={!choice}
                ref={slot}
              />
            </div>
          </SheetHostContext.Provider>
        </DialogPrimitive.Popup>
      </DialogPortal>
    </Dialog>
  );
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

export function RegisterNoMatches({ onClear }: { onClear: () => void }) {
  return (
    <Empty className="m-3 border-0 md:m-4">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SearchX aria-hidden />
        </EmptyMedia>
        <EmptyTitle>No matching records</EmptyTitle>
        <EmptyDescription>
          Try another search or remove a filter to see more records.
        </EmptyDescription>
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
  }: { enabled?: boolean; anchorIsList?: boolean } = {},
) {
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
        return size;
      }
      return previous;
    },
    getItemKey,
    rangeExtractor,
  });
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
            ? "1 record"
            : `Showing all ${number(total)} records`
          : `Showing ${number(shown)} of ${number(total)} records`}
      </p>
    </div>
  );
}
