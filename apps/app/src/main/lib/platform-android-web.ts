/**
 * Android web-bundle updates. This adapter stays lightweight on every shell;
 * Capgo's own module loads only when Android calls one of these functions.
 * Signed metadata is verified by UpdateSecurityPlugin in native code; Capgo
 * then verifies the same SHA-256 over the downloaded zip before next() queues
 * it for backgrounding or restart.
 */
import type { BundleInfo } from "@capgo/capacitor-updater";
import type {
  AndroidBundlePayload,
  ReleaseManifest,
} from "@kataria-syntex/shared/releases";
import { capacitorApp, capacitorCore, detectHost, loadOnce } from "./platform";

const capacitorUpdater = loadOnce(() => import("@capgo/capacitor-updater"));

export type VerifiedAndroidWebUpdate = {
  release: AndroidBundlePayload;
  url: string;
  nativeVersion: string;
  nativeVersionCode: number;
};

type UpdateSecurityPlugin = {
  verifyWebBundle(options: {
    envelope: string;
    url: string;
  }): Promise<AndroidBundlePayload>;
  markWebBundleReady(options: {
    version: string;
  }): Promise<{ highestReadyVersion: string }>;
};

const updateSecurity = loadOnce(() =>
  capacitorCore().then(({ registerPlugin }): UpdateSecurityPlugin => {
    const plugin = registerPlugin<UpdateSecurityPlugin>("UpdateSecurity");
    return {
      verifyWebBundle: (options) => plugin.verifyWebBundle(options),
      markWebBundleReady: (options) => plugin.markWebBundleReady(options),
    };
  }),
);

function androidOnly(): void {
  if (detectHost() !== "android") throw new Error("android_only");
}

/**
 * Capgo must hear that the executing bundle loaded before any application
 * network request. The native highest-ready marker moves only after that
 * signal, so a downloaded but broken bundle cannot block rollback.
 */
export async function notifyAndroidWebBundleReady(): Promise<void> {
  if (detectHost() !== "android") return;
  try {
    const { CapacitorUpdater } = await capacitorUpdater();
    await CapacitorUpdater.notifyAppReady();
    // A fresh page has nothing unsaved; drop a hold an ended page left behind.
    await CapacitorUpdater.cancelDelay();
    const security = await updateSecurity();
    await security.markWebBundleReady({ version: __APP_VERSION__ });
  } catch {
    // A missing local development key or plugin must not prevent app boot.
    // Update checks still fail closed before activating an unverified bundle.
  }
}

async function readNativeInfo(): Promise<{
  version: string;
  versionCode: number;
}> {
  const { App } = await capacitorApp();
  const info = await App.getInfo();
  const versionCode = Number(info.build);
  if (!info.version || !Number.isSafeInteger(versionCode) || versionCode < 1) {
    throw new Error("build_mismatch");
  }
  return { version: info.version, versionCode };
}

function envelopeBundlePath(raw: string): string {
  let envelope: unknown;
  try {
    envelope = JSON.parse(raw);
  } catch {
    throw new Error("invalid_metadata");
  }
  if (envelope === null || typeof envelope !== "object") {
    throw new Error("invalid_metadata");
  }
  const payloadText = (envelope as Record<string, unknown>).payload;
  if (typeof payloadText !== "string") throw new Error("invalid_metadata");
  let payload: unknown;
  try {
    payload = JSON.parse(payloadText);
  } catch {
    throw new Error("invalid_metadata");
  }
  if (payload === null || typeof payload !== "object") {
    throw new Error("invalid_metadata");
  }
  const bundle = (payload as Record<string, unknown>).bundle;
  if (
    typeof bundle !== "string" ||
    !bundle.startsWith("/releases/app/android/bundles/") ||
    !bundle.endsWith(".zip")
  ) {
    throw new Error("invalid_metadata");
  }
  return bundle;
}

/** Fetch and natively verify the signed bundle pointer, if this release has
 * one. The small unverified parse only locates the URL that native verification
 * then checks against the signed payload and the build's pinned host. */
export async function fetchVerifiedAndroidWebUpdate(
  apiBase: string,
  manifest: ReleaseManifest,
): Promise<VerifiedAndroidWebUpdate | null> {
  androidOnly();
  const pointer = manifest.web?.manifest;
  if (pointer === undefined) return null;
  if (
    typeof pointer !== "string" ||
    !pointer.startsWith("/releases/app/android/bundles/") ||
    !pointer.endsWith(".json")
  ) {
    throw new Error("invalid_metadata");
  }
  const response = await fetch(`${apiBase}${pointer}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error("manifest_unavailable");
  const declaredLength = Number(response.headers.get("content-length") ?? 0);
  if (declaredLength > 16_384) throw new Error("invalid_metadata");
  const envelope = await response.text();
  if (envelope.length > 16_384) throw new Error("invalid_metadata");
  const url = `${apiBase}${envelopeBundlePath(envelope)}`;
  const [security, native] = await Promise.all([
    updateSecurity(),
    readNativeInfo(),
  ]);
  const release = await security.verifyWebBundle({ envelope, url });
  return {
    release,
    url,
    nativeVersion: native.version,
    nativeVersionCode: native.versionCode,
  };
}

/** The bundle already queued for backgrounding or restart, if any. */
export async function pendingAndroidWebBundle(): Promise<BundleInfo | null> {
  androidOnly();
  const { CapacitorUpdater } = await capacitorUpdater();
  return CapacitorUpdater.getNextBundle();
}

/** Download and queue a verified bundle without reloading the active page. */
export async function stageAndroidWebBundle(
  release: AndroidBundlePayload,
  url: string,
  onProgress: (percent: number) => void,
): Promise<BundleInfo> {
  androidOnly();
  const { CapacitorUpdater } = await capacitorUpdater();
  const pending = await CapacitorUpdater.getNextBundle();
  if (
    pending?.version === release.version &&
    pending.checksum === release.sha256
  ) {
    return pending;
  }
  const handle = await CapacitorUpdater.addListener("updaterEvent", (event) => {
    if (
      event.type === "download" &&
      event.data.bundle.version === release.version
    ) {
      onProgress(event.data.percent);
    }
  });
  try {
    const bundle = await CapacitorUpdater.download({
      url,
      version: release.version,
      checksum: release.sha256,
    });
    if (
      bundle.version !== release.version ||
      bundle.checksum !== release.sha256
    ) {
      throw new Error("integrity_failed");
    }
    await CapacitorUpdater.next({ id: bundle.id });
    return bundle;
  } finally {
    await handle.remove().catch(() => {
      // The download result stands if native already removed the listener.
    });
  }
}

/**
 * Holds a queued bundle back while the page has unsaved work, then lets it go.
 * A hold ends by itself when Android ends the app.
 */
export async function holdAndroidWebBundle(held: boolean): Promise<void> {
  androidOnly();
  const { CapacitorUpdater } = await capacitorUpdater();
  if (held) {
    await CapacitorUpdater.setMultiDelay({
      delayConditions: [{ kind: "kill" }],
    });
  } else {
    await CapacitorUpdater.cancelDelay();
  }
}

/** Explicit user action only. Background staging never calls this path. */
export async function reloadAndroidWebBundle(): Promise<void> {
  androidOnly();
  const { CapacitorUpdater } = await capacitorUpdater();
  await CapacitorUpdater.reload();
}
