import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "bun:test";

/**
 * Permanent performance-guardrail contracts checked directly against source
 * files so bundle splits, scroll hot paths, hoisted Intl formatters, CSS
 * containment/GPU-lift rules and native IPC/IME deduplication cannot silently
 * regress.
 */

const here = import.meta.dirname;
if (!here) throw new Error("This test needs import.meta.dirname.");

const APP_DIR = resolve(here, "..", "..");
const REPO_ROOT = resolve(APP_DIR, "..", "..");

const readApp = (...segments: string[]) =>
  readFileSync(resolve(APP_DIR, ...segments), "utf8");
const readRepo = (...segments: string[]) =>
  readFileSync(resolve(REPO_ROOT, ...segments), "utf8");

/** Index just past the delimiter that balances the one at `open`. */
function endOfBalanced(source: string, open: number): number {
  const closers: Record<string, string> = { "{": "}", "(": ")" };
  const opening = source[open];
  const closer = closers[opening];
  if (!closer) return open + 1;
  const stack: string[] = [opening];
  let index = open + 1;
  while (index < source.length) {
    const char = source[index];
    if (char === "/" && source[index + 1] === "/") {
      const end = source.indexOf("\n", index);
      index = end < 0 ? source.length : end;
      continue;
    }
    if (char === "/" && source[index + 1] === "*") {
      const end = source.indexOf("*/", index);
      index = end < 0 ? source.length : end + 1;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      let stringEnd = index + 1;
      while (stringEnd < source.length) {
        if (source[stringEnd] === "\\") stringEnd += 2;
        else if (source[stringEnd] === char) break;
        else stringEnd += 1;
      }
      index = stringEnd;
    } else if (char === "(" || char === "{") {
      stack.push(char);
    } else if (char === ")" || char === "}") {
      const top = stack[stack.length - 1];
      if (top !== undefined && closers[top] === char) {
        stack.pop();
        if (stack.length === 0) return index + 1;
      }
    }
    index += 1;
  }
  return source.length;
}

/** Balanced `{ ... }` or `( ... )` block starting from `anchor`. */
function blockAfter(
  source: string,
  anchor: string,
  opener: "{" | "(" = "{",
): string {
  const start = source.indexOf(anchor);
  if (start < 0) return "";
  const open = source.indexOf(opener, start);
  if (open < 0) return "";
  return source.slice(start, endOfBalanced(source, open));
}

/**
 * Nearest enclosing `{ ... }` block containing `anchor`. Braces inside
 * comments, strings and template literals open nothing, so a `${...}`
 * interpolation or commented brace earlier in the block is never mistaken
 * for its opening brace.
 */
function enclosingBlock(source: string, anchor: string): string {
  const at = source.indexOf(anchor);
  if (at < 0) return "";
  const open: number[] = [];
  let index = 0;
  while (index < at) {
    const char = source[index];
    if (char === "/" && source[index + 1] === "/") {
      const end = source.indexOf("\n", index + 2);
      index = end < 0 ? source.length : end + 1;
      continue;
    }
    if (char === "/" && source[index + 1] === "*") {
      const end = source.indexOf("*/", index + 2);
      index = end < 0 ? source.length : end + 2;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      let stringEnd = index + 1;
      while (stringEnd < source.length) {
        if (source[stringEnd] === "\\") stringEnd += 2;
        else if (source[stringEnd] === char) break;
        else stringEnd += 1;
      }
      index = stringEnd + 1;
      continue;
    }
    if (char === "{") open.push(index);
    else if (char === "}") open.pop();
    index += 1;
  }
  const start = open[open.length - 1];
  if (start === undefined) return "";
  return source.slice(start, endOfBalanced(source, start));
}

