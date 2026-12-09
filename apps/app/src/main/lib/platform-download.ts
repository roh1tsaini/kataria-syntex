/**
 * Download-target detection for the public download page. Split out of
 * `platform.ts` (the shell adapter) so the boot graph never parses it: the
 * lazy download page is its only reader.
 */

type DownloadPlatformKey = "win" | "mac" | "linux" | "android";
type DownloadArch = "x64" | "arm64";

/** A downloadable build for this device: OS + CPU target where the platform
 *  ships more than one (Android carries both ARM ABIs in one APK). */
export type DownloadTarget = {
  platform: DownloadPlatformKey;
  arch: DownloadArch | null;
};

type OperatingSystem = DownloadPlatformKey | "ios";
type ArchitectureHints = { architecture: string; bitness: string };

type UserAgentDataLike = {
  getHighEntropyValues?: (hints: string[]) => Promise<unknown>;
};

function detectOperatingSystem(): OperatingSystem | null {
  const ua = navigator.userAgent;
  if (/android/i.test(ua)) return "android";
  if (
    /iphone|ipad|ipod/i.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  ) {
    return null;
  }
  if (/win/i.test(ua)) return "win";
  if (/macintosh|mac os x/i.test(ua)) return "mac";
  if (/linux/i.test(ua)) return "linux";
  return null;
}

async function readArchitectureHints(): Promise<ArchitectureHints | null> {
  const userAgentData = (
    navigator as Navigator & { userAgentData?: UserAgentDataLike }
  ).userAgentData;
  if (!userAgentData?.getHighEntropyValues) return null;

  try {
    const value: unknown = await userAgentData.getHighEntropyValues([
      "architecture",
      "bitness",
    ]);
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return null;
    }
    const record = value as Record<string, unknown>;
    if (
      typeof record.architecture !== "string" ||
      typeof record.bitness !== "string"
    ) {
      return null;
    }
    return {
      architecture: record.architecture.toLowerCase(),
      bitness: record.bitness,
    };
  } catch {
    return null;
  }
}

/** Recommends only builds whose published CPU target can be identified.
 *  Windows/Linux ship x64 + arm64; macOS is Apple Silicon only. */
export async function detectDownloadTarget(): Promise<DownloadTarget | null> {
  const system = detectOperatingSystem();
  if (!system || system === "ios") return null;
  if (system === "android") return { platform: "android", arch: null };

  const architecture = await readArchitectureHints();
  if (architecture) {
    if (architecture.bitness !== "64") return null;
    const arm = ["arm", "arm64"].includes(architecture.architecture);
    const x64 = architecture.architecture === "x86";
    if (system === "mac") {
      return arm ? { platform: "mac", arch: "arm64" } : null;
    }
    if (arm) return { platform: system, arch: "arm64" };
    if (x64) return { platform: system, arch: "x64" };
    return null;
  }

  // UA fallback — only the unambiguous arch tokens. Windows-on-ARM browsers
  // usually report x64 and get the emulated x64 build as the recommendation
  // (the rows still list the arm64 file).
  const ua = navigator.userAgent;
  if (system === "win") {
    if (/\b(?:arm64|aarch64)\b/i.test(ua)) {
      return { platform: "win", arch: "arm64" };
    }
    if (/\b(?:win64|x64|wow64)\b/i.test(ua)) {
      return { platform: "win", arch: "x64" };
    }
    return null;
  }
  if (system === "linux") {
    if (/\b(?:aarch64|arm64)\b/i.test(ua)) {
      return { platform: "linux", arch: "arm64" };
    }
    if (/\b(?:x86_64|amd64)\b/i.test(ua)) {
      return { platform: "linux", arch: "x64" };
    }
  }
  return null;
}
