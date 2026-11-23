import { useEffect, useRef } from "react";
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

  useEffect(() => {
    if (!active) inFlight.current = false;
  }, [active]);

  useEffect(() => {
    const node = ref.current;
    if (!node || !active || loading) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting) || inFlight.current)
          return;
        inFlight.current = true;
        void load()
          .catch(() => undefined)
          .finally(() => {
            inFlight.current = false;
          });
      },
      { root: node.closest(".register-table-scroll") },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [active, load, loading]);

  return (
    <div
      ref={ref}
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className="query-more"
      data-loading={loading || undefined}
    >
      {loading && (
        <>
          <Spinner aria-hidden />
          <span>Loading more {loadingLabel}…</span>
        </>
      )}
    </div>
  );
}
