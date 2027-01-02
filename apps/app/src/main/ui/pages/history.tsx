/**
 * Logs: who changed what, newest first, grouped by day. Managers only. It
 * shows the changed fields and offers no way to restore anything.
 */
import { memo, useMemo, useRef, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { fmtDay, fmtTime } from "@kataria-syntex/app-core/format-date";
import { rangeDays, type DateRange } from "@kataria-syntex/app-core/date-range";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import {
  ACCESS_AREA_LABELS,
  type AccessArea,
} from "@kataria-syntex/shared/access";
import {
  HISTORY_ACTIONS,
  HISTORY_AREAS,
  type HistoryAction,
  type HistoryArea,
  type HistoryEntry,
} from "@kataria-syntex/shared/history";
import { historyPageQuery } from "@/lib/history-queries";
import { keepRowsWhen, registerAccountKey } from "@/lib/query";
import { useMasters } from "@/store/masters";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { RegisterCard } from "@/ui/components/register-card";
import {
  RegisterFilterField,
  RegisterNoMatches,
  RegisterToolbar,
  useRegisterWindow,
} from "@/ui/components/register-controls";
import { RegisterServerEnd } from "@/ui/components/register-server-end";
import { LoadErrorNotice } from "@/ui/components/ui/load-error-notice";
import {
  HistoryHead,
  HistoryRowsSkeleton,
} from "@/ui/components/flow-skeletons";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { useRestartState } from "@/ui/hooks/use-restart-state";
import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { addDays, indiaDay } from "@kataria-syntex/shared/india-time";
import { todayIso } from "@/ui/lib/date-iso";
import { HISTORY_NOUN } from "@/ui/lib/register-nouns";
import "@/ui/styles/history.css";

const areaLabel = (area: HistoryArea) =>
  area === "users"
    ? "Users"
    : area === "ai"
      ? "AI connections"
      : ACCESS_AREA_LABELS[area as AccessArea];

const ACTIONS: Record<HistoryAction, string> = {
  added: "Added",
  edited: "Edited",
  deleted: "Deleted",
  restored: "Restored",
};

/** A row shows this many changed fields; a longer one opens on a tap. */
const SHOWN_CHANGES = 3;

const AREA_OPTIONS = [
  { value: "", label: "All areas" },
  ...HISTORY_AREAS.map((area) => ({ value: area, label: areaLabel(area) })),
];
const ACTION_OPTIONS = [
  { value: "", label: "All actions" },
  ...HISTORY_ACTIONS.map((action) => ({
    value: action,
    label: ACTIONS[action],
  })),
];

type Filters = { area: string; action: string; company: string };
const NO_FILTERS: Filters = { area: "", action: "", company: "" };

/** One list row: a day heading or an entry. */
type Row =
  | { id: string; kind: "day"; label: string }
  | { id: string; kind: "entry"; entry: HistoryEntry };

function dayLabel(day: string, today: string, yesterday: string): string {
  if (day === today) return "Today";
  if (day === yesterday) return "Yesterday";
  return fmtDay(day);
}

function dayRows(entries: readonly HistoryEntry[]): Row[] {
  const today = todayIso();
  const yesterday = addDays(today, -1);
  const rows: Row[] = [];
  let current = "";
  for (const entry of entries) {
    const day = indiaDay(entry.at);
    if (day !== current) {
      current = day;
      rows.push({
        id: `day:${day}`,
        kind: "day",
        label: dayLabel(day, today, yesterday),
      });
    }
    rows.push({ id: entry.id, kind: "entry", entry });
  }
  return rows;
}

/** The changed fields, one on each line. A new record had nothing before, so
 *  it names only what it was given. */
function Changes({ entry }: { entry: HistoryEntry }) {
  const [open, setOpen] = useState(false);
  const { changes } = entry;
  if (!changes.length) return null;
  // Never a button that hides a single line: it would take that line's room.
  const long = changes.length > SHOWN_CHANGES + 1;
  const shown = long && !open ? changes.slice(0, SHOWN_CHANGES) : changes;
  return (
    <div className="history-changes">
      <ul>
        {shown.map((change, index) => (
          <li key={`${change.field}:${index}`}>
            {change.field}:{" "}
            {entry.action !== "added" && `${change.before ?? "Blank"} → `}
            <span className="history-after">{change.after ?? "Blank"}</span>
          </li>
        ))}
      </ul>
      {long && (
        <button
          type="button"
          className="history-more"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? "Show less" : `${changes.length - SHOWN_CHANGES} more`}
        </button>
      )}
    </div>
  );
}

