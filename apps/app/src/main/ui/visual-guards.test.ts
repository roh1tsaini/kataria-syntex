import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, test } from "bun:test";

/**
 * The few visual rules that only the source can show and that no other check
 * catches on every push: token-only colors, working feedback under reduced
 * motion, page changes that never flash, and fonts that load from the bundle.
 * Design values live in design.md; how a screen looks is checked in the browser.
 */

const here = import.meta.dirname;
if (!here) throw new Error("This test needs import.meta.dirname.");

const MAIN_DIR = join(here, "..");

const read = (...segments: string[]) =>
  readFileSync(join(here, ...segments), "utf8");

const withoutComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

function stylesheets(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return stylesheets(path);
    return name.endsWith(".css") ? [path] : [];
  });
}

/** The body of every balanced block that opens with `query`. */
function blocks(css: string, query: string): string[] {
  const found: string[] = [];
  for (let at = css.indexOf(query); at >= 0; at = css.indexOf(query, at + 1)) {
    let depth = 0;
    for (let index = css.indexOf("{", at); index < css.length; index++) {
      if (css[index] === "{") depth += 1;
      else if (css[index] === "}") {
        depth -= 1;
        if (depth === 0) {
          found.push(css.slice(at, index + 1));
          break;
        }
      }
    }
  }
  return found;
}

test("no stylesheet outside globals.css hardcodes a colour", () => {
  const offenders = stylesheets(MAIN_DIR)
    .map((path) => relative(MAIN_DIR, path).replaceAll("\\", "/"))
    .filter(
      (name) =>
        name !== "ui/globals.css" &&
        /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\boklch\(|\bhsl\(/.test(
          withoutComments(readFileSync(join(MAIN_DIR, name), "utf8")),
        ),
    );
  expect(offenders, "every colour outside globals.css reads a token").toEqual(
    [],
  );
});

test("every pending indicator keeps moving under reduced motion", () => {
  // The global reset stops every animation, so each working indicator is named
  // back on: pending work must never look frozen.
  const reduced = blocks(
    withoutComments(read("globals.css")),
    "@media (prefers-reduced-motion: reduce)",
  ).join("\n");
  for (const selector of [
    '[data-slot="spinner"]',
    ".animate-spin",
    ".ui-skeleton",
    '[data-slot="progress-indicator"][data-indeterminate]',
    "reduced-spinner-pulse",
  ])
    expect(reduced, selector).toContain(selector);
});

test("page transitions never start a visible frame from transparent", () => {
  const source = read("components", "ui", "motion-helpers.tsx");
  // `fill: "backwards"` plus a delay paints the first keyframe before the
  // animation starts, which is the classic page flicker.
  expect(source).not.toContain('fill: "backwards"');
  expect(source).not.toContain("delay:");

  const keyframes = [
    ...source.matchAll(/(?:frame|content)\.animate\(\s*(\[[\s\S]*?\])/g),
  ].map((match) => match[1]);
  expect(keyframes.length).toBeGreaterThan(0);
  for (const frames of keyframes) {
    expect(frames).not.toMatch(/opacity:\s*0(?!\.\d)/);
  }
});

test("every app page takes its fonts from the bundle, never a CDN", () => {
  for (const page of ["index.html", "whatsapp.html", "whatsapp-menu.html"]) {
    const html = read("..", "..", "..", page);
    expect(html, `${page} keeps font-src 'self' data:`).toContain(
      "font-src 'self' data:",
    );
    expect(html, `${page} loads no hosted font`).not.toMatch(
      /fonts\.(?:googleapis|gstatic)\.com/,
    );
  }
});

/** Every component and page file, for the copy and structure rules below. */
function components(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return components(path);
    return name.endsWith(".tsx") && !name.includes(".test.") ? [path] : [];
  });
}

const nameOf = (path: string) => relative(MAIN_DIR, path).replaceAll("\\", "/");

test("no text size is a fixed pixel value", () => {
  // A pixel size ignores the text-size setting (design.md Section 2.2).
  const offenders = stylesheets(MAIN_DIR).flatMap((path) =>
    [
      ...withoutComments(readFileSync(path, "utf8")).matchAll(
        /font-size:\s*[\d.]+px/g,
      ),
    ].map((match) => `${nameOf(path)}: ${match[0]}`),
  );
  expect(offenders).toEqual([]);
});

test("the shared headings are styled in one place", () => {
  for (const heading of ["section-title", "sub-title"]) {
    const owners = stylesheets(MAIN_DIR)
      .filter((path) =>
        new RegExp(`(^|\\n)\\.${heading}[\\s,{]`).test(
          withoutComments(readFileSync(path, "utf8")),
        ),
      )
      .map(nameOf);
    expect(owners, heading).toEqual(["ui/styles/screens.css"]);
  }
});

test("no page stands grey blocks in place of its rows", () => {
  // A loading frame is built from the real row's own parts, in the shared
  // skeleton files (design.md Section 4, "Register loading").
  const offenders = components(join(here, "pages")).filter((path) =>
    /<Skeleton\s+className="[^"]*\bw-full\b/.test(readFileSync(path, "utf8")),
  );
  // The two that remain stand for form boxes and the QR card, not for rows.
  expect(offenders.map(nameOf)).toEqual([
    "ui/pages/masters.tsx",
    "ui/pages/scan-approve.tsx",
  ]);
});

