import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "bun:test";

/**
 * Permanent performance-guardrail contracts checked directly against source
 * files so bundle splits, scroll hot paths, hoisted Intl formatters, CSS
 * containment/GPU-lift rules and native IPC/IME deduplication cannot silently
 * regress. The same file guards the boot chunks, the Worker cold start, TiDB
 * transaction rules, Zustand selector shape and the desktop/native limits.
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

test("the WhatsApp overlay reads appearance without joining the shell graph", () => {
  const viteConfig = readApp("vite.config.ts");
  const appearanceChunk = enclosingBlock(viteConfig, 'name: "appearance"');
  const shellShared = enclosingBlock(viteConfig, 'name: "shell-shared"');
  expect(appearanceChunk.length).toBeGreaterThan(0);
  expect(appearanceChunk).toContain(
    "src[\\\\/]main[\\\\/]ui[\\\\/]lib[\\\\/]appearance",
  );
  expect(appearanceChunk).toContain("priority: 40");
  expect(appearanceChunk).toContain("includeDependenciesRecursively: false");
  expect(viteConfig.indexOf('name: "appearance"')).toBeLessThan(
    viteConfig.indexOf('name: "shell-shared"'),
  );
  expect(stripJsComments(shellShared)).not.toContain("appearance");

  const appearance = stripJsComments(readApp("src/main/ui/lib/appearance.ts"));
  expect(appearance).not.toMatch(/^\s*import\s/m);
  const surface = stripJsComments(readApp("src/main/whatsapp/surface.ts"));
  expect(surface).toContain('from "@/ui/lib/appearance"');
  for (const excluded of [
    'from "react"',
    'from "react-router-dom"',
    "@tanstack/react-query",
    "shell-shared",
  ]) {
    expect(surface).not.toContain(excluded);
  }

  // The menu overlay is plain DOM too: it copies the menu primitives into
  // menu.css instead of importing the shell's shared stylesheets, which would
  // pull the shell script chunk into its renderer.
  const menu = stripJsComments(readApp("src/main/whatsapp/menu.ts"));
  expect(menu).toContain('from "@/ui/lib/appearance"');
  for (const excluded of [
    'from "react"',
    'from "react-router-dom"',
    "@tanstack/react-query",
    "shell-shared",
    'from "@/ui/components/ui/primitives.css"',
    'from "@/ui/components/work-tabs.css"',
  ]) {
    expect(menu).not.toContain(excluded);
  }
});

test("Home lazy-loads its status sheet and date-only reads skip the picker", () => {
  const home = stripJsComments(readApp("src/main/ui/pages/home.tsx"));
  expect(home).not.toMatch(
    /^import\s+\{\s*OrderStatusSheet\s*\}\s+from\s+["']@\/ui\/components\/order-status-sheet["']/m,
  );
  expect(home).toContain("const OrderStatusSheet = lazyRoute(");
  expect(home).toContain('import("@/ui/components/order-status-sheet")');

  const dateIso = stripJsComments(readApp("src/main/ui/lib/date-iso.ts"));
  expect(dateIso).not.toMatch(/^\s*import\s/m);
  expect(dateIso).toContain("export function todayIso()");
  expect(dateIso).not.toContain("toISOString");
  const dateField = stripJsComments(
    readApp("src/main/ui/components/ui/date-field.tsx"),
  );
  expect(dateField).toContain('import { todayIso } from "../../lib/date-iso"');
  expect(dateField).toContain('export { todayIso } from "../../lib/date-iso"');
  const overview = stripJsComments(
    readApp("src/main/ui/components/process-overview.tsx"),
  );
  expect(overview).toContain('import { todayIso } from "../lib/date-iso"');
  expect(overview).not.toContain('from "./ui/date-field"');
});

test("Analysis loading alerts mirror real cards and keep clamped balances neutral", () => {
  const analysis = stripJsComments(readApp("src/main/ui/pages/analysis.tsx"));
  const routeSkeletons = stripJsComments(
    readApp("src/main/ui/components/page-skeletons.tsx"),
  );
  const pendingAlert = blockAfter(analysis, "function AnalysisAlertSkeleton");
  const routeAlert = blockAfter(
    routeSkeletons,
    "function AnalysisAlertSkeleton",
  );
  expect(pendingAlert.length).toBeGreaterThan(0);
  expect(routeAlert).toBe(pendingAlert);
  for (const geometry of [
    "analysis-alert-icon",
    "analysis-alert-body",
    "analysis-alert-head",
    "analysis-alert-message",
    "analysis-alert-tail",
  ]) {
    expect(pendingAlert).toContain(geometry);
  }
  const loadedAlerts = analysis.slice(
    analysis.indexOf("function AnalysisAlerts"),
    analysis.indexOf("function AnalysisSkeleton"),
  );
  expect(loadedAlerts).toContain("<CountPillSkeleton />");
  const routeAlerts = routeSkeletons.slice(
    routeSkeletons.indexOf("function AnalysisSkeleton"),
    routeSkeletons.indexOf("function ColorRecipesSkeleton"),
  );
  expect(routeAlerts).toContain("<CountPillSkeleton />");
  const loadingRule = cssRules(readApp("src/main/ui/styles/analysis.css")).find(
    (rule) => rule.selector === ".analysis-alert-loading",
  );
  expect(loadingRule).toBeDefined();
  expect(loadingRule?.body).toBe("pointer-events: none;");

  const balanceViews = analysis.slice(
    analysis.indexOf("const renderBalanceCard"),
    analysis.indexOf("const renderFlowCard"),
  );
  expect(balanceViews.length).toBeGreaterThan(0);
  expect(balanceViews).not.toContain("data-negative");
  expect(balanceViews).not.toContain("negative=");
  const flowCard = analysis.slice(
    analysis.indexOf("const renderFlowCard"),
    analysis.indexOf("const renderFlowRow"),
  );
  expect(flowCard).toContain(
    'data-negative={row.pendingKg < 0 ? "" : undefined}',
  );
});

test("Home keeps named summary details and stable inline copy", () => {
  const home = stripJsComments(readApp("src/main/ui/pages/home.tsx"));
  expect(home).toContain("kg on challans");
  expect(home).not.toContain("packed stock");

  const challanForm = stripJsComments(
    readApp("src/main/ui/components/challan-form.tsx"),
  );
  expect(challanForm).toContain("Save draft");
  expect(challanForm).toContain("saveChallanDraft");
  expect(challanForm).not.toContain('"return"');
  // RT1 stays reserved against reuse, never offered as a challan type.
  expect(challanForm).toContain('"RT1"');
  expect(challanForm.match(/"RT1"/g) ?? []).toHaveLength(1);
  expect(challanForm).toContain('challanType !== "custom"');

  const seriesPage = stripJsComments(
    readApp("src/main/ui/components/challan-series-page.tsx"),
  );
  expect(seriesPage).toContain("formatOperationNumber(");
  expect(seriesPage).toContain('"RT1"');
  expect(seriesPage.match(/"RT1"/g) ?? []).toHaveLength(1);

  const overview = stripJsComments(
    readApp("src/main/ui/components/process-overview.tsx"),
  );
  const skeletons = stripJsComments(
    readApp("src/main/ui/components/page-skeletons.tsx"),
  );
  expect(overview).not.toContain("process-why-unit");
  expect(overview).not.toContain("Only records that still need action");
  expect(skeletons).not.toContain("process-why-unit");
  expect(skeletons).not.toContain("Only records that still need action");
  expect(
    cssRules(readApp("src/main/ui/components/process-overview.css")).find(
      (rule) => rule.selector === ".process-why-unit",
    ),
  ).toBeUndefined();

  expect(overview).toContain(
    'record.challanType === "custom" ? record.customHeading : null',
  );
  expect(overview).not.toContain("\n        : typeLabel,");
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
    /^\s*import\s+[^;]*["']@\/lib\/(?:master-register-queries)["']/m,
  );
  expect(appSource).toContain('import("@/lib/orders-queries")');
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
  for (const fn of ["fmtDay", "fmtDateTime", "fmtRelativeTime"]) {
    const body = blockAfter(coreFormatDate, `export function ${fn}`);
    expect(body.length).toBeGreaterThan(0);
    expect(body).not.toContain("new Intl.");
  }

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
  // One observer is permitted: the swipe mirror observes only the page
  // column's own style attribute (Base UI's swipe progress does not
  // inherit), never a subtree, and only while a finger owns the slide.
  expect(appShell).toContain("new MutationObserver(mirror)");
  expect(appShell).toContain(
    'observer.observe(page, { attributes: true, attributeFilter: ["style"] })',
  );
  expect(appShell).toContain("observer.disconnect()");
  expect(
    enclosingBlock(appShell, "const observer = new MutationObserver(mirror)"),
  ).not.toContain("subtree");
  // Two mount-scoped observers may watch child insertions in a subtree: the
  // Calculator's one-shot discovery, and the wide work heading's late mount
  // or replacement. Child insertion is not a scroll path, and the heading
  // observer skips work whenever the visible element has not changed.
  expect(
    appShell.match(/subtree/g) ?? [],
    "only the Calculator and work-heading mount discoveries observe subtrees",
  ).toHaveLength(2);
  expect(appShell).toMatch(
    /headingMount\?\.observe\(stage \?\? container,\s*\{\s*childList: true,\s*subtree: true,\s*\}\)/,
  );
  expect(appShell).toContain(
    "observer.observe(page, { childList: true, subtree: true });",
  );
  // The fold's own slot is a sibling of the page column now, so the effect
  // reads it from the shell root. The guard line is unique to that effect: the
  // work-bar mirror reads the same root but keeps the column as well.
  const fabFoldEffect = enclosingBlock(
    appShell,
    "if (!phone || !root || !container) return;",
  );
  expect(fabFoldEffect).toContain("createLayoutFrame(");
  expect(fabFoldEffect).toContain("new ResizeObserver(");

  // The heading morph measures on the commit that flips the pill, never on a
  // scroll event of its own: the page scroller samples geometry through
  // `createLayoutFrame` and this component only reads the result.
  const pageHeading = stripJsComments(
    readApp("src/main/ui/components/page-heading.tsx"),
  );
  expect(pageHeading).not.toMatch(/addEventListener\(\s*["']scroll["']/);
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

  // `.work-page-actions` is a sticky bar in document flow, so it rides the
  // keyboard inset on `bottom`. A `translate` there would drag the bar over the
  // form fields of a short page and over the ledger's own footer actions.
  const saveBar = rulesMatching(shellCss, ".work-page-actions");
  expect(
    saveBar.some((rule) =>
      rule.body.includes("bottom: var(--keyboard-inset, 0px)"),
    ),
    ".work-page-actions rides the keyboard inset on `bottom`",
  ).toBe(true);
  expect(
    saveBar.some((rule) => /(?:^|[;{\s])translate:/.test(rule.body)),
    ".work-page-actions never shifts a bar that sits in flow on `translate`",
  ).toBe(false);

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

test("wide scrollers reserve the sticky heading's measured top clearance", () => {
  const shellCss = readApp("src/main/ui/components/shell.css");
  // The top-parallel actions must not cover a focused field in any wide
  // scroll box: a route, a tabbed form and a Settings task each scroll in
  // their own pane. The shell publishes the visible heading's actual height.
  const rule = cssRules(shellCss).find(
    (entry) =>
      entry.selector.includes(".shell-scroll") &&
      entry.body.includes("scroll-padding-top") &&
      entry.body.includes("calc(var(--work-heading-h, 0px) + var(--space-3))"),
  );
  expect(rule).toBeDefined();
  expect(rule?.selector).toContain(".shell-tab-pane.shell-scroll");
  expect(rule?.selector).toContain(".settings-task-workspace.shell-scroll");
  expect(rule?.body).not.toContain("scroll-padding-bottom");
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
    "if (hexBackground === lastThemeBackground) return",
  );
  expect(
    themeHandler.indexOf("if (hexBackground === lastThemeBackground) return"),
  ).toBeLessThan(themeHandler.indexOf("saveDesktopState("));
});

/** Every non-test source under `dir` matching `pattern`, JS comments stripped. */
function appSources(
  dir: string,
  pattern = /\.tsx?$/,
): Array<{ file: string; source: string }> {
  const sources: Array<{ file: string; source: string }> = [];
  const visit = (relative: string) => {
    for (const entry of readdirSync(resolve(APP_DIR, relative), {
      withFileTypes: true,
    })) {
      const next = `${relative}/${entry.name}`;
      if (entry.isDirectory()) visit(next);
      else if (pattern.test(entry.name) && !/\.test\.tsx?$/.test(entry.name))
        sources.push({ file: next, source: stripJsComments(readApp(next)) });
    }
  };
  visit(dir);
  return sources;
}

