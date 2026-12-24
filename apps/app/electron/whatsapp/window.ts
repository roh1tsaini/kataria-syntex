/**
 * Desktop-only WhatsApp tab (apps/app/spec.md "Desktop: WhatsApp sharing").
 *
 * The business renderer draws the tab's toolbar (account switcher, Reload)
 * and a rounded canvas frame. Main fills that canvas with native views:
 * - one WebContentsView per visited WhatsApp account: official WhatsApp Web,
 *   unmodified, in that account's persistent partition, sandboxed, no
 *   preload and no Node. Views stay alive while the tab is open, so a
 *   preview left unsent survives switching accounts back and forth.
 * - overlay: the app-owned floating "Attach PDF" card on a transparent view
 *   (app bundle + overlay-preload), sized to the card so every other pixel
 *   stays clickable in WhatsApp. Created on the first real tab presentation
 *   (ensureOverlay), never at launch.
 *
 * Accounts live in accounts.ts. Attaching uses the DevTools protocol on the
 * WhatsApp view only while the user's click is being handled: a trusted file
 * drop first, the document file input second. Selectors and probes live in
 * whatsapp-dom.ts.
 */
import {
  app,
  BrowserWindow,
  clipboard,
  ipcMain,
  Menu,
  session,
  shell,
  WebContentsView,
  type Debugger,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
  type Session,
} from "electron";
import { lstat, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import {
  MAX_ACCOUNTS,
  PRIMARY_ACCOUNT_ID,
  addAccount,
  createAccountStore,
  isAccountId,
  partitionForAccount,
  removeAccount,
  renameAccount,
  seedAccounts,
  selectAccount,
  setAccountRemovalPending,
  type AccountStore,
  type AccountsFile,
} from "./accounts";
import {
  ATTACHED_FILE_TTL_MS,
  SHARE_LIMITS,
  createShareFolder,
  parseShareRequest,
  removeShareFolder,
  removeShareFolderSync,
  shareFileNames,
  shareRoot,
  sweepShareRoot,
  type ShareDocument,
} from "./files";
import {
  LOGO_LIMITS,
  createLogoCache,
  fetchBestLogo,
  type LogoCache,
} from "./logo";
import {
  WHATSAPP_URL,
  allowWhatsAppPermission,
  checkWhatsAppPermission,
  fitMenuBounds,
  fitOverlayBounds,
  fitTabBounds,
  fitTabRadius,
  isSafeExternalHttps,
  isWhatsAppAppUrl,
  isWhatsAppFrameUrl,
  overlayHeightBudget,
  parseMenuRequest,
  parseMenuSize,
  parseOverlayHeight,
  parseTabPresentation,
  whatsAppUserAgent,
} from "./policy";
import {
  buildWhatsAppThemeScript,
  isWhatsAppTheme,
  type WhatsAppTheme,
} from "./theme";
import {
  ACTIVE_CHAT_KEY_EXPRESSION,
  ATTACH_BUTTON_POINT_EXPRESSION,
  CHAT_ELEMENT_EXPRESSIONS,
  DOCUMENT_INPUT_EXPRESSION,
  DOCUMENT_ITEM_POINT_EXPRESSION,
  DROP_POINT_EXPRESSION,
  PANE_STATE_EXPRESSION,
  PREVIEW_OPEN_EXPRESSION,
  acceptsPdf,
  isPaneState,
  isPoint,
  type Point,
  type WhatsAppPageState,
} from "./whatsapp-dom";
import type {
  OverlayState,
  OverlayStatus,
  WhatsAppAccountResult,
  WhatsAppCommand,
  WhatsAppFocusTarget,
  WhatsAppMenuAction,
  WhatsAppMenuCloseReason,
  WhatsAppMenuClosed,
  WhatsAppMenuPlacement,
  WhatsAppMenuRender,
  WhatsAppMenuRequest,
  WhatsAppPaneState,
  WhatsAppShareResult,
  WhatsAppState,
  WhatsAppTabBounds,
  WhatsAppTabPresentation,
} from "./types";

const OVERLAY_PAGE = "whatsapp.html";
const MENU_PAGE = "whatsapp-menu.html";
const LAYOUT_EVENTS = [
  "resize",
  "maximize",
  "unmaximize",
  "enter-full-screen",
  "leave-full-screen",
] as const;
/** State polling while the active guest is visible. */
const POLL_MS = 1_500;
/** Isolated world for read-only probes; 999 is Electron's preload world. */
const PROBE_WORLD_ID = 1077;
/** Chromium's "load aborted" code: a newer navigation replaced this one. */
const LOAD_ABORTED = -3;
/** Fail clearing if Chromium has yet to confirm destruction by this deadline. */
const CLOSE_TIMEOUT_MS = 5_000;
/** Surfaces no work tab owns yet: WhatsApp loads hidden ahead of the first
 *  share. Never a valid tab id (`parseTabPresentation` needs 1 character). */
const WARM_ID = "";
/** The warm guest waits for this long without a business-API call, so its
 *  load never competes with sign-in, masters or the landing register. */
const PRELOAD_QUIET_MS = 5_000;
/** Even a busy app warms the guest by this cap: an idle-but-open window
 *  still gets its preloaded tab instead of waiting forever. */
const PRELOAD_MAX_WAIT_MS = 30_000;

type WhatsAppHost = {
  /** URL of an app-bundle page, e.g. `whatsapp.html`. */
  appPageUrl: (page: string) => string;
  /** Folder holding the built preload bundles. */
  preloadDir: string;
  /** Folder for the saved account list (userData). */
  dataDir: string;
  devTools: boolean;
  getWindow: () => BrowserWindow | null;
  /** The renderer's `--card`, the canvas behind WhatsApp's first paint. */
  cardColor: () => string;
  /** The app's resolved light or dark mode, for WhatsApp's own theme. */
  themeMode: () => WhatsAppTheme;
  /** The business-app renderer guard (`isTrustedSender` in main.ts). */
  isTrustedAppSender: (event: IpcMainInvokeEvent) => boolean;
};

type Queue = {
  folder: string;
  files: { name: string; path: string }[];
  /** The account that was active when preparing these files started. */
  accountId: string;
};
type ShareJob = {
  folder: string | null;
  pdfWindow: BrowserWindow | null;
  accountId: string | null;
};

type AccountView = {
  accountId: string;
  partition: string;
  view: WebContentsView;
  load: Exclude<WhatsAppPaneState, "signed-out">;
  pageState: WhatsAppPageState;
  probing: boolean;
  paneRevision: number;
  boundsRevision: number;
  /** Border radius last applied, so an unchanged layout skips the native call. */
  radius: number;
  closing: boolean;
  /** This page load already reported its icons; later reports are
   *  WhatsApp redrawing them with an unread count. */
  faviconSeen: boolean;
  /** DevTools script id for the injected theme script, when attached. */
  themeScriptId: string | null;
  /** Serializes theme script updates for this guest. */
  themeScriptQueue: Promise<void>;
};

type Surfaces = {
  win: BrowserWindow;
  id: string;
  /** Last presentation applied; older ones are ignored. */
  revision: number;
  /** The canvas in the renderer's viewport CSS pixels; null keeps the tab
   *  open but out of view. */
  bounds: WhatsAppTabBounds | null;
  radius: number;
  views: Map<string, AccountView>;
  /** The floating attach card, created on the first real tab presentation
   *  (see ensureOverlay), so a launch that never opens the tab never pays for
   *  that renderer. Null until then. */
  overlay: WebContentsView | null;
  overlayReady: boolean;
  /** The card reported a height for the current files. */
  overlayMeasured: boolean;
  /** The transparent menu overlay above WhatsApp, created on the first menu
   *  open so a launch that never opens one never pays for that renderer. */
  menu: WebContentsView | null;
  menuReady: boolean;
  /** The open menu, or null when none is open. */
  menuRequest: WhatsAppMenuRequest | null;
  menuSeq: number;
  /** Window content size when the menu was placed, so a resize closes it. */
  menuWindow: { width: number; height: number } | null;
  lastUserGesture: number;
};

type Attaching = {
  queue: Queue;
  controller: AbortController;
};

let host: WhatsAppHost | null = null;
let store: AccountStore | null = null;
let registry: AccountsFile = seedAccounts();
let accountsReady: Promise<void> = Promise.resolve();
/** No account view opens before the saved list says which one is active. */
let accountsLoaded = false;
let accountsReadFailed = false;
let accountActionInProgress = false;
let surfaces: Surfaces | null = null;
let queue: Queue | null = null;
let attaching: Attaching | null = null;
let status: OverlayStatus = "ready";
let overlayHeight = 140;
let overlaySeq = 0;
let queueRevision = 0;
/** First state sequence that carried the current files. */
let queueSeq = 0;
/** The state the card was last sent. Compared field by field: the card and
 *  the toolbar are re-checked on every layout frame, and serializing the whole
 *  state per frame was the cost on the resize hot path. */
let lastOverlayState: Omit<OverlayState, "seq"> | null = null;
/** The state the toolbar was last sent, with the logo revision that stood in
 *  for comparing the logo's data URL. */
let lastRendererState: { state: WhatsAppState; logoRevision: number } | null =
  null;
let logoCache: LogoCache | null = null;
/** WhatsApp's own logo for the tab, as an image data URL (logo.ts). */
let logo: string | null = null;
/** Changes with the logo, so state pushes compare a number, not the image. */
let logoRevision = 0;
let logoFetch: AbortController | null = null;
let cardColor: string | null = null;
/** The app's resolved light or dark mode for WhatsApp's own theme. */
let themeMode: WhatsAppTheme | null = null;
let pollTimer: NodeJS.Timeout | null = null;
/** One pending layout while a resize burst runs; see scheduleLayout. */
let layoutTimer: NodeJS.Timeout | null = null;
let preloadTimer: NodeJS.Timeout | null = null;
/** The warm guest's latest allowed start, set when it is first scheduled. */
let preloadDeadline: number | null = null;
/** Changes whenever a tab closes, so requests from a closed tab go stale even
 *  though its preloaded surfaces carry on. */
let tabGeneration = 0;
/** The job object identifies the request across asynchronous PDF generation. */
let activeShare: ShareJob | null = null;
let shareRootReady: Promise<boolean> | null = null;
/** Partitions whose sign-in is being cleared; no view may open on them. */
const clearing = new Set<string>();
/** Detached guests stay tracked until destroyed, including across tab closes. */
const partitionViews = new Map<
  string,
  { surface: Surfaces; entry: AccountView }
>();
/** Attached share folders waiting for their delayed delete. */
const pendingDeletes = new Map<string, NodeJS.Timeout>();
const configuredPartitions = new Set<string>();

/** What one IPC channel does. The desktop shell registers the channels and
 *  forwards to callWhatsAppIpc below, so it can register them at launch
 *  without loading this module. */
type IpcHandler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;
let ipcHandlers = new Map<string, IpcHandler>();

const root = () => shareRoot(app.getPath("temp"));

async function prepareShareRoot(): Promise<boolean> {
  const folder = root();
  await mkdir(folder, { mode: 0o700 }).catch(() => {});
  const stat = await lstat(folder).catch(() => null);
  if (!stat?.isDirectory()) return false;
  const user = process.getuid?.();
  // In a shared temp directory another user can pre-create the root.
  if (user !== undefined && (stat.uid !== user || (stat.mode & 0o022) !== 0))
    return false;
  await sweepShareRoot(folder);
  return true;
}

function requireHost(): WhatsAppHost {
  if (!host) throw new Error("whatsapp_not_initialized");
  return host;
}

/** A canvas color in the one form `setBackgroundColor` accepts safely:
 *  strict `#rrggbb` hex, lowercased. Anything else is refused before it
 *  reaches a native call. */
const STRICT_HEX_COLOR = /^#[0-9a-f]{6}$/i;

function strictHexColor(value: string): string | null {
  return STRICT_HEX_COLOR.test(value) ? value.toLowerCase() : null;
}

function currentCardColor(): string {
  const candidate = cardColor ?? requireHost().cardColor();
  return strictHexColor(candidate) ?? "#ffffff";
}

function currentTheme(): WhatsAppTheme {
  if (themeMode !== null) return themeMode;
  const fromHost = host?.themeMode();
  return isWhatsAppTheme(fromHost) ? fromHost : "light";
}

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  fallback: T,
): Promise<T> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(fallback);
    }, ms);
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

