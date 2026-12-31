import type { ReactNode } from "react";
import {
  Camera,
  ChevronRight,
  Ellipsis,
  Info,
  ListChecks,
  LogOut,
  PencilLine,
  PackageCheck,
  Plus,
  QrCode,
  RotateCw,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { USER_ROLE_LABELS } from "@kataria-syntex/shared/access";
import { formatPhone } from "@kataria-syntex/shared/phone";
import { DEVICE_PERMISSIONS } from "@/lib/device-permissions";
import { desktopBridge, supportsHaptics } from "@/lib/platform";
import type { DevicePermissionKey } from "@/lib/platform";
import { isHapticsEnabled } from "@/ui/lib/appearance";
import { loadingRows } from "@/ui/lib/loaded-shape";
import { useLiveReducedMotion } from "@/ui/lib/motion";
import type { DesktopStartupSettings } from "../../../../electron/startup";
import { Skeleton, TextBar } from "./motion";
import { SettingsGroup, SettingsRow, SettingsTile } from "./settings-group";
import { Button } from "./ui/button";
import { DotsButton } from "@/ui/components/dots-button";
import { Kbd } from "./ui/kbd";
import { Switch } from "./ui/switch";
import "./android-permissions.css";
import "@/ui/styles/ai-connections.css";

/** The name the signed-in devices keep their last row count under. */
export const DEVICES_LIST = "Signed-in devices";

/** Icons for each Android permission, shared between Permissions and its frame. */
export const PERMISSION_ICON: Record<DevicePermissionKey, LucideIcon> = {
  camera: Camera,
  install_packages: PackageCheck,
};

const STARTUP_STORAGE_KEY = "desktop-startup-settings";

/** Last known Desktop startup setting kept on this device so Controls never
 *  paints unchecked and flips on after the IPC check resolves. */
export function readRememberedStartup(): DesktopStartupSettings | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(STARTUP_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "supported" in parsed &&
      "openAtLogin" in parsed &&
      typeof parsed.supported === "boolean" &&
      typeof parsed.openAtLogin === "boolean"
    ) {
      return {
        supported: parsed.supported,
        openAtLogin: parsed.openAtLogin,
      };
    }
  } catch {
    // Unreadable storage falls back to waiting for the bridge answer.
  }
  return null;
}

