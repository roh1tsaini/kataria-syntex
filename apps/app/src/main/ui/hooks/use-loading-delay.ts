import { useEffect, useState, type ReactNode } from "react";
import { getLoadingSkeletonDelay } from "@/ui/lib/motion";

export function useLoadingDelay(pending: boolean) {
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    if (!pending) {
      setElapsed(false);
      return;
    }
    const timer = window.setTimeout(
      () => setElapsed(true),
      getLoadingSkeletonDelay(),
    );
    return () => window.clearTimeout(timer);
  }, [pending]);
  return pending && elapsed;
}

export function DelayedSkeleton({ children }: { children: ReactNode }) {
  return useLoadingDelay(true) ? children : null;
}