async function installThemeScript(
  entry: AccountView,
  theme: WhatsAppTheme,
): Promise<void> {
  const wc = entry.view.webContents;
  if (!wc || wc.isDestroyed()) return;
  if (typeof wc.executeJavaScript !== "function") return;
  const dbg = wc.debugger;
  try {
    if (!dbg.isAttached()) dbg.attach("1.3");
  } catch {
    return;
  }
  const enabled = await withTimeout(
    dbg.sendCommand("Page.enable").then(
      () => true,
      () => false,
    ),
    2_000,
    false,
  );
  if (!enabled) return;
  if (entry.themeScriptId) {
    const previous = entry.themeScriptId;
    entry.themeScriptId = null;
    await withTimeout(
      dbg
        .sendCommand("Page.removeScriptToEvaluateOnNewDocument", {
          identifier: previous,
        })
        .catch(() => undefined),
      2_000,
      undefined,
    );
  }
  const result = await withTimeout(
    dbg
      .sendCommand("Page.addScriptToEvaluateOnNewDocument", {
        source: buildWhatsAppThemeScript(theme),
      })
      .catch(() => null),
    2_000,
    null,
  );
  const identifier = (result as { identifier?: unknown } | null)?.identifier;
  if (typeof identifier === "string") entry.themeScriptId = identifier;
}

function queueThemeScript(entry: AccountView, theme: WhatsAppTheme): void {
  entry.themeScriptQueue = entry.themeScriptQueue
    .then(() => installThemeScript(entry, theme))
    .catch(() => {});
}

function applyThemeToView(entry: AccountView, theme: WhatsAppTheme): void {
  const wc = entry.view.webContents;
  if (!wc || wc.isDestroyed()) return;
  if (typeof wc.executeJavaScript !== "function") return;
  if (!isWhatsAppAppUrl(wc.getURL())) return;
  const call = `(() => { const api = window.__kcWhatsAppTheme; if (api && typeof api.apply === "function") { api.apply(${JSON.stringify(theme)}); return true; } return false; })()`;
  void wc
    .executeJavaScript(call)
    .then((applied: unknown) => {
      if (applied === true || wc.isDestroyed()) return;
      return wc.executeJavaScript(buildWhatsAppThemeScript(theme));
    })
    .catch(() => {
      // The page may be navigating or closing; the next load applies the theme.
    });
}

// ── Sessions ────────────────────────────────────────────────────────────────

function activeEntry(s: Surfaces): AccountView | null {
  const entry = s.views.get(registry.activeAccountId);
  return entry && !entry.closing && !clearing.has(entry.partition)
    ? entry
    : null;
}

function shareAccountAvailable(accountId: string): boolean {
  const partition = partitionForAccount(accountId);
  return (
    partition !== null &&
    !clearing.has(partition) &&
    registry.accounts.some(
      (account) => account.id === accountId && !account.pendingRemoval,
    )
  );
}

/** The view that may use camera, microphone and notifications: the active
 *  account's, while it is on screen. */
function isActiveGuest(webContents: Electron.WebContents): boolean {
  const s = surfaces;
  const entry = s && activeEntry(s);
  return (
    !!entry && webContents === entry.view.webContents && entry.view.getVisible()
  );
}

/** Any open WhatsApp tab, hidden or on screen. Permission checks use this so a
 *  background tab can still raise its own notifications; camera and microphone
 *  stay out of reach because the media request goes through the active-view
 *  gesture rule, and checkWhatsAppPermission denies media outright. */
function isTrackedGuest(webContents: Electron.WebContents | null): boolean {
  if (!webContents) return false;
  const s = surfaces;
  if (!s) return false;
  for (const entry of s.views.values()) {
    if (webContents === entry.view.webContents) return true;
  }
  return false;
}

function whatsAppSession(partition: string): Session {
  const ses = session.fromPartition(partition);
  if (configuredPartitions.has(partition)) return ses;
  configuredPartitions.add(partition);
  ses.setUserAgent(
    whatsAppUserAgent(process.versions.chrome, process.platform),
  );
  ses.setPermissionRequestHandler(
    (webContents, permission, callback, details) => {
      const s = surfaces;
      callback(
        s !== null &&
          details.isMainFrame &&
          isActiveGuest(webContents) &&
          allowWhatsAppPermission(
            permission,
            details.requestingUrl,
            performance.now() - s.lastUserGesture,
          ),
      );
    },
  );
  ses.setPermissionCheckHandler(
    (webContents, permission, requestingOrigin, details) =>
      details.isMainFrame &&
      isTrackedGuest(webContents) &&
      checkWhatsAppPermission(
        permission,
        details.requestingUrl ?? requestingOrigin,
      ),
  );
  ses.setDevicePermissionHandler(() => false);
  // Downloads: the normal Save dialog, starting in the Downloads folder.
  ses.on("will-download", (_event, item) => {
    item.setSaveDialogOptions({
      defaultPath: join(app.getPath("downloads"), item.getFilename()),
    });
  });
  return ses;
}

function openExternalHttps(url: string): void {
  if (isSafeExternalHttps(url)) void shell.openExternal(url).catch(() => {});
}

// ── Views ───────────────────────────────────────────────────────────────────

function alive(s: Surfaces): boolean {
  const overlay = s.overlay;
  const menu = s.menu;
  return (
    !s.win.isDestroyed() &&
    s.win.webContents?.isDestroyed() === false &&
    // The card and menu may not exist yet; a destroyed one still counts as
    // gone.
    (overlay === null || overlay.webContents?.isDestroyed() === false) &&
    (menu === null || menu.webContents?.isDestroyed() === false)
  );
}

function viewAlive(entry: AccountView): boolean {
  return entry.view.webContents?.isDestroyed() === false;
}

/** Hides a view, handing focus back to the business app if it had it. */
function hideView(s: Surfaces, view: WebContentsView): void {
  if (!view.getVisible()) return;
  const restoreFocus =
    s.win.isFocused() &&
    view.webContents?.isDestroyed() === false &&
    view.webContents.isFocused();
  view.setVisible(false);
  if (restoreFocus && s.win.webContents?.isDestroyed() === false)
    s.win.webContents.focus();
}

