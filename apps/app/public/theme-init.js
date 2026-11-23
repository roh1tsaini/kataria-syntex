/*
 * Applies saved appearance settings before first paint. The React theme store
 * reads the same keys on boot and handles changes after the app mounts.
 */
(function () {
  try {
    // Canvas tokens from globals.css, available before that stylesheet loads.
    var backgrounds = {
      tokyo: { light: "#f5f5f8", dark: "#14151c" },
      "solar-blue": { light: "#f6f8fa", dark: "#121920" },
      matcha: { light: "#f5f7f3", dark: "#141a16" },
      nord: { light: "#f2f4f7", dark: "#151b23" },
      graphite: { light: "#f5f5f5", dark: "#161719" },
    };
    var stored = null;
    var skin = null;
    var textSize = null;
    try {
      stored = localStorage.getItem("kataria-theme");
      skin = localStorage.getItem("kataria-skin.v1");
      textSize = localStorage.getItem("kataria-text-size.v1");
    } catch {}
    var dark =
      stored === "light" || stored === "dark"
        ? stored === "dark"
        : window.matchMedia("(prefers-color-scheme: dark)").matches;
    var mode = dark ? "dark" : "light";
    var selectedSkin = Object.prototype.hasOwnProperty.call(backgrounds, skin)
      ? skin
      : "tokyo";
    var background = backgrounds[selectedSkin][mode];
    var root = document.documentElement;
    var savedPercent = Number(textSize);
    var percent =
      textSize !== null &&
      Number.isInteger(savedPercent) &&
      savedPercent >= 90 &&
      savedPercent <= 150 &&
      (savedPercent - 90) % 5 === 0
        ? savedPercent
        : 100;
    root.dataset.textSize = String(percent);
    root.toggleAttribute("data-text-large", percent > 100);
    root.style.setProperty("--text-scale", String(percent / 100));
    root.dataset.skin = selectedSkin;
    root.classList.toggle("dark", dark);
    root.style.colorScheme = mode;
    root.style.backgroundColor = "var(--background, " + background + ")";

    var themeColor = document.getElementById("app-theme-color");
    document.getElementById("app-theme-color-dark")?.remove();
    themeColor?.setAttribute("content", background);
    themeColor?.removeAttribute("media");
  } catch {}
})();
