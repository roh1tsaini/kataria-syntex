import {
  memo,
  useCallback,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { Link } from "react-router-dom";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Building2, Info, RotateCcw, Trash } from "lucide-react";
import {
  canDelete,
  isManager,
  type AccessArea,
  type AccessHolder,
} from "@kataria-syntex/shared/access";
import { fmtDay, fmtRelative } from "@kataria-syntex/shared/format";
import type { RecycleBinCriteria } from "@kataria-syntex/shared/recycle-bin";
import type { RecycleItem } from "@kataria-syntex/shared/business";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import {
  registerPeriodActive,
  registerPeriodBounds,
  type RecycleFilters,
  type RecycleSortKey,
  type RegisterSort,
} from "@kataria-syntex/app-core/registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastError, toastSuccess } from "@kataria-syntex/app-core/toast";

import { invalidateOperations } from "@/lib/operation-queries";
import { useMasters } from "@/store/masters";
import { appQueryClient, keepRowsWhen, registerAccountKey } from "@/lib/query";
import { restoreRecycleItem } from "@/lib/business-api";
import { recycleBinKeys, recycleBinPageQuery } from "@/lib/recycle-bin-queries";
import {
  RegisterColumns,
  RegisterRowsSkeleton,
  registerTableStyle,
} from "@/ui/components/register-loading";
import { DELETED_NOUN } from "@/ui/lib/register-nouns";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { ScreenNotice } from "@/ui/components/screen-notice";
import {
  RegisterActions,
  RegisterCard,
  RegisterCardActions,
  RegisterCardFacts,
  RegisterCardHeader,
  RegisterTable,
  type RegisterAction,
} from "@/ui/components/register-card";
import {
  RegisterFilterField,
  RegisterPeriodFilterField,
  registerPeriodLabel,
  RegisterNoMatches,
  RegisterToolbar,
  RegisterVirtualSpacer,
  RegisterWindowRows,
  SortableHeading,
  TABLE_ROW_ESTIMATE,
  useRegisterWindow,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
import {
  RegisterServerEnd,
  RegisterServerStart,
} from "@/ui/components/register-server-end";
import { useRestartState } from "@/ui/hooks/use-restart-state";
import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useIsManager } from "@/ui/hooks/use-access";
import { useRowFocusRecovery } from "@/ui/hooks/use-row-focus-recovery";
import { LoadingButton } from "@/ui/components/loading-button";
import { Button } from "@/ui/components/ui/button";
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
const entityLabels: Record<RecycleItem["entity"], string> = {
  order: "Order",
  challan: "Challan",
  job_work: "Job work",
  color_recipe: "Color recipe",
  company: "Company",
  party: "Party",
  quality: "Denier",
  color: "Color",
  tare_item: "Tare item",
};
/** Restoring needs the delete access of the record's area; firms are for
 *  managers only. */
const ENTITY_AREA: Record<RecycleItem["entity"], AccessArea | "firms"> = {
  order: "orders",
  challan: "challans",
  job_work: "job_work",
  color_recipe: "color_recipes",
  company: "firms",
  party: "masters",
  quality: "masters",
  color: "masters",
  tare_item: "masters",
};
function mayRestore(
  user: AccessHolder | null,
  entity: RecycleItem["entity"],
): boolean {
  if (!user) return false;
  const area = ENTITY_AREA[entity];
  return area === "firms" ? isManager(user) : canDelete(user, area);
}
/** Masters and color recipes are shared across firms, so they carry no firm. */
const SHARED_ENTITIES: ReadonlySet<RecycleItem["entity"]> = new Set([
  "color_recipe",
  "company",
  "party",
  "quality",
  "color",
  "tare_item",
]);
const MASTER_ENTITIES: ReadonlySet<RecycleItem["entity"]> = new Set([
  "company",
  "party",
  "quality",
  "color",
  "tare_item",
]);
function firmName(item: RecycleItem) {
  return SHARED_ENTITIES.has(item.entity) ? null : item.companyName;
}
function rowMeta(item: RecycleItem) {
  const firm = firmName(item);
  return firm
    ? `${entityLabels[item.entity]} · ${firm} · ${item.description}`
    : `${entityLabels[item.entity]} · ${item.description}`;
}

/**
 * The phone card's facts line reads as one sentence, so a relative word keeps
 * its lowercase after "Deleted" ("Deleted yesterday") while a date is
 * unchanged ("Deleted 19/11/2026").
 */
function deletedFact(label: string) {
  return `Deleted ${label.charAt(0).toLowerCase()}${label.slice(1)}`;
}

