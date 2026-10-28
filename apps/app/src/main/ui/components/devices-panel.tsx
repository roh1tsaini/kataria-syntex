import { useCallback, useEffect, useRef, useState } from "react";

import { ChevronRight, Globe, Monitor, Smartphone } from "lucide-react";
import { LoadingButton } from "@/ui/components/loading-button";
import { LeadTile } from "@/ui/components/lead-tile";
import { DialogIconButton } from "@/ui/components/icon-button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { Badge } from "@/ui/components/ui/badge";
import {
  RegisterBar,
  RegisterCard,
  RegisterTable,
} from "@/ui/components/register-card";
import { ScreenNotice } from "@/ui/components/screen-notice";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { DeviceRowSkeleton } from "@/ui/components/page-skeletons";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { devicePlatformLabel, fmtRelative } from "@kataria-syntex/shared";
import {
  useAuth,
  type Device,
  toastError,
  toastSuccess,
  friendlyError,
} from "@kataria-syntex/app-core";

function platformIcon(platform: string) {
  if (platform === "android")
    return <Smartphone className="size-5" aria-hidden />;
  if (platform === "web") return <Globe className="size-5" aria-hidden />;
  return <Monitor className="size-5" aria-hidden />;
}

function DeviceRow({
  device,
  onDelete,
  revoking,
  mutationPending,
  phone,
  onInspect,
}: {
  device: Device;
  onDelete: () => void;
  /** This row is the one in flight. */
  revoking: boolean;
  /** Any revoke in this list is in flight. */
  mutationPending: boolean;
  phone: boolean;
  onInspect: () => void;
}) {
  const platform = devicePlatformLabel(device.platform);

  const identity = (
    <button
      type="button"
      className="device-open"
      onClick={onInspect}
      aria-label={`View ${device.label}`}
      aria-haspopup="dialog"
    >
      <LeadTile ariaHidden>{platformIcon(device.platform)}</LeadTile>
      <span className="device-identity-copy">
        <span className="device-name-line">
          <span className="device-name">{device.label}</span>
          {device.isCurrent && <Badge variant="secondary">This device</Badge>}
        </span>
        <span className="device-meta">{platform}</span>
      </span>
      <ChevronRight className="device-open-chevron size-4" aria-hidden />
    </button>
  );
  const activity = (
    <time
      dateTime={device.lastSeenAt}
      title={new Date(device.lastSeenAt).toLocaleString("en-IN")}
    >
      {fmtRelative(device.lastSeenAt)}
    </time>
  );
  const action = !device.isCurrent ? (
    <LoadingButton
      variant="outline"
      size="sm"
      onClick={onDelete}
      disabled={mutationPending}
      loading={revoking}
      className="device-revoke"
      aria-label={`Revoke ${device.label}`}
    >
      <span>Revoke</span>
    </LoadingButton>
  ) : null;

  return phone ? (
    <li className="device-session" aria-label={device.label}>
      {identity}
      <div className="device-session-footer">
        <p className="device-last-active">
          <span>Last active</span>
          {activity}
        </p>
        {action}
      </div>
    </li>
  ) : (
    <tr>
      <td>{identity}</td>
      <td className="device-activity-cell">{activity}</td>
      <td className="device-action-cell">
        {action ?? <span className="sr-only">Current session</span>}
      </td>
    </tr>
  );
}

