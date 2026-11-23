/**
 * Desktop-only WhatsApp window (apps/app/spec.md "Desktop: WhatsApp sharing").
 *
 * One BaseWindow holds three WebContentsViews:
 * - chrome: the app-owned title bar (app bundle + chrome-preload)
 * - whatsapp: official WhatsApp Web, unmodified, in its own persistent
 *   partition, sandboxed, no preload and no Node
 * - overlay: the app-owned floating "Attach PDF" card on a transparent view
 *   (app bundle + overlay-preload), sized to the card so every other pixel
 *   stays clickable in WhatsApp
 *
 * Attaching uses the DevTools protocol on the WhatsApp view only while the
 * user's click is being handled: a trusted file drop first, the document file
 * input second. Selectors and probes live in whatsapp-dom.ts.
 */
import {
  app,
  BaseWindow,
  BrowserWindow,
  clipboard,
  dialog,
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
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { loadDesktopState, trackWindow, visibleBounds } from "../state";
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
  OVERLAY_SIZE,
  WHATSAPP_PARTITION,
  WHATSAPP_URL,
  allowWhatsAppPermission,
  checkWhatsAppPermission,
  isSafeExternalHttps,
  isWhatsAppAppUrl,
  isWhatsAppFrameUrl,
  parseOverlayHeight,
  whatsAppUserAgent,
} from "./policy";
import {
  ATTACH_BUTTON_POINT_EXPRESSION,
  DOCUMENT_INPUT_EXPRESSION,
  DROP_POINT_EXPRESSION,
  PANE_STATE_EXPRESSION,
  PREVIEW_OPEN_EXPRESSION,
  isPaneState,
  isPoint,
  type Point,
  type WhatsAppPaneState,
} from "./whatsapp-dom";
import type { ChromeInfo, OverlayState, OverlayStatus } from "./types";

/** Title bar height in pixels; the chrome page fills it exactly. */
const CHROME_HEIGHT = 40;
/** Gap between the floating card's view and the window's right edge. */
const OVERLAY_RIGHT_GAP = 16;
/** Space kept clear above the window bottom for WhatsApp's composer, send
 *  button and the attachment preview's send button. */
const OVERLAY_BOTTOM_CLEARANCE = 96;
/** State polling while files wait (isolated-world read-only probe). */
const POLL_MS = 1_500;
/** Isolated world for read-only probes; 999 is Electron's preload world. */
const PROBE_WORLD_ID = 1077;

export type WhatsAppHost = {
  /** URL of an app-bundle page, e.g. `whatsapp.html#overlay`. */
  appPageUrl: (pathAndHash: string) => string;
  /** True when a frame URL belongs to the app bundle. */
  isAppUrl: (url: string) => boolean;
  /** Folder holding the built preload bundles. */
  preloadDir: string;
  devTools: boolean;
  backgroundColor: () => string;
  /** The business-app renderer guard (`isTrustedSender` in main.ts). */
  isTrustedAppSender: (event: IpcMainInvokeEvent) => boolean;
};

type Queue = { folder: string; files: { name: string; path: string }[] };

type Surfaces = {
  win: BaseWindow;
  chrome: WebContentsView;
  whatsapp: WebContentsView;
  overlay: WebContentsView;
};

let host: WhatsAppHost | null = null;
let surfaces: Surfaces | null = null;
let queue: Queue | null = null;
let status: OverlayStatus = "ready";
let pane: WhatsAppPaneState = "loading";
let overlayHeight = 140;
let pollTimer: NodeJS.Timeout | null = null;
let attaching = false;
let lastUserGesture = 0;
let shareSequence = 0;
/** Attached share folders waiting for their delayed delete. */
const pendingDeletes = new Map<string, NodeJS.Timeout>();
let sessionConfigured = false;

const root = () => shareRoot(app.getPath("temp"));

// ── Session ─────────────────────────────────────────────────────────────────

