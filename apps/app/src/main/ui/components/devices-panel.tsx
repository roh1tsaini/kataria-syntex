import { useCallback, useEffect, useRef, useState } from "react";

import { Globe, Monitor, Smartphone, Trash2 } from "lucide-react";
import { QrApproveDialog } from "@/ui/components/qr-approve-dialog";
import { MorphChevron, MorphPanel } from "@/ui/components/ui/disclosure";
import { Button } from "@/ui/components/ui/button";
import { Badge } from "@/ui/components/ui/badge";
import { CardContent } from "@/ui/components/ui/card";
import { RegisterBar, RegisterCard } from "@/ui/components/register-card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { Stagger, StaggerItem } from "@/ui/components/motion";
import { DeviceRowSkeleton } from "@/ui/components/page-skeletons";
import { useConfirm } from "@/ui/components/confirm-dialog";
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
    return <Smartphone className="size-[18px]" aria-hidden />;
  if (platform === "web") return <Globe className="size-[18px]" aria-hidden />;
  return <Monitor className="size-[18px]" aria-hidden />;
}

/** One session row: what it is, when it was last used, and the one action that
 * matters (revoke). The raw user-agent sits behind a disclosure — it is
 * diagnostic, not part of the decision. */
function DeviceRow({
  device,
  onDelete,
  revoking,
  mutationPending,
}: {
  device: Device;
  onDelete: () => void;
  /** This row is the one in flight. */
  revoking: boolean;
  /** Any revoke in this list is in flight. */
  mutationPending: boolean;
}) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const platform = devicePlatformLabel(device.platform);

  return (
    <div className="flex items-start gap-3 border-b border-border/65 px-4 py-3.5 last:border-b-0 sm:px-5">
      <span className="content-icon-tile size-9 rounded-lg">
        {platformIcon(device.platform)}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="truncate text-meta font-semibold">
            {device.label}
          </span>
          {device.isCurrent && (
            <Badge
              variant="outline"
              className="border-primary/25 bg-primary/10 text-primary"
            >
              This device
            </Badge>
          )}
        </div>
        <div className="mt-0.5 text-xs tabular-nums text-muted-foreground">
          {platform} · {fmtRelative(device.lastSeenAt)}
        </div>
        {device.userAgent && (
          <>
            <Button
              variant="ghost"
              type="button"
              id={`device-details-trigger-${device.id}`}
              onClick={() => setDetailsOpen((v) => !v)}
              aria-expanded={detailsOpen}
              aria-controls={`device-details-${device.id}`}
              className="-ml-2 mt-1 w-fit max-w-full justify-start gap-1 px-2 text-meta text-muted-foreground"
            >
              <MorphChevron open={detailsOpen} className="size-3.5" />
              <span className="truncate">Technical details</span>
            </Button>
            <MorphPanel
              id={`device-details-${device.id}`}
              role="region"
              aria-labelledby={`device-details-trigger-${device.id}`}
              open={detailsOpen}
            >
              <p className="mt-1 break-all font-mono text-[11px] leading-relaxed text-muted-foreground/80">
                {device.userAgent}
              </p>
            </MorphPanel>
          </>
        )}
      </div>
      {!device.isCurrent && (
        <>
          <Button
            variant="ghost"
            size="icon"
            onClick={onDelete}
            disabled={mutationPending}
            loading={revoking}
            className="text-destructive [@media(hover:hover)]:hover:text-destructive active:text-destructive sm:hidden"
            aria-label={`Revoke ${device.label}`}
            title={`Revoke ${device.label}`}
          >
            <Trash2 aria-hidden />
          </Button>
          <Button
            variant="ghost"
            onClick={onDelete}
            disabled={mutationPending}
            loading={revoking}
            className="hidden shrink-0 text-destructive sm:inline-flex"
            aria-label={`Revoke ${device.label}`}
          >
            <Trash2 aria-hidden />
            <span>Revoke</span>
          </Button>
        </>
      )}
    </div>
  );
}

/** Shaped like the rows it stands in for (design.md Section 3.1). */
function DevicesPanelSkeleton() {
  return (
    <div>
      {Array.from({ length: 3 }).map((_, i) => (
        <DeviceRowSkeleton key={i} padded action={i > 0} />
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
    <p
      role="alert"
      className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/20 bg-destructive/8 px-4 py-3 text-sm text-destructive"
    >
      {message}
      <Button
        variant="outline"
        onClick={onRetry}
        disabled={loading}
        loading={loading}
      >
        Try again
      </Button>
    </p>
  );
}

/** Signed-in sessions list for the Devices page — the surface's one home. */
export function DevicesPanel() {
  const devices = useAuth((s) => s.devices);
  const refreshDevices = useAuth((s) => s.refreshDevices);
  const deleteDevice = useAuth((s) => s.deleteDevice);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  // The row whose confirmation is open. Gates every revoke while it is set.
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  // Synchronous guard: a second click in the same tick must not queue a second
  // confirmation (state only gates after a re-render).
  const revokeInFlight = useRef(false);
  const [qrApproveOpen, setQrApproveOpen] = useState(false);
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

  return (
    <>
      <RegisterCard>
        <RegisterBar
          title="Signed-in sessions"
          count={ordered.length}
          action={
            <Button
              onClick={() => setQrApproveOpen(true)}
              title="Scan the QR code or type the code shown on another device to sign it in as you"
            >
              <Smartphone className="size-3.5" aria-hidden />
              Approve a device
            </Button>
          }
        />
        {loadError && ordered.length > 0 && (
          <div className="px-4 pt-4 sm:px-5">
            <LoadErrorNotice
              message={loadError}
              loading={loading}
              onRetry={() => void load()}
            />
          </div>
        )}
        {loadError && ordered.length === 0 ? (
          <div className="px-4 py-4 sm:px-5">
            <LoadErrorNotice
              message={loadError}
              loading={loading}
              onRetry={() => void load()}
            />
          </div>
        ) : showSkeleton ? (
          <DevicesPanelSkeleton />
        ) : ordered.length === 0 ? (
          <Empty className="px-4 py-10">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Smartphone aria-hidden />
              </EmptyMedia>
              <EmptyTitle>No devices yet</EmptyTitle>
              <EmptyDescription>
                Approve a new device to sign in on it.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <CardContent className="p-0">
            <Stagger>
              {ordered.map((d) => (
                <StaggerItem key={d.id}>
                  <DeviceRow
                    device={d}
                    revoking={deletingId === d.id}
                    mutationPending={mutationPending}
                    onDelete={() => void onDelete(d.id)}
                  />
                </StaggerItem>
              ))}
            </Stagger>
          </CardContent>
        )}
      </RegisterCard>
      <QrApproveDialog open={qrApproveOpen} onOpenChange={setQrApproveOpen} />
      {dialog}
    </>
  );
}
