/**
 * Preload for the floating "Attach PDF" card. Sandboxed; its own narrow
 * channel set (state, attach, dismiss, show file, card height, focus moves).
 * Never loaded into WhatsApp's own page.
 */
import { contextBridge, ipcRenderer } from "electron";
import type { OverlayState } from "./types";

const moveFocus = (target: "whatsapp" | "app"): Promise<void> =>
  ipcRenderer.invoke("kc:wa-overlay:move-focus", target);

const whatsappOverlay = {
  state: (): Promise<OverlayState | null> =>
    ipcRenderer.invoke("kc:wa-overlay:state"),
  attach: (revision: number): Promise<void> =>
    ipcRenderer.invoke("kc:wa-overlay:attach", revision),
  dismiss: (revision: number): Promise<void> =>
    ipcRenderer.invoke("kc:wa-overlay:dismiss", revision),
  reveal: (revision: number): Promise<void> =>
    ipcRenderer.invoke("kc:wa-overlay:reveal", revision),
  /** The padded surface's height, measured with state `seq`. */
  setHeight: (height: number, seq: number): Promise<void> =>
    ipcRenderer.invoke("kc:wa-overlay:height", height, seq),
  moveFocus,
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