export function writeRememberedStartup(next: DesktopStartupSettings) {
  try {
    localStorage.setItem(STARTUP_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Memory state still reflects the current session.
  }
}

export function startupHint(
  settings: DesktopStartupSettings | null,
  error: string | null,
): string {
  if (error) return error;
  if (!settings) return "Checking…";
  return settings.supported
    ? "Opens minimized when you sign in to this computer."
    : "Start with system is available on Windows and macOS.";
}

/** The four shortcuts the shell really answers (see `lib/work-shortcuts.ts`
 *  and the page action's own N handler). A phone has no keyboard, so the card
 *  appears only where one is likely. */
export const KEYBOARD_SHORTCUTS = [
  { label: "Search", keys: ["Ctrl", "K"] },
  { label: "Sidebar", keys: ["Ctrl", "B"] },
  { label: "Settings", keys: ["Ctrl", ","] },
  { label: "New record", keys: ["N"] },
] as const;

export function KeyboardShortcutsGroup() {
  return (
    <SettingsGroup
      id="setting-shortcuts"
      title="Keyboard shortcuts"
      hint="Ctrl is Cmd on an Apple keyboard."
      className="settings-shortcuts"
    >
      {KEYBOARD_SHORTCUTS.map((shortcut) => (
        <SettingsRow key={shortcut.label} label={shortcut.label}>
          <span className="settings-shortcut-keys">
            {shortcut.keys.map((key) => (
              <Kbd key={key}>{key}</Kbd>
            ))}
          </span>
        </SettingsRow>
      ))}
    </SettingsGroup>
  );
}

/**
 * One permission row while the device bridge reports its status (or while the
 * pane chunk loads). The permission's own icon tile, title, summary and menu
 * slot stay in place; only the status badge waits.
 */
export function PermissionRowSkeleton({
  entry,
}: {
  entry: (typeof DEVICE_PERMISSIONS)[number];
}) {
  const Icon = PERMISSION_ICON[entry.key];
  return (
    <div className="settings-list-row perm-row" data-permission={entry.key}>
      <SettingsTile>
        <Icon />
      </SettingsTile>
      <div className="settings-list-main">
        <p className="perm-row-title">
          <span className="settings-list-title">{entry.title}</span>
          <Skeleton className="status-badge h-5 w-20" />
        </p>
        <p className="settings-list-meta">{entry.summary}</p>
      </div>
      <div className="settings-list-actions" aria-hidden>
        <DotsButton
          place="row"

          variant="ghost"
          disabled
        />
      </div>
    </div>
  );
}

/** Signed-in devices while they load, on the loaded device row's own parts. */
export function DeviceRowsSkeleton({
  menu = true,
  rows = loadingRows(DEVICES_LIST, 2),
  label = "Loading devices…",
}: {
  label?: string;
  /** The row's three-dot menu; a list without row actions leaves it out. */
  menu?: boolean;
  rows?: number;
}) {
  return (
    <div role="status" aria-label={label} className="settings-list">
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
              <DotsButton
                place="row"

                variant="ghost"
                disabled
              />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/** The name the AI connections keep their last row count under. */
export const AI_CONNECTIONS_LIST = "AI connections";
export const AI_HINT =
  "Lets AI apps such as Claude work with Masters. Off shuts every one of them out at once.";

export function AiConnectionsSkeleton() {
  const rows = loadingRows(AI_CONNECTIONS_LIST, 0);
  return (
    <div className="settings-stack">
      <SettingsGroup>
        <SettingsRow label="Allow AI connections" hint={AI_HINT}>
          <Switch
            aria-label="Allow AI connections"
            checked={rows > 0}
            disabled
            onCheckedChange={() => undefined}
          />
        </SettingsRow>
      </SettingsGroup>
      {rows > 0 && (
        <section className="settings-group">
          <div className="settings-group-head ai-list-head">
            <h2 className="settings-group-title">Connections</h2>
            <Button size="sm" variant="outline" disabled>
              <Plus aria-hidden />
              New connection
            </Button>
          </div>
          <DeviceRowsSkeleton rows={rows} label="Loading AI connections…" />
        </section>
      )}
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

export type SettingsPane =
  | "appearance"
  | "controls"
  | "updates"
  | "permissions"
  | "devices"
  | "ai"
  | "account";

/** Each Settings pane before its code arrives: its own headings, labels and
 *  rows, with a bar only where a value or control will stand. */
export function SettingsPaneSkeleton({ pane }: { pane: SettingsPane }) {
  const user = useAuth((state) => state.user);
  const hapticsEnabled = isHapticsEnabled();
  const reducedMotion = useLiveReducedMotion();
  const bridge = desktopBridge();
  const rememberedStartup = bridge ? readRememberedStartup() : null;
  const hapticsSupported = supportsHaptics();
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
        <div className="settings-stack">
          <SettingsGroup title="This device">
            {bridge && (
              <SettingsRow
                label="Start with system"
                hint={startupHint(rememberedStartup, null)}
              >
                <Switch
                  aria-label="Start with system"
                  checked={rememberedStartup?.openAtLogin ?? false}
                  disabled
                  onCheckedChange={() => undefined}
                />
              </SettingsRow>
            )}
            <SettingsRow
              label="Haptic feedback"
              hint={
                !hapticsSupported
                  ? "Not available in this browser or device."
                  : reducedMotion
                    ? "Light taps pause while the device asks for reduced motion; alerts still vibrate."
                    : "Vibrates on taps, scans and alerts."
              }
            >
              <Switch
                aria-label="Haptic feedback"
                checked={hapticsSupported && hapticsEnabled}
                disabled
                onCheckedChange={() => undefined}
              />
            </SettingsRow>
          </SettingsGroup>
          <KeyboardShortcutsGroup />
        </div>
      );
    case "updates":
      return (
        <SettingsGroup>
          <SettingsRow label="Installed version">
            <span className="settings-row-value tabular-nums">
              v{__APP_VERSION__}
            </span>
          </SettingsRow>
          <SettingsRow label="Update status">
            <div className="settings-list-actions">
              <Button size="sm" variant="outline" disabled>
                <RotateCw aria-hidden />
                Check for updates
              </Button>
            </div>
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
          <section className="settings-group">
            <div className="settings-group-head">
              <h2 className="settings-group-title">Access on this device</h2>
            </div>
            <div className="settings-list" aria-hidden>
              {DEVICE_PERMISSIONS.map((entry) => (
                <PermissionRowSkeleton key={entry.key} entry={entry} />
              ))}
            </div>
            <p className="perm-later-note">
              <Info aria-hidden />
              <span>
                <strong>Later when needed.</strong> threads. asks right when you
                use a feature that needs it, such as scanning a scale or
                installing an update.
              </span>
            </p>
          </section>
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
    case "ai":
      return <AiConnectionsSkeleton />;
    case "account": {
      const details = user
        ? [
            ["Name", user.name],
            ["Phone", user.phone ? formatPhone(user.phone) : null],
            ["Email", user.email],
            ["Role", USER_ROLE_LABELS[user.role]],
          ].filter((detail): detail is [string, string] => Boolean(detail[1]))
        : null;
      return (
        <div className="settings-stack">
          <SettingsGroup>
            {details
              ? details.map(([label, value]) => (
                  <SettingsRow key={label} label={label}>
                    <span className="settings-row-value">{value}</span>
                  </SettingsRow>
                ))
              : ["Name", "Role"].map((label) => (
                  <SettingsRow key={label} label={label}>
                    <span className="settings-row-value">
                      <TextBar className="w-24" />
                    </span>
                  </SettingsRow>
                ))}
            {user?.role === "developer" && (
              <ActionRowSkeleton icon={<PencilLine />} label="Edit profile" />
            )}
          </SettingsGroup>
          <SettingsGroup>
            <ActionRowSkeleton icon={<LogOut />} label="Sign out" />
          </SettingsGroup>
        </div>
      );
    }
  }
}