const SORT_OPTIONS: RegisterSortOption<RecycleSortKey>[] = [
  { label: "Date: newest first", sort: DEFAULT_SORT },
  {
    label: "Date: oldest first",
    sort: { key: "deletedAt", direction: "asc" },
  },
  { label: "Record: A to Z", sort: { key: "title", direction: "asc" } },
  { label: "Record: Z to A", sort: { key: "title", direction: "desc" } },
  {
    label: "Listed until: soonest first",
    sort: { key: "purgeAt", direction: "asc" },
  },
  {
    label: "Listed until: furthest first",
    sort: { key: "purgeAt", direction: "desc" },
  },
];
const DEADLINE_OPTIONS = [
  { value: "all", label: "Any date" },
  { value: "week", label: "Within 7 days" },
] as const;

const RecycleRegisterRow = memo(function RecycleRegisterRow({
  item,
  index,
  isLast = false,
  start,
  measure,
  restoreBusy,
  restorable,
  deletedLabel,
  onRestore,
}: {
  item: RecycleItem;
  index: number;
  isLast?: boolean;
  start?: number;
  measure: (element: HTMLElement | null) => void;
  /** Whether any restore is in flight, so a second tap never double-fires. */
  restoreBusy: boolean;
  restorable: boolean;
  deletedLabel: string;
  onRestore: (item: RecycleItem) => Promise<void>;
}) {
  const actions: RegisterAction[] = restorable
    ? [
        {
          label: "Restore",
          name: `Restore ${item.title}`,
          icon: RotateCcw,
          onSelect: () => {
            if (restoreBusy) return;
            void onRestore(item);
          },
        },
      ]
    : [];
  const purgeAt = item.purgeAt;
  if (start !== undefined) {
    return (
      <li
        data-index={index}
        data-last={isLast ? "" : undefined}
        ref={measure}
        className="receipt-card"
        style={{
          transform: `translateY(${start}px)`,
        }}
      >
        <RegisterCardHeader>
          <p className="receipt-title">{item.title}</p>
        </RegisterCardHeader>
        <RegisterCardFacts
          facts={[
            // The timestamp leads the facts line: it is what the bin is read
            // for, and the two-line clamp then never cuts it.
            deletedFact(deletedLabel),
            entityLabels[item.entity],
            firmName(item),
            item.description,
          ]}
        />
        <RegisterCardActions
          status={
            // Wraps under enlarged text instead of pushing the row action
            // out of the footer.
            <span className="tabular-nums text-(length:--text-meta) text-muted-foreground">
              {`Listed until ${fmtDay(purgeAt)}`}
            </span>
          }
        >
          <RegisterActions record={item.title} actions={actions} />
        </RegisterCardActions>
      </li>
    );
  }
  return (
    <tr data-index={index} ref={measure} className="group/deleted-record">
      {/* Columns share the spare width the way Orders does, so the record
          column does not leave a gap before Deleted. */}
      <td>
        <p className="record-owner-name font-medium text-foreground">
          {item.title}
        </p>
        <p className="record-owner-name table-secondary">{rowMeta(item)}</p>
      </td>
      <td className="text-(length:--text-dense) whitespace-nowrap text-foreground">
        {deletedLabel}
      </td>
      <td className="text-(length:--text-dense) whitespace-nowrap tabular-nums text-foreground">
        {fmtDay(purgeAt)}
      </td>
      <td className="register-col-actions" data-actions="">
        <div className="register-row-actions">
          <RegisterActions record={item.title} actions={actions} />
        </div>
      </td>
    </tr>
  );
});

type RecycleListProps = {
  rows: readonly RecycleItem[];
  windowKey: string;
  user: AccessHolder | null;
  restoringId: string | null;
  onRestore: (item: RecycleItem) => Promise<void>;
};

/** Owns the phone card virtualizer so scrolling never re-renders RecycleBinPage chrome. */
const RecycleCardList = memo(function RecycleCardList({
  rows,
  windowKey,
  user,
  restoringId,
  onRestore,
}: RecycleListProps) {
  const listRef = useRef<HTMLUListElement | null>(null);
  const cardsWindow = useRegisterWindow(rows, listRef, 132, {
    enabled: true,
    anchorIsList: true,
    windowKey,
    list: "Deleted records",
  });
  const cardsItems = cardsWindow.getVirtualItems();
  const cardsHeight = cardsWindow.getTotalSize();
  const relativeTimeOptions = { now: new Date(), freshLabel: "just now" };
  return (
    <ul
      ref={listRef}
      className="receipt-cards register-virtual-list"
      style={{ height: cardsHeight }}
    >
      {cardsItems.map((virtualRow) => {
        const item = rows[virtualRow.index];
        return (
          <RecycleRegisterRow
            key={`${item.entity}:${item.id}`}
            item={item}
            index={virtualRow.index}
            isLast={virtualRow.index === rows.length - 1}
            start={virtualRow.start}
            measure={cardsWindow.measureElement}
            restoreBusy={restoringId !== null}
            restorable={mayRestore(user, item.entity)}
            deletedLabel={fmtRelative(item.deletedAt, relativeTimeOptions)}
            onRestore={onRestore}
          />
        );
      })}
    </ul>
  );
});

