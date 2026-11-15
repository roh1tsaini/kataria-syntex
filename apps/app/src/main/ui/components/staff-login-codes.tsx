import { useEffect, useRef } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { api, friendlyError, useAuth } from "@kataria-syntex/app-core";
import type { ActiveStaffCode } from "@kataria-syntex/shared";
import { Button } from "./ui/button";
import { FieldError } from "./ui/field";

export function StaffLoginCodes() {
  const ownerId = useAuth((s) => s.user?.id);
  const nextRef = useRef<HTMLDivElement>(null);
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
  const { fetchNextPage, hasNextPage, isFetching, isFetchNextPageError } =
    codes;
  useEffect(() => {
    const node = nextRef.current;
    if (!node || !hasNextPage || isFetching || isFetchNextPageError) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void fetchNextPage();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [fetchNextPage, hasNextPage, isFetching, isFetchNextPageError]);
  const visible = codes.data?.pages
    .flatMap((page) => page.codes)
    .filter((row) => Date.parse(row.expiresAt) > Date.now());
  return (
    <section
      className="flex flex-col gap-3"
      aria-labelledby="staff-codes-heading"
    >
      <h3 id="staff-codes-heading" className="font-semibold">
        Staff sign-in codes
      </h3>
      <p className="text-sm text-muted-foreground">
        Give a code only to the staff member requesting sign-in. Used and
        expired codes disappear.
      </p>
      {codes.isPending && <p role="status">Loading codes…</p>}
      {codes.isError && <FieldError>{friendlyError(codes.error)}</FieldError>}
      {!codes.isError &&
        visible?.map((row) => (
          <div
            key={row.requestId}
            className="flex flex-col gap-1 border-t border-border py-3"
          >
            <p className="font-medium">
              {row.name}
              {row.username ? ` · ${row.username}` : ""}
            </p>
            <p className="text-sm text-muted-foreground">
              {row.deviceLabel} · request {row.requestId.slice(0, 8)} · expires{" "}
              {new Date(row.expiresAt).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </p>
            <p className="font-mono text-xl tabular-nums">{row.code}</p>
          </div>
        ))}
      {visible?.length === 0 && !codes.hasNextPage && (
        <p className="text-sm text-muted-foreground">
          No pending staff sign-ins.
        </p>
      )}
      <div ref={nextRef} role="status">
        {codes.isFetchingNextPage ? "Loading more codes…" : null}
      </div>
      <Button
        variant="outline"
        disabled={codes.isFetching}
        onClick={() => {
          if (codes.isFetchNextPageError) void codes.fetchNextPage();
          else void codes.refetch();
        }}
      >
        Refresh codes
      </Button>
    </section>
  );
}