function whatsAppSession(): Session {
  const ses = session.fromPartition(WHATSAPP_PARTITION);
  if (sessionConfigured) return ses;
  sessionConfigured = true;
  ses.setUserAgent(
    whatsAppUserAgent(process.versions.chrome, process.platform),
  );
  ses.setPermissionRequestHandler(
    (_webContents, permission, callback, details) => {
      callback(
        allowWhatsAppPermission(
          permission,
          details.requestingUrl,
          Date.now() - lastUserGesture,
        ),
      );
    },
  );
  ses.setPermissionCheckHandler(
    (_webContents, permission, requestingOrigin, details) =>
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
  if (isSafeExternalHttps(url)) void shell.openExternal(url);
}

// ── Window ──────────────────────────────────────────────────────────────────

function appSurface(preload: string): WebContentsView {
  const h = requireHost();
  const view = new WebContentsView({
    webPreferences: {
      preload: join(h.preloadDir, preload),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: h.devTools,
    },
  });
  const wc = view.webContents;
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  wc.on("will-navigate", (event) => event.preventDefault());
  wc.setVisualZoomLevelLimits(1, 1);
  wc.on("zoom-changed", () => wc.setZoomLevel(0));
  return view;
}

function requireHost(): WhatsAppHost {
  if (!host) throw new Error("whatsapp_not_initialized");
  return host;
}

function layout(): void {
  const s = surfaces;
  if (!s || s.win.isDestroyed()) return;
  const { width, height } = s.win.getContentBounds();
  s.chrome.setBounds({ x: 0, y: 0, width, height: CHROME_HEIGHT });
  s.whatsapp.setBounds({
    x: 0,
    y: CHROME_HEIGHT,
    width,
    height: Math.max(0, height - CHROME_HEIGHT),
  });
  const visible = overlayVisible();
  const cardWidth = Math.min(OVERLAY_SIZE.width, width - 2 * OVERLAY_RIGHT_GAP);
  s.overlay.setBounds({
    x: Math.max(0, width - cardWidth - OVERLAY_RIGHT_GAP),
    y: Math.max(
      CHROME_HEIGHT,
      height - overlayHeight - OVERLAY_BOTTOM_CLEARANCE,
    ),
    width: Math.max(0, cardWidth),
    height: overlayHeight,
  });
  s.overlay.setVisible(visible);
}

/** Shown only while files wait and WhatsApp is signed in. */
function overlayVisible(): boolean {
  return (
    queue !== null &&
    queue.files.length > 0 &&
    (pane === "chat" || pane === "no-chat")
  );
}

function overlayState(): OverlayState {
  return {
    files: queue?.files.map((file) => file.name) ?? [],
    status,
    chatOpen: pane === "chat",
  };
}

function pushOverlay(): void {
  const s = surfaces;
  layout();
  if (!s || s.overlay.webContents.isDestroyed()) return;
  s.overlay.webContents.send("kc:wa-overlay:state", overlayState());
}

function createWindow(): Surfaces {
  const h = requireHost();
  const ses = whatsAppSession();
  const win = new BaseWindow({
    width: 1200,
    height: 820,
    minWidth: 760,
    minHeight: 560,
    show: false,
    title: "WhatsApp",
    backgroundColor: h.backgroundColor(),
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "hidden",
  });
  void loadDesktopState().then((state) => {
    if (win.isDestroyed()) return;
    const restored = visibleBounds(state.whatsappBounds);
    if (restored) win.setBounds(restored);
    if (state.whatsappMaximized) win.maximize();
    trackWindow(win, "whatsapp");
  });

  const chrome = appSurface("chrome-preload.cjs");
  const overlay = appSurface("overlay-preload.cjs");
  overlay.setBackgroundColor("#00000000");
  overlay.setVisible(false);

  const whatsapp = new WebContentsView({
    webPreferences: {
      session: ses,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
      devTools: h.devTools,
    },
  });
  configureWhatsAppView(whatsapp);

  // Later children draw above earlier ones: WhatsApp, title bar, then card.
  win.contentView.addChildView(whatsapp);
  win.contentView.addChildView(chrome);
  win.contentView.addChildView(overlay);

  const next: Surfaces = { win, chrome, whatsapp, overlay };
  surfaces = next;
  layout();
  win.on("resize", layout);
  win.on("maximize", () => sendChrome(true));
  win.on("unmaximize", () => sendChrome(false));
  win.on("closed", () => {
    if (surfaces !== next) return;
    surfaces = null;
    stopPolling();
    pane = "loading";
    for (const view of [whatsapp, chrome, overlay])
      if (!view.webContents.isDestroyed()) view.webContents.close();
    // Synchronous: closing often means the app is quitting, and an async
    // delete would not finish before the process exits.
    removeAllShareFiles();
  });

  // Show once the title bar painted so the window never flashes empty.
  let shown = false;
  const show = () => {
    if (shown || win.isDestroyed()) return;
    shown = true;
    win.show();
    whatsapp.webContents.focus();
  };
  chrome.webContents.once("did-finish-load", show);
  setTimeout(show, 3_000);

  void chrome.webContents
    .loadURL(h.appPageUrl("whatsapp.html#chrome"))
    .catch(() => {});
  void overlay.webContents
    .loadURL(h.appPageUrl("whatsapp.html#overlay"))
    .catch(() => {});
  void whatsapp.webContents.loadURL(WHATSAPP_URL).catch(() => {});
  return next;
}

function configureWhatsAppView(view: WebContentsView): void {
  const wc = view.webContents;
  wc.setUserAgent(whatsAppUserAgent(process.versions.chrome, process.platform));
  // Only WhatsApp Web in the top frame; WhatsApp and Meta hosts in frames.
  wc.setWindowOpenHandler(({ url }) => {
    openExternalHttps(url);
    return { action: "deny" };
  });
  wc.on("will-frame-navigate", (details) => {
    const allowed = details.isMainFrame
      ? isWhatsAppAppUrl(details.url) || details.url === "about:blank"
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
  // Camera and microphone are allowed only right after a user action.
  wc.on("input-event", (_event, input) => {
    if (
      input.type === "mouseDown" ||
      input.type === "keyDown" ||
      input.type === "rawKeyDown" ||
      input.type === "gestureTap"
    )
      lastUserGesture = Date.now();
  });
  // F6 moves keyboard focus to the floating card and back (Escape there).
  wc.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || input.key !== "F6") return;
    if (!overlayVisible() || !surfaces) return;
    event.preventDefault();
    surfaces.overlay.webContents.focus();
    surfaces.overlay.webContents.send("kc:wa-overlay:focus");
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
    const win = surfaces?.win;
    Menu.buildFromTemplate(template).popup(win ? { window: win } : {});
  });
  wc.on("did-navigate", () => {
    pane = "loading";
    pushOverlay();
  });
  wc.on("render-process-gone", () => {
    pane = "loading";
    pushOverlay();
  });
}

