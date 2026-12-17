import { memo, useMemo } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { api } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { fmtDateTime } from "@kataria-syntex/app-core/format-date";
import { MANAGEMENT_ACTION_LABELS } from "@kataria-syntex/shared/security-admin-core";
import {
  managementEventsPageSchema,
  type ManagementEvent,
} from "@kataria-syntex/shared/security-admin";
import { Button } from "./ui/button";
import { QueryMore } from "./query-more";
import { ScreenNotice } from "./screen-notice";
import { SettingsRowsSkeleton } from "./settings-rows-skeleton";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";

export function ManagementEventsPanel({
  ownerId,
  permissionVersion,
  currentActorId,
  currentActorName,
}: {
  ownerId: string;
  permissionVersion: number;
  currentActorId: string;
  currentActorName: string;
}) {
  const events = useInfiniteQuery({
    queryKey: [
      "owner-security",
      ownerId,
      permissionVersion,
      "management-events",
    ],
    initialPageParam: "",
    queryFn: async ({ pageParam }) => {
      const query = pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : "";
      const result = await api<unknown>(`/auth/management-events${query}`);
      return managementEventsPageSchema.parse(result);
    },
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    retry: false,
  });
  // Flatten once per loaded data change: appending a page reuses the rows
  // already on screen instead of reallocating the whole list per render.
  const rows = useMemo(
    () => events.data?.pages.flatMap((page) => page.items) ?? [],
    [events.data],
  );

  return (
    <section
      id="setting-management-history"
      className="settings-section"
      aria-labelledby="management-events-heading"
    >
      <div className="settings-section-heading">
        <h2 id="management-events-heading" className="settings-section-title">
          Management history
        </h2>
        <p className="settings-section-hint">
          Staff, role, access and Telegram administrator changes. Sign-in codes
          and confirmation details are not included.
        </p>
      </div>
      {events.isPending && (
        <DelayedSkeleton>
          <SettingsRowsSkeleton label="Loading management history…" />
        </DelayedSkeleton>
      )}
      {events.isError && !events.isFetchNextPageError && (
        <ScreenNotice
          tone="error"
          action={
            <Button
              variant="outline"
              size="sm"
              disabled={events.isFetching}
              onClick={() => void events.refetch()}
            >
              Try again
            </Button>
          }
        >
          {friendlyError(events.error)}
        </ScreenNotice>
      )}
      {events.data && (
        <div className="settings-list">
          {rows.map((event) => (
            <ManagementEventRow
              key={event.id}
              event={event}
              currentActorId={currentActorId}
              currentActorName={currentActorName}
            />
          ))}
          {rows.length === 0 && !events.hasNextPage && (
            <p className="settings-list-empty">
              No management changes recorded.
            </p>
          )}
        </div>
      )}
      {events.isFetchNextPageError && (
        <ScreenNotice
          tone="error"
          action={
            <Button
              variant="outline"
              size="sm"
              disabled={events.isFetchingNextPage}
              onClick={() => void events.fetchNextPage()}
            >
              Try again
            </Button>
          }
        >
          {friendlyError(events.error)}
        </ScreenNotice>
      )}
      {events.hasNextPage && (
        <QueryMore
          active={!events.isFetchingNextPage && !events.isFetchNextPageError}
          loading={events.isFetchingNextPage}
          load={events.fetchNextPage}
          loadingLabel="management history"
        />
      )}
    </section>
  );
}

const ManagementEventRow = memo(function ManagementEventRow({
  event,
  currentActorId,
  currentActorName,
}: {
  event: ManagementEvent;
  currentActorId: string;
  currentActorName: string;
}) {
  return (
    <article className="settings-list-row">
      <div className="settings-list-main">
        <p className="settings-list-title">
          {MANAGEMENT_ACTION_LABELS[event.action]}
        </p>
        <p className="break-all text-(length:--text-dense)">
          Target <span className="tabular-nums">{event.subjectId}</span>
        </p>
        <p className="settings-list-meta">
          <time dateTime={event.at}>{fmtDateTime(event.at)}</time>
          {" · "}
          <span className="break-all">
            {event.actorSource === "telegram"
              ? `Telegram · ${event.actorId}`
              : `App · ${event.actorId === currentActorId ? currentActorName : event.actorId}`}
          </span>
        </p>
      </div>
    </article>
  );
});