function createOverlay(): WebContentsView {
  const h = requireHost();
  const view = new WebContentsView({
    webPreferences: {
      preload: join(h.preloadDir, "overlay-preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: h.devTools,
    },
  });
  view.setBackgroundColor("#00000000");
  const wc = view.webContents;
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  wc.on("will-frame-navigate", (event) => event.preventDefault());
  wc.on("will-redirect", (event) => event.preventDefault());
  void wc.setVisualZoomLevelLimits(1, 1).catch(() => {});
  wc.on("zoom-changed", () => wc.setZoomLevel(0));
  return view;
}

/**
 * The floating attach card's view, created the first time it can be needed.
 *
 * The warm WhatsApp guest (spec.md:1037, preloadWhatsApp) deliberately stays,
 * but the card is a second renderer plus a CSS parse that a launch which never
 * opens the WhatsApp tab must not pay for. Bounds, layering and behaviour are
 * unchanged once it exists: it is added above the account views, hidden, and
 * shown by syncOverlay once it has loaded and reported its height.
 */
function ensureOverlay(s: Surfaces): WebContentsView | null {
  const existing = s.overlay;
  if (existing && existing.webContents?.isDestroyed() === false)
    return existing;
  const h = host;
  if (!h || s.win.isDestroyed()) return null;
  const overlay = createOverlay();
  overlay.setVisible(false);
  // Later children draw above earlier ones; account views go in at index 0.
  s.win.contentView.addChildView(overlay);
  s.overlay = overlay;
  s.overlayReady = false;
  s.overlayMeasured = false;
  lastOverlayState = null;
  configureOverlayKeys(s, overlay);
  overlay.webContents.on("did-start-navigation", (details) => {
    if (!details.isMainFrame || details.isSameDocument) return;
    s.overlayReady = false;
    s.overlayMeasured = false;
    if (surfaces === s && alive(s)) hideOverlay(s);
  });
  overlay.webContents.on("did-finish-load", () => {
    if (surfaces !== s || s.overlay !== overlay) return;
    s.overlayReady = true;
    lastOverlayState = null;
    refresh();
  });
  void overlay.webContents.loadURL(h.appPageUrl(OVERLAY_PAGE)).catch(() => {});
  return overlay;
}

function createMenuView(): WebContentsView {
  const h = requireHost();
  const view = new WebContentsView({
    webPreferences: {
      preload: join(h.preloadDir, "menu-preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: h.devTools,
    },
  });
  view.setBackgroundColor("#00000000");
  const wc = view.webContents;
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  wc.on("will-frame-navigate", (event) => event.preventDefault());
  wc.on("will-redirect", (event) => event.preventDefault());
  void wc.setVisualZoomLevelLimits(1, 1).catch(() => {});
  wc.on("zoom-changed", () => wc.setZoomLevel(0));
  return view;
}

/**
 * The menu overlay's view, created on the first menu open. It is a separate
 * renderer so the account, "+" and company menus draw above WhatsApp without
 * hiding it; a launch that never opens a menu never pays for it.
 */
function ensureMenuView(s: Surfaces): WebContentsView | null {
  const existing = s.menu;
  if (existing && existing.webContents?.isDestroyed() === false)
    return existing;
  const h = host;
  if (!h || s.win.isDestroyed()) return null;
  const menu = createMenuView();
  menu.setVisible(false);
  // Above the account views and the attach card.
  s.win.contentView.addChildView(menu);
  s.menu = menu;
  s.menuReady = false;
  menu.webContents.on("did-start-navigation", (details) => {
    if (!details.isMainFrame || details.isSameDocument) return;
    const wasReady = s.menuReady;
    s.menuReady = false;
    if (wasReady && surfaces === s && alive(s)) hideMenu(s, "hide");
  });
  menu.webContents.on("did-finish-load", () => {
    if (surfaces !== s || s.menu !== menu) return;
    s.menuReady = true;
    const request = s.menuRequest;
    if (!request) {
      hideMenuView(s, false);
      return;
    }
    menu.webContents.send("kc:wa-menu:render", {
      seq: s.menuSeq,
      request,
      zoom: s.win.webContents.getZoomFactor(),
    } satisfies WhatsAppMenuRender);
  });
  void menu.webContents.loadURL(h.appPageUrl(MENU_PAGE)).catch(() => {});
  return menu;
}

function showMenu(s: Surfaces, request: WhatsAppMenuRequest): boolean {
  if (!alive(s)) return false;
  const entry = activeEntry(s);
  if (!entry || !viewAlive(entry) || !entry.view.getVisible()) return false;
  if (s.menuRequest) hideMenu(s, "hide");
  s.menuRequest = request;
  s.menuSeq++;
  s.menuWindow = null;
  const menu = ensureMenuView(s);
  if (!menu) {
    s.menuRequest = null;
    return false;
  }
  if (s.menuReady) {
    menu.webContents.send("kc:wa-menu:render", {
      seq: s.menuSeq,
      request,
      zoom: s.win.webContents.getZoomFactor(),
    } satisfies WhatsAppMenuRender);
  }
  return true;
}

function hideMenuView(s: Surfaces, focusApp: boolean): void {
  const menu = s.menu;
  if (!menu) return;
  const visible = menu.getVisible();
  const focused =
    visible &&
    menu.webContents?.isDestroyed() === false &&
    menu.webContents.isFocused();
  if (visible) menu.setVisible(false);
  if (focusApp && focused && s.win.webContents?.isDestroyed() === false)
    s.win.webContents.focus();
}

function hideMenu(
  s: Surfaces,
  reason: WhatsAppMenuCloseReason,
  focusApp = false,
): void {
  const request = s.menuRequest;
  s.menuRequest = null;
  s.menuWindow = null;
  hideMenuView(s, focusApp);
  if (!request) return;
  const win = s.win;
  if (win.isDestroyed() || win.webContents.isDestroyed()) return;
  win.webContents.send("kc:wa-menu:closed", {
    menuId: request.menuId,
    reason,
  } satisfies WhatsAppMenuClosed);
}

function sizeMenu(
  s: Surfaces,
  seq: number,
  width: number,
  height: number,
): void {
  const request = s.menuRequest;
  const menu = s.menu;
  if (!request || !menu || seq !== s.menuSeq) return;
  const content = s.win.getContentBounds();
  const zoom = s.win.webContents.getZoomFactor();
  const placement = fitMenuBounds(request, { width, height }, content, zoom);
  if (!placement) {
    hideMenu(s, "hide");
    return;
  }
  const previous = menu.getBounds();
  const bounds = placement.bounds;
  if (
    bounds.x !== previous.x ||
    bounds.y !== previous.y ||
    bounds.width !== previous.width ||
    bounds.height !== previous.height
  ) {
    menu.setBounds(bounds);
  }
  s.menuWindow = { width: content.width, height: content.height };
  if (!menu.getVisible()) menu.setVisible(true);
  menu.webContents.focus();
  menu.webContents.send("kc:wa-menu:placed", {
    ...placement,
    seq,
  } satisfies WhatsAppMenuPlacement);
}

function pickMenu(s: Surfaces, seq: number, id: string, value?: string): void {
  const request = s.menuRequest;
  if (!request || seq !== s.menuSeq) return;
  s.menuRequest = null;
  s.menuWindow = null;
  hideMenuView(s, true);
  const win = s.win;
  if (win.isDestroyed() || win.webContents.isDestroyed()) return;
  win.webContents.send("kc:wa-menu:action", {
    menuId: request.menuId,
    id,
    ...(value === undefined ? {} : { value }),
  } satisfies WhatsAppMenuAction);
}

function closeMenu(
  s: Surfaces,
  seq: number,
  reason: WhatsAppMenuCloseReason,
): void {
  if (seq !== s.menuSeq) return;
  hideMenu(s, reason, reason === "escape" || reason === "tab");
}

function createAccountView(s: Surfaces, accountId: string): AccountView | null {
  const h = requireHost();
  const partition = partitionForAccount(accountId);
  if (
    !partition ||
    partitionViews.has(partition) ||
    !shareAccountAvailable(accountId)
  )
    return null;
  const view = new WebContentsView({
    webPreferences: {
      session: whatsAppSession(partition),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
      devTools: h.devTools,
      // Explicit default: a hidden guest keeps Chromium's timer and animation
      // throttling, and only the active account's view is ever on screen.
      backgroundThrottling: true,
    },
  });
  // Hidden on the card color until WhatsApp's first page has loaded.
  view.setVisible(false);
  try {
    view.setBackgroundColor(currentCardColor());
  } catch {
    // A color Electron rejects must never strand a created-but-untracked
    // view: close it and report no view, exactly as a refused account does.
    try {
      view.webContents.close();
    } catch {
      // Already gone, nothing left to leak.
    }
    return null;
  }
  // Beneath the attach card, which stays the top child.
  s.win.contentView.addChildView(view, 0);
  const entry: AccountView = {
    accountId,
    partition,
    view,
    load: "loading",
    pageState: "loading",
    probing: false,
    paneRevision: 0,
    boundsRevision: 0,
    radius: 0,
    closing: false,
    faviconSeen: false,
    themeScriptId: null,
    themeScriptQueue: Promise.resolve(),
  };
  s.views.set(accountId, entry);
  partitionViews.set(partition, { surface: s, entry });
  view.webContents.once("destroyed", () => {
    partitionViews.delete(partition);
    if (s.views.get(accountId) === entry) s.views.delete(accountId);
    if (entry.closing && !clearing.has(partition) && surfaces) layout();
  });
  view.webContents.debugger?.on?.("detach", () => {
    entry.themeScriptId = null;
  });
  configureWhatsAppView(s, entry);
  configureGuestKeys(s, entry);
  void startAccountView(s, entry);
  return entry;
}

function ensureActiveView(s: Surfaces): AccountView | null {
  return activeEntry(s) ?? createAccountView(s, registry.activeAccountId);
}

/** Warms a new guest on about:blank so the theme script can be registered
 *  before WhatsApp's first document runs its own scripts. */
async function startAccountView(
  s: Surfaces,
  entry: AccountView,
): Promise<void> {
  if (surfaces !== s || s.views.get(entry.accountId) !== entry) return;
  if (!viewAlive(entry)) return;
  await entry.view.webContents.loadURL("about:blank").catch(() => {});
  if (surfaces !== s || s.views.get(entry.accountId) !== entry) return;
  if (!viewAlive(entry)) return;
  queueThemeScript(entry, currentTheme());
  await entry.themeScriptQueue;
  await loadWhatsApp(s, entry);
}

async function loadWhatsApp(s: Surfaces, entry: AccountView): Promise<void> {
  if (surfaces !== s || s.views.get(entry.accountId) !== entry) return;
  if (!viewAlive(entry)) return;
  await entry.themeScriptQueue;
  if (surfaces !== s || s.views.get(entry.accountId) !== entry) return;
  if (!viewAlive(entry)) return;
  entry.load = "loading";
  resetPane(s, entry);
  layout();
  await entry.view.webContents.loadURL(WHATSAPP_URL).catch(() => {});
}

/** Closes an account's page and waits until it is gone, so its storage can
 *  be cleared without the page writing it back. */
async function destroyAccountView(
  s: Surfaces,
  entry: AccountView,
): Promise<void> {
  if (!entry.closing) {
    entry.closing = true;
    if (!s.win.isDestroyed()) {
      hideView(s, entry.view);
      s.win.contentView.removeChildView(entry.view);
    }
  }
  const wc = entry.view.webContents;
  if (!wc || wc.isDestroyed()) return;
  const timeout = new AbortController();
  let onDestroyed: () => void = () => {};
  const destroyed = new Promise<true>((resolve) => {
    onDestroyed = () => resolve(true);
    wc.once("destroyed", onDestroyed);
  });
  try {
    wc.close({ waitForBeforeUnload: false });
    const confirmed = await Promise.race([
      destroyed,
      wait(CLOSE_TIMEOUT_MS, false, { signal: timeout.signal }),
    ]);
    if (!confirmed && !wc.isDestroyed())
      throw new Error("whatsapp_guest_still_open");
  } finally {
    timeout.abort();
    wc.removeListener("destroyed", onDestroyed);
  }
}

// ── Layout ──────────────────────────────────────────────────────────────────

function layout(): void {
  const s = surfaces;
  if (!s || !alive(s)) return;
  const entry = accountsLoaded ? ensureActiveView(s) : activeEntry(s);
  for (const other of s.views.values())
    if (other !== entry && !other.closing && viewAlive(other))
      hideGuest(s, other);
  const zoom = s.win.webContents.getZoomFactor();
  const bounds =
    s.bounds && fitTabBounds(s.bounds, s.win.getContentBounds(), zoom);
  if (entry && viewAlive(entry) && bounds) {
    // Sized even while loading, so the first paint already fits.
    const previous = entry.view.getBounds();
    if (
      bounds.x !== previous.x ||
      bounds.y !== previous.y ||
      bounds.width !== previous.width ||
      bounds.height !== previous.height
    ) {
      entry.boundsRevision++;
      entry.view.setBounds(bounds);
    }
    // A resize burst re-lays out every frame; only a changed radius is worth
    // another native call.
    const radius = fitTabRadius(s.radius, zoom);
    if (entry.radius !== radius) {
      entry.radius = radius;
      entry.view.setBorderRadius(radius);
    }
  } else if (entry && viewAlive(entry) && entry.view.getBounds().width === 0) {
    // A preloaded page lays out at window size, so WhatsApp builds its wide
    // layout before the tab first shows it.
    const { width, height } = s.win.getContentBounds();
    entry.view.setBounds({ x: 0, y: 0, width, height });
  }
  const show =
    !!entry && viewAlive(entry) && !!bounds && entry.load === "ready";
  if (s.menuRequest) {
    const content = s.win.getContentBounds();
    if (
      !show ||
      (s.menuWindow !== null &&
        (content.width !== s.menuWindow.width ||
          content.height !== s.menuWindow.height))
    ) {
      hideMenu(s, "hide");
    }
  }
  if (!show) {
    if (entry && viewAlive(entry)) hideGuest(s, entry);
    stopPolling();
    syncOverlay(s);
    pushState();
    return;
  }
  if (!entry.view.getVisible()) entry.view.setVisible(true);
  syncOverlay(s);
  startPolling();
  pushState();
}

function hideGuest(s: Surfaces, entry: AccountView): void {
  if (entry.view.getVisible()) entry.boundsRevision++;
  hideView(s, entry.view);
}

/** Coalesces the layout to one per frame: a window drag emits resize events
 *  far faster than view bounds need recomputing. */
function scheduleLayout(): void {
  const entry = surfaces && activeEntry(surfaces);
  if (entry) entry.boundsRevision++;
  if (layoutTimer) return;
  layoutTimer = setTimeout(() => {
    layoutTimer = null;
    layout();
  }, 16);
}

/** The card shows only while files wait for the account on screen and
 *  WhatsApp is signed in there. */
function overlayWanted(s: Surfaces): boolean {
  const entry = activeEntry(s);
  return (
    queue !== null &&
    queue.files.length > 0 &&
    entry !== null &&
    entry.accountId === queue.accountId &&
    entry.view.getVisible() &&
    (entry.pageState === "chat" || entry.pageState === "no-chat")
  );
}

function overlayState(s: Surfaces | null): Omit<OverlayState, "seq"> {
  const entry = s && activeEntry(s);
  const canvas = entry?.view.getVisible() ? entry.view.getBounds() : null;
  return {
    revision: queueRevision,
    files: queue?.files.map((file) => file.name) ?? [],
    status,
    chatOpen:
      entry?.accountId === queue?.accountId && entry?.pageState === "chat",
    maxHeight: canvas ? overlayHeightBudget(canvas.height) : 0,
  };
}

function sameStrings(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** A state the card already has: compared field by field instead of
 *  serializing both shapes on every layout frame. */
function sameOverlayState(
  a: Omit<OverlayState, "seq">,
  b: Omit<OverlayState, "seq"> | null,
): boolean {
  if (!b) return false;
  return (
    a.revision === b.revision &&
    a.status === b.status &&
    a.chatOpen === b.chatOpen &&
    a.maxHeight === b.maxHeight &&
    sameStrings(a.files, b.files)
  );
}

/** Sends the card its state when it changed, then places or hides it. */
function syncOverlay(s: Surfaces): void {
  if (!alive(s)) return;
  // The card is only worth a renderer once files wait for the account on
  // screen; a launch that never opens the tab never creates it.
  if (overlayWanted(s)) ensureOverlay(s);
  const overlay = s.overlay;
  if (!overlay) return;
  if (s.overlayReady) {
    const next = overlayState(s);
    if (!sameOverlayState(next, lastOverlayState)) {
      lastOverlayState = next;
      overlaySeq++;
      overlay.webContents.send("kc:wa-overlay:state", {
        ...next,
        seq: overlaySeq,
      } satisfies OverlayState);
    }
  }
  const entry = activeEntry(s);
  const bounds =
    entry &&
    s.overlayReady &&
    s.overlayMeasured &&
    overlayWanted(s) &&
    fitOverlayBounds(entry.view.getBounds(), overlayHeight);
  if (!bounds) {
    hideOverlay(s);
    return;
  }
  // A window drag re-lays out every frame: an unchanged rect or an already
  // visible card must not cost another native call, the same rule the account
  // view's bounds follow.
  const previous = overlay.getBounds();
  if (
    bounds.x !== previous.x ||
    bounds.y !== previous.y ||
    bounds.width !== previous.width ||
    bounds.height !== previous.height
  ) {
    overlay.setBounds(bounds);
  }
  if (!overlay.getVisible()) overlay.setVisible(true);
}

function hideOverlay(s: Surfaces): void {
  const overlay = s.overlay;
  if (!overlay || !overlay.getVisible()) return;
  const entry = activeEntry(s);
  const restoreFocus =
    s.win.isFocused() &&
    overlay.webContents.isFocused() &&
    !!entry?.view.getVisible();
  overlay.setVisible(false);
  if (restoreFocus) entry?.view.webContents.focus();
  else if (s.win.isFocused() && overlay.webContents.isFocused())
    s.win.webContents.focus();
}

function refresh(): void {
  const s = surfaces;
  if (s && alive(s)) syncOverlay(s);
  pushState();
}

// ── Renderer state ──────────────────────────────────────────────────────────

function rendererState(): WhatsAppState {
  const s = surfaces;
  const entry = s && activeEntry(s);
  const pending = registry.accounts.some(
    (account) =>
      account.id === registry.activeAccountId && account.pendingRemoval,
  );
  const paneState: WhatsAppPaneState | null = !s
    ? null
    : pending || entry?.load === "failed"
      ? "failed"
      : entry?.load === "ready" && entry.pageState !== "loading"
        ? entry.pageState === "signed-out"
          ? "signed-out"
          : "ready"
        : "loading";
  return {
    accounts: registry.accounts.map(({ id, label }) => ({ id, label })),
    activeAccountId: registry.activeAccountId,
    maxAccounts: MAX_ACCOUNTS,
    paneState,
    busy: attaching ? "attaching" : clearing.size > 0 ? "clearing" : null,
    waiting:
      queue && queue.files.length > 0
        ? { accountId: queue.accountId, count: queue.files.length }
        : null,
    logo,
  };
}

function sameWaiting(
  a: WhatsAppState["waiting"],
  b: WhatsAppState["waiting"],
): boolean {
  if (a === null || b === null) return a === b;
  return a.accountId === b.accountId && a.count === b.count;
}

function sameAccountList(
  a: WhatsAppState["accounts"],
  b: WhatsAppState["accounts"],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].id !== b[i].id || a[i].label !== b[i].label) return false;
  }
  return true;
}