function DeviceInfoDialog({
  device,
  open,
  onClose,
}: {
  device: Device | null;
  open: boolean;
  onClose: () => void;
}) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  return (
    <Dialog
      open={open && device !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        presentation="form"
        showCloseButton={false}
        className="device-info-dialog"
        initialFocus={titleRef}
      >
        {device && (
          <>
            <DialogHeader className="device-info-header">
              <LeadTile ariaHidden>{platformIcon(device.platform)}</LeadTile>
              <div className="device-identity-copy">
                <DialogTitle ref={titleRef} tabIndex={-1}>
                  {device.label}
                </DialogTitle>
                <DialogDescription>
                  {devicePlatformLabel(device.platform)}
                </DialogDescription>
                {device.isCurrent && (
                  <Badge variant="secondary">This device</Badge>
                )}
              </div>
              <DialogIconButton className="device-info-close" />
            </DialogHeader>
            <dl className="device-info-body">
              <div>
                <dt>Last active</dt>
                <dd>
                  <time dateTime={device.lastSeenAt}>
                    {new Date(device.lastSeenAt).toLocaleString("en-IN", {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                  </time>
                </dd>
              </div>
              {device.userAgent && (
                <div>
                  <dt>Device information</dt>
                  <dd className="device-agent">{device.userAgent}</dd>
                </div>
              )}
            </dl>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Matches the session rows while their first request is pending. */
function DevicesPanelSkeleton() {
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">Loading devices</span>
      {Array.from({ length: 3 }).map((_, i) => (
        <DeviceRowSkeleton key={i} action={i > 0} />
      ))}
    </div>
  );
}

/** One load-failure notice, two placements: standalone when no list is cached,
 *  inline above the rows when a refresh fails with sessions already on screen. */
function LoadErrorNotice({
  message,
  loading,
  onRetry,
}: {
  message: string;
  loading: boolean;
  onRetry: () => void;
}) {
  return (
    <ScreenNotice
      tone="error"
      action={
        <LoadingButton
          variant="outline"
          onClick={onRetry}
          loading={loading}
          className="touch-44"
        >
          Try again
        </LoadingButton>
      }
    >
      {message}
    </ScreenNotice>
  );
}

/** Signed-in sessions list for the Devices page — the surface's one home. */
export function DevicesPanel() {
  const phone = useFormFactor();
  const devices = useAuth((s) => s.devices);
  const refreshDevices = useAuth((s) => s.refreshDevices);
  const deleteDevice = useAuth((s) => s.deleteDevice);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [inspection, setInspection] = useState<{
    id: Device["id"];
    open: boolean;
  } | null>(null);
  // The row whose confirmation is open. Gates every revoke while it is set.
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  // Synchronous guard: a second click in the same tick must not queue a second
  // confirmation (state only gates after a re-render).
  const revokeInFlight = useRef(false);
  const { confirm, dialog } = useConfirm();

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      await refreshDevices();
    } catch (err) {
      setLoadError(friendlyError(err, "Could not load your devices."));
    } finally {
      setLoading(false);
    }
  }, [refreshDevices]);

  useEffect(() => {
    void load();
  }, [load]);

  const onDelete = async (id: string) => {
    if (revokeInFlight.current) return;
    revokeInFlight.current = true;
    setConfirmingId(id);
    try {
      const device = devices.find((d) => d.id === id);
      const label = device?.label ?? "this device";
      const ok = await confirm({
        title: `Revoke ${label}?`,
        description: `The session on ${label} ends now, and the device can sign in again.`,
        confirmLabel: "Revoke",
        destructive: true,
      });
      if (!ok) return;
      setDeletingId(id);
      await deleteDevice(id);
      toastSuccess("Device session ended.");
    } catch (err) {
      toastError("Could not revoke device", friendlyError(err));
    } finally {
      revokeInFlight.current = false;
      setConfirmingId(null);
      setDeletingId(null);
    }
  };

  // The session you are on stays at the top; everything else reads newest
  // first (the API lists them most-recent-first).
  const ordered = [...devices].sort((a, b) =>
    a.isCurrent === b.isCurrent ? 0 : a.isCurrent ? -1 : 1,
  );
  const showSkeleton = loading && devices.length === 0;
  const mutationPending = deletingId !== null || confirmingId !== null;
  const inspecting =
    devices.find((device) => device.id === inspection?.id) ?? null;
  const rows = ordered.map((device) => (
    <DeviceRow
      key={device.id}
      device={device}
      phone={phone}
      revoking={deletingId === device.id}
      mutationPending={mutationPending}
      onDelete={() => void onDelete(device.id)}
      onInspect={() => setInspection({ id: device.id, open: true })}
    />
  ));

  return (
    <>
      <RegisterCard className="devices-register">
        <RegisterBar
          title={<h2>Signed-in sessions</h2>}
          count={showSkeleton ? undefined : ordered.length}
        />
        {loadError && ordered.length > 0 && (
          <div className="px-4 pt-4 md:px-5">
            <LoadErrorNotice
              message={loadError}
              loading={loading}
              onRetry={() => void load()}
            />
          </div>
        )}
        {loadError && ordered.length === 0 ? (
          <div className="px-4 py-4 md:px-5">
            <LoadErrorNotice
              message={loadError}
              loading={loading}
              onRetry={() => void load()}
            />
          </div>
        ) : showSkeleton ? (
          <DevicesPanelSkeleton />
        ) : ordered.length === 0 ? (
          <Empty className="m-4 w-auto">
            <EmptyHeader>
              <EmptyTitle>No devices yet</EmptyTitle>
              <EmptyDescription>
                Approve a new device to sign in on it.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : phone ? (
          <ul className="device-list" aria-label="Signed-in sessions">
            {rows}
          </ul>
        ) : (
          <RegisterTable label="Signed-in sessions">
            <table className="data-table device-table">
              <caption className="sr-only">
                Signed-in devices, current session first
              </caption>
              <thead>
                <tr>
                  <th scope="col">Device</th>
                  <th scope="col" className="device-activity-column">
                    Last active
                  </th>
                  <th scope="col" className="device-action-column">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>{rows}</tbody>
            </table>
          </RegisterTable>
        )}
      </RegisterCard>
      <DeviceInfoDialog
        device={inspecting}
        open={inspection?.open ?? false}
        onClose={() =>
          setInspection((current) =>
            current ? { ...current, open: false } : null,
          )
        }
      />
      {dialog}
    </>
  );
}
