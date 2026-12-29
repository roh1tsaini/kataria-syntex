import type { ReactNode } from "react";
import {
  ChevronRight,
  Ellipsis,
  ListChecks,
  LogOut,
  QrCode,
} from "lucide-react";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { DEVICE_PERMISSIONS } from "@/lib/device-permissions";
import { loadingRows } from "@/ui/lib/loaded-shape";
import { Skeleton, TextBar } from "./motion";
import { SettingsGroup, SettingsRow, SettingsTile } from "./settings-group";
import { Button } from "./ui/button";

/** The name the signed-in devices keep their last row count under. */
export const DEVICES_LIST = "Signed-in devices";

/** Signed-in devices while they load, on the loaded device row's own parts. */
export function DeviceRowsSkeleton({
  menu = true,
  rows = loadingRows(DEVICES_LIST, 2),
}: {
  /** The row's three-dot menu; a list without row actions leaves it out. */
  menu?: boolean;
  rows?: number;
}) {
  return (
    <div role="status" aria-label="Loading devices…" className="settings-list">
      {Array.from({ length: Math.max(rows, 1) }, (_, row) => (
        <div key={row} className="settings-list-row" aria-hidden>
          <Skeleton shape="control" className="settings-tile" />
          <div className="settings-list-main">
            <p className="settings-list-title">
              <TextBar className="w-32" />
            </p>
            <p className="settings-list-meta">
              <TextBar className="w-48" />
            </p>
          </div>
          {menu && (
            <div className="settings-list-actions">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                shape="circle"
                disabled
              >
                <Ellipsis aria-hidden />
              </Button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/** The row that opens a task, before its pane can answer a tap. */
function ActionRowSkeleton({
  icon,
  label,
  hint,
}: {
  icon: ReactNode;
  label: string;
  hint?: string;
}) {
  return (
    <div className="settings-row settings-action-row">
      <SettingsTile>{icon}</SettingsTile>
      <span className="settings-row-main">
        <span className="settings-row-title">{label}</span>
        {hint && <span className="settings-row-hint">{hint}</span>}
      </span>
      {hint && <ChevronRight className="settings-row-chevron" aria-hidden />}
    </div>
  );
}

const control = <Skeleton shape="pill" className="h-(--control-h) w-32" />;
const toggle = <Skeleton shape="pill" className="h-6 w-10" />;

export type SettingsPane =
  "appearance" | "controls" | "updates" | "permissions" | "devices" | "account";

/** Each Settings pane before its code arrives: its own headings, labels and
 *  rows, with a bar only where a value or control will stand. */
export function SettingsPaneSkeleton({ pane }: { pane: SettingsPane }) {
  const user = useAuth((state) => state.user);
  switch (pane) {
    case "appearance":
      return (
        <SettingsGroup>
          <SettingsRow label="Color mode" stack>
            <Skeleton shape="pill" className="h-(--control-h) w-56" />
          </SettingsRow>
          <SettingsRow label="Theme" hint="…" stack>
            <Skeleton shape="pill" className="h-8 w-56" />
          </SettingsRow>
          <SettingsRow label="Contrast">{control}</SettingsRow>
          <SettingsRow label="Text size">{control}</SettingsRow>
        </SettingsGroup>
      );
    case "controls":
      return (
        <SettingsGroup title="This device">
          <SettingsRow
            label="Haptic feedback"
            hint="Vibrates on taps, scans and alerts."
          >
            {toggle}
          </SettingsRow>
        </SettingsGroup>
      );
    case "updates":
      return (
        <SettingsGroup>
          <SettingsRow label="Installed version">
            <span className="settings-row-value">v{__APP_VERSION__}</span>
          </SettingsRow>
          <SettingsRow label="Update status">
            <Skeleton shape="pill" className="h-(--control-h-sm) w-40" />
          </SettingsRow>
        </SettingsGroup>
      );
    case "permissions":
      return (
        <div className="settings-stack">
          <SettingsGroup>
            <ActionRowSkeleton
              icon={<ListChecks />}
              label="Guided setup"
              hint="Go through each permission step by step."
            />
          </SettingsGroup>
          <SettingsGroup title="Access on this device">
            {DEVICE_PERMISSIONS.map((entry) => (
              <div key={entry.key} className="settings-list-row" aria-hidden>
                <Skeleton shape="control" className="settings-tile" />
                <div className="settings-list-main">
                  <p className="settings-list-title">
                    {entry.title} <TextBar className="w-16" />
                  </p>
                  <p className="settings-list-meta">{entry.summary}</p>
                </div>
              </div>
            ))}
          </SettingsGroup>
        </div>
      );
    case "devices":
      return (
        <div className="settings-stack">
          <SettingsGroup>
            <ActionRowSkeleton
              icon={<QrCode />}
              label="Sign in device"
              hint="Scan its QR code or type its code."
            />
          </SettingsGroup>
          <section className="settings-group">
            <div className="settings-group-head">
              <h2 className="settings-group-title">Signed-in devices</h2>
            </div>
            <DeviceRowsSkeleton />
          </section>
        </div>
      );
    case "account":
      return (
        <div className="settings-stack">
          <SettingsGroup>
            {[
              "Name",
              ...(user?.phone ? ["Phone"] : []),
              ...(user?.email ? ["Email"] : []),
              "Role",
            ].map((label) => (
              <SettingsRow key={label} label={label}>
                <span className="settings-row-value">
                  <TextBar className="w-24" />
                </span>
              </SettingsRow>
            ))}
          </SettingsGroup>
          <SettingsGroup>
            <ActionRowSkeleton icon={<LogOut />} label="Sign out" />
          </SettingsGroup>
        </div>
      );
  }
}
