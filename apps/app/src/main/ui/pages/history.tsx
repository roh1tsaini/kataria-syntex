/**
 * History: who changed what, newest first, grouped by day. Managers only. It
 * shows the changed fields and offers no way to restore anything.
 */
import { memo, useMemo, useRef, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { fmtDay, fmtTime } from "@kataria-syntex/app-core/format-date";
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
import { registerAccountKey } from "@/lib/query";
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
import { ScreenNotice } from "@/ui/components/screen-notice";
import { LoadingButton } from "@/ui/components/loading-button";
import { Skeleton } from "@/ui/components/motion";
import { Badge } from "@/ui/components/ui/badge";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
import { todayIso } from "@/ui/lib/date-iso";
import { HISTORY_NOUN } from "@/ui/lib/register-nouns";
import "@/ui/styles/history.css";

const areaLabel = (area: HistoryArea) =>
  area === "users" ? "Users" : ACCESS_AREA_LABELS[area as AccessArea];

const ACTIONS: Record<
  HistoryAction,
  { label: string; badge: "success" | "secondary" | "destructive" | "info" }
> = {
  added: { label: "Added", badge: "success" },
  edited: { label: "Edited", badge: "secondary" },
  deleted: { label: "Deleted", badge: "destructive" },
  restored: { label: "Restored", badge: "info" },
};

const AREA_OPTIONS = [
  { value: "", label: "All areas" },
  ...HISTORY_AREAS.map((area) => ({ value: area, label: areaLabel(area) })),
];
const ACTION_OPTIONS = [
  { value: "", label: "All actions" },
  ...HISTORY_ACTIONS.map((action) => ({
    value: action,
    label: ACTIONS[action].label,
  })),
];

type Filters = { area: string; action: string; company: string };
const NO_FILTERS: Filters = { area: "", action: "", company: "" };

/** One list row: a day heading or an entry. */
type Row =
  | { id: string; kind: "day"; label: string }
  | { id: string; kind: "entry"; entry: HistoryEntry };

/** The local day of a timestamp as `YYYY-MM-DD`. */
function localDay(at: string): string {
  const date = new Date(at);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function dayLabel(day: string, today: string, yesterday: string): string {
  if (day === today) return "Today";
  if (day === yesterday) return "Yesterday";
  return fmtDay(day);
}

function dayRows(entries: readonly HistoryEntry[]): Row[] {
  const today = todayIso();
  const yesterday = localDay(
    new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
  );
  const rows: Row[] = [];
  let current = "";
  for (const entry of entries) {
    const day = localDay(entry.at);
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

function EntryBody({ entry }: { entry: HistoryEntry }) {
  const action = ACTIONS[entry.action];
  return (
    <article className="history-entry" aria-label={entry.title}>
      <div className="history-entry-head">
        <div className="history-entry-title">
          <Badge variant={action.badge}>{action.label}</Badge>
          <h3>{entry.title}</h3>
        </div>
        <p className="history-entry-meta">
          {[
            entry.actorName,
            fmtTime(entry.at),
            entry.companyName,
            areaLabel(entry.area),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      {entry.changes.length > 0 && (
        <ul className="history-changes">
          {entry.changes.map((change, index) => (
            <li key={`${change.field}:${index}`}>
              <span className="history-field">{change.field}:</span>{" "}
              <span data-blank={change.before === null || undefined}>
                {change.before ?? "Blank"}
              </span>{" "}
              →{" "}
              <span data-blank={change.after === null || undefined}>
                {change.after ?? "Blank"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

const HistoryList = memo(function HistoryList({
  rows,
  windowKey,
}: {
  rows: readonly Row[];
  windowKey: string;
}) {
  const listRef = useRef<HTMLUListElement | null>(null);
  const listWindow = useRegisterWindow(rows, listRef, 96, {
    enabled: true,
    anchorIsList: true,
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
              <EntryBody entry={row.entry} />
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
  const [search, setSearch] = useState("");
  const query = useDebouncedValue(search).trim();
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const criteria = useMemo(
    () => ({
      ...(filters.area ? { area: filters.area as HistoryArea } : {}),
      ...(filters.action ? { action: filters.action as HistoryAction } : {}),
      ...(filters.company ? { company: filters.company } : {}),
      ...(query ? { q: query.slice(0, 100) } : {}),
    }),
    [filters, query],
  );
  const history = useInfiniteQuery({
    ...historyPageQuery(account, criteria),
    enabled: account !== null,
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
  const hasCriteria = chips.length > 0 || query.length > 0;
  const loaded = history.data !== undefined;
  // The server pages by cursor and sends no total, so a count shows only once
  // every match is here.
  const complete = loaded && !history.hasNextPage;
  const failed = history.isError && !loaded;
  const clearAll = () => {
    setSearch("");
    setFilters(NO_FILTERS);
  };

  return (
    <PageLayout>
      <PageHeader title="History" />
      <section className="register-section">
        <RegisterToolbar
          srOnlyTitle
          title="History"
          loading={history.isPending}
          count={failed ? 0 : complete ? entries.length : undefined}
          total={
            failed
              ? 0
              : loaded && (!complete || (!entries.length && !hasCriteria))
                ? entries.length
                : undefined
          }
          search={search}
          onSearchChange={setSearch}
          searchLabel="Search history"
          placeholder="Search what changed or who"
          filters={chips}
          onClearFilters={() => setFilters(NO_FILTERS)}
          onClearAll={clearAll}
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
        <RegisterCard>
          {failed ? (
            <div className="m-3 md:m-4">
              <ScreenNotice
                tone="error"
                action={
                  <LoadingButton
                    variant="outline"
                    size="sm"
                    loading={history.isRefetching}
                    onClick={() => void history.refetch()}
                  >
                    Try again
                  </LoadingButton>
                }
              >
                {friendlyError(history.error, "Could not load History.")}
              </ScreenNotice>
            </div>
          ) : !loaded ? (
            <DelayedSkeleton
              reserve={<div className="register-loading-reserve" aria-hidden />}
            >
              <div
                role="status"
                aria-label="Loading History…"
                className="register-loading grid gap-(--space-2) p-4"
              >
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-16 w-full" />
              </div>
            </DelayedSkeleton>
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
              <HistoryList rows={rows} windowKey={JSON.stringify(criteria)} />
              <RegisterServerEnd
                sentinelRef={sentinelRef}
                active={history.hasNextPage}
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
