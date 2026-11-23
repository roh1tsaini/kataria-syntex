/** Messages between the WhatsApp window's app-owned surfaces (title bar and
 *  floating attach control) and the main process. */

export type OverlayStatus =
  "ready" | "attaching" | "no-chat" | "preview-open" | "failed";

export type OverlayState = {
  /** File names waiting to be attached; empty hides the control. */
  files: string[];
  status: OverlayStatus;
  /** True when WhatsApp shows an open conversation. */
  chatOpen: boolean;
};

export type ChromeInfo = {
  platform: "darwin" | "win32" | "linux";
  maximized: boolean;
};

/** Renderer request: app-generated documents, never file paths. */
export type WhatsAppShareRequest = {
  documents: { kind: "pdf"; title: string; html: string }[];
};
