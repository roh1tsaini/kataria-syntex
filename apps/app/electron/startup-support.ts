/** Electron exposes login items on Windows and macOS, not Linux. */
export function supportsStartupItems(platform: string): boolean {
  return platform === "win32" || platform === "darwin";
}