test("a popup draws one Close button", () => {
  // DialogContent draws its own Close unless told not to, so a popup with a
  // Close in its own header has to switch the shared one off.
  const offenders = components(here).filter((path) => {
    const source = readFileSync(path, "utf8");
    const popups = source.match(/<DialogContent\b/g)?.length ?? 0;
    const off = source.match(/showCloseButton=\{false\}/g)?.length ?? 0;
    return popups > 0 && off < popups && /<CloseButton\b/.test(source);
  });
  expect(offenders.map(nameOf)).toEqual([]);
});

test("an empty state never repeats itself under its title", () => {
  const common = new Set(
    "a an and the to of in is it your this that no".split(" "),
  );
  const words = (text: string) =>
    text
      .replace(/<[^>]+>|[{}"?:]/g, " ")
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter((word) => word.length > 1 && !common.has(word));
  const offenders = components(here).flatMap((path) =>
    [
      ...readFileSync(path, "utf8").matchAll(
        /<EmptyTitle>([^<{]+)<\/EmptyTitle>\s*<EmptyDescription>([^<{]+)<\/EmptyDescription>/g,
      ),
    ]
      .filter(([, title, line]) => {
        const said = new Set(words(title));
        const again = words(line).filter((word) => said.has(word));
        return said.size > 0 && again.length > said.size / 2;
      })
      .map(([, title]) => `${nameOf(path)}: ${title.trim()}`),
  );
  expect(offenders).toEqual([]);
});

test("the stylesheet layers keep their order whichever file loads first", () => {
  expect(
    withoutComments(read("components", "ui", "primitives.css")).indexOf(
      "@layer theme, base, components, utilities;",
    ),
  ).toBeGreaterThanOrEqual(0);
});

test("every menu is split by the one shared line", () => {
  // A second divider style is how one menu ends up spaced unlike the next.
  const offenders = components(here).flatMap((path) =>
    [
      ...readFileSync(path, "utf8").matchAll(
        /(?:\.Separator|role="separator")[^>]*?className="([^"]+)"/g,
      ),
    ]
      .filter(([, name]) => name !== "ui-menu-divider")
      .map(([, name]) => `${nameOf(path)}: ${name}`),
  );
  expect(offenders).toEqual([]);
});

test("the count on a chosen chip swaps the chip's own two colors", () => {
  // A darker shade of the chip hid the figure (design.md Section 1).
  const css = withoutComments(read("styles", "screens.css"));
  const rule =
    /\.section-chip:is\([^)]*\)\s*\.section-chip-count \{([^}]*)\}/.exec(css);
  expect(rule?.[1]).toContain("background: var(--primary-foreground)");
  expect(rule?.[1]).toContain("color: var(--primary)");
});