function sendChrome(maximized: boolean): void {
  const s = surfaces;
  if (!s || s.chrome.webContents.isDestroyed()) return;
  s.chrome.webContents.send("kc:wa-chrome:maximized", maximized);
}

function openOrFocus(): Surfaces {
  const s = surfaces ?? createWindow();
  if (s.win.isMinimized()) s.win.restore();
  if (s.win.isVisible()) s.win.focus();
  return s;
}

// ── Polling WhatsApp's state while files wait ───────────────────────────────

/** True while a probe waits for its answer. Electron holds a script until
 *  the page finishes loading, so probes must never pile up. */
let probing = false;

async function probePane(): Promise<void> {
  const s = surfaces;
  if (!s || probing) return;
  const wc = s.whatsapp.webContents;
  if (wc.isDestroyed()) return;
  let next: WhatsAppPaneState = "loading";
  if (!wc.isLoadingMainFrame()) {
    probing = true;
    try {
      const value: unknown = await wc.executeJavaScriptInIsolatedWorld(
        PROBE_WORLD_ID,
        [{ code: PANE_STATE_EXPRESSION }],
      );
      if (isPaneState(value)) next = value;
    } catch {
      next = "loading";
    } finally {
      probing = false;
    }
  }
  if (surfaces !== s) return;
  if (next === pane) return;
  pane = next;
  if (status === "no-chat" && pane === "chat") status = "ready";
  pushOverlay();
}

