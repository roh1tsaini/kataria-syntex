import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { ACCESS_AREAS, canView } from "@kataria-syntex/shared/access";
import { useMasters } from "@/store/masters";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
import { routeSkeleton } from "@/ui/components/page-skeletons";

const CompanyLoadError = lazy(() =>
  import("@/ui/components/company-load-error").then((module) => ({
    default: module.CompanyLoadError,
  })),
);

/**
 * Holds a company's page on its own loading frame until the company list is
 * in. A page behind it can then trust that no company means there is none, so
 * no screen says "choose a company" or "nothing here" while it is only
 * waiting.
 */
export function CompanyGate({
  title,
  children,
}: {
  /** The page's own heading, for the notice a failed read shows. */
  title: string;
  children: ReactNode;
}) {
  const { pathname } = useLocation();
  const ready = useMasters(
    (state) => state.companiesLoaded || state.activeCompanyId !== null,
  );
  // Someone with no area open has no company list to wait for.
  const waits = useAuth(
    ({ user }) =>
      user !== null && ACCESS_AREAS.some((area) => canView(user, area)),
  );
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const pending = waits && !ready;
  useEffect(() => {
    if (!pending) return;
    let live = true;
    setFailure(null);
    useMasters
      .getState()
      .load()
      .catch((cause: unknown) => {
        if (live) setFailure({ cause });
      });
    return () => {
      live = false;
    };
  }, [pending, attempt]);
  // The page's own code starts to load once the wait is over. Its boundary sits
  // here, so the frame on screen is swapped for the same frame instead of being
  // hidden under a second one with a second floating button. A page that never
  // waited keeps the shell's boundary, which holds the previous page meanwhile.
  const [waited] = useState(pending);
  const skeleton = <DelayedSkeleton>{routeSkeleton(pathname)}</DelayedSkeleton>;
  if (!pending)
    return waited ? (
      <Suspense fallback={skeleton}>{children}</Suspense>
    ) : (
      children
    );
  if (failure) {
    return (
      <Suspense fallback={skeleton}>
        <CompanyLoadError
          title={title}
          failure={failure.cause}
          onRetry={() => setAttempt((value) => value + 1)}
        />
      </Suspense>
    );
  }
  return skeleton;
}
