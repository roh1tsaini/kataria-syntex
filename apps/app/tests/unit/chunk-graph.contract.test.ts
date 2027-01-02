import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { build } from "vite";

/**
 * Builds the production bundle once and checks the real chunk graph, not just
 * the config strings: overlay families must not import each other (except
 * drawer -> dialog, which Base UI Drawer genuinely depends on), the shell's
 * dialog closure must stay on the shared core, the progress/separator chunk
 * must not pull any overlay family, and the first paint of each page must stay
 * small.
 */

const APP_DIR = resolve(import.meta.dirname, "..", "..");

type Chunk = {
  file: string;
  source: string;
  imports: Set<string>;
  raw: number;
  gz: number;
};

let outDir = "";
const chunks = new Map<string, Chunk>();

function chunkName(prefix: string): string {
  const matches = [...chunks.keys()].filter((file) =>
    file.startsWith(`${prefix}-`),
  );
  if (matches.length !== 1)
    throw new Error(
      `Expected one ${prefix} chunk, found ${matches.join(", ")}`,
    );
  return matches[0];
}

function closure(name: string): Set<string> {
  const seen = new Set<string>();
  const stack = [name];
  while (stack.length) {
    const current = stack.pop();
    if (!current || seen.has(current)) continue;
    const chunk = chunks.get(current);
    if (!chunk) continue;
    seen.add(current);
    for (const next of chunk.imports) stack.push(next);
  }
  return seen;
}

const KNOWN_PREFIXES = [
  "vendor-overlay-dialog",
  "vendor-overlay-drawer",
  "vendor-overlay-select",
  "vendor-overlay-combobox",
  "vendor-overlay-menu",
  "vendor-overlay-shared",
  "vendor-overlay-positioning",
  "vendor-overlay-utils",
  "vendor-ui-overlays",
  "shell-shared",
  "vendor-react",
  "vendor-router",
  "vendor-data",
  "appearance",
  "rolldown-runtime",
  "progress-bar",
  "register-more-menu",
  "more-menu-overlay",
  "lazy-menu",
  "lazy-overlay-error",
];

function prefixOf(file: string): string {
  return KNOWN_PREFIXES.find((prefix) => file.startsWith(`${prefix}-`)) ?? file;
}

function closurePrefixes(name: string): Set<string> {
  return new Set([...closure(name)].map(prefixOf));
}

function importsPrefixes(prefix: string): Set<string> {
  const chunk = chunks.get(chunkName(prefix));
  if (!chunk) throw new Error(`Missing ${prefix}`);
  return new Set([...chunk.imports].map(prefixOf));
}

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "kata-chunk-graph-"));
  await build({
    configFile: resolve(APP_DIR, "vite.config.ts"),
    logLevel: "silent",
    build: { outDir, emptyOutDir: true },
  });
  const assets = join(outDir, "assets");
  for (const file of readdirSync(assets)) {
    if (!file.endsWith(".js")) continue;
    const source = readFileSync(join(assets, file), "utf8");
    const imports = new Set<string>();
    for (const match of source.matchAll(
      /(?:from|import)\s*["']\.\/([^"']+\.js)["']/g,
    )) {
      imports.add(match[1]);
    }
    chunks.set(file, {
      file,
      source,
      imports,
      raw: Buffer.byteLength(source),
      gz: gzipSync(source).length,
    });
  }
}, 120_000);

afterAll(() => {
  if (outDir) rmSync(outDir, { recursive: true, force: true });
});

