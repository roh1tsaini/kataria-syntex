import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "bun:test";
import {
  completeSortOptions,
  oppositeSortLabel,
  SORT_LABEL_PAIRS,
  type RegisterSortOption,
} from "./register-controls";

/**
 * Contracts for the design-system rules the overhaul introduced.
 *
 * Each check names a rule that spans several files, so a later edit cannot
 * quietly undo it in one of them: the sort pickers, the scanner's
 * theme-invariant dim, the forced-colors coverage of the Appearance choices,
 * and the single source of colour tokens.
 */

const here = import.meta.dirname;
if (!here) throw new Error("This test needs import.meta.dirname.");

const mainDir = join(here, "..");
const appRoot = join(here, "..", "..", "..");

const readSource = (...segments: string[]) =>
  readFileSync(join(here, ...segments), "utf8");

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

/** Every balanced `@media` block for a query, in file order. */
function mediaBlocks(css: string, query: string): string[] {
  const blocks: string[] = [];
  for (let at = css.indexOf(query); at >= 0; at = css.indexOf(query, at + 1)) {
    const open = css.indexOf("{", at);
    if (open < 0) break;
    let depth = 0;
    for (let index = open; index < css.length; index++) {
      if (css[index] === "{") depth += 1;
      else if (css[index] === "}") {
        depth -= 1;
        if (depth === 0) {
          blocks.push(css.slice(at, index + 1));
          at = index;
          break;
        }
      }
    }
  }
  return blocks;
}

/**
 * The sort options a register page declares, read from its own source.
 *
 * A page states them as one array of `{ label, sort }` literals, and states
 * its default sort once as `DEFAULT_SORT`, which an entry may reuse.
 */
function declaredSorts(source: string): RegisterSortOption<string>[] {
  const shared =
    /const DEFAULT_SORT[^=]*=\s*\{\s*key:\s*"([^"]+)",\s*direction:\s*"(asc|desc)",?\s*\}/.exec(
      source,
    );
  const entry =
    /label:\s*"([^"]+)",\s*sort:\s*(?:\{\s*key:\s*"([^"]+)",\s*direction:\s*"(asc|desc)",?\s*\}|DEFAULT_SORT)/g;
  const options: RegisterSortOption<string>[] = [];
  for (const match of source.matchAll(entry)) {
    const [, label, key, direction] = match;
    if (key && direction) {
      options.push({ label, sort: { key, direction: direction as "asc" } });
      continue;
    }
    if (!shared) throw new Error(`DEFAULT_SORT is unresolved beside ${label}`);
    options.push({
      label,
      sort: {
        key: shared[1],
        direction: shared[2] as "asc" | "desc",
      },
    });
  }
  return options;
}

test("every register picker offers both directions of every sort key", () => {
  const pages = sourceFiles(join(mainDir, "pages"), [".tsx"]).filter((path) =>
    readFileSync(path, "utf8").includes("RegisterSortOption"),
  );
  expect(
    pages.length,
    "the registers still declare their sorts",
  ).toBeGreaterThan(5);
  let declared = 0;
  for (const path of pages) {
    const file = path.slice(appRoot.length + 1);
    const options = declaredSorts(readFileSync(path, "utf8"));
    expect(options.length, `${file} declares its sort options`).toBeGreaterThan(
      0,
    );
    declared += options.length;
    const completed = completeSortOptions(options);
    const directions = new Map<string, string[]>();
    for (const option of completed) {
      const list = directions.get(option.sort.key) ?? [];
      list.push(option.sort.direction);
      directions.set(option.sort.key, list);
    }
    for (const [key, list] of directions) {
      expect(
        [...new Set(list)].sort(),
        `${file} offers ${key} in both directions`,
      ).toEqual(["asc", "desc"]);
    }
    // The declared order stands, so a register's default sort stays first.
    expect(completed[0], `${file} keeps its default sort first`).toEqual(
      options[0],
    );
    expect(
      new Set(completed.map((option) => option.label)).size,
      `${file} states one label per sort`,
    ).toBe(completed.length);
    for (const option of completed) {
      expect(option.label.trim(), `${file} names every sort`).not.toBe("");
    }
  }
  expect(
    declared,
    "the pages declare their sorts in the shared shape",
  ).toBeGreaterThan(30);
});

