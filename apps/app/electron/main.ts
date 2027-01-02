/**
 * Electron main process: threads desktop shell.
 *
 * Security posture (Electron best practices):
 * - contextIsolation always on, nodeIntegration off, sandboxed preload
 * - renderer talks ONLY to the tiny `window.desktop` bridge (see preload.ts)
 * - session tokens live encrypted in the OS keychain (session-token.ts), and
 *   the renderer can never read one back
 * - API calls happen in main (api-bridge.ts): no renderer CORS, one place for
 *   credentials handling
 * - every permission is refused except writing text to the clipboard
 * - external links open in the OS browser; in-window navigation away from
 *   the app is blocked
 * - the desktop-only WhatsApp tab (whatsapp/window.ts) runs official
 *   WhatsApp Web in one sandboxed session per account with no preload; only
 *   the app-owned attach card gets a narrow bridge
 */
import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  Tray,
  nativeTheme,
  powerMonitor,
  protocol,
  session,
  shell,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
} from "electron";
import { join } from "node:path";
import { APP_BRAND } from "@kataria-syntex/shared/business";
import { handleApi, invalidRequest } from "./api-bridge";
import { serveAppBundle } from "./app-protocol";
import {
  APP_ORIGIN,
  APP_ROOT,
  DEV,
  isInternalUrl,
  isReleaseUrl,
  openExternal,
} from "./origin";
import { printPdf, savePdf } from "./pdf";
import { parsePdfRequest } from "./pdf-file";
import { readToken, writeToken } from "./session-token";
import {
  freshResume,
  loadDesktopState,
  flushDesktopState,
  saveDesktopState,
  strictHexColor,
  trackWindow,
  visibleBounds,
  type DesktopState,
} from "./state";
import { initUpdater, type AppIdle } from "./updater";
import {
  getStartupSettings,
  repairStartupEntry,
  setStartupOpenAtLogin,
  wasStartedWithSystem,
} from "./startup";
import { STARTUP_ARG } from "./startup-support";
import { WHATSAPP_IPC_CHANNELS } from "./whatsapp/types";

// Resolve the data folder before the brand name is set for menus and dialogs:
// the brand ends in a dot, which is not a safe Windows folder name.
const userDataDir = app.getPath("userData");
app.setName(APP_BRAND.name);
app.setPath("userData", userDataDir);

// The packaged SPA must not load from file://: Chromium blocks ES-module
// scripts (CORS, null origin) and CSP 'self' matches nothing there, leaving
// a black window. A privileged custom scheme gives the renderer a real
// origin; app-protocol.ts serves dist/ under app://bundle/*.
protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    // `codeCache` keeps V8's compiled JS for the app's chunks on disk: without
    // it Chromium compiles every script again on each launch, which shows up as
    // a slower first paint after every start.
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      codeCache: true,
    },
  },
]);

/** The single shell window: window-control IPC operates on this. */
let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
// Closing the window hides it, so the next open reuses the warm renderer.
// Only an explicit Quit or update path may destroy it.
let quitting = false;

/** Geometry + theme from the last session; onReady() fills it before the
 *  first window is created. */
let initialState: DesktopState = {};

/** The background the shell already paints, so a repeated theme report from
 *  the renderer writes nothing and repaints nothing. */
let lastThemeBackground: string | undefined;

/** The `--card` the renderer last reported: the canvas behind WhatsApp's
 *  first paint. Kept here because the WhatsApp module may not be loaded when
 *  the report arrives; it reads this through the host's cardColor(). */
let lastCardBackground: string | null = null;

// ── WhatsApp tab, loaded on first use ───────────────────────────────────────
// The desktop WhatsApp tab is a second renderer plus ~3,100 lines of main
// process code. A launch that only signs in and shows the dashboard needs
// neither, so the module is imported when the tab is presented or the warm
// guest starts, and not before.

type WhatsAppModule = typeof import("./whatsapp/window");

let wa: WhatsAppModule | null = null;
let waLoading: Promise<WhatsAppModule> | null = null;

