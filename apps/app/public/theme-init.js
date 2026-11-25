/*
 * Applies saved appearance settings before first paint. The React theme store
 * (src/main/ui/hooks/use-theme.ts, values in src/main/ui/lib/appearance.ts)
 * reads the same keys on boot and handles changes after the app mounts.
 */
(function () {
  try {
    // Canvas tokens from globals.css, available before that stylesheet loads.
    // High and Maximum contrast use the deeper sidebar tone as the canvas.
    var backgrounds = {
      tokyo: {
        light: "#f3f4f8",
        dark: "#101115",
        contrastLight: "#eceef2",
        contrastDark: "#0c0d11",
      },
      "solar-blue": {
        light: "#f2f5f8",
        dark: "#0f1215",
        contrastLight: "#ebeef2",
        contrastDark: "#0b0e11",
      },
      matcha: {
        light: "#f2f5f2",
        dark: "#0f130f",
        contrastLight: "#ebefeb",
        contrastDark: "#0b0e0b",
      },
      nord: {
        light: "#f0f5f9",
        dark: "#0d1216",
        contrastLight: "#e8eff3",
        contrastDark: "#090e11",
      },
      graphite: {
        light: "#f4f4f6",
        dark: "#111213",
        contrastLight: "#edeeef",
        contrastDark: "#0d0d0e",
      },
    };
    var choices = {
      contrast: ["high", "max"],
      borderContrast: ["subtle", "strong", "bold"],
      contrastColor: ["neutral", "primary", "blue", "green", "amber", "rose"],
    };
    var stored = null;
    var skin = null;
    var textSize = null;
    var contrast = null;
    var borderContrast = null;
    var contrastColor = null;
    var solidSurfaces = null;
    try {
      stored = localStorage.getItem("kataria-theme");
      skin = localStorage.getItem("kataria-skin.v1");
      textSize = localStorage.getItem("kataria-text-size.v1");
      contrast = localStorage.getItem("kataria-contrast.v1");
      borderContrast = localStorage.getItem("kataria-border-contrast.v1");
      contrastColor = localStorage.getItem("kataria-contrast-color.v1");
      solidSurfaces = localStorage.getItem("kataria-solid-surfaces.v1");
    } catch {}
    var dark =
      stored === "light" || stored === "dark"
        ? stored === "dark"
        : window.matchMedia("(prefers-color-scheme: dark)").matches;
    var mode = dark ? "dark" : "light";
    var selectedSkin = Object.prototype.hasOwnProperty.call(backgrounds, skin)
      ? skin
      : "tokyo";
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
    // Standard, Standard, Default and off carry no attribute.
    var setChoice = function (name, value, allowed) {
      if (allowed.indexOf(value) >= 0) root.setAttribute(name, value);
      else root.removeAttribute(name);
    };
    setChoice("data-contrast", contrast, choices.contrast);
    setChoice("data-border-contrast", borderContrast, choices.borderContrast);
    setChoice("data-contrast-color", contrastColor, choices.contrastColor);
    setChoice("data-solid-surfaces", solidSurfaces, ["true"]);
    var strongCanvas = choices.contrast.indexOf(contrast) >= 0;
    var background =
      backgrounds[selectedSkin][
        strongCanvas ? (dark ? "contrastDark" : "contrastLight") : mode
      ];
    root.dataset.textSize = String(percent);
    root.toggleAttribute("data-text-large", percent > 100);
    root.style.setProperty("--text-scale", String(percent / 100));
    root.dataset.skin = selectedSkin;
    root.classList.toggle("dark", dark);
    root.style.colorScheme = mode;
    // The WhatsApp attach card's view stays see-through around the card.
    root.style.backgroundColor =
      root.dataset.surface === "overlay"
        ? "transparent"
        : "var(--background, " + background + ")";

    var themeColor = document.getElementById("app-theme-color");
    document.getElementById("app-theme-color-dark")?.remove();
    themeColor?.setAttribute("content", background);
    themeColor?.removeAttribute("media");
  } catch {}
})();
