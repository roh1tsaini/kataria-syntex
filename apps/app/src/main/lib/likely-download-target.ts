/** The app this device most likely needs, answered without waiting. */
export type LikelyDownloadTarget =
  | "android"
  | "win-x64"
  | "win-arm64"
  | "mac-arm64"
  | "linux-x64"
  | "linux-arm64";

/**
 * `detectDownloadTarget()` asks Chrome for the processor, which takes a moment.
 * The loading frame and the first paint need an answer now, and the browser's
 * own name is right for nearly every device, so the card for this device holds
 * its place from the start. `sure` is false while the real check still runs.
 */
export function likelyDownloadTarget(): {
  sure: boolean;
  target: LikelyDownloadTarget | null;
} {
  if (typeof navigator === "undefined") return { sure: false, target: null };
  const ua = navigator.userAgent;
  if (/android/i.test(ua)) return { sure: true, target: "android" };
  if (
    /iphone|ipad|ipod/i.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  )
    return { sure: true, target: null };
  const { userAgentData } = navigator as Navigator & {
    userAgentData?: { getHighEntropyValues?: unknown };
  };
  const sure = !userAgentData?.getHighEntropyValues;
  const arm = /\b(?:arm64|aarch64)\b/i.test(ua);
  if (/win/i.test(ua) && (arm || /\b(?:win64|x64|wow64)\b/i.test(ua)))
    return { sure, target: arm ? "win-arm64" : "win-x64" };
  if (/linux/i.test(ua) && (arm || /\b(?:x86_64|amd64)\b/i.test(ua)))
    return { sure, target: arm ? "linux-arm64" : "linux-x64" };
  // Only Chrome tells an Apple Silicon Mac apart, and nearly every Mac is one.
  return { sure, target: !sure && /mac/i.test(ua) ? "mac-arm64" : null };
}
