/*
 * Applies a saved Light or Dark pick before first paint. It is a same-origin
 * file, not an inline script, so the Content-Security-Policy needs nothing
 * beyond `script-src 'self'` for it. No saved pick means System: the
 * stylesheet then follows the device setting on its own.
 */
(function () {
  try {
    var saved = localStorage.getItem("kataria-theme");
    if (saved === "light" || saved === "dark") {
      document.documentElement.setAttribute("data-theme", saved);
    }
  } catch {
    // Blocked storage: follow the device setting.
  }
})();