/** Exported `list*`, `read*` and `get*` functions, each with its own text. */
function exportedReaders(source: string): string[] {
  const starts = [...source.matchAll(/export (?:async )?function [\w$]+/g)];
  const readers: string[] = [];
  for (const [index, match] of starts.entries()) {
    if (
      !/^export (?:async )?function (?:list|read|get)[A-Z0-9_]/.test(match[0])
    )
      continue;
    readers.push(source.slice(match.index, starts[index + 1]?.index));
  }
  return readers;
}

test("vite splits boot from overlays and hashes the theme script", () => {
  const viteConfig = readApp("vite.config.ts");

  // `shell-shared` claims its own dependencies first, so the boot chunk
  // reaches no overlay family and the build splits the overlay families and
  // their catch-all, which is what this asserts.
  expect(viteConfig).not.toContain("vendor-ui-core");
  const uiOverlays = enclosingBlock(viteConfig, 'name: "vendor-ui-overlays"');
  expect(uiOverlays).toContain("@base-ui");
  expect(uiOverlays).not.toContain('tags: ["$initial"]');
  expect(viteConfig).not.toContain('tags: ["$initial"]');

  // The shared overlay core, the small shared utilities and the positioning
  // stack are claimed before the four families so each family imports only
  // the shared chunks it needs. Dialog stays on the shared core; select and
  // menu add positioning and utils; the progress/separator chunk adds utils.
  const overlayShared = enclosingBlock(
    viteConfig,
    'name: "vendor-overlay-shared"',
  );
  expect(overlayShared).toContain("floating-ui-react");
  expect(overlayShared).toContain("priority: 19");
  const overlayUtils = enclosingBlock(
    viteConfig,
    'name: "vendor-overlay-utils"',
  );
  expect(overlayUtils).toContain("useControlled");
  expect(overlayUtils).toContain("priority: 18.8");
  const overlayPositioning = enclosingBlock(
    viteConfig,
    'name: "vendor-overlay-positioning"',
  );
  expect(overlayPositioning).toContain("@floating-ui");
  expect(overlayPositioning).toContain("priority: 18.5");
  expect(viteConfig.indexOf('name: "vendor-overlay-shared"')).toBeLessThan(
    viteConfig.indexOf('name: "vendor-overlay-dialog"'),
  );
  expect(viteConfig.indexOf('name: "vendor-overlay-utils"')).toBeLessThan(
    viteConfig.indexOf('name: "vendor-overlay-dialog"'),
  );
  expect(viteConfig.indexOf('name: "vendor-overlay-positioning"')).toBeLessThan(
    viteConfig.indexOf('name: "vendor-overlay-dialog"'),
  );

  // The motion primitives have their own chunk, claimed ahead of the form
  // groups, because the shell, Home, the board and the form chunks all read
  // them.
  const shellMotion = enclosingBlock(viteConfig, 'name: "shell-motion"');
  expect(shellMotion).toContain("motion-helpers");
  expect(viteConfig.indexOf('name: "shell-motion"')).toBeLessThan(
    viteConfig.indexOf('name: "ui-form-fields"'),
  );

  // Dialog and sheet primitives are claimed ahead of `ui-form-fields` so the
  // shell never pulls the picker, calendar and virtualizer stack for a
  // dialog, and field/label are claimed ahead of it so guest pages never pull
  // the overlay stack through a form primitive.
  const uiDialog = enclosingBlock(viteConfig, 'name: "ui-dialog"');
  expect(uiDialog).toContain("dialog|alert-dialog|action-sheet");
  expect(uiDialog).toContain("priority: 14");
  const uiFormPrimitives = enclosingBlock(
    viteConfig,
    'name: "ui-form-primitives"',
  );
  expect(uiFormPrimitives).toContain("field|label");
  expect(uiFormPrimitives).toContain("priority: 13");
  const uiFormFields = enclosingBlock(viteConfig, 'name: "ui-form-fields"');
  expect(uiFormFields).not.toContain("field|label");
  expect(viteConfig.indexOf('name: "ui-dialog"')).toBeLessThan(
    viteConfig.indexOf('name: "ui-form-fields"'),
  );
  expect(viteConfig.indexOf('name: "ui-form-primitives"')).toBeLessThan(
    viteConfig.indexOf('name: "ui-form-fields"'),
  );

  // The search category list rides in its own tiny chunk so the shell's
  // Search page never pulls the register query modules and Zod.
  const searchCategories = enclosingBlock(
    viteConfig,
    'name: "search-categories"',
  );
  expect(searchCategories).toContain("search-categories");
  expect(searchCategories).toContain("minSize: 0");
  expect(
    stripJsComments(readApp("src/main/ui/components/choice-page.tsx")),
  ).toContain('from "@kataria-syntex/shared/search-categories"');

  const vendorData = enclosingBlock(viteConfig, 'name: "vendor-data"');
  expect(vendorData).toContain("zustand");
  expect(vendorData).not.toContain("react-virtual");
  expect(vendorData).not.toContain("virtual-core");

  expect(viteConfig).toContain("`assets/theme-init-${hash}.js`");
  const themeInit = blockAfter(
    viteConfig,
    "function themeInitAsset(keepPublicCopy: boolean): Plugin",
  );
  expect(themeInit).toContain(
    'this.emitFile({ type: "asset", fileName, source })',
  );
  expect(themeInit).toContain('"</head>"');
  expect(themeInit).toContain('`  <script src="/${fileName}"></script>');
  // The public folder's copy step writes an unhashed /theme-init.js next to
  // the hashed asset. A deploy must not publish it, so a production build
  // drops it; a UI-test build keeps it for the fixture pages that read it.
  expect(themeInit).toContain("if (keepPublicCopy) return;");
  expect(themeInit).toContain(
    'rmSync(join(outDir, "theme-init.js"), { force: true })',
  );

  expect(viteConfig).toContain('worker: { format: "es" }');
  const qrReader = stripJsComments(readApp("src/main/lib/qr-reader-worker.ts"));
  expect(qrReader).toContain('import("jsqr")');
  expect(qrReader).not.toMatch(/^import [^;]*from "jsqr"/m);

  const registerQueries = enclosingBlock(
    viteConfig,
    'name: "register-queries"',
  );
  expect(registerQueries).toContain("minSize: 0");
  for (const module of [
    "register-queries",
    "overview-queries",
    "orders-queries",
  ])
    expect(registerQueries).toContain(module);
});