/** Strip JS/TS `//` and `/* *\/` comments while keeping strings intact. */
function stripJsComments(source: string): string {
  let out = "";
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    if (char === '"' || char === "'" || char === "`") {
      let end = index + 1;
      while (end < source.length) {
        if (source[end] === "\\") end += 2;
        else if (source[end] === char) {
          end += 1;
          break;
        } else end += 1;
      }
      out += source.slice(index, end);
      index = end;
      continue;
    }
    if (char === "/" && source[index + 1] === "/") {
      const end = source.indexOf("\n", index);
      index = end < 0 ? source.length : end;
      continue;
    }
    if (char === "/" && source[index + 1] === "*") {
      const end = source.indexOf("*/", index + 2);
      index = end < 0 ? source.length : end + 2;
      continue;
    }
    out += char;
    index += 1;
  }
  return out;
}

type CssRule = { selector: string; body: string };

/** Parse non-at-rule CSS declaration blocks, descending into `@media`/`@layer`/`@supports`. */
function cssRules(rawCss: string): CssRule[] {
  const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: CssRule[] = [];
  let tokenStart = 0;
  let index = 0;
  while (index < css.length) {
    const char = css[index];
    if (char === '"' || char === "'") {
      index += 1;
      while (index < css.length) {
        if (css[index] === "\\") index += 2;
        else if (css[index] === char) break;
        else index += 1;
      }
      index += 1;
      continue;
    }
    if (char === ";" || char === "}") {
      tokenStart = index + 1;
      index += 1;
      continue;
    }
    if (char === "{") {
      const header = css.slice(tokenStart, index).replace(/\s+/g, " ").trim();
      if (header.startsWith("@")) {
        tokenStart = index + 1;
        index += 1;
        continue;
      }
      const end = endOfBalanced(css, index);
      const body = css
        .slice(index + 1, end - 1)
        .replace(/\s+/g, " ")
        .trim();
      rules.push({ selector: header, body });
      tokenStart = end;
      index = end;
      continue;
    }
    index += 1;
  }
  return rules;
}

function rulesMatching(css: string, fragment: string): CssRule[] {
  return cssRules(css).filter((rule) => rule.selector.includes(fragment));
}

test("vite.config.ts includes keyboard-inset in the shell-shared chunk", () => {
  const viteConfig = readApp("vite.config.ts");
  const shellShared = enclosingBlock(viteConfig, 'name: "shell-shared"');
  expect(shellShared.length).toBeGreaterThan(0);
  expect(shellShared).toContain('name: "shell-shared"');
  expect(shellShared).toContain("keyboard-inset");
});