test("overlay families do not import each other except drawer -> dialog", () => {
  const dialog = importsPrefixes("vendor-overlay-dialog");
  expect(dialog.has("vendor-overlay-shared")).toBe(true);
  for (const forbidden of [
    "vendor-overlay-drawer",
    "vendor-overlay-select",
    "vendor-overlay-menu",
    "vendor-overlay-positioning",
    "vendor-overlay-utils",
    "vendor-ui-overlays",
  ])
    expect(dialog.has(forbidden)).toBe(false);

  const select = importsPrefixes("vendor-overlay-select");
  expect(select.has("vendor-overlay-shared")).toBe(true);
  expect(select.has("vendor-overlay-positioning")).toBe(true);
  expect(select.has("vendor-overlay-utils")).toBe(true);
  for (const forbidden of [
    "vendor-overlay-dialog",
    "vendor-overlay-drawer",
    "vendor-overlay-menu",
  ])
    expect(select.has(forbidden)).toBe(false);

  const combobox = importsPrefixes("vendor-overlay-combobox");
  for (const family of [dialog, select])
    expect(family.has("vendor-overlay-combobox")).toBe(false);
  for (const forbidden of [
    "vendor-overlay-dialog",
    "vendor-overlay-drawer",
    "vendor-overlay-select",
    "vendor-overlay-menu",
  ])
    expect(combobox.has(forbidden)).toBe(false);

  const menu = importsPrefixes("vendor-overlay-menu");
  expect(menu.has("vendor-overlay-shared")).toBe(true);
  expect(menu.has("vendor-overlay-positioning")).toBe(true);
  expect(menu.has("vendor-overlay-utils")).toBe(true);
  for (const forbidden of [
    "vendor-overlay-dialog",
    "vendor-overlay-drawer",
    "vendor-overlay-select",
  ])
    expect(menu.has(forbidden)).toBe(false);

  const drawer = importsPrefixes("vendor-overlay-drawer");
  expect(drawer.has("vendor-overlay-dialog")).toBe(true);
  expect(drawer.has("vendor-overlay-shared")).toBe(true);
  expect(drawer.has("vendor-overlay-utils")).toBe(true);
  for (const forbidden of [
    "vendor-overlay-select",
    "vendor-overlay-menu",
    "vendor-overlay-positioning",
  ])
    expect(drawer.has(forbidden)).toBe(false);

  const uiOverlays = importsPrefixes("vendor-ui-overlays");
  expect(uiOverlays.has("vendor-overlay-shared")).toBe(true);
  expect(uiOverlays.has("vendor-overlay-utils")).toBe(true);
  for (const forbidden of [
    "vendor-overlay-dialog",
    "vendor-overlay-drawer",
    "vendor-overlay-select",
    "vendor-overlay-menu",
    "vendor-overlay-positioning",
  ])
    expect(uiOverlays.has(forbidden)).toBe(false);

  for (const shared of [
    "vendor-overlay-shared",
    "vendor-overlay-positioning",
    "vendor-overlay-utils",
  ]) {
    const imports = importsPrefixes(shared);
    for (const forbidden of [
      "vendor-overlay-dialog",
      "vendor-overlay-drawer",
      "vendor-overlay-select",
      "vendor-overlay-menu",
      "vendor-ui-overlays",
    ])
      expect(imports.has(forbidden)).toBe(false);
  }
});

test("the dialog closure stays on the shared core", () => {
  const dialogClosure = closurePrefixes(chunkName("vendor-overlay-dialog"));
  expect(dialogClosure.has("vendor-overlay-shared")).toBe(true);
  for (const forbidden of [
    "vendor-overlay-positioning",
    "vendor-overlay-utils",
    "vendor-overlay-drawer",
    "vendor-overlay-select",
    "vendor-overlay-menu",
    "vendor-ui-overlays",
  ])
    expect(dialogClosure.has(forbidden)).toBe(false);
});

test("the progress bar closure pulls no overlay family", () => {
  const uiOverlays = closurePrefixes(chunkName("vendor-ui-overlays"));
  expect(uiOverlays.has("vendor-overlay-shared")).toBe(true);
  expect(uiOverlays.has("vendor-overlay-utils")).toBe(true);
  for (const forbidden of [
    "vendor-overlay-dialog",
    "vendor-overlay-drawer",
    "vendor-overlay-select",
    "vendor-overlay-menu",
    "vendor-overlay-positioning",
  ])
    expect(uiOverlays.has(forbidden)).toBe(false);

  const progress = closurePrefixes(chunkName("progress-bar"));
  for (const forbidden of [
    "vendor-overlay-dialog",
    "vendor-overlay-drawer",
    "vendor-overlay-select",
    "vendor-overlay-menu",
    "vendor-overlay-positioning",
  ])
    expect(progress.has(forbidden)).toBe(false);
});

