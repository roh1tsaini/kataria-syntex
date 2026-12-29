/*
 * Applies saved appearance settings before first paint. The React theme store
 * (src/main/ui/hooks/use-theme.ts, values in src/main/ui/lib/appearance.ts)
 * reads the same keys on boot and handles changes after the app mounts.
 */
(function () {
  try {
    // Canvas tokens from globals.css, available before that stylesheet loads.
    // Any raised app contrast uses the deeper sidebar tone as the canvas.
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
    var contrastColors = [
      "neutral",
      "primary",
      "blue",
      "green",
      "amber",
      "rose",
    ];
    var percent = function (value, min) {
      var parsed = Number(value);
      return value !== null &&
        parsed >= min &&
        parsed <= 200 &&
        parsed % 25 === 0
        ? parsed
        : 100;
    };
    var stored = null;
    var skin = null;
    var textSize = null;
    var contrast = null;
    var borderContrast = null;
    var contrastColor = null;
    try {
      stored = localStorage.getItem("threads-theme");
      skin = localStorage.getItem("threads-skin.v1");
      textSize = localStorage.getItem("threads-text-size.v1");
      contrast = localStorage.getItem("threads-contrast.v1");
      borderContrast = localStorage.getItem("threads-border-contrast.v1");
      contrastColor = localStorage.getItem("threads-contrast-color.v1");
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
    var savedSize = Number(textSize);
    var size =
      textSize !== null &&
      Number.isInteger(savedSize) &&
      savedSize >= 12 &&
      savedSize <= 20
        ? savedSize
        : 16;
    // 100 percent and Default carry no attribute.
    var setChoice = function (name, value) {
      if (value) root.setAttribute(name, value);
      else root.removeAttribute(name);
    };
    var app = percent(contrast, 100);
    var border = percent(borderContrast, 50);
    setChoice("data-contrast", app === 200 ? "max" : app > 100 ? "high" : null);
    setChoice(
      "data-border-contrast",
      border === 200
        ? "bold"
        : border > 100
          ? "strong"
          : border < 100
            ? "subtle"
            : null,
    );
    setChoice(
      "data-contrast-color",
      contrastColors.indexOf(contrastColor) >= 0 ? contrastColor : null,
    );
    root.style.setProperty("--contrast-level", String((app - 100) / 100));
    root.style.setProperty("--border-level", String((border - 100) / 100));
    var strongCanvas = app > 100;
    var background =
      backgrounds[selectedSkin][
        strongCanvas ? (dark ? "contrastDark" : "contrastLight") : mode
      ];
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
