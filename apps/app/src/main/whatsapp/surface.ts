/**
 * The floating attach card of the desktop WhatsApp tab (whatsapp.html): it
 * attaches waiting files to the chat open in WhatsApp.
 *
 * Plain DOM, no React, so the card opens fast. It talks only to its own
 * narrow preload bridge (electron/whatsapp/overlay-preload.ts). Rules live in
 * spec.md "Desktop: WhatsApp sharing"; values in design.md "WhatsApp tab".
 */
import type { WhatsAppOverlayBridge } from "../../../electron/whatsapp/overlay-preload";
import type { OverlayState } from "../../../electron/whatsapp/types";
import {
  APPEARANCE_KEYS,
  applyAppearance,
  parseBorderContrast,
  parseContrast,
  parseContrastColor,
  parseSkin,
  parseSolidSurfaces,
  parseTextSize,
  parseThemePreference,
  resolveTheme,
} from "@/ui/lib/appearance";
import { attachLabel, overlayMessage } from "./overlay-copy";
import "@fontsource-variable/inter/opsz.css";
import "@/ui/globals.css";
import "./surface.css";

type SurfaceWindow = Window & { whatsappOverlay?: WhatsAppOverlayBridge };

const surfaceWindow = window as SurfaceWindow;
const root = document.documentElement;
const mount = document.getElementById("surface");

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

/** Runs after every appearance change; text size and contrast can change
 *  the card's height without any state change. */
const appearanceListeners = new Set<() => void>();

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
    solidSurfaces: parseSolidSurfaces(
      readStorage(APPEARANCE_KEYS.solidSurfaces),
    ),
  });
  // The card's view must stay see-through around the card.
  root.style.backgroundColor = "transparent";
  for (const listener of appearanceListeners) listener();
}

systemDark.addEventListener("change", () => {
  const mode = readStorage(APPEARANCE_KEYS.theme);
  if (mode === "light" || mode === "dark") return;
  syncAppearance();
});
// Appearance changed in the business app (same origin): apply directly in
// place so dragging text size or switching contrast never reloads the card.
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

/** 16-unit line glyph, sized by `--icon-size`; `paths` are SVG path data. */
function glyph(paths: readonly string[]): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.75");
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
  file: [
    "M9 1.5H4.5a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V5Z",
    "M9 1.5V5h3.5",
  ],
  dismiss: ["M4.5 4.5l7 7", "M11.5 4.5l-7 7"],
} as const;

// ── Floating attach card ────────────────────────────────────────────────────

