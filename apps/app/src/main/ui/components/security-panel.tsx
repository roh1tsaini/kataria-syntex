import { useState } from "react";
import { friendlyError, toastError, useAuth } from "@kataria-syntex/app-core";
import { LogOut } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "./ui/button";
import { StaffPanel } from "./staff-panel";

export function SecurityPanel() {
  const user = useAuth((state) => state.user);
  const logout = useAuth((state) => state.logout);
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  if (!user) return null;
  const role =
    user.role === "super_admin"
      ? "Super Admin"
      : user.role === "admin"
        ? "Admin"
        : "Packer";

  async function signOut() {
    setBusy(true);
    try {
      await logout();
      navigate("/auth", { replace: true });
    } catch (error) {
      toastError("Could not log out", friendlyError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-5 pt-3">
      <div>
        <p className="font-medium">Your access: {role}</p>
        <p className="text-sm text-muted-foreground">
          Manage your signed-in devices on the Devices page.
        </p>
        <Link className="text-sm text-primary underline" to="/devices">
          Devices
        </Link>
      </div>
      {user.role === "super_admin" && (
        <>
          <p className="text-sm text-muted-foreground">
            To replace your authenticator, use the private Telegram recovery
            flow with /recover.
          </p>
          <Link
            className="text-sm text-primary underline"
            to="/auth?mode=owner-setup"
          >
            Replace authenticator
          </Link>
          <StaffPanel
            userId={user.id}
            permissionVersion={user.permissionVersion}
          />
        </>
      )}
      <div>
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => void signOut()}
        >
          <LogOut aria-hidden />
          {busy ? "Logging out…" : "Log out"}
        </Button>
      </div>
    </div>
  );
}