/** Owns the wide table virtualizer so scrolling never re-renders RecycleBinPage chrome. */
const RecycleTableList = memo(function RecycleTableList({
  rows,
  windowKey,
  user,
  sort,
  onSortChange,
  restoringId,
  onRestore,
  footer,
}: RecycleListProps & {
  sort: RegisterSort<RecycleSortKey>;
  onSortChange: (next: RegisterSort<RecycleSortKey>) => void;
  footer: ReactNode;
}) {
  const listRef = useRef<HTMLTableSectionElement | null>(null);
  const tableWindow = useRegisterWindow(rows, listRef, TABLE_ROW_ESTIMATE, {
    enabled: true,
    anchorIsList: true,
    windowKey,
    list: "Deleted records",
  });
  const tableItems = tableWindow.getVirtualItems();
  const tableBottom =
    tableWindow.getTotalSize() - (tableItems.at(-1)?.end ?? 0);
  const relativeTimeOptions = { now: new Date(), freshLabel: "just now" };
  return (
    <RegisterTable
      label="Deleted records"
      criteriaKey={windowKey}
      footer={footer}
    >
      <table className="data-table" style={registerTableStyle("recycle")}>
        <caption className="sr-only">Deleted records</caption>
        <RegisterColumns kind="recycle" />
        <thead>
          <tr>
            <SortableHeading
              column="title"
              sort={sort}
              onSortChange={onSortChange}
            >
              Record
            </SortableHeading>
            <SortableHeading
              column="deletedAt"
              sort={sort}
              onSortChange={onSortChange}
              className="w-36"
            >
              Deleted
            </SortableHeading>
            <SortableHeading
              column="purgeAt"
              sort={sort}
              onSortChange={onSortChange}
              className="w-40"
            >
              Listed until
            </SortableHeading>
            <th scope="col" className="register-col-actions text-right">
              Actions
            </th>
          </tr>
        </thead>
        <tbody ref={listRef}>
          <RegisterWindowRows
            items={tableItems}
            colSpan={4}
            renderRow={(virtualRow) => {
              const item = rows[virtualRow.index];
              return (
                <RecycleRegisterRow
                  key={`${item.entity}:${item.id}`}
                  item={item}
                  index={virtualRow.index}
                  measure={tableWindow.measureElement}
                  restoreBusy={restoringId !== null}
                  restorable={mayRestore(user, item.entity)}
                  deletedLabel={fmtRelative(
                    item.deletedAt,
                    relativeTimeOptions,
                  )}
                  onRestore={onRestore}
                />
              );
            }}
          />
          <RegisterVirtualSpacer height={tableBottom} colSpan={4} />
        </tbody>
      </table>
    </RegisterTable>
  );
});

function periodIsoBounds(period: RecycleFilters["period"]) {
  const bounds = registerPeriodBounds(period);
  if (!bounds) return {};
  const boundary = (day: string, end: boolean) => {
    if (!day) return undefined;
    const [year, month, date] = day.split("-").map(Number);
    if (!year || !month || !date) return undefined;
    return new Date(
      year,
      month - 1,
      date,
      end ? 23 : 0,
      end ? 59 : 0,
      end ? 59 : 0,
      end ? 999 : 0,
    ).toISOString();
  };
  const deletedAfter = boundary(bounds.first, false);
  const deletedBefore = boundary(bounds.last, true);
  return {
    ...(deletedAfter ? { deletedAfter } : {}),
    ...(deletedBefore ? { deletedBefore } : {}),
  };
}

