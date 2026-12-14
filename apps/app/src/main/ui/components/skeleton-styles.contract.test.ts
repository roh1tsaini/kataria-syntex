import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { expect, test } from "bun:test";
import { compile } from "tailwindcss";

/**
 * CSS-closure contracts for the loading system. The skeletons only hold the
 * screen still because every class they wear is styled by a stylesheet that
 * ships with the eager (statically imported) module graph: the lazy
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
 * a utility; it is a custom class that must be defined in the eager CSS. */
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

/** Every declaration block with the selector text that opened it, nested
 * `@media`/`@supports` rules included, so a rule can be checked by what it
 * targets instead of one exact source spelling. Comments are stripped first, so
 * a rule commented out of the CSS can never stand in for a live one. */
function cssRules(css: string): { selector: string; body: string }[] {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: { selector: string; body: string }[] = [];
  for (
    let open = clean.indexOf("{");
    open >= 0;
    open = clean.indexOf("{", open + 1)
  ) {
    const previous = Math.max(
      clean.lastIndexOf("}", open),
      clean.lastIndexOf("{", open - 1),
    );
    const selector = clean
      .slice(previous + 1, open)
      .replace(/\s+/g, " ")
      .trim();
    if (selector.startsWith("@")) continue;
    rules.push({
      selector,
      body: clean
        .slice(open + 1, endOfBalanced(clean, open) - 1)
        .replace(/\s+/g, " ")
        .trim(),
    });
  }
  return rules;
}

/** Rules that style the page column's geometry from the drawer's moving flag:
 * the `.drawer-moving` class `app-shell.tsx` toggles on the column and the
 * `data-drawer-moving` attribute it mirrors on the root are scanned together,
 * because a rule keyed on the attribute alone used to slip through the
 * class-only scan. */
function movingFlagGeometry(css: string): string[] {
  return cssRules(css)
    .filter((rule) =>
      /\.drawer-moving|\[data-drawer-moving/.test(rule.selector),
    )
    .filter((rule) =>
      /(?:^|[;{\s])(?:transform|border-radius|box-shadow)\s*:/.test(rule.body),
    )
    .map((rule) => rule.selector);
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

/** Every `.tsx` file under `root`, so a rule can be checked across screens. */
function walkSources(
  root: string,
  matches: (path: string) => boolean,
): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) {
      found.push(...walkSources(path, matches));
      continue;
    }
    if (entry.name.endsWith(".tsx") && matches(path)) {
      found.push(relative(MAIN_DIR, path));
    }
  }
  return found;
}

