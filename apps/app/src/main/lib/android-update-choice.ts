import { compareSemver } from "@kataria-syntex/shared/semver";

export type AndroidUpdateChoice = "web" | "apk" | "publish_pending" | "none";

/** Pure web-first choice, separated from bridge I/O so every native-floor and
 * publication boundary is tested without a device. */
export function chooseAndroidUpdate(input: {
  currentVersion: string;
  manifestVersion: string;
  webVersion: string | null;
  minNativeVersionCode: number | null;
  nativeVersion: string | null;
  nativeVersionCode: number | null;
  apkVersion: string;
}): AndroidUpdateChoice {
  const webIsNewer =
    input.webVersion !== null &&
    compareSemver(input.webVersion, input.currentVersion) > 0;
  const webReleaseIsNewer =
    compareSemver(input.manifestVersion, input.currentVersion) > 0;
  const apkIsNewer =
    input.nativeVersion !== null &&
    compareSemver(input.apkVersion, input.nativeVersion) > 0;
  const webIsCompatible =
    webIsNewer &&
    input.nativeVersionCode !== null &&
    input.minNativeVersionCode !== null &&
    input.nativeVersionCode >= input.minNativeVersionCode;

  if (webIsCompatible) return "web";
  if (
    apkIsNewer &&
    (webIsNewer || webReleaseIsNewer || input.webVersion === null)
  ) {
    return "apk";
  }
  if (webIsNewer || webReleaseIsNewer) return "publish_pending";
  return "none";
}