test("a declared direction always brings its opposite along", () => {
  // The grammar the pickers speak: a text, weight, count or date field paired
  // with the word that reverses it.
  for (const [first, second] of [
    ["A to Z", "Z to A"],
    ["high to low", "low to high"],
    ["newest first", "oldest first"],
    ["soonest first", "furthest first"],
  ] as const) {
    expect(oppositeSortLabel(`Field: ${first}`)).toBe(`Field: ${second}`);
    expect(oppositeSortLabel(`Field: ${second}`)).toBe(`Field: ${first}`);
  }
  expect(oppositeSortLabel("No direction here")).toBeNull();

  const completed = completeSortOptions([
    { label: "Date: newest first", sort: { key: "date", direction: "desc" } },
    { label: "Party: A to Z", sort: { key: "party", direction: "asc" } },
  ]);
  // One entry per direction, each opposite directly after its sibling, so the
  // picker reads as pairs and the default stays first.
  expect(completed.map((option) => option.label)).toEqual([
    "Date: newest first",
    "Date: oldest first",
    "Party: A to Z",
    "Party: Z to A",
  ]);
  // A declaration that already states both directions is never repeated.
  expect(
    completeSortOptions([
      { label: "Date: newest first", sort: { key: "date", direction: "desc" } },
      { label: "Date: oldest first", sort: { key: "date", direction: "asc" } },
    ]).length,
  ).toBe(2);
});

test("one label closes one direction pair", () => {
  // A label's opposite is read from its ending, so a label that closes two
  // pairs silently steals the other's opposite: "latest first" once ended both
  // the due-date pair and the queue pair, and "Due date: latest first" read
  // back as "soonest first". Every pair therefore owns two labels of its own.
  const labels = SORT_LABEL_PAIRS.flat();
  expect(new Set(labels).size, "no label pairs with two different words").toBe(
    labels.length,
  );
  for (const [first, second] of SORT_LABEL_PAIRS) {
    expect(oppositeSortLabel(`Field: ${first}`), `${first} reverses`).toBe(
      `Field: ${second}`,
    );
    expect(oppositeSortLabel(`Field: ${second}`), `${second} reverses`).toBe(
      `Field: ${first}`,
    );
  }

  // The two date vocabularies the registers use, read both ways.
  expect(oppositeSortLabel("Due date: earliest first")).toBe(
    "Due date: latest first",
  );
  expect(oppositeSortLabel("Due date: latest first")).toBe(
    "Due date: earliest first",
  );
  expect(oppositeSortLabel("Listed until: soonest first")).toBe(
    "Listed until: furthest first",
  );
  expect(oppositeSortLabel("Listed until: furthest first")).toBe(
    "Listed until: soonest first",
  );
});

test("the scanner dims with its own theme-invariant scrim", () => {
  const scanner = readSource("..", "styles", "camera-scanner.css");
  expect(
    scanner,
    "the scanner guide dims the frame with its own tone",
  ).toContain("box-shadow: 0 0 0 100vmax var(--scanner-scrim);");
  expect(
    scanner,
    "the skin-dependent scrim never reaches the scanner",
  ).not.toContain("var(--scrim)");

  // The tone is stated once per mode and never mixes a surface, so a light
  // skin cannot wash the brackets out.
  const globals = readSource("..", "globals.css");
  const tones = [...globals.matchAll(/--scanner-scrim:\s*([^;]+);/g)].map(
    (match) => match[1].trim(),
  );
  expect(tones.length, "both modes state the scanner scrim").toBe(2);
  for (const tone of tones) {
    expect(tone, "the scanner scrim is a flat black wash").toMatch(
      /^rgb\(0 0 0 \/ \d+%\)$/,
    );
  }
});

