/** Electron exposes login items on Windows and macOS, not Linux. */
export function supportsStartupItems(platform: string): boolean {
  return platform === "win32" || platform === "darwin";
}

/** Windows starts the app at sign-in with this argument, which is the only way
 *  to tell that start from a person opening the app. */
export const STARTUP_ARG = "--started-with-system";

/** True when the computer opened the app, so it must not cover the screen. */
export function startedWithSystem(
  platform: string,
  argv: readonly string[],
  macOpenedAtLogin: () => boolean,
): boolean {
  if (platform === "darwin") return macOpenedAtLogin();
  return platform === "win32" && argv.includes(STARTUP_ARG);
}
