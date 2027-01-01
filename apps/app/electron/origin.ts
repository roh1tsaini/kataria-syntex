/**
 * Where this shell runs and what counts as "inside the app". Navigation,
 * window opens, IPC senders and permission grants all compare parsed origins,
 * never string prefixes, where `https://app.example.com.evil.com` starts with
 * `https://app.example.com` and would be trusted.
 */
import { app, shell } from "electron";

export const DEV = process.env.KC_DEV === "1" && !app.isPackaged;

// Baked at build time from APP_URL via electron/build.ts (--define
// KC_API_ORIGIN); dev overrides with localhost. A packaged build without the
// define must fail loudly: a placeholder origin would silently dead-end
// every API call.
export const API_ORIGIN =
  process.env.KC_API_ORIGIN ?? (DEV ? "http://localhost:3000" : "");
if (!DEV && !API_ORIGIN.startsWith("https://")) {
  throw new Error(
    "KC_API_ORIGIN missing, so rebuild the desktop bundle via electron/build.ts",
  );
}

/** The app's own surface: the Vite dev server in development (Dev mode sets
 *  KC_DEV_ORIGIN to its own port), the packaged bundle otherwise. */
export const APP_ORIGIN = DEV
  ? (process.env.KC_DEV_ORIGIN ?? "http://localhost:1420")
  : "app://bundle";

// Runtime path only: Bun's bundler replaces __dirname with the build machine's
// source directory, which is fiction once the app is installed. This is
// resources/app.asar when packaged, apps/app in dev.
export const APP_ROOT = app.getAppPath();

function parseUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/** Protocol and host equality. `app://bundle/x` and `app://bundle` share an
 *  origin; `…workers.dev.evil.com` does not share one with `…workers.dev`. */
function sameOrigin(a: string, b: string): boolean {
  const x = parseUrl(a);
  const y = parseUrl(b);
  return !!x && !!y && x.protocol === y.protocol && x.host === y.host;
}

/** The API origin is never a navigation target: the window loads only the
 *  bundle, and handing the top frame to the API origin would let a page
 *  response replace the app. */
export function isInternalUrl(raw: string): boolean {
  return sameOrigin(raw, APP_ORIGIN);
}

/** Only the app's own published release files may be handed to the browser. */
export function isReleaseUrl(raw: string): boolean {
  return (
    sameOrigin(raw, API_ORIGIN) &&
    parseUrl(raw)?.pathname.startsWith("/releases/") === true
  );
}

/** Links leave the app only over the web: `file:`, `smb:`, UNC paths and
 *  custom schemes must never reach the OS handler. */
export function openExternal(raw: string): void {
  const protocol = parseUrl(raw)?.protocol;
  if (protocol === "https:" || protocol === "http:")
    void shell.openExternal(raw).catch(() => {});
}