function mountOverlay(bridge: WhatsAppOverlayBridge, host: HTMLElement) {
  const heading = el(
    "h1",
    { class: "wa-card-title", id: "wa-card-title", tabindex: "-1" },
    "Ready to attach",
  );
  const card = el("section", {
    class: "wa-card",
    "aria-labelledby": heading.id,
  });
  const dismiss = el("button", {
    type: "button",
    class: "wa-card-dismiss",
    "aria-label": "Dismiss files",
    title: "Dismiss files",
  });
  dismiss.append(glyph(GLYPHS.dismiss));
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
  reveal.hidden = true;
  const actions = el("div", { class: "wa-card-actions" }, reveal, attach);
  card.append(
    el("div", { class: "wa-card-header" }, heading, dismiss),
    files,
    message,
    actions,
  );
  host.append(card);

  let queueRevision = 0;
  for (const [button, action] of [
    [dismiss, bridge.dismiss],
    [attach, bridge.attach],
    [reveal, bridge.reveal],
  ] as const) {
    let pressedRevision: number | undefined;
    button.addEventListener("pointerdown", () => {
      pressedRevision = queueRevision;
    });
    button.addEventListener("click", (event) => {
      const revision = event.detail ? pressedRevision : queueRevision;
      pressedRevision = undefined;
      if (revision !== undefined) void action(revision).catch(() => {});
    });
  }

  /** The first control that can act now: Attach, Show file, Dismiss, then
   *  the heading so focus always lands inside the card. */
  const focusFirst = () => {
    const target = [attach, reveal, dismiss].find(
      (button) =>
        !button.disabled && !button.hidden && button.getClientRects().length,
    );
    (target ?? heading).focus();
  };

  // The card is its own page, so focus leaves at its edges: Escape, or
  // Shift+Tab before the first button, goes back into WhatsApp; F6, or Tab
  // past the last button, returns to the app. The host handles F6 first;
  // this keeps the same order if it lets one through.
  card.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    let target: "app" | "whatsapp" | null = null;
    if (event.key === "Escape") target = "whatsapp";
    else if (event.key === "F6") target = event.shiftKey ? "whatsapp" : "app";
    else if (event.key === "Tab") {
      // Show file can be hidden and Attach PDF disabled, so read them now.
      const controls = Array.from(
        card.querySelectorAll<HTMLButtonElement>("button"),
      ).filter(
        (button) => !button.disabled && button.getClientRects().length > 0,
      );
      const edge = event.shiftKey ? controls[0] : controls.at(-1);
      if (event.target === edge || event.target === heading)
        target = event.shiftKey ? "whatsapp" : "app";
      if (event.target === heading && !event.shiftKey) {
        event.preventDefault();
        focusFirst();
        return;
      }
    }
    if (!target) return;
    event.preventDefault();
    void bridge.moveFocus(target).catch(() => {});
  });

  // Main sizes the view to the card; every other pixel stays WhatsApp's.
  // Each report names the state it measured, so main shows the card only
  // once it knows the height for the current files.
  let seq = 0;
  let reported = "";
  const report = () => {
    const height = Math.ceil(host.getBoundingClientRect().height);
    const key = `${height}:${seq}`;
    if (height <= 0 || key === reported) return;
    reported = key;
    void bridge.setHeight(height, seq).catch(() => {
      reported = "";
    });
  };
  new ResizeObserver(report).observe(host);
  appearanceListeners.add(report);

  // Fade in only when files start waiting, never on routine status updates.
  // Reduced motion removes it in CSS.
  let hadFiles = false;
  const enter = () => {
    card.classList.remove("wa-card-enter");
    void card.offsetWidth;
    card.classList.add("wa-card-enter");
  };

  const render = (state: OverlayState | null) => {
    if (!state || state.seq < seq) return;
    seq = state.seq;
    queueRevision = state.revision;
    // The canvas decides how tall the card may grow; the file list scrolls
    // inside that, so the buttons never clip.
    if (state.maxHeight > 0)
      root.style.setProperty("--wa-surface-max", `${state.maxHeight}px`);
    else root.style.removeProperty("--wa-surface-max");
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
    const text = overlayMessage(state);
    if (message.textContent !== text) message.textContent = text;
    message.dataset.tone =
      state.status === "failed" ||
      state.status === "no-chat" ||
      state.status === "preview-open"
        ? "warning"
        : "neutral";
    const busy = state.status === "attaching";
    const hadFocus = document.activeElement === attach;
    attach.textContent = busy ? "Attaching" : attachLabel(state.files.length);
    attach.disabled = busy || state.files.length === 0;
    attach.setAttribute("aria-busy", String(busy));
    reveal.hidden = state.status !== "failed";
    // A disabled button drops focus to the page; keep it inside the card.
    if (hadFocus && attach.disabled) focusFirst();

    const hasFiles = state.files.length > 0;
    if (hasFiles && !hadFiles) enter();
    hadFiles = hasFiles;
    // Layout is read synchronously, so the height matches this state even
    // before the observer's next callback.
    report();
  };

  bridge.onState(render);
  bridge.onFocusRequest(focusFirst);
  void bridge.state().then(render, () => {});
}

// ── Boot ────────────────────────────────────────────────────────────────────

syncAppearance();
if (mount && surfaceWindow.whatsappOverlay)
  mountOverlay(surfaceWindow.whatsappOverlay, mount);