/** The shell side of the WhatsApp module's host contract. */
function whatsAppHost() {
  return {
    appPageUrl: (page: string) => `${APP_ORIGIN}/${page}`,
    preloadDir: join(APP_ROOT, "dist-electron", "whatsapp"),
    dataDir: app.getPath("userData"),
    devTools: DEV,
    getWindow: () => mainWindow,
    // Until the renderer reports its `--card`, the default card colors.
    cardColor: () =>
      lastCardBackground ??
      (nativeTheme.shouldUseDarkColors ? "#1b1b1d" : "#ffffff"),
    isTrustedAppSender: isTrustedSender,
  };
}

/** Imports the WhatsApp module once and initializes it. A failed load is
 *  forgotten so the next call retries. */
function loadWhatsApp(): Promise<WhatsAppModule> {
  waLoading ??= import("./whatsapp/window")
    .then((mod) => {
      mod.initWhatsApp(whatsAppHost());
      wa = mod;
      return mod;
    })
    .catch((error: unknown) => {
      waLoading = null;
      throw error;
    });
  return waLoading;
}

/** Every WhatsApp channel is registered here, at launch, and forwards to the
 *  module, so the renderer never talks to a missing handler. */
function registerWhatsAppIpc(): void {
  for (const channel of WHATSAPP_IPC_CHANNELS) {
    ipcMain.handle(
      channel,
      async (event: IpcMainInvokeEvent, ...args: unknown[]) => {
        let mod: WhatsAppModule;
        try {
          mod = await loadWhatsApp();
        } catch (error) {
          console.error("whatsapp_load_failed", channel, error);
          throw new Error("whatsapp_unavailable");
        }
        return mod.callWhatsAppIpc(channel, event, ...args);
      },
    );
  }
}

// ── Printing for other devices, loaded after the window is up ───────────────

type StationModule = typeof import("./station/station");

let station: StationModule | null = null;
let stationLoading: Promise<StationModule> | null = null;

function loadStation(): Promise<StationModule> {
  stationLoading ??= import("./station/station")
    .then((mod) => {
      mod.startStation(() => mainWindow);
      station = mod;
      return mod;
    })
    .catch((error: unknown) => {
      stationLoading = null;
      throw error;
    });
  return stationLoading;
}

function registerStationIpc(): void {
  ipcMain.handle("kc:station:get", async (event) => {
    if (!isTrustedSender(event)) throw new Error("untrusted_sender");
    return (await loadStation()).stationStatus();
  });
  ipcMain.handle("kc:station:set", async (event, change: unknown) => {
    if (!isTrustedSender(event)) throw new Error("untrusted_sender");
    return (await loadStation()).setStation(change);
  });
  ipcMain.handle("kc:station:made", (event, id: unknown, answer: unknown) => {
    if (isTrustedSender(event)) station?.pageMade(id, answer);
  });
}

/**
 * Require the shell window's top frame and the app renderer's own origin
 * before granting access to privileged IPC.
 */
function isTrustedSender(event: IpcMainInvokeEvent): boolean {
  const win = mainWindow;
  if (!win || win.isDestroyed()) return false;
  if (event.sender !== win.webContents || event.sender.isDestroyed())
    return false;
  const frame = event.senderFrame;
  return (
    !!frame && frame === event.sender.mainFrame && isInternalUrl(frame.url)
  );
}

const gotLock = app.requestSingleInstanceLock();

if (!gotLock) {
  // A second launch must not race the first for the encrypted token file.
  app.quit();
} else {
  app.on("before-quit", () => {
    quitting = true;
  });

  app.on("second-instance", (_event, argv) => {
    // The computer's own start must not bring forward an app already open.
    if (!argv.includes(STARTUP_ARG)) showMainWindow();
  });

  app
    .whenReady()
    .then(onReady)
    .catch((error: unknown) => {
      console.error("startup_failed", error);
      app.quit();
    });

  // The main window hides on close, so window-all-closed is not a quit signal.
  // Tray Quit, the application menu and updater flows still use app.quit().

  // Quit waits here for the last window bounds and theme to reach disk, and
  // closes the WhatsApp surfaces. Both are bounded: a slow disk must never
  // keep the window from closing.
  app.on("will-quit", (event) => {
    tray?.destroy();
    tray = null;
    wa?.closeWhatsApp();
    station?.closeStation();
    if (quitDrained) return;
    quitDrained = true;
    event.preventDefault();
    void Promise.race([
      flushDesktopState(),
      settleAfter(STATE_FLUSH_TIMEOUT_MS),
    ])
      .catch(() => {})
      // In a turn of its own: with nothing left to write this runs while
      // Electron is still inside this very quit, which ignores a second one and
      // leaves the app running without a window or a tray icon.
      .finally(() => setTimeout(() => app.quit()));
  });

  // A main-process throw must surface in the logs, not vanish into an
  // invisible unhandled rejection with no window on screen.
  process.on("uncaughtException", (error) => {
    console.error("main_uncaught", error);
  });
  process.on("unhandledRejection", (reason) => {
    console.error("main_unhandled_rejection", reason);
  });
}

