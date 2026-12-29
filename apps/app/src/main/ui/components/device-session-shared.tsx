import { Monitor, Globe, Smartphone } from "lucide-react";
import { fmtRelativeTime } from "@kataria-syntex/app-core/format-date";
import type { Device } from "@kataria-syntex/app-core/store/auth";

export function platformIcon(platform: string, className = "size-5") {
  if (platform === "android")
    return <Smartphone className={className} aria-hidden />;
  if (platform === "web") return <Globe className={className} aria-hidden />;
  return <Monitor className={className} aria-hidden />;
}

const ACTIVE_NOW = "Active now";

/** `active` is true while the device is in use, so callers drop "Last active". */
export function lastActive(device: Device) {
  const seen = fmtRelativeTime(device.lastSeenAt, { freshLabel: ACTIVE_NOW });
  return { ...seen, active: seen.text === ACTIVE_NOW };
}

export type RevokeController = {
  revoke: (device: Device) => Promise<boolean>;
  revokingId: string | null;
  confirmingId: string | null;
  inFlight: { current: boolean };
  dialog: React.ReactNode;
};
