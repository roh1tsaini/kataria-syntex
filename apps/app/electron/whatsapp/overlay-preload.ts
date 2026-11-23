/**
 * Preload for the floating "Attach PDF" card. Sandboxed; its own narrow
 * channel set (state, attach, dismiss, show file, card height, focus return).
 * Never loaded into WhatsApp's own page.
 */
import { contextBridge, ipcRenderer } from "electron";
import type { OverlayState } from "./types";

const whatsappOverlay = {
  state: (): Promise<OverlayState | null> =>
    ipcRenderer.invoke("kc:wa-overlay:state"),
  attach: (): Promise<void> => ipcRenderer.invoke("kc:wa-overlay:attach"),
  dismiss: (): Promise<void> => ipcRenderer.invoke("kc:wa-overlay:dismiss"),
  reveal: (): Promise<void> => ipcRenderer.invoke("kc:wa-overlay:reveal"),
  setHeight: (height: number): Promise<void> =>
    ipcRenderer.invoke("kc:wa-overlay:height", height),
  returnFocus: (): Promise<void> =>
    ipcRenderer.invoke("kc:wa-overlay:return-focus"),
  onState: (cb: (state: OverlayState) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, s: OverlayState) =>
      cb(s);
    ipcRenderer.on("kc:wa-overlay:state", listener);
    return () => {
      ipcRenderer.removeListener("kc:wa-overlay:state", listener);
    };
  },
  onFocusRequest: (cb: () => void): (() => void) => {
    const listener = () => cb();
    ipcRenderer.on("kc:wa-overlay:focus", listener);
    return () => {
      ipcRenderer.removeListener("kc:wa-overlay:focus", listener);
    };
  },
};

export type WhatsAppOverlayBridge = typeof whatsappOverlay;

contextBridge.exposeInMainWorld("whatsappOverlay", whatsappOverlay);
