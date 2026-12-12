import { useEffect, useRef, useState } from "react";
import { Clock, Info, ShieldCheck } from "lucide-react";
import { useScrollEdgeFade } from "@/ui/lib/scroll-edge-fades";
import { LoadingButton } from "@/ui/components/loading-button";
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
import { DialogIconButton } from "@/ui/components/dialog-icon-button";
import { devicePlatformLabel } from "@kataria-syntex/shared/devices";
import { useAuth, type Device } from "@kataria-syntex/app-core/store/auth";
import {
  lastActive,
  platformIcon,
  type RevokeController,
} from "./device-session-shared";
import "./device-info-dialog.css";

/**
 * Details for one signed-in device. A centered popup on wide layouts and the
 * floating bottom island on phones (`presentation="form"`), with Revoke for
 * any session other than the one in use.
 */
export function DeviceInfoDialog({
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
  // The facts scroll inside the popup on a short window, so that viewport
  // states its own edge fade.
  const factsRef = useRef<HTMLDivElement>(null);
  useScrollEdgeFade(factsRef);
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
                    <Badge variant="secondary" className="status-badge">
                      This device
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="status-badge">
                      Signed in
                    </Badge>
                  )}
                </DialogDescription>
              </div>
              <DialogIconButton
                className="device-popup-close"
                disabled={revoking}
              />
            </DialogHeader>
            <div
              ref={factsRef}
              className="device-popup-body scroll-edge-fade-y"
            >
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
            <DialogFooter className="ui-responsive-footer device-popup-footer">
              {!device.isCurrent && (
                <LoadingButton
                  variant="destructive-outline"
                  loading={revokingId === device.id}
                  disabled={revoking}
                  className="device-popup-revoke"
                  aria-label={`Revoke ${device.label}`}
                  onClick={() => void onRevoke()}
                >
                  <span>Revoke</span>
                </LoadingButton>
              )}
              <DialogClose
                disabled={revoking}
                render={
                  <Button variant="outline" className="device-popup-done" />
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
