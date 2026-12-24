/**
 * WhatsApp Web theme control for the desktop WhatsApp tab.
 *
 * WhatsApp Web applies its own theme from its Theme setting (Light, Dark or
 * System default), stored in its user preferences, and exposes the active
 * theme through a React context. A user who picked Light or Dark inside
 * WhatsApp would otherwise ignore the app's theme, so this script drives
 * WhatsApp's own theme state instead of only changing prefers-color-scheme.
 *
 * The script runs at document start through the DevTools protocol, before
 * WhatsApp's React root mounts, so a new guest starts in the app's theme. It
 * also watches the body and root class changes and re-applies the app's theme
 * if WhatsApp's own setting changes later.
 */

export type WhatsAppTheme = "light" | "dark";

export function isWhatsAppTheme(value: unknown): value is WhatsAppTheme {
  return value === "light" || value === "dark";
}

/** The script source injected into every WhatsApp guest document. */
export function buildWhatsAppThemeScript(theme: WhatsAppTheme): string {
  return `(() => {
  if (window.top !== window) return;
  var target = ${JSON.stringify(theme)};
  if (window.__kcWhatsAppTheme && typeof window.__kcWhatsAppTheme.apply === "function") {
    window.__kcWhatsAppTheme.apply(target);
    return;
  }
  function isTheme(value) { return value === "light" || value === "dark"; }
  function getRequire() { return typeof window.require === "function" ? window.require : null; }
  function getModules() {
    var req = getRequire();
    if (!req) return null;
    var out = {};
    try { out.themeContext = req("WAWebThemeContext"); } catch (e) {}
    try { out.prefs = req("WAWebUserPrefsGeneral"); } catch (e) {}
    try { out.settingsSync = req("WAWebSettingsSyncEventEmitter"); } catch (e) {}
    return out;
  }
  function reactRoot() {
    var el = document.querySelector("#app");
    if (!el) {
      var all = document.querySelectorAll("*");
      for (var j = 0; j < all.length && j < 300; j++) {
        var ks = Object.getOwnPropertyNames(all[j]);
        for (var m = 0; m < ks.length; m++) {
          if (ks[m].indexOf("__reactFiber$") === 0 || ks[m].indexOf("__reactContainer$") === 0) {
            el = all[j];
            break;
          }
        }
        if (el) break;
      }
    }
    if (!el) return null;
    var keys = Object.getOwnPropertyNames(el);
    var start = null;
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (k.indexOf("__reactFiber$") === 0) { start = el[k]; break; }
      if (k.indexOf("__reactContainer$") === 0) {
        var c = el[k];
        start = c && c.current ? c.current : c;
        break;
      }
    }
    if (!start) return null;
    var hostRoot = start;
    while (hostRoot.return) hostRoot = hostRoot.return;
    var fiberRoot = hostRoot.stateNode;
    return fiberRoot && fiberRoot.current ? fiberRoot.current : hostRoot;
  }
  function findProvider() {
    var root = reactRoot();
    if (!root) return null;
    var stack = [root];
    var visited = 0;
    while (stack.length && visited < 8000) {
      var f = stack.pop();
      visited++;
      var props = f.memoizedProps;
      if (props && props.value && typeof props.value.setTheme === "function" && typeof props.value.setSystemThemeMode === "function") {
        return props.value;
      }
      if (f.sibling) stack.push(f.sibling);
      if (f.child) stack.push(f.child);
    }
    return null;
  }
  function bodyIsDark() {
    return !!(document.body && document.body.classList.contains("dark"));
  }
  function effectiveTheme() {
    var mods = getModules();
    if (!mods || !mods.themeContext) return null;
    try { return mods.themeContext.getTheme(); } catch (e) { return null; }
  }
  function systemModeIsOff() {
    var mods = getModules();
    if (!mods || !mods.prefs) return true;
    try { return mods.prefs.getSystemThemeMode() === false; } catch (e) { return true; }
  }
  function isModuleApplied(theme) {
    return effectiveTheme() === theme && bodyIsDark() === (theme === "dark");
  }
  function isFullyApplied(theme) {
    var provider = findProvider();
    return !!provider && provider.theme === theme && provider.systemThemeMode === false && bodyIsDark() === (theme === "dark") && effectiveTheme() === theme && systemModeIsOff();
  }
  function applyViaModules(theme) {
    var mods = getModules();
    if (!mods || !mods.themeContext || !mods.prefs) return false;
    try { mods.prefs.setSystemThemeMode(false); } catch (e) {}
    try { mods.themeContext.setTheme(theme); } catch (e) {}
    try { mods.themeContext.applyThemeToUI(theme); } catch (e) {}
    try { if (mods.settingsSync && typeof mods.settingsSync.trigger === "function") mods.settingsSync.trigger("applyTheme", theme === "dark" ? 2 : 1); } catch (e) {}
    return true;
  }
  var pollTimer = null;
  var pollStarted = 0;
  var observer = null;
  function stopPoll() {
    if (pollTimer !== null) { clearTimeout(pollTimer); pollTimer = null; }
  }
  function observe() {
    if (observer || typeof MutationObserver !== "function" || !document.body) return;
    observer = new MutationObserver(function() {
      if (isFullyApplied(target)) return;
      scheduleCheck();
    });
    observer.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  }
  function ensure() {
    pollTimer = null;
    observe();
    var provider = findProvider();
    if (provider) {
      if (provider.systemThemeMode !== false) provider.setSystemThemeMode(false);
      if (provider.theme !== target) provider.setTheme(target);
      var mods = getModules();
      if (mods && mods.themeContext) {
        try { if (mods.prefs && mods.prefs.getSystemThemeMode() !== false) mods.prefs.setSystemThemeMode(false); } catch (e) {}
        try { if (mods.themeContext.getTheme() !== target) mods.themeContext.setTheme(target); } catch (e) {}
        try { if (mods.themeContext.applyThemeToUI) mods.themeContext.applyThemeToUI(target); } catch (e) {}
      }
    } else if (!isModuleApplied(target) || !systemModeIsOff()) {
      applyViaModules(target);
    }
    if (isFullyApplied(target)) { stopPoll(); return; }
    if (Date.now() - pollStarted > 15000) { stopPoll(); return; }
    pollTimer = setTimeout(ensure, 150);
  }
  function scheduleCheck() {
    if (pollTimer !== null) return;
    pollStarted = Date.now();
    pollTimer = setTimeout(ensure, 50);
  }
  function apply(theme) {
    if (!isTheme(theme)) return false;
    target = theme;
    var provider = findProvider();
    if (provider) {
      if (provider.systemThemeMode !== false) provider.setSystemThemeMode(false);
      if (provider.theme !== theme) provider.setTheme(theme);
      var mods = getModules();
      if (mods && mods.themeContext) {
        try { if (mods.prefs && mods.prefs.getSystemThemeMode() !== false) mods.prefs.setSystemThemeMode(false); } catch (e) {}
        try { if (mods.themeContext.getTheme() !== theme) mods.themeContext.setTheme(theme); } catch (e) {}
        try { if (mods.themeContext.applyThemeToUI) mods.themeContext.applyThemeToUI(theme); } catch (e) {}
      }
    } else {
      applyViaModules(theme);
    }
    scheduleCheck();
    return true;
  }
  window.__kcWhatsAppTheme = { apply: apply, target: function() { return target; } };
  setInterval(function() {
    var mods = getModules();
    if (!mods || !mods.themeContext || !mods.prefs) return;
    var themeOk = true;
    try { themeOk = mods.themeContext.getTheme() === target; } catch (e) {}
    var sysOk = true;
    try { sysOk = mods.prefs.getSystemThemeMode() === false; } catch (e) {}
    if (!themeOk || !sysOk) {
      applyViaModules(target);
      scheduleCheck();
    }
  }, 2000);
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function() { apply(target); }, { once: true });
  }
  apply(target);
})();`;
}
