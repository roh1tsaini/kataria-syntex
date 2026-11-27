import { useCallback, useEffect, useRef } from "react";
import { Button } from "@/ui/components/ui/button";
import { Spinner } from "@/ui/components/ui/spinner";

export function QueryMore({
  active,
  loading,
  load,
  loadingLabel,
}: {
  active: boolean;
  loading: boolean;
  load: () => Promise<unknown>;
  loadingLabel: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const inFlight = useRef(false);
  const hasMore = active || loading;

  const triggerLoad = useCallback(() => {
    if (!active || loading || inFlight.current) return;
    inFlight.current = true;
    void load()
      .catch(() => undefined)
      .finally(() => {
        inFlight.current = false;
      });
  }, [active, load, loading]);

  useEffect(() => {
    if (!active) inFlight.current = false;
  }, [active]);

  useEffect(() => {
    const node = ref.current;
    if (!node || !active || loading) return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      triggerLoad();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [active, loading, triggerLoad]);

  return (
    <div ref={ref} className="query-more" data-loading={loading || undefined}>
      <span
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="query-more-status"
      >
        {loading && (
          <>
            <Spinner aria-hidden />
            <span>Loading more {loadingLabel}…</span>
          </>
        )}
      </span>
      {hasMore && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="query-more-button"
          aria-disabled={loading || undefined}
          aria-busy={loading || undefined}
          onClick={triggerLoad}
        >
          Load more
        </Button>
      )}
    </div>
  );
}
