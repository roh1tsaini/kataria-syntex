/**
 * Everything this app knows about WhatsApp Web's page structure lives here.
 *
 * WhatsApp ships page changes without notice. When attaching stops working,
 * fix the selectors in this one file. The expressions are read-only probes:
 * they look at the page and return plain values, and never change it. They
 * run either in an isolated world (state polling) or through the DevTools
 * protocol's Runtime.evaluate (attach), never as an injected preload.
 *
 * Landmarks used (WhatsApp Web, November 2026):
 * - `#side`: the chat list, present only when signed in.
 * - `#main`: the open conversation, present only when a chat is open.
 * - `#main footer`: the message composer and send button.
 * - attach button: the composer button whose icon is named like
 *   `ic-attach-file` (an SVG `<title>`), labelled "Attach".
 * - Document item: the attach menu's `[role="menuitem"]` whose icon is named
 *   like `ic-description-filled`, labelled "Document". Clicking it creates
 *   the document input and opens the file picker, which main intercepts.
 * - document input: `input[type=file]` that accepts any file (`accept="*"`).
 *
 * Each finder tries icon names first (they do not change with the staff
 * member's WhatsApp language), then older `data-icon` names, then English
 * labels. Main also checks that the picked input accepts a PDF before
 * handing over files, so a wrong menu item fails safely.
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

/** The chat title plus any conversation identifiers WhatsApp exposes. Titles
 *  alone can match several chats, so main adds the identity of the
 *  conversation's own page elements (`CHAT_ELEMENT_EXPRESSIONS`), which
 *  WhatsApp rebuilds when staff open another chat. */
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
  if (addresses.size > 1) return null;
  return JSON.stringify([title, identifiers, [...addresses]]);
})()`;

/** Elements that belong to the open conversation (DevTools objects). Main
 *  reads their node identities; a different chat means different nodes. */
export const CHAT_ELEMENT_EXPRESSIONS = [
  `document.querySelector("#main")`,
  `document.querySelector("#main header")`,
];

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

/** Shared by the finders below: the first visible clickable among
 *  `candidates` (a CSS selector) that matches an icon name, a legacy
 *  `data-icon` or a label, in that order, as {x, y} or null. */
const findPoint = (
  candidates: string,
  iconName: RegExp,
  legacyIcons: string[],
  label: RegExp,
  fallbackToFirst: boolean,
) => `(() => {
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? r : null;
  };
  const items = Array.from(document.querySelectorAll(${JSON.stringify(candidates)})).filter(visible);
  const iconName = ${iconName.toString()};
  const legacy = ${JSON.stringify(legacyIcons)};
  const label = ${label.toString()};
  const named = (el) => Array.from(el.querySelectorAll("svg title")).some((t) => iconName.test(t.textContent || ""));
  const old = (el) => Array.from(el.querySelectorAll("[data-icon]")).some((i) => legacy.includes(i.getAttribute("data-icon")));
  const labelled = (el) => label.test(el.getAttribute("aria-label") || el.getAttribute("title") || el.textContent || "");
  const match = items.find(named) || items.find(old) || items.find(labelled) || (${fallbackToFirst} ? items[0] : null);
  const r = match && visible(match);
  return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null;
})()`;

/** Returns {x, y} at the centre of the composer's attach button, or null. */
export const ATTACH_BUTTON_POINT_EXPRESSION = findPoint(
  '#main footer button, #main footer [role="button"]',
  /attach|clip/i,
  ["plus", "plus-rounded", "attach-menu-plus", "clip"],
  /^attach/i,
  false,
);

/** Returns {x, y} at the centre of the attach menu's Document item, or null.
 *  Falls back to the first item (Document today); main rejects an input
 *  that cannot take a PDF. */
export const DOCUMENT_ITEM_POINT_EXPRESSION = findPoint(
  '[role="menu"] [role="menuitem"], [role="menu"] li, [role="application"] li',
  /description|document/i,
  ["document", "document-refreshed", "attach-document"],
  /^document/i,
  true,
);

/** True when a file input's `accept` value allows a PDF. `null` means the
 *  input verifiably carries no `accept` attribute, which allows any file;
 *  `undefined` means the attribute could not be read at all, which fails
 *  closed so PDFs are never handed to an unverified input. */
export function acceptsPdf(accept: string | null | undefined): boolean {
  if (accept === undefined) return false;
  if (accept === null) return true;
  const types = accept
    .split(",")
    .map((type) => type.trim().toLowerCase())
    .filter(Boolean);
  return (
    types.length === 0 ||
    types.some((type) =>
      ["*", "*/*", "application/*", "application/pdf", ".pdf"].includes(type),
    )
  );
}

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