/** Resolves after `ms` without holding the process open on its own. */
function settleAfter(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms).unref();
  });
}

/** Set once quit has already waited for the queued desktop-state writes. */
let quitDrained = false;

/** Deadline for the desktop-state flush on quit. */
const STATE_FLUSH_TIMEOUT_MS = 500;

let startupComplete = false;

/** Longest session token the keychain write accepts. A real one is a few
 *  hundred bytes. */
const MAX_TOKEN_LENGTH = 8 * 1024;

function registerIpc(): void {
  ipcMain.handle("kc:print", async (event, raw: unknown) => {
    const file = isTrustedSender(event) ? parsePdfRequest(raw) : null;
    if (!file) throw new Error("invalid_print_request");
    await printPdf(file);
  });
  ipcMain.handle("kc:pdf:save", (event, raw: unknown) => {
    const file = isTrustedSender(event) ? parsePdfRequest(raw) : null;
    if (!file) throw new Error("invalid_save_request");
    return savePdf(mainWindow, file);
  });
  ipcMain.handle("kc:set-token", async (event, token: unknown) => {
    if (!isTrustedSender(event)) return;
    if (token !== null && typeof token !== "string") return;
    // A session token is a few hundred bytes: a renderer bug must not queue a
    // multi-megabyte keychain encrypt on the main thread.
    if (typeof token === "string" && token.length > MAX_TOKEN_LENGTH) return;
    try {
      await writeToken(token);
    } finally {
      station?.stationSignInChanged();
    }
  });
  ipcMain.handle("kc:api", (event, raw: unknown) => {
    if (!isTrustedSender(event)) return invalidRequest();
    // The warm WhatsApp guest waits for an API-quiet window, so every call
    // pushes its start back (see whatsapp/window.ts).
    wa?.noteWhatsAppApiActivity();
    return handleApi(raw);
  });
  // The renderer reports its resolved background, card and theme preference so
  // the next launch paints in the user's theme instead of flashing the built-in
  // default and prefers-color-scheme follows the app's mode.
  ipcMain.handle("kc:theme", (event, ...args: unknown[]) => {
    if (!isTrustedSender(event)) return;
    const [background, card, preference] = args;
    // Both colors are accepted only in strict `#rrggbb` form (see
    // strictHexColor): anything else is dropped before it can reach a
    // native API or the persisted desktop state. The two are independent;
    // a bad background must not swallow a good card color, or vice versa.
    const hexCard = strictHexColor(card);
    // WhatsApp's canvas sits on the app's card color inside its frame. The
    // color is remembered even while the WhatsApp module is not loaded: it
    // reads it through cardColor() when its first guest opens, and a repeat
    // never reaches the module at all.
    if (hexCard && hexCard !== lastCardBackground) {
      lastCardBackground = hexCard;
      wa?.setWhatsAppBackgroundColor(hexCard);
    }
    // System keeps following the OS; an explicit app mode also drives
    // prefers-color-scheme in every renderer, including WhatsApp's guest.
    if (
      (preference === "light" ||
        preference === "dark" ||
        preference === "system") &&
      nativeTheme.themeSource !== preference
    )
      nativeTheme.themeSource = preference;
    const hexBackground = strictHexColor(background);
    if (!hexBackground) return;
    // The renderer reports on every appearance pass; a color the shell already
    // paints must not rewrite the state file or reset the window background.
    if (hexBackground === lastThemeBackground) return;
    lastThemeBackground = hexBackground;
    saveDesktopState({ backgroundColor: hexBackground });
    initialState = { ...initialState, backgroundColor: hexBackground };
    const win = mainWindow;
    if (!win || win.isDestroyed()) return;
    try {
      win.setBackgroundColor(hexBackground);
    } catch {
      // An unexpected color string must not take the window down.
    }
  });
  // macOS update flow only: hand a published release URL to the OS browser.
  // Locked to the app's own origin and /releases/* so the bridge can never be
  // a general link-opener.
  ipcMain.handle("kc:open-external", (event, raw: unknown) => {
    if (!isTrustedSender(event)) return;
    if (typeof raw !== "string" || !isReleaseUrl(raw)) return;
    void shell.openExternal(raw);
  });
  // Custom title bar (frameless shell): the renderer draws its own controls;
  // macOS keeps native traffic lights and never calls these.
  ipcMain.handle("kc:win:minimize", (event) => {
    if (isTrustedSender(event)) mainWindow?.minimize();
  });
  ipcMain.handle("kc:win:toggle-maximize", (event) => {
    if (!isTrustedSender(event)) return false;
    const win = mainWindow;
    if (!win) return false;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return win.isMaximized();
  });
  ipcMain.handle("kc:win:close", (event) => {
    if (isTrustedSender(event)) mainWindow?.close();
  });
  ipcMain.handle("kc:win:is-maximized", (event) =>
    isTrustedSender(event) ? (mainWindow?.isMaximized() ?? false) : false,
  );
  ipcMain.handle("kc:startup:get", (event) =>
    isTrustedSender(event)
      ? getStartupSettings()
      : { supported: false, openAtLogin: false },
  );
  ipcMain.handle("kc:startup:set", (event, openAtLogin: unknown) => {
    if (!isTrustedSender(event) || typeof openAtLogin !== "boolean") {
      return getStartupSettings();
    }
    return setStartupOpenAtLogin(openAtLogin);
  });
}