function startPolling(): void {
  if (pollTimer) return;
  void probePane();
  pollTimer = setInterval(() => {
    if (!queue) {
      stopPolling();
      return;
    }
    void probePane();
  }, POLL_MS);
}

function stopPolling(): void {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

// ── Files ───────────────────────────────────────────────────────────────────

/** Renders app-generated HTML to an A5 PDF in a hidden window with scripts
 *  disabled, the same isolation as the print window. */
async function renderPdf(html: string): Promise<Buffer> {
  const pdfWindow = new BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      javascript: false,
    },
  });
  pdfWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  try {
    await pdfWindow.loadURL(
      `data:text/html;charset=utf-8,${encodeURIComponent(html)}`,
    );
    return await pdfWindow.webContents.printToPDF({
      pageSize: "A5",
      preferCSSPageSize: true,
      printBackground: false,
    });
  } finally {
    pdfWindow.destroy();
  }
}

/** One generator per allowlisted kind. */
const GENERATORS: Record<
  ShareDocument["kind"],
  (doc: ShareDocument) => Promise<Buffer>
> = {
  pdf: (doc) => renderPdf(doc.html),
};

async function writeShare(documents: ShareDocument[]): Promise<Queue> {
  const folder = await createShareFolder(root());
  try {
    const names = shareFileNames(documents);
    const files: Queue["files"] = [];
    for (const [index, doc] of documents.entries()) {
      const data = await GENERATORS[doc.kind](doc);
      if (data.byteLength === 0 || data.byteLength > SHARE_LIMITS.maxFileBytes)
        throw new Error("share_file_too_large");
      const name = names[index] ?? `Document ${index + 1}.pdf`;
      const path = join(folder, name);
      await writeFile(path, data, { mode: 0o600 });
      files.push({ name, path });
    }
    return { folder, files };
  } catch (error) {
    await removeShareFolder(root(), folder);
    throw error;
  }
}

function replaceQueue(next: Queue | null): void {
  const previous = queue;
  queue = next;
  status = "ready";
  if (previous) void removeShareFolder(root(), previous.folder);
}

function scheduleDelete(folder: string): void {
  const timer = setTimeout(() => {
    pendingDeletes.delete(folder);
    void removeShareFolder(root(), folder);
  }, ATTACHED_FILE_TTL_MS);
  pendingDeletes.set(folder, timer);
}

/** Deletes the waiting files and every attached share still kept for
 *  WhatsApp's upload. Small folders, so a synchronous delete is quick. */
function removeAllShareFiles(): void {
  const r = root();
  if (queue) removeShareFolderSync(r, queue.folder);
  queue = null;
  for (const [folder, timer] of pendingDeletes) {
    clearTimeout(timer);
    removeShareFolderSync(r, folder);
  }
  pendingDeletes.clear();
}

async function share(raw: unknown): Promise<{ queued: number }> {
  const documents = parseShareRequest(raw);
  if (!documents) throw new Error("invalid_share_request");
  const sequence = ++shareSequence;
  let next: Queue;
  try {
    next = await writeShare(documents);
  } catch {
    throw new Error("Could not prepare the PDF. Try again.");
  }
  // A newer share started while this one rendered: drop this one.
  if (sequence !== shareSequence) {
    void removeShareFolder(root(), next.folder);
    return { queued: 0 };
  }
  replaceQueue(next);
  openOrFocus();
  startPolling();
  pushOverlay();
  return { queued: next.files.length };
}

// ── Attaching ───────────────────────────────────────────────────────────────

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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

async function waitForPreview(dbg: Debugger, ms: number): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if ((await evaluate(dbg, PREVIEW_OPEN_EXPRESSION)) === true) return true;
    await wait(200);
  }
  return false;
}

