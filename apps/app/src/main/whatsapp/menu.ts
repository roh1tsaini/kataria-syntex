/**
 * The menu overlay of the desktop WhatsApp tab (whatsapp-menu.html): the "+"
 * new work tab menu, drawn on a transparent view above WhatsApp so the native
 * WhatsApp view stays visible behind it.
 *
 * Plain DOM, no React, so the menu opens fast. It talks only to its own narrow
 * preload bridge (electron/whatsapp/menu-preload.ts). Rules live in
 * design.md "WhatsApp tab"; values in menu.css.
 */
import type { WhatsAppMenuBridge } from "../../../electron/whatsapp/menu-preload";
import type {
  WhatsAppMenuCloseReason,
  WhatsAppMenuEntry,
  WhatsAppMenuIconName,
  WhatsAppMenuPlacement,
  WhatsAppMenuRender,
  WhatsAppMenuRequest,
} from "../../../electron/whatsapp/types";
import {
  APPEARANCE_KEYS,
  applyAppearance,
  parseBorderContrast,
  parseContrast,
  parseContrastColor,
  parseSkin,
  parseTextSize,
  parseThemePreference,
  resolveTheme,
} from "@/ui/lib/appearance";
import { MENU_ICONS } from "./menu-icons";
import "@/ui/fonts.css";
import "@/ui/globals.css";
import "./menu.css";

type MenuItemEntry = Extract<WhatsAppMenuEntry, { type: "item" }>;
type ItemRecord = { entry: MenuItemEntry; el: HTMLElement; index: number };
type SurfaceWindow = Window & { whatsappMenu?: WhatsAppMenuBridge };

const surfaceWindow = window as SurfaceWindow;
const bridge = surfaceWindow.whatsappMenu;
const root = document.documentElement;
const mount = document.getElementById("menu-root");

// ── Theme: follow the business app's saved mode, skin, text size, contrast
// and System changes ─────────────────────────────────────────────────────────

const THEME_KEYS = new Set<string>(Object.values(APPEARANCE_KEYS));

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

const systemDark = window.matchMedia("(prefers-color-scheme: dark)");

function syncAppearance() {
  const preference = parseThemePreference(readStorage(APPEARANCE_KEYS.theme));
  applyAppearance(root, {
    theme: resolveTheme(preference, systemDark.matches),
    skin: parseSkin(readStorage(APPEARANCE_KEYS.skin)),
    textSize: parseTextSize(readStorage(APPEARANCE_KEYS.textSize)),
    contrast: parseContrast(readStorage(APPEARANCE_KEYS.contrast)),
    borderContrast: parseBorderContrast(
      readStorage(APPEARANCE_KEYS.borderContrast),
    ),
    contrastColor: parseContrastColor(
      readStorage(APPEARANCE_KEYS.contrastColor),
    ),
  });
  // The view must stay see-through around the menu.
  root.style.backgroundColor = "transparent";
}

systemDark.addEventListener("change", () => {
  const mode = readStorage(APPEARANCE_KEYS.theme);
  if (mode === "light" || mode === "dark") return;
  syncAppearance();
});
window.addEventListener("storage", (event) => {
  if (event.key === null || THEME_KEYS.has(event.key)) syncAppearance();
});

// ── Small DOM helpers ───────────────────────────────────────────────────────

type Attrs = Record<string, string>;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs))
    node.setAttribute(name, value);
  node.append(...children);
  return node;
}

const SVG_NS = "http://www.w3.org/2000/svg";

function icon(name: WhatsAppMenuIconName): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const [tag, attrs] of MENU_ICONS[name]) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (key !== "key") node.setAttribute(key, value);
    }
    svg.append(node);
  }
  return svg;
}

// ── Menu state ──────────────────────────────────────────────────────────────

let seq = 0;
let request: WhatsAppMenuRequest | null = null;
let menuEl: HTMLElement | null = null;
let items: ItemRecord[] = [];
let activeIndex = -1;
let closed = false;
let typeahead = "";
let typeaheadTimer = 0;

const itemId = (index: number) => `wa-menu-${seq}-${index}`;

function firstIndex(): number {
  return items.length > 0 ? 0 : -1;
}

function lastIndex(): number {
  return items.length - 1;
}

function setActive(index: number, highlight: boolean) {
  const item = items[index];
  if (!item) return;
  activeIndex = index;
  for (const record of items) {
    if (record.index === index && highlight)
      record.el.setAttribute("data-highlighted", "");
    else record.el.removeAttribute("data-highlighted");
  }
  menuEl?.setAttribute("aria-activedescendant", itemId(index));
  item.el.scrollIntoView({ block: "nearest" });
}

function moveActive(delta: number) {
  if (items.length === 0) return;
  const start = activeIndex >= 0 ? activeIndex : delta > 0 ? -1 : items.length;
  const index =
    (((start + delta) % items.length) + items.length) % items.length;
  setActive(index, true);
}

function activate(index: number) {
  if (closed) return;
  const item = items[index];
  if (!item) return;
  closed = true;
  void bridge?.pick(seq, item.entry.id, item.entry.value).catch(() => {
    closed = false;
  });
}

function close(reason: WhatsAppMenuCloseReason) {
  if (closed) return;
  closed = true;
  void bridge?.close(seq, reason).catch(() => {
    closed = false;
  });
}

