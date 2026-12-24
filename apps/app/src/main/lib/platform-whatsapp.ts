/**
 * Desktop WhatsApp bridge for the shell adapter (`platform.ts`). Split out
 * so boot never parses it: the signed-in shell's WhatsApp host is its
 * reader. Host detection stays in `platform.ts`; this module uses the
 * adapter's `desktopBridge`.
 */
import { desktopBridge } from "./platform";
import type {
  WhatsAppAccountResult,
  WhatsAppAccountSummary,
  WhatsAppCommand,
  WhatsAppFocusTarget,
  WhatsAppMenuAction,
  WhatsAppMenuCloseReason,
  WhatsAppMenuClosed,
  WhatsAppMenuEntry,
  WhatsAppMenuIconName,
  WhatsAppMenuModel,
  WhatsAppMenuRequest,
  WhatsAppPaneState,
  WhatsAppShareResult,
  WhatsAppState,
  WhatsAppTabBounds,
  WhatsAppTabPresentation,
} from "../../../electron/whatsapp/types";

// ── Desktop WhatsApp sharing (spec.md "Desktop: WhatsApp sharing") ──────────

/** The WhatsApp tab's geometry contract lives with the Electron host; pages
 *  import it from here so no shell detail leaks past this module. */
export type {
  WhatsAppAccountResult,
  WhatsAppAccountSummary,
  WhatsAppCommand,
  WhatsAppFocusTarget,
  WhatsAppMenuAction,
  WhatsAppMenuCloseReason,
  WhatsAppMenuClosed,
  WhatsAppMenuEntry,
  WhatsAppMenuIconName,
  WhatsAppMenuModel,
  WhatsAppMenuRequest,
  WhatsAppPaneState,
  WhatsAppShareResult,
  WhatsAppState,
  WhatsAppTabBounds,
  WhatsAppTabPresentation,
};

/** True when this shell can host the dedicated WhatsApp tab in its work pane.
 *  False on web and Android, so the tab never appears there. */
export function supportsWhatsAppTab(): boolean {
  return Boolean(
    desktopBridge()?.shareOnWhatsApp && desktopBridge()?.setWhatsAppTab,
  );
}

/** Places the tab over the measured work pane. Null closes a mounted tab.
 *  Null bounds hide its views while keeping the tab open. */
export async function setWhatsAppTab(
  presentation: WhatsAppTabPresentation,
): Promise<void> {
  await desktopBridge()?.setWhatsAppTab(presentation);
}

/** Moves keyboard focus into WhatsApp, or its attach card when it shows.
 *  Resolves false while WhatsApp is not on screen (still opening, hidden or
 *  on another tab). */
export async function focusWhatsAppTab(
  id: string,
  target: "whatsapp" | "card" = "whatsapp",
): Promise<boolean> {
  return (await desktopBridge()?.focusWhatsAppTab(id, target)) === true;
}

/** Discards the tab and all shares from the workspace being left. */
export async function resetWhatsAppWorkspace(): Promise<void> {
  await desktopBridge()?.resetWhatsAppWorkspace?.();
}

/** Notifies the tab strip where focus goes when it leaves WhatsApp's views. */
export function onWhatsAppFocusReturn(
  cb: (target: WhatsAppFocusTarget) => void,
): () => void {
  return desktopBridge()?.onWhatsAppFocusReturn?.(cb) ?? (() => {});
}

const WHATSAPP_LOGO_SOURCE =
  /^data:image\/(?:svg\+xml|png|x-icon|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

/** WhatsApp's own logo arrives from the host as an image data URL; anything
 *  else falls back to the generic WhatsApp icon. */
function withCheckedLogo(state: WhatsAppState): WhatsAppState {
  const logo: unknown = state.logo;
  return {
    ...state,
    logo:
      typeof logo === "string" && WHATSAPP_LOGO_SOURCE.test(logo) ? logo : null,
  };
}

/** The WhatsApp tab's accounts and status, or null where there is none. */
export async function getWhatsAppState(): Promise<WhatsAppState | null> {
  const state = await desktopBridge()?.getWhatsAppState?.();
  return state ? withCheckedLogo(state) : null;
}

export function onWhatsAppState(
  cb: (state: WhatsAppState) => void,
): () => void {
  return (
    desktopBridge()?.onWhatsAppState?.((state) => cb(withCheckedLogo(state))) ??
    (() => {})
  );
}

/** App shortcuts pressed while WhatsApp had keyboard focus. */
export function onWhatsAppCommand(
  cb: (command: WhatsAppCommand) => void,
): () => void {
  return desktopBridge()?.onWhatsAppCommand?.(cb) ?? (() => {});
}

/** Opens a menu on the transparent view above WhatsApp so the native WhatsApp
 *  view stays visible behind it. Resolves false when no WhatsApp tab can host
 *  it. */
export async function showWhatsAppMenu(
  request: WhatsAppMenuRequest,
): Promise<boolean> {
  return (await desktopBridge()?.showWhatsAppMenu?.(request)) === true;
}

/** Hides the overlay menu, if one is open. With a menu id, only that opening
 *  is hidden. */
export async function hideWhatsAppMenu(menuId?: string): Promise<void> {
  await desktopBridge()?.hideWhatsAppMenu?.(menuId);
}

/** A menu item picked on the overlay view. */
export function onWhatsAppMenuAction(
  cb: (action: WhatsAppMenuAction) => void,
): () => void {
  return desktopBridge()?.onWhatsAppMenuAction?.(cb) ?? (() => {});
}

/** The overlay menu closed without a pick (Escape, Tab, outside click, blur
 *  or the host hiding it). */
export function onWhatsAppMenuClosed(
  cb: (closed: WhatsAppMenuClosed) => void,
): () => void {
  return desktopBridge()?.onWhatsAppMenuClosed?.(cb) ?? (() => {});
}

const NO_WHATSAPP: WhatsAppAccountResult = { ok: false, error: "invalid" };

/** Account actions for the open WhatsApp tab. Each resolves with the
 *  host's answer; `busy` means an attach or sign-in clear is running. */
export const whatsAppAccounts = {
  reload: async (tabId: string): Promise<WhatsAppAccountResult> =>
    (await desktopBridge()?.reloadWhatsApp?.(tabId)) ?? NO_WHATSAPP,
  select: async (
    tabId: string,
    accountId: string,
  ): Promise<WhatsAppAccountResult> =>
    (await desktopBridge()?.selectWhatsAppAccount?.(tabId, accountId)) ??
    NO_WHATSAPP,
  add: async (tabId: string): Promise<WhatsAppAccountResult> =>
    (await desktopBridge()?.addWhatsAppAccount?.(tabId)) ?? NO_WHATSAPP,
  rename: async (
    tabId: string,
    accountId: string,
    label: string,
  ): Promise<WhatsAppAccountResult> =>
    (await desktopBridge()?.renameWhatsAppAccount?.(tabId, accountId, label)) ??
    NO_WHATSAPP,
  remove: async (
    tabId: string,
    accountId: string,
  ): Promise<WhatsAppAccountResult> =>
    (await desktopBridge()?.removeWhatsAppAccount?.(tabId, accountId)) ??
    NO_WHATSAPP,
  forget: async (
    tabId: string,
    accountId: string,
  ): Promise<WhatsAppAccountResult> =>
    (await desktopBridge()?.forgetWhatsAppAccount?.(tabId, accountId)) ??
    NO_WHATSAPP,
};
