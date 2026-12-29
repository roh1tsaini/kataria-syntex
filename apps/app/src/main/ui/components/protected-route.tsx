import { type ReactNode } from "react";
import { Navigate, useLocation, useSearchParams } from "react-router-dom";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { ShellBootSkeleton } from "@/ui/components/shell-boot-skeleton";
import { safeNextPath } from "@kataria-syntex/shared/next-path";

export function ProtectedRoute({ children }: { children: ReactNode }) {
  const status = useAuth((s) => s.status);
  const location = useLocation();
  if (status === "loading") {
    return <ShellBootSkeleton />;
  }
  if (status === "guest") {
    const destination = `${location.pathname}${location.search}${location.hash}`;
    const target =
      destination === "/" || destination === ""
        ? "/auth"
        : `/auth?next=${encodeURIComponent(destination)}`;
    return <Navigate to={target} replace />;
  }
  return <>{children}</>;
}

/** Sign-in-only surface. A signed-in user who lands on `/auth` (back button,
 * stale bookmark, a QR deep link that already completed) goes straight on,
 * with the `?next=` destination when the link carried one. */
export function GuestRoute({ children }: { children: ReactNode }) {
  const status = useAuth((s) => s.status);
  const [params] = useSearchParams();
  // While auth resolves, the page itself renders the sign-in skeleton, so
  // the boot shows one skeleton tree: a second skeleton here would keep the
  // Suspense fallback tree mounted beside it during the reveal.
  if (status === "loading") {
    return <>{children}</>;
  }
  if (status === "authed") {
    return <Navigate to={safeNextPath(params.get("next"))} replace />;
  }
  return <>{children}</>;
}
