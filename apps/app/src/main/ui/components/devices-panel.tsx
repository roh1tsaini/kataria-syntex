import { Suspense, useCallback, useEffect, useRef, useState } from "react";

import { QrCode } from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth, type Device } from "@kataria-syntex/app-core/store/auth";
import { toastError, toastSuccess } from "@kataria-syntex/app-core/toast";
import { devicePlatformLabel } from "@kataria-syntex/shared/devices";
import { lazyRoute } from "@/lib/lazy-route";
import { warmLater } from "@/lib/warm-code";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { MoreMenu, type MoreMenuItem } from "@/ui/components/more-menu";
import {
  SettingsActionRow,
  SettingsGroup,
  SettingsTile,
} from "@/ui/components/settings-group";
import {
  DEVICES_LIST,
  DeviceRowsSkeleton,
} from "@/ui/components/settings-rows-skeleton";
import { Badge } from "@/ui/components/ui/badge";
import { LazyLoadBoundary } from "@/ui/components/ui/lazy-boundary";
import { LazyOverlayError } from "@/ui/components/ui/lazy-overlay-error";
import { LoadErrorNotice } from "@/ui/components/ui/load-error-notice";
import { useTooltip } from "@/ui/components/ui/tooltip";
import { rememberLoadedRows } from "@/ui/lib/loaded-shape";
import { useRowFocusRecovery } from "@/ui/hooks/use-row-focus-recovery";
import { lastActive, platformIcon } from "./device-session-shared";

let deviceInfoLoaded = false;
const loadDeviceInfoDialog = () =>
  import("@/ui/components/device-info-dialog").then((module) => {
    deviceInfoLoaded = true;
    return { default: module.DeviceInfoDialog };
  });
const DeviceInfoDialog = lazyRoute(loadDeviceInfoDialog);
warmLater(DeviceInfoDialog.preload);
const preloadDeviceInfoDialog = () => {
  void DeviceInfoDialog.preload().catch(() => {});
};

/**
 * One confirmed revoke at a time across the list and the details popup, so a
 * row Revoke and a popup Revoke can never send overlapping requests.
 */
function useRevokeDevice() {
  const deleteDevice = useAuth((s) => s.deleteDevice);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  // Synchronous guard: a second click in the same tick must not queue a second
  // confirmation (state only gates after a re-render).
  const inFlight = useRef(false);
  const { confirm, dialog } = useConfirm();

  const revoke = useCallback(
    async (device: Device): Promise<boolean> => {
      if (device.isCurrent || inFlight.current) return false;
      inFlight.current = true;
      setConfirmingId(device.id);
      try {
        const ok = await confirm({
          title: `Revoke ${device.label}?`,
          description: `The session on ${device.label} ends now, and the device can sign in again.`,
          confirmLabel: "Revoke",
          destructive: true,
        });
        if (!ok) return false;
        // A refresh while the confirmation was open may have removed it.
        const stillListed = useAuth
          .getState()
          .devices.some((d) => d.id === device.id);
        if (!stillListed) return false;
        setRevokingId(device.id);
        await deleteDevice(device.id);
        toastSuccess("Device signed out");
        return true;
      } catch (err) {
        toastError("Could not sign out the device", friendlyError(err));
        return false;
      } finally {
        inFlight.current = false;
        setConfirmingId(null);
        setRevokingId(null);
      }
    },
    [confirm, deleteDevice],
  );

  return { revoke, revokingId, confirmingId, inFlight, dialog };
}

