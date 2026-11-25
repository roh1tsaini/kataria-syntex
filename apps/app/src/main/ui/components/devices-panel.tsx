import { useCallback, useEffect, useRef, useState } from "react";

import {
  ChevronRight,
  Clock,
  Globe,
  Info,
  Monitor,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import { LoadingButton } from "@/ui/components/loading-button";
import { LeadTile } from "@/ui/components/lead-tile";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { DialogIconButton } from "@/ui/components/icon-button";
import {
  RegisterBar,
  RegisterCard,
  RegisterTable,
} from "@/ui/components/register-card";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Empty, EmptyHeader, EmptyTitle } from "@/ui/components/ui/empty";
import { DeviceRowSkeleton } from "@/ui/components/page-skeletons";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { devicePlatformLabel } from "@kataria-syntex/shared";
import {
  fmtRelativeTime,
  useAuth,
  type Device,
  toastError,
  toastSuccess,
  friendlyError,
} from "@kataria-syntex/app-core";
import "./device-info-dialog.css";

const DESTRUCTIVE_OUTLINE =
  "border-destructive/40 text-destructive hover:border-destructive/60 hover:bg-(--destructive-soft) hover:text-destructive active:bg-(--destructive-active)";

function platformIcon(platform: string, className = "size-5") {
  if (platform === "android")
    return <Smartphone className={className} aria-hidden />;
  if (platform === "web") return <Globe className={className} aria-hidden />;
  return <Monitor className={className} aria-hidden />;
}

function lastActive(device: Device) {
  return fmtRelativeTime(device.lastSeenAt, { freshLabel: "Active now" });
}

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
        toastSuccess("Device session ended.");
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