/** The last key, click or movement in any window, WhatsApp included. */
let lastInputAt = Date.now();

function trackInput(): void {
  const touch = (): void => {
    lastInputAt = Date.now();
  };
  app.on("web-contents-created", (_event, contents) => {
    contents.on("input-event", touch);
  });
  // Waking the computer is a person arriving, not ten quiet minutes.
  let locked = false;
  powerMonitor.on("resume", touch);
  powerMonitor.on("lock-screen", () => {
    locked = true;
  });
  powerMonitor.on("unlock-screen", () => {
    locked = false;
    touch();
  });
  ipcMain.handle("kc:idle", (event): AppIdle => {
    const win = mainWindow;
    if (!isTrustedSender(event) || !win || win.isDestroyed())
      return { seconds: 0, away: false, busy: true };
    return {
      seconds: Math.floor((Date.now() - lastInputAt) / 1_000),
      away: locked || win.isMinimized() || !win.isVisible(),
      // The only other window is a sheet on its way to the printer.
      busy:
        (wa?.whatsAppHasFiles() ?? false) ||
        (station?.stationIsBusy() ?? false) ||
        BrowserWindow.getAllWindows().some((other) => other !== win),
    };
  });
}

/** An update nobody asked for must not bring the window forward. */
function rememberWindowForRestart(): void {
  const win = mainWindow;
  if (!win || win.isDestroyed()) return;
  const mode = win.isMinimized()
    ? "minimized"
    : !win.isVisible()
      ? "hidden"
      : win.isFocused()
        ? null
        : "inactive";
  if (mode) saveDesktopState({ resume: { mode, at: Date.now() } });
}

function showMainWindow(): void {
  const win = mainWindow;
  if (!win || win.isDestroyed()) {
    if (startupComplete) createWindow();
    return;
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createTray(): void {
  if (tray) return;
  tray = new Tray(join(APP_ROOT, "resources", "tray.png"));
  tray.setToolTip(APP_BRAND.name);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: `Open ${APP_BRAND.name}`, click: showMainWindow },
      { type: "separator" },
      { label: "Quit", click: () => app.quit() },
    ]),
  );
  tray.on("click", showMainWindow);
}

/** After the app's own first requests. */
const STATION_DELAY_MS = 3_000;

