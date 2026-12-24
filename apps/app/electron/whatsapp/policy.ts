/**
 * WhatsApp tab policy: which URLs may load, which permissions WhatsApp Web
 * gets, the browser identity it sees, and overlay message validation.
 * Pure (no Electron import) so Bun unit tests cover it.
 */

import type {
  WhatsAppMenuEntry,
  WhatsAppMenuIconName,
  WhatsAppMenuModel,
  WhatsAppMenuPlacement,
  WhatsAppMenuRequest,
  WhatsAppTabBounds,
  WhatsAppTabPresentation,
} from "./types";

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

// ── Menu overlay ────────────────────────────────────────────────────────────

const MENU_KINDS = new Set<WhatsAppMenuModel["kind"]>([
  "account",
  "new-tab",
  "company",
]);
const MENU_ICONS = new Set<WhatsAppMenuIconName>([
  "check",
  "plus",
  "pencil",
  "logout",
  "trash",
  "file",
  "home",
  "orders",
  "job-work",
  "challans",
  "analysis",
  "color-recipes",
  "masters",
  "recycle-bin",
  "whatsapp",
]);
const MENU_ROLES = new Set(["menuitem", "menuitemradio", "option"]);
const MENU_LOGO_SOURCE =
  /^data:image\/(?:svg\+xml|png|x-icon|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const MENU_MAX_ENTRIES = 200;
const MENU_MAX_LABEL = 200;
const MENU_MAX_ID = 80;
const MENU_MAX_SIZE = 10_000;
const MENU_MAX_OFFSET = 64;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function boundedString(value: unknown, max: number): string | null {
  return typeof value === "string" && value.length > 0 && value.length <= max
    ? value
    : null;
}

function parseMenuEntry(raw: unknown): WhatsAppMenuEntry | null {
  if (!isRecord(raw) || typeof raw.type !== "string") return null;
  if (raw.type === "separator") return { type: "separator" };
  if (raw.type === "group-label" || raw.type === "empty") {
    const label = boundedString(raw.label, MENU_MAX_LABEL);
    return label === null ? null : { type: raw.type, label };
  }
  if (raw.type !== "item") return null;
  const id = boundedString(raw.id, MENU_MAX_ID);
  const label = boundedString(raw.label, MENU_MAX_LABEL);
  if (id === null || label === null) return null;
  const entry: Extract<WhatsAppMenuEntry, { type: "item" }> = {
    type: "item",
    id,
    label,
  };
  if (raw.value !== undefined) {
    if (typeof raw.value !== "string" || raw.value.length > MENU_MAX_LABEL)
      return null;
    entry.value = raw.value;
  }
  if (raw.icon !== undefined) {
    if (
      typeof raw.icon !== "string" ||
      !MENU_ICONS.has(raw.icon as WhatsAppMenuIconName)
    )
      return null;
    entry.icon = raw.icon as WhatsAppMenuIconName;
  }
  for (const key of [
    "checked",
    "disabled",
    "destructive",
    "addRow",
    "waiting",
  ] as const) {
    if (raw[key] === undefined) continue;
    if (typeof raw[key] !== "boolean") return null;
    entry[key] = raw[key];
  }
  if (raw.waitingLabel !== undefined) {
    if (
      typeof raw.waitingLabel !== "string" ||
      raw.waitingLabel.length > MENU_MAX_LABEL
    )
      return null;
    entry.waitingLabel = raw.waitingLabel;
  }
  if (raw.role !== undefined) {
    if (typeof raw.role !== "string" || !MENU_ROLES.has(raw.role)) return null;
    entry.role = raw.role as NonNullable<typeof entry.role>;
  }
  return entry;
}

function parseMenuModel(raw: unknown): WhatsAppMenuModel | null {
  if (!isRecord(raw)) return null;
  if (
    typeof raw.kind !== "string" ||
    !MENU_KINDS.has(raw.kind as WhatsAppMenuModel["kind"])
  )
    return null;
  const ariaLabel = boundedString(raw.ariaLabel, MENU_MAX_LABEL);
  if (ariaLabel === null || !Array.isArray(raw.entries)) return null;
  if (raw.entries.length > MENU_MAX_ENTRIES) return null;
  const entries: WhatsAppMenuEntry[] = [];
  for (const item of raw.entries) {
    const entry = parseMenuEntry(item);
    if (!entry) return null;
    entries.push(entry);
  }
  const model: WhatsAppMenuModel = {
    kind: raw.kind as WhatsAppMenuModel["kind"],
    ariaLabel,
    entries,
  };
  if (raw.logo !== undefined && raw.logo !== null) {
    model.logo =
      typeof raw.logo === "string" && MENU_LOGO_SOURCE.test(raw.logo)
        ? raw.logo
        : null;
  }
  if (raw.searchable !== undefined) {
    if (typeof raw.searchable !== "boolean") return null;
    model.searchable = raw.searchable;
  }
  if (raw.searchPlaceholder !== undefined) {
    if (
      typeof raw.searchPlaceholder !== "string" ||
      raw.searchPlaceholder.length > 100
    )
      return null;
    model.searchPlaceholder = raw.searchPlaceholder;
  }
  if (raw.selectedValue !== undefined) {
    if (
      raw.selectedValue !== null &&
      (typeof raw.selectedValue !== "string" ||
        raw.selectedValue.length > MENU_MAX_LABEL)
    )
      return null;
    model.selectedValue = raw.selectedValue;
  }
  return model;
}

/** Validates a menu request from the trusted business renderer. */
export function parseMenuRequest(raw: unknown): WhatsAppMenuRequest | null {
  if (!isRecord(raw)) return null;
  const menuId = boundedString(raw.menuId, MENU_MAX_ID);
  if (menuId === null) return null;
  const model = parseMenuModel(raw.model);
  if (!model) return null;
  if (!isRecord(raw.anchor) || !isRecord(raw.viewport)) return null;
  const anchor = raw.anchor;
  const viewport = raw.viewport;
  if (
    !isFiniteNumber(anchor.x) ||
    !isFiniteNumber(anchor.y) ||
    !isFiniteNumber(anchor.width) ||
    !isFiniteNumber(anchor.height) ||
    anchor.width < 0 ||
    anchor.height < 0 ||
    !isFiniteNumber(viewport.width) ||
    !isFiniteNumber(viewport.height) ||
    viewport.width <= 0 ||
    viewport.height <= 0 ||
    viewport.width > MENU_MAX_SIZE ||
    viewport.height > MENU_MAX_SIZE
  )
    return null;
  let side: "bottom" | "top" = "bottom";
  if (raw.side !== undefined) {
    if (raw.side !== "bottom" && raw.side !== "top") return null;
    side = raw.side;
  }
  let align: "start" | "end" = "start";
  if (raw.align !== undefined) {
    if (raw.align !== "start" && raw.align !== "end") return null;
    align = raw.align;
  }
  let sideOffset = 6;
  if (raw.sideOffset !== undefined) {
    if (
      !isFiniteNumber(raw.sideOffset) ||
      raw.sideOffset < 0 ||
      raw.sideOffset > MENU_MAX_OFFSET
    )
      return null;
    sideOffset = raw.sideOffset;
  }
  let collisionPadding = 12;
  if (raw.collisionPadding !== undefined) {
    if (
      !isFiniteNumber(raw.collisionPadding) ||
      raw.collisionPadding < 0 ||
      raw.collisionPadding > MENU_MAX_OFFSET
    )
      return null;
    collisionPadding = raw.collisionPadding;
  }
  return {
    menuId,
    model,
    anchor: {
      x: anchor.x,
      y: anchor.y,
      width: anchor.width,
      height: anchor.height,
    },
    viewport: { width: viewport.width, height: viewport.height },
    side,
    align,
    sideOffset,
    collisionPadding,
  };
}

/** The menu overlay reports its natural size in CSS pixels (DIPs). */
export function parseMenuSize(
  rawWidth: unknown,
  rawHeight: unknown,
): { width: number; height: number } | null {
  if (
    !isFiniteNumber(rawWidth) ||
    !isFiniteNumber(rawHeight) ||
    rawWidth <= 0 ||
    rawHeight <= 0 ||
    rawWidth > MENU_MAX_SIZE ||
    rawHeight > MENU_MAX_SIZE
  )
    return null;
  return { width: Math.ceil(rawWidth), height: Math.ceil(rawHeight) };
}

/** Places the menu below its trigger, flipping above or clamping to the
 *  viewport when it does not fit, and returns the overlay view's bounds. */
export function fitMenuBounds(
  request: WhatsAppMenuRequest,
  size: { width: number; height: number },
  content: Pick<WhatsAppTabBounds, "width" | "height">,
  zoom: number,
): Omit<WhatsAppMenuPlacement, "seq"> | null {
  if (!isFiniteNumber(zoom) || zoom <= 0) return null;
  const pad = request.collisionPadding ?? 12;
  const offset = request.sideOffset ?? 6;
  const vw = request.viewport.width;
  const vh = request.viewport.height;
  const maxWidth = Math.max(0, vw - 2 * pad);
  const width = Math.min(Math.ceil(size.width / zoom), Math.floor(maxWidth));
  if (width < 1) return null;
  const anchor = request.anchor;
  const spaceBelow = Math.max(
    0,
    vh - (anchor.y + anchor.height) - offset - pad,
  );
  const spaceAbove = Math.max(0, anchor.y - offset - pad);
  const preferred = request.side ?? "bottom";
  let side: "bottom" | "top";
  let space: number;
  if (preferred === "bottom") {
    if (size.height / zoom <= spaceBelow) {
      side = "bottom";
      space = spaceBelow;
    } else if (size.height / zoom <= spaceAbove) {
      side = "top";
      space = spaceAbove;
    } else if (spaceBelow >= spaceAbove) {
      side = "bottom";
      space = spaceBelow;
    } else {
      side = "top";
      space = spaceAbove;
    }
  } else if (size.height / zoom <= spaceAbove) {
    side = "top";
    space = spaceAbove;
  } else if (size.height / zoom <= spaceBelow) {
    side = "bottom";
    space = spaceBelow;
  } else if (spaceAbove >= spaceBelow) {
    side = "top";
    space = spaceAbove;
  } else {
    side = "bottom";
    space = spaceBelow;
  }
  const height = Math.min(Math.ceil(size.height / zoom), Math.floor(space));
  if (height < 1) return null;
  const align = request.align ?? "start";
  let x = align === "end" ? anchor.x + anchor.width - width : anchor.x;
  x = Math.max(pad, Math.min(vw - pad - width, x));
  let y =
    side === "bottom"
      ? anchor.y + anchor.height + offset
      : anchor.y - offset - height;
  y = Math.max(pad, Math.min(vh - pad - height, y));
  const left = Math.max(0, Math.ceil(x * zoom));
  const top = Math.max(0, Math.ceil(y * zoom));
  const right = Math.min(content.width, Math.floor((x + width) * zoom));
  const bottom = Math.min(content.height, Math.floor((y + height) * zoom));
  if (right <= left || bottom <= top) return null;
  const bounds = { x: left, y: top, width: right - left, height: bottom - top };
  return {
    bounds,
    width: bounds.width,
    height: bounds.height,
    availableWidth: Math.max(1, Math.floor(maxWidth * zoom)),
    availableHeight: bounds.height,
    side,
    align,
    transformOrigin: `${side === "bottom" ? "top" : "bottom"} ${align === "start" ? "left" : "right"}`,
  };
}
