import { useInfiniteQuery } from "@tanstack/react-query";
import { api, friendlyError } from "@kataria-syntex/app-core";
import {
  MANAGEMENT_ACTION_LABELS,
  managementEventsPageSchema,
} from "@kataria-syntex/shared";
import { Button } from "./ui/button";
import { FieldError } from "./ui/field";
import { QueryMore } from "./query-more";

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
  const rows = events.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <section
      className="flex flex-col gap-3 border-t border-border pt-4"
      aria-labelledby="management-events-heading"
    >
      <h3 id="management-events-heading" className="font-semibold">
        Management history
      </h3>
      <p className="text-sm text-muted-foreground">
        Staff, role, access and Telegram administrator changes. Sign-in codes
        and confirmation details are not included.
      </p>
      {events.isPending && <p role="status">Loading management history…</p>}
      {events.isError && !events.isFetchNextPageError && (
        <div className="flex flex-col items-start gap-2">
          <FieldError>{friendlyError(events.error)}</FieldError>
          <Button
            variant="outline"
            disabled={events.isFetching}
            onClick={() => void events.refetch()}
          >
            Retry loading management history
          </Button>
        </div>
      )}
      {rows.map((event) => (
        <article
          key={event.id}
          className="flex flex-col gap-1 border-t border-border py-3"
        >
          <p className="font-medium">
            {MANAGEMENT_ACTION_LABELS[event.action]}
          </p>
          <p className="break-all text-sm">
            Target{" "}
            <span className="font-mono tabular-nums">{event.subjectId}</span>
          </p>
          <p className="text-sm text-muted-foreground">
            <time dateTime={event.at}>
              {new Date(event.at).toLocaleString()}
            </time>
            {" · "}
            <span className="break-all">
              {event.actorSource === "telegram"
                ? `Telegram · ${event.actorId}`
                : `App · ${event.actorId === currentActorId ? currentActorName : event.actorId}`}
            </span>
          </p>
        </article>
      ))}
      {events.data && rows.length === 0 && !events.hasNextPage && (
        <p className="text-sm text-muted-foreground">
          No management changes recorded.
        </p>
      )}
      {events.isFetchNextPageError && (
        <div className="flex flex-col items-start gap-2">
          <FieldError>{friendlyError(events.error)}</FieldError>
          <Button
            variant="outline"
            disabled={events.isFetchingNextPage}
            onClick={() => void events.fetchNextPage()}
          >
            Retry loading management history
          </Button>
        </div>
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