function createWindow(startMinimized = false): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    showMainWindow();
    return;
  }
  // Geometry from the last session, but only when it still lands on a
  // connected display.
  const restored = visibleBounds(initialState.bounds);
  const win = new BrowserWindow({
    title: APP_BRAND.name,
    width: restored?.width ?? 1280,
    height: restored?.height ?? 820,
    ...(restored ? { x: restored.x, y: restored.y } : {}),
    minWidth: 960,
    minHeight: 640,
    show: false,
    // Use the last renderer background or the default canvas on first launch.
    // Re-check the stored value so a hand-edited state file never reaches the
    // window constructor in a form Electron rejects.
    backgroundColor:
      strictHexColor(initialState.backgroundColor) ??
      (nativeTheme.shouldUseDarkColors ? "#0a0a0b" : "#f5f5f7"),
    // macOS keeps native traffic lights over the app surface; Windows/Linux
    // hide the system bar entirely: the renderer draws the chrome.
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "hidden",
    webPreferences: {
      preload: join(APP_ROOT, "dist-electron", "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      // DevTools is a development tool: a production business app never
      // exposes its internals to whoever walks past the machine.
      devTools: DEV,
    },
  });
  mainWindow = win;
  win.on("maximize", () => win.webContents.send("kc:win:maximized", true));
  win.on("unmaximize", () => win.webContents.send("kc:win:maximized", false));
  // The warm guest starts one second after the first frame; a window closed
  // inside that second must not leave the timer (and its later load) behind.
  let warmGuestTimer: ReturnType<typeof setTimeout> | null = null;
  // Close hides rather than destroys the warm renderer. An explicit Quit or
  // updater path sets `quitting`, which lets the real close through.
  win.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    win.hide();
  });
  // A destroyed window must not linger as `mainWindow`: every window-control
  // IPC and second-instance focus would then throw "Object has been destroyed".
  win.on("closed", () => {
    if (warmGuestTimer !== null) {
      clearTimeout(warmGuestTimer);
      warmGuestTimer = null;
    }
    if (mainWindow === win) mainWindow = null;
    wa?.closeWhatsApp();
  });
  // A reload or renderer crash closes the WhatsApp tab; the preloaded page
  // stays for the next share.
  win.webContents.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) wa?.closeWhatsAppTab();
  });
  win.webContents.on("render-process-gone", () => wa?.closeWhatsAppTab());
  // The warm guest starts from the ready-to-show handler
  // below: the module loads after the shell's first frame, not in the same
  // moment React mounts, and the guest itself waits for an API-quiet window.
  trackWindow(win);
  const resume =
    freshResume(initialState.resume, Date.now()) ??
    (startMinimized ? "minimized" : null);
  if (initialState.resume) {
    initialState = { ...initialState, resume: undefined };
    saveDesktopState({ resume: undefined });
  }
  // Maximizing shows a window, so one that stays away maximizes when opened.
  if (initialState.maximized) {
    if (resume === "minimized") win.once("restore", () => win.maximize());
    else if (resume === "hidden") win.once("show", () => win.maximize());
    else win.maximize();
  }

  // The UI is an app, not a web page: pinch, ctrl-wheel and the keyboard
  // zoom accelerators must all leave the layout exactly as designed.
  win.webContents.setVisualZoomLevelLimits(1, 1);
  win.webContents.on("zoom-changed", () => win.webContents.setZoomLevel(0));
  win.webContents.on("before-input-event", (event, input) => {
    const mod = process.platform === "darwin" ? input.meta : input.control;
    if (!mod) return;
    if (["+", "=", "-", "_", "0"].includes(input.key)) event.preventDefault();
  });

  // A job for this PC is made by the page, so the line opens once it runs.
  win.webContents.once("did-finish-load", () => {
    setTimeout(() => {
      void loadStation().catch((error: unknown) =>
        console.error("print_station_failed", error),
      );
    }, STATION_DELAY_MS);
  });

  win.once("ready-to-show", () => {
    if (resume === "inactive") win.showInactive();
    // Someone who opened the app while it was still loading keeps it open.
    else if (!resume || win.isVisible()) win.show();
    else if (resume === "minimized") win.minimize();
    warmGuestTimer = setTimeout(() => {
      warmGuestTimer = null;
      void loadWhatsApp().then(
        (mod) => mod.preloadWhatsApp(),
        (error: unknown) => console.error("whatsapp_load_failed", error),
      );
    }, 1_000);
  });

  // Desktop grammar: right-click offers the standard editing commands on
  // editable fields and selections, and nothing else gets a menu.
  win.webContents.on("context-menu", (_event, params) => {
    let template: MenuItemConstructorOptions[];
    if (params.isEditable) {
      template = [
        { role: "cut", enabled: params.editFlags.canCut },
        { role: "copy", enabled: params.editFlags.canCopy },
        { role: "paste", enabled: params.editFlags.canPaste },
        { type: "separator" },
        { role: "selectAll" },
      ];
    } else if (params.selectionText) {
      template = [{ role: "copy" }];
    } else {
      return;
    }
    Menu.buildFromTemplate(template).popup({ window: win });
  });

  // External links → OS browser; never navigate the window elsewhere. Only
  // real web URLs leave the app (openExternal rejects file:/smb:/custom
  // schemes), and in-app navigation is limited to the app's own origins.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (isInternalUrl(url)) return;
    event.preventDefault();
    openExternal(url);
  });
  // A server redirect is not a will-navigate, so an origin the window may never
  // show would otherwise be one 302 away. Same rule, no external hand-off: the
  // user never asked to leave the app here.
  win.webContents.on("will-redirect", (event, url) => {
    if (isInternalUrl(url)) return;
    event.preventDefault();
  });

  // show:false until ready-to-show: a failed load would otherwise leave an
  // invisible, unusable app with no window and no log.
  win.webContents.on(
    "did-fail-load",
    (_event, code, description, url, isMainFrame) => {
      if (!isMainFrame) return;
      console.error("renderer_load_failed", code, description, url);
      win.show();
    },
  );

  // The root, not index.html: the router treats the URL path as a route.
  void win.loadURL(`${APP_ORIGIN}/`).catch((error: unknown) => {
    console.error("renderer_load_failed", error);
    win.show();
  });
}

