import { useCallback, useEffect, useMemo, useState } from "react";

import { Link } from "react-router-dom";
import { RotateCcw, Trash2 } from "lucide-react";
import { fmtDay, fmtRelative, type RecycleItem } from "@kataria-syntex/shared";
import {
  friendlyError,
  toastError,
  toastSuccess,
  selectRecycleItems,
  type RecycleFilters,
  type RecycleSortKey,
  type RegisterSort,
} from "@kataria-syntex/app-core";

import { listRecycleBin, restoreRecycleItem } from "@/lib/business-api";
import { Skeleton } from "@/ui/components/motion";
import { LeadTile } from "@/ui/components/lead-tile";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { ScreenNotice } from "@/ui/components/screen-notice";
import {
  RegisterCard,
  RegisterTable,
  RegisterToolbarSkeleton,
} from "@/ui/components/register-card";
import {
  REGISTER_PERIOD_OPTIONS,
  RegisterFilterField,
  RegisterNoMatches,
  RegisterPagination,
  RegisterToolbar,
  SortableHeading,
  useRegisterPagination,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
import { LoadingButton } from "@/ui/components/loading-button";
import { buttonVariants } from "@/ui/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";

const EMPTY_FILTERS: RecycleFilters = { period: "all", deadline: "all" };
const DEFAULT_SORT: RegisterSort<RecycleSortKey> = {
  key: "deletedAt",
  direction: "desc",
};
const SORT_OPTIONS: RegisterSortOption<RecycleSortKey>[] = [
  { label: "Newest deleted first", sort: DEFAULT_SORT },
  {
    label: "Oldest deleted first",
    sort: { key: "deletedAt", direction: "asc" },
  },
  { label: "Record: A to Z", sort: { key: "title", direction: "asc" } },
  { label: "Record: Z to A", sort: { key: "title", direction: "desc" } },
  { label: "Expiring soonest", sort: { key: "purgeAt", direction: "asc" } },
  { label: "Expiring latest", sort: { key: "purgeAt", direction: "desc" } },
];
const DEADLINE_OPTIONS = [
  { value: "all", label: "Any deadline" },
  { value: "week", label: "Within 7 days" },
] as const;

/**
 * Deleted records stay here for 30 days (spec.md "History and recycle bin").
 * Restore is the only action — nothing is purged by hand; the purge runs
 * inside the list call itself, so this page never needs a timer.
 */
export function RecycleBinPage() {
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [sort, setSort] = useState(DEFAULT_SORT);
  const [items, setItems] = useState<RecycleItem[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const load = useCallback(async () => {
    try {
      const res = await listRecycleBin();
      setItems(res.items);
      setLoadError(null);
    } catch (err) {
      setLoadError(friendlyError(err, "Could not load the recycle bin."));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, reloadTick]);

  const retry = async () => {
    setRetrying(true);
    try {
      await load();
    } finally {
      setRetrying(false);
    }
  };

  const onRestore = async (item: RecycleItem) => {
    setRestoringId(item.id);
    try {
      await restoreRecycleItem(item.id);
      toastSuccess("Restored.");
      setReloadTick((t) => t + 1);
    } catch (err) {
      toastError("Could not restore", friendlyError(err));
    } finally {
      setRestoringId(null);
    }
  };

  const filteredItems = useMemo(
    () => selectRecycleItems(items ?? [], search, filters, sort),
    [items, search, filters, sort],
  );
  const pagination = useRegisterPagination(
    filteredItems,
    JSON.stringify([search, filters, sort]),
  );
  const activeFilters = [
    ...(filters.period !== "all"
      ? [
          {
            key: "period",
            label: `Deleted: ${REGISTER_PERIOD_OPTIONS.find((option) => option.value === filters.period)?.label}`,
            onRemove: () =>
              setFilters((current) => ({ ...current, period: "all" })),
          },
        ]
      : []),
    ...(filters.deadline !== "all"
      ? [
          {
            key: "deadline",
            label: "Restore deadline: Within 7 days",
            onRemove: () =>
              setFilters((current) => ({ ...current, deadline: "all" })),
          },
        ]
      : []),
  ];
  const clearAll = () => {
    setSearch("");
    setFilters(EMPTY_FILTERS);
  };

  return (
    <PageLayout>
      <PageHeader
        title="Recycle bin"
        description="Recover deleted records from any company."
      />

      <ScreenNotice>
        Records stay here for 30 days. Restoring returns the entry and its stock
        to the original company.
      </ScreenNotice>

      {loadError && (
        <ScreenNotice
          tone="error"
          action={
            <LoadingButton
              variant="outline"
              size="sm"
              onClick={() => void retry()}
              loading={retrying}
            >
              Try again
            </LoadingButton>
          }
        >
          {loadError}
        </ScreenNotice>
      )}

      {!(loadError && items === null) && (
        <RegisterCard>
          {items === null ? (
            <>
              <RegisterToolbarSkeleton />
              <BinSkeleton />
            </>
          ) : (
            <>
              <RegisterToolbar
                title="Deleted records"
                count={filteredItems.length}
                total={items.length}
                search={search}
                onSearchChange={setSearch}
                searchLabel="Search deleted records"
                placeholder="Search record, company or lot…"
                sort={sort}
                sortOptions={SORT_OPTIONS}
                onSortChange={setSort}
                filters={activeFilters}
                onClearFilters={() => setFilters(EMPTY_FILTERS)}
                onClearAll={clearAll}
              >
                <RegisterFilterField
                  label="Deleted date"
                  value={filters.period}
                  options={REGISTER_PERIOD_OPTIONS}
                  onChange={(period) =>
                    setFilters((current) => ({ ...current, period }))
                  }
                />
                <RegisterFilterField
                  label="Restore deadline"
                  value={filters.deadline}
                  options={DEADLINE_OPTIONS}
                  onChange={(deadline) =>
                    setFilters((current) => ({ ...current, deadline }))
                  }
                />
              </RegisterToolbar>

              {items.length === 0 ? (
                <Empty className="m-3 border-0 md:m-4">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <Trash2 aria-hidden />
                    </EmptyMedia>
                    <EmptyTitle>Nothing in the bin</EmptyTitle>
                    <EmptyDescription className="text-sm">
                      No deleted records to restore. You can return to the raw
                      material register.
                    </EmptyDescription>
                  </EmptyHeader>
                  <EmptyContent>
                    <Link
                      to="/raw-material"
                      className={buttonVariants({ variant: "outline" })}
                    >
                      Open raw material
                    </Link>
                  </EmptyContent>
                </Empty>
              ) : filteredItems.length === 0 ? (
                <RegisterNoMatches onClear={clearAll} />
              ) : (
                <>
                  <RegisterTable label="Deleted records">
                    <table className="data-table">
                      <caption className="sr-only">Deleted records</caption>
                      <thead>
                        <tr>
                          <SortableHeading
                            column="title"
                            sort={sort}
                            onSortChange={setSort}
                          >
                            Record
                          </SortableHeading>
                          <SortableHeading
                            column="deletedAt"
                            sort={sort}
                            onSortChange={setSort}
                            className="w-36"
                          >
                            Deleted
                          </SortableHeading>
                          <SortableHeading
                            column="purgeAt"
                            sort={sort}
                            onSortChange={setSort}
                            className="w-40"
                          >
                            Restore until
                          </SortableHeading>
                          <th
                            scope="col"
                            className="register-col-actions text-right"
                          >
                            Actions
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {pagination.rows.map((item) => (
                          <tr key={item.id} className="group/deleted-record">
                            <td className="w-full max-w-0 px-4 py-3">
                              <p className="record-owner-name text-sm font-medium text-foreground">
                                {item.title}
                              </p>
                              <p className="record-owner-name mt-0.5 text-xs text-muted-foreground">
                                {item.description}
                              </p>
                            </td>
                            <td className="px-4 py-3 text-sm whitespace-nowrap text-muted-foreground">
                              {fmtRelative(item.deletedAt, {
                                freshLabel: "just now",
                              })}
                            </td>
                            <td className="px-4 py-3 text-sm whitespace-nowrap tabular-nums text-muted-foreground">
                              {fmtDay(item.purgeAt)}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <LoadingButton
                                variant="outline"
                                size="sm"
                                disabled={restoringId !== null}
                                loading={restoringId === item.id}
                                aria-label={`Restore ${item.title}`}
                                onClick={() => void onRestore(item)}
                              >
                                Restore
                              </LoadingButton>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </RegisterTable>

                  <ul className="receipt-cards">
                    {pagination.rows.map((item) => (
                      <li key={item.id} className="receipt-card">
                        <div className="flex items-start gap-3">
                          <LeadTile ariaHidden>
                            <Trash2 aria-hidden />
                          </LeadTile>
                          <div className="min-w-0 flex-1">
                            <p className="receipt-title">{item.title}</p>
                            <p className="mt-0.5 text-xs text-muted-foreground">
                              {item.description}
                            </p>
                            <p className="mt-1 text-xs tabular-nums text-muted-foreground">
                              Deleted{" "}
                              {fmtRelative(item.deletedAt, {
                                freshLabel: "just now",
                              })}{" "}
                            </p>
                          </div>
                        </div>
                        <div className="receipt-footer">
                          <span className="text-xs text-muted-foreground">
                            Restore until {fmtDay(item.purgeAt)}
                          </span>
                          <LoadingButton
                            variant="outline"
                            size="sm"
                            disabled={restoringId !== null}
                            loading={restoringId === item.id}
                            aria-label={`Restore ${item.title}`}
                            onClick={() => void onRestore(item)}
                          >
                            <RotateCcw className="size-4" aria-hidden />
                            Restore
                          </LoadingButton>
                        </div>
                      </li>
                    ))}
                  </ul>

                  <RegisterPagination pagination={pagination} />
                </>
              )}
            </>
          )}
        </RegisterCard>
      )}
    </PageLayout>
  );
}

function BinSkeleton() {
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">Loading deleted records</span>
      <div aria-hidden className="divide-y divide-border">
        {Array.from({ length: 3 }, (_, index) => (
          <div key={index} className="flex items-center gap-3 px-4 py-4">
            <Skeleton className="size-10 shrink-0 rounded-lg" />
            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton className="h-4 w-44 max-w-full" />
              <Skeleton className="h-3 w-56 max-w-full" />
              <Skeleton className="h-3 w-40 max-w-full" />
            </div>
            <Skeleton className="hidden h-8 w-20 shrink-0 md:block" />
          </div>
        ))}
      </div>
    </div>
  );
}
