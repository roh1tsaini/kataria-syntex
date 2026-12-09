import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "bun:test";

/**
 * Contracts for the typography system, checked without a DOM.
 *
 * Inter Variable is the only font the app ships and it is bundled from the
 * package, so every shell renders the same text offline in Electron and
 * Capacitor Android. Weights stay on 400, 500 and 600: the three steps the
 * design doc names, so a stray bold cannot smuggle in a fourth.
 */

const here = import.meta.dirname;
if (!here) throw new Error("This test needs import.meta.dirname.");

const readSource = (...segments: string[]) =>
  readFileSync(join(here, ...segments), "utf8");

const mainDir = join(here, "..");
const appRoot = join(here, "..", "..", "..");

/** Every file in a tree whose name ends with one of the given suffixes. */
function sourceFiles(dir: string, suffixes: string[]): string[] {
  const found: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      found.push(...sourceFiles(path, suffixes));
      continue;
    }
    if (name.includes(".test.")) continue;
    if (suffixes.some((suffix) => name.endsWith(suffix))) found.push(path);
  }
  return found;
}

/** The declarations of one CSS rule, by its selector text. */
function ruleBlock(css: string, selector: string): string {
  const start = css.indexOf(selector);
  if (start < 0) return "";
  const open = css.indexOf("{", start);
  if (open < 0) return "";
  let depth = 0;
  for (let index = open; index < css.length; index++) {
    if (css[index] === "{") depth += 1;
    else if (css[index] === "}") {
      depth -= 1;
      if (depth === 0) return css.slice(start, index + 1);
    }
  }
  return css.slice(start);
}

/** Every block of one rule selector, in source order, not just the first. */
function ruleBlocks(css: string, selector: string): string[] {
  const blocks: string[] = [];
  let rest = css;
  for (;;) {
    const start = rest.indexOf(selector);
    if (start < 0) return blocks;
    const block = ruleBlock(rest, selector);
    blocks.push(block);
    rest = rest.slice(start + block.length);
  }
}

const globals = readSource("globals.css");

test("both entries load the self-hosted Inter optical-size face once", () => {
  const importLine = 'import "@/ui/fonts.css";';

  // Two pages: the app and the separate desktop WhatsApp overlay.
  for (const entry of ["main.tsx", "whatsapp/surface.ts"]) {
    const source = readSource("..", ...entry.split("/"));
    expect(source, `${entry} imports the Inter face`).toContain(importLine);
    expect(
      source.split(importLine).length - 1,
      `${entry} imports it once`,
    ).toBe(1);
  }

  // The face has to arrive before the stylesheet that names it, so the first
  // paint never falls back to a system serif.
  const main = readSource("..", "main.tsx");
  expect(
    main.indexOf(importLine) < main.indexOf('import "@/ui/globals.css";'),
    "the font import sits above globals.css",
  ).toBe(true);

  // We declare the faces ourselves because Fontsource's stylesheets cover every
  // script, and only latin and latin-ext are ever set. Both keep the
  // optical-size axis, which is why they are the opsz files. The third face
  // downloads nothing: it aliases the system sans under Inter's metrics, so
  // the swap-in replaces glyphs instead of reflowing the page.
  const ownFaces = readSource("fonts.css");
  const faces = ruleBlocks(ownFaces, "@font-face");
  expect(
    faces.length,
    "latin, latin-ext and one local metric-matched fallback",
  ).toBe(3);
  expect(ownFaces).toContain("inter-latin-opsz-normal.woff2");
  expect(ownFaces).toContain("inter-latin-ext-opsz-normal.woff2");
  expect(ownFaces, "no other subset is bundled").not.toMatch(
    /cyrillic|greek|vietnamese/,
  );
  const fallback = faces.find((face) => face.includes('"Inter Fallback"'));
  expect(
    fallback,
    "the metric-matched fallback face is declared",
  ).toBeDefined();
  expect(fallback, "the fallback aliases the system sans faces").toContain(
    'local("Roboto")',
  );
  expect(fallback).toContain('local("Arial")');
  // Derived in fonts.css from Inter's metrics over Arial's average width:
  // size-adjust is the width ratio, each override Inter's vertical metric
  // divided by it.
  expect(fallback, "size-adjust matches Inter's average width").toContain(
    "size-adjust: 107.12%;",
  );
  expect(fallback, "ascent matches Inter's ascent").toContain(
    "ascent-override: 90.44%;",
  );
  expect(fallback, "descent matches Inter's descent").toContain(
    "descent-override: 22.52%;",
  );
  expect(fallback, "Inter carries no line gap").toContain(
    "line-gap-override: 0%;",
  );
});