type RevokeController = ReturnType<typeof useRevokeDevice>;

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

  const identity = (
    <button
      type="button"
      className="device-open"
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
          {device.isCurrent && <Badge variant="secondary">This device</Badge>}
        </span>
        <span className="device-meta">{platform}</span>
      </span>
      <ChevronRight className="device-open-chevron size-4" aria-hidden />
    </button>
  );
  const lastSeen = lastActive(device);
  const activity = (
    <time dateTime={device.lastSeenAt} title={lastSeen.exact}>
      {lastSeen.text}
    </time>
  );
  const action =
    !phone && !device.isCurrent ? (
      <LoadingButton
        variant="outline"
        size="sm"
        onClick={onDelete}
        disabled={revokeLocked}
        loading={revoking}
        className={`device-revoke ${DESTRUCTIVE_OUTLINE}`}
        aria-label={`Revoke ${device.label}`}
      >
        <span>Revoke</span>
      </LoadingButton>
    ) : null;

  return phone ? (
    <li className="device-session">
      {identity}
      <div className="device-session-footer">
        <p className="device-last-active">
          <span>Last active</span>
          {activity}
        </p>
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
 * Details for one signed-in device. A centered popup on wide layouts and the
 * floating bottom island on phones (`presentation="form"`), with Revoke for
 * any session other than the one in use.
 */
function DeviceInfoDialog({
  deviceId,
  open,
  onOpenChange,
  onClosed,
  controller,
  focusTarget,
}: {
  deviceId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onClosed: () => void;
  /** The panel's single revoke guard, shared with the wide row buttons. */
  controller: RevokeController;
  focusTarget: () => HTMLElement | true;
}) {
  const live = useAuth((s) =>
    deviceId ? (s.devices.find((d) => d.id === deviceId) ?? null) : null,
  );
  // Keep the last known device on screen while the popup animates out after
  // its session is revoked or disappears from a refreshed list.
  const [shown, setShown] = useState<Device | null>(null);
  if (live && live !== shown) setShown(live);
  const device = live ?? shown;
  const titleRef = useRef<HTMLHeadingElement>(null);
  const { revoke, revokingId, confirmingId, inFlight, dialog } = controller;
  const revoking = revokingId !== null;

  // A refreshed list that no longer has this device closes the popup once no
  // confirmation or request is pending; it re-runs when either settles.
  useEffect(() => {
    if (
      open &&
      deviceId &&
      !live &&
      revokingId === null &&
      confirmingId === null
    )
      onOpenChange(false);
  }, [open, deviceId, live, revokingId, confirmingId, onOpenChange]);

  const onRevoke = async () => {
    if (!device) return;
    if (await revoke(device)) onOpenChange(false);
  };

  const lastSeen = device ? lastActive(device) : null;

  return (
    <Dialog
      open={open && device !== null}
      onOpenChange={(next) => {
        if (!next && inFlight.current) return;
        onOpenChange(next);
      }}
      onOpenChangeComplete={(next) => {
        if (!next) {
          setShown(null);
          onClosed();
        }
      }}
    >
      <DialogContent
        presentation="form"
        showCloseButton={false}
        className="device-popup"
        initialFocus={titleRef}
        finalFocus={focusTarget}
      >
        {device && lastSeen && (
          <>
            <DialogHeader className="device-popup-header">
              <span className="device-popup-tile" aria-hidden>
                {platformIcon(device.platform, "size-6")}
              </span>
              <div className="device-popup-heading">
                <DialogTitle ref={titleRef} tabIndex={-1}>
                  {device.label}
                </DialogTitle>
                <DialogDescription className="device-popup-subtitle">
                  <span>{devicePlatformLabel(device.platform)}</span>
                  {device.isCurrent ? (
                    <Badge variant="secondary">This device</Badge>
                  ) : (
                    <Badge variant="outline">Signed in</Badge>
                  )}
                </DialogDescription>
              </div>
              <DialogIconButton
                className="device-popup-close"
                disabled={revoking}
              />
            </DialogHeader>
            <div className="device-popup-body">
              <dl className="device-popup-facts">
                <div className="device-popup-fact">
                  <Clock className="device-popup-fact-icon" aria-hidden />
                  <dt>Last active</dt>
                  <dd>
                    <time
                      dateTime={device.lastSeenAt}
                      className="device-popup-primary"
                    >
                      {lastSeen.text}
                    </time>
                    <span className="device-popup-secondary">
                      {lastSeen.exact}
                    </span>
                  </dd>
                </div>
                {device.userAgent && (
                  <div className="device-popup-fact">
                    <Info className="device-popup-fact-icon" aria-hidden />
                    <dt>Device details</dt>
                    <dd>
                      <span className="device-popup-agent">
                        {device.userAgent}
                      </span>
                    </dd>
                  </div>
                )}
              </dl>
              {device.isCurrent && (
                <p className="device-popup-note">
                  <ShieldCheck aria-hidden />
                  <span>
                    You are using this device now, so its session can&apos;t be
                    revoked here.
                  </span>
                </p>
              )}
            </div>
            <DialogFooter className="device-popup-footer">
              {!device.isCurrent && (
                <LoadingButton
                  variant="outline"
                  loading={revokingId === device.id}
                  disabled={revoking}
                  className={`device-popup-revoke ${DESTRUCTIVE_OUTLINE}`}
                  aria-label={`Revoke ${device.label}`}
                  onClick={() => void onRevoke()}
                >
                  <span>Revoke</span>
                </LoadingButton>
              )}
              <DialogClose
                disabled={revoking}
                render={
                  <Button variant="secondary" className="device-popup-done" />
                }
              >
                Done
              </DialogClose>
            </DialogFooter>
          </>
        )}
        {/* The confirmation stacks inside the popup while it is open. */}
        {open && dialog}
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

/** Signed-in devices list for the Devices page — the surface's one home. */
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
  const showSkeleton = loading && devices.length === 0;
  const rows = ordered.map((device) => (
    <DeviceRow
      key={device.id}
      device={device}
      phone={phone}
      revoking={revokingId === device.id}
      revokeLocked={revokingId !== null}
      expanded={infoOpen && selectedId === device.id}
      onDelete={() => void revoke(device)}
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
            <h2 tabIndex={-1} data-devices-heading className="outline-none">
              Signed-in sessions
            </h2>
          }
          count={
            showSkeleton || (loadError && ordered.length === 0)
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
              <DevicesPanelSkeleton />
            ) : ordered.length === 0 ? (
              <Empty className="m-4 w-auto">
                <EmptyHeader>
                  <EmptyTitle>No devices yet</EmptyTitle>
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
      <DeviceInfoDialog
        deviceId={selectedId}
        open={infoOpen}
        onOpenChange={setInfoOpen}
        onClosed={clearSelection}
        controller={controller}
        focusTarget={focusTarget}
      />
      {!infoOpen && dialog}
    </>
  );
}
