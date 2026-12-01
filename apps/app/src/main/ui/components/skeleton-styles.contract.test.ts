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