/** Everything the toolbar sees, compared field by field; the logo's data URL
 *  is compared by revision instead of by bytes (see pushState). */
function sameRendererState(a: WhatsAppState, b: WhatsAppState): boolean {
  return (
    a.activeAccountId === b.activeAccountId &&
    a.maxAccounts === b.maxAccounts &&
    a.paneState === b.paneState &&
    a.busy === b.busy &&
    sameWaiting(a.waiting, b.waiting) &&
    sameAccountList(a.accounts, b.accounts)
  );
}

function pushState(): void {
  const win = host?.getWindow();
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
  const next = rendererState();
  const sent = lastRendererState;
  if (
    sent &&
    sent.logoRevision === logoRevision &&
    sameRendererState(next, sent.state)
  )
    return;
  lastRendererState = { state: next, logoRevision };
  win.webContents.send("kc:wa:state", next);
}

// ── Presentation ────────────────────────────────────────────────────────────

function createSurfaces(win: BrowserWindow, id: string): Surfaces {
  // A tab presented before the warm timer fired owns the surfaces now, so
  // the pending warm guest is done either way.
  if (preloadTimer) {
    clearTimeout(preloadTimer);
    preloadTimer = null;
  }
  preloadDeadline = null;
  const next: Surfaces = {
    win,
    id,
    revision: -1,
    bounds: null,
    radius: 0,
    views: new Map(),
    // The attach card is created by ensureOverlay on the first real tab; the
    // warm preloaded guest (WARM_ID) never needs it.
    overlay: null,
    overlayReady: false,
    overlayMeasured: false,
    // The menu overlay is created on the first menu open.
    menu: null,
    menuReady: false,
    menuRequest: null,
    menuSeq: 0,
    menuWindow: null,
    lastUserGesture: -Infinity,
  };
  surfaces = next;
  const windowEvents: NodeJS.EventEmitter = win;
  for (const event of LAYOUT_EVENTS) windowEvents.on(event, scheduleLayout);

  // The saved account list decides which account opens first.
  void accountsReady.then(() => {
    if (surfaces === next) layout();
  });
  return next;
}

function setTabPresentation(
  win: BrowserWindow,
  presentation: WhatsAppTabPresentation,
): void {
  if (!presentation) {
    closeWhatsAppTab();
    return;
  }
  if (surfaces && surfaces.win !== win) closeWhatsApp();
  if (surfaces && surfaces.id !== presentation.id) {
    closeWhatsAppTab();
    // The new tab adopts the preloaded page.
    if (surfaces) surfaces.id = presentation.id;
  }
  const s = surfaces ?? createSurfaces(win, presentation.id);
  // A real tab can show the attach card, so its renderer starts here while
  // the tab and its guest are still loading, instead of at every launch.
  ensureOverlay(s);
  // Messages arrive in order, but a stale one must never reshow a view a
  // newer one hid.
  if (presentation.revision <= s.revision) return;
  s.revision = presentation.revision;
  s.bounds = presentation.bounds;
  s.radius = presentation.radius;
  layout();
}

function configureWhatsAppView(s: Surfaces, entry: AccountView): void {
  const wc = entry.view.webContents;
  wc.setUserAgent(whatsAppUserAgent(process.versions.chrome, process.platform));
  // Only WhatsApp Web in the top frame; WhatsApp and Meta hosts in frames.
  wc.setWindowOpenHandler(({ url }) => {
    openExternalHttps(url);
    return { action: "deny" };
  });
  wc.on("will-frame-navigate", (details) => {
    const allowed = details.isMainFrame
      ? isWhatsAppAppUrl(details.url)
      : isWhatsAppFrameUrl(details.url);
    if (allowed) return;
    details.preventDefault();
    if (details.isMainFrame) openExternalHttps(details.url);
  });
  wc.on("will-redirect", (details) => {
    const allowed = details.isMainFrame
      ? isWhatsAppAppUrl(details.url)
      : isWhatsAppFrameUrl(details.url);
    if (!allowed) details.preventDefault();
  });
  wc.on("zoom-changed", () => wc.setZoomLevel(0));
  // Camera and microphone are allowed only right after a user action.
  wc.on("input-event", (_event, input) => {
    if (
      surfaces === s &&
      entry.view.getVisible() &&
      (input.type === "mouseDown" ||
        input.type === "keyDown" ||
        input.type === "rawKeyDown" ||
        input.type === "gestureTap")
    )
      s.lastUserGesture = performance.now();
  });
  wc.on("context-menu", (_event, params) => {
    const template: MenuItemConstructorOptions[] = [];
    if (params.isEditable) {
      for (const suggestion of params.dictionarySuggestions.slice(0, 5))
        template.push({
          label: suggestion,
          click: () => wc.replaceMisspelling(suggestion),
        });
      if (template.length > 0) template.push({ type: "separator" });
      template.push(
        { role: "cut", enabled: params.editFlags.canCut },
        { role: "copy", enabled: params.editFlags.canCopy },
        { role: "paste", enabled: params.editFlags.canPaste },
        { type: "separator" },
        { role: "selectAll" },
      );
    } else if (params.selectionText) {
      template.push({ role: "copy" });
    } else if (params.linkURL && isSafeExternalHttps(params.linkURL)) {
      template.push({
        label: "Copy link",
        click: () => clipboard.writeText(params.linkURL),
      });
    } else {
      return;
    }
    if (surfaces === s && !s.win.isDestroyed())
      Menu.buildFromTemplate(template).popup({ window: s.win });
  });
  wc.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) {
      entry.faviconSeen = false;
      entry.load = "loading";
      resetPane(s, entry);
      if (surfaces === s) layout();
    }
  });
  wc.on("did-fail-load", (_event, code, _description, url, isMainFrame) => {
    if (!isMainFrame || code === LOAD_ABORTED || surfaces !== s) return;
    if (url && !isWhatsAppAppUrl(url)) return;
    entry.load = "failed";
    layout();
  });
  wc.on("dom-ready", () => {
    if (surfaces !== s || entry.closing || !isWhatsAppAppUrl(wc.getURL()))
      return;
    applyThemeToView(entry, currentTheme());
  });
  wc.on("did-finish-load", () => {
    if (surfaces !== s || entry.load === "failed") return;
    if (!isWhatsAppAppUrl(wc.getURL())) return;
    // No pinch zoom inside the canvas. Applied per page: before a page
    // exists Electron never settles the call.
    void wc.setVisualZoomLevelLimits(1, 1).catch(() => {});
    applyThemeToView(entry, currentTheme());
    if (!entry.themeScriptId) queueThemeScript(entry, currentTheme());
    entry.load = "ready";
    layout();
    void probePane();
  });
  // The first icons a fresh page declares are WhatsApp's plain logo.
  wc.on("page-favicon-updated", (_event, favicons) => {
    if (entry.faviconSeen || !isWhatsAppAppUrl(wc.getURL())) return;
    entry.faviconSeen = true;
    void refreshLogo(wc.session, favicons);
  });
  wc.on("render-process-gone", () => {
    if (surfaces !== s) return;
    entry.load = "failed";
    resetPane(s, entry);
    layout();
  });
}