/** The declared body of one component, trimmed of the file around it. */
function functionBody(source: string, name: string): string {
  const start = source.indexOf(`export function ${name}(`);
  if (start < 0) return "";
  const next = source.indexOf("\nexport function ", start + 1);
  return source.slice(start, next < 0 ? undefined : next);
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
  "shell-boot-skeleton.tsx",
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
 * this list. They carry meaning for tests or scoping only: adding one here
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
  const skeletons = readSource("shell-boot-skeleton.tsx");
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
  expect(
    circle,
    "the circle rides above the page column it is a sibling of",
  ).toContain("z-index: var(--z-fab)");
  // One baseline for the whole bottom line: the circle and the primary action
  // both keep `--space-group` off the safe area, with no height compensation
  // between them, because both are the same `--control-h` box.
  expect(circle, "the circle sits on the shared bottom baseline").toContain(
    "bottom: calc(var(--space-group) + var(--safe-area-inset-bottom))",
  );
  expect(circle).not.toContain("var(--control-h-lg)");
  const action = ruleBlock(screens, ".page-primary-action {");
  expect(action, "the primary action keeps its own bottom offset").toContain(
    "bottom: calc(var(--space-group) + var(--safe-area-inset-bottom))",
  );
  expect(
    action,
    "the primary action is the same height as the circle it shares the line with",
  ).toContain("height: var(--control-h)");
  expect(
    action,
    "nothing on the bottom line compensates for a taller action",
  ).not.toContain("var(--control-h-lg)");

  // The Search page's bar keeps the circle's own slot, so opening search is a
  // horizontal morph with no vertical jump.
  const bar = ruleBlock(shell, ".phone-search-bar {");
  expect(bar.length, "the Search page owns one bottom bar").toBeGreaterThan(0);
  expect(bar).not.toContain("var(--control-h-lg)");
  expect(bar, "the bar floats above the soft keyboard").toContain(
    "var(--keyboard-inset, 0px) + var(--space-3)",
  );
  expect(bar).toContain(
    "grid-template-columns: minmax(0, 1fr) var(--control-h)",
  );
  expect(
    bar,
    "the pill and its Exit search stay inside the page surface",
  ).toContain("z-index: calc(var(--z-base) + 1)");

  // The closed pill hands the corner to the circle with a compositor-only
  // cross-fade: a clip mask over a backdrop-filtered pill re-rasterised the
  // blur on every frame, so the pill fades and slides out of that slot instead
  // and the circle blooms in behind it.
  const closedPill = ruleBlock(
    shell,
    '[data-phase="closed"] > .phone-search-pill {',
  );
  expect(closedPill, "the closed pill fades instead of clipping").toContain(
    "opacity: 0",
  );
  expect(closedPill, "the closed pill never shifts sideways").toContain(
    "transform: translate3d(calc(-1 * var(--space-2)), 0, 0)",
  );

  // The dead page-filter bar and its marked circle leave nothing behind.
  expect(shell).not.toContain("phone-page-search-bar");
  expect(shell).not.toContain('[data-active="true"]');

  // The capsule stops short of the circle at every width and text size.
  const fab = ruleBlock(screens, "--fab-max-w: calc(");
  expect(fab).toContain("var(--control-h) -");
  expect(fab).toContain("var(--space-inline)");

  // The folded primary action is the same 44px square as every other floating
  // circle, and its inline pad centres the glyph inside that exact box.
  const circlePad = ruleBlock(screens, "--fab-circle-pad: calc(");
  expect(
    circlePad,
    "the folded glyph centres on the shared control height",
  ).toContain(
    "(var(--control-h) - var(--fab-icon-size)) / 2 - var(--border-w)",
  );
  // The fold state sits outside the reduced-motion query, because reduced
  // motion removes the transition and never the folded state.
  const folded = ruleBlock(
    screens,
    '.mobile-primary-action-host[data-scroll-direction="down"]\n    .page-primary-action:not(:focus-visible) {',
  );
  expect(
    folded,
    "the folded action closes to the shared control height",
  ).toContain("width: var(--control-h)");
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
    "z-index: var(--z-search)",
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

  // A dedicated page needs its own title, in the page heading's own type and on
  // the page rung of the tracking ladder.
  const title = ruleBlock(shell, ".phone-search-title {");
  expect(title).toContain("font-family: var(--font-heading)");
  expect(title).toContain("font-size: var(--text-page)");
  expect(title).toContain("font-weight: 600");
  expect(title).toContain("letter-spacing: var(--tracking-page)");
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
  const source = readSource("app-shell.tsx");

  // The save bar paints at z-index 20 and the circle at 25, so the circle would
  // sit on top of Save and Cancel unless its host leaves while the bar is on
  // screen. `PhoneWorkActionsSync` mirrors the visible, non-inert bar onto
  // `[data-work-actions="true"]` on the page column and the shell root, so no
  // document-wide `:has()` scans `.shell-main` on every DOM mutation. The circle
  // is a sibling of the column now, so it answers the root flag.
  const phone = mediaBlocks(shell, "@media (width < 768px)").join("\n");
  const tight = phone.replace(/\s+/g, "");
  expect(tight, "a visible save bar hides the circle's host").toContain(
    '.app-shell-root[data-work-actions="true"].mobile-search-host{display:none;',
  );
  expect(source, "the shell syncs the work-actions flag").toContain(
    "PhoneWorkActionsSync",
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
  /** Whitespace away: the formatter wraps these rules at its own width. */
  const tight = (css: string) => css.replace(/\s+/g, "");
  const topInset =
    "calc( var(--surface-padding) + max(var(--safe-area-inset-top), var(--chrome-top-inset)) )";
  /** The phone's two chrome headers read one shared inset set, so the corner
   * circle lands on the same line for the page and the drawer. */
  const sharedTop = "var(--shell-header-padding-top)";
  expect(
    flat(
      ruleBlocks(shell, ".app-shell-root {").find((block) =>
        block.includes("--shell-header-padding-top"),
      ) ?? "",
    ),
    "the shell owns the one top inset both phone headers read",
  ).toContain(`--shell-header-padding-top: ${topInset}`);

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
  // The Close circle takes the shell's styled label, so it carries no native
  // `title` beside it and no second tooltip style can appear at that corner.
  expect(header).toContain("{...drawerCloseTooltip}");
  expect(header).not.toContain('title="Close navigation"');

  // The page's own circle no longer lives in the page column: it is pinned in
  // the shell layer beside it, so the sliding page travels under the circle
  // instead of burying it, and the two circles trade the spot on one boolean.
  expect(source).toContain(
    'className="mobile-shell-circle mobile-nav-trigger"',
  );
  expect(source).toContain('className="mobile-nav-host"');
  expect(
    source,
    "the pinned circle is rendered inside the shell body, before the page column",
  ).toContain("<PhoneNavigationTriggerHost");
  expect(
    source.indexOf("<Drawer.Indent"),
    "the page column comes after the pinned circle, so the tab order holds",
  ).toBeGreaterThan(source.indexOf("<PhoneNavigationTriggerHost"));
  const phone = mediaBlocks(shell, "@media (width < 768px)").join("\n");
  /** Whitespace away: the formatter wraps these rules at its own width. */
  const tightPhone = phone.replace(/\s+/g, "");
  const host = ruleBlock(phone, ".mobile-nav-host {");
  expect(host.length, "the pinned circle keeps its own box").toBeGreaterThan(0);
  expect(
    host,
    "the circle sits above the drawer and the sliding page",
  ).toContain("z-index: var(--z-nav)");
  expect(host).toContain("position: fixed");
  expect(
    tight(host),
    "the circle never moves off the page header's corner, and reads the same inset the drawer does",
  ).toContain(
    "left:var(--shell-header-padding-inline-start,max(var(--gutter),var(--safe-area-inset-left)))",
  );
  expect(
    flat(host),
    "the circle starts on the page header's own line",
  ).toContain(topInset);
  expect(host).toContain("width: var(--control-h)");
  expect(host).toContain("height: var(--control-h)");
  expect(host, "the box around the circle never takes a tap").toContain(
    "pointer-events: none",
  );
  expect(shell, "the wide layout hides the pinned circle").toContain(
    ".mobile-nav-host {\n  display: none;\n}",
  );
  expect(
    mediaBlocks(shell, "@media print").join("\n"),
    "print hides the pinned circle with the rest of the phone chrome",
  ).toContain(".mobile-nav-host");

  // The trigger paints in every state but the settled-open one, and its opacity
  // never transitions: a fade there is the frame the corner goes empty.
  const trigger = ruleBlock(phone, '.mobile-nav-trigger[data-slot="button"] {');
  expect(
    trigger.length,
    "the pinned trigger keeps its own rule",
  ).toBeGreaterThan(0);
  expect(trigger).toContain("opacity: 1");
  expect(trigger, "the circle itself stays clickable").toContain(
    "pointer-events: auto",
  );
  expect(
    /transition:\s*([^;]+);/.exec(trigger)?.[1].replace(/\s+/g, ""),
    "the pinned trigger keeps the family's own quick surface feedback and never fades its opacity",
  ).toBe(
    "background-colorvar(--duration-fast)var(--ease-out),border-colorvar(--duration-fast)var(--ease-out),colorvar(--duration-fast)var(--ease-out),box-shadowvar(--duration-fast)var(--ease-out)",
  );

  // Zero document-wide `body:has(...)` selectors: `app-shell.tsx` mirrors the
  // drawer's live flags onto `.app-shell-root` and `.shell-nav-drawer` on the
  // same frame so every phone interaction stays O(1) for style recalculation.
  const shellWithoutComments = shell.replace(/\/\*[\s\S]*?\*\//g, "");
  expect(
    shellWithoutComments,
    "no document-wide body:has() rules remain in shell.css",
  ).not.toMatch(/(?:^|[\s,+>~(])body:(?:not\()?:?has\(/);

  // The exact boolean the two circles hand each other: the drawer is fully out,
  // the page has landed on the drawer's width and no finger owns it.
  expect(
    tightPhone,
    "the pinned trigger gives the spot up only while the drawer is settled open, on one atomic frame",
  ).toContain(
    '.app-shell-root[data-drawer-settled="true"].mobile-nav-host.mobile-nav-trigger[data-slot="button"]{opacity:0;pointer-events:none;transition:none;-webkit-backdrop-filter:none;backdrop-filter:none;}',
  );
  expect(
    tightPhone,
    "the drawer's Close takes the same spot on that one boolean, with no fade and no second flag, inside the phone block",
  ).toContain(
    '.shell-nav-drawer[data-settled="true"].shell-drawer-close[data-slot="button"]{opacity:1;-webkit-backdrop-filter:var(--navigation-control-backdrop-filter);backdrop-filter:var(--navigation-control-backdrop-filter);}',
  );
  // A work page's Back circle travels the corner with the page, so the drawer's
  // Close is gated on the settled flag there too: no rule may paint it mid-slide
  // and stack a second frosted circle on the same pixels.
  expect(
    cssRules(shell).filter(
      (rule) =>
        rule.selector.includes('[data-has-back="true"]') &&
        !rule.selector.includes(':not([data-has-back="true"])') &&
        rule.selector.includes(".shell-drawer-close"),
    ),
    "a work page paints one circle at a time",
  ).toEqual([]);
  // Every other state leaves the drawer's Close invisible, so exactly one circle
  // is painted on every frame of an open, a close and an edge swipe.
  const closeDefault =
    ruleBlocks(shell, '.shell-drawer-close[data-slot="button"] {').find(
      (block) => block.includes("opacity: 0"),
    ) ?? "";
  expect(
    closeDefault,
    "the drawer's Close is hidden until the drawer is settled open",
  ).toContain("opacity: 0");
  expect(
    closeDefault,
    "the hidden Close still takes the tap that dismisses the drawer",
  ).toContain("pointer-events: auto");
  // The band fills from the drawer's own state as well as the trigger's
  // `aria-expanded`, so a drawer opened by an edge swipe hands over the filled
  // glyph the drawer's Close wears.
  expect(
    tightPhone,
    "the pinned circle fills its band from the drawer's own state",
  ).toContain(
    '.app-shell-root[data-drawer-band="true"].mobile-nav-trigger.sidebar-icon-fill{opacity:1;transform:scaleX(1);}',
  );
  // Reduced motion stops the pinned circle too. Its own rules sit above that
  // block, so the rule names each state it can wear: an entry in the shared
  // reduced-motion block above would lose on order and leave it animating.
  const pinnedReduced =
    mediaBlocks(shell, "@media (prefers-reduced-motion: reduce)")
      .find((block) => block.includes(".mobile-nav-host"))
      ?.replace(/\s+/g, "") ?? "";
  expect(
    pinnedReduced,
    "reduced motion stops the pinned circle in every state it can wear",
  ).toContain(
    '.mobile-nav-host.mobile-nav-trigger[data-slot="button"],.mobile-nav-host[data-search-open="true"].mobile-nav-trigger[data-slot="button"],.mobile-nav-host[data-search-handoff="true"]:not([data-search-open="true"]).mobile-nav-trigger[data-slot="button"]',
  );

  // The drawer's Close and the pinned page toggle are one circle in one spot, so
  // both wear the family's frosted glass token for token: the swap never
  // repaints the corner. The extra `data-drawer-owns-corner` hand-off flag that
  // used to repaint the pinned circle in the drawer's own row tones is gone;
  // the two circles are a plain boolean complement of the settled state.
  expect(
    source,
    "the shell no longer hands the corner over with a third flag",
  ).not.toContain("data-drawer-owns-corner");
  expect(
    shell,
    "no rule still reads the removed corner-owner flag",
  ).not.toContain("data-drawer-owns-corner");
  /** The declarations of a rule, with its selector and layout whitespace gone. */
  const body = (block: string) =>
    block.slice(block.indexOf("{")).replace(/\s+/g, "");
  const circleRule = ruleBlock(
    shell,
    '.mobile-shell-circle[data-slot="button"] {',
  );
  const closeRule = ruleBlock(
    shell,
    '.shell-drawer-close[data-slot="button"] {',
  );
  expect(circleRule.length, "the circle keeps its own rule").toBeGreaterThan(0);
  expect(closeRule.length, "the Close keeps its own rule").toBeGreaterThan(0);
  for (const declaration of [
    "border: var(--border-w) solid var(--navigation-control-border);",
    "border-radius: var(--radius-full);",
    "background: var(--card);",
    "background-clip: padding-box;",
    "color: var(--foreground);",
    "box-shadow: var(--shadow-control);",
  ]) {
    expect(circleRule, `the circle family wears ${declaration}`).toContain(
      declaration,
    );
    expect(closeRule, `the drawer's Close wears ${declaration}`).toContain(
      declaration,
    );
  }
  expect(
    body(ruleBlock(shell, '.shell-drawer-close[data-slot="button"]:hover {')),
    "the Close hovers exactly like the family's circles",
  ).toBe(
    body(ruleBlock(shell, '.mobile-shell-circle[data-slot="button"]:hover {')),
  );
  expect(
    body(ruleBlock(shell, '.shell-drawer-close[data-slot="button"]:active {')),
    "the Close presses exactly like the family's circles",
  ).toBe(
    body(ruleBlock(shell, '.mobile-shell-circle[data-slot="button"]:active {')),
  );
  expect(
    tight(shell),
    "the Close turns the same glass on where backdrop blur works",
  ).toContain(
    '.shell-drawer-close[data-slot="button"]{-webkit-backdrop-filter:var(--navigation-control-backdrop-filter);backdrop-filter:var(--navigation-control-backdrop-filter);background:var(--navigation-control-surface);box-shadow:var(--shadow-glass);}',
  );
  expect(
    tight(shell),
    "the Close hovers and presses on the family's neutral glass, never the drawer's rows",
  ).toContain(
    '.shell-drawer-close[data-slot="button"]:hover{background:var(--navigation-control-hover);}',
  );
  for (const rule of cssRules(shell).filter((rule) =>
    rule.selector.includes(".shell-drawer-close"),
  )) {
    expect(
      rule.body,
      `\`${rule.selector}\` never wears the drawer's own row tones`,
    ).not.toMatch(/--sidebar-(?:border|hover|pressed)/);
  }
  // The base rule, the hover and the press land in that order, so a press always
  // outranks the hover it started from.
  const closeBaseAt = tight(shell).indexOf(
    '.shell-drawer-close[data-slot="button"]{',
  );
  const closeHoverAt = tight(shell).indexOf(
    '.shell-drawer-close[data-slot="button"]:hover{',
  );
  const closeActiveAt = tight(shell).indexOf(
    '.shell-drawer-close[data-slot="button"]:active{',
  );
  expect(closeBaseAt, "the Close's base rule is there to read").toBeGreaterThan(
    -1,
  );
  expect(closeHoverAt).toBeGreaterThan(closeBaseAt);
  expect(closeActiveAt).toBeGreaterThan(closeHoverAt);
  expect(
    tightPhone,
    "a tap on the circle's spot mid-open falls through to the drawer's Close",
  ).toContain(
    '.app-shell-root:is([data-drawer-open="true"],[data-drawer-swiping]).mobile-nav-host.mobile-nav-trigger[data-slot="button"]{pointer-events:none;}',
  );
  // The open state belongs to the whole family and restates the resting glass,
  // so the pinned circle needs no exclusion of its own and a press takes the
  // family's one neutral step deeper on every member - the pinned circle and the
  // drawer's Close included. Neither wears the drawer's own row fill, and the
  // old blue `--navigation-control-active` repaint is gone from the tokens.
  expect(
    tightPhone,
    "the pinned circle carries no drawer-row press of its own",
  ).not.toContain('.mobile-nav-trigger[data-slot="button"]:active{');
  expect(
    tightPhone,
    "the pinned circle never wears the removed blue open state",
  ).not.toContain("--navigation-control-active");
  // Phone Search fades the pinned circle out on the morph's exit curve, dropping
  // its blur with it on the hidden `opacity: 0` state, and only times the return:
  // the circle comes back as the frosted glass it left as, so no opaque `--card`
  // fill snaps to glass on the way in.
  expect(
    tightPhone,
    "Search fades the pinned circle out on the morph's own curve",
  ).toContain(
    '.mobile-nav-host[data-search-open="true"].mobile-nav-trigger[data-slot="button"]{opacity:0;transform:scale(0.95);pointer-events:none;-webkit-backdrop-filter:none;backdrop-filter:none;transition:background-colorvar(--duration-fast)var(--ease-out),border-colorvar(--duration-fast)var(--ease-out),colorvar(--duration-fast)var(--ease-out),box-shadowvar(--duration-fast)var(--ease-out),opacityvar(--duration-morph-exit)var(--ease-morph),transformvar(--duration-morph-exit)var(--ease-morph);}',
  );
  const handoff = cssRules(shell).filter(
    (rule) =>
      rule.selector.startsWith(
        '.mobile-nav-host[data-search-handoff="true"]',
      ) && rule.selector.includes('.mobile-nav-trigger[data-slot="button"]'),
  );
  expect(handoff.length, "the Search handoff keeps one timing rule").toBe(1);
  expect(
    handoff[0].body,
    "the handoff only times the return: no opaque fill and no blur pause",
  ).not.toMatch(
    /(?:^|[;{\s])(?:background|backdrop-filter|-webkit-backdrop-filter)\s*:/,
  );
  expect(handoff[0].body).toContain("transition-property: background-color");
  expect(
    handoff[0].body,
    "the handoff keeps the morph-open curve for the fade and the scale",
  ).toContain(
    "transition-duration: var(--duration-fast), var(--duration-fast), var(--duration-fast), var(--duration-fast), var(--duration-morph-open), var(--duration-morph-open);",
  );
  // The flag only ever styles controls: it carries no geometry of its own in
  // either spelling `app-shell.tsx` writes it in - the `[data-drawer-moving]`
  // attribute on the root and the `.drawer-moving` class on the page column - so
  // dropping it can never start a second, phantom transition. Scanning both
  // closes the blind spot a class-only check left for attribute-keyed rules.
  expect(
    movingFlagGeometry(shell),
    "no moving flag styles the page's geometry",
  ).toEqual([]);

  // Phone Search morphs the pinned circle in lockstep with the header controls
  // and the floating action: the handoff dataset is mirrored onto its host.
  const choice = readSource("..", "components", "choice-page.tsx");
  expect(
    choice,
    "Phone Search hands the slot to the pinned circle too",
  ).toContain(
    'const navHost = document.querySelector<HTMLElement>(".mobile-nav-host");',
  );
  expect(choice).toContain(
    'if (navHost) navHost.dataset.searchHandoff = "true";',
  );
  expect(choice).toContain("delete navHost.dataset.searchHandoff;");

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
  // The drawer popup is portaled to the body, so its header reads the `:root`
  // tokens with the expression spelled out as a fallback: a host or a skin that
  // unsets one still lands the Close circle on the page toggle's pixel.
  expect(
    tight(drawerHeader),
    "the drawer header starts on the page header's line, with a safe fallback",
  ).toContain(
    "var(--shell-header-padding-top,calc(var(--surface-padding)+max(var(--safe-area-inset-top),var(--chrome-top-inset))))",
  );
  expect(pageHeader).toContain(sharedTop);
  const sharedStart = "var(--shell-header-padding-inline-start)";
  expect(
    tight(drawerHeader),
    "the drawer header starts on the page header's column, with a safe fallback",
  ).toContain(
    "var(--shell-header-padding-inline-start,max(var(--gutter),var(--safe-area-inset-left)))",
  );
  expect(pageHeader).toContain(sharedStart);
  expect(
    flat(
      ruleBlocks(shell, ".app-shell-root {").find((block) =>
        block.includes("--shell-header-padding-inline-start"),
      ) ?? "",
    ),
    "the shell owns the one start inset both phone headers read",
  ).toContain(
    "--shell-header-padding-inline-start: max( var(--gutter), var(--safe-area-inset-left) )",
  );

  // The one circle is the page toggle's own 44px circle, down to the hairline
  // the page's frosted circles wear.
  const close = ruleBlock(shell, '.shell-drawer-close[data-slot="button"] {');
  expect(close).toContain("width: var(--control-h)");
  expect(close).toContain("height: var(--control-h)");
  expect(close).toContain("flex-shrink: 0");
  expect(close).toContain("border-radius: var(--radius-full)");
  expect(close).toContain(
    "border: var(--border-w) solid var(--navigation-control-border)",
  );

  // The pill centres on the circle's axis without ever moving it: their shared
  // row is exactly the pill's height (one circle, or the taller pill at
  // enlarged text), so the sticky header and the drawer's scroll padding both
  // measure the same box the pill paints in.
  const pillRow = flat(
    ruleBlock(shell, ".shell-drawer-header .shell-company-control {"),
  );
  expect(pillRow).toContain(
    "height: max(var(--control-h), var(--company-pill-h))",
  );
  expect(pillRow).toContain("align-items: center");

  // The header sits on the popup, above the body that scrolls, so the body's
  // edge fade can never reach the Close circle or the company pill, and no row
  // ever passes under the header.
  const drawerHeaderRule = flat(ruleBlock(shell, ".shell-drawer-header {"));
  expect(drawerHeaderRule, "the header paints the drawer's own fill").toContain(
    "background: var(--sidebar)",
  );
  expect(
    drawerHeaderRule,
    "the header keeps every row below it instead of over them",
  ).not.toContain("position: sticky");
  const drawerBodyRule = flat(ruleBlock(shell, ".shell-drawer-scroll {"));
  expect(
    drawerBodyRule,
    "the drawer body is the one scroll container",
  ).toContain("overflow-y: auto");
  expect(
    drawerBodyRule,
    "the body leaves the fade band its own inset",
  ).not.toContain("scroll-padding");

  // The `panel-left` band morphs instead of snapping on and off.
  const band = ruleBlock(shell, ".sidebar-icon-fill {");
  expect(band, "the band stays in the SVG").not.toContain("display: none");
  expect(band).toContain("opacity: 0");
  expect(band).toContain("transform: scaleX(0)");
  expect(band).toContain("transform-origin: 3px 12px");
  const filled = ruleBlock(shell, '.sidebar-icon-fill[data-open="true"],');
  expect(filled).toContain("opacity: 1");
  expect(filled).toContain("transform: scaleX(1)");
  // The band rule and the handoff above share their first line, so read the one
  // that paints the glyph's band.
  const drawerBand =
    ruleBlocks(
      shell,
      ".shell-nav-drawer[data-open]:not([data-starting-style]):not(",
    ).find((block) => block.includes(".sidebar-icon-fill")) ?? "";
  expect(drawerBand).toContain(".shell-drawer-close");
  expect(drawerBand).toContain("opacity: 1");
  expect(drawerBand).toContain("transform: scaleX(1)");
});

test("the phone header owns Calculator as one more circle of its own family", () => {
  const shell = readSource("..", "components", "shell.css");
  const globals = readSource("..", "globals.css");
  const source = readSource("app-shell.tsx");
  /** Whitespace away: the formatter wraps these rules at its own width. */
  const tight = (css: string) => css.replace(/\s+/g, "");

  // The top-right trigger is a plain `.mobile-shell-circle` in the header's own
  // controls, so the frosted fill, the hairline edge, the fast press feedback,
  // the open state and the Search hide and handoff fallbacks all come from that
  // one family. It never names itself in CSS, so it cannot drift from them.
  const headerStart = source.indexOf('className="mobile-header-controls"');
  const header = source.slice(
    headerStart,
    source.indexOf("</header>", headerStart),
  );
  expect(header, "the phone header holds Calculator").toContain(
    'className="mobile-shell-circle mobile-calculator-trigger"',
  );
  expect(header, "Calculator is the header's own circle").toContain(
    'variant="outline"',
  );
  expect(header).toContain('size="icon"');
  expect(header).toContain('shape="circle"');
  // The circle opens a page of the shell, never a popup: one name for each
  // direction, so a thumb that lands on it a second time hears `Close
  // calculator` and reads an X in the same frame.
  expect(header, "the closed circle is named Calculator").toMatch(
    /aria-label=\{\s*calculatorPageOpen\s*\?\s*"Close calculator"\s*:\s*"Calculator"\s*\}/,
  );
  expect(source, "the styled label follows the same two names").toMatch(
    /useTooltip\(\s*calculatorPageOpen\s*\?\s*"Close calculator"\s*:\s*"Calculator",?\s*\)/,
  );
  expect(header, "the circle keeps no native title").not.toMatch(/title=/);
  // The popup contract left with the dialog it announced: this trigger has no
  // `aria-haspopup`, because what it opens is a page of the shell.
  expect(header, "the trigger announces no popup any more").not.toMatch(
    /aria-haspopup/,
  );
  expect(header, "the circle reads the page's own open state").toContain(
    "aria-expanded={calculatorPageOpen}",
  );
  // One hover and one focus warm the page and open the styled label, so the
  // control keeps its own prefetch instead of trading it for the tooltip.
  expect(header, "the circle warms the page it opens").toContain(
    "prefetchCalculatorPage();",
  );
  expect(header, "the circle keeps its styled label while it warms").toContain(
    "calculatorTooltip.onPointerEnter(event);",
  );
  expect(header, "the circle warms the page on focus too").toContain(
    "calculatorTooltip.onFocus(event);",
  );
  // Only the glyph inside the circle changes hands, so the frosted frame a
  // thumb is already on never moves and the pair reads as one control changing
  // purpose instead of two swapping places.
  expect(header, "the glyph swaps between Calculator and X").toMatch(
    /\{calculatorPageOpen \? \(\s*<X aria-hidden \/>\s*\) : \(\s*<Calculator aria-hidden \/>\s*\)\}/,
  );
  // The pill takes the page's own name for as long as the page owns the screen,
  // so no route title is left hanging over a keypad.
  expect(header, "the pinned pill carries the page's title").toMatch(
    /pinnedTitle=\{\s*calculatorPageOpen \? "Calculator" : null\s*\}/,
  );
  // A work page's Back circle hands that corner back to the Menu circle, so the
  // drawer stays one tap away while the calculator page is up.
  expect(
    header,
    "the start slot hands its corner to the Menu circle",
  ).toContain("forceMenu={calculatorPageOpen}");
  // Wide layouts keep the empty end slot and reach Calculator from the sidebar,
  // so no second hidden copy of the trigger is ever mounted.
  expect(header, "wide layouts mount no hidden second trigger").toContain(
    "{phone ? (",
  );
  expect(header, "the wide header keeps the empty slot").toContain(
    '<span aria-hidden="true" />',
  );
  expect(
    shell,
    "no rule restyles the Calculator circle on its own",
  ).not.toContain(".mobile-calculator-trigger");

  // The open state is the whole family's own, keyed off the trigger's
  // `aria-expanded`, and it restates the resting glass instead of repainting it:
  // the button primitive paints an expanded fill of its own, so opening
  // Calculator must leave the circle a person just tapped exactly as it was. The
  // old blue open state (`--navigation-control-active`, `--ring` edge, `--primary`
  // glyph) is gone from both stylesheets, which is why the pinned navigation
  // circle needs no exclusion of its own any more.
  const open = tight(
    ruleBlock(
      shell,
      '.mobile-shell-circle[data-slot="button"][aria-expanded="true"] {',
    ),
  );
  expect(open).toContain(
    '.mobile-shell-circle[data-slot="button"][aria-expanded="true"]{border-color:var(--navigation-control-border);background:var(--card);color:var(--foreground);box-shadow:var(--shadow-control);}',
  );
  expect(open, "an open circle never repaints in blue").not.toContain("--ring");
  expect(open, "an open circle keeps its own glyph colour").not.toContain(
    "--primary",
  );
  expect(tight(globals), "the blue open-state token is gone").not.toContain(
    "--navigation-control-active",
  );
  expect(tight(shell), "no rule still reads the blue open state").not.toContain(
    "--navigation-control-active",
  );
  // One press feedback for every member, the pinned navigation circle included:
  // a neutral step deeper than the resting glass, never a blue fill.
  expect(
    tight(
      ruleBlock(shell, '.mobile-shell-circle[data-slot="button"]:active {'),
    ),
    "a press is one neutral step on every circle in the family",
  ).toContain(
    '.mobile-shell-circle[data-slot="button"]:active{border-color:var(--control-border-hover);background:var(--surface-active);color:var(--foreground);}',
  );
  // The expanded rule sits ahead of `:hover` and `:active` at the same (0,3,0)
  // weight - in the plain layer and again inside `@supports` - so an open circle
  // still answers a hover and a press instead of freezing on its resting glass.
  const tightShell = tight(shell);
  const first = (selector: string) => tightShell.indexOf(selector);
  const last = (selector: string) => tightShell.lastIndexOf(selector);
  const expandedSelector =
    '.mobile-shell-circle[data-slot="button"][aria-expanded="true"]{';
  const hoverSelector = '.mobile-shell-circle[data-slot="button"]:hover{';
  const activeSelector = '.mobile-shell-circle[data-slot="button"]:active{';
  expect(
    first(expandedSelector),
    "the open state is there to read",
  ).toBeGreaterThan(-1);
  expect(
    first(hoverSelector),
    "a hover outranks the open state, so an open circle still answers it",
  ).toBeGreaterThan(first(expandedSelector));
  expect(
    first(activeSelector),
    "a press outranks both, so pressing an open circle still registers",
  ).toBeGreaterThan(first(hoverSelector));
  expect(
    last(expandedSelector),
    "the frosted layer restates the open state",
  ).toBeGreaterThan(first(expandedSelector));
  expect(
    last(hoverSelector),
    "the frosted layer keeps hover above the open state",
  ).toBeGreaterThan(last(expandedSelector));
  expect(
    last(activeSelector),
    "the frosted layer keeps the press above both",
  ).toBeGreaterThan(last(hoverSelector));
  // The header's quick press feedback, Search's hide and handoff fallback and
  // the reduced-motion opt-out all target every direct-child circle, Calculator
  // included, so the circle needs no rule of its own.
  expect(tight(shell)).toContain(
    '.mobile-header-controls>.mobile-shell-circle[data-slot="button"]{transition:',
  );
  expect(tight(shell)).toContain(
    '.mobile-shell-header[data-search-open="true"].mobile-header-controls>*{opacity:0;',
  );
  expect(tight(shell)).toContain(
    '.mobile-shell-header[data-search-handoff="true"]:not([data-search-open="true"]).mobile-header-controls>.mobile-shell-circle[data-slot="button"]{',
  );
  expect(tight(shell)).toContain(
    '.mobile-header-controls>.mobile-shell-circle[data-slot="button"],.mobile-search-circle[data-slot="button"]',
  );

  // The phone drawer footer keeps only Settings; the wide sidebar keeps its
  // Calculator row directly above Settings, as it always has.
  const drawerStart = source.indexOf('className="shell-drawer-header"');
  const drawerFooterAt = source.indexOf(
    'className="shell-sidebar-footer"',
    drawerStart,
  );
  expect(drawerFooterAt, "the drawer still holds a footer").toBeGreaterThan(
    drawerStart,
  );
  expect(
    source.slice(
      drawerFooterAt,
      source.indexOf("</Drawer.Popup>", drawerFooterAt),
    ),
    "the phone drawer footer drops its Calculator row",
  ).not.toContain("CalculatorSidebarButton");
  const desktopFooterAt = source.indexOf('className="shell-sidebar-footer"');
  expect(
    desktopFooterAt,
    "the wide sidebar's footer comes before the drawer's",
  ).toBeLessThan(drawerFooterAt);
  const wideFooter = source.slice(desktopFooterAt, drawerStart);
  expect(wideFooter, "the wide sidebar keeps Calculator").toContain(
    "<CalculatorSidebarButton",
  );
  expect(
    wideFooter,
    "the wide footer keeps Settings under Calculator",
  ).toContain("routes={settingsLinks}");
  expect(
    wideFooter.indexOf("<CalculatorSidebarButton"),
    "Calculator sits directly above Settings",
  ).toBeLessThan(wideFooter.indexOf("routes={settingsLinks}"));

  // Closing the drawer hands focus back to its own Menu circle, exactly as it
  // does on every other page: the Calculator page is a page of the shell, so
  // there is no dialog above it to receive that focus instead.
  expect(source, "the drawer hands focus back to the Menu circle").toContain(
    "return menuRef.current;",
  );
  expect(
    source,
    "the drawer no longer hosts a Calculator trigger to hand focus to",
  ).not.toContain("calculatorOpeningRef");
});

test("the phone drawer slides the full-height page over a pinned sidebar", () => {
  const shell = readSource("..", "components", "shell.css");
  const globals = readSource("..", "globals.css");
  const source = readSource("app-shell.tsx");
  const phone = mediaBlocks(shell, "@media (width < 768px)").join("\n");
  /** Whitespace away: the formatter wraps these rules at its own width. */
  const tight = (css: string) => css.replace(/\s+/g, "");

  // The page slides right as one full-height sheet and never shrinks: the shrink
  // token is gone and no page rule scales the column, so the page keeps the
  // viewport's own height from top to bottom while the sidebar is revealed
  // underneath it.
  expect(globals, "the drawer keeps its own 320px width").toContain(
    "--phone-nav-max-w: 320px;",
  );
  expect(globals, "no page-shrink token is left in the tokens").not.toContain(
    "--phone-nav-page-shrink",
  );
  expect(shell, "no page-shrink token is left in the shell").not.toContain(
    "--phone-nav-page-shrink",
  );

  // At rest the page is the plain full-screen page: no transform to give
  // `position: fixed` descendants a containing block, no radius and no shadow.
  // Its left edge lands exactly on the drawer's width, so `rect.x` stays the
  // exact translate distance the UI tests measure.
  const page = ruleBlock(phone, ".app-shell-col {");
  expect(page.length, "the phone page keeps its own rule").toBeGreaterThan(0);
  expect(
    tight(page),
    "a closed page is square, unshadowed and untransformed",
  ).toContain(
    "border-radius:var(--radius-none);background:var(--background);box-shadow:none;transform:none;",
  );
  expect(tight(page), "the page never re-aims its own origin").not.toContain(
    "transform-origin",
  );
  // The full-viewport column transitions `transform` alone, so its raster
  // stays cached through the slide; the rounded left corners live on the
  // two corner caps, which scale over the same curve and are gone the
  // moment the sheet lands: no corner notch survives the last frames of a
  // close, and a finger dragging the drawer keeps both in lockstep.
  // `will-change` stays on `transform` alone for the sheet, so an idle open
  // page promotes no second full-page layer, while each cap keeps its own
  // small promoted layer ahead of every slide.
  expect(
    /transition:\s*([^;]+);/.exec(page)?.[1].replace(/\s+/g, ""),
    "the page transitions transform alone on the drawer's own curve",
  ).toBe("transformvar(--duration-navigation)var(--ease-drawer)");
  expect(
    tight(phone),
    "the corner caps are promoted squares that scale on the drawer's curve",
  ).toContain(
    ".app-shell-corner{position:absolute;z-index:var(--z-nav);display:block;inline-size:var(--radius-navigation);block-size:var(--radius-navigation);background:var(--sidebar);pointer-events:none;transform:translateZ(0)scale(var(--drawer-corner-scale,0));transition:transformvar(--duration-navigation)var(--ease-drawer);}",
  );
  // Each cap paints only outside its quarter-disc: the transparent hole is
  // centered on the box corner facing the page interior, the origin the
  // scale grows from, with the disc edge blended over half a pixel.
  expect(
    tight(phone),
    "the top cap masks outside the disc centered on its interior corner",
  ).toContain(
    ".app-shell-corner-top{inset-block-start:0;inset-inline-start:0;transform-origin:00;-webkit-mask-image:radial-gradient(circleat100%100%,transparentcalc(var(--radius-navigation)-0.5px),blackcalc(var(--radius-navigation)+0.5px));mask-image:radial-gradient(circleat100%100%,transparentcalc(var(--radius-navigation)-0.5px),blackcalc(var(--radius-navigation)+0.5px));}",
  );
  expect(
    tight(phone),
    "the bottom cap masks outside the disc centered on its interior corner",
  ).toContain(
    ".app-shell-corner-bottom{inset-block-end:0;inset-inline-start:0;transform-origin:0100%;-webkit-mask-image:radial-gradient(circleat100%0%,transparentcalc(var(--radius-navigation)-0.5px),blackcalc(var(--radius-navigation)+0.5px));mask-image:radial-gradient(circleat100%0%,transparentcalc(var(--radius-navigation)-0.5px),blackcalc(var(--radius-navigation)+0.5px));}",
  );
  // The sheet's opaque fill hides the part of the drawer shadow that falls
  // inside its box at each corner, so each cap repeats that shading from one
  // circle centred on its own quarter-disc: the circle's arc is the rounded
  // page's corner, so the shadow lands where the sheet's would and the corner
  // meets the drawer beside it without a lighter wedge.
  const capShade = ruleBlock(phone, ".app-shell-corner::before {");
  expect(
    capShade.length,
    "each corner cap carries its own shadow layer",
  ).toBeGreaterThan(0);
  expect(
    tight(capShade),
    "the cap's shade circle is the corner's own arc, twice the radius across",
  ).toContain(
    "inline-size:calc(2*var(--radius-navigation));block-size:calc(2*var(--radius-navigation));",
  );
  expect(tight(capShade), "the shade circle is one full circle").toContain(
    "border-radius:var(--radius-full);",
  );
  expect(
    tight(capShade),
    "the shade repeats the page's own drawer shadow",
  ).toContain("box-shadow:var(--shadow-drawer);");
  expect(
    tight(capShade),
    "the shade circle paints no fill of its own",
  ).not.toContain("background");
  expect(
    tight(capShade),
    "the shade circle stays pointer-transparent",
  ).toContain("pointer-events:none;");
  expect(
    tight(capShade),
    "the shade rides the cap's own scale instead of transitioning alone",
  ).not.toContain("transition");
  expect(
    tight(phone),
    "the top cap centres its shade circle on its interior corner",
  ).toContain(
    ".app-shell-corner-top::before{inset-block-start:0;inset-inline-start:0;}",
  );
  expect(
    tight(phone),
    "the bottom cap centres its shade circle on its interior corner",
  ).toContain(
    ".app-shell-corner-bottom::before{inset-block-end:0;inset-inline-start:0;}",
  );
  // Forced colors drops the caps' drawer-tone fill and its outline follows
  // the page radius, so the sheet rounds on its own radius there and the
  // caps hide.
  const forcedPhone = ruleBlock(phone, "@media (forced-colors: active)");
  expect(
    tight(forcedPhone),
    "forced colors restores the sheet radius under the active drawer",
  ).toContain(
    '.app-shell-col[data-active],.app-shell-root[data-drawer-open="true"].app-shell-col{border-radius:calc(var(--radius-navigation)*(1-var(--drawer-swipe-progress,0)))00calc(var(--radius-navigation)*(1-var(--drawer-swipe-progress,0)));}',
  );
  expect(tight(forcedPhone), "forced colors hides the corner caps").toContain(
    ".app-shell-corner{display:none;}",
  );
  // The scroll container inherits the column's radius (0, except forced
  // colors above) so scrolled cards clip cleanly while `::before` casts
  // the outer shadow unhindered; the corner caps paint the clipped look
  // over card corners.
  const phoneScroll = ruleBlock(phone, ".shell-scroll {");
  expect(
    tight(phoneScroll),
    "the phone scroll container keeps inheriting the sheet radius",
  ).toContain("border-radius:inherit;");

  // The left corners round while the drawer is open, on the caps scaled to
  // the settled radius, and they shrink 1:1 with a finger during a dismiss
  // swipe, so the sheet never lands closed with a corner notch still
  // painted. Base UI registers `--drawer-swipe-progress` without
  // inheritance, so the caps cannot read it: `app-shell.tsx` mirrors the
  // swipe into `--drawer-corner-scale`, and the caps and the shadow
  // pseudo-element read that instead.
  expect(
    tight(phone),
    "only the page's left corners round, on caps at the settled scale",
  ).toContain(
    '.app-shell-col[data-active].app-shell-corner,.app-shell-root[data-drawer-open="true"].app-shell-col.app-shell-corner{transform:translateZ(0)scale(var(--drawer-corner-scale,1));}',
  );
  // The mirror lands on each cap, never on an ancestor: a custom property
  // inherits, so a value written on the shell root or on the page column
  // restyled everything below it and spent most of the frame.
  expect(
    tight(source),
    "the shell mirrors swipe progress into the corner scale",
  ).toContain("cap.style.setProperty(CORNER_SCALE_VAR,value)");
  expect(
    tight(source),
    "no swipe frame restyles the shell through an inherited value",
  ).not.toContain('root.style.setProperty("--drawer-corner-scale"');
  // The shadow's rounded corners belong to the page column's own `::before`,
  // which no non-inheriting property reaches, so that channel stays and the
  // column's copy follows the finger in quarter steps.
  expect(
    tight(source),
    "the sheet's shadow corners follow the finger on the column",
  ).toContain("page.style.setProperty(CORNER_SCALE_VAR,value)");
  expect(
    tight(source),
    "the shadow channel skips frames the finger barely moved",
  ).toContain("<CORNER_SHADOW_STEP");
  // The step is measured against the column's own last value, so a swipe that
  // starts where the previous one ended never leaves the fallback round corner
  // in place for its first quarter.
  expect(
    tight(source),
    "the shadow step reads the column's current value, not a stale one",
  ).toContain("page.style.getPropertyValue(CORNER_SCALE_VAR)");
  // Two squares, looked up once per swipe: the drag path writes and never
  // queries.
  expect(
    tight(source),
    "the caps are looked up once per swipe, not once per frame",
  ).toContain("constcaps=cornerCaps(page);");
  expect(
    tight(source),
    "the mirrored scale is the finger distance in the swipe's direction",
  ).toContain('swiping==="opening"?progress:1-progress');
  expect(
    tight(phone),
    "the corners never key on the page's own moving attribute",
  ).not.toContain(".app-shell-col[data-drawer-moving");
  const open = ruleBlock(phone, ".app-shell-col[data-active] {");
  expect(open.length, "the open page keeps its own rule").toBeGreaterThan(0);
  expect(
    tight(open),
    "the open page tracks the finger by translation alone",
  ).toContain(
    "transform:translate3d(calc(var(--phone-nav-w)*(1-var(--drawer-swipe-progress))),0,0);",
  );
  expect(
    tight(open),
    "the open sheet stays square; the caps carry the rounding",
  ).not.toContain("border-radius:");

  // The left-edge elevation shadow lives on `::before` and fades opacity on the
  // compositor instead of rasterizing a full-viewport box-shadow animation.
  const shadowLayer = ruleBlock(phone, ".app-shell-col::before {");
  expect(
    tight(shadowLayer),
    "the shadow layer wears the drawer shadow",
  ).toContain("box-shadow:var(--shadow-drawer);");
  expect(tight(shadowLayer)).toContain("opacity:0;");
  expect(tight(shadowLayer)).toContain(
    "transition:opacityvar(--duration-navigation)var(--ease-drawer),border-radiusvar(--duration-navigation)var(--ease-drawer);",
  );
  // The shadow corner is held at the settled round radius whenever the
  // swipe mirror is unset (closed rest hides it at opacity 0, and a tap
  // slide never changes it); there is no active-state radius rule.
  expect(
    tight(shadowLayer),
    "the shadow corner is held round whenever no finger owns it",
  ).toContain(
    "border-radius:calc(var(--radius-navigation)*var(--drawer-corner-scale,1))00calc(var(--radius-navigation)*var(--drawer-corner-scale,1));",
  );
  expect(
    tight(phone),
    "the shadow corner has no active-state radius of its own",
  ).not.toContain(".app-shell-col[data-active]::before{border-radius:");

  // The paused page rests under the shell scrim, dimmed on the page's own
  // timing.
  const scrim = ruleBlock(phone, ".app-shell-col::after {");
  expect(tight(scrim), "the page carries the shell scrim").toContain(
    "background:var(--scrim)",
  );
  expect(tight(scrim)).toContain("opacity:0");
  expect(tight(scrim)).toContain(
    "transition:opacityvar(--duration-navigation)var(--ease-drawer)",
  );
  // The dimming layer cannot read the swipe token: Base UI registers
  // `--drawer-swipe-progress` at runtime without inheritance
  // (`CSS.registerProperty`), so its pseudo-element always saw `0` and a
  // progress-tied opacity left the layer dead for the whole gesture. The page
  // paints it plain and the opacity transition carries it in and out.
  const scrimState = ruleBlock(phone, ".app-shell-col[data-active]::after {");
  expect(tight(scrimState), "the open page paints the scrim").toContain(
    "opacity:1;",
  );
  expect(
    tight(scrimState) + tight(scrim),
    "the scrim never reads a token its pseudo-element cannot inherit",
  ).not.toContain("--drawer-swipe-progress");
  expect(globals, "no page veil token is left in the tokens").not.toContain(
    "--drawer-page-veil",
  );
  expect(shell, "no page veil token is left in the shell").not.toContain(
    "--drawer-page-veil",
  );

  // Opening edge swipe tracks the finger 1:1 on transform with no easing;
  // the caps scale with the finger through the mirrored corner scale, so an
  // opening swipe rounds from square to the full radius as the sheet pulls
  // clear.
  const swipe =
    ruleBlocks(
      phone,
      '.app-shell-root[data-drawer-swiping="opening"] .app-shell-col {',
    ).find((block) => block.includes("transition: none;")) ?? "";
  expect(swipe.length, "the opening swipe keeps its own rule").toBeGreaterThan(
    0,
  );
  expect(tight(swipe), "the swipe never re-aims the scrim").not.toContain(
    "::after",
  );
  expect(
    tight(swipe),
    "the opening swipe slides the full-height page by translation alone",
  ).toContain(
    "transform:translate3d(calc(var(--phone-nav-w)*var(--drawer-swipe-progress)),0,0);",
  );
  expect(
    tight(swipe),
    "the opening swipe sheet stays square; the caps round with the finger",
  ).not.toContain("border-radius:");
  expect(tight(swipe), "the swing follows the finger with no easing").toContain(
    "transition:none;",
  );
  expect(
    tight(page) + tight(open) + tight(swipe),
    "no page rule scales the column",
  ).not.toContain("scale(");

  // `drawer-moving` steps the page's own trigger aside, and in forced colors it
  // also keeps the page's edge while that page slides shut. It must never style
  // the page's geometry, in either spelling `app-shell.tsx` writes it in: the
  // `.drawer-moving` class it toggles on the column and the `data-drawer-moving`
  // attribute it mirrors on the root. A rule keyed on the attribute alone used to
  // slip through a class-only scan.
  const forcedColors = ruleBlock(phone, "@media (forced-colors: active)");
  expect(forcedColors, "forced colors keeps its own block").not.toBe("");
  expect(
    phone.replace(forcedColors, ""),
    "outside forced colors the flag never styles the page column",
  ).not.toMatch(/(?:^|[\s,>+~])\.app-shell-col\.drawer-moving/m);
  expect(
    cssRules(shell).filter((rule) =>
      /\.drawer-moving|\[data-drawer-moving/.test(rule.selector),
    ).length,
    "the flag still carries rules of its own",
  ).toBeGreaterThan(0);
  expect(
    movingFlagGeometry(shell),
    "the flag carries no geometry to re-trigger",
  ).toEqual([]);
  // Only `.app-shell-col`'s own GPU `transform` transition marks the page
  // moving, without forcing a synchronous layout read inside `transitionstart`.
  const startHandler = source.slice(source.indexOf("onTransitionStart={"));
  const startBody = tight(
    startHandler.slice(0, startHandler.indexOf("onTransitionEnd={")),
  );
  expect(
    startBody,
    "a starting transition only counts on the page itself",
  ).toContain("event.target===event.currentTarget");
  expect(startBody).toContain('event.nativeEvent.propertyName==="transform"');
  expect(startBody, "transitionstart marks the slide moving").toContain(
    "setDrawerMoving(true)",
  );
  expect(
    startBody,
    "transitionstart never forces a synchronous layout read",
  ).not.toContain("getBoundingClientRect");
  // A landed slide drops the flag whichever way the page travelled: the opening
  // slide and the closing one both end on a rest position, and the pinned circle
  // takes the corner back on that frame.
  const endHandler = tight(
    source.slice(
      source.indexOf("onTransitionEnd={"),
      source.indexOf("onTransitionCancel={"),
    ),
  );
  expect(
    endHandler,
    "a landed slide drops the flag on an open and on a close",
  ).toContain(
    'if(event.target===event.currentTarget&&event.nativeEvent.propertyName==="transform"){transformRunningRef.current=false;setDrawerMoving(false);}',
  );
  expect(
    endHandler,
    "the flag never waits for a direction to land",
  ).not.toContain("data-active");
  // The popup reports its own exit, so an opening completion only drops the flag
  // once the page has really reached the cached drawer width.
  const completeHandler = tight(
    source.slice(
      source.indexOf("onOpenChangeComplete={(open) => {"),
      source.indexOf("onOpenChange={(open) => {"),
    ),
  );
  expect(
    completeHandler,
    "an opening completion waits for the page to arrive before it drops the flag",
  ).toContain(
    "if(drawerW>0&&Math.abs(page.getBoundingClientRect().x-drawerW)<=1){setDrawerMoving(false);}",
  );
  // The cancelled transition is the reversal case: a page that still stands off
  // its closed edge is a frame away from the closing slide that replaces the one
  // that died, so the flag stays for that frame too.
  const cancelHandler = source.slice(
    source.indexOf("onTransitionCancel={"),
    source.indexOf("<PhoneWorkActionsSync"),
  );
  const cancelBody = tight(cancelHandler);
  expect(
    cancelBody,
    "an interrupted slide waits to see whether a swipe took over",
  ).toContain(
    "drawerSyncRef.current.swipeAreaSwiping||drawerSyncRef.current.popupSwiping",
  );
  expect(
    cancelBody,
    "an interrupted slide only drops the flag on a page already landed",
  ).toContain(
    "constatFullWidth=drawerW>0&&Math.abs(x-drawerW)<=1;if((drawerSyncRef.current.indentActive&&atFullWidth)||(!drawerSyncRef.current.indentActive&&x<=1)){setDrawerMoving(false);}",
  );
  // An opening edge swipe dragged the whole way out leaves the page on the very
  // offset the settled state keeps, so dropping `[data-swiping]` swaps which
  // rule paints it and not the value it paints: no transition starts,
  // `transitionend` never arrives, and the flag would stay on a page that is
  // already at rest. Base UI ends the gesture on the swipe area itself, so its
  // release arrives as an ordinary end event and the shell measures on the frame
  // after Base UI's release styles land.
  const releaseCleanup = tight(
    source.slice(
      source.indexOf("const area = swipeAreaRef.current;"),
      source.indexOf(
        "}, [phone, getDrawerWidth, setDrawerMoving]);",
        source.indexOf("const area = swipeAreaRef.current;"),
      ),
    ),
  );
  expect(
    releaseCleanup.length,
    "the shell hears the swipe flag's own release",
  ).toBeGreaterThan(0);
  expect(
    releaseCleanup,
    "the release is a passive end listener, not an observed mutation",
  ).toContain(
    'constends=["pointerup","pointercancel","touchend","touchcancel"];for(consttypeofends)area.addEventListener(type,release,{passive:true});',
  );
  expect(
    releaseCleanup,
    "a tap that never reached the drawer does no work",
  ).toContain(
    "if(!drawerSyncRef.current.swipeAreaSwiping&&!drawerSyncRef.current.moving)return;",
  );
  expect(
    releaseCleanup,
    "only the release measures, and it measures the frame after it",
  ).toContain(
    "cancelAnimationFrame(frame);frame=requestAnimationFrame(settle);",
  );
  expect(
    releaseCleanup,
    "a finger that came back owns the page again, so nothing is dropped under it",
  ).toContain("if(!page||swiping)return;");
  expect(
    releaseCleanup,
    "only a page already resting at one of its two offsets drops the flag",
  ).toContain(
    "constx=page.getBoundingClientRect().x;constdrawerW=getDrawerWidth();constatRest=drawerOpenRef.current?drawerW>0&&Math.abs(x-drawerW)<=1:Math.abs(x)<=1;if(atRest)setDrawerMoving(false);",
  );
  expect(
    releaseCleanup,
    "the listeners and the pending frame leave with the shell",
  ).toContain(
    "for(consttypeofends)area.removeEventListener(type,release);cancelAnimationFrame(frame);",
  );
  expect(
    releaseCleanup,
    "no MutationObserver watches the swipe flag",
  ).not.toContain("MutationObserver");
  const closeHandler = source.slice(
    source.indexOf("onOpenChange={(open) => {"),
  );
  expect(
    /const moving =([^;]+);/.exec(closeHandler)?.[1].replace(/\s+/g, ""),
    "a close keeps the flag while the page travels or the drawer finishes without forcing a layout read",
  ).toBe(
    "drawerSyncRef.current.indentActive||drawerSyncRef.current.moving||drawerSyncRef.current.popupSwiping||drawerSyncRef.current.swipeAreaSwiping",
  );
  // Turning reduced motion on mid-slide drops the transition, so no
  // `transitionend` arrives to hand the trigger back; the change listener clears
  // the flag on the spot.
  expect(
    source,
    "a live reduced-motion change clears the flag at once",
  ).toContain('reducedQuery.addEventListener("change", clearMoving)');

  // Forced colors drops shadows, so the sliding page keeps an edge of its own:
  // while it is open, while a swipe owns it, and through the closing slide,
  // where the flag holds that edge until the drawer's exit clears it.
  expect(phone, "the page keeps a forced-colors edge").toContain(
    "@media (forced-colors: active)",
  );
  const forced = ruleBlock(forcedColors, ".app-shell-col[data-active],");
  expect(tight(forced)).toContain("outline:var(--border-w)solidCanvasText");
  expect(
    tight(forced),
    "an open, a swiping and a closing page all keep the edge",
  ).toContain(
    '.app-shell-col[data-active],.app-shell-col.drawer-moving,.app-shell-root[data-drawer-swiping="opening"].app-shell-col{',
  );

  // The sidebar sits pinned and fully painted behind the page, and the page
  // slides over it. The popup never starts transformed, so the swipe area always
  // measures its full width as the closed offset, and its only transition is the
  // visibility it exits on: nothing zooms, drifts or dims the drawer.
  const drawer = ruleBlock(shell, ".shell-nav-drawer {");
  expect(drawer, "the drawer keeps its own rule").toContain(
    "container: phone-drawer / inline-size",
  );
  // Base UI's `useSwipeDismiss` writes the drag transform on the popup inline,
  // imperatively, before `[data-swiping]` even flushes. Only the `!important`
  // pin keeps the sidebar still behind the sliding page and off a release snap.
  expect(
    tight(drawer),
    "the drawer is pinned against the inline swipe transform",
  ).toContain("transform:none!important;");
  expect(tight(drawer), "the drawer only transitions its visibility").toContain(
    "transition:visibilityvar(--duration-navigation)var(--ease-drawer);",
  );
  // The header holds the drawer's top edge on the popup, so the body below it
  // is the one scroll container and a focused row only has to clear the fade
  // band, never a pinned row.
  const body = tight(ruleBlock(shell, ".shell-drawer-scroll {"));
  expect(body, "the drawer body takes the room under the header").toContain(
    "flex:11auto;",
  );
  expect(body, "the drawer body is what scrolls").toContain("overflow-y:auto;");
  // The body keeps no scroll padding of its own: `.scroll-edge-fade-y` owns the
  // fade band and the matching inset, so the two can never disagree.
  expect(body, "the body leaves the fade band its own inset").not.toContain(
    "scroll-padding",
  );
  const header = ruleBlock(shell, ".shell-drawer-header {");
  expect(tight(header), "the drawer header stays on the popup").not.toContain(
    "position:sticky;",
  );

  // The exit only hides the drawer: a released swipe never glides back and a
  // cancelled swipe leaves no residual offset, because the drawer's transform is
  // pinned at none and never animates.
  const exit = ruleBlock(shell, ".shell-nav-drawer[data-ending-style] {");
  expect(tight(exit), "the exit only hides the drawer").toBe(
    ".shell-nav-drawer[data-ending-style]{visibility:hidden;}",
  );
  expect(
    shell,
    "the drawer never dims its contents on the way in",
  ).not.toContain("opacity: 0.45;");
  expect(shell, "the drawer never zooms its contents").not.toContain(
    "scale(0.97)",
  );
  expect(shell, "the drawer never drifts behind the finger").not.toContain(
    ".shell-nav-drawer[data-swiping] {",
  );
  expect(shell, "no swipe offset is ever read on the drawer").not.toContain(
    "--drawer-swipe-movement-x",
  );
  expect(shell, "a dismissed swipe is never parked mid-drag").not.toContain(
    "[data-swipe-dismiss]",
  );

  // The wrapper holds the whole scroll body in one column: the navigation and
  // the Settings footer. It carries no transform of its own, so the body
  // scrolls every row in one movement.
  const content = ruleBlock(shell, ".shell-drawer-content {");
  expect(tight(content), "the wrapper is one full-height column").toBe(
    ".shell-drawer-content{display:flex;flex-shrink:0;flex-direction:column;min-height:100%;}",
  );

  // Reduced motion drops every fade and every slide, leaving the sidebar fully
  // painted behind a page that lands at rest in one frame.
  const reduced = mediaBlocks(
    shell,
    "@media (prefers-reduced-motion: reduce)",
  ).join("\n");
  expect(reduced.length, "reduced motion keeps its block").toBeGreaterThan(0);
  const reducedTight = tight(reduced);
  expect(
    reducedTight,
    "reduced motion stops the drawer, the page, the shadow and the scrim",
  ).toContain(
    '.shell-nav-drawer,.shell-drawer-scrim,.app-shell-col,.app-shell-col::before,.app-shell-col::after,.app-shell-corner,.sidebar-icon-fill,.shell-drawer-close[data-slot="button"]{transition:none;',
  );
  expect(
    reducedTight,
    "reduced motion leaves no dead drawer drift or dimming behind",
  ).not.toContain("shell-drawer-content");
  expect(
    reducedTight,
    "reduced motion leaves no dead swipe park behind",
  ).not.toContain("[data-swipe-dismiss]");
});

test("phone glass stays vibrant and blurs every motion frame instead of pausing", () => {
  const globals = readSource("..", "globals.css");
  const shell = readSource("..", "components", "shell.css");
  const screens = readSource("..", "styles", "screens.css");
  const hook = readSource("..", "hooks", "use-section-chips-scroll.ts");
  /** Whitespace away: the formatter wraps these declarations. */
  const tight = (css: string) => css.replace(/\s+/g, "");

  // Phone floating chrome uses rich frosted glass with saturation and specular
  // highlights (`--shadow-glass`), while modal backdrops soften the background
  // behind a 10px blur (staying off when closed) and the phone drawer softens its
  // peeking page strip from the first frame of an open, a swipe and a close.
  const phoneGlass = mediaBlocks(globals, "@media (width < 768px)").find(
    (block) => block.includes("--overlay-backdrop-filter"),
  );
  expect(phoneGlass, "globals.css owns the phone glass block").toBeDefined();
  const phone = tight(phoneGlass ?? "");
  expect(
    phone,
    "phone overlays keep their 10px background blur with saturation",
  ).toContain("--overlay-backdrop-filter:blur(10px)saturate(135%);");
  expect(
    phone,
    "phone navigation glass runs the wide 16px frosted recipe with 150% saturate",
  ).toContain("--navigation-control-backdrop-filter:blur(16px)saturate(150%);");
  expect(
    phone,
    "phone popovers use an 8px refractive blur with 200% saturate",
  ).toContain("--popover-backdrop-filter:blur(8px)saturate(200%);");
  const tightGlobals = tight(globals);
  expect(
    tightGlobals,
    "light navigation glass lets scrolling content visibly frost through",
  ).toContain(
    "--navigation-control-surface:color-mix(insrgb,color-mix(insrgb,var(--foreground)3.5%,var(--card))76%,transparent);",
  );
  expect(
    tightGlobals,
    "dark navigation glass lets scrolling content visibly frost through",
  ).toContain(
    "--navigation-control-surface:color-mix(insrgb,var(--popover)74%,transparent);",
  );
  expect(
    tightGlobals,
    "glass controls carry a specular inset highlight token",
  ).toContain("--shadow-glass:");
  expect(
    tightGlobals,
    "dialog and sheet overlay blur stays active while open and on every exit frame",
  ).toContain(
    "):is(:not([data-closed]),[data-ending-style]){-webkit-backdrop-filter:var(--overlay-backdrop-filter);backdrop-filter:var(--overlay-backdrop-filter);}",
  );

  // Every promoting step loads after the phone block, so each one still
  // replaces these tokens with an opaque surface and no blur.
  const phoneAt = globals.indexOf(phoneGlass ?? "");
  expect(phoneAt, "the phone block sits in globals.css").toBeGreaterThan(0);
  const phoneEnd = phoneAt + (phoneGlass ?? "").length;
  const offsets = (needle: string) => {
    const found: number[] = [];
    for (
      let at = globals.indexOf(needle);
      at >= 0;
      at = globals.indexOf(needle, at + 1)
    ) {
      found.push(at);
    }
    return found;
  };
  for (const override of [
    "--overlay-backdrop-filter: none",
    "--popover-backdrop-filter: none",
    "--navigation-control-backdrop-filter: none",
    "--navigation-control-surface: var(--card)",
    "--shadow-glass: var(--shadow-control)",
  ]) {
    const found = offsets(override);
    expect(
      found.length,
      `${override} keeps a later override block`,
    ).toBeGreaterThan(0);
    expect(
      found.filter((at) => at >= phoneEnd).length,
      `${override} changes again after the phone block closes`,
    ).toBeGreaterThan(0);
  }

  // Live blur is never paused for motion any more: a circle, the title pill or
  // the sticky save bar keeps its frosted surface on every frame of a drawer
  // slide, an edge swipe, a phone page push or pop and a title morph, because a
  // blur that switches on once the motion settles is the one thing a person
  // watches snap. Neither spelling of the drawer's moving flag, the page
  // transition mark nor the title's morphing flag may zero a backdrop filter.
  expect(shell, "no keyframed glass pause is left").not.toContain(
    "phone-search-glass-pause",
  );
  const motionFlags =
    /\.drawer-moving|\[data-drawer-moving|\[data-drawer-swiping|\[data-transitioning|\[data-morphing|\[data-phase|\[data-state/;
  const motionRules = cssRules(shell).filter((rule) =>
    motionFlags.test(rule.selector),
  );
  expect(
    motionRules.length,
    "the motion flags keep their own rules",
  ).toBeGreaterThan(0);
  for (const rule of motionRules) {
    expect(
      rule.body,
      `\`${rule.selector}\` never pauses live blur`,
    ).not.toMatch(/(?:-webkit-)?backdrop-filter\s*:\s*none/);
  }
  expect(
    tight(shell),
    "the header glass is no longer keyed on the page transition mark",
  ).not.toContain("data-transitioning");
  expect(
    tight(shell),
    "no motion rule names the header circles, the pill and the save bar",
  ).not.toContain(
    ':is(.mobile-shell-circle[data-slot="button"],.shell-page-topic,.work-page-actions)',
  );
  // The peeking page strip under the scrim carries the shared overlay blur from
  // the first frame of an open, a swipe and a close, and fades it with the
  // scrim's own opacity transition. It is never gated on the drawer having
  // settled, and at rest the rule matches nothing, so a closed page keeps no
  // backdrop filter alive.
  const allPhoneShell = tight(
    mediaBlocks(shell, "@media (width < 768px)").join("\n"),
  );
  expect(
    allPhoneShell,
    "the peeking page carries the overlay blur from the first moving frame",
  ).toContain(
    '.app-shell-col[data-active]::after,.app-shell-root:is([data-drawer-open="true"],[data-drawer-moving="true"],[data-drawer-swiping]).app-shell-col::after{-webkit-backdrop-filter:var(--overlay-backdrop-filter);backdrop-filter:var(--overlay-backdrop-filter);}',
  );
  const scrimBlur = cssRules(shell).filter(
    (rule) =>
      rule.selector.includes(".app-shell-col::after") &&
      /backdrop-filter\s*:/.test(rule.body),
  );
  expect(scrimBlur.length, "one rule paints the peeking page's blur").toBe(1);
  for (const state of [
    ".app-shell-col[data-active]",
    '[data-drawer-open="true"]',
    '[data-drawer-moving="true"]',
    "[data-drawer-swiping]",
  ]) {
    expect(scrimBlur[0].selector, `the blur applies on ${state}`).toContain(
      state,
    );
  }
  expect(
    scrimBlur[0].selector,
    "the blur never waits for the drawer to settle",
  ).not.toContain("data-drawer-settled");
  const calculatorCss = tight(
    readSource("..", "components", "calculator-panel.css"),
  );
  expect(
    calculatorCss,
    "wide floating calculator panel wears the shared frosted popover surface",
  ).toContain(
    ".calculator-panel:not([inert]){background:color-mix(insrgb,var(--popover)var(--overlay-popover-tint),transparent);-webkit-backdrop-filter:var(--popover-backdrop-filter);backdrop-filter:var(--popover-backdrop-filter);box-shadow:var(--shadow-glass-popover);}",
  );
  // The phone search pill and its Exit circle are frosted glass on every frame of
  // the open, the close and the morph back to Search: no phase gate, no
  // `[data-state="closing"]` pause and no entrance keyframe is left to make the
  // bar start sharp and snap to blur once the clip-path and scale settle.
  expect(
    allPhoneShell,
    "the pill and its Exit circle apply navigation blur directly",
  ).toContain(
    '.phone-search-pill,.phone-search-exit[data-slot="button"]{-webkit-backdrop-filter:var(--navigation-control-backdrop-filter);backdrop-filter:var(--navigation-control-backdrop-filter);}',
  );
  expect(
    allPhoneShell,
    "no search phase or closing pause is left",
  ).not.toContain('data-phase="open"]:not([data-state="closing"])');
  expect(
    allPhoneShell,
    "a closing bar only re-times the exit, never zeroing the glass",
  ).toContain(
    '[data-state="closing"]>:is(.phone-search-pill,.phone-search-exit,.phone-search-surface,.phone-search-results){transition-duration:var(--duration-morph-exit);transition-timing-function:var(--ease-exit);}',
  );
  // The full-screen Search page itself stays one opaque surface: it reads as a
  // page, not a popup, so it carries no backdrop filter of its own.
  expect(
    tight(ruleBlock(allPhoneShell, ".phone-search-surface {")),
    "the Search page stays one opaque surface",
  ).not.toContain("backdrop-filter");
  // The floating title pill blurs the moment it is visible, morph frames
  // included: the pill keeps its frosted fill throughout the flight.
  expect(
    allPhoneShell,
    "the title pill blurs as soon as it is visible, morph included",
  ).toContain(
    '.mobile-shell-header.shell-page-topic[data-visible="true"]{-webkit-backdrop-filter:var(--navigation-control-backdrop-filter);backdrop-filter:var(--navigation-control-backdrop-filter);}',
  );
  expect(
    tight(shell),
    "the pill's blur is never gated on the morph flag",
  ).not.toContain('[data-visible="true"]:not([data-morphing');
  // The pill's glass leaves with its paint. `data-visible` clears on the first
  // frame of the exit fade, so both filter entries take that fade's delay and
  // change only with `visibility`, which is the frame the pill stops painting.
  // A pill that hides holds `none`, so it never keeps an unseen pass alive.
  const pillFade = cssRules(shell).find(
    (rule) => rule.selector === ".shell-page-topic",
  );
  for (const filter of ["backdrop-filter", "-webkit-backdrop-filter"]) {
    expect(
      pillFade?.body,
      `${filter} rides the exit fade instead of the attribute`,
    ).toContain(`${filter} 0s var(--duration-morph-exit)`);
  }
  const pillArrival = cssRules(shell).find(
    (rule) => rule.selector === '.shell-page-topic[data-visible="true"]',
  );
  expect(
    pillArrival?.body,
    "the pill arrives already blurred, so no filter ramps in over the open",
  ).toContain(
    "transition-duration: var(--duration-morph-open), var(--duration-morph-open), 0s, 0s, 0s",
  );
  // Enter rides the surface curve, the same fluid deceleration every sheet,
  // drawer and page push travels on. The mode-switch curve belongs to theme
  // changes alone.
  expect(
    pillArrival?.body,
    "the pill's fade and travel enter on the surface curve",
  ).toContain(
    "transition-timing-function: var(--ease-surface), var(--ease-surface), linear, linear, linear",
  );
  // The pinned navigation circle sits outside the page column and keeps its
  // frosted glass through a slide and a page transition too: only the Search
  // hide zeroes it, and only on the `opacity: 0` state.
  const pinned = tight(shell);
  expect(
    pinned,
    "the pinned circle keeps its glass through motion",
  ).not.toContain(
    '.mobile-nav-trigger[data-slot="button"]{-webkit-backdrop-filter:none;',
  );

  // Page slides mark nothing on the stage: the old `data-transitioning`
  // flag paused no glass and hooked no scroll timeline, so it was removed
  // instead of wired up. Frosted chrome keeps blurring through the slide,
  // as asserted above, and a page above the clone cap still slides with
  // no ghost under it.
  const motion = readSource("..", "components", "ui", "motion-helpers.tsx");
  expect(motion, "no page-transition mark is written or cleared").not.toContain(
    "transitioning",
  );
  expect(
    motion.indexOf("if (!snapshot.clone) {"),
    "the clone-less slide branch is still there",
  ).toBeGreaterThan(0);
  // The moving flag only ever steps controls aside: a transform, radius or
  // shadow added to the page column would start a second, phantom transition.
  // Both spellings are scanned, closing the blind spot a class-only check left
  // for attribute-keyed rules.
  expect(
    movingFlagGeometry(shell),
    "no moving flag transforms, rounds or shadows the page",
  ).toEqual([]);

  // The chips row still clips its own overflow: the fade is a shared mask on
  // the row, never a second scroller style or a script. One family in
  // screens.css draws its masks itself, the two-line cut that feathers a cut
  // facts line and a cut cell in a narrow table container.
  const maskedSelectors = cssRules(screens)
    .filter((rule) => rule.body.includes("mask-image"))
    .map((rule) => rule.selector);
  expect(
    maskedSelectors.every(
      (selector) =>
        selector.includes(".receipt-details") ||
        selector.includes(".data-table"),
    ),
    "the chips row draws no mask of its own",
  ).toBe(true);
  expect(hook.includes("data-fade"), "the hook marks no edge fades").toBe(
    false,
  );
  const chipsRow =
    mediaBlocks(screens, "@media (width < 768px)").find((block) =>
      block.includes("scroll-snap-type: x proximity"),
    ) ?? "";
  expect(chipsRow, "the chips row keeps its phone scroll block").toContain(
    ".section-chips {",
  );
  expect(
    tight(ruleBlock(chipsRow, ".section-chips {")),
    "the chips row keeps its snapped horizontal scroll",
  ).toContain("scroll-snap-type:xproximity;");
});

test("scroll edge fades ride one shared scroll-driven mask", () => {
  const globals = readSource("..", "globals.css");
  const screens = readSource("..", "styles", "screens.css");
  const hook = readSource("..", "hooks", "use-section-chips-scroll.ts");
  const board = readSource("..", "components", "register-board.tsx");
  const main = readSource("..", "..", "main.tsx");
  const watcher = readSource("..", "lib", "scroll-edge-fades.ts");
  const tight = (css: string) => css.replace(/\s+/g, "");

  // One class pair owns the whole recipe: a registered custom property per
  // edge, a mask that reads them, and a scroll timeline per axis. A container
  // only adds the class, so no component repeats a gradient or a listener.
  expect(tight(globals), "the shared fade declares both axes").toContain(
    ".scroll-edge-fade-x,.scroll-edge-fade-y{",
  );
  expect(
    tight(globals),
    "the fade only runs where scroll timelines do",
  ).toContain("@supports(animation-timeline:scroll()){");
  expect(tight(globals), "the sideways mask reads the start band").toContain(
    "mask-image:linear-gradient(toright,transparent0,blackvar(--scroll-fade-start),blackcalc(100%-var(--scroll-fade-end)),transparent100%),linear-gradient(black,black);",
  );
  expect(tight(globals), "the upright mask reads the same bands").toContain(
    "mask-image:linear-gradient(tobottom,transparent0,blackvar(--scroll-fade-start),blackcalc(100%-var(--scroll-fade-end)),transparent100%),linear-gradient(black,black);",
  );
  // The native scrollbar is part of what a mask paints, so a strip the shared
  // pass measured stays opaque and the fade stops at the thumb.
  expect(
    tight(globals),
    "the sideways mask keeps the scrollbar strip out of the fade",
  ).toContain(
    "mask-size:100%calc(100%-var(--scroll-fade-scrollbar-block,0px)),100%var(--scroll-fade-scrollbar-block,0px);",
  );
  expect(
    tight(globals),
    "the upright mask keeps its own scrollbar strip",
  ).toContain(
    "mask-size:calc(100%-var(--scroll-fade-scrollbar-inline,0px))100%,var(--scroll-fade-scrollbar-inline,0px)100%;",
  );
  // A leading edge that is already owned feathers the end alone, so the
  // start band and its gradient stop drop out of the mask.
  expect(
    tight(globals),
    "a trailing sideways fade leaves the start edge opaque",
  ).toContain(
    "mask-image:linear-gradient(toright,black0,blackcalc(100%-var(--scroll-fade-end)),transparent100%),linear-gradient(black,black);",
  );
  expect(
    tight(globals),
    "a trailing upright fade leaves the start edge opaque",
  ).toContain(
    "mask-image:linear-gradient(tobottom,black0,blackcalc(100%-var(--scroll-fade-end)),transparent100%),linear-gradient(black,black);",
  );
  expect(
    tight(watcher),
    "the shared pass measures the inline scrollbar",
  ).toContain('constSTRIP_INLINE="--scroll-fade-scrollbar-inline";');
  expect(
    tight(watcher),
    "the shared pass measures the block scrollbar",
  ).toContain('constSTRIP_BLOCK="--scroll-fade-scrollbar-block";');
  expect(
    tight(watcher),
    "the shared pass writes the strip it measured",
  ).toContain("element.style.setProperty(STRIP_INLINE,`${next.inline}px`);");
  expect(
    tight(globals),
    "the sideways timeline follows the inline axis",
  ).toContain("animation-timeline:scroll(selfinline),scroll(selfinline);");
  expect(
    tight(globals),
    "the upright timeline follows the block axis",
  ).toContain("animation-timeline:scroll(selfblock),scroll(selfblock);");
  expect(tight(globals), "a start band grows over the first travel").toContain(
    "@keyframesscroll-fade-start{from{--scroll-fade-start:0px;}to{--scroll-fade-start:var(--scroll-fade-size,20px);}}",
  );
  expect(
    tight(globals),
    "a short list caps the travel at half its scroll range",
  ).toContain(
    "animation-range:0min(var(--scroll-fade-travel,32px),50%),calc(100%-min(var(--scroll-fade-travel,32px),50%))100%;",
  );
  expect(tight(globals), "an end band shrinks over the last travel").toContain(
    "@keyframesscroll-fade-end{from{--scroll-fade-end:var(--scroll-fade-size,20px);}to{--scroll-fade-end:0px;}}",
  );
  // Reduced motion is position tracking, not a timed animation, so the fade
  // answers the global reset instead of disappearing with it.
  expect(
    tight(globals),
    "reduced motion keeps the scroll-driven fade",
  ).toContain("animation-name:scroll-fade-start,scroll-fade-end!important;");
  expect(
    tight(globals),
    "forced colors and stronger contrast drop the mask",
  ).toContain("mask-image:none!important;");
  expect(
    tight(globals),
    "the app's High and Maximum contrast keep the plain edge",
  ).toContain(
    ':root:is([data-contrast="high"],[data-contrast="max"]):is(.scroll-edge-fade-x,.scroll-edge-fade-y){mask-image:none!important;animation:none!important;}',
  );
  expect(
    tight(globals),
    "a fitted container drops the mask and its animations",
  ).toContain(
    '.scroll-edge-fade-x[data-scroll-fade="none"],.scroll-edge-fade-y[data-scroll-fade="none"]{mask-image:none!important;animation:none!important;}',
  );

  // The phone chips row opts in and sizes the band to the padding a snapped
  // chip sits in, so the selected chip stays fully opaque.
  expect(board, "the phone board tabs take the shared fade").toContain(
    '"section-chips register-board-tabs scroll-edge-fade-x"',
  );
  const chipsRow =
    mediaBlocks(screens, "@media (width < 768px)").find((block) =>
      block.includes("scroll-snap-type: x proximity"),
    ) ?? "";
  expect(
    tight(ruleBlock(chipsRow, ".section-chips {")),
    "the chips row sizes the fade to its own inset",
  ).toContain("--scroll-fade-size:var(--gutter);");
  expect(
    tight(ruleBlock(chipsRow, ".ui-register .section-chips {")),
    "a register row keeps its band as wide as its scroll padding",
  ).toContain(
    "scroll-padding-inline:var(--gutter);--scroll-fade-size:var(--gutter);",
  );
  // The fade is pure CSS: no shared hook watches a scroll offset for it.
  expect(hook.includes("data-fade"), "no script marks an edge fade").toBe(
    false,
  );
  // A register table owns both cut edges with its pinned identity and action
  // columns and the shade strip each one casts, so it paints no band of its
  // own and keeps the plain clip.
  const card = readSource("..", "components", "register-card.tsx");
  expect(card, "the register table takes no fade class").not.toContain(
    "scroll-edge-fade-x",
  );
  expect(card, "the register table is the plain scroller").toContain(
    'className="register-table-scroll"',
  );
  expect(
    tight(ruleBlock(screens, ".register-table-scroll {")),
    "the table keeps its identity and action focus clearance",
  ).toContain(
    "scroll-padding-inline-start:calc(var(--register-identity-w,11rem)+var(--space-inline));scroll-padding-inline-end:calc(var(--register-actions-w,0px)+var(--space-3));",
  );
  expect(
    tight(globals),
    "a decorated container keeps its whole ring on focus and on a focused control",
  ).toContain(
    ":is(.scroll-edge-fade-x,.scroll-edge-fade-y):focus-visible,:is(.scroll-edge-fade-x,.scroll-edge-fade-y):has(:focus-visible){mask-image:none;}",
  );
  // The one companion pass states fitted containers, because Chromium keeps
  // the last frame of a scroll animation when the timeline goes inactive. The
  // component that owns a scroller hands it over through its own ref, so boot
  // starts no sweep and no observer walks the body subtree.
  expect(main, "boot starts no page-wide fade sweep").not.toContain(
    "initScrollEdgeFades",
  );
  expect(
    watcher,
    "the pass attaches through the ref its component owns",
  ).toContain("export function useScrollEdgeFade");
  expect(
    watcher.includes("document.body") || watcher.includes("querySelector"),
    "the pass never scans the page for containers",
  ).toBe(false);
  expect(
    watcher.includes("subtree: true"),
    "no observer watches a subtree",
  ).toBe(false);
  expect(
    watcher,
    "the fade geometry runs in one shared layout frame",
  ).toContain("createLayoutFrame");
  expect(
    watcher,
    "the fitted pass reads overflow, never scroll offsets",
  ).toContain("scrollWidth - element.clientWidth");
  expect(
    watcher.includes('addEventListener("scroll"'),
    "the fitted pass adds no scroll listener",
  ).toBe(false);
  // A register table paints no band, so it never hands its scroller to the
  // fitted pass: its pinned columns answer for both cut edges.
  expect(card, "the register table takes no fitted fade pass").not.toContain(
    "useScrollEdgeFade(viewport);",
  );

  // A popup that can cut its list off paints its own fill, glass, radius and
  // shadow, so the mask never rides the popup: it would feather that surface
  // and drop the blur of a glass child. One inner viewport scrolls instead.
  const primitives = readSource("..", "components", "ui", "primitives.css");
  const viewport = tight(ruleBlock(primitives, ".ui-popup-scroll {"));
  expect(viewport, "the popup viewport owns the scroll").toContain(
    "overflow-y:auto;",
  );
  expect(viewport, "the popup viewport gives way to the popup's cap").toContain(
    "min-height:0;",
  );
  expect(
    tight(ruleBlock(primitives, ".ui-menu > .ui-select-search {")),
    "the option search leads the popup instead of sticking inside a scroller",
  ).not.toContain("position:sticky;");

  const select = readSource("..", "components", "ui", "select.tsx");
  const combobox = readSource("..", "components", "ui", "combobox.tsx");
  const moreMenu = readSource("..", "components", "more-menu.tsx");
  const whatsapp = readSource("..", "components", "whatsapp-toolbar.tsx");
  const controls = readSource("..", "components", "register-controls.tsx");
  const dateField = readSource("..", "components", "ui", "date-field.tsx");
  const monthField = readSource("..", "components", "ui", "month-field.tsx");
  for (const [name, source] of [
    ["the select popup", select],
    ["the combobox popup", combobox],
    ["the More menu", moreMenu],
    ["the WhatsApp account menu", whatsapp],
  ] as const) {
    expect(source, `${name} clips instead of scrolling itself`).toContain(
      "overflow-hidden",
    );
    expect(
      /ui-menu[^"]*scroll-edge-fade/.test(source),
      `${name} never carries the mask itself`,
    ).toBe(false);
  }
  expect(select, "the option list is the popup viewport").toContain(
    '"ui-popup-scroll scroll-edge-fade-y"',
  );
  expect(combobox, "the combobox list is the popup viewport").toContain(
    "scroll-edge-fade-y flex max-h-[min(20rem,calc(var(--available-height)-1rem))] flex-col gap-1 overflow-y-auto overscroll-contain scroll-py-1",
  );
  // Each viewport hands its own node to the shared fade pass, so the div
  // carries the ref of the component that owns it beside the two classes.
  const popupViewport =
    /<div\s+(?:ref=\{\w+\}\s+)?className="ui-popup-scroll scroll-edge-fade-y"/;
  for (const [name, source] of [
    ["the More menu", moreMenu],
    ["the WhatsApp account menu", whatsapp],
    ["the filter panel", controls],
    ["the calendar", dateField],
    ["the month grid", monthField],
  ] as const) {
    expect(source, `${name} scrolls its rows in the popup viewport`).toMatch(
      popupViewport,
    );
  }
  for (const [name, className] of [
    ["the calendar popover", ".date-picker-popover.ui-popover {"],
    ["the month popover", ".month-picker-popover.ui-popover {"],
  ] as const) {
    expect(tight(ruleBlock(primitives, className)), `${name} clips`).toContain(
      "overflow:hidden;",
    );
  }
});

test("a sheet's keyboard scroll padding outranks the fade band", () => {
  const globals = readSource("..", "globals.css");
  const primitives = readSource("..", "components", "ui", "primitives.css");
  const tight = (css: string) => css.replace(/\s+/g, "");
  /** The whitened body of the one live rule with this exact selector. */
  const bodyOf = (css: string, selector: string) =>
    tight(cssRules(css).find((rule) => rule.selector === selector)?.body ?? "");

  // The fade's own rule is unlayered, so it outranks every component rule in
  // the components layer. The block edges are therefore a floor: the band, or
  // the room the container already keeps, whichever is larger. A plain
  // `scroll-padding-block` shorthand would reset both edges to the band and
  // take a sheet's keyboard padding with it.
  const fade = bodyOf(globals, ".scroll-edge-fade-y");
  expect(
    fade,
    "the upright fade never resets both block edges at once",
  ).not.toContain("scroll-padding-block:");
  expect(
    fade,
    "the start edge keeps the larger of the band and the container's inset",
  ).toContain(
    "scroll-padding-block-start:max(var(--scroll-fade-size,20px),var(--scroll-fade-inset-block-start,0px));",
  );
  expect(
    fade,
    "the end edge keeps the larger of the band and the container's inset",
  ).toContain(
    "scroll-padding-block-end:max(var(--scroll-fade-size,20px),var(--scroll-fade-inset-block-end,0px));",
  );

  // Each sheet scroller states the phone keyboard's room as the fade's floor,
  // beside the scroll padding it already keeps, so a focused control clears
  // the keys and the band whatever one stylesheet layer outranks the other.
  const keyboardPad =
    "--scroll-fade-inset-block-end:var(--sheet-keyboard-pad,0px);";
  for (const [name, selector] of [
    ["the field sheet body", ".ui-field-sheet-scroll"],
    ["the form sheet choice list", ".ui-form-sheet-choice-scroll"],
  ] as const) {
    const rule = bodyOf(primitives, selector);
    expect(rule, `${name} keeps the keyboard pad as its fade floor`).toContain(
      keyboardPad,
    );
    expect(rule, `${name} still declares the pad it falls back to`).toContain(
      "scroll-padding-bottom:var(--sheet-keyboard-pad,0px);",
    );
  }
  const rowSheet = bodyOf(primitives, ".row-sheet-body");
  expect(
    rowSheet,
    "the row sheet keeps its grid inset at the start edge",
  ).toContain("--scroll-fade-inset-block-start:var(--space-grid);");
  expect(
    rowSheet,
    "the row sheet keeps the grid inset and the keyboard pad at the end edge",
  ).toContain(
    "--scroll-fade-inset-block-end:calc(var(--space-grid)+var(--sheet-keyboard-pad,0px));",
  );
});

test("the phone drawer scrolls the whole sidebar with no scrollbar line", () => {
  const shell = readSource("..", "components", "shell.css");
  /** Whitespace away: the formatter wraps these rules at its own width. */
  const tight = (css: string) => css.replace(/\s+/g, "");

  // The drawer body is the phone's only scroll container, and its scrollbar
  // chrome is hidden so no line is drawn down its edge. Touch, wheel and
  // keyboard scrolling are untouched by that. The popup itself only keeps the
  // header in place and clips the body to its own width.
  const drawer = anchoredRuleBlock(shell, /^\.shell-nav-drawer \{/m);
  expect(drawer, "the drawer keeps its own rule").toContain("overflow: hidden");
  const body = ruleBlock(shell, ".shell-drawer-scroll {");
  expect(body, "the drawer body carries the scroll").toContain(
    "overflow-y: auto",
  );
  expect(tight(body), "the drawer body hides its scrollbar").toContain(
    "scrollbar-width:none;",
  );
  expect(tight(body), "the drawer body hides its scrollbar").not.toContain(
    "scrollbar-width:thin;",
  );
  expect(tight(body), "the drawer body grows past the header").toContain(
    "flex:11auto;",
  );
  expect(
    tight(ruleBlock(shell, ".shell-drawer-scroll::-webkit-scrollbar,")),
    "the drawer body hides the webkit scrollbar",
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

  // Settings rides in normal flow at the end of the drawer body, so the body
  // scrolls it together with the rows instead of pinning a footer.
  const footer = ruleBlock(shell, ".shell-nav-drawer .shell-sidebar-footer {");
  expect(footer, "the drawer keeps its footer rule").toContain(
    "background: var(--sidebar)",
  );
  expect(tight(footer), "the drawer's footer is never pinned").not.toContain(
    "position:sticky;",
  );

  // The wrapper fills the body when the items fit and grows past it when they
  // do not, so the body's scroll range always covers the footer. It carries no
  // transform of its own at rest.
  const content = ruleBlock(shell, ".shell-drawer-content {");
  expect(tight(content), "the wrapper fills the drawer when it fits").toContain(
    "min-height:100%;",
  );
  expect(
    tight(content),
    "the wrapper grows past the drawer when the rows need more room",
  ).not.toContain("min-height:min-content;");
  expect(
    tight(content),
    "the wrapper never transforms, so the body keeps its own containing block",
  ).not.toContain("transform:");
});

test("MetricStrip keeps its phone geometry fixed between loading and loaded figures", () => {
  const source = readSource("metric-strip.tsx");
  const strip = source.slice(source.indexOf('<dd className="metric-value">'));
  const stripEnd = strip.indexOf("</dd>");
  const value = strip.slice(0, stripEnd);

  // The unit rides beside the value in BOTH branches, outside the loading
  // ternary, so the loaded figure never widens the line the placeholder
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
  const unitAt = value.indexOf('"metric-unit"');
  expect(
    unitAt,
    "the unit span is a sibling of the loading/loaded branches, so both render it",
  ).toBeGreaterThan(ternaryEnd);
  // While loading, the unit centres instead of baseline-aligning against the
  // empty bar (whose baseline is its bottom edge and would grow the line
  // past the loaded value's height).
  expect(
    value.slice(ternaryEnd),
    "the unit centres while the value is a placeholder bar",
  ).toContain("self-center");

  // Phone gathers its notes on one line under the figures; a summary whose
  // metrics carry no note reserves the same line instead of dropping it. A
  // wide strip shows that same row whenever a note does not fit beside its
  // figure, so no note is ever cut with an ellipsis.
  const notesTernaryAt = source.indexOf("{showRow ? (");
  expect(notesTernaryAt).toBeGreaterThan(0);
  expect(
    source.indexOf("metric-strip-notes metric-strip-notes-empty"),
    "the empty notes placeholder exists and renders when no metric carries a note",
  ).toBeGreaterThan(notesTernaryAt);
  expect(
    source.indexOf('data-notes={notesRow ? "row" : undefined}'),
    "the strip states the row placement it measured, so CSS owns the look",
  ).toBeGreaterThan(0);
  expect(
    source,
    "a strip that reserves a notes line keeps it at every width, so the summary holds one height from skeleton to rows",
  ).toContain("const notesRow = !phone && (reserveNotes || notesFit);");
  expect(
    source,
    "the fit is measured on the note's own line, never guessed from its length",
  ).toContain("note.scrollWidth > note.clientWidth + 1");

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
  // Wide owns the fallback that row: a note too long for the figure's line
  // moves every note onto that row instead of being cut with an ellipsis, and
  // the reserved line keeps its height there while a strip loads.
  const wideSummary = mediaBlocks(screens, "@media (width >= 768px)").find(
    (block) => block.includes('.register-summary[data-notes="row"]'),
  );
  expect(
    wideSummary,
    "screens.css owns a wide block that places the notes row",
  ).toBeDefined();
  const rowNotes = wideSummary?.match(
    /\.register-summary\[data-notes="row"\][\s\S]*?:is\(\.metric-strip-notes, \.metric-strip-notes-empty\) \{([\s\S]*?)\}/,
  );
  expect(rowNotes, "the wide row is one line under the figures").not.toBeNull();
  expect((rowNotes?.[1] ?? "").replace(/\s+/g, "")).toContain(
    "border-top:var(--border-w)solidvar(--border);",
  );
  expect(
    ruleBlock(screens, ".register-summary .metric-detail"),
    "a wide note is never cut with an ellipsis",
  ).not.toContain("text-overflow");
});

test("phone board column tabs keep their gap above the board card", () => {
  const board = readSource("register-board.css");
  const screens = readSource("..", "styles", "screens.css");

  // The tabs only render on phone: the loaded board and its skeleton both
  // mount them behind `phone`, so no wide rule may carry their margin and
  // silently fight the phone one.
  expect(
    anchoredRuleBlock(board, /^[ \t]*\.register-board-tabs\s*\{/m),
    "the tabs have no unqualified rule left to fight the phone margin",
  ).toBe("");

  const phoneBoard = mediaBlocks(board, "@media (width < 768px)").find(
    (block) => block.includes(".section-chips.register-board-tabs"),
  );
  expect(phoneBoard, "the phone block styles the board tabs").toBeDefined();

  // screens.css loads after register-board.css and sets the phone
  // `margin-block` shorthand on the bare `.section-chips`, which wins at equal
  // specificity and collapses the gap to 0px. The second class lifts this rule
  // to (0,2,0), so the row's own 6px focus-room padding plus this 6px margin
  // keep the 12px rhythm the skeleton reserves, at any stylesheet order.
  expect(
    phoneBoard,
    "the tabs rule is qualified by the shared section-chips class",
  ).toMatch(/^[ \t]*\.section-chips\.register-board-tabs\s*\{/m);
  expect(
    phoneBoard,
    "no bare tabs rule can lose to the screens.css shorthand",
  ).not.toMatch(/^[ \t]*\.register-board-tabs\s*\{/m);
  expect(
    ruleBlock(phoneBoard ?? "", ".section-chips.register-board-tabs"),
    "the tabs restore the surface-padding rhythm minus the focus room",
  ).toContain(
    "margin-block-end: calc(var(--surface-padding) - var(--focus-room))",
  );
});

test("a register end never states a total or count line", () => {
  const screens = readSource("..", "styles", "screens.css");
  expect(
    ruleBlock(screens, ".register-reveal-end,"),
    "the end band is still the gapped row that carries loading and errors",
  ).toContain("gap: var(--space-inline)");
  // The phone band keeps a full control height plus the grid gap of clearance
  // above the floating action, so the action never covers its last line.
  const phoneBand = ruleBlocks(screens, ".register-reveal-end {").find(
    (block) => block.includes("padding-bottom"),
  );
  expect(
    phoneBand ?? "",
    "the phone end band stays clear of the floating action",
  ).toContain("padding-bottom: calc(var(--control-h-lg) + var(--space-grid))");

  // Rows that closed a list with "Showing all 12 records" are gone for good:
  // the heading count pill owns the total. Both rules that served that line are
  // dead, and a stale copy of either would style a line nobody may draw.
  expect(
    screens.includes(".register-reveal-end[data-compact]"),
    "the compact count row stays deleted",
  ).toBe(false);
  expect(
    screens.includes('.register-reveal-end > div[aria-hidden="true"]:empty'),
    "the count-centring sentinel rule stays deleted",
  ).toBe(false);

  // No business-app screen may print a bottom total. The copy below is the
  // shape that shipped in cards, tables, lists and board columns.
  const bottomTotal = /Showing\s+(?:all\b|1\s+record|\$\{)/i;
  const offenders = walkSources(join(MAIN_DIR, "ui"), (path) =>
    bottomTotal.test(readFileSync(path, "utf8")),
  );
  expect(
    offenders,
    `no ui source renders a bottom total line (${bottomTotal.source})`,
  ).toEqual([]);
});

test("register end anchors draw nothing and only a load or error shows", () => {
  const serverEnd = functionBody(
    readSource("register-server-end.tsx"),
    "RegisterServerEnd",
  );
  // The band exists only while loading or after a failed page, and it never
  // names a count or a total.
  expect(
    serverEnd.includes(
      '{(loading || error) && (\n        <div className="register-reveal-end">',
    ),
    "the end band renders only while loading or after an error",
  ).toBe(true);
  expect(
    /Showing/i.test(serverEnd),
    "the end band never prints a count or total",
  ).toBe(false);
  expect(
    serverEnd.includes("fmtInt"),
    "the end band formats no count or total",
  ).toBe(false);

  // The sentinel is the register's scroll anchor and the virtual window's
  // scroll origin, so it stays mounted at rest with no text of its own. It
  // keeps one real pixel of height: a zero-area target intersects with an
  // empty rect, so an observer that outlives its first frame never reports it
  // entering the scroll end and the next page is never requested.
  expect(
    serverEnd.includes("ref={sentinelRef}") &&
      serverEnd.includes('className="register-edge-sentinel"'),
    "the end sentinel stays mounted unconditionally",
  ).toBe(true);
  expect(
    serverEnd.includes("return null"),
    "the end anchor never unmounts the virtual window's scroll origin",
  ).toBe(false);
  expect(serverEnd).toContain("data-shown={shown}");
  expect(serverEnd).toContain("data-total={total}");

  // The client-reveal anchor is the empty box alone, with no text at all.
  const revealEnd = functionBody(
    readSource("register-controls.tsx"),
    "RegisterRevealEnd",
  );
  expect(revealEnd.includes("<p"), "the reveal end renders no text").toBe(
    false,
  );
  expect(revealEnd.includes("<span"), "the reveal end renders no text").toBe(
    false,
  );
  expect(revealEnd).toContain('className="register-server-end"');
  expect(revealEnd).toContain("data-shown={shown}");
  expect(revealEnd).toContain("data-total={total}");

  // The trigger's own pixel row is what makes an observer see it arrive.
  const sentinelRule = ruleBlock(
    readSource("..", "styles", "screens.css"),
    ".register-edge-sentinel {",
  );
  expect(sentinelRule, "the trigger owns its own rule").toContain(
    "block-size: 1px;",
  );
  expect(sentinelRule, "the trigger paints nothing").toContain(
    "pointer-events: none;",
  );

  // A hidden or collapsed anchor stops the scroll-to-load trigger and empties
  // the virtual window, so no stylesheet may hide either anchor.
  for (const file of [
    join("..", "styles", "screens.css"),
    join("..", "components", "process-overview.css"),
  ]) {
    const css = readSource(file);
    for (const block of ruleBlocks(css, ".register-server-end")) {
      const selector = block.slice(0, block.indexOf("{"));
      expect(
        /display:\s*(?:none|contents)/.test(block),
        `${file} keeps .register-server-end in flow for ${selector.trim()}`,
      ).toBe(false);
    }
  }
});

test("whole-app morphs glide on the compositor and settle on no resting transform", () => {
  const shell = readSource("..", "components", "shell.css");
  const heading = readSource("page-heading.tsx");
  const appShell = readSource("app-shell.tsx");
  const registerControls = readSource("register-controls.tsx");
  /** Whitespace away: the formatter wraps these declarations. */
  const tight = (css: string) => css.replace(/\s+/g, "");
  const phoneBlocks = mediaBlocks(shell, "@media (width < 768px)");
  const print = mediaBlocks(shell, "@media print").join("\n");

  /* Phone heading hands the title to the pill and takes it back. */
  const headingGhost = tight(ruleBlock(shell, ".shell-page-topic-morph-ghost"));
  expect(headingGhost, "the heading copy rides a fixed layer").toContain(
    "position:fixed;",
  );
  expect(headingGhost, "the heading copy never catches a pointer").toContain(
    "pointer-events:none;",
  );
  expect(
    print,
    "a printed sheet carries the page's own heading, never a live copy",
  ).toMatch(/\.shell-page-topic-morph-ghost\s*\{\s*display:\s*none;/);
  // The pill's own label waits for the copy, so the title never paints twice.
  expect(
    tight(
      ruleBlock(
        shell,
        '.shell-page-topic[data-morphing="true"] .shell-page-topic-label',
      ),
    ),
    "the pill's label steps aside mid-flight",
  ).toContain("opacity:0;");
  // The docked heading hides on phone only: a wide heading owns its page.
  const docked = '.page-title[data-heading-docked="true"]';
  const dockedTotal = shell.split(docked).length - 1;
  const dockedOnPhone = phoneBlocks.reduce(
    (sum, block) => sum + (block.split(docked).length - 1),
    0,
  );
  expect(dockedTotal, "the docked heading rule exists").toBeGreaterThan(0);
  expect(
    dockedOnPhone,
    "the docked heading is scoped to layouts below 768px",
  ).toBe(dockedTotal);
  expect(
    tight(ruleBlock(shell, docked)),
    "the docked heading hides behind the pill",
  ).toContain("opacity:0;");
  // Both guards the flight must read: the shared timing and reduced motion.
  expect(
    heading,
    "the heading copy flies on the shared enter and exit timing",
  ).toContain('getMotionTiming(visible ? "enter" : "exit")');
  expect(heading, "the flight follows live reduced motion").toContain(
    "useLiveReducedMotion()",
  );
  expect(heading, "reduced motion skips the flight").toContain("reduced ||");
  expect(heading, "an open Search owns the header morph").toContain(
    'bar.dataset.searchOpen === "true"',
  );
  expect(heading, "a heading or route change places the pill").toContain(
    "previous.heading !== heading",
  );
  expect(
    mediaBlocks(shell, "@media (prefers-reduced-motion: reduce)")
      .filter((block) => block.includes(".shell-page-topic-morph-ghost"))
      .join("\n"),
    "reduced motion never flies the heading copy",
  ).toMatch(/\.shell-page-topic-morph-ghost\s*\{\s*display:\s*none;/);
  expect(
    heading,
    "undocking composes a ScrollTimeline tracker so slow scrolls never lag behind the heading",
  ).toContain("createScrollTimeline(");
  expect(
    heading,
    "single-line morphs match the laid-out pill label width to avoid an optical-sizing pop",
  ).toContain("scaleX");
  expect(
    tight(
      ruleBlock(shell, '.shell-page-topic-morph-ghost[data-space="scroll"]'),
    ),
    "non-ScrollTimeline engines position the undocking copy inside the scroll stage",
  ).toContain("position:absolute;");

  /* Calendar and month picker step animations attach before first paint. */
  const calendar = readSource("ui", "calendar.tsx");
  const monthField = readSource("ui", "month-field.tsx");
  expect(
    calendar,
    "calendar month step animates in useLayoutEffect so frame 1 never flashes",
  ).toMatch(
    /useLayoutEffect\(\(\)\s*=>\s*\{\s*const direction = slideDirection/,
  );
  expect(
    monthField,
    "month picker year step animates in useLayoutEffect so frame 1 never flashes",
  ).toMatch(
    /useLayoutEffect\(\(\)\s*=>\s*\{\s*const direction = yearDirection/,
  );
  expect(
    calendar,
    "calendar reads the shared reduced-motion list instead of calling matchMedia per step",
  ).toContain("reducedMotionList()");
  expect(
    monthField,
    "month picker reads the shared reduced-motion list instead of calling matchMedia per step",
  ).toContain("reducedMotionList()");

  /* Phone corner glyph hands over to the one on the opposite edge: a fixed,
     untouchable copy that leaves on the surface curve. */
  const glyphCross = ruleBlock(shell, ".mobile-glyph-cross {");
  expect(
    tight(glyphCross),
    "the handing-over glyph rides a fixed layer",
  ).toContain("position:fixed;");
  expect(
    tight(glyphCross),
    "the handing-over glyph never catches a pointer",
  ).toContain("pointer-events:none;");
  expect(
    glyphCross,
    "the handed-over glyph leaves on the surface curve",
  ).toMatch(
    /animation:\s*mobile-glyph-leave var\(--duration-morph-open\) var\(--ease-surface\)\s*forwards;/,
  );
  const glyphReduced = mediaBlocks(
    shell,
    "@media (prefers-reduced-motion: reduce)",
  ).find((block) => block.includes(".mobile-glyph-cross"));
  expect(
    glyphReduced,
    "globals.css drops the handing-over glyph under reduced motion",
  ).toBeDefined();
  expect(
    tight(glyphReduced ?? ""),
    "reduced motion removes the glyph",
  ).toContain(".mobile-glyph-cross{display:none;}");
  /* Wide sidebar: one glyph gliding, one column sliding on the GPU. */
  expect(
    appShell,
    "toggle ghost parks on its landing transform so it never flashes at (0, 0)",
  ).toContain("ghost.style.transform = toTransform");
  const toggleGhost = tight(ruleBlock(shell, ".shell-sidebar-toggle-ghost"));
  expect(toggleGhost, "the toggle copy rides a fixed layer").toContain(
    "position:fixed;",
  );
  expect(toggleGhost, "the toggle copy never catches a pointer").toContain(
    "pointer-events:none;",
  );
  expect(
    print,
    "a printed sheet never carries a glyph that is in the air",
  ).toMatch(/\.shell-sidebar-toggle-ghost\s*\{\s*display:\s*none;/);
  expect(
    tight(
      ruleBlock(
        shell,
        '.shell-sidebar-toggle[data-icon-morphing="true"] > svg',
      ),
    ),
    "the incoming glyph waits behind the flying copy",
  ).toContain("opacity:0;");
  // Wide layouts open the sidebar as a real track: the panel's own inline size
  // travels on `--ease-surface` and the page column follows it in the same
  // layout, so the seam between the two paints on one frame every frame. A
  // translated column over a jumped inset is what this replaced, so no column
  // flight may come back.
  const wideCss = mediaBlocks(shell, "@media (width >= 768px)").join("\n");
  expect(
    wideCss,
    "the wide sidebar is a real track that travels its own inline size",
  ).toMatch(
    /\.shell-sidebar\s*\{[^}]*transition:\s*inline-size var\(--duration-navigation\) var\(--ease-surface\)/,
  );
  expect(
    wideCss,
    "a closed track takes no width and no transform of its own",
  ).toMatch(
    /\.app-shell-root\[data-sidebar="closed"\]\s+\.shell-sidebar\s*\{[^}]*inline-size:\s*0;[^}]*transform:\s*none;/,
  );
  expect(
    wideCss,
    "the page column follows the track in layout, never as a translated copy",
  ).toMatch(
    /\.app-shell-root\[data-sidebar="open"\]\s+\.app-shell-col\s*\{\s*margin-inline-start:\s*0;/,
  );
  expect(
    appShell,
    "the page column is never flown across the seam",
  ).not.toContain("translate3d(${dx}px, 0, 0)");
  expect(
    appShell,
    "the glyph flight lands and is removed, so no resting transform is left behind",
  ).toContain("flight.ghost.remove()");
  expect(
    appShell,
    "no `fill: forwards` keeps a containing block off the column",
  ).not.toMatch(/fill:\s*["']forwards["']/);
  expect(appShell, "the column's inset is never transitioned").not.toMatch(
    /margin(?:InlineStart|-inline-start)/,
  );
  expect(appShell, "the glide reads the navigation timing").toContain(
    'getMotionTiming("navigation")',
  );
  // The floating Scan weight pill is genuinely `position: fixed; bottom: 0`, so
  // it lifts on the compositor and follows a stepped keyboard on `translate`.
  const weightInput = readSource("weight-input.css");
  const scanPill = tight(ruleBlock(weightInput, ".weight-scan-pill"));
  expect(scanPill, "the Scan pill pins at bottom 0").toContain("bottom:0;");
  expect(
    scanPill,
    "the Scan pill lifts on the compositor, with the offset its row measured",
  ).toContain("translate:-50%calc(-1*max(");
  expect(
    weightInput,
    "a stepped keyboard moves the pill's translate, never its bottom",
  ).toMatch(
    /:root\[data-keyboard-animated="false"\] \.weight-scan-pill\s*\{[^}]*translate var\(--duration-morph-open\) var\(--ease-morph\)/,
  );

  /* Register filter chips: one GPU FLIP, never a resting transform. */
  expect(
    registerControls,
    "the chip row FLIP reads the shared timing",
  ).toContain('getMotionTiming(deltaY < 0 ? "enter" : "exit")');
  const flipAt = registerControls.indexOf("function animateFlip(");
  expect(flipAt, "the toolbar owns one FLIP helper").toBeGreaterThan(0);
  const flip = registerControls.slice(
    flipAt,
    registerControls.indexOf("\nexport function RegisterToolbar", flipAt),
  );
  expect(flip, "the FLIP ends on no resting transform").toContain(
    '{ transform: "translate3d(0, 0, 0)" }',
  );
  expect(
    flip,
    "no `fill` survives the FLIP, so sticky table headers keep working",
  ).not.toContain("fill");
});

test("a register loading frame holds its real row actions, disabled", () => {
  const source = readSource("register-loading.tsx");
  const screens = readSource("..", "styles", "screens.css");
  const tight = (css: string) => css.replace(/\s+/g, "");

  // The frame renders the same labelled, icon-led controls the loaded rows
  // render, so the action column holds the loaded width instead of collapsing
  // to grey pills the moment the rows land.
  expect(source, "one action list serves every register kind").toContain(
    "const ROW_ACTIONS: Record<RegisterKind",
  );
  for (const label of [
    'label: "Complete"',
    'label: "Change status"',
    'label: "Stock"',
    'label: "Record delivery"',
    'label: "Print 3 copies"',
    'label: "Turn off link"',
  ])
    expect(source, `the skeleton holds ${label}`).toContain(label);
  // The frame's own action button is the shared register capsule, held
  // disabled: one group class rides beside it, exactly as a loaded row states.
  const frameButton = source.slice(
    source.indexOf("function LoadingActionButton("),
    source.indexOf("/** Route and data loading"),
  );
  expect(frameButton, "the action is the shared register capsule").toContain(
    "{...REGISTER_ACTION}",
  );
  expect(frameButton, "the frame's action waits disabled").toContain(
    "disabled",
  );
  expect(
    frameButton,
    "the frame's action states which group it paints",
  ).toContain("className={group ? `register-row-action-${group}` : undefined}");

  const cell = source.slice(source.indexOf('column === "Actions" ? ('));
  expect(cell, "the action cell renders a real control").toContain(
    "<LoadingActionButton",
  );
  expect(
    cell.slice(0, cell.indexOf(") : (")),
    "the action cell paints no placeholder pill",
  ).not.toContain("<Skeleton");
  // The frame's action cells and the loaded rows' cells carry one class, so a
  // single rule keeps the column at exactly the width of the group it paints: a
  // percentage width gives the column no growth of its own, and a one-line
  // group then measures its own labels rather than a share of the table's
  // leftover space.
  const actionColumn = tight(
    cssRules(screens).find((rule) => rule.selector === ".register-col-actions")
      ?.body ?? "",
  );
  expect(
    actionColumn,
    "the action column asks for exactly the group's width",
  ).toContain("width:1%;");
  expect(
    actionColumn,
    "the group's labels never wrap inside the pinned cell",
  ).toContain("white-space:nowrap;");

  // A row carries both action groups and the stylesheet paints one, so the
  // frame holds the same two groups: whichever the container and the text size
  // call for, the column lands at the width the loaded rows keep.
  const frameCell = cell.slice(0, cell.indexOf(") : ("));
  expect(frameCell, "the frame holds the full labelled group").toContain(
    'group="full"',
  );
  expect(
    frameCell,
    "the frame holds the compact first action beside its More menu",
  ).toContain('group="compact"');
  expect(
    tight(frameCell),
    "the frame's More menu wears the loaded trigger's class",
  ).toContain('className="register-more-button"');
  const actions = readSource("register-card.tsx");
  expect(actions, "a row renders the full group").toContain(
    'button(action, "full")',
  );
  expect(actions, "a row renders the compact group").toContain(
    'button(next, "compact")',
  );
  // The full group paints only at the content column's cap with normal text,
  // and the compact pair paints everywhere else.
  expect(
    tight(ruleBlock(screens, ".data-table .register-row-action-full {")),
    "the full group is the exception that a cap rule switches on",
  ).toContain("display:none;");
  const capQuery = "@container register-table (width >= calc(70rem - 2px))";
  const capStart = screens.indexOf(capQuery);
  expect(
    capStart,
    "screens.css states the cap as a container query",
  ).toBeGreaterThan(0);
  // The block itself, balanced: its two rules decide which group paints.
  const capOpen = screens.indexOf("{", capStart);
  let depth = 0;
  let capEnd = screens.length;
  for (let index = capOpen; index < screens.length; index += 1) {
    if (screens[index] === "{") depth += 1;
    else if (screens[index] === "}") {
      depth -= 1;
      if (depth === 0) {
        capEnd = index + 1;
        break;
      }
    }
  }
  const capRule = tight(screens.slice(capStart, capEnd));
  expect(capRule, "the cap rule paints the full group").toContain(
    "display:inline-flex;",
  );
  for (const selector of [
    ".register-row-action-compact",
    ".register-more-button",
  ]) {
    expect(capRule, `the cap rule hides ${selector}`).toContain(selector);
  }
  for (const size of ["115", "120", "125", "130", "135", "140", "145", "150"]) {
    expect(
      capRule,
      `the cap rule stands down above 110 percent text, at ${size}`,
    ).toContain(`[data-text-size="${size}"]`);
  }
});
