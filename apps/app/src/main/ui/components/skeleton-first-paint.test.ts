import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { expect, test } from "bun:test";
import type { ReactNode } from "react";
import { compile } from "tailwindcss";
import { SHELL_ROUTES, SHELL_SKELETONS } from "./page-skeletons";

/**
 * First-paint guards for the loading screens. A skeleton only holds the screen
 * still when every route has its own, and every class it wears is styled by a
 * stylesheet that ships with the eager (statically imported) module graph: the
 * lazy app-shell and route chunks arrive after the skeleton has painted. These
 * checks walk that graph from the entry file and ask Tailwind which classes are
 * utilities, so unstyled markup fails here instead of on screen.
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
 * operands: `kind === "raw" && "some-class"` keeps only the class. */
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
    base: resolve(MAIN_DIR, "ui"),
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
/* Checks                                                               */
/* ------------------------------------------------------------------ */

const ENTRY = resolve(MAIN_DIR, "main.tsx");

/** Markup the boot and route skeletons paint. Every `*skeleton*.tsx` component
 * is picked up by name; these are the shared pieces they are built from. */
const SKELETON_SURFACES = [
  ...readdirSync(here).filter((name) => /skeleton[\w-]*\.tsx$/.test(name)),
  "register-chrome.tsx",
  "register-loading.tsx",
  "metric-strip.tsx",
  "page-layout.tsx",
  "motion.tsx",
  "ui/card.tsx",
];

/**
 * Classes the skeleton markup wears as inert markers: no stylesheet defines
 * them, on purpose. They scope tests or name a part; adding one here without
 * checking that would hide a real unstyled class.
 */
const INERT_MARKER_CLASSES: readonly string[] = [
  "shell-nav-section",
  "register-view-choices",
  "process-toolbar",
  "register-loading-column",
  "master-register",
  "sr-only",
  "work-page-back",
  "mobile-filter-action-anchor",
];

/** Tailwind's named group/peer markers compile to no rule of their own. */
const GROUP_MARKER = /^(?:group|peer)\/[\w-]+$/;

/** The element type behind a route skeleton, or undefined for raw nodes. */
function elementType(node: ReactNode): unknown {
  return typeof node === "object" && node !== null && "type" in node
    ? node.type
    : undefined;
}

test("every shell route owns one distinct skeleton", () => {
  expect(SHELL_ROUTES.length).toBeGreaterThan(1);
  const types = new Set<unknown>();
  for (const route of SHELL_ROUTES) {
    const skeleton = SHELL_SKELETONS[route];
    expect(skeleton, `a skeleton for ${route}`).toBeDefined();
    const type = elementType(skeleton);
    expect(typeof type, `${route} renders its own skeleton element`).toBe(
      "function",
    );
    types.add(type);
  }
  expect(types.size).toBe(SHELL_ROUTES.length);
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
    // A lazy skeleton, such as a form's, brings its stylesheets in its own
    // chunk, so the ones it imports count for it too.
    const own = new Set(
      eagerCssFiles(join(here, surface)).flatMap((file) => [
        ...selectorClasses(readFileSync(file, "utf8")),
      ]),
    );
    for (const token of classTokens(readSource(surface))) {
      if (defined.has(token) || own.has(token)) continue;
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

// A phase computed against a stale cycle desynchronizes every remounted
// skeleton, which reads as a flicker.
test("the skeleton component's cycle is the CSS pulse duration", () => {
  const cycle = /SKELETON_CYCLE_MS = (\d+)/.exec(readSource("motion.tsx"));
  const duration = /--duration-skeleton: (\d+)ms/.exec(
    readSource("..", "globals.css"),
  );
  if (!cycle || !duration) throw new Error("Missing the skeleton timing.");
  expect(Number(cycle[1])).toBe(Number(duration[1]));
});
