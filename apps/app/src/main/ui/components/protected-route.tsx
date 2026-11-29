import { type ReactNode } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { useAuth } from "@kataria-syntex/app-core";
import { Skeleton } from "@/ui/components/motion";
import { ShellBootSkeleton } from "@/ui/components/page-skeletons";
import { safeNextPath } from "@kataria-syntex/shared/next-path";

function Splash() {
  return (
    <div
      role="status"
      aria-label="Loading app"
      // Starts below the desktop title-bar controls.
      className="mx-auto flex min-h-dvh max-w-(--content-max) flex-col gap-6 p-(--gutter) pt-[calc(var(--gutter)+max(var(--safe-area-inset-top),var(--chrome-top-inset)))]"
    >
      <Skeleton className="h-(--app-bar-h) w-full" />
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

export function ProtectedRoute({ children }: { children: ReactNode }) {
  const status = useAuth((s) => s.status);
  if (status === "loading") {
    return <ShellBootSkeleton />;
  }
  if (status === "guest") return <Navigate to="/auth" replace />;
  return <>{children}</>;
}

/** Sign-in-only surface. A signed-in user who lands on `/auth` (back button,
 * stale bookmark, a QR deep link that already completed) goes straight on —
 * with the `?next=` destination when the link carried one. */
export function GuestRoute({ children }: { children: ReactNode }) {
  const status = useAuth((s) => s.status);
  const [params] = useSearchParams();
  const role = useAuth((s) => s.user?.role);
  if (status === "loading") {
    return <Splash />;
  }
  if (
    status === "authed" &&
    !(role === "super_admin" && params.get("mode") === "owner-setup")
  ) {
    return <Navigate to={safeNextPath(params.get("next"))} replace />;
  }
  return <>{children}</>;
}
