import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "bun:test";

/**
 * Contracts for the typography system, checked without a DOM.
 *
 * Inter Variable and Comfortaa Variable are the only fonts the app ships and
 * both are bundled from their packages, so every shell renders the same text
 * offline in Electron and Capacitor Android. Weights stay on 400, 500 and
 * 600: the three steps the design doc names, so a stray bold cannot smuggle
 * in a fourth. The one exception is the `threads.` brand wordmark at 700,
 * which the weight contract below confines to its own rule.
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

test("every entry loads the self-hosted font faces once", () => {
  const importLine = 'import "@/ui/fonts.css";';

  // Three pages: the app, the separate desktop WhatsApp overlay and its menu.
  for (const entry of ["main.tsx", "whatsapp/surface.ts", "whatsapp/menu.ts"]) {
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
  // script, and only latin and latin-ext are ever set. The Inter faces keep the
  // optical-size axis, which is why they are the opsz files. The third face
  // downloads nothing: it aliases the system sans under Inter's metrics, so
  // the swap-in replaces glyphs instead of reflowing the page. The last two
  // are Comfortaa's latin-ext and latin, the brand voice behind --font-brand.
  const ownFaces = readSource("fonts.css");
  const faces = ruleBlocks(ownFaces, "@font-face");
  expect(
    faces.length,
    "two Inter faces, one local metric-matched fallback and two Comfortaa faces",
  ).toBe(5);
  expect(ownFaces).toContain("inter-latin-opsz-normal.woff2");
  expect(ownFaces).toContain("inter-latin-ext-opsz-normal.woff2");
  expect(ownFaces).toContain("comfortaa-latin-wght-normal.woff2");
  expect(ownFaces).toContain("comfortaa-latin-ext-wght-normal.woff2");
  expect(ownFaces, "no other subset is bundled").not.toMatch(
    /cyrillic|greek|vietnamese/,
  );

  // The Comfortaa faces state the package's own axis and unicode ranges, so a
  // package update that moved either fails here instead of silently shipping a
  // different subset. The ranges mirror
  // @fontsource-variable/comfortaa/wght.css exactly, whitespace aside.
  const brand = faces.filter((face) => face.includes('"Comfortaa Variable"'));
  expect(brand.length, "Comfortaa latin-ext and latin faces").toBe(2);
  for (const face of brand) {
    expect(face).toContain("font-style: normal;");
    expect(face).toContain("font-display: swap;");
    expect(face).toContain("font-weight: 300 700;");
  }
  const rangeOf = (face: string | undefined): string => {
    const value = face
      ? /unicode-range:\s*([^;]+);/.exec(face)?.[1]
      : undefined;
    return (value ?? "").replace(/\s+/g, "");
  };
  const brandExt = brand.find((face) =>
    face.includes("comfortaa-latin-ext-wght-normal.woff2"),
  );
  const brandLatin = brand.find((face) =>
    face.includes("comfortaa-latin-wght-normal.woff2"),
  );
  expect(brandExt, "the Comfortaa latin-ext face is declared").toBeDefined();
  expect(brandLatin, "the Comfortaa latin face is declared").toBeDefined();
  expect(rangeOf(brandExt), "the latin-ext range is the package's own").toBe(
    "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304," +
      "U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB," +
      "U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF",
  );
  expect(rangeOf(brandLatin), "the latin range is the package's own").toBe(
    "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304," +
      "U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215," +
      "U+FEFF,U+FFFD",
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

test("the app depends on the Inter and Comfortaa packages, never on Geist", () => {
  const pkg = JSON.parse(readSource("..", "..", "..", "package.json")) as {
    dependencies: Record<string, string>;
  };
  expect(pkg.dependencies["@fontsource-variable/inter"]).toBeDefined();
  expect(pkg.dependencies["@fontsource-variable/comfortaa"]).toBeDefined();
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

test("every page allows bundled fonts and loads none from a CDN", () => {
  for (const page of ["index.html", "whatsapp.html", "whatsapp-menu.html"]) {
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
  // exactly once, so no phone media block (first, second or future) can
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

test("the brand token leads with Comfortaa over the Inter faces", () => {
  // Declared in :root so var(--font-brand) resolves everywhere and in
  // @theme inline so Tailwind generates the utility; both carry one stack.
  expect(
    globals.split("--font-brand:").length - 1,
    "--font-brand is declared exactly twice",
  ).toBe(2);
  const brandStack =
    /--font-brand:\s*"Comfortaa Variable",\s*"Inter Variable",\s*"Inter Fallback",\s*sans-serif;/g;
  expect(
    globals.match(brandStack)?.length,
    "both declarations lead with Comfortaa and fall back to Inter",
  ).toBe(2);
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

/**
 * The one family allowed to read its figures proportionally: a secondary line
 * that mixes a date and a reference, where Inter's tabular hyphen spreads
 * "ORD-2" into "ORD - 2". The register's secondary table cell states the same
 * exception (design.md Section 2.2). Every other surface keeps tabular figures
 * so a column of numbers lines up.
 */
