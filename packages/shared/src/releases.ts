/** CPU-target artifact paths for a platform that ships more than one build
 *  (Windows, Linux; macOS is a single Apple Silicon build). */
type DesktopArchPaths = {
  x64?: string;
  arm64?: string;
};

/** The app/android/latest.json contract, written by
 *  apps/app/scripts/publish-releases.ts, read by the update checks, Android
 *  staging and the download page. Paths are public /releases/* URLs; a
 *  platform or target appears only when its build was published
 *  (JSON.stringify drops undefined keys), so every reader guards for
 *  absence. */
export type ReleaseManifest = {
  /** App/web version. Native Android has its own version and versionCode in
   *  `android`, so a web-only release can move this without a new APK. */
  version: string;
  releasedAt: string;
  /** Signed Android web-bundle metadata. `manifest` is the public
   *  /releases/app/android/bundles/latest.json envelope. */
  web?: {
    manifest: string;
  };
  android?: {
    apk?: string;
    sha256?: string;
    size?: number;
    /** Native APK versionName, independent of the app/web version. */
    version?: string;
    /** Native APK versionCode, the monotonic Android install number. */
    versionCode?: number;
  };
  desktop?: {
    win?: DesktopArchPaths;
    mac?: string;
    linux?: DesktopArchPaths;
  };
};

/** Public path of the signed Android web-bundle envelope. */
export const ANDROID_BUNDLE_MANIFEST_PATH =
  "/releases/app/android/bundles/latest.json";

/** Exact JSON payload signed by CI and verified by the native updater. */
export type AndroidBundlePayload = {
  schema: 1;
  version: string;
  releasedAt: string;
  bundle: string;
  sha256: string;
  size: number;
  minNativeVersionCode: number;
};

/** Alias used by the Android web-bundle client. */
export type WebBundlePayload = AndroidBundlePayload;

/** Signed envelope served at ANDROID_BUNDLE_MANIFEST_PATH. `payload` is the
 *  exact UTF-8 JSON string signed with ECDSA P-256 SHA-256; `signature` is
 *  base64 DER. */
export type AndroidBundleEnvelope = {
  schema: 1;
  keyId: string;
  payload: string;
  signature: string;
};

const RELEASE_CONTENT_TYPES: Record<string, string> = {
  ".apk": "application/vnd.android.package-archive",
  ".zip": "application/zip",
  ".exe": "application/vnd.microsoft.portable-executable",
  ".dmg": "application/x-apple-diskimage",
  ".blockmap": "application/octet-stream",
  ".yml": "application/yaml",
  ".json": "application/json",
  ".appimage": "application/x-executable",
};

export function releaseContentType(key: string): string {
  const dot = key.lastIndexOf(".");
  const ext = dot === -1 ? "" : key.slice(dot).toLowerCase();
  return RELEASE_CONTENT_TYPES[ext] ?? "application/octet-stream";
}
