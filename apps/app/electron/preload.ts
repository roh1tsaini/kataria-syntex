/**
 * Electron preload: the ONLY bridge between renderer and main.
 *
 * Sandboxed (no Node), exposes via contextBridge:
 * - printPdf / savePdf / shareOnWhatsApp: app-generated PDFs only
 * - setWhatsAppTab / focusWhatsAppTab / WhatsApp account and state calls:
 *   host WhatsApp in the work pane
 * - showWhatsAppMenu / hideWhatsAppMenu / menu action and close events: draw
 *   the "+" new work tab menu on the overlay view above WhatsApp
 * - setToken: stores or clears the session token in the OS keychain. Main
 *   attaches the bearer itself in kc:api, so the token is never readable
 *   from renderer script
 * - api: same-shape fetch that runs in the main process (no CORS)
 * - setThemeBackground: reports the resolved theme background, card and
 *   preference
 * - window controls for the custom title bar (minimize / toggle-maximize /
 *   close / maximized state) + host platform
 * - print station: this PC's switch and name, and the jobs other devices send,
 *   whose PDFs the page makes
 * - update bridge: check / status events / quit-and-install
 * Nothing else crosses the boundary.
 */
import { contextBridge, ipcRenderer } from "electron";
import type { PdfRequest } from "./pdf-file";
import type {
  PrintFailure,
  StationJob,
} from "@kataria-syntex/shared/printing-core";
import type { DesktopStartupSettings } from "./startup";
import type { MadePdf, StationStatus } from "./station/station";
import type { AppIdle, UpdateRestartResult, UpdateStatus } from "./updater";
import type {
  WhatsAppAccountResult,
  WhatsAppCommand,
  WhatsAppFocusTarget,
  WhatsAppMenuAction,
  WhatsAppMenuClosed,
  WhatsAppMenuRequest,
  WhatsAppShareRequest,
  WhatsAppShareResult,
  WhatsAppState,
  WhatsAppTabPresentation,
} from "./whatsapp/types";

type DesktopApiInit = {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
};

type DesktopApiResponse = {
  status: number;
  body: unknown;
  headers: Record<string, string>;
};