/** Fetches the icon WhatsApp declares through that account's session and
 *  keeps it when it differs, so the tab follows WhatsApp's own logo. */
async function refreshLogo(ses: Session, favicons: string[]): Promise<void> {
  logoFetch?.abort();
  const controller = new AbortController();
  logoFetch = controller;
  const timer = setTimeout(() => controller.abort(), LOGO_LIMITS.timeoutMs);
  try {
    const next = await fetchBestLogo(
      favicons,
      (url, init) => ses.fetch(url, init),
      controller.signal,
    );
    if (!next || controller.signal.aborted || next.dataUrl === logo) return;
    logo = next.dataUrl;
    logoRevision++;
    pushState();
    await logoCache?.write(next.dataUrl);
  } catch {
    // Keep the current logo; the next page load tries again.
  } finally {
    clearTimeout(timer);
    if (logoFetch === controller) logoFetch = null;
  }
}

function resetPane(s: Surfaces, entry: AccountView): void {
  if (surfaces !== s) return;
  entry.paneRevision++;
  entry.pageState = "loading";
  s.lastUserGesture = -Infinity;
  if (queue?.accountId !== entry.accountId) return;
  if (attaching?.queue === queue) attaching.controller.abort();
  refresh();
}

// ── Focus and keys ──────────────────────────────────────────────────────────

/** Hands focus to the business app; the renderer moves it to `target`. */
function focusApp(s: Surfaces, target: WhatsAppFocusTarget): void {
  const appContents = s.win.webContents;
  appContents.focus();
  appContents.send("kc:wa:tab-focus-return", target);
}

function focusGuest(s: Surfaces): boolean {
  const entry = activeEntry(s);
  if (!entry?.view.getVisible() || !viewAlive(entry)) return false;
  entry.view.webContents.focus();
  return true;
}

function isF6(input: Electron.Input): boolean {
  return (
    input.type === "keyDown" &&
    input.key === "F6" &&
    !input.isAutoRepeat &&
    !input.alt &&
    !input.control &&
    !input.meta
  );
}

const COMMAND_KEYS = new Map<string, WhatsAppCommand>([
  ["k", "search"],
  [",", "settings"],
  ["b", "sidebar"],
]);

/** Ctrl or Cmd with K, comma or B runs the app's own shortcut. */
function forwardedCommand(input: Electron.Input): WhatsAppCommand | null {
  if (
    input.type !== "keyDown" ||
    input.isAutoRepeat ||
    !(input.control || input.meta) ||
    input.alt ||
    input.shift
  )
    return null;
  return COMMAND_KEYS.get(input.key.toLowerCase()) ?? null;
}

function forwardCommand(s: Surfaces, command: WhatsAppCommand): void {
  if (!s.win.webContents.isDestroyed())
    s.win.webContents.send("kc:wa:command", command);
}

/** F6 moves between surfaces independently of each surface's Tab order:
 *  tab strip, toolbar, WhatsApp, attach card, notifications, tab strip. */
function configureGuestKeys(s: Surfaces, entry: AccountView): void {
  entry.view.webContents.on("before-input-event", (event, input) => {
    if (surfaces !== s || !entry.view.getVisible() || !alive(s)) return;
    const command = forwardedCommand(input);
    // Keep Ctrl/Cmd+B in the guest for WhatsApp's bold shortcut.
    if (command && command !== "sidebar") {
      event.preventDefault();
      forwardCommand(s, command);
      return;
    }
    if (!isF6(input)) return;
    event.preventDefault();
    if (input.shift) {
      focusApp(s, "toolbar");
      return;
    }
    const overlay = s.overlay;
    if (!overlay?.getVisible()) {
      focusApp(s, "notifications");
      return;
    }
    overlay.webContents.focus();
    overlay.webContents.send("kc:wa-overlay:focus");
  });
}

function configureOverlayKeys(s: Surfaces, overlay: WebContentsView): void {
  overlay.webContents.on("before-input-event", (event, input) => {
    if (surfaces !== s || !overlay.getVisible() || !alive(s)) return;
    const command = forwardedCommand(input);
    if (command) {
      event.preventDefault();
      forwardCommand(s, command);
      return;
    }
    if (!isF6(input)) return;
    event.preventDefault();
    if (input.shift) focusGuest(s);
    else focusApp(s, "notifications");
  });
}

// ── Polling the visible WhatsApp view ──────────────────────────────────────

function queueEntry(s: Surfaces): AccountView | null {
  const entry = activeEntry(s);
  return entry && queue && entry.accountId === queue.accountId ? entry : null;
}

async function probePane(): Promise<void> {
  const s = surfaces;
  const entry = s && activeEntry(s);
  if (
    !s ||
    !entry?.view.getVisible() ||
    entry.load !== "ready" ||
    entry.probing
  )
    return;
  const wc = entry.view.webContents;
  if (!wc || wc.isDestroyed() || !isWhatsAppAppUrl(wc.getURL())) return;
  const revision = entry.paneRevision;
  let next: WhatsAppPageState = "loading";
  if (!wc.isLoadingMainFrame()) {
    // Electron can hold probes through navigation. Keep at most one per view.
    entry.probing = true;
    try {
      const value: unknown = await wc.executeJavaScriptInIsolatedWorld(
        PROBE_WORLD_ID,
        [{ code: PANE_STATE_EXPRESSION }],
      );
      if (isPaneState(value)) next = value;
    } catch {
      next = "loading";
    } finally {
      entry.probing = false;
    }
  }
  if (
    surfaces !== s ||
    entry.paneRevision !== revision ||
    activeEntry(s) !== entry ||
    entry.load !== "ready"
  )
    return;
  if (next === entry.pageState) return;
  entry.pageState = next;
  if (
    queue?.accountId === entry.accountId &&
    status === "no-chat" &&
    next === "chat"
  )
    status = "ready";
  refresh();
}

function startPolling(): void {
  if (pollTimer) return;
  void probePane();
  pollTimer = setInterval(() => void probePane(), POLL_MS);
}

function stopPolling(): void {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

// ── Files ───────────────────────────────────────────────────────────────────

/** Renders app-generated HTML to an A5 PDF in a hidden window with scripts
 *  disabled, the same isolation as the print window. */
async function renderPdf(html: string, job: ShareJob): Promise<Buffer> {
  const pdfWindow = new BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      javascript: false,
    },
  });
  job.pdfWindow = pdfWindow;
  pdfWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  // Same guard as the hidden print window: the sheet may load only its own
  // data URL: no navigation, frame navigation or redirect may leave it.
  // The intended URL is allowed explicitly so the guard can be attached
  // before the load it must not block.
  const pdfTarget = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
  pdfWindow.webContents.on("will-navigate", (event) => {
    if (event.url !== pdfTarget) event.preventDefault();
  });
  pdfWindow.webContents.on("will-frame-navigate", (event) => {
    if (event.url !== pdfTarget) event.preventDefault();
  });
  pdfWindow.webContents.on("will-redirect", (event) => {
    if (event.url !== pdfTarget) event.preventDefault();
  });
  try {
    await pdfWindow.loadURL(pdfTarget);
    return await pdfWindow.webContents.printToPDF({
      pageSize: "A5",
      preferCSSPageSize: true,
      printBackground: false,
    });
  } finally {
    job.pdfWindow = null;
    if (!pdfWindow.isDestroyed()) pdfWindow.destroy();
  }
}

/** One generator per allowlisted kind. */
const GENERATORS: Record<
  ShareDocument["kind"],
  (doc: ShareDocument, job: ShareJob) => Promise<Buffer>
> = {
  pdf: (doc, job) => renderPdf(doc.html, job),
};

async function writeShare(
  documents: ShareDocument[],
  job: ShareJob,
  accountId: string,
): Promise<Queue> {
  const folder = await createShareFolder(root());
  job.folder = folder;
  try {
    const names = shareFileNames(documents);
    const files: Queue["files"] = [];
    for (const [index, doc] of documents.entries()) {
      if (activeShare !== job) throw new Error("share_cancelled");
      const data = await GENERATORS[doc.kind](doc, job);
      if (activeShare !== job) throw new Error("share_cancelled");
      if (data.byteLength === 0 || data.byteLength > SHARE_LIMITS.maxFileBytes)
        throw new Error("share_file_too_large");
      const name = names[index] ?? `Document ${index + 1}.pdf`;
      const path = join(folder, name);
      await writeFile(path, data, { mode: 0o600, flag: "wx" });
      files.push({ name, path });
    }
    return { folder, files, accountId };
  } catch (error) {
    await removeShareFolder(root(), folder);
    throw error;
  }
}

function cancelShare(): void {
  const job = activeShare;
  activeShare = null;
  if (job?.pdfWindow && !job.pdfWindow.isDestroyed()) job.pdfWindow.destroy();
  if (job?.folder) removeShareFolderSync(root(), job.folder);
}

function replaceQueue(next: Queue | null): void {
  const previous = queue;
  queue = next;
  queueRevision++;
  status = "ready";
  if (surfaces) surfaces.overlayMeasured = false;
  queueSeq = overlaySeq + 1;
  if (!previous) return;
  if (attaching?.queue === previous) attaching.controller.abort();
  else void removeShareFolder(root(), previous.folder);
}

function scheduleDelete(folder: string): void {
  const timer = setTimeout(() => {
    pendingDeletes.delete(folder);
    void removeShareFolder(root(), folder);
  }, ATTACHED_FILE_TTL_MS);
  pendingDeletes.set(folder, timer);
}

/** Deletes the waiting files and every attached share still kept for
 *  WhatsApp's upload. Only for full teardown, where no preview survives;
 *  closing a tab keeps the attached folders until their TTL (pendingDeletes)
 *  because the kept-alive page may still be uploading them. Small folders, so
 *  a synchronous delete is quick. */
function removeAllShareFiles(): void {
  const r = root();
  if (queue) removeShareFolderSync(r, queue.folder);
  queue = null;
  queueRevision++;
  for (const [folder, timer] of pendingDeletes) {
    clearTimeout(timer);
    removeShareFolderSync(r, folder);
  }
  pendingDeletes.clear();
}

async function share(raw: unknown): Promise<WhatsAppShareResult> {
  const documents = parseShareRequest(raw);
  if (!documents) throw new Error("invalid_share_request");
  cancelShare();
  const job: ShareJob = {
    folder: null,
    pdfWindow: null,
    accountId: accountsLoaded ? registry.activeAccountId : null,
  };
  if (job.accountId && !shareAccountAvailable(job.accountId))
    return { queued: 0 };
  activeShare = job;
  try {
    await accountsReady;
    if (activeShare !== job) return { queued: 0 };
    const accountId = (job.accountId ??= registry.activeAccountId);
    const ready = await shareRootReady;
    const canQueue = () =>
      activeShare === job && shareAccountAvailable(accountId);
    if (!canQueue()) return { queued: 0 };
    if (!ready) throw new Error("share_directory_unavailable");
    const next = await writeShare(documents, job, accountId);
    // The last file write can race a cancellation or partition lock.
    if (!canQueue()) {
      await removeShareFolder(root(), next.folder);
      return { queued: 0 };
    }
    replaceQueue(next);
    layout();
    refresh();
    return { queued: next.files.length };
  } catch {
    if (activeShare !== job) return { queued: 0 };
    throw new Error("Could not prepare the PDF. Try again.");
  } finally {
    if (activeShare === job) activeShare = null;
  }
}

