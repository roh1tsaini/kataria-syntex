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
        light: "#f5f6fa",
        dark: "#0e1015",
        contrastLight: "#eef0f5",
        contrastDark: "#0b0c10",
      },
      "solar-blue": {
        light: "#f3f6fa",
        dark: "#0d1116",
        contrastLight: "#ebf0f5",
        contrastDark: "#0a0d12",
      },
      matcha: {
        light: "#f3f6f3",
        dark: "#0d120e",
        contrastLight: "#ebf0ec",
        contrastDark: "#0a0e0b",
      },
      nord: {
        light: "#f1f6fa",
        dark: "#0c1116",
        contrastLight: "#e9f0f5",
        contrastDark: "#090d11",
      },
      graphite: {
        light: "#f5f5f7",
        dark: "#0f1011",
        contrastLight: "#ededf0",
        contrastDark: "#0b0c0d",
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
