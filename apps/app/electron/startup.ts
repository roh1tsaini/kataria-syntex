import { app } from "electron";
import {
  STARTUP_ARG,
  startedWithSystem,
  supportsStartupItems,
} from "./startup-support";

export type DesktopStartupSettings = {
  /** Electron exposes login items on Windows and macOS, not Linux. */
  supported: boolean;
  openAtLogin: boolean;
};

/** Windows matches an entry by its arguments, so reads and writes share them. */
const LOGIN_ITEM = process.platform === "win32" ? { args: [STARTUP_ARG] } : {};

export function getStartupSettings(): DesktopStartupSettings {
  const supported = supportsStartupItems(process.platform);
  return {
    supported,
    openAtLogin: supported
      ? app.getLoginItemSettings(LOGIN_ITEM).openAtLogin
      : false,
  };
}

export function setStartupOpenAtLogin(
  openAtLogin: boolean,
): DesktopStartupSettings {
  if (supportsStartupItems(process.platform)) {
    app.setLoginItemSettings({ ...LOGIN_ITEM, openAtLogin });
  }
  return getStartupSettings();
}

/** A Windows entry without the argument would open the window at sign-in and
 *  read as Off in Settings, so it takes the argument here. One turned off in
 *  Task Manager stays off. */
export function repairStartupEntry(): void {
  if (process.platform !== "win32") return;
  const plain = app.getLoginItemSettings();
  if (plain.openAtLogin && plain.executableWillLaunchAtLogin)
    setStartupOpenAtLogin(true);
}

export function wasStartedWithSystem(): boolean {
  return startedWithSystem(
    process.platform,
    process.argv,
    () => app.getLoginItemSettings().wasOpenedAtLogin,
  );
}
