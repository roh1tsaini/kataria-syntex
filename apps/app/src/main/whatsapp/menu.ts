/**
 * The menu overlay of the desktop WhatsApp tab (whatsapp-menu.html): the
 * account menu, the "+" new work tab menu and the company list, drawn on a
 * transparent view above WhatsApp so the native WhatsApp view stays visible
 * behind them.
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

const LOGO_SOURCE =
  /^data:image\/(?:svg\+xml|png|x-icon|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

function logoNode(logo: string | null | undefined): Node {
  if (typeof logo === "string" && LOGO_SOURCE.test(logo)) {
    const img = el("img", {
      class: "wa-menu-logo",
      src: logo,
      alt: "",
      "aria-hidden": "true",
      draggable: "false",
    });
    return img;
  }
  const wrap = el("span", { class: "wa-menu-item-icon" });
  wrap.append(icon("whatsapp"));
  return wrap;
}

// ── Menu state ──────────────────────────────────────────────────────────────

let seq = 0;
let request: WhatsAppMenuRequest | null = null;
let menuEl: HTMLElement | null = null;
let searchInput: HTMLInputElement | null = null;
let noMatchEl: HTMLElement | null = null;
let items: ItemRecord[] = [];
let activeIndex = -1;
let closed = false;
let typeahead = "";
let typeaheadTimer = 0;
let tooltipEl: HTMLElement | null = null;

const itemId = (index: number) => `wa-menu-${seq}-${index}`;

function isEnabled(item: ItemRecord) {
  return !item.entry.disabled && !item.el.hidden;
}

function firstEnabled(): number {
  return items.findIndex(isEnabled);
}

function lastEnabled(): number {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item && isEnabled(item)) return i;
  }
  return -1;
}

function clearHighlight() {
  for (const item of items) item.el.removeAttribute("data-highlighted");
}

function setActive(index: number, highlight: boolean) {
  const item = items[index];
  if (!item || !isEnabled(item)) return;
  activeIndex = index;
  for (const record of items) {
    if (record.index === index && highlight)
      record.el.setAttribute("data-highlighted", "");
    else record.el.removeAttribute("data-highlighted");
  }
  const id = itemId(index);
  menuEl?.setAttribute("aria-activedescendant", id);
  searchInput?.setAttribute("aria-activedescendant", id);
  item.el.scrollIntoView({ block: "nearest" });
}

function moveActive(delta: number) {
  if (items.length === 0) return;
  const start = activeIndex >= 0 ? activeIndex : delta > 0 ? -1 : items.length;
  for (let step = 1; step <= items.length; step++) {
    const index =
      (((start + delta * step) % items.length) + items.length) % items.length;
    const item = items[index];
    if (item && isEnabled(item)) {
      setActive(index, true);
      return;
    }
  }
}

function activate(index: number) {
  if (closed) return;
  const item = items[index];
  if (!item || !isEnabled(item)) return;
  closed = true;
  hideTooltip();
  void bridge?.pick(seq, item.entry.id, item.entry.value).catch(() => {
    closed = false;
  });
}

function close(reason: WhatsAppMenuCloseReason) {
  if (closed) return;
  closed = true;
  hideTooltip();
  void bridge?.close(seq, reason).catch(() => {
    closed = false;
  });
}

function filterItems() {
  if (!searchInput) return;
  const query = searchInput.value.trim().toLowerCase();
  let visible = 0;
  for (const item of items) {
    const match = !query || item.entry.label.toLowerCase().includes(query);
    item.el.hidden = !match;
    if (match) visible++;
  }
  if (noMatchEl) noMatchEl.hidden = !query || visible > 0;
  activeIndex = -1;
  clearHighlight();
  const first = firstEnabled();
  if (first >= 0) setActive(first, false);
}

function onKeyDown(event: KeyboardEvent) {
  if (!menuEl || closed || event.defaultPrevented) return;
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const inSearch = event.target === searchInput;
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
      if (inSearch) return;
      event.preventDefault();
      setActive(firstEnabled(), true);
      return;
    case "End":
      if (inSearch) return;
      event.preventDefault();
      setActive(lastEnabled(), true);
      return;
    case "Enter":
      event.preventDefault();
      activate(activeIndex >= 0 ? activeIndex : firstEnabled());
      return;
    case " ":
      if (inSearch) return;
      event.preventDefault();
      activate(activeIndex >= 0 ? activeIndex : firstEnabled());
      return;
  }
  if (inSearch) return;
  if (event.key.length === 1) {
    event.preventDefault();
    typeahead += event.key.toLowerCase();
    window.clearTimeout(typeaheadTimer);
    typeaheadTimer = window.setTimeout(() => {
      typeahead = "";
    }, 500);
    const match = items.find(
      (item) =>
        isEnabled(item) && item.entry.label.toLowerCase().startsWith(typeahead),
    );
    if (match) setActive(match.index, true);
  }
}

// ── Waiting tag tooltip ─────────────────────────────────────────────────────

function hideTooltip() {
  tooltipEl?.remove();
  tooltipEl = null;
}

function showTooltip(tag: HTMLElement, label: string) {
  hideTooltip();
  if (!menuEl) return;
  const tip = el("div", { class: "ui-tooltip", "aria-hidden": "true" }, label);
  document.body.append(tip);
  const tagRect = tag.getBoundingClientRect();
  const tipRect = tip.getBoundingClientRect();
  const viewW = window.innerWidth;
  const viewH = window.innerHeight;
  const above = tagRect.top - tipRect.height - 6 >= 4;
  const centerX = Math.max(
    tipRect.width / 2 + 4,
    Math.min(viewW - tipRect.width / 2 - 4, tagRect.left + tagRect.width / 2),
  );
  tip.style.left = `${Math.round(centerX)}px`;
  tip.style.top = `${Math.round(above ? tagRect.top : tagRect.bottom)}px`;
  if (!above) tip.dataset.placement = "bottom";
  tooltipEl = tip;
}

// ── Rendering ───────────────────────────────────────────────────────────────

function buildItem(
  entry: MenuItemEntry,
  index: number,
  kind: WhatsAppMenuRequest["model"]["kind"],
  logo: string | null | undefined,
): HTMLElement {
  const role =
    entry.role ??
    (kind === "company"
      ? "option"
      : entry.checked !== undefined
        ? "menuitemradio"
        : "menuitem");
  const item = el("div", {
    class: `ui-menu-item wa-menu-item${entry.addRow ? " ui-menu-add-row" : ""}${kind === "company" ? " wa-menu-item-select" : ""}`,
    role,
    id: itemId(index),
    tabindex: "-1",
    "data-menu-item": "",
  });
  if (entry.disabled) {
    item.setAttribute("aria-disabled", "true");
    item.setAttribute("data-disabled", "");
  }
  if (entry.destructive) item.setAttribute("data-destructive", "");
  if (role === "menuitemradio")
    item.setAttribute("aria-checked", String(Boolean(entry.checked)));
  if (role === "option")
    item.setAttribute("aria-selected", String(Boolean(entry.checked)));
  if (role === "menuitemradio") {
    const check = el("span", { class: "wa-menu-check" });
    if (entry.checked) check.append(icon("check"));
    item.append(check);
  }
  if (entry.icon) {
    if (entry.icon === "whatsapp") {
      item.append(logoNode(logo));
    } else {
      const wrap = el("span", { class: "wa-menu-item-icon" });
      wrap.append(icon(entry.icon));
      item.append(wrap);
    }
  }
  item.append(el("span", { class: "wa-menu-item-label" }, entry.label));
  if (entry.waiting) {
    const tag = el("span", { class: "whatsapp-menu-waiting" });
    tag.append(icon("file"), "Waiting");
    if (entry.waitingLabel) {
      const label = entry.waitingLabel;
      tag.addEventListener("pointerenter", () => showTooltip(tag, label));
      tag.addEventListener("pointerleave", hideTooltip);
      tag.addEventListener("focus", () => showTooltip(tag, label));
      tag.addEventListener("blur", hideTooltip);
    }
    item.append(tag);
  }
  if (role === "option") {
    const check = el("span", { class: "wa-menu-check wa-menu-check-end" });
    if (entry.checked) check.append(icon("check"));
    item.append(check);
  }
  item.addEventListener("pointerenter", () => {
    if (!entry.disabled) setActive(index, true);
  });
  item.addEventListener("pointermove", () => {
    if (!entry.disabled) setActive(index, true);
  });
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
  hideTooltip();
  items = [];
  searchInput = null;
  noMatchEl = null;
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
    "data-slot": model.kind === "company" ? "select-content" : "menu-content",
    "data-kind": model.kind,
    ...(model.kind === "company" && model.searchable
      ? { "data-searchable": "" }
      : {}),
    role: model.kind === "company" ? "listbox" : "menu",
    "aria-label": model.ariaLabel,
    tabindex: "-1",
  });
  menu.style.setProperty("--available-width", `${availableWidth}px`);
  menu.style.setProperty("--available-height", `${availableHeight}px`);
  menu.style.setProperty("--anchor-width", `${request.anchor.width * zoom}px`);
  menu.style.setProperty("--transform-origin", "top left");
  menu.style.setProperty("--popup-viewport-inline-size", `${availableWidth}px`);

  if (model.kind === "company" && model.searchable) {
    const wrap = el("div", { class: "ui-select-search" });
    const input = el("input", {
      type: "search",
      class: "wa-menu-search-input",
      "aria-label": "Search options",
      placeholder: model.searchPlaceholder ?? "Search options",
      autocomplete: "off",
      spellcheck: "false",
    });
    input.addEventListener("input", filterItems);
    wrap.append(input);
    menu.append(wrap);
    searchInput = input;
  }

  const scroll =
    model.kind === "new-tab" ? menu : el("div", { class: "ui-popup-scroll" });
  if (scroll !== menu) menu.append(scroll);

  let index = 0;
  for (const entry of model.entries) {
    if (entry.type === "group-label") {
      scroll.append(
        el(
          "div",
          { class: "wa-menu-group-label", role: "presentation" },
          entry.label,
        ),
      );
      continue;
    }
    if (entry.type === "separator") {
      scroll.append(
        el("div", { class: "wa-menu-separator", role: "separator" }),
      );
      continue;
    }
    if (entry.type === "empty") {
      scroll.append(
        el("p", { class: "wa-menu-empty", role: "status" }, entry.label),
      );
      continue;
    }
    const itemIndex = index++;
    const item = buildItem(entry, itemIndex, model.kind, model.logo);
    scroll.append(item);
    items.push({ entry, el: item, index: itemIndex });
  }

  if (model.kind === "company" && model.searchable) {
    const noMatch = el(
      "p",
      { class: "wa-menu-empty", role: "status" },
      "No matching options.",
    );
    noMatch.hidden = true;
    scroll.append(noMatch);
    noMatchEl = noMatch;
  }

  mount.append(menu);
  menuEl = menu;

  const checked = items.findIndex(
    (item) => item.entry.checked && isEnabled(item),
  );
  const initial = checked >= 0 ? checked : firstEnabled();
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