/** Records older than 30 days are hidden from the list but stay stored. */
export function RecycleBinPage() {
  const user = useAuth((state) => state.user);
  const companyId = useMasters((state) => state.activeCompanyId);
  const companies = useMasters((state) => state.companies);
  const companiesLoaded = useMasters((state) => state.companiesLoaded);
  const manager = useIsManager();
  const noCompany = companiesLoaded && companies.length === 0;
  const [search, setSearch] = useRestartState("/recycle-bin:search", "");
  const deferredSearch = useDebouncedValue(search);
  const [filters, setFilters] = useRestartState(
    "/recycle-bin:filters",
    EMPTY_FILTERS,
  );
  const [sort, setSort] = useRestartState("/recycle-bin:sort", DEFAULT_SORT);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const periodBounds = useMemo(
    () => periodIsoBounds(filters.period),
    [filters.period],
  );
  const criteria: RecycleBinCriteria = useMemo(
    () => ({
      company: companyId ?? "",
      ...(deferredSearch.trim() ? { q: deferredSearch.trim() } : {}),
      ...periodBounds,
      deadline: filters.deadline,
      sort: sort.key,
      direction: sort.direction,
    }),
    [
      companyId,
      deferredSearch,
      periodBounds,
      filters.deadline,
      sort.key,
      sort.direction,
    ],
  );
  const account = registerAccountKey(user);
  const query = useInfiniteQuery({
    ...recycleBinPageQuery(account, criteria),
    enabled: Boolean(account && companyId),
    placeholderData: keepRowsWhen(
      ([dataset, owner, company]) =>
        dataset === "recycle-bin" && owner === account && company === companyId,
    ),
  });
  const pages = query.data?.pages;
  const rows = useMemo(
    () => pages?.flatMap((page) => page.items) ?? [],
    [pages],
  );
  const summary = pages?.at(-1)?.summary;
  const loadError = query.error
    ? friendlyError(query.error, "Could not load the recycle bin.")
    : null;
  const registerSectionRef = useRef<HTMLElement>(null);
  const { recoverRowFocus } = useRowFocusRecovery(rows, registerSectionRef);

  const onRestore = useCallback(
    async (item: RecycleItem) => {
      const shared = SHARED_ENTITIES.has(item.entity);
      if (!shared && !companyId) return;
      setRestoringId(item.id);
      try {
        await restoreRecycleItem(
          item.id,
          item.entity,
          shared ? undefined : companyId,
        );
        recoverRowFocus(item.id);
        await Promise.all([
          appQueryClient.invalidateQueries({ queryKey: recycleBinKeys.all }),
          ...(item.entity === "color_recipe"
            ? [
                appQueryClient.invalidateQueries({
                  queryKey: ["color-recipes"],
                }),
              ]
            : []),
          ...(MASTER_ENTITIES.has(item.entity)
            ? [
                appQueryClient.invalidateQueries({
                  queryKey: ["master-list", account],
                }),
                appQueryClient.invalidateQueries({
                  queryKey: ["master-register", account],
                }),
              ]
            : []),
        ]);
        if (MASTER_ENTITIES.has(item.entity)) {
          void useMasters
            .getState()
            .load(true)
            .catch(() => undefined);
        }
        if (item.entity === "challan" || item.entity === "job_work") {
          void invalidateOperations().catch(() => undefined);
        }
        if (item.entity === "order") {
          void Promise.all([
            appQueryClient.invalidateQueries({ queryKey: ["orders"] }),
            appQueryClient.invalidateQueries({ queryKey: ["job-work-flow"] }),
          ]).catch(() => undefined);
        }
        toastSuccess("Restored");
      } catch (err) {
        toastError("Could not restore", friendlyError(err));
      } finally {
        setRestoringId(null);
      }
    },
    [account, companyId, recoverRowFocus],
  );

  const viewKey = useMemo(
    () => JSON.stringify([companyId, deferredSearch.trim(), filters, sort]),
    [companyId, deferredSearch, filters, sort],
  );
  const phone = useFormFactor();
  const presentation = phone ? "cards" : "table";
  const listVisible = Boolean(query.data && rows.length > 0);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const revealStart = (
    <RegisterServerStart
      active={query.hasPreviousPage && !query.isPlaceholderData && listVisible}
      loading={query.isFetchingPreviousPage}
      error={query.isFetchPreviousPageError ? query.error : null}
      load={query.fetchPreviousPage}
      version={rows.length}
    />
  );
  const revealEnd = (
    <RegisterServerEnd
      sentinelRef={sentinelRef}
      active={query.hasNextPage && !query.isPlaceholderData && listVisible}
      loading={query.isFetchingNextPage}
      error={query.isFetchNextPageError ? query.error : null}
      load={query.fetchNextPage}
      shown={rows.length}
      total={summary?.count ?? rows.length}
    />
  );
  const activeFilters = [
    ...(registerPeriodActive(filters.period)
      ? [
          {
            key: "period",
            label: `Deleted: ${registerPeriodLabel(filters.period)}`,
            onRemove: () =>
              setFilters((current) => ({ ...current, period: "all" })),
          },
        ]
      : []),
    ...(filters.deadline !== "all"
      ? [
          {
            key: "deadline",
            label: "Listed until: Within 7 days",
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
      <PageHeader title="Recycle bin" />

      {noCompany ? (
        <RegisterCard>
          <Empty className="register-empty">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Building2 aria-hidden />
              </EmptyMedia>
              <EmptyTitle>Add a company first</EmptyTitle>
              {!manager && (
                <EmptyDescription>
                  An admin needs to add a company.
                </EmptyDescription>
              )}
            </EmptyHeader>
            {manager && (
              <EmptyContent>
                <Button
                  nativeButton={false}
                  render={<Link to="/masters?list=company" />}
                >
                  Add company
                </Button>
              </EmptyContent>
            )}
          </Empty>
        </RegisterCard>
      ) : !companyId ? (
        companiesLoaded ? (
          <ScreenNotice tone="info">Choose a company first.</ScreenNotice>
        ) : (
          <RegisterCard>
            <RegisterRowsSkeleton
              kind="recycle"
              list="Deleted records"
              label="Loading deleted records…"
            />
          </RegisterCard>
        )
      ) : (
        <>
          {loadError && query.data && (
            <ScreenNotice
              tone="error"
              action={
                <LoadingButton
                  variant="outline"
                  size="sm"
                  onClick={() => void query.refetch()}
                  loading={query.isRefetching}
                >
                  Try again
                </LoadingButton>
              }
            >
              {loadError}
            </ScreenNotice>
          )}

          <section ref={registerSectionRef} className="register-section">
            <RegisterToolbar
              loading={!query.data && !loadError}
              error={Boolean(loadError && !query.data)}
              srOnlyTitle
              title="Deleted records"
              count={query.data ? (summary?.count ?? rows.length) : undefined}
              total={query.data ? summary?.total : undefined}
              search={search}
              onSearchChange={setSearch}
              searchLabel="Search deleted records"
              placeholder="Search deleted records"
              sort={sort}
              sortOptions={SORT_OPTIONS}
              onSortChange={setSort}
              filters={activeFilters}
              onClearFilters={() => setFilters(EMPTY_FILTERS)}
              onClearAll={clearAll}
              noun={DELETED_NOUN}
              // The note is static policy copy, so it stays mounted in every
              // state and the card keeps its place when data lands.
              figures={
                <div className="register-note" role="note">
                  <Info aria-hidden />
                  <p>Restore a deleted record within 30 days.</p>
                </div>
              }
            >
              <RegisterPeriodFilterField
                label="Deleted date"
                value={filters.period}
                onChange={(period) =>
                  setFilters((current) => ({ ...current, period }))
                }
              />
              <RegisterFilterField
                label="Listed until"
                value={filters.deadline}
                options={DEADLINE_OPTIONS}
                onChange={(deadline) =>
                  setFilters((current) => ({ ...current, deadline }))
                }
              />
            </RegisterToolbar>
            <RegisterCard>
              {loadError && !query.data ? (
                <div className="m-3 md:m-4">
                  <ScreenNotice
                    tone="error"
                    action={
                      <LoadingButton
                        variant="outline"
                        size="sm"
                        onClick={() => void query.refetch()}
                        loading={query.isRefetching}
                      >
                        Try again
                      </LoadingButton>
                    }
                  >
                    {loadError}
                  </ScreenNotice>
                </div>
              ) : !query.data ? (
                <RegisterRowsSkeleton
                  kind="recycle"
                  list="Deleted records"
                  label="Loading deleted records…"
                />
              ) : (summary?.total ?? 0) === 0 ? (
                <Empty className="register-empty">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <Trash aria-hidden />
                    </EmptyMedia>
                    <EmptyTitle>Nothing in the bin</EmptyTitle>
                  </EmptyHeader>
                </Empty>
              ) : rows.length === 0 ? (
                <RegisterNoMatches onClear={clearAll} />
              ) : (
                <>
                  {revealStart}
                  {!phone ? (
                    <RecycleTableList
                      user={user}
                      rows={rows}
                      windowKey={viewKey}
                      sort={sort}
                      onSortChange={setSort}
                      restoringId={restoringId}
                      onRestore={onRestore}
                      footer={revealEnd}
                    />
                  ) : (
                    <RecycleCardList
                      user={user}
                      rows={rows}
                      windowKey={viewKey}
                      restoringId={restoringId}
                      onRestore={onRestore}
                    />
                  )}
                  {presentation !== "table" && revealEnd}
                </>
              )}
            </RegisterCard>
          </section>
        </>
      )}
    </PageLayout>
  );
}
