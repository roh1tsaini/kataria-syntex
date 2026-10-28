/*
 * Applies both appearance settings before first paint. The React theme store
 * reads the same keys on boot and handles changes after the app mounts.
 */
(function () {
  try {
    var stored = null;
    var skin = null;
    try {
      stored = localStorage.getItem("kataria-theme");
      skin = localStorage.getItem("kataria-skin.v1");
    } catch (e) {}
    var dark =
      stored === "light" || stored === "dark"
        ? stored === "dark"
        : window.matchMedia("(prefers-color-scheme: dark)").matches;
    var root = document.documentElement;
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