const EntryRow = memo(function EntryRow({
  entry,
  showFirm,
}: {
  entry: HistoryEntry;
  showFirm: boolean;
}) {
  return (
    <article className="history-row history-entry" aria-label={entry.title}>
      <time className="history-time" dateTime={entry.at}>
        {fmtTime(entry.at)}
      </time>
      <span className="history-action" data-action={entry.action}>
        {ACTIONS[entry.action]}
      </span>
      <h3 className="history-record">
        {entry.title}
        {showFirm && entry.companyName && (
          <span className="history-firm"> · {entry.companyName}</span>
        )}
      </h3>
      <Changes entry={entry} />
      <span className="history-by">{entry.actorName}</span>
    </article>
  );
});

const HistoryList = memo(function HistoryList({
  rows,
  windowKey,
  showFirm,
}: {
  rows: readonly Row[];
  windowKey: string;
  showFirm: boolean;
}) {
  const listRef = useRef<HTMLUListElement | null>(null);
  const listWindow = useRegisterWindow(rows, listRef, 48, {
    windowKey,
  });
  const items = listWindow.getVirtualItems();
  return (
    <ul
      ref={listRef}
      className="history-list register-virtual-list"
      style={{ height: listWindow.getTotalSize() }}
      aria-label="Changes"
    >
      {items.map((virtualRow) => {
        const row = rows[virtualRow.index];
        if (!row) return null;
        return (
          <li
            key={row.id}
            data-index={virtualRow.index}
            data-kind={row.kind}
            data-last={virtualRow.index === rows.length - 1 ? "" : undefined}
            ref={listWindow.measureElement}
            style={{ transform: `translateY(${virtualRow.start}px)` }}
          >
            {row.kind === "day" ? (
              <h2 className="history-day">{row.label}</h2>
            ) : (
              <EntryRow entry={row.entry} showFirm={showFirm} />
            )}
          </li>
        );
      })}
    </ul>
  );
});