test("forced colors styles both of the Appearance choices", () => {
  const shell = readSource("..", "components", "shell.css");
  const blocks = mediaBlocks(shell, "@media (forced-colors: active)");
  const chosen = blocks.filter(
    (block) => block.includes(".mode-option") && block.includes(".skin-option"),
  );
  expect(
    chosen.length,
    "one forced-colors block styles the mode and skin choices",
  ).toBeGreaterThan(0);
  const rule = chosen.find((block) =>
    block.includes(".mode-option:has(input:checked)"),
  );
  expect(
    rule,
    "the chosen tile states its pick on the system colours",
  ).toBeDefined();
  expect(rule ?? "").toContain(".skin-option:has(input:checked)");
  expect(
    rule ?? "",
    "the chosen tile takes the system Highlight fill",
  ).toContain("background: Highlight;");
  expect(
    rule ?? "",
    "the chosen tile takes the system HighlightText ink",
  ).toContain("color: HighlightText;");
});

test("no stylesheet outside globals.css hardcodes a colour", () => {
  const offenders: string[] = [];
  for (const path of sourceFiles(mainDir, [".css"])) {
    const name = path.slice(mainDir.length + 1);
    if (name === "globals.css") continue;
    const css = readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    if (/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\boklch\(|\bhsl\(/.test(css)) {
      offenders.push(name);
    }
  }
  expect(
    offenders.join(", "),
    "every colour outside globals.css reads a token",
  ).toBe("");
});

test("no token is defined for a value every control already states", () => {
  // A token nothing reads is a second, silent source for a value that already
  // has an owner: the state feedback on every control family, the exit curve
  // the motion contract names, and the stacking ladder. Each retired name
  // stays retired, so no rule can quietly start reading a dead value again.
  const retired = [
    "--state-hover",
    "--state-pressed",
    "--state-selected",
    "--ease-in",
    "--ease-morph-exit",
    "--overlay-popover-tint",
    "--z-chrome",
    // The flat no-shadow design retired these: each resolved to none and
    // nothing read them, so the vocabulary goes with the values.
    "--elev-1",
    "--elev-2",
    "--elev-3",
    "--elev-4",
    "--surface-edge",
    "--shadow-surface",
    "--shadow-popover",
    "--shadow-drawer",
    "--shadow-float",
    "--shadow-fab",
    "--shadow-drag",
    "--shadow-control",
    "--shadow-primary",
    "--text-lg",
    "--text-xl",
  ];
  const globals = readSource("..", "globals.css");
  for (const token of retired) {
    expect(
      new RegExp(`^\\s*${token}:`, "m").test(globals),
      `${token} is not defined`,
    ).toBe(false);
  }

  const styles = sourceFiles(mainDir, [".css"])
    .map((path) => readFileSync(path, "utf8"))
    .join("\n");
  for (const token of retired) {
    expect(styles, `nothing reads ${token}`).not.toContain(`var(${token})`);
  }

  // The layering ladder names only the rungs the styles read.
  const design = readSource("..", "..", "..", "..", "design.md");
  expect(design, "the ladder carries no chrome rung").not.toContain(
    "chrome 25",
  );
  expect(design, "the ladder still states the layers in use").toContain(
    "base 1, sticky 10, calculator page 25, drawer 30, page 31",
  );
  // The calculator page's rung is a token, never a literal: it covers the
  // workspace and stays under the drawer that opens over it.
  expect(
    readFileSync(join(mainDir, "globals.css"), "utf8"),
    "the ladder defines the calculator page rung",
  ).toContain("--z-calculator-page: 25;");
  expect(
    readFileSync(join(here, "calculator-page.css"), "utf8"),
    "the calculator page reads its rung",
  ).toContain("z-index: var(--z-calculator-page)");
});

test("row actions are one solid three-dot menu, never inline groups", () => {
  const card = readSource("register-card.tsx");
  const menu = readSource("register-more-menu.tsx");
  const loading = readSource("register-loading.tsx");
  const screens = readSource("..", "styles", "screens.css");

  // One trigger per record on every viewport, with every action inside it:
  // the trigger names the record, and the row hands its whole action list to
  // that one menu directly. The menu chunk loads on hover, focus or the first
  // press, so the row keeps a matching trigger meanwhile. The loading frame
  // holds the same trigger.
  expect(card, "the row lazy-loads the one three-dot menu").toContain(
    'import("@/ui/components/register-more-menu")',
  );
  expect(card, "the row hands every action to the one menu").toContain(
    "<LazyRegisterMoreMenu record={record} actions={actions} />",
  );
  expect(card, "the fallback trigger names the record").toContain(
    "`More actions for ${record}`",
  );
  expect(card, "the fallback trigger wears the shared class").toContain(
    '"register-more-button"',
  );
  expect(menu, "the menu component owns the loaded trigger").toContain(
    "function RegisterMoreMenu(",
  );
  expect(menu, "the loaded trigger names the record").toContain(
    "`More actions for ${record}`",
  );
  expect(menu, "the loaded trigger wears the shared class").toContain(
    '"register-more-button"',
  );
  expect(menu, "menu items wear the shared item class").toContain(
    "register-menu-item",
  );
  expect(menu, "destructive items carry their mark").toContain(
    "data-destructive",
  );
  expect(loading, "the loading frame holds the same trigger").toContain(
    "function LoadingMoreButton(",
  );
  expect(loading, "the frame's trigger wears the shared class").toContain(
    '"register-more-button"',
  );

  // The retired inline-action machinery is gone from every stylesheet and
  // component: no two-group rows, no container-cap rule that switched them,
  // and no pinned capsule beside the menu.
  for (const path of sourceFiles(mainDir, [".css", ".tsx"])) {
    const source = readFileSync(path, "utf8");
    const name = path.slice(mainDir.length + 1);
    for (const gone of [
      "register-row-action-full",
      "register-row-action-compact",
      "register-row-action-pinned",
      "pinnedCount",
      "PinnedRegisterAction",
    ]) {
      expect(source, `${name} keeps no ${gone}`).not.toContain(gone);
    }
    if (name.endsWith(".css")) {
      expect(source, `${name} keeps no 68rem inline-action cap`).not.toContain(
        "68rem",
      );
    }
  }

  // The wide menu is a solid opaque popover with a crisp hairline: no backdrop
  // blur on the popover, the trigger or the items, so the words behind the
  // menu never smudge through, and destructive items take the destructive ink.
  const popover = ruleBlock(screens, ".register-menu-popover {");
  expect(popover.length, "the menu popover keeps its own rule").toBeGreaterThan(
    0,
  );
  expect(popover, "the popover paints a solid surface").toContain(
    "background: var(--popover)",
  );
  for (const selector of [
    ".register-menu-popover {",
    ".register-menu-item {",
    ".register-more-button {",
  ]) {
    expect(
      ruleBlock(screens, selector),
      `${selector} states no backdrop filter`,
    ).not.toMatch(/(?:-webkit-)?backdrop-filter\s*:/);
  }
  const destructive = ruleBlock(
    screens,
    ".register-menu-item[data-destructive] {",
  );
  expect(destructive, "destructive items take the destructive ink").toContain(
    "color: var(--destructive)",
  );
});

test("every title reads the tracking rung its own rank states", () => {
  const screens = readFileSync(join(mainDir, "styles", "screens.css"), "utf8");
  const jobWork = readFileSync(join(mainDir, "styles", "job-work.css"), "utf8");
  const signedOut = readFileSync(
    join(mainDir, "styles", "signed-out.css"),
    "utf8",
  );
  const calculator = readFileSync(join(here, "calculator-surface.css"), "utf8");
  const permissions = readFileSync(
    join(here, "android-permissions.css"),
    "utf8",
  );
  // A page title takes the tightest step, a section or card heading the looser
  // one. Anything left on the shared `--tracking-heading` has no rank of its
  // own, so these titles must name their rung by the size they paint at.
  for (const [file, source, selector, rung] of [
    ["screens.css", screens, ".register-heading h2", "--tracking-section"],
    ["screens.css", screens, ".form-section-title", "--tracking-section"],
    ["job-work.css", jobWork, ".job-detail-title", "--tracking-section"],
    [
      "calculator-surface.css",
      calculator,
      ".calculator-history-title",
      "--tracking-section",
    ],
    ["signed-out.css", signedOut, ".auth-title", "--tracking-page"],
    ["signed-out.css", signedOut, ".download-title", "--tracking-page"],
    [
      "android-permissions.css",
      permissions,
      ".perm-setup-title",
      "--tracking-page",
    ],
  ] as const) {
    const block = ruleBlock(source, selector);
    expect(block, `${file} still states ${selector}`).not.toBe("");
    expect(block, `${file} ${selector} reads its own rung`).toContain(
      `letter-spacing: var(${rung})`,
    );
    expect(
      block,
      `${file} ${selector} no longer reads the rankless token`,
    ).not.toContain("var(--tracking-heading)");
  }

  // A skeleton and the page it stands in for read the same rung, so the title
  // never changes weight or spacing between the two.
  for (const [file, rung] of [
    ["page-skeletons.tsx", "--tracking-section"],
    ["public-skeletons.tsx", "--tracking-section"],
    ["download.tsx", "--tracking-section"],
  ] as const) {
    const source =
      file === "download.tsx"
        ? readFileSync(join(mainDir, "pages", file), "utf8")
        : readSource(file);
    expect(source, `${file} still titles a section`).toContain(
      `tracking-(${rung})`,
    );
    expect(
      source,
      `${file} has no title left on the rankless token`,
    ).not.toContain("tracking-(--tracking-heading)");
  }
});

test("recycle bin copy names the 30-day list and stored records, never a purge deadline", () => {
  const page = readSource("..", "pages", "recycle-bin.tsx");
  const pageText = page.replace(/\s+/g, " ");
  const loading = readSource("register-loading.tsx");
  for (const copy of [
    "Listed until",
    "Listed until: soonest first",
    "Listed until: furthest first",
    "Any date",
    "Within 7 days",
    "Listed until: Within 7 days",
    "listed here for 30 days and can be restored during that time",
    "stay stored until deleted",
    "can be restored within 30 days",
  ]) {
    expect(pageText, `recycle bin states ${copy}`).toContain(copy);
  }
  for (const stale of ["Restore until", "Restore deadline", "Any deadline"]) {
    expect(pageText, `recycle bin no longer says ${stale}`).not.toContain(
      stale,
    );
  }
  expect(loading, "the recycle skeleton names the same column").toContain(
    'recycle: ["Record", "Deleted", "Listed until", "Actions"]',
  );
});

test("order details and work tab labels keep no dead re-exports", () => {
  const orderDetails = readSource("order-details.tsx");
  expect(orderDetails, "order details re-exports nothing").not.toContain(
    "export {",
  );
  expect(
    orderDetails,
    "order details drops the unused load failure",
  ).not.toContain("orderLoadFailure");
  expect(
    orderDetails,
    "order details drops the unused load failure type",
  ).not.toContain("OrderLoadFailure");
  const tabLabel = readSource("..", "lib", "work-tab-label.ts");
  expect(tabLabel, "setWorkTabLabel stays module-internal").not.toMatch(
    /export\s+function\s+setWorkTabLabel/,
  );
  expect(tabLabel, "useWorkTabLabel still registers the label").toContain(
    "setWorkTabLabel(tabId, href, label);",
  );
});
