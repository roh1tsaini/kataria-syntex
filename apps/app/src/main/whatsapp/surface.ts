/**
 * App-owned surfaces of the desktop WhatsApp window (whatsapp.html):
 * - `#chrome`: the title bar (window controls, Reload, Switch account)
 * - `#overlay`: the floating card that attaches waiting files to the open chat
 *
 * Plain DOM, no React, so the window opens fast. Each surface talks only to
 * its own narrow preload bridge (electron/whatsapp/*-preload.ts). Rules live
 * in spec.md "Desktop: WhatsApp sharing"; values in design.md "WhatsApp
 * window".
 */
import type { WhatsAppChromeBridge } from "../../../electron/whatsapp/chrome-preload";
import type { WhatsAppOverlayBridge } from "../../../electron/whatsapp/overlay-preload";
import type { OverlayState } from "../../../electron/whatsapp/types";
import { attachLabel, overlayMessage } from "./overlay-copy";
import "@/ui/globals.css";
import "./surface.css";

type SurfaceWindow = Window & {
  whatsappChrome?: WhatsAppChromeBridge;
  whatsappOverlay?: WhatsAppOverlayBridge;
};

const surfaceWindow = window as SurfaceWindow;
const root = document.documentElement;
const mount = document.getElementById("surface");

// ── Theme: follow the business app's saved mode, skin and System changes ───

const THEME_KEYS = new Set([
  "kataria-theme",
  "kataria-skin.v1",
  "kataria-text-size.v1",
]);

function savedMode(): string | null {
  try {
    return localStorage.getItem("kataria-theme");
  } catch {
    return null;
  }
}

