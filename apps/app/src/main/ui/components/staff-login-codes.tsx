import { useInfiniteQuery } from "@tanstack/react-query";
import { api } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { fmtTime } from "@kataria-syntex/app-core/format-date";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import type { ActiveStaffCode } from "@kataria-syntex/shared/staff-login";
import { LoadingButton } from "./loading-button";
import { QueryMore } from "./query-more";
import { ScreenNotice } from "./screen-notice";
import { SettingsRowsSkeleton } from "./settings-rows-skeleton";
import { Button } from "./ui/button";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";

export function StaffLoginCodes() {
  const ownerId = useAuth((s) => s.user?.id);
  const codes = useInfiniteQuery({
    queryKey: ["owner-security", ownerId, "staff-login-codes"],
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      api<{ codes: ActiveStaffCode[]; nextCursor: string | null }>(
        `/auth/staff-login/codes${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ""}`,
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
  const visible = codes.data?.pages
    .flatMap((page) => page.codes)
    .filter((row) => Date.parse(row.expiresAt) > Date.now());
  return (
    <section className="settings-section" aria-labelledby="staff-codes-heading">
      <div className="settings-section-header items-start">
        <div className="settings-section-heading">
          <h3 id="staff-codes-heading" className="settings-section-title">
            Staff sign-in codes
          </h3>
          <p className="settings-section-hint">
            Give a code only to the staff member requesting sign-in. Used and
            expired codes disappear.
          </p>
        </div>
        <LoadingButton
          size="sm"
          variant="outline"
          loading={codes.isFetching}
          onClick={() => {
            if (codes.isFetchNextPageError) void codes.fetchNextPage();
            else void codes.refetch();
          }}
        >
          Refresh codes
        </LoadingButton>
      </div>
      {codes.isPending && (
        <DelayedSkeleton>
          <SettingsRowsSkeleton label="Loading codes…" />
        </DelayedSkeleton>
      )}
      {codes.isError && !codes.isFetchNextPageError && (
        <ScreenNotice
          tone="error"
          action={
            <Button
              variant="outline"
              size="sm"
              disabled={codes.isFetching}
              onClick={() => void codes.refetch()}
            >
              Try again
            </Button>
          }
        >
          {friendlyError(codes.error)}
        </ScreenNotice>
      )}
      {visible && visible.length > 0 && (
        <div className="settings-list">
          {visible.map((row) => (
            <div key={row.requestId} className="settings-list-row">
              <div className="settings-list-main">
                <p className="settings-list-title">
                  {row.name}
                  {row.username ? ` · ${row.username}` : ""}
                </p>
                <p className="settings-list-meta">
                  {row.deviceLabel} · request {row.requestId.slice(0, 8)} ·
                  expires{" "}
                  <time dateTime={row.expiresAt}>{fmtTime(row.expiresAt)}</time>
                </p>
              </div>
              <p className="font-mono text-(length:--text-title) tracking-(--tracking-code) tabular-nums slashed-zero">
                {row.code}
              </p>
            </div>
          ))}
        </div>
      )}
      {visible?.length === 0 && !codes.hasNextPage && (
        <div className="settings-list">
          <p className="settings-list-empty">No pending staff sign-ins.</p>
        </div>
      )}
      {/* A later page can fail after the first one rendered. Keep those codes
       * on screen and retry only the missing page, the same way the Telegram
       * and management-history lists do. */}
      {codes.isFetchNextPageError && (
        <ScreenNotice
          tone="error"
          action={
            <Button
              variant="outline"
              size="sm"
              disabled={codes.isFetchingNextPage}
              onClick={() => void codes.fetchNextPage()}
            >
              Try again
            </Button>
          }
        >
          {friendlyError(codes.error)}
        </ScreenNotice>
      )}
      {codes.hasNextPage && (
        <QueryMore
          active={!codes.isFetching && !codes.isFetchNextPageError}
          loading={codes.isFetchingNextPage}
          load={codes.fetchNextPage}
          loadingLabel="codes"
        />
      )}
    </section>
  );
}