function DeviceRow({
  device,
  index,
  onDelete,
  revoking,
  revokeLocked,
  inspectPending,
  onInspect,
}: {
  device: Device;
  /** Position in the ordered list, so focus recovery finds the row again. */
  index: number;
  onDelete: () => void;
  /** This row is the one in flight. */
  revoking: boolean;
  /** A revoke is in flight on another row; this one waits its turn. */
  revokeLocked: boolean;
  /** Device details dialog code is still loading after pressing Details. */
  inspectPending: boolean;
  onInspect: () => void;
}) {
  const lastSeen = lastActive(device);
  const lastSeenTooltip = useTooltip(lastSeen.exact);
  const menuItems: MoreMenuItem[] = [
    {
      id: "details",
      label: "Details",
      onSelect: onInspect,
    },
    ...(!device.isCurrent
      ? [
          {
            id: "revoke",
            label: "Revoke",
            destructive: true,
            disabled: revokeLocked,
            onSelect: onDelete,
          } satisfies MoreMenuItem,
        ]
      : []),
  ];
  return (
    <li
      className="settings-list-row"
      data-index={index}
      data-device-open={device.id}
    >
      <SettingsTile>{platformIcon(device.platform)}</SettingsTile>
      <div className="settings-list-main">
        <p className="settings-list-title flex flex-wrap items-center gap-x-(--space-inline) gap-y-(--space-unit)">
          <span className="min-w-0">{device.label}</span>
          {device.isCurrent && (
            <Badge variant="secondary" className="status-badge">
              This device
            </Badge>
          )}
        </p>
        <p className="settings-list-meta">
          {devicePlatformLabel(device.platform)} ·{" "}
          {lastSeen.active ? "" : "Last active "}
          <time dateTime={device.lastSeenAt} {...lastSeenTooltip}>
            {lastSeen.text}
          </time>
        </p>
      </div>
      <div className="settings-list-actions">
        <span
          onPointerEnter={preloadDeviceInfoDialog}
          onFocus={preloadDeviceInfoDialog}
        >
          <MoreMenu
            items={menuItems}
            label={`Actions for ${device.label}`}
            disabled={revoking}
            loading={inspectPending}
            quiet
          />
        </span>
      </div>
    </li>
  );
}

/**
 * Where focus lands when the popup closes: the device's row, the first row,
 * or the section heading. Scoped to this panel so a hidden Settings pane can
 * never take focus.
 */
function deviceFocusTarget(
  root: HTMLElement | null,
  id: string | null,
): HTMLElement | true {
  if (!root) return true;
  const row = id
    ? root.querySelector<HTMLElement>(`[data-device-open="${CSS.escape(id)}"]`)
    : null;
  return (
    row ??
    root.querySelector<HTMLElement>("[data-device-open]") ??
    root.querySelector<HTMLElement>("#devices-heading") ??
    true
  );
}

/**
 * The Connected devices section of Settings: one signed-in session per row,
 * the current device first. A 3-dot menu on each row opens Details or Revoke;
 * Revoke ends a session after one confirmation. The Sign in device action
 * hands back to Settings, which opens the QR approval dialog over this pane.
 */