/** Primary: a trusted drag-and-drop of the real files onto the chat. */
async function dropFiles(dbg: Debugger, paths: string[]): Promise<boolean> {
  const point = await evaluate(dbg, DROP_POINT_EXPRESSION);
  if (!isPoint(point)) return false;
  const data = { items: [], files: paths, dragOperationsMask: 1 };
  for (const type of ["dragEnter", "dragOver", "dragOver", "drop"]) {
    await dbg.sendCommand("Input.dispatchDragEvent", {
      type,
      x: point.x,
      y: point.y,
      data,
    });
    if (type === "dragOver") await wait(60);
  }
  return waitForPreview(dbg, 4_000);
}

async function click(dbg: Debugger, point: Point): Promise<void> {
  const base = { x: point.x, y: point.y, button: "left", clickCount: 1 };
  await dbg.sendCommand("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: point.x,
    y: point.y,
  });
  await dbg.sendCommand("Input.dispatchMouseEvent", {
    type: "mousePressed",
    ...base,
  });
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

/** Fallback: hand the files to WhatsApp's document input, opening the
 *  composer's attach menu first when the input is not mounted yet. */
async function setInputFiles(dbg: Debugger, paths: string[]): Promise<boolean> {
  let input = await evaluateObject(dbg, DOCUMENT_INPUT_EXPRESSION);
  let openedMenu = false;
  if (!input) {
    const point = await evaluate(dbg, ATTACH_BUTTON_POINT_EXPRESSION);
    if (!isPoint(point)) return false;
    await click(dbg, point);
    openedMenu = true;
    for (let i = 0; i < 10 && !input; i++) {
      await wait(100);
      input = await evaluateObject(dbg, DOCUMENT_INPUT_EXPRESSION);
    }
  }
  if (input) {
    await dbg.sendCommand("DOM.setFileInputFiles", {
      files: paths,
      objectId: input,
    });
    if (await waitForPreview(dbg, 4_000)) return true;
  }
  if (openedMenu) await pressEscape(dbg).catch(() => {});
  return false;
}

async function attach(): Promise<void> {
  const s = surfaces;
  const current = queue;
  if (!s || !current || attaching) return;
  attaching = true;
  status = "attaching";
  pushOverlay();
  const dbg = s.whatsapp.webContents.debugger;
  const ownsDebugger = !dbg.isAttached();
  let next: OverlayStatus = "failed";
  try {
    if (ownsDebugger) dbg.attach("1.3");
    const state = await evaluate(dbg, PANE_STATE_EXPRESSION);
    if (state !== "chat") {
      next = "no-chat";
    } else if ((await evaluate(dbg, PREVIEW_OPEN_EXPRESSION)) === true) {
      next = "preview-open";
    } else {
      const paths = current.files.map((file) => file.path);
      const attached =
        (await dropFiles(dbg, paths).catch(() => false)) ||
        (await setInputFiles(dbg, paths).catch(() => false));
      if (attached) {
        // WhatsApp now owns the files; keep them while it may upload.
        if (queue === current) {
          queue = null;
          scheduleDelete(current.folder);
        }
        next = "ready";
      }
    }
  } catch {
    next = "failed";
  } finally {
    if (ownsDebugger && dbg.isAttached()) {
      try {
        dbg.detach();
      } catch {
        // Already detached by a navigation.
      }
    }
    attaching = false;
  }
  status = next;
  pushOverlay();
  if (!queue) stopPolling();
  else void probePane();
}

// ── Switch account ──────────────────────────────────────────────────────────