test("the Worker bundle keeps minified config without node or Drizzle SQLite", () => {
  const wrangler = readApp("wrangler.jsonc");
  expect(wrangler).toContain('"minify": true');
  expect(wrangler).toContain('"keep_names": false');
  expect(wrangler).not.toContain("nodejs_compat");

  const diagnostics = stripJsComments(readApp("src/server/lib/diagnostics.ts"));
  expect(diagnostics).not.toContain("drizzle-orm/d1");
  expect(diagnostics).not.toContain("drizzle-orm/sqlite-core");

  const token = stripJsComments(readApp("src/server/lib/token.ts"));
  expect(token).not.toContain("Buffer.from");

  const db = stripJsComments(readApp("src/server/lib/db.ts"));
  const getDb = blockAfter(db, "export function getDb(");
  expect(getDb).toContain("for (const entry of clients)");
  expect(getDb).toContain("clients.push({ url, fetch: currentFetch, db })");

  const worker = stripJsComments(readApp("src/server/worker.ts"));
  expect(worker).not.toContain("new URL(request.url)");
  expect(worker).toContain("function requestPath(url: string): string");
});

test("TiDB reads skip transactions and hydration stays typed per caller", () => {
  for (const { file, source } of appSources("src/server/modules")) {
    for (const reader of exportedReaders(source)) {
      expect(reader, `${file} opens a read-only transaction`).not.toContain(
        ".transaction(",
      );
    }
  }

  const blockTransaction =
    /\.transaction\(\s*(?:async\s+)?\(?\s*[\w$]+\s*\)?\s*=>\s*\{/g;
  for (const { file, source } of appSources("src/server")) {
    for (const match of source.matchAll(blockTransaction)) {
      const open = match.index + match[0].length - 1;
      const body = source.slice(open, endOfBalanced(source, open));
      expect(
        body,
        `${file} must await every query inside its transaction`,
      ).not.toContain("Promise.all(");
    }
  }

  const overview = stripJsComments(readApp("src/server/modules/overview.ts"));
  expect(overview).not.toMatch(/for\s*\(\s*;\s*;\s*\)/);

  const authority = stripJsComments(readApp("src/server/auth/authority.ts"));
  const lockUsers = blockAfter(authority, "export async function lockUsers(");
  expect(lockUsers).toContain("inArray(users.id, ids)");
  expect(lockUsers).toContain('.for("update")');

  const orders = stripJsComments(readApp("src/server/modules/orders.ts"));
  const sequential = blockAfter(orders, "export function hydrateOrders(");
  expect(sequential).toContain("db: Db,");
  expect(sequential).toContain("await lines,");
  expect(sequential).not.toContain("Promise.all(");
  const concurrent = blockAfter(
    orders,
    "export function hydrateOrdersConcurrent(",
  );
  expect(concurrent).toContain("db: Database,");
  expect(concurrent).toContain("Promise.all(");
});

test("UI state, root selectors and picker options stay allocation-free", () => {
  for (const file of [
    "src/main/ui/globals.css",
    "src/main/ui/components/shell.css",
  ]) {
    const css = readApp(file).replace(/\/\*[\s\S]*?\*\//g, "");
    expect(
      css,
      `${file} answers root state with :root[data-tabbed], never :root:has()`,
    ).not.toContain(":root:has(");
  }

  // Document-level state is an attribute on the root, never a `:has()` that
  // makes the whole document re-check on every DOM change, in any stylesheet.
  expect(
    appSources("src/main", /\.css$/).flatMap(({ file, source }) =>
      cssRules(source)
        .filter((rule) =>
          /(?:^|[\s,>+~])(?:body|:root):has\(/.test(rule.selector),
        )
        .map((rule) => `${file}: ${rule.selector}`),
    ),
    "no stylesheet scans the document root with body:has() or :root:has()",
  ).toEqual([]);

  const iconButton = stripJsComments(
    readApp("src/main/ui/components/icon-button.tsx"),
  );
  expect(iconButton).not.toContain("@base-ui/react/dialog");
  expect(
    stripJsComments(readApp("src/main/ui/components/dialog-icon-button.tsx")),
  ).toContain("export function DialogIconButton");

  const motion = stripJsComments(readApp("src/main/ui/lib/motion.ts"));
  expect(motion).toContain("let cachedReducedMotionList");
  const reducedMotion = blockAfter(
    motion,
    "export function reducedMotionList(",
  );
  expect(reducedMotion).toContain("if (matchMedia !== cachedMatchMediaFn)");
  expect(reducedMotion).toContain("return cachedReducedMotionList");

  const permissions = stripJsComments(
    readApp("src/main/lib/device-permissions.ts"),
  );
  expect(permissions).toContain(
    "useStore(permissionsStore(), (state) => state.supported)",
  );
  expect(permissions).toContain("useShallow((current) => current)");
  expect(permissions).not.toMatch(/useStore\(store\)/);

  for (const { file, source } of appSources("src/main/ui/pages")) {
    expect(source, `${file} hoists its option arrays`).not.toMatch(
      /options=\{\s*\[/,
    );
  }

  expect(
    stripJsComments(readApp("src/main/ui/components/choice-page.tsx")),
  ).toContain("const SearchRow = memo(");
});

test("desktop and Android keep lazy overlays, atomic state and null-safe teardown", () => {
  const electronMain = stripJsComments(readApp("electron/main.ts"));
  expect(electronMain).not.toMatch(/^import [^;]*from "\.\/whatsapp\/window"/m);
  expect(electronMain).toContain('waLoading ??= import("./whatsapp/window")');

  const handleApi = blockAfter(electronMain, "async function handleApi(");
  expect(handleApi).toContain("target.origin !== origin.origin");
  expect(handleApi).toContain('target.pathname.startsWith("/api/")');

  expect(electronMain).toContain('rel.startsWith("assets/")');
  expect(electronMain).toContain("assetCache.get(file)");

  const desktopState = stripJsComments(readApp("electron/state.ts"));
  expect(desktopState).toContain("const temp = `${file}.tmp`");
  expect(desktopState).toContain("await rename(temp, file)");

  const whatsapp = stripJsComments(readApp("electron/whatsapp/window.ts"));
  const createSurfaces = blockAfter(whatsapp, "function createSurfaces(");
  expect(createSurfaces).toContain("overlay: null,");
  expect(createSurfaces).not.toContain("createOverlay(");

  const syncOverlay = blockAfter(whatsapp, "function syncOverlay(s: Surfaces)");
  expect(syncOverlay).toContain("sameOverlayState(");
  expect(syncOverlay).not.toContain("JSON.stringify");
  const pushState = blockAfter(whatsapp, "function pushState(): void");
  expect(pushState).toContain("sameRendererState(");
  expect(pushState).not.toContain("JSON.stringify");

  expect(readRepo("apps/android/capacitor.config.ts")).toContain(
    "launchShowDuration: 0",
  );

  const proguard = readRepo("apps/android/android/app/proguard-rules.pro");
  expect(proguard).not.toMatch(
    /^\s*-keep\s+class\s+com\.(?:get)?capacitor(?:js)?\.\*\*/m,
  );
  expect(proguard).toContain(
    "-keep class com.katariasyntex.bizapp.*Plugin { *; }",
  );

  const kotlinDir =
    "apps/android/android/app/src/main/kotlin/com/katariasyntex/bizapp";
  const documentPrint = stripJsComments(
    readRepo(`${kotlinDir}/DocumentPrintPlugin.kt`),
  );
  const onDestroy = blockAfter(documentPrint, "override fun handleOnDestroy()");
  expect(onDestroy).toContain("val view = printingView");
  expect(onDestroy).toContain("activity?.runOnUiThread { view.destroy() }");

  const permissionsPlugin = stripJsComments(
    readRepo(`${kotlinDir}/PermissionsPlugin.kt`),
  );
  const launchAction = blockAfter(
    permissionsPlugin,
    "private fun launchPermissionAction(",
  );
  expect(launchAction).toContain("val currentActivity = activity ?: run {");
  expect(launchAction).toContain("return@runOnUiThread");
});

test("SM-17 keeps the Android installer callback nullable and settles a print call once", () => {
  const kotlinDir =
    "apps/android/android/app/src/main/kotlin/com/katariasyntex/bizapp";

  // A settings return after process death arrives with no stored call, so the
  // callback accepts null, the hand-off keeps its own slot, and only a null
  // call releases that slot instead of throwing in the bridge.
  const installer = stripJsComments(
    readRepo(`${kotlinDir}/InstallerPlugin.kt`),
  );
  expect(installer).toContain("private var unknownSourcesOp: PluginCall?");
  const settingsReturn = blockAfter(
    installer,
    "private fun onUnknownSourcesReturn(call: PluginCall?, result: ActivityResult)",
  );
  expect(
    settingsReturn,
    "the settings callback takes a nullable call",
  ).toContain(
    "private fun onUnknownSourcesReturn(call: PluginCall?, result: ActivityResult)",
  );
  const nullCall = blockAfter(settingsReturn, "if (call == null) {");
  expect(nullCall, "a null call releases the tracked op").toContain(
    "releaseUnknownSourcesOp()",
  );
  expect(nullCall).toContain("return");

  const releaseSettings = blockAfter(
    installer,
    "private fun releaseUnknownSourcesOp()",
  );
  expect(releaseSettings).toContain(
    "val target = unknownSourcesOp ?: return@synchronized null",
  );
  expect(releaseSettings).toContain("unknownSourcesOp = null");
  expect(releaseSettings).toContain("pending?.reject(CODE_STALLED)");

  // A print call settles once, and every failure path releases the view.
  const documentPrint = stripJsComments(
    readRepo(`${kotlinDir}/DocumentPrintPlugin.kt`),
  );
  expect(documentPrint).toContain("private var pendingCall: PluginCall?");
  const settle = blockAfter(documentPrint, "private fun settle(");
  expect(settle).toContain("val call = pendingCall ?: return");
  expect(settle).toContain("pendingCall = null");
  expect(
    settle.indexOf("pendingCall = null"),
    "the slot clears before the call settles, so a late path is a no-op",
  ).toBeLessThan(settle.indexOf("call.resolve()"));

  const receivedError = blockAfter(
    documentPrint,
    "override fun onReceivedError(",
  );
  expect(receivedError).toContain(
    "if (!request.isForMainFrame || handedOff) return",
  );
  expect(receivedError).toContain("settle(PRINT_FAILED)");

  const rendererGone = blockAfter(
    documentPrint,
    "override fun onRenderProcessGone(",
  );
  expect(rendererGone).toContain("settle(PRINT_FAILED)");
  expect(rendererGone).toContain("return true");

  const printDestroy = blockAfter(
    documentPrint,
    "override fun handleOnDestroy()",
  );
  expect(printDestroy).toContain("settle(PRINT_FAILED)");
  expect(printDestroy).toContain("super.handleOnDestroy()");
});

test("phone shell avoids body:has() storms, lazy-mounts closed action sheets and slides on transform only", () => {
  const shellCss = readApp("src/main/ui/components/shell.css");
  const bodyHasRules = cssRules(shellCss).filter((rule) =>
    /(?:^|[\s,+>~(])body:(?:not\()?:?has\(/.test(rule.selector),
  );
  expect(
    bodyHasRules,
    "shell.css never scans document.body with :has()",
  ).toEqual([]);

  // The three shell frames a page lives in answer their content with
  // attributes the shell writes, never with an ancestor `:has()` that
  // re-checks every mounted row on each DOM change.
  for (const frame of [".shell-main", ".shell-scroll", ".app-shell-col"]) {
    expect(
      cssRules(shellCss)
        .filter(
          (rule) =>
            rule.selector.includes(frame) && rule.selector.includes(":has("),
        )
        .map((rule) => rule.selector),
      `${frame} answers its content with attributes, never an ancestor :has()`,
    ).toEqual([]);
  }
  for (const attribute of [
    '.app-shell-col[data-register="true"]',
    '.app-shell-col[data-work-actions="true"]',
    '.app-shell-col:not([data-topbar="true"])',
  ]) {
    expect(
      rulesMatching(shellCss, attribute).length,
      `${attribute} drives its own rule`,
    ).toBeGreaterThan(0);
  }
  const shellSource = stripJsComments(
    readApp("src/main/ui/components/app-shell.tsx"),
  );
  for (const writer of [
    'setBoolAttr(column, "data-register"',
    'setBoolAttr(container, "data-work-actions"',
    "data-topbar=",
  ]) {
    expect(shellSource, `app-shell.tsx writes ${writer}`).toContain(writer);
  }

  // The floating action portals into a slot that follows the page column, so
  // no sibling selector can reach the page from it. The column states the
  // action's presence itself, and only that attribute sizes the clearance.
  const clearance = rulesMatching(shellCss, 'data-page-action="true"');
  expect(
    clearance.length,
    "one rule sizes the page under the floating action",
  ).toBe(1);
  expect(
    clearance[0]?.selector.split(",")[0]?.trim(),
    "the floating action's clearance reads the page column's own attribute",
  ).toBe(
    '.app-shell-col[data-page-action="true"] > .shell-scroll > .shell-main',
  );
  expect(
    clearance[0]?.body,
    "the clearance keeps the floating action's own measurement",
  ).toContain("padding-bottom: var(--shell-fab-clearance)");
  expect(
    rulesMatching(shellCss, ":has(.page-primary-action)").map(
      (rule) => rule.selector,
    ),
    "the action's presence never comes from a :has() on the page frame",
  ).toEqual([]);
  expect(
    rulesMatching(shellCss, ".mobile-primary-action-host:not(:empty)").map(
      (rule) => rule.selector,
    ),
    "the action slot follows the column, so no sibling rule can size the page",
  ).toEqual([]);
  expect(
    stripJsComments(readApp("src/main/ui/components/app-shell.tsx")),
    "the shell publishes the floating action's presence on the page column",
  ).toContain('setBoolAttr(column, "data-page-action"');

  const actionSheet = stripJsComments(
    readApp("src/main/ui/components/ui/action-sheet.tsx"),
  );
  expect(
    actionSheet,
    "FieldActionSheet defaults to lazy portal mounting so closed cards leave zero portals on document.body",
  ).toContain("keepMounted = false");

  const globalsCss = readApp("src/main/ui/globals.css");
  expect(
    globalsCss,
    "html drops optimizeLegibility so Latin text shaping stays on Blink's fast path",
  ).not.toContain("text-rendering: optimizeLegibility");
});

test("the boot shell states the wide top bar its frame reads", () => {
  const boot = stripJsComments(
    readApp("src/main/ui/components/shell-boot-skeleton.tsx"),
  );
  // The boot frame writes the same attribute as the loaded shell, so the work
  // area's top margin never jumps at handoff.
  expect(boot).toContain('data-topbar={!phone && topbar ? "true" : undefined}');
  // The register clearance holds through the boot too.
  expect(boot).toContain("data-register=");
});

test("the page header states its own action and description", () => {
  // A `:has()` on the header re-checks it on every DOM change under a page
  // that keeps rendering rows. `page-heading.tsx` owns the header's heading, so
  // it publishes what the header holds and the stylesheet reads those flags.
  const frame = readApp("src/main/ui/components/shell-frame.css");
  expect(
    rulesMatching(frame, ".page-header:has(").map((rule) => rule.selector),
    "the page header answers its own content with attributes, never a :has()",
  ).toEqual([]);
  expect(
    rulesMatching(frame, '[data-has-action="true"]').length,
    "the header's action flag drives its own rule",
  ).toBeGreaterThan(0);

  const heading = stripJsComments(
    readApp("src/main/ui/components/page-heading.tsx"),
  );
  for (const attribute of ["data-has-action", "data-has-description"])
    expect(
      heading,
      `page-heading.tsx publishes ${attribute} on the header`,
    ).toContain(`"${attribute}"`);
});

test("a register frame states its own layout, reveal band and scroll state", () => {
  // A register frame wraps every mounted row, so a `:has()` on it re-checks the
  // whole register on each virtual window change. Each state is an attribute
  // instead, and one component owns each attribute.
  for (const css of [
    readApp("src/main/ui/styles/screens.css"),
    readApp("src/main/ui/components/register-board.css"),
  ])
    expect(
      cssRules(css)
        .filter(
          (rule) =>
            /\.ui-register\b/.test(rule.selector) &&
            rule.selector.includes(":has("),
        )
        .map((rule) => rule.selector),
      "a register frame answers its own state with an attribute, never a :has()",
    ).toEqual([]);

  const ui = appSources("src/main/ui");
  // Both shapes the app writes state in: `setAttribute()` and the camelCase
  // dataset property, which a `delete` clears as well as an assignment sets.
  const writers = (attribute: string) => {
    const property = attribute
      .slice("data-".length)
      .replace(/-([a-z0-9])/g, (_, char: string) => char.toUpperCase());
    return ui
      .filter(
        ({ source }) =>
          source.includes(`setAttribute("${attribute}"`) ||
          source.includes(`dataset.${property}`),
      )
      .map(({ file }) => file);
  };
  expect(writers("data-layout"), "one writer owns data-layout").toEqual([
    "src/main/ui/hooks/use-register-layout.ts",
  ]);
  expect(writers("data-reveal"), "one writer owns data-reveal").toEqual([
    "src/main/ui/components/register-server-end.tsx",
  ]);
  expect(writers("data-scrolling"), "one writer owns data-scrolling").toEqual([
    "src/main/ui/components/register-card.tsx",
  ]);
  // A direction change arrives mid-scroll. The fold is written on the slot the
  // floating action is portaled into, so one component owns it and every rule
  // that reads it starts from that slot, in either shell stylesheet.
  expect(
    writers("data-scroll-direction"),
    "the phone action owns its own fold state",
  ).toEqual(["src/main/ui/components/app-shell.tsx"]);
  const foldRules = [
    "src/main/ui/styles/screens.css",
    "src/main/ui/components/shell.css",
  ].flatMap((file) =>
    cssRules(readApp(file))
      .filter((rule) => rule.selector.includes("data-scroll-direction"))
      .map((rule) => rule.selector),
  );
  expect(foldRules.length, "the fold keeps its rules").toBeGreaterThan(0);
  expect(
    foldRules.filter(
      (selector) => !selector.startsWith(".mobile-primary-action-host"),
    ),
    "every fold rule reads the action slot, never the page column",
  ).toEqual([]);
});

test("surfaces are solid and opaque with no backdrop blur pass anywhere", () => {
  const globals = readApp("src/main/ui/globals.css");
  const shell = readApp("src/main/ui/components/shell.css");

  // No stylesheet states a backdrop-filter blur any more: every surface is
  // solid and opaque, so no compositor pass is spent on a blur that would
  // frost scrolling content through a control.
  for (const [name, css] of [
    ["globals.css", globals],
    ["shell.css", shell],
  ] as const) {
    const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(
      withoutComments,
      `${name} states no backdrop-filter blur`,
    ).not.toMatch(/(?:-webkit-)?backdrop-filter\s*:\s*[^;]*blur\(/);
  }

  // The glass tokens carry no blur value in any block.
  for (const token of [
    "--overlay-backdrop-filter",
    "--popover-backdrop-filter",
    "--navigation-control-backdrop-filter",
    "--phone-header-scroll-backdrop-filter",
  ]) {
    expect(globals, `${token} carries no blur value`).not.toMatch(
      new RegExp(`${token}\\s*:\\s*[^;]*blur\\(`),
    );
  }

  // The drawer's Close sits on the drawer's own opaque header, so it states
  // no backdrop filter at all in any state.
  const closeBlurRules = rulesMatching(shell, ".shell-drawer-close").filter(
    (rule) => /(?:^|[;\s])(?:-webkit-)?backdrop-filter\s*:/.test(rule.body),
  );
  expect(
    closeBlurRules,
    "the drawer Close circle states no backdrop filter",
  ).toEqual([]);

  // No saturation-stage token survives to tint a sample the glass no longer
  // paints.
  expect(
    globals,
    "no navigation saturation filter token survives",
  ).not.toContain("--navigation-control-saturation-filter");

  // A work page's Back circle travels the corner with the page, so the drawer's
  // Close is gated on the settled flag there too: painting it mid-slide would
  // stack a second circle on the same pixels. One gate, one circle.
  expect(
    rulesMatching(shell, '[data-has-back="true"]').filter(
      (rule) =>
        !rule.selector.includes(':not([data-has-back="true"])') &&
        rule.selector.includes(".shell-drawer-close"),
    ),
    "a work page no longer paints a second Close circle through the slide",
  ).toEqual([]);
});

test("the sign-in boot asks about overlays without importing the work-tab strip", () => {
  const action = stripJsComments(
    readApp("src/main/ui/components/page-primary-action.tsx"),
  );
  expect(action).toContain('from "@/ui/lib/app-overlays"');
  expect(action).not.toContain("@/ui/components/work-tabs");

  // The overlay module must stay dependency-free: one UI import would pull the
  // strip back into the preloaded sign-in chunk through the boot graph.
  const overlays = stripJsComments(readApp("src/main/ui/lib/app-overlays.ts"));
  expect(overlays).not.toMatch(/^import /m);
  expect(overlays).toContain("export const APP_OVERLAY_SELECTOR");
  expect(overlays).toContain("export function appOverlayOpen()");
  expect(overlays).toContain("export function hasOpenOverlay()");

  // A page that only needs the dialog registry reads it directly, so opening
  // it never downloads the tab strip and its Base UI menu.
  for (const file of ["src/main/ui/lib/work-layers.ts"]) {
    const source = stripJsComments(readApp(file));
    expect(source).toContain('from "@/ui/lib/overlay-registry"');
    expect(source, `${file} imports the work-tab strip`).not.toContain(
      "@/ui/components/work-tabs",
    );
    expect(source).not.toContain('from "./work-tabs"');
  }
});

test("a cold guest boot preloads no shell route", () => {
  const app = stripJsComments(readApp("src/main/ui/App.tsx"));
  const prefetch = blockAfter(app, "export function prefetchRoute(");
  expect(prefetch).toContain("const guestRoute =");
  // A guest, or a boot still resolving auth with no cached session, never
  // mounts a shell route; only a cached session keeps the landing preload.
  expect(prefetch).toMatch(
    /!guestRoute &&\s*\(status === "guest" \|\| \(status === "loading" && !hasCachedSession\(\)\)\)/,
  );
  // Sign-in still starts the shell and the landing route.
  expect(app).toContain("prefetchRoute(window.location.pathname);");
});

test("the WhatsApp overlay observer ignores mutations no overlay can answer", () => {
  const workTabs = stripJsComments(
    readApp("src/main/ui/components/work-tabs.tsx"),
  );
  // A bare schedule reference woke the measuring frame for every text swap
  // and every unrelated attribute edit in the document.
  expect(workTabs).not.toContain(
    "new MutationObserver(mutationFrame.schedule)",
  );
  const observer = blockAfter(
    workTabs,
    "const mutations = new MutationObserver(",
  );
  expect(observer).toContain("overlayMutations(records)");
  expect(observer).toContain("mutationFrame.schedule()");

  const filter = blockAfter(workTabs, "function overlayMutations(");
  expect(filter).toContain('record.type === "childList"');
  expect(filter).toContain("node instanceof Element");
  expect(filter).toContain("overlayRelated(record.target)");
  expect(filter).toContain("return false;");
  const related = blockAfter(workTabs, "function overlayRelated(");
  expect(related).toContain("element.closest(OVERLAY_OWNER_SELECTOR)");
  expect(related).toContain("element.querySelector(OVERLAY_OWNER_SELECTOR)");
});

test("session containers stay bounded", () => {
  const workTabs = stripJsComments(
    readApp("src/main/ui/components/work-tabs.tsx"),
  );
  expect(workTabs).toContain("known.size <= tabs.length * 2 + 16");

  const workLayers = stripJsComments(readApp("src/main/ui/lib/work-layers.ts"));
  expect(workLayers).toContain("const MAX_LAYER_SCROLL_OFFSETS = 64");
  expect(workLayers).toContain("layerScrollOffsets.delete(key)");
  expect(workLayers).toContain("layerScrollOffsets.keys().next().value");
});
