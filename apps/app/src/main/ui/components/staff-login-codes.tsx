import { useInfiniteQuery } from "@tanstack/react-query";
import { api, fmtTime, friendlyError, useAuth } from "@kataria-syntex/app-core";
import type { ActiveStaffCode } from "@kataria-syntex/shared";
import { LoadingButton } from "./loading-button";
import { QueryMore } from "./query-more";
import { FieldError } from "./ui/field";
import { SettingsRowsSkeleton } from "./settings-rows-skeleton";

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
      {codes.isPending && <SettingsRowsSkeleton label="Loading codes" />}
      {codes.isError && <FieldError>{friendlyError(codes.error)}</FieldError>}
      {!codes.isError && visible && visible.length > 0 && (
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
              <p className="font-mono text-(length:--text-title) tabular-nums">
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
