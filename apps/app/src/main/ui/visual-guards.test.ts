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