const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
systemDark.addEventListener("change", () => {
  const mode = savedMode();
  if (mode === "light" || mode === "dark") return;
  root.classList.toggle("dark", systemDark.matches);
  root.style.colorScheme = systemDark.matches ? "dark" : "light";
});
// Appearance changed in the business app (same origin): theme-init.js
// re-applies everything on a fresh load; both surfaces re-read their state.
window.addEventListener("storage", (event) => {
  if (event.key === null || THEME_KEYS.has(event.key)) location.reload();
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

/** 16px line glyph; `paths` are SVG path data strings. */
function glyph(paths: string[], strokeWidth = "1.75"): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", strokeWidth);
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

const GLYPHS = {
  reload: ["M13 8a5 5 0 1 1-1.5-3.6", "M13 2.5V5h-2.5"],
  minimize: ["M3 8.5h10"],
  maximize: ["M3.5 3.5h9v9h-9z"],
  restore: ["M5.5 2.5h8v8", "M2.5 5.5h8v8h-8z"],
  close: ["M3.5 3.5l9 9", "M12.5 3.5l-9 9"],
  file: [
    "M9 1.5H4.5a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V5Z",
    "M9 1.5V5h3.5",
  ],
  dismiss: ["M4.5 4.5l7 7", "M11.5 4.5l-7 7"],
};

function iconButton(
  label: string,
  paths: string[],
  className: string,
  onClick: () => void,
): HTMLButtonElement {
  const button = el("button", {
    type: "button",
    class: className,
    "aria-label": label,
    title: label,
  });
  button.append(glyph(paths, className.includes("caption") ? "1" : "1.75"));
  button.addEventListener("click", onClick);
  return button;
}

// ── Title bar ───────────────────────────────────────────────────────────────

async function mountChrome(bridge: WhatsAppChromeBridge, host: HTMLElement) {
  const bar = el("header", { class: "wa-chrome" });
  const title = el("span", { class: "wa-chrome-title" }, "WhatsApp");
  const actions = el("div", { class: "wa-chrome-actions" });
  const switchButton = el(
    "button",
    { type: "button", class: "wa-chrome-text-button" },
    "Switch account",
  );
  let switching = false;
  switchButton.addEventListener("click", () => {
    if (switching) return;
    switching = true;
    switchButton.setAttribute("aria-busy", "true");
    void bridge
      .switchAccount()
      .catch(() => false)
      .finally(() => {
        switching = false;
        switchButton.removeAttribute("aria-busy");
      });
  });
  actions.append(
    switchButton,
    iconButton(
      "Reload WhatsApp",
      GLYPHS.reload,
      "wa-chrome-icon-button",
      () => {
        void bridge.reload().catch(() => {});
      },
    ),
  );
  bar.append(title, actions);
  host.append(bar);

  const info = await bridge.info().catch(() => null);
  if (!info) return;
  root.dataset.platform = info.platform;
  if (info.platform === "darwin") return; // Native traffic lights.

  const controls = el("div", { class: "wa-chrome-captions" });
  const maximize = iconButton("Maximize", GLYPHS.maximize, "wa-caption", () => {
    void bridge.toggleMaximize().then(setMaximized, () => {});
  });
  const setMaximized = (value: boolean) => {
    const label = value ? "Restore" : "Maximize";
    maximize.setAttribute("aria-label", label);
    maximize.title = label;
    maximize.replaceChildren(
      glyph(value ? GLYPHS.restore : GLYPHS.maximize, "1"),
    );
  };
  setMaximized(info.maximized);
  bridge.onMaximizedChange(setMaximized);
  controls.append(
    iconButton("Minimize", GLYPHS.minimize, "wa-caption", () => {
      void bridge.minimize().catch(() => {});
    }),
    maximize,
    iconButton("Close", GLYPHS.close, "wa-caption wa-caption-close", () => {
      void bridge.close().catch(() => {});
    }),
  );
  bar.append(controls);
}

// ── Floating attach card ────────────────────────────────────────────────────

function mountOverlay(bridge: WhatsAppOverlayBridge, host: HTMLElement) {
  root.style.backgroundColor = "transparent";
  const card = el("section", {
    class: "wa-card",
    "aria-label": "Files to attach",
  });
  const heading = el("h1", { class: "wa-card-title" }, "Ready to attach");
  const dismiss = iconButton(
    "Dismiss files",
    GLYPHS.dismiss,
    "wa-card-dismiss",
    () => {
      void bridge.dismiss().catch(() => {});
    },
  );
  const files = el("ul", { class: "wa-card-files" });
  const message = el("p", {
    class: "wa-card-message",
    role: "status",
    "aria-live": "polite",
  });
  const attach = el("button", { type: "button", class: "wa-card-attach" });
  const reveal = el(
    "button",
    { type: "button", class: "wa-card-secondary" },
    "Show file",
  );
  const actions = el("div", { class: "wa-card-actions" }, reveal, attach);
  card.append(
    el("div", { class: "wa-card-header" }, heading, dismiss),
    files,
    message,
    actions,
  );
  host.append(card);

  attach.addEventListener("click", () => {
    void bridge.attach().catch(() => {});
  });
  reveal.addEventListener("click", () => {
    void bridge.reveal().catch(() => {});
  });
  card.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" && event.key !== "F6") return;
    event.preventDefault();
    void bridge.returnFocus().catch(() => {});
  });

  const render = (state: OverlayState | null) => {
    if (!state) return;
    files.replaceChildren(
      ...state.files.map((name) =>
        el(
          "li",
          { class: "wa-card-file" },
          glyph(GLYPHS.file),
          el("span", { title: name }, name),
        ),
      ),
    );
    message.textContent = overlayMessage(state);
    message.dataset.tone =
      state.status === "failed" || state.status === "no-chat"
        ? "warning"
        : "neutral";
    const busy = state.status === "attaching";
    attach.textContent = busy ? "Attaching" : attachLabel(state.files.length);
    attach.disabled = busy || state.files.length === 0;
    attach.setAttribute("aria-busy", String(busy));
    reveal.hidden = state.status !== "failed";
  };

  // Main sizes the view to the card; every other pixel stays WhatsApp's.
  const report = () => {
    const height = Math.ceil(host.getBoundingClientRect().height);
    void bridge.setHeight(height).catch(() => {});
  };
  new ResizeObserver(report).observe(host);

  bridge.onState(render);
  bridge.onFocusRequest(() => attach.focus());
  void bridge.state().then(render, () => {});
}

// ── Boot ────────────────────────────────────────────────────────────────────

const surface = location.hash.slice(1);
root.dataset.surface = surface;
if (mount) {
  if (surface === "chrome" && surfaceWindow.whatsappChrome)
    void mountChrome(surfaceWindow.whatsappChrome, mount);
  else if (surface === "overlay" && surfaceWindow.whatsappOverlay)
    mountOverlay(surfaceWindow.whatsappOverlay, mount);
}