export function DevicesPanel({
  onSignInDevice,
  onSignInDevicePreload,
  signInDeviceBusy = false,
}: {
  /** Wired by Settings to the QR approval dialog. */
  onSignInDevice?: () => void;
  onSignInDevicePreload?: () => void;
  signInDeviceBusy?: boolean;
}) {
  const devices = useAuth((s) => s.devices);
  const refreshDevices = useAuth((s) => s.refreshDevices);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const [pendingInfoId, setPendingInfoId] = useState<string | null>(null);
  const [infoRetry, setInfoRetry] = useState(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const controller = useRevokeDevice();
  const { revoke, revokingId, dialog } = controller;
  const sectionRef = useRef<HTMLElement>(null);

  const openDetails = useCallback(
    (deviceId: string) => {
      if (deviceInfoLoaded) {
        setSelectedId(deviceId);
        setInfoOpen(true);
        return;
      }
      if (pendingInfoId !== null) return;
      setPendingInfoId(deviceId);
      void DeviceInfoDialog.preload()
        .then(() => {
          if (!mountedRef.current) return;
          setSelectedId(deviceId);
          setInfoOpen(true);
        })
        .catch(() => {
          if (!mountedRef.current) return;
          setSelectedId(deviceId);
          setInfoOpen(true);
        })
        .finally(() => {
          if (mountedRef.current) setPendingInfoId(null);
        });
    },
    [pendingInfoId],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      await refreshDevices();
      setLoadError(null);
    } catch (err) {
      setLoadError(friendlyError(err, "Could not load your devices."));
    } finally {
      setLoading(false);
    }
  }, [refreshDevices]);

  useEffect(() => {
    void load();
  }, [load]);

  const clearSelection = useCallback(() => setSelectedId(null), []);
  const focusTarget = useCallback(
    () => deviceFocusTarget(sectionRef.current, selectedId),
    [selectedId],
  );

  // The session you are on stays at the top; everything else reads newest
  // first (the API lists them most-recent-first).
  const ordered = [...devices].sort((a, b) =>
    a.isCurrent === b.isCurrent ? 0 : a.isCurrent ? -1 : 1,
  );
  const { recoverRowFocus } = useRowFocusRecovery(ordered, sectionRef);
  const pendingFirstLoad = loading && devices.length === 0;
  const held = loading ? undefined : devices.length;
  useEffect(() => {
    if (held !== undefined) rememberLoadedRows(DEVICES_LIST, held);
  }, [held]);

  return (
    <>
      <div className="settings-stack">
        {onSignInDevice && (
          <SettingsGroup>
            <SettingsActionRow
              id="setting-sign-in-device"
              icon={<QrCode />}
              label="Sign in device"
              hint="Scan its QR code or type its code."
              busy={signInDeviceBusy}
              onPointerEnter={onSignInDevicePreload}
              onFocus={onSignInDevicePreload}
              onClick={onSignInDevice}
            />
          </SettingsGroup>
        )}
        <section
          id="setting-devices"
          className="settings-group"
          aria-labelledby="devices-heading"
          ref={sectionRef}
        >
          <div className="settings-group-head">
            <h2
              id="devices-heading"
              tabIndex={-1}
              className="settings-group-title outline-none"
            >
              Signed-in devices
            </h2>
          </div>
          {pendingFirstLoad && !loadError && <DeviceRowsSkeleton />}
          {loadError && (
            <LoadErrorNotice
              message={loadError}
              busy={loading}
              onRetry={() => void load()}
            />
          )}
          {!pendingFirstLoad && !loadError && ordered.length === 0 && (
            <div className="settings-list">
              <p className="settings-list-empty">No devices yet</p>
            </div>
          )}
          {ordered.length > 0 && (
            <ul className="settings-list" aria-label="Signed-in devices">
              {ordered.map((device, index) => (
                <DeviceRow
                  key={device.id}
                  device={device}
                  index={index}
                  revoking={revokingId === device.id}
                  revokeLocked={revokingId !== null}
                  inspectPending={pendingInfoId === device.id}
                  onDelete={() => {
                    void revoke(device).then((revoked) => {
                      if (revoked) recoverRowFocus(device.id);
                    });
                  }}
                  onInspect={() => openDetails(device.id)}
                />
              ))}
            </ul>
          )}
        </section>
      </div>
      {(infoOpen || selectedId !== null) && (
        <LazyLoadBoundary
          resetKey={infoRetry}
          fallback={
            <LazyOverlayError
              open={infoOpen}
              onOpenChange={(open) => {
                if (!open) {
                  setInfoOpen(false);
                  clearSelection();
                }
              }}
              title="Device details"
              onRetry={() => setInfoRetry((value) => value + 1)}
            />
          }
        >
          <Suspense fallback={null}>
            <DeviceInfoDialog
              deviceId={selectedId}
              open={infoOpen}
              onOpenChange={setInfoOpen}
              onClosed={clearSelection}
              controller={controller}
              focusTarget={focusTarget}
            />
          </Suspense>
        </LazyLoadBoundary>
      )}
      {!infoOpen && dialog}
    </>
  );
}
