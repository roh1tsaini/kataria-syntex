/**
 * Host detection and API/QR origin helpers, kept free of React, motion and
 * the rest of the shell adapter so the QR reader worker can read the accepted
 * login origins without pulling the UI graph into its own bundle.
 */
import type { Host } from "@kataria-syntex/app-core/adapter";

/** Minimal shape of the Capacitor native bridge (v8 exposes
 *  window.Capacitor with isNativePlatform/getPlatform). Declared locally so
 *  this bundle never imports @capacitor/core eagerly, because browsers have no
 *  bridge to read. */
type CapacitorBridge = {
  isNativePlatform: () => boolean;
  getPlatform: () => string;
};

function isCapacitorBridge(value: unknown): value is CapacitorBridge {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.isNativePlatform === "function" &&
    typeof record.getPlatform === "function"
  );
}

/** The Capacitor bridge inside the native shell. Null in every browser;
 *  feature-detected, never user-agent sniffed. */
function capacitorBridge(): CapacitorBridge | null {
  if (typeof window === "undefined") return null;
  const raw = (window as unknown as Record<string, unknown>).Capacitor;
  return isCapacitorBridge(raw) ? raw : null;
}

export function detectHost(): Host {
  if (typeof window === "undefined") return "web";
  if (window.desktop) return "electron";
  const bridge = capacitorBridge();
  if (
    bridge &&
    bridge.isNativePlatform() &&
    bridge.getPlatform() === "android"
  ) {
    return "android";
  }
  return "web";
}

/**
 * The baked API origin, normalized to an absolute https:// URL (or "" for
 * same-origin). VITE_API_URL comes from the APP_URL repo variable, which is
 * a bare FQDN: a scheme-less value would make every fetch URL RELATIVE
 * (requests land on <page>/app.example.com/api/… → SPA HTML → the app reads
 * "offline"), so a bare host is always upgraded to https. Native shells'
 * build steps do the same normalization (electron/build.ts,
 * apps/android/scripts/build-web.ts). Android has no same-origin to fall back
 * to: its page origin is the local bundle, so an empty value there is a
 * build misconfiguration.
 */
export function bakedApiOrigin(): string {
  const raw = import.meta.env.VITE_API_URL?.trim();
  if (!raw) {
    // Web is same-origin, so an empty base is correct there. Android and
    // Electron serve a local bundle whose origin is NOT the API, so an empty
    // base makes every fetch resolve against the WebView/Electron origin:
    // /api/health returns the SPA shell (or nothing), the classifier reads it
    // as a network failure, and the app shows "offline / no internet" while
    // the device has a perfect connection. Fail at boot instead of shipping
    // a build that can never reach the server.
    // Electron in development sends every API call through main's bridge,
    // which reads its own origin at runtime, so the renderer base is unused.
    if (detectHost() !== "web" && !electronDev()) {
      throw new Error(
        `VITE_API_URL is not baked into this ${detectHost()} build, so the app cannot reach the API. Rebuild with VITE_API_URL set (the Android step is bun run build:web:apk with the env exported; see apps/app/spec.md Section 5.1).`,
      );
    }
    return "";
  }
  return httpsApiOrigin(raw);
}

/** One absolute https origin: a bare host gains the scheme, slashes drop. */
export function httpsApiOrigin(raw: string): string {
  // An explicit http:// origin is upgraded as well: the baked base is
  // documented as https, and every shell blocks cleartext to it anyway
  // (browsers as mixed content, Android at targetSdk 36, Electron by reading
  // its own).
  const target = raw.replace(/^http:\/\//i, "https://");
  if (/^https?:\/\//i.test(target)) return target.replace(/\/+$/, "");
  return `https://${target.replace(/\/+$/, "")}`;
}

/** A URL parser's canonical origin, or "" when the value is not one. */
function canonicalOrigin(value: string): string {
  try {
    return new URL(value).origin;
  } catch {
    return "";
  }
}

/** The workerd API port the dev servers proxy to (vite.config.ts, electron/dev.ts). */
const DEV_API_PORT = 3000;

/** Electron in development: no baked origin, and its API calls go through main. */
function electronDev(): boolean {
  return Boolean(import.meta.env.DEV) && detectHost() === "electron";
}

/**
 * The origin a sign-in QR code must carry. The web shell prints its own page
 * origin; Android and Electron serve their page from a local bundle, so their
 * codes carry the baked API origin instead (the host the Android App Link
 * filter claims). Electron in development bakes no origin because its API
 * calls go through main, so it can only compare with the page origin.
 *
 * Both sides of that comparison are URL-parser output, so the value is
 * normalized here: a baked `https://App.Example.com:443` must match the
 * `https://app.example.com` the server prints, because the validators that
 * accept APP_URL allow capitals and an explicit default port.
 */
export function loginQrOrigin(): string {
  const api = bakedApiOrigin();
  if (api) return canonicalOrigin(api);
  return canonicalOrigin(
    typeof window === "undefined" ? "" : window.location.origin,
  );
}

/**
 * Every origin a sign-in code may carry. The page origin is the usual one; a
 * development build also accepts the API origin on the same loopback host,
 * because the Electron dev shell is served on Vite's port while the
 * development API prints its codes for its own port. A production build is
 * never widened: the origin is always baked there, so nothing is added.
 */
export function acceptedLoginQrOrigins(input: {
  readonly origin: string;
  readonly pageOrigin: string;
  readonly dev: boolean;
}): readonly string[] {
  const page = canonicalOrigin(input.pageOrigin);
  const own = canonicalOrigin(input.origin) || page;
  const origins = own ? [own] : [];
  if (!input.dev || !page) return origins;
  const url = new URL(page);
  const loopback =
    url.hostname === "localhost" ||
    url.hostname === "127.0.0.1" ||
    url.hostname === "[::1]" ||
    url.hostname === "::1";
  if (!loopback) return origins;
  const devApi = `${url.protocol}//${url.hostname}:${DEV_API_PORT}`;
  if (!origins.includes(devApi)) origins.push(devApi);
  return origins;
}

/** The origins `loginCode` accepts, read from this shell's own values. */
export function loginQrOrigins(): readonly string[] {
  return acceptedLoginQrOrigins({
    origin: loginQrOrigin(),
    pageOrigin: typeof window === "undefined" ? "" : window.location.origin,
    dev: Boolean(import.meta.env.DEV),
  });
}