test("phone More chunks do not statically import the Menu family", () => {
  for (const prefix of ["register-more-menu", "more-menu-overlay"]) {
    const imports = importsPrefixes(prefix);
    for (const forbidden of [
      "vendor-overlay-menu",
      "vendor-overlay-select",
      "vendor-overlay-drawer",
      "vendor-overlay-positioning",
      "vendor-overlay-utils",
    ])
      expect(imports.has(forbidden)).toBe(false);
    const moreClosure = closurePrefixes(chunkName(prefix));
    for (const forbidden of [
      "vendor-overlay-menu",
      "vendor-overlay-select",
      "vendor-overlay-drawer",
      "vendor-overlay-positioning",
      "vendor-overlay-utils",
    ])
      expect(moreClosure.has(forbidden)).toBe(false);
  }
  // The wide menu still loads on demand through the lazy-menu chunk.
  const lazyMenu = chunks.get(chunkName("lazy-menu"));
  expect(lazyMenu?.source).toContain("vendor-overlay-menu-");
});

/** Every chunk a built page loads before any user action. */
function firstPaint(page: string): string[] {
  const html = readFileSync(join(outDir, page), "utf8");
  const loaded = new Set<string>();
  for (const match of html.matchAll(/(?:src|href)="\/assets\/([^"]+\.js)"/g)) {
    for (const file of closure(match[1])) loaded.add(file);
  }
  return [...loaded];
}

function loadedFrom(files: string[], groups: string[]): string[] {
  return files.filter((file) =>
    groups.some((group) => file.startsWith(`${group}-`)),
  );
}

test("the sign-in first paint ships no overlay, form, motion, Zod or register query chunk", () => {
  const heavy = [
    "vendor-overlay-dialog",
    "vendor-overlay-drawer",
    "vendor-overlay-select",
    "vendor-overlay-combobox",
    "vendor-overlay-menu",
    "vendor-ui-overlays",
    "ui-form-fields",
    "shell-motion",
    "ui-forms",
    "vendor-zod",
    "register-queries",
  ];
  // Each group still exists under that name, so the check cannot pass empty.
  for (const group of heavy)
    expect(loadedFrom([...chunks.keys()], [group]), group).not.toEqual([]);

  const loaded = firstPaint("index.html");
  expect(loadedFrom(loaded, ["vendor-react"])).not.toEqual([]);
  expect(loadedFrom(loaded, heavy)).toEqual([]);
});

// The first page of every day, on a phone as well: it lists orders and opens
// its forms later, so nothing of a form may come with it.
test("Home loads without form fields, comboboxes or the record schemas", () => {
  const home = [...closure(chunkName("home"))];
  expect(loadedFrom(home, ["vendor-virtual"])).not.toEqual([]);
  for (const group of [
    "vendor-zod",
    "vendor-overlay-combobox",
    "ui-form-fields",
    "register-queries",
    "return-sheet",
  ]) {
    expect(loadedFrom([...chunks.keys()], [group]), group).not.toEqual([]);
    expect(loadedFrom(home, [group]), group).toEqual([]);
  }
});

test("the WhatsApp surfaces load without the business app shell", () => {
  for (const page of ["whatsapp.html", "whatsapp-menu.html"]) {
    const loaded = firstPaint(page);
    expect(loaded.length, page).toBeGreaterThan(0);
    expect(
      loadedFrom(loaded, [
        "vendor-react",
        "vendor-router",
        "vendor-data",
        "shell-shared",
      ]),
      page,
    ).toEqual([]);
  }
});

test("the build ships latin fonts only and a hashed theme script", () => {
  const assets = readdirSync(join(outDir, "assets"));
  const fonts = assets.filter((file) => file.endsWith(".woff2"));
  expect(fonts.length).toBeGreaterThan(0);
  expect(fonts.filter((file) => !/-(?:latin|latin-ext)-/.test(file))).toEqual(
    [],
  );

  // An unhashed copy would be cached across releases.
  expect(existsSync(join(outDir, "theme-init.js"))).toBe(false);
  expect(readFileSync(join(outDir, "index.html"), "utf8")).toMatch(
    /src="\/assets\/theme-init-[\w-]+\.js"/,
  );
});
