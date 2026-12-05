import { Monitor, Globe, Smartphone } from "lucide-react";
import { fmtRelativeTime } from "@kataria-syntex/app-core/format-date";
import type { Device } from "@kataria-syntex/app-core/store/auth";

export function platformIcon(platform: string, className = "size-5") {
  if (platform === "android")
    return <Smartphone className={className} aria-hidden />;
  if (platform === "web") return <Globe className={className} aria-hidden />;
  return <Monitor className={className} aria-hidden />;
}

export function lastActive(device: Device) {
  return fmtRelativeTime(device.lastSeenAt, { freshLabel: "Active now" });
}

export type RevokeController = {
  revoke: (device: Device) => Promise<boolean>;
  revokingId: string | null;
  confirmingId: string | null;
  inFlight: { current: boolean };
  dialog: React.ReactNode;
};
