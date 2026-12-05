/** Messages between the WhatsApp tab's app-owned surfaces (the business
 *  renderer's toolbar and the floating attach card) and the main process. */

/** Every IPC channel whatsapp/window.ts answers. The shell registers them at
 *  launch and forwards to the module, so a launch that never opens the tab
 *  never loads it. */
export const WHATSAPP_IPC_CHANNELS = [
  "kc:wa:share",
  "kc:wa:tab",
  "kc:wa:reset-workspace",
  "kc:wa:tab-focus",
  "kc:wa:state",
  "kc:wa:reload",
  "kc:wa:account:select",
  "kc:wa:account:add",
  "kc:wa:account:rename",
  "kc:wa:account:remove",
  "kc:wa:account:forget",
  "kc:wa-overlay:state",
  "kc:wa-overlay:attach",
  "kc:wa-overlay:dismiss",
  "kc:wa-overlay:reveal",
  "kc:wa-overlay:height",
  "kc:wa-overlay:move-focus",
] as const;

export type OverlayStatus =
  "ready" | "attaching" | "no-chat" | "preview-open" | "failed";

export type OverlayState = {
  /** Increases with every state sent, so a height report can be matched to
   *  the state it measured. */
  seq: number;
  /** Changes whenever the waiting files are replaced or discarded. */
  revision: number;
  /** File names waiting to be attached; empty hides the control. */
  files: string[];
  status: OverlayStatus;
  /** True when WhatsApp shows an open conversation. */
  chatOpen: boolean;
  /** Tallest padded surface, in CSS pixels, that fits above WhatsApp's
   *  composer in the current canvas. The card scrolls its file list to fit. */
  maxHeight: number;
};

/** The business renderer measures its WhatsApp canvas in viewport CSS
 *  pixels. */
export type WhatsAppTabBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

/** Null closes a mounted tab. Null bounds keep it open but out of view.
 *  `revision` only grows within one tab, so a late message never reshows a
 *  view a newer message hid. `radius` is the canvas's inner corner radius in
 *  CSS pixels. */
export type WhatsAppTabPresentation = {
  id: string;
  revision: number;
  bounds: WhatsAppTabBounds | null;
  radius: number;
} | null;

/** Renderer request: app-generated documents, never file paths. */
export type WhatsAppShareRequest = {
  documents: { kind: "pdf"; title: string; html: string }[];
};

export type WhatsAppShareResult = {
  /** Zero when a newer request or workspace reset cancelled this share. */
  queued: number;
};

export type WhatsAppAccountSummary = { id: string; label: string };

/** What the WhatsApp page shows for the active account. */
export type WhatsAppPaneState = "loading" | "signed-out" | "ready" | "failed";

/** Everything the React toolbar needs, pushed by main on every change. */
export type WhatsAppState = {
  accounts: WhatsAppAccountSummary[];
  activeAccountId: string;
  /** Accounts beyond this many cannot be added. */
  maxAccounts: number;
  /** Null while no WhatsApp tab is open. */
  paneState: WhatsAppPaneState | null;
  /** Alias for the current toolbar. */
  load: WhatsAppPaneState | null;
  /** Attaching, or clearing an account's sign-in: account changes, reload
   *  and removal wait for it. */
  busy: "attaching" | "clearing" | null;
  /** Files waiting for WhatsApp, and the account they were prepared for. */
  waiting: { accountId: string; count: number } | null;
  /** The floating attach card is on screen. */
  attachCard: boolean;
  /** WhatsApp's own logo as an image data URL (logo.ts), shown only as an
   *  image source; null until one has been fetched or read from the cache. */
  logo: string | null;
};

/** Where focus goes when it leaves WhatsApp's own views. */
export type WhatsAppFocusTarget = "toolbar" | "tab" | "notifications";

/** App shortcuts pressed while WhatsApp had focus. */
export type WhatsAppCommand = "search" | "settings" | "sidebar";

/** Result of an account action from the toolbar. */
export type WhatsAppAccountResult =
  | { ok: true }
  | {
      ok: false;
      error: "busy" | "limit" | "invalid" | "not_found" | "failed";
    };
