import { useMemo, type ReactNode } from "react";
import {
  Bot,
  Camera,
  ChevronRight,
  CircleArrowUp,
  CircleUserRound,
  LogOut,
  MonitorSmartphone,
  Paintbrush,
  PencilLine,
  PackageCheck,
  Plus,
  QrCode,
  RotateCw,
  ShieldCheck,
  ToggleRight,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import type { AuthUser } from "@kataria-syntex/shared/auth-core";
import { USER_ROLE_LABELS } from "@kataria-syntex/shared/access";
import { formatPhone } from "@kataria-syntex/shared/phone";
import {
  DEVICE_PERMISSIONS,
  useDevicePermissionsSupported,
} from "@/lib/device-permissions";
import { useIsManager } from "@/ui/hooks/use-access";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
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

/** Every Settings section, in order, with its name and icon. */
const SETTINGS_SECTIONS = {
  account: { label: "Account", icon: CircleUserRound },
  devices: { label: "Connected devices", icon: MonitorSmartphone },
  ai: { label: "AI connections", icon: Bot },
  appearance: { label: "Appearance", icon: Paintbrush },
  controls: { label: "Controls", icon: ToggleRight },
  updates: { label: "Updates", icon: CircleArrowUp },
  permissions: { label: "Permissions", icon: ShieldCheck },
} satisfies Record<string, { label: string; icon: LucideIcon }>;

export type SettingsSection = keyof typeof SETTINGS_SECTIONS;

export const settingsSectionLabel = (id: SettingsSection) =>
  SETTINGS_SECTIONS[id].label;

const SETTINGS_CATEGORIES: { label: string; sections: SettingsSection[] }[] = [
  { label: "Account", sections: ["account", "devices", "ai"] },
  {
    label: "App",
    sections: ["appearance", "controls", "updates", "permissions"],
  },
];

/** The sections this person and device have: Permissions is Android's, and
 *  letting an AI app in is a manager's decision. */
export function useSettingsSections(): SettingsSection[] {
  const permissions = useDevicePermissionsSupported();
  const manager = useIsManager();
  return useMemo(
    () =>
      SETTINGS_CATEGORIES.flatMap((category) => category.sections).filter(
        (id) =>
          (id !== "permissions" || permissions) && (id !== "ai" || manager),
      ),
    [permissions, manager],
  );
}

/**
 * The section list of both layouts, loaded and loading: a rail of rows on a PC,
 * one card per category on a phone. `row` wraps each row in its link or, while
 * loading, in a plain box.
 */
export function SettingsSectionList({
  sections,
  phone = false,
  row,
}: {
  sections: readonly SettingsSection[];
  phone?: boolean;
  row: (id: SettingsSection, content: ReactNode) => ReactNode;
}) {
  const groups = SETTINGS_CATEGORIES.map(({ label, sections: ids }) => {
    const shown = ids.filter((id) => sections.includes(id));
    const rows = shown.map((id) => {
      const { icon: Icon, label: name } = SETTINGS_SECTIONS[id];
      return row(
        id,
        phone ? (
          <>
            <SettingsTile>
              <Icon />
            </SettingsTile>
            <span>{name}</span>
            <ChevronRight className="settings-row-chevron" aria-hidden />
          </>
        ) : (
          <>
            <Icon aria-hidden />
            <span>{name}</span>
          </>
        ),
      );
    });
    if (!phone)
      return (
        <div key={label} className="settings-nav-group">
          <p className="settings-nav-category">{label}</p>
          {rows}
        </div>
      );
    return (
      <section
        key={label}
        className="settings-nav-group"
        aria-labelledby={`settings-group-${label}`}
      >
        <h2 id={`settings-group-${label}`} className="settings-nav-category">
          {label}
        </h2>
        <div className="settings-nav-list">{rows}</div>
      </section>
    );
  });
  return phone ? groups : <div className="settings-nav-list">{groups}</div>;
}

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
    : "Only on Windows and macOS.";
}

/** The one line under Haptic feedback. */
export function hapticsHint(supported: boolean, reducedMotion: boolean) {
  if (!supported) return "Not available in this browser or device.";
  return reducedMotion
    ? "Light taps pause while the device asks for reduced motion; alerts still vibrate."
    : "Vibrates on taps, scans and alerts.";
}

/** Who is signed in, one fact to a row. */
export function accountFacts(user: AuthUser): [string, string][] {
  return [
    ["Name", user.name],
    ["Phone", user.phone ? formatPhone(user.phone) : null],
    ["Email", user.email],
    ["Role", USER_ROLE_LABELS[user.role]],
  ].filter((fact): fact is [string, string] => Boolean(fact[1]));
}

/** The four shortcuts the shell really answers (see `lib/work-shortcuts.ts`
 *  and the page action's own N handler). A phone has no keyboard, so the card
 *  appears only where one is likely. */
const KEYBOARD_SHORTCUTS = [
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
    <div className="settings-row perm-row" data-permission={entry.key}>
      <SettingsTile>
        <Icon />
      </SettingsTile>
      <div className="settings-row-main">
        <p className="settings-row-title">{entry.title}</p>
        <p className="settings-row-hint">{entry.summary}</p>
      </div>
      <Skeleton shape="control" className="h-(--control-h-sm) w-16" />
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

/** Each Settings pane before its code arrives: its own headings, labels and
 *  rows, with a bar only where a value or control will stand. */
export function SettingsPaneSkeleton({ pane }: { pane: SettingsSection }) {
  const phone = useFormFactor();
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
          <SettingsGroup title={phone ? undefined : "This device"}>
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
              hint={hapticsHint(hapticsSupported, reducedMotion)}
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
        <SettingsGroup>
          {DEVICE_PERMISSIONS.map((entry) => (
            <PermissionRowSkeleton key={entry.key} entry={entry} />
          ))}
        </SettingsGroup>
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
      const details = user && accountFacts(user);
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
