import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import { ChevronRight, MonitorSmartphone } from "lucide-react";
import { LoadingButton } from "@/ui/components/loading-button";
import { LeadTile } from "@/ui/components/lead-tile";
import { Badge } from "@/ui/components/ui/badge";
import {
  RegisterBar,
  RegisterCard,
  RegisterTable,
} from "@/ui/components/register-card";
import { CountPillSkeleton } from "@/ui/components/register-chrome";
import { RegisterRowsSkeleton } from "@/ui/components/register-loading";
import { ScreenNotice } from "@/ui/components/screen-notice";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { DeviceRowSkeleton } from "@/ui/components/page-skeletons";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useLoadingDelay } from "@/ui/hooks/use-loading-delay";
import { useRowFocusRecovery } from "@/ui/hooks/use-row-focus-recovery";
import { devicePlatformLabel } from "@kataria-syntex/shared/devices";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth, type Device } from "@kataria-syntex/app-core/store/auth";
import { toastError, toastSuccess } from "@kataria-syntex/app-core/toast";
import { lastActive, platformIcon } from "./device-session-shared";

const loadDeviceInfoDialog = () =>
  import("@/ui/components/device-info-dialog").then((module) => ({
    default: module.DeviceInfoDialog,
  }));
const DeviceInfoDialog = lazy(loadDeviceInfoDialog);
const preloadDeviceInfoDialog = () => {
  void loadDeviceInfoDialog().catch(() => {});
};

/**
 * One confirmed revoke at a time across the list and the details popup, so a
 * wide row Revoke and a popup Revoke can never send overlapping requests.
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
        toastError("Could not revoke device", friendlyError(err));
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
  onDelete,
  revoking,
  revokeLocked,
  expanded,
  phone,
  onInspect,
}: {
  device: Device;
  onDelete: () => void;
  /** This row is the one in flight. */
  revoking: boolean;
  /** A revoke request is in flight. Confirmations stay enabled so focus can
   *  return to the button; the shared guard blocks a second trigger. */
  revokeLocked: boolean;
  /** This device's details popup is open. */
  expanded: boolean;
  phone: boolean;
  onInspect: () => void;
}) {
  const platform = devicePlatformLabel(device.platform);

  const lastSeen = lastActive(device);
  const activity = (
    <time dateTime={device.lastSeenAt} title={lastSeen.exact}>
      {lastSeen.text}
    </time>
  );
  const identity = (
    <button
      type="button"
      className="device-open"
      onPointerEnter={preloadDeviceInfoDialog}
      onFocus={preloadDeviceInfoDialog}
      onClick={onInspect}
      aria-label={`View ${device.label}`}
      aria-haspopup="dialog"
      aria-expanded={expanded}
      data-device-open={device.id}
    >
      <LeadTile ariaHidden>{platformIcon(device.platform)}</LeadTile>
      <span className="device-identity-copy">
        <span className="device-name-line">
          <span className="device-name">{device.label}</span>
          {device.isCurrent && (
            <Badge variant="secondary" className="status-badge">
              This device
            </Badge>
          )}
        </span>
        <span className="device-meta">{platform}</span>
        {phone && (
          <span className="device-last-active">
            <span>Last active</span>
            {activity}
          </span>
        )}
      </span>
      <ChevronRight
        className="device-open-chevron size-(--icon-size)"
        aria-hidden
      />
    </button>
  );
  const action =
    !phone && !device.isCurrent ? (
      <LoadingButton
        variant="destructive-outline"
        size="sm"
        onClick={onDelete}
        disabled={revokeLocked}
        loading={revoking}
        className="device-revoke"
        aria-label={`Revoke ${device.label}`}
      >
        <span>Revoke</span>
      </LoadingButton>
    ) : null;

  return phone ? (
    <li className="device-session">{identity}</li>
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

/**
 * Where focus lands when the popup closes: the device's row, the first row,
 * or the register heading. Scoped to this panel so a hidden Devices work tab
 * can never take focus.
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
    root.querySelector<HTMLElement>("[data-devices-heading]") ??
    true
  );
}

/**
 * Matches the session rows while their first request is pending. Wide layouts
 * load the same devices table skeleton as the route (real `thead`, three
 * rows); phone keeps the session row list.
 */
function DevicesPanelSkeleton({ phone }: { phone: boolean }) {
  if (!phone) {
    return (
      <RegisterRowsSkeleton kind="devices" rows={3} label="Loading devices…" />
    );
  }
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">Loading devices…</span>
      <div aria-hidden>
        {Array.from({ length: 3 }).map((_, i) => (
          <DeviceRowSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}

/** Keeps a standalone retry above any sessions already on screen. */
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
          size="sm"
          onClick={onRetry}
          loading={loading}
        >
          Try again
        </LoadingButton>
      }
    >
      {message}
    </ScreenNotice>
  );
}

/** Signed-in devices list for the Devices page, the surface's one home. */
export function DevicesPanel() {
  const phone = useFormFactor();
  const devices = useAuth((s) => s.devices);
  const refreshDevices = useAuth((s) => s.refreshDevices);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const controller = useRevokeDevice();
  const { revoke, revokingId, dialog } = controller;
  const sectionRef = useRef<HTMLElement>(null);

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
  const showSkeleton = useLoadingDelay(pendingFirstLoad);
  const rows = ordered.map((device) => (
    <DeviceRow
      key={device.id}
      device={device}
      phone={phone}
      revoking={revokingId === device.id}
      revokeLocked={revokingId !== null}
      expanded={infoOpen && selectedId === device.id}
      onDelete={() => {
        void revoke(device).then((revoked) => {
          if (revoked) recoverRowFocus(device.id);
        });
      }}
      onInspect={() => {
        setSelectedId(device.id);
        setInfoOpen(true);
      }}
    />
  ));

  return (
    <>
      <section className="register-section" ref={sectionRef}>
        <RegisterBar
          title={
            <>
              <h2 tabIndex={-1} data-devices-heading>
                Signed-in sessions
              </h2>
              {/* RegisterBar renders a counted pill only, so the loading pill
               * rides in the title slot, the same flex position the count
               * takes once the rows land. */}
              {showSkeleton && <CountPillSkeleton />}
            </>
          }
          count={
            pendingFirstLoad || (loadError && ordered.length === 0)
              ? undefined
              : ordered.length
          }
        />
        {loadError && (
          <LoadErrorNotice
            message={loadError}
            loading={loading}
            onRetry={() => void load()}
          />
        )}
        {(!loadError || ordered.length > 0) && (
          <RegisterCard className="devices-register">
            {showSkeleton ? (
              <DevicesPanelSkeleton phone={phone} />
            ) : ordered.length === 0 ? (
              <Empty className="m-3 border-0 md:m-4">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <MonitorSmartphone aria-hidden />
                  </EmptyMedia>
                  <EmptyTitle>No devices yet</EmptyTitle>
                  <EmptyDescription>
                    Devices appear here once someone signs in on them.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : phone ? (
              <ul className="device-list" aria-label="Devices">
                {rows}
              </ul>
            ) : (
              <RegisterTable label="Devices">
                <table className="data-table device-table">
                  <caption className="sr-only">
                    Devices, current session first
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
        )}
      </section>
      {(infoOpen || selectedId !== null) && (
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
      )}
      {!infoOpen && dialog}
    </>
  );
}