const PROPORTIONAL_FIGURE_SELECTORS = new Set([
  ".register-record-secondary",
  ".data-table .table-secondary",
  ".receipt-details",
  ".register-board-meta",
  ".register-board-detail",
]);

/** Every leaf `selector { body }` pair, at any nesting depth. */
function cssRules(css: string): { selector: string; body: string }[] {
  const rules: { selector: string; body: string }[] = [];
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (let at = 0; at < clean.length;) {
    const open = clean.indexOf("{", at);
    if (open < 0) return rules;
    let depth = 0;
    let end = open;
    for (; end < clean.length; end++) {
      if (clean[end] === "{") depth += 1;
      else if (clean[end] === "}") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    const selector = clean.slice(at, open).split("}").pop()?.trim();
    if (selector) rules.push({ selector, body: clean.slice(open + 1, end) });
    // Step inside the body so a rule nested in an at-rule is read as itself.
    at = open + 1;
  }
  return rules;
}

test("only a register's reference line falls back to proportional numerals", () => {
  const offenders: string[] = [];
  for (const path of sourceFiles(mainDir, [".css"])) {
    for (const rule of cssRules(readFileSync(path, "utf8"))) {
      // A shell whose body holds nested rules is not a declaration block.
      if (rule.body.includes("{")) continue;
      if (!/font-variant-numeric:\s*(normal|proportional-nums)/.test(rule.body))
        continue;
      if (
        rule.selector
          .split(",")
          .every((part) => PROPORTIONAL_FIGURE_SELECTORS.has(part.trim()))
      )
        continue;
      offenders.push(`${path.slice(appRoot.length + 1)} ${rule.selector}`);
    }
  }
  expect(offenders.join(", "), "figures stay tabular everywhere else").toBe("");
});

test("only weights 400, 500 and 600 reach the app besides the wordmark's 700", () => {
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
    // the ones the rules below pick. Comments are padded to spaces rather than
    // deleted, so a declaration's enclosing rule reads at the same index.
    const source = readFileSync(path, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, (comment) => " ".repeat(comment.length))
      .replace(/@font-face\s*\{[^}]*\}/g, "");
    const label = path.slice(appRoot.length + 1);

    for (const match of source.matchAll(/font-weight:\s*([^;]+);/g)) {
      const value = match[1].trim();
      if (value.startsWith("var(")) continue;
      if (allowed.has(value)) continue;
      // The brand wordmark is the one 700 in the app: the declaration must
      // sit inside the base `.threads-wordmark` rule and nowhere else.
      if (
        value === "700" &&
        path.endsWith(".css") &&
        match.index !== undefined
      ) {
        const open = source.lastIndexOf("{", match.index);
        const boundary = Math.max(
          source.lastIndexOf("}", open - 1),
          source.lastIndexOf("{", open - 1),
        );
        if (
          open > 0 &&
          source.slice(boundary + 1, open).trim() === ".threads-wordmark"
        ) {
          continue;
        }
      }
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

  expect(
    problems.join("\n"),
    "no weight outside 400/500/600 besides the wordmark",
  ).toBe("");

  // The exception is load-bearing: the base wordmark rule states the 700, so
  // the allowance above cannot drift to a selector that never uses it.
  const wordmark = ruleBlock(
    readSource("components", "shell-frame.css"),
    "\n.threads-wordmark {",
  );
  expect(wordmark, "the brand wordmark rule states its 700").toContain(
    "font-weight: 700;",
  );
});

test("the tracking ladder gives each heading rank its own token", () => {
  // design.md Section 2.2: -0.025em on a page title, -0.015em on a section
  // heading and -0.02em everywhere else. The two named rungs are read by the
  // rules below, so a page title never sits at the same tracking as the
  // section heading beneath it.
  expect(globals, "the page rung keeps its one value").toMatch(
    /--tracking-page: -0\.025em;/,
  );
  expect(globals, "the section rung keeps its one value").toMatch(
    /--tracking-section: -0\.015em;/,
  );

  const pageTitleRules = [
    ["shell-frame.css", ["components", "shell-frame.css"], "\n.page-title {"],
    [
      "shell.css",
      ["components", "shell.css"],
      "\n  .mobile-shell-header .shell-page-topic {",
    ],
    ["shell.css", ["components", "shell.css"], "\n  .phone-search-title {"],
    [
      "calculator-page.css",
      ["components", "calculator-page.css"],
      "\n.calculator-page-title-pill {",
    ],
  ] as const;

  for (const [file, segments, selector] of pageTitleRules) {
    const rule = ruleBlock(readSource(...segments), selector);
    expect(
      rule.length,
      `${file} ${selector.trim()} is still there`,
    ).toBeGreaterThan(0);
    expect(rule, `${file} ${selector.trim()} takes the page rung`).toContain(
      "letter-spacing: var(--tracking-page);",
    );
    expect(
      rule,
      `${file} ${selector.trim()} left the default rung`,
    ).not.toContain("var(--tracking-heading)");
  }

  const sectionTitleRules = [
    [
      "shell.css",
      ["components", "shell.css"],
      "\n.settings-dialog-section-title {",
    ],
    ["shell.css", ["components", "shell.css"], "\n.settings-section-title {"],
    [
      "work-tabs.css",
      ["components", "work-tabs.css"],
      "\n.whatsapp-pane-failed-title {",
    ],
    // The calendar's month header names a section under the date field, so it
    // does not keep the level-less default.
    [
      "primitives.css",
      ["components", "ui", "primitives.css"],
      "\n.calendar-heading {",
    ],
  ] as const;

  for (const [file, segments, selector] of sectionTitleRules) {
    const rule = ruleBlock(readSource(...segments), selector);
    expect(
      rule.length,
      `${file} ${selector.trim()} is still there`,
    ).toBeGreaterThan(0);
    expect(rule, `${file} ${selector.trim()} takes the section rung`).toContain(
      "letter-spacing: var(--tracking-section);",
    );
    expect(
      rule,
      `${file} ${selector.trim()} left the default rung`,
    ).not.toContain("var(--tracking-heading)");
  }

  // The shared components carry their own title classes, so the ladder reaches
  // them through the same two utilities.
  const componentTitles = [
    ["card.tsx", ["components", "ui", "card.tsx"]],
    ["dialog.tsx", ["components", "ui", "dialog.tsx"]],
    ["alert-dialog.tsx", ["components", "ui", "alert-dialog.tsx"]],
    ["sheet-top-bar.tsx", ["components", "ui", "sheet-top-bar.tsx"]],
    ["empty.tsx", ["components", "ui", "empty.tsx"]],
  ] as const;

  for (const [file, segments] of componentTitles) {
    const source = readSource(...segments);
    expect(
      source,
      `${file} card, dialog and sheet titles take the section rung`,
    ).toContain("tracking-(--tracking-section)");
    expect(source, `${file} keeps no title on the default rung`).not.toContain(
      "tracking-(--tracking-heading)",
    );
  }

  // The table head is dense chrome rather than a heading rank, so it keeps its
  // own neutral tracking instead of taking either rung.
  const tableHead = ruleBlock(
    readSource("styles", "screens.css"),
    "\n.data-table th {",
  );
  expect(
    tableHead.length,
    "the table head rule is still there",
  ).toBeGreaterThan(0);
  expect(tableHead, "a table head reads no heading rung").not.toMatch(
    /--tracking-(page|section|heading)/,
  );

  // The base heading rule stays the level-less default every consumer without
  // a rank reads.
  const headings = ruleBlock(globals, "\n  h1,\n  h2,\n  h3,");
  expect(headings, "the level-less default is unchanged").toContain(
    "letter-spacing: var(--tracking-heading);",
  );
});

test("interactive and selected states never change font weight", () => {
  const interactiveSelector =
    /:(?:hover|active|focus|focus-visible|focus-within|checked|target)\b|\[(?:aria-(?:pressed|selected|checked|current|expanded)|data-(?:selected|highlighted|active|pressed|checked|state|popup-open))\b[^\]]*\]|(?:^|[\s.>])[\w-]*-(?:active|selected|highlighted|pressed|checked)(?=$|[\s.,:>~+[])/;
  const interactiveTailwindWeight =
    /\b(?:hover|active|focus|focus-visible|focus-within|checked|pressed|selected|highlighted|current|expanded|aria-[\w[\]="'.:-]+|data-[\w[\]="'.:-]+|group-(?:hover|active|focus|checked|selected|data-[\w[\]="'.:-]+)|peer-(?:hover|active|focus|checked|selected|data-[\w[\]="'.:-]+)):font-(?:thin|extralight|light|normal|medium|semibold|bold|extrabold|black|\[[^\]]+\])/;
  const offenders: string[] = [];

  for (const path of sourceFiles(mainDir, [".css"])) {
    const label = path.slice(appRoot.length + 1);
    const css = readFileSync(path, "utf8");
    for (const rule of cssRules(css)) {
      if (rule.body.includes("{")) continue;
      if (!/font-weight\s*:/.test(rule.body)) continue;
      const selector = rule.selector.replace(/\s+/g, " ");
      if (!interactiveSelector.test(selector)) continue;
      offenders.push(`${label} ${selector}`);
    }
  }

  for (const path of sourceFiles(mainDir, [".ts", ".tsx"])) {
    const label = path.slice(appRoot.length + 1);
    const source = readFileSync(path, "utf8");
    const match = interactiveTailwindWeight.exec(source);
    if (match) offenders.push(`${label} ${match[0]}`);
  }

  expect(
    offenders.join("\n"),
    "controls keep their resting font-weight across click, hover, focus and selection",
  ).toBe("");
});
