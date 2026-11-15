import {
  Fragment,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  ArrowDown,
  ArrowDownUp,
  ArrowUp,
  ListFilter,
  Search,
  SearchX,
  X,
} from "lucide-react";
import {
  defaultRangeExtractor,
  measureElement as measureVirtualElement,
  useVirtualizer,
  type VirtualItem,
} from "@tanstack/react-virtual";
import type { RegisterSort } from "@kataria-syntex/app-core";

import { CountPill } from "@/ui/components/register-card";
import { Button } from "@/ui/components/ui/button";
import { useChoiceBinding, useChoiceBody } from "@/ui/components/choice-page";
import { Field, FieldLabel } from "@/ui/components/ui/field";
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
  presentation,
}: {
  label: string;
  value: Value;
  options: readonly { value: Value; label: string }[];
  onChange: (value: Value) => void;
  presentation?: "auto" | "popup";
}) {
  const id = useId();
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
        presentation={presentation}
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
  children?: ReactNode;
}) {
  const phone = useFormFactor();
  const filterOwner = useRef({}).current;
  const filterPage = useChoiceBinding(filterOwner);
  const enabled = total !== undefined && total > 0;
  const filterButton = (
    <Button
      variant="outline"
      className="register-filter-button"
      data-active={filters.length > 0 || undefined}
      aria-label={
        filters.length ? `Filters, ${filters.length} active` : "Filters"
      }
      aria-expanded={filterPage.isOpen}
      onClick={(event) =>
        filterPage.openChoice({
          kind: "content",
          id: "register-filters",
          owner: filterOwner,
          title: "Filter records",
          trigger: event.currentTarget,
          body: filterBody,
        })
      }
    >
      <ListFilter aria-hidden />
      Filters
      {filters.length > 0 && <CountPill>{filters.length}</CountPill>}
    </Button>
  );
  const filterContent = (
    <div className="register-filter-panel">
      {children}
      <div className="register-filter-footer">
        <Button
          variant="ghost"
          onClick={onClearFilters}
          disabled={!filters.length}
        >
          Clear filters
        </Button>
      </div>
    </div>
  );
  const filterBody = useChoiceBody(filterContent);

  return (
    <div className="register-tools">
      <div className="register-heading">
        <h2>{title}</h2>
        {count !== undefined && (
          <span
            className="register-result-count"
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            <CountPill>{count.toLocaleString("en-IN")}</CountPill>
            {count !== total && (
              <span>of {total?.toLocaleString("en-IN")}</span>
            )}
            <span className="sr-only">matching records</span>
          </span>
        )}
      </div>
      {enabled && (
        <>
          <div className="register-toolbar">
            <InputGroup className="register-search" role="search">
              <InputGroupAddon align="inline-start">
                <Search aria-hidden className="size-4" />
              </InputGroupAddon>
              <InputGroupInput
                type="search"
                aria-label={searchLabel}
                placeholder={phone ? "Search records…" : placeholder}
                value={search}
                onChange={(event) => onSearchChange(event.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
              {search.length > 0 && (
                <InputGroupButton
                  size="icon-sm"
                  aria-label="Clear search"
                  onClick={() => onSearchChange("")}
                >
                  <X className="size-4" aria-hidden />
                </InputGroupButton>
              )}
            </InputGroup>
            {children && filterButton}
            <Select
              value={`${sort.key}:${sort.direction}`}
              items={sortOptions.map((option) => ({
                value: `${option.sort.key}:${option.sort.direction}`,
                label: option.label,
              }))}
              onValueChange={(value) => {
                const option = sortOptions.find(
                  (item) => `${item.sort.key}:${item.sort.direction}` === value,
                );
                if (option) onSortChange(option.sort);
              }}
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
                {sortOptions.map((option) => (
                  <SelectItem
                    key={`${option.sort.key}:${option.sort.direction}`}
                    value={`${option.sort.key}:${option.sort.direction}`}
                  >
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {filters.length > 0 && (
            <div className="register-filter-chips" aria-label="Active filters">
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
      ? ArrowUp
      : ArrowDown
    : ArrowDownUp;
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
        {children}
        <Icon className="size-3.5" aria-hidden />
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
  step = REVEAL_STEP,
) {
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
  }, [allShown, viewKey, records.length, step]);

  return {
    rows: records.slice(0, shown),
    shown,
    total: records.length,
    allShown,
    sentinelRef,
  };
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
) {
  const [geometry, setGeometry] = useState<{
    root: HTMLElement | null;
    margin: number;
  }>({ root: null, margin: 0 });
  const focusedKey = useRef<string | null>(null);
  const [, refreshFocus] = useState(0);
  const measuredSizes = useRef(new WeakMap<Element, number>());
  const currentRows = useRef(rows);
  currentRows.current = rows;
  // Re-resolve without depending on the ref's identity: the sentinel mounts
  // with the list, which is often after the page's first render.
  useEffect(() => {
    const register = sentinelRef.current?.closest(".ui-register");
    const list = register?.querySelector<HTMLElement>(
      ".register-virtual-list, tbody",
    );
    const root = nearestScrollContainer(sentinelRef.current);
    if (!root || !list || !register) return;
    const measure = () => {
      if (!list.getClientRects().length) return;
      const margin =
        list.getBoundingClientRect().top -
        root.getBoundingClientRect().top +
        root.scrollTop;
      setGeometry((current) =>
        current.root === root && Math.abs(current.margin - margin) < 0.5
          ? current
          : { root, margin },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    observer.observe(register);
    return () => observer.disconnect();
  });
  useEffect(() => {
    const register = sentinelRef.current?.closest(".ui-register");
    if (!register) return;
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
        refreshFocus((value) => value + 1);
      }
    };
    const afterBlur = () => queueMicrotask(updateFocus);
    register.addEventListener("focusin", updateFocus);
    register.addEventListener("focusout", afterBlur);
    return () => {
      mounted = false;
      register.removeEventListener("focusin", updateFocus);
      register.removeEventListener("focusout", afterBlur);
    };
  }, [geometry.root, sentinelRef]);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => geometry.root,
    scrollMargin: geometry.margin,
    estimateSize: () => estimateSize,
    overscan: 8,
    useAnimationFrameWithResizeObserver: true,
    measureElement: (element, entry, instance) => {
      const previous = measuredSizes.current.get(element) ?? estimateSize;
      // Retained registers are hidden behind work pages. Their zero-height
      // observations must not erase real row sizes or the parent's scroll.
      if (!element.getClientRects().length) return previous;
      const size = measureVirtualElement(element, entry, instance);
      if (size > 0) {
        measuredSizes.current.set(element, size);
        return size;
      }
      return previous;
    },
    getItemKey: (index) => rows[index].id,
    rangeExtractor: (range) => {
      const indexes = defaultRangeExtractor(range);
      // Scroll observers may run before React commits the focus update.
      // Read the live identity so the focused control never gets recycled.
      const focusedIndex =
        focusedKey.current === null
          ? -1
          : currentRows.current.findIndex(
              (row) => row.id === focusedKey.current,
            );
      if (focusedIndex >= 0 && !indexes.includes(focusedIndex))
        indexes.push(focusedIndex);
      return indexes.sort((a, b) => a - b);
    },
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
            ? "Showing the only record"
            : `Showing all ${number(total)} records`
          : `Showing ${number(shown)} of ${number(total)} records`}
      </p>
    </div>
  );
}