// ── Attaching ───────────────────────────────────────────────────────────────

type EvaluateReply = {
  result?: { value?: unknown; objectId?: string; subtype?: string };
  exceptionDetails?: unknown;
};

function readReply(reply: unknown): EvaluateReply {
  return reply !== null && typeof reply === "object"
    ? (reply as EvaluateReply)
    : {};
}

async function evaluate(dbg: Debugger, expression: string): Promise<unknown> {
  const reply = readReply(
    await dbg.sendCommand("Runtime.evaluate", {
      expression,
      returnByValue: true,
    }),
  );
  return reply.exceptionDetails ? undefined : reply.result?.value;
}

async function evaluateObject(
  dbg: Debugger,
  expression: string,
): Promise<string | null> {
  const reply = readReply(
    await dbg.sendCommand("Runtime.evaluate", { expression }),
  );
  if (reply.exceptionDetails || reply.result?.subtype === "null") return null;
  return reply.result?.objectId ?? null;
}

/** Identifies the open chat: its title and identifiers plus the node
 *  identities of its page elements. Null when any part is missing, which
 *  stops the handoff. */
async function activeChatKey(dbg: Debugger): Promise<string | null> {
  const described = await evaluate(dbg, ACTIVE_CHAT_KEY_EXPRESSION);
  if (typeof described !== "string" || described.length === 0) return null;
  const nodes: number[] = [];
  for (const expression of CHAT_ELEMENT_EXPRESSIONS) {
    const objectId = await evaluateObject(dbg, expression);
    if (!objectId) return null;
    const reply: unknown = await dbg.sendCommand("DOM.describeNode", {
      objectId,
    });
    const node =
      reply !== null && typeof reply === "object" && "node" in reply
        ? reply.node
        : null;
    const backendNodeId =
      node !== null && typeof node === "object" && "backendNodeId" in node
        ? node.backendNodeId
        : null;
    if (typeof backendNodeId !== "number") return null;
    nodes.push(backendNodeId);
  }
  return JSON.stringify([described, nodes]);
}

async function waitForPreview(
  dbg: Debugger,
  ms: number,
  signal: AbortSignal,
): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    signal.throwIfAborted();
    const open = await evaluate(dbg, PREVIEW_OPEN_EXPRESSION);
    signal.throwIfAborted();
    if (open === true) return true;
    await wait(200, undefined, { signal });
  }
  return false;
}

/** Fallback: a trusted drag-and-drop of the real files onto the chat. */
async function dropFiles(
  dbg: Debugger,
  paths: string[],
  signal: AbortSignal,
  verifyChat: () => Promise<void>,
  verifyBounds: () => void,
): Promise<boolean> {
  verifyBounds();
  const point = await evaluate(dbg, DROP_POINT_EXPRESSION);
  if (!isPoint(point)) return false;
  const data = { items: [], files: paths, dragOperationsMask: 1 };
  for (const type of ["dragEnter", "dragOver", "dragOver", "drop"]) {
    await verifyChat();
    verifyBounds();
    await dbg.sendCommand("Input.dispatchDragEvent", {
      type,
      x: point.x,
      y: point.y,
      data,
    });
    if (type === "dragOver") await wait(60, undefined, { signal });
  }
  return waitForPreview(dbg, 4_000, signal);
}

async function click(
  dbg: Debugger,
  point: Point,
  verifyChat: () => Promise<void>,
  verifyBounds: () => void,
): Promise<void> {
  const base = { x: point.x, y: point.y, button: "left", clickCount: 1 };
  verifyBounds();
  await dbg.sendCommand("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: point.x,
    y: point.y,
  });
  await verifyChat();
  verifyBounds();
  await dbg.sendCommand("Input.dispatchMouseEvent", {
    type: "mousePressed",
    ...base,
  });
  await verifyChat();
  verifyBounds();
  await dbg.sendCommand("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    ...base,
  });
}

async function pressEscape(dbg: Debugger): Promise<void> {
  const key = {
    key: "Escape",
    code: "Escape",
    windowsVirtualKeyCode: 27,
    nativeVirtualKeyCode: 27,
  };
  await dbg.sendCommand("Input.dispatchKeyEvent", { type: "keyDown", ...key });
  await dbg.sendCommand("Input.dispatchKeyEvent", { type: "keyUp", ...key });
}

type FileInputTarget = { objectId: string } | { backendNodeId: number };

/** The input's `accept` value: the string when the attribute is present,
 *  null when a successful describe verifiably shows it absent, and
 *  undefined when the describe could not be read, and the caller fails
 *  closed on undefined instead of handing PDFs to an unverified input. */
