import { useState } from "react";
import { Link } from "react-router-dom";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastError } from "@kataria-syntex/app-core/toast";
import { Button } from "@/ui/components/ui/button";
import { LoadingButton } from "@/ui/components/loading-button";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";

/** Keep account actions usable while the owner has not assigned work access. */
export function AccountAccess() {
  const logout = useAuth((state) => state.logout);
  const [leaving, setLeaving] = useState(false);
  async function signOut() {
    if (leaving) return;
    setLeaving(true);
    try {
      await logout();
    } catch (error) {
      toastError("Could not sign out", friendlyError(error));
    } finally {
      setLeaving(false);
    }
  }
  return (
    <main className="min-h-dvh px-(--gutter) pt-[calc(var(--space-section)+max(var(--safe-area-inset-top),var(--chrome-top-inset)))] pb-[calc(var(--space-section)+var(--keyboard-inset,0px))]">
      <PageLayout width="compact">
        <PageHeader
          title="Account access"
          description="No work access is assigned. Ask the owner to choose a work role for your account."
        />
        <div className="flex flex-wrap gap-3">
          <Button
            variant="outline"
            render={<Link to="/settings?section=devices" />}
            nativeButton={false}
          >
            Devices
          </Button>
          <Button
            variant="outline"
            render={<Link to="/settings" />}
            nativeButton={false}
          >
            Settings
          </Button>
          <LoadingButton
            variant="outline"
            loading={leaving}
            onClick={() => void signOut()}
          >
            Sign out
          </LoadingButton>
        </div>
      </PageLayout>
    </main>
  );
}