test("the app depends on Inter only and never on Geist", () => {
  const pkg = JSON.parse(readSource("..", "..", "..", "package.json")) as {
    dependencies: Record<string, string>;
  };
  expect(pkg.dependencies["@fontsource-variable/inter"]).toBeDefined();
  expect(pkg.dependencies["@fontsource-variable/geist"]).toBeUndefined();

  // No manual face left in the stylesheet: the package owns the files and
  // their unicode ranges.
  expect(
    globals.includes("@font-face"),
    "globals.css declares no face of its own",
  ).toBe(false);
  expect(globals).not.toContain("@fontsource-variable/geist");
});

test("no Geist reference survives in the renderer", () => {
  const offenders = sourceFiles(mainDir, [".ts", ".tsx", ".css", ".html"])
    .filter((path) => /geist/i.test(readFileSync(path, "utf8")))
    .map((path) => path.slice(appRoot.length + 1));
  expect(offenders.join(", "), "zero Geist references").toBe("");
});

test("both pages allow bundled fonts and load none from a CDN", () => {
  for (const page of ["index.html", "whatsapp.html"]) {
    const html = readSource("..", "..", "..", page);
    expect(html, `${page} keeps font-src 'self' data:`).toContain(
      "font-src 'self' data:",
    );
    for (const host of ["fonts.googleapis.com", "fonts.gstatic.com"]) {
      expect(html, `${page} loads no ${host} font`).not.toContain(host);
    }
    expect(html, `${page} imports no font stylesheet`).not.toMatch(
      /<link[^>]+rel="stylesheet"[^>]+fonts/,
    );
  }
});

test("the type scale keeps body at 15px on both form factors", () => {
  expect(globals).toMatch(/--text-body: calc\(15px \* var\(--text-scale\)\);/);
  expect(globals).toMatch(/--leading-body: 1\.5;/);
  expect(globals).toMatch(/--tracking-heading: -0\.02em;/);

  // One body size everywhere: phones no longer grow it to 16px, which would
  // put phone and wide text on two different rhythms. The token is declared
  // exactly once, so no phone media block — first, second or future — can
  // override it.
  expect(
    globals.split("--text-body:").length - 1,
    "--text-body is declared exactly once",
  ).toBe(1);

  const phoneBlocks = ruleBlocks(globals, "@media (width < 768px)");
  expect(
    phoneBlocks.length,
    "the phone blocks are still there",
  ).toBeGreaterThan(0);
  for (const block of phoneBlocks) {
    expect(block, "phones keep the shared body size").not.toContain(
      "--text-body:",
    );
  }

  // Headings and body share one family, with the metric-matched local
  // fallback between Inter and the generic sans in both declarations.
  expect(
    globals.split(
      '--font-heading: "Inter Variable", "Inter Fallback", sans-serif;',
    ).length,
  ).toBe(3);
  expect(globals).toContain(
    '--font-sans: "Inter Variable", "Inter Fallback", sans-serif;',
  );
});

test("body text states the weight, smoothing and numeral rules", () => {
  const body = ruleBlock(globals, "\n  body {");
  expect(body.length, "the body rule is still there").toBeGreaterThan(0);
  expect(body).toContain("font-family: var(--font-sans);");
  expect(body).toContain("font-size: var(--text-body);");
  expect(body).toContain("font-weight: 400;");
  expect(body).toContain("line-height: var(--leading-body);");
  expect(body).toContain("font-optical-sizing: auto;");
  expect(body).toContain("-webkit-font-smoothing: antialiased;");
  expect(body).toContain("-webkit-text-size-adjust: 100%;");
  expect(body).toContain("text-size-adjust: 100%;");
  expect(body).toContain("font-variant-numeric: tabular-nums;");

  const html = ruleBlock(globals, "\n  html {");
  expect(html).toContain("font-optical-sizing: auto;");
  expect(html).toContain("-webkit-font-smoothing: antialiased;");
  expect(html).toContain("text-size-adjust: 100%;");
});

