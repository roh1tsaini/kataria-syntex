/**
 * Preload for the WhatsApp tab's menu overlay (whatsapp-menu.html). Sandboxed;
 * its own narrow channel set (render, placed, size, pick, close). Never loaded
 * into WhatsApp's own page.
 */
import { contextBridge, ipcRenderer } from "electron";
import type {
  WhatsAppMenuCloseReason,
  WhatsAppMenuPlacement,
  WhatsAppMenuRender,
} from "./types";

const whatsappMenu = {
  onRender: (cb: (render: WhatsAppMenuRender) => void): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      render: WhatsAppMenuRender,
    ) => cb(render);
    ipcRenderer.on("kc:wa-menu:render", listener);
    return () => {
      ipcRenderer.removeListener("kc:wa-menu:render", listener);
    };
  },
  onPlaced: (cb: (placement: WhatsAppMenuPlacement) => void): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      placement: WhatsAppMenuPlacement,
    ) => cb(placement);
    ipcRenderer.on("kc:wa-menu:placed", listener);
    return () => {
      ipcRenderer.removeListener("kc:wa-menu:placed", listener);
    };
  },
  size: (seq: number, width: number, height: number): Promise<void> =>
    ipcRenderer.invoke("kc:wa-menu:size", seq, width, height),
  pick: (seq: number, id: string, value?: string): Promise<void> =>
    ipcRenderer.invoke("kc:wa-menu:pick", seq, id, value),
  close: (seq: number, reason: WhatsAppMenuCloseReason): Promise<void> =>
    ipcRenderer.invoke("kc:wa-menu:close", seq, reason),
};

export type WhatsAppMenuBridge = typeof whatsappMenu;

contextBridge.exposeInMainWorld("whatsappMenu", whatsappMenu);
