/*
 * Applies saved appearance settings before first paint. The React theme store
 * reads the same keys on boot and handles changes after the app mounts.
 */
(function () {
  try {
    var stored = null;
    var skin = null;
    var textSize = null;
    try {
      stored = localStorage.getItem("kataria-theme");
      skin = localStorage.getItem("kataria-skin.v1");
      textSize = localStorage.getItem("kataria-text-size.v1");
    } catch (e) {}
    var dark =
      stored === "light" || stored === "dark"
        ? stored === "dark"
        : window.matchMedia("(prefers-color-scheme: dark)").matches;
    var root = document.documentElement;
    var savedPercent = Number(textSize);
    var percent =
      textSize === "large"
        ? 115
        : textSize === "extra-large"
          ? 125
          : textSize !== null &&
              Number.isInteger(savedPercent) &&
              savedPercent >= 90 &&
              savedPercent <= 150 &&
              (savedPercent - 90) % 5 === 0
            ? savedPercent
            : 100;
    root.dataset.textSize = String(percent);
    root.toggleAttribute("data-text-large", percent > 100);
    root.style.setProperty("--text-scale", String(percent / 100));
    root.dataset.skin = [
      "tokyo",
      "solar-blue",
      "matcha",
      "nord",
      "graphite",
    ].includes(skin)
      ? skin
      : "tokyo";
    root.classList.toggle("dark", dark);
    root.style.colorScheme = dark ? "dark" : "light";
  } catch (e) {}
})();
