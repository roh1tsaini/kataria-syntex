/**
 * Everything this app knows about WhatsApp Web's page structure lives here.
 *
 * WhatsApp ships page changes without notice. When attaching stops working,
 * fix the selectors in this one file. The expressions are read-only probes:
 * they look at the page and return plain values, and never change it. They
 * run either in an isolated world (state polling) or through the DevTools
 * protocol's Runtime.evaluate (attach), never as an injected preload.
 *
 * Landmarks used (WhatsApp Web, 2026):
 * - `#side`: the chat list, present only when signed in.
 * - `#main`: the open conversation, present only when a chat is open.
 * - `#main footer`: the message composer and send button.
 * - attach button: the "+" or paper-clip icon in the composer.
 * - document input: the hidden `input[type=file]` that accepts any file
 *   (`accept="*"`), mounted when the attach menu opens.
 */

export type WhatsAppPageState = "loading" | "signed-out" | "no-chat" | "chat";

/** Returns a WhatsAppPageState string. */
export const PANE_STATE_EXPRESSION = `(() => {
  if (document.readyState === "loading") return "loading";
  if (document.querySelector("#main")) return "chat";
  if (document.querySelector("#side")) return "no-chat";
  const login = document.querySelector(
    'canvas[aria-label*="QR" i], [data-testid="qrcode"], [data-ref] canvas, [data-testid="link-device-phone-number-code-screen"]'
  );
  return login?.getClientRects().length ? "signed-out" : "loading";
})()`;

/** Match the header and a conversation identifier. Titles alone can match
 *  several chats. Unrecognized page structures stop the handoff. */
export const ACTIVE_CHAT_KEY_EXPRESSION = `(() => {
  const main = document.querySelector("#main");
  const header = main?.querySelector("header");
  const titleNode = header?.querySelector('span[title], [data-testid="conversation-info-header-chat-title"]');
  const title = (titleNode?.getAttribute("title") || titleNode?.textContent)?.trim();
  if (!main || !header || !title) return null;
  const list = main.querySelector('[role="log"], [data-testid="conversation-panel-messages"]');
  const selected = document.querySelector('#pane-side [aria-selected="true"], #side [aria-selected="true"]');
  const identifiers = [main, header, list, selected].map((el) => {
    const explicit = el?.getAttribute("data-chat-id") || el?.getAttribute("data-jid");
    if (explicit) return explicit;
    const id = el?.getAttribute("data-id");
    return id && /^[^_ @]+@[a-z0-9.-]+$/i.test(id) ? id : null;
  });
  // WhatsApp message data IDs can include the chat address. Using the
  // address lets new messages arrive and the scroll window move.
  const messages = (list || main).querySelectorAll('[data-id^="true_"], [data-id^="false_"]');
  const addresses = new Set();
  for (const message of messages) {
    const id = message.getAttribute("data-id");
    const address = /^(?:true|false)_([^_]+@[a-z0-9.-]+)_/i.exec(id || "")?.[1];
    if (address) addresses.add(address);
  }
  if (addresses.size > 1 || (!addresses.size && !identifiers.some(Boolean))) return null;
  return JSON.stringify([title, identifiers, [...addresses]]);
})()`;

/** Returns {x, y} at the centre of the open conversation, or null. CSS
 *  pixels relative to the page viewport, as Input.dispatchDragEvent needs. */
export const DROP_POINT_EXPRESSION = `(() => {
  const main = document.querySelector("#main");
  if (!main) return null;
  const r = main.getBoundingClientRect();
  if (r.width < 40 || r.height < 40) return null;
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
})()`;

/** Returns true while WhatsApp's attachment preview is open: a caption box
 *  outside the chat list and outside the normal composer, or the composer
 *  replaced by the preview. */
export const PREVIEW_OPEN_EXPRESSION = `(() => {
  const editors = Array.from(document.querySelectorAll('[contenteditable="true"]'));
  const caption = editors.some((el) => !el.closest("#side") && !el.closest("#main footer") && el.getClientRects().length > 0);
  if (caption) return true;
  const main = document.querySelector("#main");
  const footer = main && main.querySelector("footer");
  return Boolean(main && (!footer || footer.getClientRects().length === 0));
})()`;

/** Returns the document input element (DevTools object), or null. */
export const DOCUMENT_INPUT_EXPRESSION = `(() => {
  const inputs = Array.from(document.querySelectorAll('input[type="file"]'));
  return inputs.find((el) => el.getAttribute("accept") === "*") || null;
})()`;

/** Returns {x, y} at the centre of the composer's attach button, or null. */
export const ATTACH_BUTTON_POINT_EXPRESSION = `(() => {
  const icon = document.querySelector('#main footer [data-icon="plus"], #main footer [data-icon="plus-rounded"], #main footer [data-icon="attach-menu-plus"], #main footer [data-icon="clip"]');
  const button = icon && (icon.closest('button, [role="button"]') || icon);
  if (!button) return null;
  const r = button.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return null;
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
})()`;

export function isPaneState(value: unknown): value is WhatsAppPageState {
  return (
    value === "loading" ||
    value === "signed-out" ||
    value === "no-chat" ||
    value === "chat"
  );
}

export type Point = { x: number; y: number };

export function isPoint(value: unknown): value is Point {
  if (value === null || typeof value !== "object") return false;
  const { x, y } = value as Record<string, unknown>;
  return (
    typeof x === "number" &&
    typeof y === "number" &&
    Number.isFinite(x) &&
    Number.isFinite(y)
  );
}