test("eager boot modules import @kataria-syntex/shared subpaths only and keep heavy queries lazy", () => {
  const barrelImport = /["']@kataria-syntex\/shared["']/;
  for (const file of [
    "src/main/ui/components/page-skeletons.tsx",
    "src/main/ui/components/brand.tsx",
    "src/main/ui/lib/cn.ts",
    "src/main/ui/App.tsx",
  ]) {
    const clean = stripJsComments(readApp(file));
    expect(
      clean,
      `${file} must use @kataria-syntex/shared/* subpaths instead of the root barrel`,
    ).not.toMatch(barrelImport);
  }

  const appSource = stripJsComments(readApp("src/main/ui/App.tsx"));
  expect(appSource).not.toMatch(
    /^\s*import\s+[^;]*["']@\/lib\/(?:raw-register-queries|master-register-queries)["']/m,
  );
  expect(appSource).toContain('import("@/lib/raw-register-queries")');
  expect(appSource).toContain('import("@/lib/master-register-queries")');
});

test("formatters and calendar day labels hoist Intl instances to module scope", () => {
  const sharedFormat = stripJsComments(
    readRepo("packages/shared/src/format.ts"),
  );
  expect(sharedFormat).toContain("new Intl.DateTimeFormat(");
  expect(sharedFormat).toContain("new Intl.NumberFormat(");
  expect(sharedFormat).not.toMatch(
    /\.toLocale(?:DateString|TimeString|String)\(/,
  );
  for (const fn of ["const fmtDate =", "export const fmtRelative ="]) {
    const body = blockAfter(sharedFormat, fn);
    expect(body.length).toBeGreaterThan(0);
    expect(body).not.toContain("new Intl.");
  }
  expect(sharedFormat).toMatch(
    /export const fmtKg\s*=\s*\([^)]*\)\s*:\s*string\s*=>\s*KG_FORMAT\.format/,
  );

  const coreFormatDate = stripJsComments(
    readRepo("packages/app-core/src/format-date.ts"),
  );
  expect(coreFormatDate).toContain("new Intl.DateTimeFormat(");
  expect(coreFormatDate).not.toMatch(
    /\.toLocale(?:DateString|TimeString|String)\(/,
  );
  for (const fn of ["fmtDay", "fmtTime", "fmtDateTime", "fmtRelativeTime"]) {
    const body = blockAfter(coreFormatDate, `export function ${fn}`);
    expect(body.length).toBeGreaterThan(0);
    expect(body).not.toContain("new Intl.");
  }

  const receiptWeights = stripJsComments(
    readRepo("packages/app-core/src/receipt-weights.ts"),
  );
  expect(receiptWeights).toContain("new Intl.NumberFormat(");
  expect(receiptWeights).not.toMatch(
    /\.toLocale(?:DateString|TimeString|String)\(/,
  );
  const countsBody = blockAfter(
    receiptWeights,
    "export function formatReceiptCounts",
  );
  expect(countsBody.length).toBeGreaterThan(0);
  expect(countsBody).not.toContain("new Intl.");

  const calendar = stripJsComments(
    readApp("src/main/ui/components/ui/calendar.tsx"),
  );
  const calendarFnAt = calendar.indexOf("function Calendar");
  expect(calendarFnAt).toBeGreaterThan(0);
  const calendarModuleHeader = calendar.slice(0, calendarFnAt);
  expect(calendarModuleHeader).toContain(
    "const dayLabelFormat = new Intl.DateTimeFormat(",
  );
  const dayLabelFn = blockAfter(calendarModuleHeader, "function dayLabel(");
  expect(dayLabelFn).toContain("dayLabelFormat.format(");
  expect(dayLabelFn).not.toMatch(
    /\.toLocale(?:DateString|TimeString|String)\(/,
  );

  // Month headings formatted per render were the last per-render locale calls
  // in the calendar, and a month step formats both headings at once.
  expect(calendarModuleHeader).toContain(
    "const monthLabelFormat = new Intl.DateTimeFormat(",
  );
  expect(calendarModuleHeader).toContain(
    "const shortMonthLabelFormat = new Intl.DateTimeFormat(",
  );
  const calendarBody = calendar.slice(calendarFnAt);
  expect(calendarBody).toContain("monthLabelFormat.format(");
  expect(calendarBody).toContain("shortMonthLabelFormat.format(");
  expect(calendarBody).not.toMatch(
    /\.toLocale(?:DateString|TimeString|String)\(/,
  );
});

test("scroll and resize hot paths avoid layout queries and subtree MutationObservers", () => {
  const workLayers = stripJsComments(readApp("src/main/ui/lib/work-layers.ts"));
  const scrollMemory = blockAfter(
    workLayers,
    "export function useLayerScrollMemory",
  );
  expect(scrollMemory.length).toBeGreaterThan(0);
  for (const hotHelper of [
    "const isSurfaceLive =",
    "const rememberOnScroll =",
  ]) {
    const body = blockAfter(scrollMemory, hotHelper);
    expect(body.length).toBeGreaterThan(0);
    expect(body).not.toContain("getClientRects(");
    expect(body).not.toContain("querySelector");
  }

  const appShell = stripJsComments(
    readApp("src/main/ui/components/app-shell.tsx"),
  );
  expect(appShell).not.toContain("MutationObserver");
  const fabFoldEffect = enclosingBlock(
    appShell,
    "const col = pageRef.current;",
  );
  expect(fabFoldEffect).toContain("createLayoutFrame(");
  expect(fabFoldEffect).toContain("new ResizeObserver(");

  const weightInput = stripJsComments(
    readApp("src/main/ui/components/weight-input.tsx"),
  );
  const scanPillIndex = weightInput.indexOf("function ScanPill(");
  expect(scanPillIndex).toBeGreaterThan(0);
  const scanPillSection = weightInput.slice(scanPillIndex);
  const scanScrollEffect = enclosingBlock(
    scanPillSection,
    "const scrollFrame = createLayoutFrame(place)",
  );
  expect(scanScrollEffect).toContain(
    "const scrollFrame = createLayoutFrame(place)",
  );
  expect(scanScrollEffect).toContain(
    'window.addEventListener("scroll", scrollFrame.schedule',
  );
  expect(scanScrollEffect).toContain("capture: true");
  expect(scanScrollEffect).toContain("passive: true");
  expect(scanScrollEffect).toContain("scrollFrame.cancel()");
});

test("CSS keyboard lift uses GPU translate and never transitions bottom", () => {
  const shellCss = readApp("src/main/ui/components/shell.css");
  const primitivesCss = readApp("src/main/ui/components/ui/primitives.css");

  const animatedFalseRules = [
    ...rulesMatching(shellCss, '[data-keyboard-animated="false"]'),
    ...rulesMatching(primitivesCss, '[data-keyboard-animated="false"]'),
  ];
  expect(animatedFalseRules.length).toBeGreaterThanOrEqual(4);
  for (const rule of animatedFalseRules) {
    expect(
      rule.body,
      `rule "${rule.selector}" must never transition bottom`,
    ).not.toMatch(/\bbottom\b/);
  }

  const searchBarRules = rulesMatching(shellCss, ".phone-search-bar");
  expect(searchBarRules.some((r) => r.body.includes("translate:"))).toBe(true);

  for (const selector of [
    ".ui-field-sheet",
    ".ui-form-dialog",
    ".ui-alert-dialog",
  ]) {
    const matching = rulesMatching(primitivesCss, selector);
    expect(
      matching.some((r) => r.body.includes("translate:")),
      `${selector} lifts via GPU translate`,
    ).toBe(true);
  }
});

test("hidden tabs, inert layers and collapsed sections pause descendant animations", () => {
  const shellCss = readApp("src/main/ui/components/shell.css");
  const workTabsCss = readApp("src/main/ui/components/work-tabs.css");
  const primitivesCss = readApp("src/main/ui/components/ui/primitives.css");

  expect(
    rulesMatching(shellCss, "[data-work-layer][inert] *").some((r) =>
      r.body.includes("animation-play-state: paused !important"),
    ),
  ).toBe(true);
  expect(
    rulesMatching(shellCss, ".work-page-host[inert] *").some((r) =>
      r.body.includes("animation-play-state: paused !important"),
    ),
  ).toBe(true);
  expect(
    rulesMatching(workTabsCss, ".shell-tab-pane[hidden] *").some((r) =>
      r.body.includes("animation-play-state: paused !important"),
    ),
  ).toBe(true);
  expect(
    rulesMatching(primitivesCss, '.ui-expand[data-open="false"] *').some((r) =>
      r.body.includes("animation-play-state: paused !important"),
    ),
  ).toBe(true);
});

test("CSS containment stays enabled on scrollers, virtual lists, FAB, sheets and toasts", () => {
  const checks: Array<{ file: string; selector: string; contain: string }> = [
    {
      file: "src/main/ui/components/shell.css",
      selector: ".shell-scroll",
      contain: "contain: style;",
    },
    {
      file: "src/main/ui/components/work-tabs.css",
      selector: ".shell-tab-pane",
      contain: "contain: style;",
    },
    {
      file: "src/main/ui/styles/screens.css",
      selector: ".register-virtual-list",
      contain: "contain: layout style;",
    },
    {
      file: "src/main/ui/styles/screens.css",
      selector: ".register-table-scroll",
      contain: "contain: layout style;",
    },
    {
      file: "src/main/ui/styles/screens.css",
      selector: ".page-primary-action",
      contain: "contain: layout style;",
    },
    {
      file: "src/main/ui/components/ui/primitives.css",
      selector: ".ui-field-sheet",
      contain: "contain: layout style;",
    },
    {
      file: "src/main/ui/components/ui/primitives.css",
      selector: ".ui-view-switch",
      contain: "contain: layout style;",
    },
    {
      file: "src/main/ui/components/toast.css",
      selector: ".toast-region",
      contain: "contain: layout style;",
    },
    {
      file: "src/main/ui/components/toast.css",
      selector: ".toast-card",
      contain: "contain: layout style;",
    },
  ];

  for (const { file, selector, contain } of checks) {
    const css = readApp(file);
    const matches = rulesMatching(css, selector);
    expect(
      matches.some((r) => r.body.includes(contain)),
      `${file} keeps "${contain}" on ${selector}`,
    ).toBe(true);
  }
});

test("view cache and native theme, IME and IPC writes are deduplicated", () => {
  const registerView = stripJsComments(
    readApp("src/main/ui/hooks/use-register-view.ts"),
  );
  expect(registerView).toContain(
    "const viewCache = new Map<string, RegisterView | null>()",
  );
  const readSavedView = blockAfter(registerView, "function readSavedView");
  expect(readSavedView).toContain("if (viewCache.has(key))");
  expect(readSavedView.indexOf("viewCache.has(key)")).toBeLessThan(
    readSavedView.indexOf("storage.getItem(key)"),
  );
  expect(registerView).toContain('window.addEventListener("storage"');
  expect(blockAfter(registerView, "const setView =")).toContain(
    "viewCache.set(key, nextView)",
  );

  const platform = stripJsComments(readApp("src/main/lib/platform.ts"));
  const syncAppearance = blockAfter(
    platform,
    "export function syncNativeAppearance",
  );
  expect(syncAppearance).toContain("lastNativeAppearance");
  expect(syncAppearance.indexOf("lastNativeAppearance")).toBeLessThan(
    syncAppearance.indexOf("void setThemeBackground("),
  );
  for (const loader of [
    "capacitorCore",
    "capacitorApp",
    "capacitorNetwork",
    "capacitorPreferences",
  ]) {
    expect(platform).toContain(`const ${loader} = loadOnce(`);
  }

  const keyboardPlugin = stripJsComments(
    readRepo(
      "apps/android/android/app/src/main/kotlin/com/katariasyntex/bizapp/KeyboardInsetsPlugin.kt",
    ),
  );
  const insetsListener = blockAfter(
    keyboardPlugin,
    "ViewCompat.setOnApplyWindowInsetsListener(decor)",
  );
  expect(insetsListener).toContain("view.paddingLeft != 0");
  expect(insetsListener).toContain("view.setPadding(0, 0, 0, 0)");
  expect(keyboardPlugin).toContain("private var displayDensity = 1f");
  expect(keyboardPlugin).toMatch(
    /private fun cssPx\([^)]*\):\s*Int\s*=\s*Math\.round\([^)]*displayDensity\)/,
  );
  const onProgress = blockAfter(keyboardPlugin, "override fun onProgress(");
  expect(onProgress.length).toBeGreaterThan(0);
  expect(onProgress).not.toContain("refreshDensity()");
  expect(onProgress).not.toContain("displayMetrics");
  expect(blockAfter(keyboardPlugin, "private fun publish(")).toContain(
    "if (!force && current == last) return",
  );

  const electronMain = stripJsComments(readApp("electron/main.ts"));
  const themeHandler = blockAfter(
    electronMain,
    'ipcMain.handle("kc:theme"',
    "{",
  );
  expect(themeHandler).toContain(
    "if (background === lastThemeBackground) return",
  );
  expect(
    themeHandler.indexOf("if (background === lastThemeBackground) return"),
  ).toBeLessThan(themeHandler.indexOf("saveDesktopState("));
});
