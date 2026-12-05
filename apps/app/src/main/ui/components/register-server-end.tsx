import { useEffect, useRef, type RefObject } from "react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { Button } from "@/ui/components/ui/button";
import { Spinner } from "@/ui/components/ui/spinner";
import { nearestScrollContainer } from "@/ui/components/work-page";
import { fmtInt } from "@kataria-syntex/shared/format";

function useEdgeAutoLoad(
  nodeRef: RefObject<HTMLDivElement | null>,
  {
    active,
    loading,
    error,
    load,
    rootMargin,
    version,
  }: {
    active: boolean;
    loading: boolean;
    error: Error | null;
    load: () => Promise<unknown>;
    rootMargin: string;
    version: number;
  },
) {
  useEffect(() => {
    const node = nodeRef.current;
    if (!node || !active || loading || error) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (
          entries.some((entry) => entry.isIntersecting) &&
          node.getClientRects().length
        ) {
          observer.unobserve(node);
          void load().catch(() => undefined);
        }
      },
      { root: nearestScrollContainer(node), rootMargin },
    );
    const sync = () => {
      if (document.visibilityState === "visible" && navigator.onLine)
        observer.observe(node);
      else observer.unobserve(node);
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, [active, error, load, loading, nodeRef, rootMargin, version]);
}

export function RegisterServerStart({
  active,
  loading,
  error,
  load,
  version = 0,
}: {
  active: boolean;
  loading: boolean;
  error: Error | null;
  load: () => Promise<unknown>;
  version?: number;
}) {
  const sentinelRef = useRef<HTMLDivElement>(null);
  useEdgeAutoLoad(sentinelRef, {
    active,
    loading,
    error,
    load,
    rootMargin: "600px 0px 0px 0px",
    version,
  });

  if (!active && !loading && !error) return null;
  return (
    <div className="register-server-start">
      <div ref={sentinelRef} aria-hidden="true" />
      {(loading || error) && (
        <div className="register-reveal-start">
          <p role="status">
            {loading && <Spinner aria-hidden />}
            {loading
              ? "Loading earlier records…"
              : friendlyError(error, "Could not load earlier records.")}
          </p>
          {error && (
            <Button variant="outline" size="sm" onClick={() => void load()}>
              Try again
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export function RegisterServerEnd({
  sentinelRef,
  active,
  loading,
  error,
  load,
  shown,
  total,
}: {
  sentinelRef: RefObject<HTMLDivElement | null>;
  active: boolean;
  loading: boolean;
  error: Error | null;
  load: () => Promise<unknown>;
  shown: number;
  total: number;
}) {
  useEdgeAutoLoad(sentinelRef, {
    active,
    loading,
    error,
    load,
    rootMargin: "0px 0px 600px 0px",
    version: shown,
  });

  // Everything is loaded: a list of five records or fewer still states its
  // count, but the footer band would be taller than the records it closes.
  const compact = !active && total > 0 && shown >= total && total <= 5;

  return (
    <div className="register-reveal-end" data-compact={compact || undefined}>
      <div ref={sentinelRef} aria-hidden="true" />
      <p
        role="status"
        data-state={loading ? "loading" : error ? "error" : "count"}
      >
        {loading && <Spinner aria-hidden />}
        {loading
          ? "Loading more records…"
          : error
            ? friendlyError(error, "Could not load more records.")
            : !active && total > 0 && shown >= total
              ? total === 1
                ? "Showing 1 record"
                : `Showing all ${fmtInt(total)} records`
              : `Showing ${fmtInt(shown)} of ${fmtInt(total)} records`}
      </p>
      {error && (
        <Button variant="outline" size="sm" onClick={() => void load()}>
          Try again
        </Button>
      )}
    </div>
  );
}