export function HistoryPage() {
  const account = useAuth((state) => registerAccountKey(state.user));
  const companies = useMasters((state) => state.companies);
  const [search, setSearch] = useRestartState("/logs:search", "");
  const query = useDebouncedValue(search).trim();
  const [filters, setFilters] = useRestartState<Filters>(
    "/logs:filters",
    NO_FILTERS,
  );
  const [range, setRange] = useRestartState<DateRange>("/logs:range", "all");
  const days = useMemo(() => rangeDays(range), [range]);
  const criteria = useMemo(
    () => ({
      ...(filters.area ? { area: filters.area as HistoryArea } : {}),
      ...(filters.action ? { action: filters.action as HistoryAction } : {}),
      ...(filters.company ? { company: filters.company } : {}),
      ...(query ? { q: query.slice(0, 100) } : {}),
      ...(days?.first ? { first: days.first } : {}),
      ...(days?.last ? { last: days.last } : {}),
    }),
    [filters, query, days],
  );
  const criteriaKey = JSON.stringify(criteria);
  const history = useInfiniteQuery({
    ...historyPageQuery(account, criteria),
    enabled: account !== null,
    placeholderData: keepRowsWhen(
      ([dataset, owner]) => dataset === "history" && owner === account,
    ),
  });
  const entries = useMemo(
    () => history.data?.pages.flatMap((page) => page.items) ?? [],
    [history.data],
  );
  const rows = useMemo(() => dayRows(entries), [entries]);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const firmOptions = useMemo(
    () => [
      { value: "", label: "All firms" },
      ...companies.map(({ id, name }) => ({ value: id, label: name })),
    ],
    [companies],
  );

  const chips = [
    { key: "area" as const, name: "Area", options: AREA_OPTIONS },
    { key: "action" as const, name: "Action", options: ACTION_OPTIONS },
    { key: "company" as const, name: "Firm", options: firmOptions },
  ].flatMap(({ key, name, options }) =>
    filters[key]
      ? [
          {
            key,
            label: `${name}: ${options.find((item) => item.value === filters[key])?.label ?? filters[key]}`,
            onRemove: () =>
              setFilters((current) => ({ ...current, [key]: "" })),
          },
        ]
      : [],
  );
  const hasCriteria = chips.length > 0 || days !== null || query.length > 0;
  const loaded = history.data !== undefined;
  // The server pages by cursor and sends no total, so a count shows only once
  // every match is here.
  const complete = loaded && !history.hasNextPage;
  const failed = history.isError && !loaded;
  const clearAll = () => {
    setSearch("");
    setFilters(NO_FILTERS);
    setRange("all");
  };

  return (
    <PageLayout>
      <PageHeader title="Logs" />
      <section className="register-section">
        <RegisterToolbar
          title="Logs"
          criteriaKey={criteriaKey}
          loading={history.isPending && !failed}
          error={failed}
          count={loaded ? entries.length : undefined}
          total={complete && !entries.length && !hasCriteria ? 0 : undefined}
          search={search}
          onSearchChange={setSearch}
          searchLabel="Search logs"
          placeholder="Search what changed or who"
          filters={chips}
          onClearFilters={() => setFilters(NO_FILTERS)}
          onClearAll={clearAll}
          range={{ label: "Date", value: range, onChange: setRange }}
          noun={HISTORY_NOUN}
        >
          <RegisterFilterField
            label="Area"
            value={filters.area}
            options={AREA_OPTIONS}
            onChange={(area) => setFilters((current) => ({ ...current, area }))}
          />
          <RegisterFilterField
            label="Action"
            value={filters.action}
            options={ACTION_OPTIONS}
            onChange={(action) =>
              setFilters((current) => ({ ...current, action }))
            }
          />
          <RegisterFilterField
            label="Firm"
            value={filters.company}
            options={firmOptions}
            onChange={(company) =>
              setFilters((current) => ({ ...current, company }))
            }
          />
        </RegisterToolbar>
        {history.isRefetchError && loaded && (
          <LoadErrorNotice
            message={friendlyError(history.error)}
            busy={history.isRefetching}
            onRetry={() => void history.refetch()}
          />
        )}
        <RegisterCard>
          {failed ? (
            <div className="m-3 md:m-4">
              <LoadErrorNotice
                message={friendlyError(
                  history.error,
                  "Could not load the logs.",
                )}
                busy={history.isRefetching}
                onRetry={() => void history.refetch()}
              />
            </div>
          ) : !loaded ? (
            <HistoryRowsSkeleton />
          ) : entries.length === 0 ? (
            hasCriteria ? (
              <RegisterNoMatches onClear={clearAll} />
            ) : (
              <Empty className="register-empty">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <History aria-hidden />
                  </EmptyMedia>
                  <EmptyTitle>No changes yet</EmptyTitle>
                </EmptyHeader>
              </Empty>
            )
          ) : (
            <>
              <div className="history-table">
                <HistoryHead />
                <HistoryList
                  rows={rows}
                  windowKey={criteriaKey}
                  showFirm={companies.length > 1}
                />
              </div>
              <RegisterServerEnd
                sentinelRef={sentinelRef}
                active={history.hasNextPage && !history.isPlaceholderData}
                loading={history.isFetchingNextPage}
                error={history.isFetchNextPageError ? history.error : null}
                load={history.fetchNextPage}
                shown={entries.length}
                total={entries.length + (history.hasNextPage ? 1 : 0)}
              />
            </>
          )}
        </RegisterCard>
      </section>
    </PageLayout>
  );
}