function installApplicationMenu(): void {
  // Dev keeps the default menu (Reload, DevTools). Packaged Windows/Linux
  // ship no menu bar: the app is the chrome, and the default menu's
  // accelerators (Ctrl+R wiping form state, DevTools) have no place in a
  // production business app.
  if (DEV) return;
  if (process.platform !== "darwin") {
    Menu.setApplicationMenu(null);
    return;
  }
  // macOS needs a menu for app lifecycle and the standard Edit accelerators,
  // but the View submenu (Reload, DevTools, page zoom) must never reach
  // production.
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: "appMenu" },
      { role: "editMenu" },
      { role: "windowMenu" },
    ]),
  );
}

/** Electron grants every permission a page asks for unless a handler says no.
 *  The app needs one: writing text to the clipboard on a person's click. */
function limitPermissions(): void {
  const allowed = (permission: string, url: string) =>
    permission === "clipboard-sanitized-write" && isInternalUrl(url);
  const shellSession = session.defaultSession;
  shellSession.setPermissionRequestHandler(
    (_contents, permission, done, details) =>
      done(allowed(permission, details.requestingUrl)),
  );
  shellSession.setPermissionCheckHandler((_contents, permission, origin) =>
    allowed(permission, origin),
  );
  shellSession.setDevicePermissionHandler(() => false);
}

async function onReady(): Promise<void> {
  installApplicationMenu();
  // Restore the previous window geometry + theme before the first paint.
  const statePromise = loadDesktopState();

  serveAppBundle();
  limitPermissions();
  registerIpc();
  registerWhatsAppIpc();
  registerStationIpc();
  trackInput();
  initUpdater(
    isTrustedSender,
    () => mainWindow,
    async (quiet) => {
      await station?.restStation();
      quitting = true;
      if (quiet) rememberWindowForRestart();
    },
  );
  initialState = await statePromise;
  lastThemeBackground = initialState.backgroundColor;
  createWindow(wasStartedWithSystem());
  createTray();
  repairStartupEntry();
  // Warm the token cache while Chromium starts the renderer: the first
  // `kc:api` call then reads memory instead of waiting for the file read and
  // the synchronous keychain decrypt. A failure here is the same "signed out"
  // answer that call gives, so it is not logged twice.
  void readToken().catch(() => {});
  startupComplete = true;
  app.on("activate", () => {
    showMainWindow();
  });
}
