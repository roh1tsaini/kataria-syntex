import { app } from "electron";
import { supportsStartupItems } from "./startup-support";

export type DesktopStartupSettings = {
  /** Electron exposes login items on Windows and macOS, not Linux. */
  supported: boolean;
  openAtLogin: boolean;
};

export function getStartupSettings(): DesktopStartupSettings {
  const supported = supportsStartupItems(process.platform);
  return {
    supported,
    openAtLogin: supported ? app.getLoginItemSettings().openAtLogin : false,
  };
}

export function setStartupOpenAtLogin(
  openAtLogin: boolean,
): DesktopStartupSettings {
  if (supportsStartupItems(process.platform)) {
    app.setLoginItemSettings({ openAtLogin });
  }
  return getStartupSettings();
}