const desktop = {
  /** Settles when the system print dialog closes. */
  printPdf: (file: PdfRequest): Promise<void> =>
    ipcRenderer.invoke("kc:print", file),
  /** Opens the Save dialog in main; false when the person closes it. */
  savePdf: (file: PdfRequest): Promise<boolean> =>
    ipcRenderer.invoke("kc:pdf:save", file),
  /** Queues PDFs for the WhatsApp tab. The renderer never passes paths. */
  shareOnWhatsApp: (
    request: WhatsAppShareRequest,
  ): Promise<WhatsAppShareResult> => ipcRenderer.invoke("kc:wa:share", request),
  setWhatsAppTab: (presentation: WhatsAppTabPresentation): Promise<void> =>
    ipcRenderer.invoke("kc:wa:tab", presentation),
  /** WhatsApp as it looks now, as a JPEG; null while it is not on screen. */
  captureWhatsApp: (id: string): Promise<Uint8Array<ArrayBuffer> | null> =>
    ipcRenderer.invoke("kc:wa:still", id),
  /** Moves keyboard focus into WhatsApp or its attach card; false while
   *  WhatsApp is not on screen. */
  focusWhatsAppTab: (
    id: string,
    target: "whatsapp" | "card" = "whatsapp",
  ): Promise<boolean> => ipcRenderer.invoke("kc:wa:tab-focus", id, target),
  resetWhatsAppWorkspace: (): Promise<void> =>
    ipcRenderer.invoke("kc:wa:reset-workspace"),
  onWhatsAppFocusReturn: (
    cb: (target: WhatsAppFocusTarget) => void,
  ): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      target: WhatsAppFocusTarget,
    ) => cb(target);
    ipcRenderer.on("kc:wa:tab-focus-return", listener);
    return () => {
      ipcRenderer.removeListener("kc:wa:tab-focus-return", listener);
    };
  },
  /** Opens a menu on the transparent view above WhatsApp; false when no
   *  WhatsApp tab can host it. */
  showWhatsAppMenu: (request: WhatsAppMenuRequest): Promise<boolean> =>
    ipcRenderer.invoke("kc:wa-menu:show", request),
  hideWhatsAppMenu: (menuId?: string): Promise<void> =>
    ipcRenderer.invoke("kc:wa-menu:hide", menuId),
  onWhatsAppMenuAction: (
    cb: (action: WhatsAppMenuAction) => void,
  ): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      action: WhatsAppMenuAction,
    ) => cb(action);
    ipcRenderer.on("kc:wa-menu:action", listener);
    return () => {
      ipcRenderer.removeListener("kc:wa-menu:action", listener);
    };
  },
  onWhatsAppMenuClosed: (
    cb: (closed: WhatsAppMenuClosed) => void,
  ): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      closed: WhatsAppMenuClosed,
    ) => cb(closed);
    ipcRenderer.on("kc:wa-menu:closed", listener);
    return () => {
      ipcRenderer.removeListener("kc:wa-menu:closed", listener);
    };
  },
  getWhatsAppState: (): Promise<WhatsAppState | null> =>
    ipcRenderer.invoke("kc:wa:state"),
  onWhatsAppState: (cb: (state: WhatsAppState) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, s: WhatsAppState) =>
      cb(s);
    ipcRenderer.on("kc:wa:state", listener);
    return () => {
      ipcRenderer.removeListener("kc:wa:state", listener);
    };
  },
  /** Search and settings shortcuts from either view; sidebar from the card. */
  onWhatsAppCommand: (cb: (command: WhatsAppCommand) => void): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      command: WhatsAppCommand,
    ) => cb(command);
    ipcRenderer.on("kc:wa:command", listener);
    return () => {
      ipcRenderer.removeListener("kc:wa:command", listener);
    };
  },
  reloadWhatsApp: (tabId: string): Promise<WhatsAppAccountResult> =>
    ipcRenderer.invoke("kc:wa:reload", tabId),
  selectWhatsAppAccount: (
    tabId: string,
    accountId: string,
  ): Promise<WhatsAppAccountResult> =>
    ipcRenderer.invoke("kc:wa:account:select", tabId, accountId),
  addWhatsAppAccount: (
    tabId: string,
    label: string,
  ): Promise<WhatsAppAccountResult> =>
    ipcRenderer.invoke("kc:wa:account:add", tabId, label),
  renameWhatsAppAccount: (
    tabId: string,
    accountId: string,
    label: string,
  ): Promise<WhatsAppAccountResult> =>
    ipcRenderer.invoke("kc:wa:account:rename", tabId, accountId, label),
  removeWhatsAppAccount: (
    tabId: string,
    accountId: string,
  ): Promise<WhatsAppAccountResult> =>
    ipcRenderer.invoke("kc:wa:account:remove", tabId, accountId),
  forgetWhatsAppAccount: (
    tabId: string,
    accountId: string,
  ): Promise<WhatsAppAccountResult> =>
    ipcRenderer.invoke("kc:wa:account:forget", tabId, accountId),
  setToken: (token: string | null): Promise<void> =>
    ipcRenderer.invoke("kc:set-token", token),
  api: (path: string, init?: DesktopApiInit): Promise<DesktopApiResponse> =>
    ipcRenderer.invoke("kc:api", { path, ...(init ?? {}) }),
  platform: process.platform as "darwin" | "win32" | "linux",
  minimizeWindow: (): Promise<void> => ipcRenderer.invoke("kc:win:minimize"),
  toggleMaximizeWindow: (): Promise<boolean> =>
    ipcRenderer.invoke("kc:win:toggle-maximize"),
  closeWindow: (): Promise<void> => ipcRenderer.invoke("kc:win:close"),
  isMaximizedWindow: (): Promise<boolean> =>
    ipcRenderer.invoke("kc:win:is-maximized"),
  getStartupSettings: (): Promise<DesktopStartupSettings> =>
    ipcRenderer.invoke("kc:startup:get"),
  setStartupOpenAtLogin: (
    openAtLogin: boolean,
  ): Promise<DesktopStartupSettings> =>
    ipcRenderer.invoke("kc:startup:set", openAtLogin),
  getStation: (): Promise<StationStatus> =>
    ipcRenderer.invoke("kc:station:get"),
  setStation: (
    change: Partial<Pick<StationStatus, "on" | "name">>,
  ): Promise<StationStatus> => ipcRenderer.invoke("kc:station:set", change),
  onStationJob: (cb: (job: StationJob) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, job: StationJob) =>
      cb(job);
    ipcRenderer.on("kc:station:job", listener);
    return () => {
      ipcRenderer.removeListener("kc:station:job", listener);
    };
  },
  stationJobMade: (
    id: string,
    answer: MadePdf | { failure: PrintFailure },
  ): Promise<void> => ipcRenderer.invoke("kc:station:made", id, answer),
  onMaximizedChange: (cb: (maximized: boolean) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, maximized: boolean) =>
      cb(maximized);
    ipcRenderer.on("kc:win:maximized", listener);
    return () => {
      ipcRenderer.removeListener("kc:win:maximized", listener);
    };
  },
  // Update system (see electron/updater.ts): manual check, push status,
  // quit-and-install (Windows/Linux).
  checkForUpdate: (): Promise<UpdateStatus> =>
    ipcRenderer.invoke("kc:update:check"),
  onUpdateStatus: (cb: (status: UpdateStatus) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, s: UpdateStatus) =>
      cb(s);
    ipcRenderer.on("kc:update:status", listener);
    return () => {
      ipcRenderer.removeListener("kc:update:status", listener);
    };
  },
  restartToUpdate: (quiet: boolean): Promise<UpdateRestartResult> =>
    ipcRenderer.invoke("kc:update:restart", quiet),
  /** Whether anyone is at the app, and whether it is mid-job. */
  appIdle: (): Promise<AppIdle> => ipcRenderer.invoke("kc:idle"),
  /** /releases/* URLs only (main-validated): the macOS dmg download flow. */
  openReleaseUrl: (url: string): Promise<void> =>
    ipcRenderer.invoke("kc:open-external", url),
  /** Reports the resolved theme background, card and preference so the next
   *  launch paints in the user's theme and prefers-color-scheme follows the
   *  app's mode. */
  setThemeBackground: (
    background: string,
    card?: string,
    preference?: "light" | "dark" | "system",
  ): Promise<void> =>
    ipcRenderer.invoke("kc:theme", background, card, preference),
};

export type DesktopBridge = typeof desktop;

contextBridge.exposeInMainWorld("desktop", desktop);
