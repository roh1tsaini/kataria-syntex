/**
 * WhatsApp window policy: which URLs may load, which permissions WhatsApp Web
 * gets, the browser identity it sees, and overlay message validation.
 * Pure (no Electron import) so Bun unit tests cover it.
 */

export const WHATSAPP_URL = "https://web.whatsapp.com/";

/** Persistent, PC-local session kept apart from the business app's session. */
export const WHATSAPP_PARTITION = "persist:whatsapp";

function parseHttps(raw: string): URL | null {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" &&
      url.username === "" &&
      url.password === ""
      ? url
      : null;
  } catch {
    return null;
  }
}

/** The WhatsApp window's top frame only ever shows WhatsApp Web itself. */
export function isWhatsAppAppUrl(raw: string): boolean {
  const url = parseHttps(raw);
  return url !== null && url.host === "web.whatsapp.com";
}

/** WhatsApp and Meta hosts WhatsApp Web may load inside frames. */
const FRAME_HOST_SUFFIXES = [
  "whatsapp.com",
  "whatsapp.net",
  "facebook.com",
  "fbcdn.net",
];

export function isWhatsAppFrameUrl(raw: string): boolean {
  if (raw === "about:blank" || raw === "about:srcdoc") return true;
  const url = parseHttps(raw);
  if (!url) return false;
  return FRAME_HOST_SUFFIXES.some(
    (suffix) => url.hostname === suffix || url.hostname.endsWith(`.${suffix}`),
  );
}

/** Links leaving WhatsApp open in the default browser only over https. */
export function isSafeExternalHttps(raw: string): boolean {
  return parseHttps(raw) !== null;
}

/** A normal current-Chrome identity for the WhatsApp session only, derived
 *  from the bundled Chromium so it tracks Electron upgrades. Chrome's reduced
 *  user agent reports only the major version. */
export function whatsAppUserAgent(
  chromeVersion: string,
  platform: NodeJS.Platform,
): string {
  const major = /^(\d+)/.exec(chromeVersion)?.[1] ?? "0";
  const system =
    platform === "darwin"
      ? "Macintosh; Intel Mac OS X 10_15_7"
      : platform === "win32"
        ? "Windows NT 10.0; Win64; x64"
        : "X11; Linux x86_64";
  return `Mozilla/5.0 (${system}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

/** How long after a click or key press a camera or microphone request still
 *  counts as started by the user. */
export const MEDIA_GESTURE_WINDOW_MS = 5_000;

/** Permission decision for the WhatsApp session. Notifications and copying
 *  text are allowed; camera and microphone only right after the user pressed
 *  something; everything else is denied. */
export function allowWhatsAppPermission(
  permission: string,
  requestingUrl: string,
  msSinceUserGesture: number,
): boolean {
  if (!isWhatsAppAppUrl(requestingUrl)) return false;
  switch (permission) {
    case "notifications":
    case "clipboard-sanitized-write":
      return true;
    case "media":
      return msSinceUserGesture <= MEDIA_GESTURE_WINDOW_MS;
    default:
      return false;
  }
}

/** Permission checks (queries) never grant anything by themselves; media
 *  still goes through the request handler's gesture rule. */
export function checkWhatsAppPermission(
  permission: string,
  requestingUrl: string,
): boolean {
  if (!isWhatsAppAppUrl(requestingUrl)) return false;
  return (
    permission === "notifications" ||
    permission === "clipboard-sanitized-write" ||
    permission === "media"
  );
}

/** Overlay card size reports: whole CSS pixels inside fixed bounds. */
export const OVERLAY_SIZE = {
  width: 360,
  minHeight: 96,
  maxHeight: 360,
} as const;

export function parseOverlayHeight(raw: unknown): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  return Math.min(
    OVERLAY_SIZE.maxHeight,
    Math.max(OVERLAY_SIZE.minHeight, Math.ceil(raw)),
  );
}
