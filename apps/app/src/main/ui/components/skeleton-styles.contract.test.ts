import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { expect, test } from "bun:test";
import { compile } from "tailwindcss";

/**
 * CSS-closure contracts for the loading system. The skeletons only hold the
 * screen still because every class they wear is styled by a stylesheet that
 * ships with the eager (statically imported) module graph — the lazy
 * app-shell and route chunks arrive after the skeleton has already painted.
 * These tests walk that closure from the entry file, so a skeleton class that
 * rides only in a lazy chunk, a commented-out CSS rule or a missing boot
 * import fails on every push, not in a one-off screen recording.
 */

const here = import.meta.dirname;
if (!here) throw new Error("This test needs import.meta.dirname.");

/** `src/main`, the root of the `@/` alias and of the renderer module graph. */
const MAIN_DIR = resolve(here, "..", "..");
/** The app package folder: the base Tailwind resolves `@import`s from. */
const APP_DIR = resolve(MAIN_DIR, "..", "..");

const readSource = (...segments: string[]) =>
  readFileSync(join(here, ...segments), "utf8");

/** True when the path points at a file (a package dir is not a stylesheet). */
function isFile(path: string): boolean {
  return existsSync(path) && statSync(path).isFile();
}

/* ------------------------------------------------------------------ */
/* Static module-graph walk                                             */
/* ------------------------------------------------------------------ */

/**
 * Specifiers of the import statements a bundler keeps in the eager graph:
 * `import … from`, bare `import "…"` and `export … from`. `import type` is
 * erased at compile time and dynamic `import(…)` / `lazyRoute(…)` loaders
 * never match, so the walk cannot mistake a lazy chunk for eager CSS.
 */
function staticSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  for (const match of source.matchAll(
    /^\s*import\s+(?!type\b)[^'";()]*?from\s*["']([^"']+)["']/gm,
  )) {
    specifiers.push(match[1]);
  }
  for (const match of source.matchAll(/^\s*import\s*["']([^"']+)["']/gm)) {
    specifiers.push(match[1]);
  }
  for (const match of source.matchAll(
    /^\s*export\s+(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s*from\s*["']([^"']+)["']/gm,
  )) {
    specifiers.push(match[1]);
  }
  return specifiers;
}

/** Resolve one specifier the way the app's bundler does, or null.
 * `@/` maps into `src/main`, relative ids resolve against the importer;
 * bare package ids stay outside the walk (their styles are not app CSS). */
function resolveModule(specifier: string, importerDir: string): string | null {
  const base = specifier.startsWith("@/")
    ? resolve(MAIN_DIR, specifier.slice(2))
    : specifier.startsWith(".")
      ? resolve(importerDir, specifier)
      : null;
  if (!base) return null;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}.css`]) {
    if (isFile(candidate)) return candidate;
  }
  // A directory specifier resolves through its index file, the way the
  // bundler resolves `@/lib` to `lib/index.ts`.
  if (existsSync(base) && statSync(base).isDirectory()) {
    for (const index of ["index.ts", "index.tsx"]) {
      const candidate = join(base, index);
      if (isFile(candidate)) return candidate;
    }
  }
  return null;
}

/** Every `.css` file reachable from the entry through static imports only. */
function eagerCssFiles(entry: string): string[] {
  const cssFiles: string[] = [];
  const seen = new Set<string>();
  const visit = (module: string): void => {
    if (seen.has(module)) return;
    seen.add(module);
    for (const specifier of staticSpecifiers(readFileSync(module, "utf8"))) {
      const resolved = resolveModule(specifier, dirname(module));
      if (resolved === null) continue;
      if (resolved.endsWith(".css")) {
        if (!cssFiles.includes(resolved)) cssFiles.push(resolved);
        continue;
      }
      visit(resolved);
    }
  };
  visit(entry);
  return cssFiles;
}

/** The class names a stylesheet's selectors actually style. Comments are
 * stripped first, so a selector commented out of the CSS cannot pass a
 * class off as defined. */
function selectorClasses(css: string): Set<string> {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const classes = new Set<string>();
  for (const match of withoutComments.matchAll(/\.(-?[A-Za-z_][\w-]*)/g)) {
    classes.add(match[1]);
  }
  return classes;
}

/* ------------------------------------------------------------------ */
/* Class tokens in skeleton markup                                      */
/* ------------------------------------------------------------------ */

/** Index just past the delimiter that balances the one at `open`. Strings,
 * template literals and comments inside the region are skipped, so JSX
 * comments and prose apostrophes cannot swallow real delimiters. Returns
 * the region end even when unbalanced. */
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
      // Pop only when the closer matches the opener on top of the stack:
      // a stray closer never unwinds a region it did not open.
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

/** String literals that stand for values (class lists), not for comparison
 * operands: `kind === "raw" && "raw-material-table"` keeps only the class. */
function expressionStrings(region: string): string[] {
  const found: string[] = [];
  for (const match of region.matchAll(/(["'])(?:[^"'\\]|\\.)*\1/g)) {
    const at = match.index ?? 0;
    const before = region.slice(Math.max(0, at - 8), at);
    const afterAt = at + match[0].length;
    const after = region.slice(afterAt, afterAt + 8);
    if (/(===|!==|==|!=)\s*$/.test(before)) continue;
    if (/^\s*(===|!==|==|!=)/.test(after)) continue;
    found.push(match[0].slice(1, -1));
  }
  return found;
}

/** Class tokens from `className="…"`, `className={…}` and `cn(…)` string
 * literals. Classes passed through variables (width maps, shape presets)
 * stay out: only literal class lists can be checked statically. */
function classTokens(source: string): Set<string> {
  const tokens = new Set<string>();
  const addTokens = (classList: string): void => {
    for (const token of classList.split(/\s+/)) {
      if (token) tokens.add(token);
    }
  };
  // A literal attribute already is the class list.
  for (const match of source.matchAll(/className=+"([^"]*)"/g)) {
    addTokens(match[1]);
  }
  // Braced attributes and `cn(…)` calls hold expressions: only their
  // non-compared string literals name classes.
  const regions: string[] = [];
  for (const match of source.matchAll(/className=\{/g)) {
    const open = (match.index ?? 0) + match[0].length - 1;
    regions.push(source.slice(open, endOfBalanced(source, open)));
  }
  for (const match of source.matchAll(/\bcn\(/g)) {
    const open = (match.index ?? 0) + match[0].length - 1;
    regions.push(source.slice(open, endOfBalanced(source, open)));
  }
  for (const region of regions) {
    for (const literal of expressionStrings(region)) addTokens(literal);
  }
  return tokens;
}

/* ------------------------------------------------------------------ */
/* The Tailwind oracle                                                  */
/* ------------------------------------------------------------------ */

type PackageManifest = {
  style?: string;
  main?: string;
  exports?: Record<string, string | { style?: string; default?: string }>;
};

/** Resolve a package `@import` to the stylesheet its package ships, walking
 * up from the importing file like a bundler would. */
function packageStylesheet(id: string, base: string): string {
  const parts = id.split("/");
  const subpath = parts.length > 1 ? `./${parts.slice(1).join("/")}` : ".";
  let dir = base;
  for (;;) {
    const direct = resolve(dir, "node_modules", id);
    if (isFile(direct)) return direct;
    const packageRoot = resolve(dir, "node_modules", parts[0]);
    const manifestPath = resolve(packageRoot, "package.json");
    if (isFile(manifestPath)) {
      const manifest: PackageManifest = JSON.parse(
        readFileSync(manifestPath, "utf8"),
      );
      const entry = manifest.exports?.[subpath] ?? manifest.exports?.["."];
      const exported =
        typeof entry === "string" ? entry : (entry?.style ?? entry?.default);
      const target =
        exported ??
        (subpath === "." ? (manifest.style ?? manifest.main) : undefined);
      if (target) return resolve(packageRoot, target);
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error(`Cannot resolve stylesheet ${id} from ${base}`);
}

/** The candidates that compile to a Tailwind rule against the app's own
 * design system (`globals.css`). A token that generates nothing here is not
 * a utility — it is a custom class that must be defined in the eager CSS. */
function tailwindUtilities(candidates: string[]): Promise<Set<string>> {
  return compile(readSource("..", "globals.css"), {
    base: APP_DIR,
    loadStylesheet: async (id, base) => {
      const path =
        id.startsWith(".") || id.startsWith("/")
          ? resolve(base, id)
          : packageStylesheet(id, base);
      return {
        path,
        base: dirname(path),
        content: readFileSync(path, "utf8"),
      };
    },
  }).then((compiler) => {
    // Selector escapes are folded back so `md\:w-56` matches `md:w-56`;
    // the class part stops at the first unescaped `:`, which keeps
    // `:has(...)`-decorated variants comparable to their candidates.
    const generated = new Set<string>();
    for (const match of compiler
      .build(candidates)
      .matchAll(/\.((?:[^\s\\{}.,:>+~]|\\.)+)/g)) {
      generated.add(match[1].replace(/\\(.)/g, "$1"));
    }
    return generated;
  });
}

/* ------------------------------------------------------------------ */
/* CSS block helpers                                                    */
/* ------------------------------------------------------------------ */

/** Every balanced `@media` block for one query, in file order, so nested
 * rules stay inside their slice and repeated queries stay distinct. */
function mediaBlocks(css: string, query: string): string[] {
  const blocks: string[] = [];
  let searchFrom = 0;
  for (;;) {
    const start = css.indexOf(query, searchFrom);
    if (start < 0) return blocks;
    const open = css.indexOf("{", start);
    if (open < 0) return blocks;
    const end = endOfBalanced(css, open);
    blocks.push(css.slice(start, end));
    searchFrom = end;
  }
}

/** One rule block, from its selector to the first matching close. */
function ruleBlock(css: string, selector: string): string {
  const start = css.indexOf(selector);
  if (start < 0) return "";
  const open = css.indexOf("{", start);
  if (open < 0) return "";
  return css.slice(start, endOfBalanced(css, open));
}

/** Every rule block that starts with `selector`, in file order. */
function ruleBlocks(css: string, selector: string): string[] {
  const blocks: string[] = [];
  let from = 0;
  for (;;) {
    const start = css.indexOf(selector, from);
    if (start < 0) return blocks;
    const block = ruleBlock(css.slice(start), selector);
    if (block.length > 0) blocks.push(block);
    from = start + selector.length;
  }
}

/** One rule block anchored where `selector` matches at a line start, so a
 * qualified rule on the same class (`.register-summary …`) can never stand
 * in for the base rule a substring lookup would find first. */
function anchoredRuleBlock(css: string, selector: RegExp): string {
  const match = selector.exec(css);
  if (!match) return "";
  const open = css.indexOf("{", match.index);
  if (open < 0) return "";
  return css.slice(match.index, endOfBalanced(css, open));
}

/* ------------------------------------------------------------------ */
/* Contracts                                                            */
/* ------------------------------------------------------------------ */

const ENTRY = resolve(MAIN_DIR, "main.tsx");

/** Stylesheets the boot and route skeletons draw from. Each one was broken
 * by a lazy-only import once, so every entry names the surfaces it styles. */
const REQUIRED_EAGER_CSS = [
  "ui/globals.css",
  "ui/components/shell.css",
  "ui/components/work-tabs.css",
  "ui/components/ui/primitives.css",
  "ui/styles/screens.css",
  "ui/components/process-overview.css",
  "ui/styles/job-work.css",
  "ui/components/register-board.css",
  "ui/styles/signed-out.css",
  "ui/components/toast.css",
  "ui/components/error-boundary.css",
] as const;

/** Skeleton markup files whose `className` lists must all be styled. */
const SKELETON_SURFACES = [
  "page-skeletons.tsx",
  "public-skeletons.tsx",
  "register-chrome.tsx",
  "register-loading.tsx",
  "register-board-skeleton.tsx",
  "metric-strip.tsx",
  "work-layer-skeleton.tsx",
  "page-layout.tsx",
  "motion.tsx",
  "ui/card.tsx",
] as const;

/**
 * Classes the skeleton markup wears as inert markers: no stylesheet anywhere
 * defines them, and each one is verified against the repo before it joins
 * this list. They carry meaning for tests or scoping only — adding one here
 * without that verification would hide a real unstyled class.
 */
const INERT_MARKER_CLASSES: readonly string[] = [
  "shell-nav-section",
  // Worn beside `segmented-choice` by the loaded `RegisterViewControl`, the
  // pending toolbar and the register skeletons alike: a scoping hook for
  // tests, with no rule of its own in any stylesheet.
  "register-view-choices",
  // Worn beside `register-toolbar` by Home's queue and its skeleton: a scoping
  // hook for the loading tests, with no rule of its own in any stylesheet.
  "process-toolbar",
  "register-loading-column",
  "devices-register",
  "master-register",
  "sr-only",
  "work-page-back",
];

/** Tailwind's named group/peer markers compile to no rule of their own. */
const GROUP_MARKER = /^(?:group|peer)\/[\w-]+$/;

test("the eager static closure ships every stylesheet the skeletons wear", () => {
  const closure = eagerCssFiles(ENTRY).map((path) => relative(MAIN_DIR, path));
  for (const required of REQUIRED_EAGER_CSS) {
    expect(
      closure,
      `${required} must be reachable from main.tsx through static imports; ` +
        `a skeleton class left to a lazy chunk paints unstyled on first boot`,
    ).toContain(required);
  }
});

test("every custom skeleton class is defined by a stylesheet in the eager closure", async () => {
  const defined = new Set<string>();
  for (const file of eagerCssFiles(ENTRY)) {
    for (const name of selectorClasses(readFileSync(file, "utf8")))
      defined.add(name);
  }

  // Collect the tokens no eager stylesheet defines, then ask Tailwind which
  // of them are utilities. Whatever survives both filters is unstyled markup.
  const unstyled: { file: string; token: string }[] = [];
  const candidates = new Set<string>();
  for (const surface of SKELETON_SURFACES) {
    for (const token of classTokens(readSource(surface))) {
      if (defined.has(token)) continue;
      candidates.add(token);
      unstyled.push({ file: surface, token });
    }
  }
  const utilities = await tailwindUtilities([...candidates]);
  const missing = unstyled.filter(
    ({ token }) =>
      !utilities.has(token) &&
      !GROUP_MARKER.test(token) &&
      !INERT_MARKER_CLASSES.includes(token),
  );
  expect(
    missing.map(({ file, token }) => `${file} wears .${token}`).join("\n"),
    "every class a skeleton paints must be styled by eager CSS, be a real " +
      "Tailwind utility, or be a verified inert marker",
  ).toBe("");
});

test("ShellBootSkeleton mirrors the shell's phone DOM and carries its stylesheets", () => {
  const skeletons = readSource("page-skeletons.tsx");
  // The boot skeleton self-imports the shell stylesheets: the lazy chunk that
  // otherwise carries them is held off screen while this skeleton paints.
  for (const specifier of [
    "@/ui/components/shell.css",
    "@/ui/components/process-overview.css",
    "@/ui/styles/job-work.css",
  ]) {
    expect(
      skeletons,
      `ShellBootSkeleton styles itself with ${specifier}`,
    ).toContain(`import "${specifier}";`);
  }

  // The wide sidebar panel never mounts on phone, exactly as the shell does:
  // the drawer owns phone navigation, so a boot frame with a desktop sidebar
  // would jump the page column when the real shell replaces it.
  const boot = skeletons.slice(
    skeletons.indexOf("export function ShellBootSkeleton"),
    skeletons.indexOf("export const SHELL_ROUTES"),
  );
  const bootPanel = boot.indexOf('"shell-sidebar-panel"');
  expect(bootPanel, "ShellBootSkeleton holds a sidebar panel").toBeGreaterThan(
    0,
  );
  const bootGate = boot.indexOf("{!phone && (");
  expect(
    bootGate,
    "ShellBootSkeleton gates the sidebar panel behind !phone",
  ).toBeGreaterThan(0);
  const bootGateEnd = endOfBalanced(boot, boot.indexOf("(", bootGate));
  expect(bootPanel, "the panel mounts inside the !phone gate").toBeGreaterThan(
    bootGate,
  );
  expect(bootPanel).toBeLessThan(bootGateEnd);

  // The loaded shell keeps the same gate, so the two frames agree at every
  // form factor, not just the one the boot test happened to record.
  const shell = readSource("app-shell.tsx");
  const shellPanel = shell.indexOf('"shell-sidebar-panel"');
  expect(shellPanel, "the shell holds a sidebar panel").toBeGreaterThan(0);
  const shellGate = shell.indexOf("{!phone && (");
  expect(
    shellGate,
    "the shell gates the sidebar panel behind !phone",
  ).toBeGreaterThan(0);
  const shellGateEnd = endOfBalanced(shell, shell.indexOf("(", shellGate));
  expect(
    shellPanel,
    "the shell mounts its panel inside the !phone gate",
  ).toBeGreaterThan(shellGate);
  expect(shellPanel).toBeLessThan(shellGateEnd);
});

test("the phone bottom search sits level with the primary action and rides the keyboard", () => {
  const shell = readSource("..", "components", "shell.css");
  const screens = readSource("..", "styles", "screens.css");

  // The circle is the top-left navigation circle's twin: same 44px frosted
  // circle, fixed at the bottom edge on the start side.
  const circle = ruleBlock(
    shell,
    '.mobile-search-circle[data-slot="button"] {',
  );
  expect(circle, "the bottom search circle is fixed").toContain(
    "position: fixed",
  );
  expect(circle).toContain(
    "left: max(var(--gutter), var(--safe-area-inset-left))",
  );
  expect(circle, "the circle rides above the page content").toContain(
    "z-index: 25",
  );
  // The exact centre line of the 48px primary action, whose own rule keeps the
  // shared bottom offset and height.
  expect(circle).toContain("(var(--control-h-lg) - var(--control-h)) / 2");
  const action = ruleBlock(screens, ".page-primary-action {");
  expect(action, "the primary action keeps its own bottom offset").toContain(
    "bottom: calc(var(--space-group) + var(--safe-area-inset-bottom))",
  );
  expect(
    action,
    "the primary action states the height the circle centres on",
  ).toContain("height: var(--control-h-lg)");

  // The Search page's bar keeps the circle's own slot, so opening search is a
  // horizontal morph with no vertical jump.
  const bar = ruleBlock(shell, ".phone-search-bar {");
  expect(bar.length, "the Search page owns one bottom bar").toBeGreaterThan(0);
  expect(bar).toContain("(var(--control-h-lg) - var(--control-h)) / 2");
  expect(bar, "the bar floats above the soft keyboard").toContain(
    "var(--keyboard-inset, 0px) + var(--space-3)",
  );
  expect(bar).toContain(
    "grid-template-columns: minmax(0, 1fr) var(--control-h)",
  );
  expect(
    bar,
    "the pill and its Exit search stay inside the page surface",
  ).toContain("z-index: 2");

  // The closed pill is the circle itself, so the two hand over in place.
  const closedPill = ruleBlock(
    shell,
    '[data-phase="closed"] > .phone-search-pill {',
  );
  expect(closedPill).toContain(
    "inset(\n      0 calc(100% - var(--control-h)) 0 0 round var(--radius-full)\n    )",
  );
  expect(closedPill, "the closed pill never shifts sideways").toContain(
    "transform: translate3d(0, 0, 0)",
  );

  // The dead page-filter bar and its marked circle leave nothing behind.
  expect(shell).not.toContain("phone-page-search-bar");
  expect(shell).not.toContain('[data-active="true"]');

  // The capsule stops short of the circle at every width and text size.
  const fab = ruleBlock(screens, "--fab-max-w: calc(");
  expect(fab).toContain("var(--control-h) -");
  expect(fab).toContain("var(--space-inline)");
});

test("phone search is a dedicated full-screen page, not a dimmed popup", () => {
  const shell = readSource("..", "components", "shell.css");
  const choice = readSource("..", "components", "choice-page.css");
  const source = readSource("..", "components", "choice-page.tsx");

  // The page owns the screen from the bottom bar up, above every sheet and
  // dialog that could still be open behind it.
  const overlay = ruleBlock(shell, ".phone-search-overlay {");
  expect(overlay, "the page is pinned over the whole screen").toContain(
    "position: fixed",
  );
  expect(overlay).toContain("inset: 0");
  expect(overlay, "the page sits above the floating phone chrome").toContain(
    "z-index: 45",
  );

  // Its surface is the app's own opaque background: no scrim, no blur, so the
  // screen behind is replaced rather than dimmed.
  const surface = ruleBlock(shell, ".phone-search-surface {");
  expect(surface).toContain("position: absolute");
  expect(surface).toContain("inset: 0");
  expect(surface).toContain("background: var(--background)");
  expect(surface).toContain("pointer-events: auto");
  expect(surface).not.toContain("--scrim");
  expect(surface).not.toContain("backdrop-filter");
  expect(overlay).not.toContain("--scrim");
  expect(shell, "no phone search backdrop survives").not.toContain(
    ".phone-search-backdrop",
  );

  // The page content runs edge to edge, with page padding instead of a
  // floating card: no border, no radius and no float shadow of its own.
  const results = ruleBlock(shell, ".phone-search-results {");
  expect(results).toContain("inset-inline: 0");
  expect(results).toContain("top: 0");
  expect(results, "the content stops just above the search bar").toContain(
    "var(--control-h) + var(--space-3)",
  );
  expect(results, "the page content clears the keyboard").toContain(
    "var(--keyboard-inset, 0px) + var(--space-3)",
  );
  expect(results).toContain("var(--gutter) + max(var(--safe-area-inset-top)");
  // The page scrolls as one surface, so its heading, chips and results travel
  // together on a short phone or at enlarged text instead of squeezing the
  // list between a fixed header and the bottom bar.
  expect(results, "the whole page scrolls").toContain("overflow-y: auto");
  expect(results).toContain("overscroll-behavior: contain");
  expect(results, "the page hides its scrollbar").toContain(
    "scrollbar-width: none",
  );
  const flow = ruleBlock(
    shell,
    ".phone-search-results > .search-results-pane,",
  );
  expect(flow, "the list and its status lines flow in the page").toContain(
    "flex: none",
  );
  expect(flow).toContain("min-height: auto");
  expect(flow).toContain("overflow: visible");
  expect(flow).toContain(".phone-search-results .choice-options {");
  for (const floating of [
    "border:",
    "border-radius:",
    "box-shadow:",
    "var(--card)",
  ])
    expect(
      results,
      `the page content is not a floating card (${floating})`,
    ).not.toContain(floating);

  // A dedicated page needs its own title, in the page heading's own type.
  const title = ruleBlock(shell, ".phone-search-title {");
  expect(title).toContain("font-family: var(--font-heading)");
  expect(title).toContain("font-size: var(--text-page)");
  expect(title).toContain("font-weight: 600");
  expect(title).toContain("letter-spacing: var(--tracking-heading)");
  expect(source).toContain('className="phone-search-title">Search</h1>');

  // Each record group is one grouped card drawn on its own rows, so the list
  // keeps its heading-plus-options shape and needs no wrapper element.
  const group = ruleBlock(choice, ".phone-search-results .choice-options {");
  expect(group, "category groups are spaced apart").toContain(
    "gap: var(--space-group)",
  );
  const row = ruleBlock(choice, ".phone-search-results .choice-option {");
  expect(row).toContain("background: var(--card)");
  expect(row).toContain("border-inline: var(--border-w) solid var(--border)");
  expect(row).toContain("border-bottom: var(--border-w) solid var(--border)");
  expect(row).toContain("border-radius: 0");
  expect(row).toContain("min-height: var(--row-h-data)");
  expect(row).toContain("padding: var(--surface-padding)");
  const first = ruleBlock(
    choice,
    ".phone-search-results .search-group-heading + .choice-option {",
  );
  expect(first, "the card's top edge is drawn by its first row").toContain(
    "border-top: var(--border-w) solid var(--border)",
  );
  expect(first).toContain("border-start-start-radius: var(--radius-surface)");
  expect(first).toContain("border-start-end-radius: var(--radius-surface)");
  const last = ruleBlock(
    choice,
    ".phone-search-results .choice-option:last-child {",
  );
  expect(last).toContain("border-end-start-radius: var(--radius-surface)");
  expect(last).toContain("border-end-end-radius: var(--radius-surface)");

  // The listbox holds groups only, and a group holds a heading and options
  // only: the card look must never add a node inside `role="group"`.
  const groupMarkup = source.slice(
    source.indexOf("groupedHits.map((group) => {"),
    source.indexOf("{chips}"),
  );
  expect(
    groupMarkup,
    "a group paints nothing but its heading and rows",
  ).not.toContain('className="search-group-card"');
  expect(groupMarkup).toContain('role="presentation"');
  expect(groupMarkup).toContain('role="option"');

  // Clearing the words and leaving the page are separate controls, so clearing
  // never closes the page. The inline one wears both hooks: the shared enter
  // animation and the pill's own 32px sizing.
  expect(source).toContain('aria-label="Clear search"');
  expect(source).toContain('className="ui-search-clear phone-search-clear"');
  expect(source).toContain('aria-label="Exit search"');
  expect(source).toContain('aria-label="Search"');
});

test("a work page's save bar moves the phone search circle out of its corner", () => {
  const shell = readSource("..", "components", "shell.css");

  // The save bar paints at z-index 20 and the circle at 25, so the circle would
  // sit on top of Save and Cancel unless its host leaves while the bar is on
  // screen. Only a bar on the page the person is looking at counts: a hidden or
  // inert layer keeps its own bar in the DOM. Whitespace is compared away
  // because the selector wraps at whatever width the formatter picks.
  const phone = mediaBlocks(shell, "@media (width < 768px)").join("\n");
  const tight = phone.replace(/\s+/g, "");
  expect(tight, "a visible save bar hides the circle's host").toContain(
    ".app-shell-col:has(.shell-main.work-page-actions:not([hidden],[hidden]*,[inert],[inert]*)).mobile-search-host{display:none",
  );
});

test("the phone register row holds the List/Board switch beside the Filter or Sort button", () => {
  const screens = readSource("..", "styles", "screens.css");

  // One row, one centre line: both controls share the toolbar's baseline and
  // wrap instead of pushing the page sideways.
  const toolbar = anchoredRuleBlock(screens, /^\.register-toolbar \{/m);
  expect(toolbar.length, "the toolbar keeps its own rule").toBeGreaterThan(0);
  expect(toolbar).toContain("flex-wrap: wrap");
  expect(toolbar).toContain("align-items: center");
  expect(toolbar).toContain("gap: var(--space-inline)");

  // Phone starts the row with the switch and ends it with the compact Filter
  // or Sort button, clamped to the row's width at 320px and 150% text scale.
  const phoneRules = mediaBlocks(screens, "@media (width < 768px)").join("\n");
  expect(phoneRules.length, "the phone block is still there").toBeGreaterThan(
    0,
  );
  expect(
    phoneRules,
    "the switch starts the page row and the button ends it",
  ).toContain(
    ".register-toolbar:has(> .register-view-control) {\n    justify-content: space-between;",
  );
  expect(phoneRules, "the switch never outgrows the row").toContain(
    ".register-toolbar > .register-view-control {\n    max-width: 100%;",
  );
  expect(
    phoneRules,
    "a register without a switch keeps the button on the heading row",
  ).toContain(
    ".register-heading > .register-filter-button {\n    margin-inline-start: auto;",
  );

  // The View row the phone sheet used to hold left with its classes.
  expect(screens).not.toContain(".register-sheet-view");
  expect(screens).not.toContain(".register-sheet-label");
});

test("the phone drawer owns ONE navigation circle at the page toggle's own spot", () => {
  const shell = readSource("..", "components", "shell.css");
  const source = readSource("app-shell.tsx");
  const flat = (css: string) => css.replace(/\s+/g, " ");
  const topInset =
    "calc( var(--surface-padding) + max(var(--safe-area-inset-top), var(--chrome-top-inset)) )";

  // The drawer header leads with the Close circle and puts the company pill to
  // its right, so no second `panel-left` circle can appear beside it.
  const header = source.slice(
    source.indexOf('className="shell-drawer-header"'),
  );
  const closeAt = header.indexOf("shell-drawer-close");
  const companyAt = header.indexOf('className="shell-company-control"');
  expect(closeAt, "the drawer header holds the Close circle").toBeGreaterThan(
    -1,
  );
  expect(companyAt, "the drawer header holds the company pill").toBeGreaterThan(
    closeAt,
  );
  expect(header).toContain('aria-label="Close navigation"');
  expect(header).toContain('title="Close navigation"');

  // The page's own trigger gives the spot up while the drawer owns it, so the
  // two circles are never painted side by side.
  expect(source).toContain(
    'className="mobile-shell-circle mobile-nav-trigger"',
  );
  expect(shell).toContain(
    ".app-shell-col:is([data-active], .drawer-moving) .mobile-nav-trigger,",
  );
  // One grouped hide rule covers the page frame's own open state, an open
  // drawer and an opening edge swipe. Base UI registers
  // `--drawer-swipe-progress` at runtime without inheritance
  // (`CSS.registerProperty`) on the shell column, so the trigger can never read
  // it: a progress-based fade would evaluate to `1` and paint a second circle
  // out of thin air on the first pixel of an opening swipe.
  const hidden = ruleBlock(
    shell,
    ".app-shell-col:is([data-active], .drawer-moving) .mobile-nav-trigger,",
  );
  expect(hidden, "the trigger steps aside while the drawer is open").toContain(
    "body:has(.shell-nav-drawer[data-open]) .mobile-nav-trigger,",
  );
  expect(
    hidden,
    "the trigger steps aside as soon as an opening swipe begins",
  ).toContain(
    ".app-shell-root:has(.shell-nav-swipe-area[data-swiping]) .mobile-nav-trigger",
  );
  expect(hidden).toContain("opacity: 0");
  expect(hidden).toContain("pointer-events: none");
  expect(
    hidden,
    "the trigger reads no swipe token it cannot inherit",
  ).not.toContain("--drawer-swipe-progress");
  expect(
    hidden,
    "the trigger keeps the circle's own quick fade instead of snapping",
  ).not.toContain("transition: none");

  // A dismissing swipe keeps the trigger hidden until the drawer has closed.
  const closingSwipe = ruleBlock(
    shell,
    "body:has(.shell-nav-drawer[data-swiping]) .mobile-nav-trigger {",
  );
  expect(closingSwipe).toContain("opacity: 0");
  expect(closingSwipe).toContain("transition: none");

  // The drawer header starts on the page header's exact top and start insets,
  // so the one circle never jumps as the drawer takes over. Both headers own
  // more than one rule, so read the one that carries the padding.
  const withPadding = (selector: string) =>
    flat(
      ruleBlocks(shell, selector).find((block) => block.includes("padding:")) ??
        "",
    );
  const drawerHeader = withPadding(".shell-drawer-header {");
  const pageHeader = withPadding(".mobile-shell-header {");
  expect(
    drawerHeader,
    "the drawer header starts on the page header's line",
  ).toContain(topInset);
  expect(pageHeader).toContain(topInset);
  expect(
    drawerHeader,
    "the drawer header starts on the page header's column",
  ).toContain("max(var(--gutter), var(--safe-area-inset-left))");
  expect(pageHeader).toContain(
    "max(var(--gutter), var(--safe-area-inset-left))",
  );

  // The one circle is the page toggle's own 44px circle.
  const close = ruleBlock(shell, '.shell-drawer-close[data-slot="button"] {');
  expect(close).toContain("width: var(--control-h)");
  expect(close).toContain("height: var(--control-h)");
  expect(close).toContain("flex-shrink: 0");
  expect(close).toContain("border-radius: var(--radius-full)");
  expect(close).toContain(
    "border: var(--border-w) solid var(--sidebar-border)",
  );

  // The pill centres on the circle's axis without ever moving it: their shared
  // row is exactly one circle tall.
  const pillRow = flat(
    ruleBlock(shell, ".shell-drawer-header .shell-company-control {"),
  );
  expect(pillRow).toContain("height: var(--control-h)");
  expect(pillRow).toContain("align-items: center");

  // The `panel-left` band morphs instead of snapping on and off.
  const band = ruleBlock(shell, ".sidebar-icon-fill {");
  expect(band, "the band stays in the SVG").not.toContain("display: none");
  expect(band).toContain("opacity: 0");
  expect(band).toContain("transform: scaleX(0)");
  expect(band).toContain("transform-origin: 3px 12px");
  const filled = ruleBlock(shell, '.sidebar-icon-fill[data-open="true"],');
  expect(filled).toContain("opacity: 1");
  expect(filled).toContain("transform: scaleX(1)");
  const drawerBand = ruleBlock(
    shell,
    ".shell-nav-drawer[data-open]:not([data-starting-style]):not(",
  );
  expect(drawerBand).toContain(".shell-drawer-close");
  expect(drawerBand).toContain("opacity: 1");
  expect(drawerBand).toContain("transform: scaleX(1)");
});

test("the phone drawer lifts the page into a floating rounded card", () => {
  const shell = readSource("..", "components", "shell.css");
  const phone = mediaBlocks(shell, "@media (width < 768px)").join("\n");
  /** Whitespace away: the formatter wraps these rules at its own width. */
  const tight = (css: string) => css.replace(/\s+/g, "");

  // The card tracks the finger from its own left edge and shrinks around that
  // same edge, so the left edge never drifts off the drawer's width and the
  // page's `rect.x` stays the exact translate distance the UI tests measure. At
  // rest it carries no transform at all, so `position: fixed` descendants keep
  // the viewport as their containing block.
  const card =
    ruleBlocks(phone, ".app-shell-col {").find((block) =>
      block.includes("transform-origin"),
    ) ?? "";
  expect(card.length, "the phone page keeps its own card rule").toBeGreaterThan(
    0,
  );
  expect(tight(card)).toContain("overflow:hidden");
  expect(tight(card)).toContain("transform:none;transform-origin:leftcenter;");
  // Only the lift animates: the corners and the shadow swap in one frame, so no
  // sliver of a half-rounded card is ever painted.
  expect(
    /transition:\s*([^;]+);/.exec(card)?.[1].replace(/\s+/g, ""),
    "the card never transitions its corners or its shadow",
  ).toBe("transformvar(--duration-navigation)var(--ease-drawer)");

  // Every state that lifts the card rounds all four corners at once to the
  // navigation radius and hands it the drawer's own elevation.
  const lifted = ruleBlock(phone, ".app-shell-col[data-active],");
  expect(tight(lifted), "an open, moving or swiped page is the card").toContain(
    ".app-shell-col[data-active],.app-shell-col.drawer-moving,.app-shell-root:has(.shell-nav-swipe-area[data-swiping]).app-shell-col{border-radius:var(--radius-navigation);box-shadow:var(--shadow-drawer);",
  );

  // The paused page rests under a light veil instead of a heavy scrim, so it
  // stays crisp above the sidebar.
  const veil = ruleBlock(phone, ".app-shell-col::after {");
  expect(tight(veil), "the card carries the page veil").toContain(
    "background:var(--drawer-page-veil)",
  );
  expect(tight(veil)).toContain("opacity:0");
  expect(tight(veil)).toContain(
    "transition:opacityvar(--duration-navigation)var(--ease-drawer)",
  );
  // The veil cannot read the swipe token: Base UI registers
  // `--drawer-swipe-progress` at runtime without inheritance
  // (`CSS.registerProperty`), so its pseudo-element always saw `0` and a
  // progress-tied opacity left the veil dead for the whole gesture. The lifted
  // card paints the veil plain and the opacity transition carries it in and out.
  const veilState = ruleBlock(phone, ".app-shell-col[data-active]::after {");
  expect(tight(veilState), "the lifted card paints the veil").toContain(
    "opacity:1;",
  );
  expect(
    tight(veilState) + tight(veil),
    "the veil never reads a token its pseudo-element cannot inherit",
  ).not.toContain("--drawer-swipe-progress");
  expect(
    tight(
      ruleBlock(
        phone,
        ".app-shell-root:has(.shell-nav-swipe-area[data-swiping]) .app-shell-col {",
      ),
    ),
    "the swipe never re-aims the veil",
  ).not.toContain("::after");

  // Forced colors drops shadows, so the floating card keeps an edge of its own.
  expect(phone, "the card keeps a forced-colors edge").toContain(
    "@media (forced-colors: active)",
  );
  const forced = ruleBlock(
    phone.slice(phone.indexOf("@media (forced-colors: active)")),
    ".app-shell-col[data-active],",
  );
  expect(tight(forced)).toContain("outline:var(--border-w)solidCanvasText");

  // The drawer's contents own the tap entrance and exit. The popup itself never
  // starts transformed, so the swipe area always measures its full width as the
  // closed offset, and its own transition glides a released swipe's last
  // parallax pixels away instead of snapping them.
  const drawer = ruleBlock(shell, ".shell-nav-drawer {");
  expect(drawer, "the drawer keeps its own rule").toContain(
    "container: phone-drawer / inline-size",
  );
  expect(
    tight(drawer),
    "the popup itself never starts transformed",
  ).not.toContain("transform:");
  expect(tight(drawer)).toContain(
    "transition:transformvar(--duration-navigation)var(--ease-drawer),visibilityvar(--duration-navigation)",
  );

  // The exit only hides the drawer: no transform transition, so a released
  // opening swipe keeps its last drift pixels on the drawer's own transition, a
  // cancelled swipe leaves no residual offset, and a swipe that dismissed the
  // drawer stays parked where the finger let go until the drawer hides.
  const exit = ruleBlock(shell, ".shell-nav-drawer[data-ending-style] {");
  expect(tight(exit), "the exit only hides the drawer").toContain(
    "visibility:hidden;transition:visibilityvar(--duration-navigation);",
  );
  expect(
    tight(exit),
    "the exit never transitions the drawer's transform",
  ).not.toContain("transform");
  expect(
    tight(
      ruleBlock(
        shell,
        ".shell-nav-drawer[data-swipe-dismiss][data-ending-style] {",
      ),
    ),
    "a dismissed swipe stays parked at its release offset",
  ).toContain("transform:translate3d(var(--drawer-swipe-movement-x,0px),0,0);");

  const content = ruleBlock(shell, ".shell-drawer-content {");
  expect(tight(content), "the wrapper rests untransformed").toContain(
    "opacity:1;transform:none;transform-origin:leftcenter;",
  );
  expect(tight(content)).toContain(
    "transition:transformvar(--duration-navigation)var(--ease-drawer),opacityvar(--duration-navigation)var(--ease-drawer)",
  );

  const entrance = ruleBlock(
    shell,
    ".shell-nav-drawer:is([data-starting-style], [data-ending-style])",
  );
  expect(tight(entrance), "the contents step in and brighten").toContain(
    "opacity:0.45;transform:translate3d(-16px,0,0)scale(0.97);",
  );

  // An opening edge swipe drifts the drawer itself a step behind the card. Base
  // UI registers the movement token at runtime without inheritance
  // (`CSS.registerProperty`) on the drawer, so reading it on the content
  // wrapper would always yield `0px`.
  const drift = ruleBlock(
    shell,
    "body:has(.shell-nav-swipe-area[data-swiping])",
  );
  expect(tight(drift)).toContain(".shell-nav-drawer[data-swiping]{");
  expect(tight(drift), "the drift reads the token on the drawer").toContain(
    "calc(var(--drawer-swipe-movement-x,0px)*0.08)",
  );
  expect(
    tight(drift),
    "the drift never reaches for the content wrapper",
  ).not.toContain(".shell-drawer-content");

  // Reduced motion drops every fade and every parallax, and keeps the sidebar
  // fully painted behind a card that no longer moves.
  const reduced = mediaBlocks(
    shell,
    "@media (prefers-reduced-motion: reduce)",
  ).join("\n");
  expect(reduced.length, "reduced motion keeps its block").toBeGreaterThan(0);
  const reducedTight = tight(reduced);
  expect(
    reducedTight,
    "reduced motion stops the drawer, the card and the veil",
  ).toContain(
    '.shell-nav-drawer,.shell-drawer-content,.shell-drawer-scrim,.app-shell-col,.app-shell-col::after,.sidebar-icon-fill,.shell-drawer-close[data-slot="button"]{transition:none;',
  );
  expect(reducedTight, "reduced motion drops the swipe parallax").toContain(
    "body:has(.shell-nav-swipe-area[data-swiping]).shell-nav-drawer[data-swiping]{transform:none;",
  );
  expect(reducedTight, "reduced motion keeps the sidebar painted").toContain(
    ".shell-nav-drawer:is([data-starting-style],[data-ending-style]).shell-drawer-content{opacity:1;transform:none;",
  );
  expect(
    reducedTight,
    "reduced motion hides the drawer without holding it for the exit delay",
  ).toContain(".shell-nav-drawer[data-ending-style]{transition:none;");
});

test("the phone drawer scrolls the whole sidebar with no scrollbar line", () => {
  const shell = readSource("..", "components", "shell.css");
  /** Whitespace away: the formatter wraps these rules at its own width. */
  const tight = (css: string) => css.replace(/\s+/g, "");

  // The drawer is the phone's only scroll container, and its scrollbar chrome
  // is hidden so no line is drawn down its edge. Touch, wheel and keyboard
  // scrolling are untouched by that.
  const drawer = anchoredRuleBlock(shell, /^\.shell-nav-drawer \{/m);
  expect(drawer, "the drawer keeps its own rule").toContain("overflow-y: auto");
  expect(tight(drawer), "the drawer hides its scrollbar").toContain(
    "scrollbar-width:none;",
  );
  expect(tight(drawer), "the drawer hides its scrollbar").not.toContain(
    "scrollbar-width:thin;",
  );
  expect(
    tight(ruleBlock(shell, ".shell-nav-drawer::-webkit-scrollbar,")),
    "the drawer hides the webkit scrollbar",
  ).toContain("display:none;");

  // The list inside the drawer never scrolls on its own: it grows with its rows
  // and the drawer carries the scroll, footer and all.
  const list = ruleBlock(shell, ".shell-nav-drawer .shell-navigation {");
  expect(tight(list), "the drawer's list grows with its rows").toContain(
    "flex:10auto;",
  );
  expect(tight(list), "the drawer's list has no inner scroller").toContain(
    "overflow-y:visible;",
  );
  expect(tight(list), "the drawer's list hides its scrollbar").toContain(
    "scrollbar-width:none;",
  );
  expect(tight(list), "the drawer's list never scrolls").not.toContain(
    "overflow-y:auto;",
  );

  // The wide desktop sidebar keeps the inner scroll and thin scrollbar of its
  // own navigation column.
  const desktop = tight(anchoredRuleBlock(shell, /^\.shell-navigation \{/m));
  expect(desktop, "the wide sidebar keeps its own scroll").toContain(
    "overflow-y:auto;",
  );
  expect(desktop, "the wide sidebar keeps its thin scrollbar").toContain(
    "scrollbar-width:thin;",
  );

  // Settings and Calculator ride in normal flow at the end of the drawer, so
  // the whole sidebar scrolls together instead of pinning a footer.
  const footer = ruleBlock(shell, ".shell-nav-drawer .shell-sidebar-footer {");
  expect(footer, "the drawer keeps its footer rule").toContain(
    "background: var(--sidebar)",
  );
  expect(tight(footer), "the drawer's footer is never pinned").not.toContain(
    "position:sticky;",
  );

  // The wrapper fills the drawer when the items fit and grows past it when they
  // do not, so the drawer's scroll range always covers the footer.
  const content = ruleBlock(shell, ".shell-drawer-content {");
  expect(tight(content), "the wrapper fills the drawer when it fits").toContain(
    "min-height:100%;",
  );
  expect(
    tight(content),
    "the wrapper grows past the drawer when the rows need more room",
  ).not.toContain("min-height:min-content;");
});

test("MetricStrip keeps its phone geometry fixed between loading and loaded figures", () => {
  const source = readSource("metric-strip.tsx");
  const strip = source.slice(source.indexOf('<dd className="metric-value">'));
  const stripEnd = strip.indexOf("</dd>");
  const value = strip.slice(0, stripEnd);

  // The unit rides beside the value in BOTH branches — outside the loading
  // ternary — so the loaded figure never widens the line the placeholder
  // left (the 47px PVC tubes phone jump).
  const ternaryAt = value.indexOf("{value === undefined ?");
  expect(
    ternaryAt,
    "MetricStrip renders a loading branch for an undefined value",
  ).toBeGreaterThan(0);
  const ternaryEnd = endOfBalanced(value, ternaryAt);
  expect(
    value.slice(ternaryAt, ternaryEnd),
    "the loading branch is a one-line skeleton bar",
  ).toContain('<Skeleton className="h-lh w-20 max-w-full md:w-28" />');
  const unitAt = value.indexOf('className="metric-unit"');
  expect(
    unitAt,
    "the unit span is a sibling of the loading/loaded branches, so both render it",
  ).toBeGreaterThan(ternaryEnd);

  // Phone gathers its notes on one line under the figures; a summary whose
  // metrics carry no note reserves the same line instead of dropping it.
  const notesTernaryAt = source.indexOf("{phoneNotes.length > 0 ?");
  expect(notesTernaryAt).toBeGreaterThan(0);
  expect(
    source.indexOf("metric-strip-notes metric-strip-notes-empty"),
    "the empty notes placeholder exists and renders when no metric carries a note",
  ).toBeGreaterThan(notesTernaryAt);

  const screens = readSource("..", "styles", "screens.css");
  const phoneSummary = mediaBlocks(screens, "@media (width < 768px)").find(
    (block) => block.includes(".register-summary .metric-strip-grid"),
  );
  expect(
    phoneSummary,
    "screens.css owns a phone block that styles the register summary grid",
  ).toBeDefined();
  // A fixed two-column grid gives every count the same row layout in the
  // skeleton and the loaded strip alike, so pairs never flip between wrap
  // and fit as figures arrive.
  const phoneGrid = ruleBlock(
    phoneSummary ?? "",
    ".register-summary .metric-strip-grid",
  );
  expect(phoneGrid).toContain(
    "grid-template-columns: repeat(2, minmax(0, 1fr))",
  );
  // The reserved line stays invisible but takes its space on phone, and the
  // base rule keeps it out of every other summary shape.
  const phoneNotes = ruleBlock(
    phoneSummary ?? "",
    ".register-summary .metric-strip-notes-empty",
  );
  expect(phoneNotes).toContain("visibility: hidden");
  expect(
    anchoredRuleBlock(screens, /^\.metric-strip-notes-empty\s*\{/m),
    "the base rule keeps the empty notes line out of every other summary shape",
  ).toContain("display: none");
});
