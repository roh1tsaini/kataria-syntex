import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { Button } from "@/ui/components/ui/button";
import { Spinner } from "@/ui/components/ui/spinner";
import { nearestScrollContainer } from "@/ui/components/work-page";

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
  // The latest loader always runs, but a fresh loader identity must not tear
  // down and recreate the observer: several callers rebuild their load
  // callback on every render, and each recreation re-fires an intersection
  // the scroll never asked for.
  //
  // The trigger keeps one real pixel of height (`.register-edge-sentinel`): a
  // zero-height target intersects with an empty rect, so an observer that
  // outlives its first frame never reports it entering the scroll end and the
  // next page is never requested.
  const loadRef = useRef(load);
  loadRef.current = load;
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
          void loadRef.current().catch(() => undefined);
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
  }, [active, error, loading, nodeRef, rootMargin, version]);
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
      <div
        ref={sentinelRef}
        className="register-edge-sentinel"
        aria-hidden="true"
      />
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

  const end = useRef<HTMLDivElement>(null);
  const banded = loading || error !== null;
  // The band closes the list, so the last row or card above it takes a
  // different divider. The register frame states that as an attribute: an
  // ancestor `:has(.register-reveal-end)` would re-check the register's whole
  // ancestor chain on every virtual window change.
  useLayoutEffect(() => {
    const register = end.current?.closest(".ui-register");
    if (!register) return;
    if (banded) register.setAttribute("data-reveal", "end");
    else register.removeAttribute("data-reveal");
    return () => register.removeAttribute("data-reveal");
  }, [banded]);

  // The list never states a total at its end: the heading count pill owns it,
  // and this row is a loading or error band at most. The bare sentinel holds
  // the virtual window's scroll anchor and the scroll-to-load trigger, so it
  // stays mounted as one transparent pixel row that draws nothing.
  return (
    <div
      ref={end}
      className="register-server-end"
      data-shown={shown}
      data-total={total}
    >
      <div
        ref={sentinelRef}
        className="register-edge-sentinel"
        aria-hidden="true"
      />
      {(loading || error) && (
        <div className="register-reveal-end">
          <p role="status" data-state={loading ? "loading" : "error"}>
            {loading && <Spinner aria-hidden />}
            {loading
              ? "Loading more records…"
              : friendlyError(error, "Could not load more records.")}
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
