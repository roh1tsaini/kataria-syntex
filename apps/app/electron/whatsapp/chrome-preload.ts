/**
 * Preload for the WhatsApp window's app-owned title bar. Sandboxed; exposes
 * only window controls, reload and Switch account. Never loaded into
 * WhatsApp's own page.
 */
import { contextBridge, ipcRenderer } from "electron";
import type { ChromeInfo } from "./types";

const whatsappChrome = {
  info: (): Promise<ChromeInfo | null> =>
    ipcRenderer.invoke("kc:wa-chrome:info"),
  minimize: (): Promise<void> => ipcRenderer.invoke("kc:wa-chrome:minimize"),
  toggleMaximize: (): Promise<boolean> =>
    ipcRenderer.invoke("kc:wa-chrome:toggle-maximize"),
  close: (): Promise<void> => ipcRenderer.invoke("kc:wa-chrome:close"),
  reload: (): Promise<void> => ipcRenderer.invoke("kc:wa-chrome:reload"),
  switchAccount: (): Promise<boolean> =>
    ipcRenderer.invoke("kc:wa-chrome:switch-account"),
  onMaximizedChange: (cb: (maximized: boolean) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, value: unknown) =>
      cb(value === true);
    ipcRenderer.on("kc:wa-chrome:maximized", listener);
    return () => {
      ipcRenderer.removeListener("kc:wa-chrome:maximized", listener);
    };
  },
};

export type WhatsAppChromeBridge = typeof whatsappChrome;

contextBridge.exposeInMainWorld("whatsappChrome", whatsappChrome);
