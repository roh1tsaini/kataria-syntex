import { useQuery } from "@tanstack/react-query";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { fmtRelativeTime } from "@kataria-syntex/app-core/format-date";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastError, toastSuccess } from "@kataria-syntex/app-core/toast";
import { devicePlatformLabel } from "@kataria-syntex/shared/devices";
import type { ManagedDevice, ManagedUser } from "@kataria-syntex/shared/users";
import { registerAccountKey } from "@/lib/query";
import { signOutUserDevice, userDevicesQuery } from "@/lib/users-queries";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { platformIcon } from "@/ui/components/device-session-shared";
import { SettingsTile } from "@/ui/components/settings-group";
import { SettingsRowsSkeleton } from "@/ui/components/settings-rows-skeleton";
import { Button } from "@/ui/components/ui/button";
import { LoadErrorNotice } from "@/ui/components/ui/load-error-notice";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";

/** The person's signed-in devices, in the Connected devices list pattern. */
export function UserDevices({ user }: { user: ManagedUser }) {
  const account = useAuth((state) => registerAccountKey(state.user));
  const query = useQuery(userDevicesQuery(account, user.id));
  const { confirm, dialog } = useConfirm();

  const signOut = (device: ManagedDevice) => {
    void confirm({
      title: `Sign out ${device.label}?`,
      description: `The session on ${device.label} ends now, and ${user.name} can sign in again.`,
      confirmLabel: "Sign out",
      destructive: true,
      onConfirm: async () => {
        try {
          await signOutUserDevice(user.id, device.id);
          toastSuccess("Device signed out");
        } catch (error) {
          toastError("Could not sign out the device", friendlyError(error));
          throw error;
        }
      },
    });
  };

  if (query.isError)
    return (
      <LoadErrorNotice
        message={friendlyError(query.error, "Could not load the devices.")}
        busy={query.isFetching}
        onRetry={() => void query.refetch()}
      />
    );
  if (!query.data)
    return (
      <DelayedSkeleton>
        <SettingsRowsSkeleton
          rows={2}
          action
          twoLine
          label="Loading devices…"
        />
      </DelayedSkeleton>
    );
  return (
    <>
      {query.data.length === 0 ? (
        <div className="settings-list">
          <p className="settings-list-empty">Not signed in on any device.</p>
        </div>
      ) : (
        <ul className="settings-list" aria-label="Signed-in devices">
          {query.data.map((device) => (
            <li key={device.id} className="settings-list-row">
              <SettingsTile>{platformIcon(device.platform)}</SettingsTile>
              <div className="settings-list-main">
                <p className="settings-list-title">{device.label}</p>
                <p className="settings-list-meta">
                  {devicePlatformLabel(device.platform)} · Last active{" "}
                  {
                    fmtRelativeTime(device.lastSeenAt, {
                      freshLabel: "just now",
                    }).text
                  }
                </p>
              </div>
              <div className="settings-list-actions">
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={`Sign out ${device.label}`}
                  onClick={() => signOut(device)}
                >
                  Sign out
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {dialog}
    </>
  );
}
