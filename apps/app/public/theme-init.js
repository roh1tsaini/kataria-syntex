/*
 * Applies saved appearance settings before first paint. The React theme store
 * (src/main/ui/hooks/use-theme.ts, values in src/main/ui/lib/appearance.ts)
 * reads the same keys on boot and handles changes after the app mounts.
 */
(function () {
  try {
    // Canvas tokens from globals.css, available before that stylesheet loads:
    // one neutral pair for every theme. Raised contrast uses the sidebar tone.
    var canvas = {
      light: "#f5f5f7",
      dark: "#0a0a0b",
      raisedLight: "#ededf0",
      raisedDark: "#000000",
    };
    var skins = [
      "threads",
      "indigo",
      "blue",
      "teal",
      "green",
      "brown",
      "orange",
      "pink",
      "purple",
      "slate",
      "black",
    ];
    var stored = null;
    var skin = null;
    var textSize = null;
    var contrast = null;
    try {
      stored = localStorage.getItem("threads-theme");
      skin = localStorage.getItem("threads-skin.v1");
      textSize = localStorage.getItem("threads-text-size.v1");
      contrast = localStorage.getItem("threads-contrast.v1");
    } catch {}
    var dark =
      stored === "light" || stored === "dark"
        ? stored === "dark"
        : window.matchMedia("(prefers-color-scheme: dark)").matches;
    var mode = dark ? "dark" : "light";
    var selectedSkin = skins.indexOf(skin) >= 0 ? skin : "threads";
    var root = document.documentElement;
    var savedSize = Number(textSize);
    var size =
      textSize !== null &&
      Number.isInteger(savedSize) &&
      savedSize >= 12 &&
      savedSize <= 20
        ? savedSize
        : 16;
    var saved = Number(contrast);
    var level =
      contrast !== null && saved >= 50 && saved <= 200 && saved % 25 === 0
        ? saved
        : 100;
    // Only a raised contrast carries an attribute.
    if (level > 100)
      root.setAttribute("data-contrast", level === 200 ? "max" : "high");
    else root.removeAttribute("data-contrast");
    root.style.setProperty("--contrast-level", String((level - 100) / 100));
    var background =
      canvas[level > 100 ? (dark ? "raisedDark" : "raisedLight") : mode];
    root.dataset.textSize = String(size);
    root.toggleAttribute("data-text-large", size > 16);
    root.style.setProperty("--text-scale", String(size / 16));
    root.dataset.skin = selectedSkin;
    root.classList.toggle("dark", dark);
    root.style.colorScheme = mode;
    // The WhatsApp attach card and menu views stay see-through around them.
    root.style.backgroundColor =
      root.dataset.surface === "overlay" || root.dataset.surface === "menu"
        ? "transparent"
        : "var(--background, " + background + ")";

    var themeColor = document.getElementById("app-theme-color");
    document.getElementById("app-theme-color-dark")?.remove();
    themeColor?.setAttribute("content", background);
    themeColor?.removeAttribute("media");
  } catch {}
})();