test("every heading level takes weight 600 and the heading tracking", () => {
  const headings = ruleBlock(globals, "\n  h1,\n  h2,\n  h3,");
  expect(headings.length, "the heading rule is still there").toBeGreaterThan(0);
  for (const level of ["h1", "h2", "h3", "h4", "h5", "h6"]) {
    expect(headings, `${level} is styled`).toMatch(
      new RegExp(`\\n  ${level}[,\\s]`),
    );
  }
  expect(headings).toContain("font-family: var(--font-heading);");
  expect(headings).toContain("font-weight: 600;");
  expect(headings).toContain("letter-spacing: var(--tracking-heading);");
  expect(headings).toContain("line-height: var(--leading-heading);");
  expect(headings).toContain("text-wrap: balance;");
});

test("heading figures take the heading line-height", () => {
  // A large figure reads as a heading, so it takes the one heading
  // line-height instead of a raw ratio: text size changes then never crop the
  // number inside its own box.
  const styles = [
    ["the weight scan reading", "camera-scanner.css", "\n.weight-scan-value {"],
    ["the draft totals", "draft-forms.css", "\n.draft-total-value {"],
  ] as const;

  for (const [label, file, selector] of styles) {
    const rule = ruleBlock(readSource("styles", file), selector);
    expect(rule.length, `${label} rule is still there`).toBeGreaterThan(0);
    expect(rule, `${label} uses the shared heading line-height`).toContain(
      "line-height: var(--leading-heading);",
    );
  }

  expect(globals, "the token keeps its one value").toMatch(
    /--leading-heading: 1\.2;/,
  );
});

test("codes and identifiers keep the system monospace face", () => {
  const code = ruleBlock(globals, ":is(code, kbd, samp, pre, .font-mono)");
  expect(code).toContain("font-family: var(--font-code);");
  expect(code).toContain("font-variant-numeric: tabular-nums slashed-zero;");

  // System faces only: a downloaded code font would break offline first paint.
  const fontCode = /--font-code:\s*([^;]+);/.exec(globals)?.[1] ?? "";
  expect(fontCode).toContain("monospace");
  expect(fontCode).not.toContain("url(");
});

test("no rule falls back to proportional numerals", () => {
  const offenders = sourceFiles(mainDir, [".css"])
    .filter((path) =>
      /font-variant-numeric:\s*(normal|proportional-nums)/.test(
        readFileSync(path, "utf8"),
      ),
    )
    .map((path) => path.slice(appRoot.length + 1));
  expect(offenders.join(", "), "figures stay tabular everywhere").toBe("");
});

test("only weights 400, 500 and 600 reach the app", () => {
  const allowed = new Set(["400", "500", "600", "inherit", "normal"]);
  const forbiddenUtilities = [
    "font-bold",
    "font-extrabold",
    "font-black",
    "font-light",
    "font-thin",
    "font-extralight",
    "font-[",
  ];
  const tooLight = new Set(["100", "200", "300", "350"]);
  const problems: string[] = [];

  for (const path of sourceFiles(mainDir, [".css", ".tsx"])) {
    // A variable face states its axis range in `font-weight`, not a chosen
    // step, so faces are out of scope here: the weights that reach the page are
    // the ones the rules below pick.
    const source = readFileSync(path, "utf8").replace(
      /@font-face\s*\{[^}]*\}/g,
      "",
    );
    const label = path.slice(appRoot.length + 1);

    for (const match of source.matchAll(/font-weight:\s*([^;]+);/g)) {
      const value = match[1].trim();
      if (value.startsWith("var(")) continue;
      if (allowed.has(value)) continue;
      problems.push(`${label}: font-weight: ${value}`);
    }

    // Custom weight properties feed a `font-weight` declaration above, so the
    // steps they store are the same steps.
    for (const match of source.matchAll(/--[\w-]*weight[\w-]*:\s*(\d+);/g)) {
      if (allowed.has(match[1])) continue;
      problems.push(`${label}: weight token ${match[1]}`);
    }

    for (const utility of forbiddenUtilities) {
      if (source.includes(utility)) problems.push(`${label}: ${utility}`);
    }

    // A bare numeric weight in a shorthand would dodge the declaration scan,
    // and the two ends of the scale are the ones that read as a mistake.
    for (const weight of tooLight) {
      if (new RegExp(`font-weight:\\s*${weight}\\b`).test(source)) {
        problems.push(`${label}: font-weight: ${weight}`);
      }
    }
  }

  expect(problems.join("\n"), "no weight outside 400/500/600").toBe("");
});