async function switchAccount(): Promise<boolean> {
  const s = surfaces;
  if (!s) return false;
  const { response } = await dialog.showMessageBox(s.win, {
    type: "question",
    buttons: ["Switch account", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
    title: "Switch WhatsApp account",
    message: "Switch WhatsApp account?",
    detail:
      "This PC forgets the current WhatsApp account and shows a new QR code. To remove this PC from the phone too, open WhatsApp on the phone, then Linked devices.",
  });
  if (response !== 0 || surfaces !== s) return false;
  const wc = s.whatsapp.webContents;
  // Leave WhatsApp first so the page cannot write storage back mid-clear.
  await wc.loadURL("about:blank").catch(() => {});
  const ses = whatsAppSession();
  await ses.clearStorageData();
  await ses.clearCache();
  await ses.clearAuthCache();
  await ses.clearCodeCaches({}).catch(() => {});
  pane = "loading";
  pushOverlay();
  if (!wc.isDestroyed()) await wc.loadURL(WHATSAPP_URL).catch(() => {});
  return true;
}

// ── IPC ─────────────────────────────────────────────────────────────────────

function fromSurface(
  event: IpcMainInvokeEvent,
  pick: (s: Surfaces) => WebContentsView,
): Surfaces | null {
  const s = surfaces;
  const h = host;
  if (!s || !h || s.win.isDestroyed()) return null;
  if (event.sender !== pick(s).webContents) return null;
  const frame = event.senderFrame;
  if (!frame || frame !== event.sender.mainFrame || !h.isAppUrl(frame.url))
    return null;
  return s;
}

function registerIpc(h: WhatsAppHost): void {
  // Business-app renderer: queue app-generated documents.
  ipcMain.handle("kc:wa:share", (event, raw: unknown) => {
    if (!h.isTrustedAppSender(event)) throw new Error("invalid_share_request");
    return share(raw);
  });

  // Title bar.
  const chrome = (event: IpcMainInvokeEvent) =>
    fromSurface(event, (s) => s.chrome);
  ipcMain.handle("kc:wa-chrome:info", (event): ChromeInfo | null => {
    const s = chrome(event);
    if (!s) return null;
    const platform =
      process.platform === "darwin" || process.platform === "win32"
        ? process.platform
        : "linux";
    return { platform, maximized: s.win.isMaximized() };
  });
  ipcMain.handle("kc:wa-chrome:minimize", (event) => {
    chrome(event)?.win.minimize();
  });
  ipcMain.handle("kc:wa-chrome:toggle-maximize", (event) => {
    const s = chrome(event);
    if (!s) return false;
    if (s.win.isMaximized()) s.win.unmaximize();
    else s.win.maximize();
    return s.win.isMaximized();
  });
  ipcMain.handle("kc:wa-chrome:close", (event) => {
    chrome(event)?.win.close();
  });
  ipcMain.handle("kc:wa-chrome:reload", (event) => {
    const s = chrome(event);
    if (s) void s.whatsapp.webContents.loadURL(WHATSAPP_URL).catch(() => {});
  });
  ipcMain.handle("kc:wa-chrome:switch-account", (event) =>
    chrome(event) ? switchAccount() : false,
  );

  // Floating attach card.
  const overlay = (event: IpcMainInvokeEvent) =>
    fromSurface(event, (s) => s.overlay);
  ipcMain.handle("kc:wa-overlay:state", (event) =>
    overlay(event) ? overlayState() : null,
  );
  ipcMain.handle("kc:wa-overlay:attach", (event) =>
    overlay(event) ? attach() : undefined,
  );
  ipcMain.handle("kc:wa-overlay:dismiss", (event) => {
    if (!overlay(event)) return;
    replaceQueue(null);
    stopPolling();
    pushOverlay();
    surfaces?.whatsapp.webContents.focus();
  });
  ipcMain.handle("kc:wa-overlay:reveal", (event) => {
    if (!overlay(event)) return;
    const first = queue?.files[0];
    if (first) shell.showItemInFolder(first.path);
  });
  ipcMain.handle("kc:wa-overlay:height", (event, raw: unknown) => {
    if (!overlay(event)) return;
    const next = parseOverlayHeight(raw);
    if (next === null || next === overlayHeight) return;
    overlayHeight = next;
    layout();
  });
  ipcMain.handle("kc:wa-overlay:return-focus", (event) => {
    overlay(event)?.whatsapp.webContents.focus();
  });
}

// ── Lifecycle ───────────────────────────────────────────────────────────────

export function initWhatsApp(next: WhatsAppHost): void {
  host = next;
  registerIpc(next);
  // Nothing can be in use at startup (single-instance lock): sweep leftovers.
  void sweepShareRoot(root());
  app.on("will-quit", removeAllShareFiles);
}

/** Closes the WhatsApp window with the business-app window. */
export function closeWhatsApp(): void {
  const s = surfaces;
  if (s && !s.win.isDestroyed()) s.win.close();
}