async function inputAccept(
  dbg: Debugger,
  target: FileInputTarget,
): Promise<string | null | undefined> {
  try {
    const reply: unknown = await dbg.sendCommand("DOM.describeNode", target);
    const node =
      reply !== null && typeof reply === "object" && "node" in reply
        ? reply.node
        : null;
    const attributes =
      node !== null && typeof node === "object" && "attributes" in node
        ? node.attributes
        : null;
    if (!Array.isArray(attributes)) return undefined;
    const index = attributes.indexOf("accept");
    if (index < 0) return null;
    const value: unknown = attributes[index + 1];
    return typeof value === "string" ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Gives the files to a file input that can take a PDF, then waits for
 *  WhatsApp's preview. */
async function handOver(
  dbg: Debugger,
  target: FileInputTarget,
  paths: string[],
  signal: AbortSignal,
  verifyChat: () => Promise<void>,
  verifyBounds: () => void,
): Promise<boolean> {
  if (!acceptsPdf(await inputAccept(dbg, target))) return false;
  await verifyChat();
  verifyBounds();
  await dbg.sendCommand("DOM.setFileInputFiles", { files: paths, ...target });
  return waitForPreview(dbg, 4_000, signal);
}

/** Primary: the same steps as staff, Attach then Document, with the file
 *  picker WhatsApp opens taken over so no system dialog appears. Works
 *  however WhatsApp mounts its input, as long as Document opens a picker;
 *  a document input WhatsApp already shows is the fallback. */
async function setInputFiles(
  dbg: Debugger,
  paths: string[],
  signal: AbortSignal,
  verifyChat: () => Promise<void>,
  verifyBounds: () => void,
): Promise<boolean> {
  let chooser: number | null = null;
  const onMessage = (_event: unknown, method: string, params: unknown) => {
    if (
      method === "Page.fileChooserOpened" &&
      params !== null &&
      typeof params === "object" &&
      "backendNodeId" in params &&
      typeof params.backendNodeId === "number"
    )
      chooser = params.backendNodeId;
  };
  dbg.on("message", onMessage);
  let menuOpen = false;
  try {
    await dbg.sendCommand("Page.enable");
    await dbg.sendCommand("Page.setInterceptFileChooserDialog", {
      enabled: true,
    });
    verifyBounds();
    // A menu left open is used as is: pressing Attach again would close it.
    let item: unknown = await evaluate(dbg, DOCUMENT_ITEM_POINT_EXPRESSION);
    if (!isPoint(item)) {
      const button = await evaluate(dbg, ATTACH_BUTTON_POINT_EXPRESSION);
      if (!isPoint(button)) return false;
      await verifyChat();
      await click(dbg, button, verifyChat, verifyBounds);
      menuOpen = true;
      for (let i = 0; i < 15 && !isPoint(item); i++) {
        await wait(100, undefined, { signal });
        item = await evaluate(dbg, DOCUMENT_ITEM_POINT_EXPRESSION);
      }
    } else menuOpen = true;
    if (!isPoint(item)) return false;
    await click(dbg, item, verifyChat, verifyBounds);
    // Picking an item closes the menu.
    menuOpen = false;
    for (let i = 0; i < 20 && chooser === null; i++)
      await wait(100, undefined, { signal });
    // An input left from an earlier attach may no longer be wired up, so
    // it is used only when no picker opened.
    const input =
      chooser === null
        ? await evaluateObject(dbg, DOCUMENT_INPUT_EXPRESSION)
        : null;
    const picked: FileInputTarget | null =
      chooser !== null
        ? { backendNodeId: chooser }
        : input
          ? { objectId: input }
          : null;
    if (!picked) return false;
    return await handOver(dbg, picked, paths, signal, verifyChat, verifyBounds);
  } finally {
    dbg.removeListener("message", onMessage);
    await dbg
      .sendCommand("Page.setInterceptFileChooserDialog", { enabled: false })
      .catch(() => {});
    if (menuOpen && !signal.aborted) await pressEscape(dbg).catch(() => {});
  }
}

async function attach(): Promise<void> {
  const s = surfaces;
  const current = queue;
  const entry = s && queueEntry(s);
  if (
    !s ||
    !current ||
    !entry ||
    attaching ||
    accountActionInProgress ||
    clearing.size > 0 ||
    !entry.view.getVisible()
  )
    return;
  const wc = entry.view.webContents;
  if (!wc || wc.isDestroyed() || !isWhatsAppAppUrl(wc.getURL())) return;
  const controller = new AbortController();
  const { signal } = controller;
  attaching = { queue: current, controller };
  status = "attaching";
  refresh();
  const dbg = wc.debugger;
  const ownsDebugger = !dbg.isAttached();
  const boundsRevision = entry.boundsRevision;
  const verifyBounds = () => {
    if (
      entry.boundsRevision !== boundsRevision ||
      layoutTimer ||
      !entry.view.getVisible()
    )
      controller.abort();
    signal.throwIfAborted();
  };
  const canAttach = () =>
    surfaces === s &&
    queue === current &&
    s.views.get(entry.accountId) === entry &&
    registry.activeAccountId === entry.accountId &&
    shareAccountAvailable(entry.accountId) &&
    !wc.isDestroyed() &&
    isWhatsAppAppUrl(wc.getURL());
  let next: OverlayStatus = "failed";
  let attached = false;
  try {
    if (ownsDebugger) dbg.attach("1.3");
    const state = await evaluate(dbg, PANE_STATE_EXPRESSION);
    if (state !== "chat") {
      next = "no-chat";
    } else {
      const chatKey = await activeChatKey(dbg).catch(() => null);
      if ((await evaluate(dbg, PREVIEW_OPEN_EXPRESSION)) === true) {
        next = "preview-open";
      } else if (typeof chatKey === "string" && chatKey.length > 0) {
        const verifyChat = async () => {
          signal.throwIfAborted();
          const matches =
            canAttach() &&
            (await activeChatKey(dbg).catch(() => null)) === chatKey;
          if (!matches || !canAttach()) controller.abort();
          signal.throwIfAborted();
        };
        const paths = current.files.map((file) => file.path);
        await verifyChat();
        attached = await setInputFiles(
          dbg,
          paths,
          signal,
          verifyChat,
          verifyBounds,
        ).catch(() => false);
        // A preview that opened late still counts; dropping again would add
        // a second copy of the files.
        if (
          !attached &&
          !signal.aborted &&
          (await evaluate(dbg, PREVIEW_OPEN_EXPRESSION)) === true
        )
          attached = true;
        if (!attached && !signal.aborted) {
          await verifyChat();
          attached = await dropFiles(
            dbg,
            paths,
            signal,
            verifyChat,
            verifyBounds,
          );
        }
        if (attached) next = "ready";
      }
    }
  } catch {
    next = "failed";
  } finally {
    if (!wc.isDestroyed() && ownsDebugger && dbg.isAttached()) {
      try {
        dbg.detach();
      } catch {
        // Already detached by a navigation.
      }
    }
    attaching = null;
  }
  if (attached) {
    // WhatsApp now owns the files; keep them while it may upload.
    scheduleDelete(current.folder);
  } else if (queue !== current) {
    void removeShareFolder(root(), current.folder);
  }
  if (queue !== current) {
    refresh();
    return;
  }
  if (attached) {
    queue = null;
    queueRevision++;
  }
  status = signal.aborted ? "ready" : next;
  refresh();
  void probePane();
}

// ── Accounts ────────────────────────────────────────────────────────────────

const ok: WhatsAppAccountResult = { ok: true };
const fail = (
  error: Extract<WhatsAppAccountResult, { ok: false }>["error"],
): WhatsAppAccountResult => ({ ok: false, error });

function accountBusy(accountId?: string): boolean {
  if (attaching) return true;
  if (accountId === undefined) return clearing.size > 0;
  const partition = partitionForAccount(accountId);
  return partition !== null && clearing.has(partition);
}

async function commit(
  change: (current: AccountsFile) => AccountsFile | null,
): Promise<AccountsFile | null> {
  if (!store) return null;
  const before = registry;
  registry = await store.update(change);
  return registry === before ? null : registry;
}

async function selectWhatsAppAccount(
  accountId: string,
): Promise<WhatsAppAccountResult> {
  // Any account being cleared blocks a switch, matching addWhatsAppAccount:
  // selecting mid-clear could open the account whose storage is going away.
  if (accountBusy() || accountBusy(accountId)) return fail("busy");
  if (!registry.accounts.some((account) => account.id === accountId))
    return fail("not_found");
  if (registry.activeAccountId === accountId) return ok;
  await commit((current) => selectAccount(current, accountId));
  layout();
  return ok;
}

async function addWhatsAppAccount(): Promise<WhatsAppAccountResult> {
  if (accountBusy()) return fail("busy");
  if (registry.accounts.length >= MAX_ACCOUNTS) return fail("limit");
  const next = await commit((current) => addAccount(current));
  if (!next) return fail("limit");
  layout();
  return ok;
}

async function renameWhatsAppAccount(
  accountId: string,
  label: unknown,
): Promise<WhatsAppAccountResult> {
  if (!registry.accounts.some((account) => account.id === accountId))
    return fail("not_found");
  const before = registry;
  await commit((current) => renameAccount(current, accountId, label));
  if (registry === before) return fail("invalid");
  pushState();
  return ok;
}

/** Hold the partition until every guest is gone, storage is clear and the
 *  registry commit has settled. An incomplete removal is safe to retry. */
async function forgetOrRemoveAccount(
  accountId: string,
  remove: boolean,
  stillCurrent: () => boolean,
): Promise<WhatsAppAccountResult> {
  const partition = partitionForAccount(accountId);
  if (!partition || remove === (accountId === PRIMARY_ACCOUNT_ID))
    return fail("invalid");

  const validate = (): WhatsAppAccountResult => {
    if (!stillCurrent()) return fail("invalid");
    if (!registry.accounts.some((account) => account.id === accountId))
      return fail("not_found");
    if (registry.activeAccountId !== accountId) return fail("invalid");
    return attaching ? fail("busy") : ok;
  };
  const valid = validate();
  if (!valid.ok) return valid;
  if (clearing.has(partition)) return fail("busy");
  clearing.add(partition);
  try {
    if (activeShare?.accountId === accountId) cancelShare();
    if (queue?.accountId === accountId) replaceQueue(null);
    layout();

    const tracked = partitionViews.get(partition);
    if (tracked) await destroyAccountView(tracked.surface, tracked.entry);
    const afterClose = validate();
    if (!afterClose.ok) return afterClose;

    const marked =
      remove &&
      (await commit((current) =>
        setAccountRemovalPending(current, accountId, true),
      ));
    const beforeClear = validate();
    if (!beforeClear.ok) {
      if (marked)
        await commit((current) =>
          setAccountRemovalPending(current, accountId, false),
        );
      return beforeClear;
    }

    const ses = session.fromPartition(partition);
    await ses.clearData();
    await ses.clearAuthCache();
    await ses.clearCodeCaches({});
    if (
      remove &&
      !(await commit((current) => removeAccount(current, accountId)))
    )
      return fail("failed");
    return ok;
  } catch {
    return fail("failed");
  } finally {
    clearing.delete(partition);
    layout();
    if (!surfaces) pushState();
  }
}

async function reloadWhatsApp(): Promise<WhatsAppAccountResult> {
  const s = surfaces;
  if (!s || !alive(s)) return fail("not_found");
  if (accountBusy(registry.activeAccountId)) return fail("busy");
  const entry = ensureActiveView(s);
  if (!entry) return fail("failed");
  // A crashed page has nothing to reload; start it again.
  if (!viewAlive(entry)) {
    await destroyAccountView(s, entry);
    layout();
    return ok;
  }
  hideGuest(s, entry);
  await loadWhatsApp(s, entry);
  return ok;
}

// ── IPC ─────────────────────────────────────────────────────────────────────

function fromOverlay(
  event: IpcMainInvokeEvent,
  requireVisible = true,
): Surfaces | null {
  const s = surfaces;
  const h = host;
  const overlay = s?.overlay;
  if (!s || !h || !overlay || !alive(s)) return null;
  if (
    event.sender !== overlay.webContents ||
    (requireVisible && !overlay.getVisible())
  )
    return null;
  const frame = event.senderFrame;
  if (
    !frame ||
    frame !== event.sender.mainFrame ||
    frame.url !== h.appPageUrl(OVERLAY_PAGE)
  )
    return null;
  return s;
}

function fromCurrentCard(
  event: IpcMainInvokeEvent,
  revision: unknown,
): Surfaces | null {
  const s = fromOverlay(event);
  return s && revision === queueRevision && overlayWanted(s) ? s : null;
}

function fromMenuOverlay(
  event: IpcMainInvokeEvent,
  requireVisible = true,
): Surfaces | null {
  const s = surfaces;
  const h = host;
  const menu = s?.menu;
  if (!s || !h || !menu || !alive(s)) return null;
  if (
    event.sender !== menu.webContents ||
    (requireVisible && !menu.getVisible())
  )
    return null;
  const frame = event.senderFrame;
  if (
    !frame ||
    frame !== event.sender.mainFrame ||
    frame.url !== h.appPageUrl(MENU_PAGE)
  )
    return null;
  return s;
}

/** Builds this module's channel handlers. The shell registers the channels
 *  once and forwards to callWhatsAppIpc below, so ipcMain owns registration
 *  and this module can load on first use. */
function buildIpc(h: WhatsAppHost): Map<string, IpcHandler> {
  const handlers = new Map<string, IpcHandler>();
  const on = (channel: string, handler: IpcHandler): void => {
    handlers.set(channel, handler);
  };
  /** The trusted business renderer, about the tab that is open now. */
  const forTab = (event: IpcMainInvokeEvent, tabId: unknown) => {
    const s = surfaces;
    return h.isTrustedAppSender(event) && s && alive(s) && s.id === tabId
      ? s
      : null;
  };
  const runAccountAction = async (
    event: IpcMainInvokeEvent,
    tabId: unknown,
    action: (stillCurrent: () => boolean) => Promise<WhatsAppAccountResult>,
  ): Promise<WhatsAppAccountResult> => {
    const requestedTab = forTab(event, tabId);
    if (!requestedTab) return fail("invalid");
    const generation = tabGeneration;
    const stillCurrent = () =>
      forTab(event, tabId) === requestedTab && tabGeneration === generation;
    await accountsReady;
    if (!stillCurrent()) return fail("invalid");
    if (accountActionInProgress) return fail("busy");
    accountActionInProgress = true;
    try {
      if (accountsReadFailed) {
        if (!store) return fail("failed");
        registry = await store.read();
        accountsReadFailed = false;
        layout();
        if (!stillCurrent()) return fail("invalid");
      }
      return await action(stillCurrent);
    } catch {
      return fail("failed");
    } finally {
      accountActionInProgress = false;
    }
  };
  const accountAction = (
    event: IpcMainInvokeEvent,
    tabId: unknown,
    accountId: unknown,
    action: (
      accountId: string,
      stillCurrent: () => boolean,
    ) => Promise<WhatsAppAccountResult>,
  ): Promise<WhatsAppAccountResult> | WhatsAppAccountResult => {
    if (!isAccountId(accountId)) return fail("invalid");
    return runAccountAction(event, tabId, (stillCurrent) =>
      action(accountId, stillCurrent),
    );
  };

  // Business-app renderer: queue app-generated documents.
  on("kc:wa:share", (event, raw: unknown) => {
    if (!h.isTrustedAppSender(event)) throw new Error("invalid_share_request");
    return share(raw);
  });
  on("kc:wa:tab", (event, raw: unknown) => {
    if (!h.isTrustedAppSender(event)) return;
    const win = h.getWindow();
    const presentation = parseTabPresentation(raw);
    if (!win || win.isDestroyed() || presentation === undefined) return;
    setTabPresentation(win, presentation);
  });
  on("kc:wa:reset-workspace", (event) => {
    if (h.isTrustedAppSender(event)) closeWhatsAppTab();
  });
  on("kc:wa:tab-focus", (event, tabId: unknown, target: unknown) => {
    const s = forTab(event, tabId);
    if (!s) return false;
    // Shift+F6 from notifications lands on the attach card when it shows.
    const overlay = s.overlay;
    if (target === "card" && overlay?.getVisible()) {
      overlay.webContents.focus();
      overlay.webContents.send("kc:wa-overlay:focus");
      return true;
    }
    return focusGuest(s);
  });
  on("kc:wa:state", async (event) => {
    if (!h.isTrustedAppSender(event)) return null;
    await accountsReady;
    return rendererState();
  });
  on("kc:wa:reload", (event, tabId: unknown) =>
    forTab(event, tabId) ? reloadWhatsApp() : fail("invalid"),
  );
  on("kc:wa:account:select", (event, tabId: unknown, accountId: unknown) =>
    accountAction(event, tabId, accountId, selectWhatsAppAccount),
  );
  on("kc:wa:account:add", (event, tabId: unknown) =>
    runAccountAction(event, tabId, addWhatsAppAccount),
  );
  on(
    "kc:wa:account:rename",
    (event, tabId: unknown, accountId: unknown, label: unknown) =>
      accountAction(event, tabId, accountId, (id) =>
        renameWhatsAppAccount(id, label),
      ),
  );
  on("kc:wa:account:remove", (event, tabId: unknown, accountId: unknown) =>
    accountAction(event, tabId, accountId, (id, stillCurrent) =>
      forgetOrRemoveAccount(id, true, stillCurrent),
    ),
  );
  on("kc:wa:account:forget", (event, tabId: unknown, accountId: unknown) =>
    accountAction(event, tabId, accountId, (id, stillCurrent) =>
      forgetOrRemoveAccount(id, false, stillCurrent),
    ),
  );

  // Floating attach card.
  on("kc:wa-overlay:state", (event) => {
    const s = fromOverlay(event, false);
    return s ? { ...overlayState(s), seq: overlaySeq } : null;
  });
  on("kc:wa-overlay:attach", (event, revision: unknown) =>
    fromCurrentCard(event, revision) ? attach() : undefined,
  );
  on("kc:wa-overlay:dismiss", (event, revision: unknown) => {
    const s = fromCurrentCard(event, revision);
    if (!s) return;
    replaceQueue(null);
    refresh();
    focusGuest(s);
  });
  on("kc:wa-overlay:reveal", (event, revision: unknown) => {
    if (!fromCurrentCard(event, revision)) return;
    const first = queue?.files[0];
    if (first) shell.showItemInFolder(first.path);
  });
  on("kc:wa-overlay:height", (event, raw: unknown, seq: unknown) => {
    const s = fromOverlay(event, false);
    if (!s) return;
    const next = parseOverlayHeight(raw);
    if (
      next === null ||
      typeof seq !== "number" ||
      !Number.isSafeInteger(seq) ||
      seq < queueSeq ||
      seq > overlaySeq
    )
      return;
    overlayHeight = next;
    // The first report measured with the current files reveals the card.
    s.overlayMeasured = true;
    refresh();
  });
  on("kc:wa-overlay:move-focus", (event, target: unknown) => {
    const s = fromOverlay(event);
    if (!s) return;
    if (target === "whatsapp") focusGuest(s);
    if (target === "app") focusApp(s, "tab");
  });

  // Menu overlay above WhatsApp.
  on("kc:wa-menu:show", (event, raw: unknown) => {
    if (!h.isTrustedAppSender(event)) return false;
    const s = surfaces;
    if (!s || !alive(s) || s.id === WARM_ID) return false;
    const request = parseMenuRequest(raw);
    if (!request) return false;
    return showMenu(s, request);
  });
  on("kc:wa-menu:hide", (event, menuId: unknown) => {
    if (!h.isTrustedAppSender(event)) return;
    const s = surfaces;
    if (!s || !alive(s) || !s.menuRequest) return;
    if (menuId !== undefined && menuId !== s.menuRequest.menuId) return;
    hideMenu(s, "hide");
  });
  on(
    "kc:wa-menu:size",
    (event, seq: unknown, width: unknown, height: unknown) => {
      const s = fromMenuOverlay(event, false);
      if (!s || typeof seq !== "number" || !Number.isSafeInteger(seq)) return;
      const size = parseMenuSize(width, height);
      if (!size) return;
      sizeMenu(s, seq, size.width, size.height);
    },
  );
  on("kc:wa-menu:pick", (event, seq: unknown, id: unknown, value: unknown) => {
    const s = fromMenuOverlay(event);
    if (!s || typeof seq !== "number" || !Number.isSafeInteger(seq)) return;
    if (typeof id !== "string" || id.length === 0 || id.length > 80) return;
    if (
      value !== undefined &&
      (typeof value !== "string" || value.length > 200)
    )
      return;
    pickMenu(s, seq, id, value);
  });
  on("kc:wa-menu:close", (event, seq: unknown, reason: unknown) => {
    const s = fromMenuOverlay(event);
    if (!s || typeof seq !== "number" || !Number.isSafeInteger(seq)) return;
    if (
      reason !== "escape" &&
      reason !== "tab" &&
      reason !== "outside" &&
      reason !== "blur" &&
      reason !== "action" &&
      reason !== "hide"
    )
      return;
    closeMenu(s, seq, reason);
  });
  return handlers;
}

// ── Lifecycle ───────────────────────────────────────────────────────────────

export function initWhatsApp(next: WhatsAppHost): void {
  host = next;
  const initialTheme = next.themeMode();
  themeMode = isWhatsAppTheme(initialTheme) ? initialTheme : "light";
  store = createAccountStore(next.dataDir);
  accountsReady = store
    .read()
    .then((saved) => {
      registry = saved;
    })
    .catch(() => {
      // Keep the primary guest available. Account changes must read the
      // actual registry before using it.
      accountsReadFailed = true;
    })
    .finally(() => {
      accountsLoaded = true;
    });
  logoCache = createLogoCache(next.dataDir);
  void logoCache.read().then((saved) => {
    // A logo fetched meanwhile is newer than the saved one.
    if (!saved || logo !== null) return;
    logo = saved;
    logoRevision++;
    pushState();
  });
  // The channels this module owns. The shell registers forwarders at launch
  // (so a tab can be presented before this module has loaded) and drops them
  // right before this call; from here the module answers directly, and
  // callWhatsAppIpc below serves any call that was already in flight.
  ipcHandlers = buildIpc(next);
  for (const [channel, handler] of ipcHandlers)
    ipcMain.handle(channel, handler);
  // Nothing can be in use at startup (single-instance lock): sweep leftovers.
  shareRootReady = prepareShareRoot();
}

/** Runs the handler for a channel the shell forwards (see buildIpc). Returns
 *  undefined for a channel this module does not own. */
export function callWhatsAppIpc(
  channel: string,
  event: IpcMainInvokeEvent,
  ...args: unknown[]
): unknown {
  return ipcHandlers.get(channel)?.(event, ...args);
}

/** Keeps the WhatsApp canvas backing in step with the app's `--card`. */
export function setWhatsAppBackgroundColor(color: string): void {
  // Only strict `#rrggbb` hex reaches `setBackgroundColor` or the stored
  // canvas color; anything else leaves both untouched.
  const hex = strictHexColor(color);
  if (hex === null) return;
  // The renderer reports on every appearance pass; repainting every guest on
  // an unchanged color is pure bridge work.
  if (cardColor === hex) return;
  cardColor = hex;
  const s = surfaces;
  if (!s || s.win.isDestroyed()) return;
  for (const entry of s.views.values()) {
    if (!viewAlive(entry)) continue;
    try {
      entry.view.setBackgroundColor(hex);
    } catch {
      // Keep the previous color if Electron cannot apply the new value.
    }
  }
}

/** Keeps every WhatsApp guest in the app's resolved light or dark theme. */
export function setWhatsAppTheme(theme: unknown): void {
  if (!isWhatsAppTheme(theme)) return;
  if (themeMode === theme) return;
  themeMode = theme;
  const s = surfaces;
  if (!s || s.win.isDestroyed()) return;
  for (const entry of s.views.values()) {
    if (!viewAlive(entry)) continue;
    queueThemeScript(entry, theme);
    applyThemeToView(entry, theme);
  }
}

/** Schedules the warm guest for the quiet window: five seconds after the
 *  last API activity, capped so a busy start still warms within half a
 *  minute. Presenting the tab before then loads on demand as before. */
function scheduleWarmGuest(): void {
  if (surfaces) return;
  const now = Date.now();
  preloadDeadline ??= now + PRELOAD_MAX_WAIT_MS;
  if (preloadTimer) clearTimeout(preloadTimer);
  const delay = Math.min(PRELOAD_QUIET_MS, Math.max(0, preloadDeadline - now));
  preloadTimer = setTimeout(() => {
    preloadTimer = null;
    preloadDeadline = null;
    const win = host?.getWindow();
    if (surfaces || !win || win.isDestroyed() || win.webContents.isDestroyed())
      return;
    createSurfaces(win, WARM_ID);
  }, delay);
}

/** Loads the active account's WhatsApp hidden in the background, so sharing
 *  opens an already-loaded tab. Call after the business app has loaded; the
 *  guest itself waits for an API-quiet window (see scheduleWarmGuest). */
export function preloadWhatsApp(): void {
  scheduleWarmGuest();
}

/** The shell reports every business-API call here, so the warm guest can
 *  wait for a quiet window instead of a fixed delay after launch. Only a
 *  pending warm guest reschedules; activity before any preload is ignored. */
export function noteWhatsAppApiActivity(): void {
  if (preloadDeadline === null || surfaces) return;
  scheduleWarmGuest();
}

/** Closes the work tab and its queued files but keeps the active account's
 *  page loaded and hidden for the next share. Other visited accounts close. */
export function closeWhatsAppTab(): void {
  const s = surfaces;
  if (!s || s.id === WARM_ID) return;
  if (!alive(s)) {
    closeWhatsApp();
    return;
  }
  tabGeneration++;
  cancelShare();
  stopPolling();
  // Only the unattached files go. The page stays loaded, so a PDF WhatsApp
  // already received can still be uploading: its folder waits for the TTL
  // timer that attach scheduled instead of being deleted under the preview.
  replaceQueue(null);
  s.id = WARM_ID;
  s.revision = -1;
  s.bounds = null;
  const active = activeEntry(s);
  for (const entry of s.views.values())
    if (entry !== active && !entry.closing)
      void destroyAccountView(s, entry).catch(() => {});
  status = "ready";
  overlayHeight = 140;
  lastOverlayState = null;
  hideMenu(s, "hide");
  layout();
}

/** Discard the work tab, the preloaded page and queued files while keeping
 *  every signed-in account on this PC. */
export function closeWhatsApp(): void {
  const s = surfaces;
  surfaces = null;
  if (preloadTimer) {
    clearTimeout(preloadTimer);
    preloadTimer = null;
  }
  preloadDeadline = null;
  cancelShare();
  stopPolling();
  logoFetch?.abort();
  if (layoutTimer) {
    clearTimeout(layoutTimer);
    layoutTimer = null;
  }
  if (s) {
    attaching?.controller.abort();
    const winAlive = !s.win.isDestroyed();
    const overlay = s.overlay;
    const menu = s.menu;
    const views = [
      ...(overlay ? [overlay] : []),
      ...(menu ? [menu] : []),
      ...[...s.views.values()].map((e) => e.view),
    ];
    const restoreFocus =
      winAlive &&
      s.win.webContents?.isDestroyed() === false &&
      s.win.isFocused() &&
      views.some((view) => view.webContents?.isFocused());
    const windowEvents: NodeJS.EventEmitter = s.win;
    for (const event of LAYOUT_EVENTS)
      windowEvents.removeListener(event, scheduleLayout);
    // The card and menu may never have been created; a launch that never
    // opened the WhatsApp tab closes without them.
    if (overlay && winAlive) s.win.contentView.removeChildView(overlay);
    if (menu && winAlive) s.win.contentView.removeChildView(menu);
    // A window teardown can destroy the card's or menu's contents between the
    // check and the call, and `close()` throws on destroyed contents instead
    // of reporting it, the same guarded shape the account views close with.
    for (const contents of [overlay?.webContents, menu?.webContents]) {
      if (!contents) continue;
      void Promise.resolve()
        .then(() => {
          if (!contents.isDestroyed()) contents.close();
        })
        .catch(() => {});
    }
    for (const entry of s.views.values()) {
      if (!entry.closing) void destroyAccountView(s, entry).catch(() => {});
    }
    if (restoreFocus) s.win.webContents.focus();
    if (attaching && attaching.queue !== queue)
      removeShareFolderSync(root(), attaching.queue.folder);
  }
  status = "ready";
  overlayHeight = 140;
  lastOverlayState = null;
  removeAllShareFiles();
  pushState();
}
