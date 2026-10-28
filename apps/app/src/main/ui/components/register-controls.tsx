import { useId, useState, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowDownUp,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  ListFilter,
  Search,
  SearchX,
  X,
} from "lucide-react";
import type { RegisterSort } from "@kataria-syntex/app-core";

import { CountPill } from "@/ui/components/register-card";
import { Button } from "@/ui/components/ui/button";
import { FieldActionSheet } from "@/ui/components/ui/action-sheet";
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
  const [open, setOpen] = useState(false);
  const enabled = total !== undefined && total > 0;
  const filterButton = (
    <Button
      variant="outline"
      className="register-filter-button"
      data-active={filters.length > 0 || undefined}
      aria-label={
        filters.length ? `Filters, ${filters.length} active` : "Filters"
      }
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={phone ? () => setOpen(true) : undefined}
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
        <Button onClick={() => setOpen(false)}>Done</Button>
      </div>
    </div>
  );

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
            {children &&
              (phone ? (
                <>
                  {filterButton}
                  <FieldActionSheet
                    open={open}
                    onOpenChange={setOpen}
                    title="Filter records"
                  >
                    {filterContent}
                  </FieldActionSheet>
                </>
              ) : (
                <Popover open={open} onOpenChange={setOpen}>
                  <PopoverTrigger render={filterButton} />
                  <PopoverContent
                    align="end"
                    className="register-filter-popover"
                  >
                    <PopoverTitle>Filter records</PopoverTitle>
                    {filterContent}
                  </PopoverContent>
                </Popover>
              ))}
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
              <Button variant="ghost" size="sm" onClick={onClearAll}>
                Clear all
              </Button>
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

export function useRegisterPagination<T>(
  records: readonly T[],
  viewKey: string,
) {
  const [pageSize, setPageSize] = useState(25);
  const [position, setPosition] = useState({ key: viewKey, page: 1 });
  const pageCount = Math.max(1, Math.ceil(records.length / pageSize));
  const page =
    position.key === viewKey ? Math.min(position.page, pageCount) : 1;
  // Remember the reset so clearing a search cannot revive an older page.
  if (position.key !== viewKey || position.page !== page) {
    setPosition({ key: viewKey, page });
  }
  const start = (page - 1) * pageSize;
  return {
    rows: records.slice(start, start + pageSize),
    total: records.length,
    start: records.length ? start + 1 : 0,
    end: Math.min(start + pageSize, records.length),
    page,
    pageCount,
    pageSize,
    setPage: (next: number) =>
      setPosition({
        key: viewKey,
        page: Math.max(1, Math.min(next, pageCount)),
      }),
    setPageSize: (size: number) => {
      setPageSize(size);
      setPosition({ key: viewKey, page: 1 });
    },
  };
}

export function RegisterPagination({
  pagination,
}: {
  pagination: Omit<ReturnType<typeof useRegisterPagination>, "rows">;
}) {
  const { start, end, total, page, pageCount, pageSize, setPage, setPageSize } =
    pagination;
  const number = (value: number) => value.toLocaleString("en-IN");
  return (
    <div className="register-pagination">
      <p className="register-range">
        {number(start)}–{number(end)} of {number(total)} records
      </p>
      <div className="register-page-controls">
        <Select
          value={String(pageSize)}
          items={[25, 50, 100].map((size) => ({
            value: String(size),
            label: `${size} per page`,
          }))}
          onValueChange={(value) => {
            if (value) setPageSize(Number(value));
          }}
          sheetTitle="Records per page"
        >
          <SelectTrigger
            size="sm"
            layout="field"
            className="register-page-size"
            aria-label="Records per page"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            {[25, 50, 100].map((size) => (
              <SelectItem key={size} value={String(size)}>
                {size} per page
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <nav className="register-page-navigation" aria-label="Register pages">
          <Button
            variant="outline"
            size="icon-sm"
            disabled={page === 1}
            aria-label="Previous page"
            onClick={() => setPage(page - 1)}
          >
            <ChevronLeft aria-hidden />
          </Button>
          <span className="register-page-number">
            {number(page)} / {number(pageCount)}
          </span>
          <Button
            variant="outline"
            size="icon-sm"
            disabled={page === pageCount}
            aria-label="Next page"
            onClick={() => setPage(page + 1)}
          >
            <ChevronRight aria-hidden />
          </Button>
        </nav>
      </div>
    </div>
  );
}
