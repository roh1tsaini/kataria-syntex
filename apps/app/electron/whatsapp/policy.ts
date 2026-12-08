/**
 * WhatsApp tab policy: which URLs may load, which permissions WhatsApp Web
 * gets, the browser identity it sees, and overlay message validation.
 * Pure (no Electron import) so Bun unit tests cover it.
 */

import type { WhatsAppTabBounds, WhatsAppTabPresentation } from "./types";

export const WHATSAPP_URL = "https://web.whatsapp.com/";

/** Persistent, PC-local session of the primary WhatsApp account, kept apart
 *  from the business app's session. Added accounts use
 *  `persist:whatsapp-<uuid>` (accounts.ts). */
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

/** The WhatsApp tab's top frame only ever shows WhatsApp Web itself. */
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
  if (!url || url.port !== "") return false;
  return FRAME_HOST_SUFFIXES.some(
    (suffix) => url.hostname === suffix || url.hostname.endsWith(`.${suffix}`),
  );
}

/** WhatsApp's own icon (logo.ts) is fetched only over https from WhatsApp
 *  and Meta static hosts, never from a page-chosen address elsewhere. */
export function isWhatsAppIconUrl(raw: string): boolean {
  return raw.startsWith("https:") && isWhatsAppFrameUrl(raw);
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
      return (
        msSinceUserGesture >= 0 && msSinceUserGesture <= MEDIA_GESTURE_WINDOW_MS
      );
    default:
      return false;
  }
}

/** Permission checks (queries) never grant anything by themselves. Media
 *  is denied here outright, so camera and microphone can only ever be
 *  granted by the request handler's gesture rule; notifications and
 *  copying text need no gesture and may be reported as allowed. */
export function checkWhatsAppPermission(
  permission: string,
  requestingUrl: string,
): boolean {
  if (!isWhatsAppAppUrl(requestingUrl)) return false;
  return (
    permission === "notifications" || permission === "clipboard-sanitized-write"
  );
}

/** The transparent surface adds shadow space around the visible card. */
const OVERLAY_SURFACE_PADDING = 12;
const OVERLAY_RIGHT_GAP = 16 - OVERLAY_SURFACE_PADDING;
/** The visible card sits 96 pixels above the canvas bottom so WhatsApp's
 *  composer and preview Send button stay clear. */
const OVERLAY_BOTTOM_CLEARANCE = 96 - OVERLAY_SURFACE_PADDING;

const OVERLAY_SIZE = {
  width: 360 + 2 * OVERLAY_SURFACE_PADDING,
  minHeight: 96,
} as const;

/** Upper bound on any reported height, far above any real card. */
const OVERLAY_HEIGHT_CEILING = 4_000;

/** The renderer reports the height of the whole padded surface. */
export function parseOverlayHeight(raw: unknown): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  return Math.min(
    OVERLAY_HEIGHT_CEILING,
    Math.max(OVERLAY_SIZE.minHeight, Math.ceil(raw)),
  );
}

/** Tallest padded surface that fits above the composer clearance of a
 *  canvas this tall; the card scrolls its file list to stay inside it. */
export function overlayHeightBudget(canvasHeight: number): number {
  return Math.max(0, Math.floor(canvasHeight) - OVERLAY_BOTTOM_CLEARANCE);
}

export function fitOverlayBounds(
  pane: WhatsAppTabBounds,
  surfaceHeight: number,
): WhatsAppTabBounds | null {
  const { x, y, width, height } = pane;
  const overlayWidth = Math.min(
    OVERLAY_SIZE.width,
    width - 2 * OVERLAY_RIGHT_GAP,
  );
  const overlayHeight = Math.min(surfaceHeight, overlayHeightBudget(height));
  if (
    overlayWidth <= 2 * OVERLAY_SURFACE_PADDING ||
    overlayHeight < OVERLAY_SIZE.minHeight
  )
    return null;
  return {
    x: x + width - overlayWidth - OVERLAY_RIGHT_GAP,
    y: y + height - overlayHeight - OVERLAY_BOTTOM_CLEARANCE,
    width: overlayWidth,
    height: overlayHeight,
  };
}

/** The canvas corner radius in whole Electron DIPs. */
const MAX_CANVAS_RADIUS = 64;
export function fitTabRadius(radius: number, zoom: number): number {
  if (!Number.isFinite(radius) || !Number.isFinite(zoom) || zoom <= 0) return 0;
  return Math.max(0, Math.min(MAX_CANVAS_RADIUS, Math.round(radius * zoom)));
}

/** Undefined rejects malformed messages, while null closes the tab. */
export function parseTabPresentation(
  raw: unknown,
): WhatsAppTabPresentation | undefined {
  if (raw === null) return null;
  if (
    typeof raw !== "object" ||
    !raw ||
    !("id" in raw) ||
    typeof raw.id !== "string" ||
    !/^[a-zA-Z0-9_-]{1,80}$/.test(raw.id) ||
    !("revision" in raw) ||
    typeof raw.revision !== "number" ||
    !Number.isSafeInteger(raw.revision) ||
    raw.revision < 0 ||
    !("radius" in raw) ||
    !isFiniteNumber(raw.radius) ||
    raw.radius < 0 ||
    raw.radius > MAX_CANVAS_RADIUS ||
    !("bounds" in raw)
  )
    return undefined;
  const { id, revision, radius, bounds } = raw;
  if (bounds === null) return { id, revision, bounds, radius };
  if (
    typeof bounds !== "object" ||
    !bounds ||
    !("x" in bounds) ||
    !("y" in bounds) ||
    !("width" in bounds) ||
    !("height" in bounds)
  )
    return undefined;
  const { x, y, width, height } = bounds;
  if (
    !isFiniteNumber(x) ||
    !isFiniteNumber(y) ||
    !isFiniteNumber(width) ||
    !isFiniteNumber(height) ||
    width <= 0 ||
    height <= 0
  )
    return undefined;
  return { id, revision, bounds: { x, y, width, height }, radius };
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Convert CSS coordinates to whole Electron DIPs without covering content
 * outside the pane or window, including when the last measure was pre-resize. */
export function fitTabBounds(
  pane: WhatsAppTabBounds,
  content: Pick<WhatsAppTabBounds, "width" | "height">,
  zoom: number,
): WhatsAppTabBounds | null {
  const x = Math.max(0, Math.ceil(pane.x * zoom));
  const y = Math.max(0, Math.ceil(pane.y * zoom));
  const right = Math.min(
    content.width,
    Math.floor((pane.x + pane.width) * zoom),
  );
  const bottom = Math.min(
    content.height,
    Math.floor((pane.y + pane.height) * zoom),
  );
  if (right <= x || bottom <= y) return null;
  return { x, y, width: right - x, height: bottom - y };
}