function onKeyDown(event: KeyboardEvent) {
  if (!menuEl || closed || event.defaultPrevented) return;
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  switch (event.key) {
    case "Escape":
      event.preventDefault();
      close("escape");
      return;
    case "Tab":
      event.preventDefault();
      close("tab");
      return;
    case "ArrowDown":
      event.preventDefault();
      moveActive(1);
      return;
    case "ArrowUp":
      event.preventDefault();
      moveActive(-1);
      return;
    case "Home":
      event.preventDefault();
      setActive(firstIndex(), true);
      return;
    case "End":
      event.preventDefault();
      setActive(lastIndex(), true);
      return;
    case "Enter":
    case " ":
      event.preventDefault();
      activate(activeIndex >= 0 ? activeIndex : firstIndex());
      return;
  }
  if (event.key.length === 1) {
    event.preventDefault();
    typeahead += event.key.toLowerCase();
    window.clearTimeout(typeaheadTimer);
    typeaheadTimer = window.setTimeout(() => {
      typeahead = "";
    }, 500);
    const match = items.find((item) =>
      item.entry.label.toLowerCase().startsWith(typeahead),
    );
    if (match) setActive(match.index, true);
  }
}

// ── Rendering ───────────────────────────────────────────────────────────────

function buildItem(entry: MenuItemEntry, index: number): HTMLElement {
  const item = el("div", {
    class: "ui-menu-item wa-menu-item",
    role: "menuitem",
    id: itemId(index),
    tabindex: "-1",
    "data-menu-item": "",
  });
  if (entry.icon) {
    const wrap = el("span", { class: "wa-menu-item-icon" });
    wrap.append(icon(entry.icon));
    item.append(wrap);
  }
  item.append(el("span", { class: "wa-menu-item-label" }, entry.label));
  item.addEventListener("pointerenter", () => setActive(index, true));
  item.addEventListener("pointermove", () => setActive(index, true));
  item.addEventListener("click", (event) => {
    event.preventDefault();
    activate(index);
  });
  return item;
}

function renderMenu(render: WhatsAppMenuRender) {
  if (!mount || !bridge) return;
  seq = render.seq;
  request = render.request;
  closed = false;
  activeIndex = -1;
  typeahead = "";
  items = [];
  mount.replaceChildren();

  const model = request.model;
  const zoom = render.zoom > 0 ? render.zoom : 1;
  const pad = request.collisionPadding ?? 12;
  const availableWidth = Math.max(
    0,
    Math.floor((request.viewport.width - 2 * pad) * zoom),
  );
  const availableHeight = Math.max(
    0,
    Math.floor((request.viewport.height - 2 * pad) * zoom),
  );
  const menu = el("div", {
    class: "ui-menu wa-menu",
    "data-slot": "menu-content",
    "data-kind": model.kind,
    role: "menu",
    "aria-label": model.ariaLabel,
    tabindex: "-1",
  });
  menu.style.setProperty("--available-width", `${availableWidth}px`);
  menu.style.setProperty("--available-height", `${availableHeight}px`);
  menu.style.setProperty("--anchor-width", `${request.anchor.width * zoom}px`);
  menu.style.setProperty("--transform-origin", "top left");
  menu.style.setProperty("--popup-viewport-inline-size", `${availableWidth}px`);

  let index = 0;
  for (const entry of model.entries) {
    if (entry.type === "group-label") {
      menu.append(
        el(
          "div",
          { class: "wa-menu-group-label", role: "presentation" },
          entry.label,
        ),
      );
      continue;
    }
    const itemIndex = index++;
    const item = buildItem(entry, itemIndex);
    menu.append(item);
    items.push({ entry, el: item, index: itemIndex });
  }

  mount.append(menu);
  menuEl = menu;

  const initial = firstIndex();
  if (initial >= 0) setActive(initial, false);

  const report = () => {
    if (seq !== render.seq || !menuEl) return;
    const rect = menuEl.getBoundingClientRect();
    menuEl.setAttribute("data-starting-style", "");
    void bridge
      ?.size(seq, Math.ceil(rect.width), Math.ceil(rect.height))
      .catch(() => {});
  };
  void document.fonts.ready.then(report, report);
}

function applyPlacement(placement: WhatsAppMenuPlacement) {
  if (placement.seq !== seq || !menuEl) return;
  const menu = menuEl;
  menu.style.width = `${placement.width}px`;
  menu.style.minWidth = "0";
  menu.style.maxWidth = `${placement.width}px`;
  menu.style.maxHeight = `${placement.height}px`;
  menu.style.setProperty("--available-width", `${placement.availableWidth}px`);
  menu.style.setProperty("--available-height", `${placement.height}px`);
  menu.style.setProperty("--transform-origin", placement.transformOrigin);
  menu.style.setProperty(
    "--popup-viewport-inline-size",
    `${placement.availableWidth}px`,
  );
  menu.dataset.side = placement.side;
  menu.dataset.align = placement.align;
  menu.focus({ preventScroll: true });
  requestAnimationFrame(() => {
    if (seq === placement.seq) menu.removeAttribute("data-starting-style");
  });
}

// ── Boot ────────────────────────────────────────────────────────────────────

syncAppearance();
if (bridge && mount) {
  bridge.onRender(renderMenu);
  bridge.onPlaced(applyPlacement);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("blur", () => {
    if (menuEl) close("blur");
  });
}
