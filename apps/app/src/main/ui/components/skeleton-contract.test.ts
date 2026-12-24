import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SHELL_ROUTES, SHELL_SKELETONS } from "./page-skeletons";
import { RegisterCardFacts } from "./register-chrome";

/**
 * Contracts for the loading system, checked without a DOM: the route
 * skeleton map, the CSS that owns skeleton motion and the source rules that
 * keep page transitions opaque. A regression here is what a flicker is made
 * of, so these run with the unit suite on every push.
 */

const here = import.meta.dirname;
if (!here) throw new Error("This test needs import.meta.dirname.");

const readSource = (...segments: string[]) =>
  readFileSync(join(here, ...segments), "utf8");

/** One CSS rule block, from its selector to its first closing brace. */
function ruleBlock(css: string, selector: string): string {
  const start = css.indexOf(selector);
  if (start < 0) return "";
  const end = css.indexOf("}", start);
  return end < 0 ? css.slice(start) : css.slice(start, end + 1);
}

/** One balanced `@media` block, so nested rules stay inside the slice. */
function mediaBlock(css: string, query: string): string {
  const start = css.indexOf(query);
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
  let searchFrom = 0;
  for (;;) {
    const start = css.indexOf(query, searchFrom);
    if (start < 0) return blocks;
    const block = mediaBlock(css.slice(start), query);
    if (block.length === 0) return blocks;
    blocks.push(block);
    searchFrom = start + block.length;
  }
}

/** The last balanced `@media` block for a query, for a file that states the
 * same query more than once. */
function lastMediaBlock(css: string, query: string): string {
  const at = css.lastIndexOf(query);
  if (at < 0) return "";
  return mediaBlock(css.slice(at), query);
}

/** The element type behind a route skeleton, or undefined for raw nodes. */
function elementType(node: ReactNode): unknown {
  return typeof node === "object" && node !== null && "type" in node
    ? node.type
    : undefined;
}

/** One component's own source: from its declaration to the brace that closes
 * its body. The parameter list is skipped first, so a destructured props
 * object never ends the region early and a neighbouring export never joins it. */
function componentSource(source: string, anchor: string): string {
  const start = source.indexOf(anchor);
  if (start < 0) return "";
  const open = source.indexOf("(", start);
  if (open < 0) return "";
  let depth = 0;
  let index = open;
  for (; index < source.length; index++) {
    if (source[index] === "(") depth += 1;
    else if (source[index] === ")") {
      depth -= 1;
      if (depth === 0) break;
    }
  }
  const body = source.indexOf("{", index);
  if (body < 0) return "";
  depth = 0;
  for (let cursor = body; cursor < source.length; cursor++) {
    if (source[cursor] === "{") depth += 1;
    else if (source[cursor] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start, cursor + 1);
    }
  }
  return source.slice(start);
}

/** Occurrences of a needle, the way a placeholder count is read. */
function countOf(source: string, needle: string): number {
  return source.split(needle).length - 1;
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
  // No two routes may share a skeleton element type: the reconciliation and
  // color-program shapes must stay distinct screens.
  expect(types.size).toBe(SHELL_ROUTES.length);
});

test("globals.css owns the skeleton keyframes and their timing tokens", () => {
  const css = readSource("..", "globals.css");
  expect(css).toContain("@keyframes pulse");
  expect(css).toContain("@keyframes skeleton-shimmer");
  expect(css).toContain("--skeleton-sheen:");
  expect(css).toContain("--delay-loading-skeleton: 180ms");
  expect(css).toContain("--duration-skeleton: 2000ms");
});

test("every pending indicator keeps moving under reduced motion", () => {
  const css = readSource("..", "globals.css");
  // The file states the query more than once, so every block counts: the
  // indicator reset only has to be named back on in one of them.
  const reduced = mediaBlocks(
    css,
    "@media (prefers-reduced-motion: reduce)",
  ).join("\n");
  // The global reset stops every animation, so each functional indicator is
  // named back on: pending work must never look frozen.
  for (const selector of [
    '[data-slot="spinner"]',
    ".animate-spin",
    ".ui-skeleton",
    '[data-slot="progress-indicator"][data-indeterminate]',
  ])
    expect(reduced, selector).toContain(selector);
  expect(reduced).toContain("reduced-spinner-pulse");
});

test("primitives.css keeps the shimmer inside the skeleton's own box", () => {
  const css = readSource("ui", "primitives.css");
  const layerStart = css.indexOf("@layer components");
  const skeletonStart = css.indexOf(".ui-skeleton {");
  expect(layerStart).toBeGreaterThanOrEqual(0);
  expect(
    skeletonStart,
    ".ui-skeleton lives in the components layer",
  ).toBeGreaterThan(layerStart);

  const skeleton = ruleBlock(css, ".ui-skeleton {");
  expect(skeleton).toContain("position: relative");
  expect(skeleton).toContain("overflow: hidden");
  expect(skeleton).toContain("isolation: isolate");

  const sheen = ruleBlock(css, ".ui-skeleton::after {");
  expect(sheen).toContain("position: absolute");
  expect(sheen).toContain("skeleton-shimmer");
  expect(sheen).toContain("var(--duration-skeleton)");

  // The sweep is decorative: reduced motion, more contrast and forced colors
  // each keep only the calm opacity pulse on the plain surface.
  for (const query of [
    "@media (prefers-reduced-motion: reduce)",
    "@media (prefers-contrast: more), (forced-colors: active)",
  ]) {
    const block = mediaBlock(css, query);
    expect(block, query).toContain(".ui-skeleton::after");
    expect(block, query).toContain("display: none");
  }
});

test("the Skeleton component wears app classes, never a muted background", () => {
  const source = readSource("motion.tsx");
  expect(source).not.toContain("bg-muted");
  expect(source).toContain('"ui-skeleton animate-pulse"');
  // The default text line takes the small crisp radius.
  expect(source).toContain('text: "rounded-(--shape-sm)"');
  expect(source).toContain('shape = "text"');
});

test("loading sources stay on the shared skeleton contract", () => {
  // View switches crossfade in place, so a leftover enter keyframe in
  // primitives.css would start a second, conflicting entrance.
  expect(readSource("ui", "primitives.css")).not.toContain(
    "ui-view-switch-enter",
  );

  // The protected routes boot straight into the shared skeletons; no route
  // defines its own splash screen. The sign-in page renders its skeleton
  // itself while auth resolves, so the boot mounts one skeleton tree.
  const protectedRoute = readSource("protected-route.tsx");
  expect(protectedRoute).not.toContain("Splash");
  expect(readSource("..", "pages", "auth.tsx")).toContain("AuthSkeleton");

  // The Skeleton component's cycle and the CSS pulse are one value: a phase
  // computed against a stale cycle desynchronizes every remounted skeleton.
  const cycle = readSource("motion.tsx").match(/SKELETON_CYCLE_MS = (\d+)/);
  const duration = readSource("..", "globals.css").match(
    /--duration-skeleton: (\d+)ms/,
  );
  expect(cycle, "motion.tsx states the skeleton cycle in ms").not.toBeNull();
  expect(duration, "globals.css states the skeleton duration").not.toBeNull();
  if (!cycle || !duration) return;
  expect(Number(cycle[1])).toBe(Number(duration[1]));

  // The Settings section skeleton mirrors the loaded panes' own
  // placeholders: Account and Permissions load rows, and their counts must
  // not drift from the panes' fallbacks.
  const skeletons = readSource("page-skeletons.tsx");
  const start = skeletons.indexOf("function SettingsSectionRowsSkeleton");
  expect(start).toBeGreaterThanOrEqual(0);
  const sectionRows = skeletons.slice(
    start,
    skeletons.indexOf("function SettingsWindowSkeleton", start),
  );
  expect(sectionRows).toContain(
    '<SettingsRowsSkeleton rows={2} twoLine label="Loading account…" />',
  );
  expect(sectionRows).toContain(
    '<SettingsRowsSkeleton rows={4} twoLine label="Loading permissions…" />',
  );
});

test("page transitions never start a visible frame from transparent", () => {
  const source = readSource("ui", "motion-helpers.tsx");
  // `fill: "backwards"` plus a delay paints the first keyframe (opacity 0)
  // before the animation starts, which is the classic page flicker.
  expect(source).not.toContain('fill: "backwards"');
  expect(source).not.toContain("delay:");

  // Instant plans return before any clone is made. Push, pop and wide size
  // morphs may copy a small outgoing page; large pages still skip the copy.
  const instantReturn = source.indexOf('if (plan.kind === "instant") {');
  const cloneCall = source.indexOf("prepareGhostClone(frame)");
  expect(instantReturn).toBeGreaterThanOrEqual(0);
  expect(
    cloneCall,
    "only push, pop and size morph transitions may clone the outgoing page",
  ).toBeGreaterThan(instantReturn);

  // Fallback (no clone) and sibling view keyframes never animate the
  // visible frame or content from opacity 0; near-full opacity is the floor.
  const keyframes = [
    ...source.matchAll(/(?:frame|content)\.animate\(\s*(\[[\s\S]*?\])/g),
  ].map((match) => match[1]);
  expect(keyframes.length).toBeGreaterThan(0);
  for (const frames of keyframes) {
    expect(frames).not.toMatch(/opacity:\s*0(?!\.\d)/);
  }
});

test("the register loading skeleton knows the board statically and every column set", () => {
  const source = readSource("register-loading.tsx");
  expect(source).not.toContain("lazy(");
  expect(source).toContain(
    'import { RegisterBoardSkeleton } from "@/ui/components/register-board-skeleton";',
  );

  const columnsStart = source.indexOf("const COLUMNS");
  const columnsEnd = source.indexOf("\n};", columnsStart);
  expect(columnsStart).toBeGreaterThanOrEqual(0);
  const columns = source.slice(columnsStart, columnsEnd);
  expect(columns).toContain("challan:");
});

test("mounted register pages never swap in a toolbar skeleton", () => {
  for (const page of [
    "orders.tsx",
    "challans.tsx",
    "color-recipes.tsx",
    "masters.tsx",
    "recycle-bin.tsx",
  ]) {
    const source = readSource("..", "pages", page);
    // A mounted page draws its own toolbar; the pending toolbar is the route
    // skeleton's stand-in, and the removed skeleton must never come back.
    expect(
      source,
      `${page} renders its toolbar for real, never a pending skeleton`,
    ).not.toContain("PendingRegisterToolbar");
    expect(source, `${page} keeps no register toolbar skeleton`).not.toContain(
      "RegisterToolbarSkeleton",
    );
  }
});

test("the boot shell paints its real chrome and never a skeleton bar", () => {
  const skeletons = readSource("shell-boot-skeleton.tsx");
  const boot = componentSource(skeletons, "export function ShellBootSkeleton");
  expect(
    boot.length,
    "ShellBootSkeleton is still the signed-in boot frame",
  ).toBeGreaterThan(0);

  // Nothing in the shell's own chrome waits on data: the company switcher, the
  // search trigger, the nav rows, the footer, both headers and the work tab are
  // the real thing on the first paint, so no grey bar ever becomes text.
  expect(
    boot,
    "no static shell chrome may paint as a skeleton bar",
  ).not.toContain("<Skeleton");
  for (const chrome of [
    'className="shell-sidebar"',
    'className="shell-sidebar-top"',
    'className="shell-brand-row"',
    'className="shell-brand-wordmark"',
    "<ThreadsWordmark",
    'className="shell-sidebar-actions"',
    'className="shell-search-trigger"',
    'className="shell-sidebar-toggle"',
    'className="shell-company-row"',
    "{COMPANY_DETAILS.name}",
    'className="shell-navigation"',
    "shell-nav-link",
    'className="shell-sidebar-footer"',
    "<span>Calculator</span>",
    "<span>Settings</span>",
    'className="mobile-header-controls"',
    'aria-label="Open navigation"',
    'className="mobile-search-host"',
    'className="mobile-shell-circle mobile-search-circle"',
    '"shell-topbar shell-topbar-tabbed"',
    'className="work-tabs"',
    "{bootTab.label}",
  ]) {
    expect(boot, `the boot shell renders ${chrome} for real`).toContain(chrome);
  }

  // The nav rows are the shell's real sections; every signed-in user sees
  // every page, so no permission helper filters them.
  expect(skeletons, "the boot nav reads the shell's own sections").toContain(
    "const NAV_SECTIONS = SECTIONS.map(",
  );
  expect(boot, "the boot nav paints the real section rows").toContain(
    "NAV_SECTIONS",
  );
  expect(skeletons, "the boot nav carries no permission filter").not.toContain(
    "canOpenNavItem",
  );
});

test("the boot shell spends its phone header on two circles and one bottom search", () => {
  const skeletons = readSource("shell-boot-skeleton.tsx");
  const boot = componentSource(skeletons, "export function ShellBootSkeleton");
  expect(boot.length).toBeGreaterThan(0);

  // The header keeps the navigation toggle in its start column, the title
  // slot's own spacer in the middle and the loaded shell's Calculator circle in
  // its end column, so first paint already paints the loaded three-column row
  // and a second circle never shifts the scrolled title off centre.
  const header = boot.slice(
    boot.indexOf('className="mobile-header-controls"'),
    boot.indexOf("</header>"),
  );
  expect(header).toContain('aria-label="Open navigation"');
  expect(header).toContain('<span aria-hidden="true" />');
  expect(header, "the boot header holds Calculator").toContain(
    'aria-label="Calculator"',
  );
  expect(
    header,
    "boot Calculator is disabled like every other boot control",
  ).toMatch(/aria-label="Calculator"\s+disabled/);
  expect(
    header,
    "no top-right search circle is left in the phone header",
  ).not.toContain('aria-label="Search"');

  // The bottom search circle holds the shell's bottom edge from the first
  // frame, disabled like every other boot control.
  const host = boot.slice(
    boot.indexOf('className="mobile-search-host"'),
    boot.indexOf("</div>", boot.indexOf('className="mobile-search-host"')),
  );
  expect(host).toContain("mobile-search-circle");
  expect(host).toContain('aria-label="Search"');
  expect(host).toContain("disabled");

  // The phone's one Search entry point is that bottom circle: the drawer holds
  // navigation and Settings, so a second trigger never appears anywhere in it
  // and the touch layout never shows the desktop Ctrl K cap.
  const shell = readSource("app-shell.tsx");
  const drawerHeader = shell.indexOf('className="shell-drawer-header"');
  const drawerNavigation = shell.indexOf('id="phone-navigation"', drawerHeader);
  // The popup's own closing tag bounds the drawer: its markup ends there.
  const drawerEnd = shell.indexOf("</Drawer.Popup>", drawerHeader);
  expect(drawerHeader).toBeGreaterThan(0);
  expect(
    drawerNavigation,
    "the drawer keeps its grouped navigation",
  ).toBeGreaterThan(drawerHeader);
  expect(drawerEnd, "the drawer keeps its popup").toBeGreaterThan(
    drawerNavigation,
  );
  expect(
    shell.slice(drawerHeader, drawerEnd),
    "the phone drawer holds no Search row",
  ).not.toContain("shell-search-trigger");
});

test("boot and the loaded shell paint the same three-column phone header row", () => {
  const boot = componentSource(
    readSource("shell-boot-skeleton.tsx"),
    "export function ShellBootSkeleton",
  );
  const shell = readSource("app-shell.tsx");
  const headerOf = (source: string) => {
    const start = source.indexOf('className="mobile-header-controls"');
    return source.slice(start, source.indexOf("</header>", start));
  };
  const bootHeader = headerOf(boot);
  const shellHeader = headerOf(shell);

  // Column one is the Menu (or Back) circle, column two the title slot and
  // column three the Calculator circle, in the same order in both frames, so
  // the boot row and the loaded row share one geometry.
  expect(bootHeader.indexOf('aria-label="Open navigation"')).toBeGreaterThan(
    -1,
  );
  expect(
    bootHeader.indexOf('<span aria-hidden="true" />'),
    "the boot title slot stays between the two circles",
  ).toBeGreaterThan(bootHeader.indexOf('aria-label="Open navigation"'));
  expect(
    bootHeader.indexOf('aria-label="Calculator"'),
    "boot Calculator closes the row after the title slot",
  ).toBeGreaterThan(bootHeader.indexOf('<span aria-hidden="true" />'));

  expect(shellHeader.indexOf("<ScrolledPageTitle")).toBeGreaterThan(-1);
  // The loaded end circle is read by its family class: its own name changes
  // with the page it toggles, so only the class says where it sits in the row.
  expect(
    shellHeader.indexOf(
      'className="mobile-shell-circle mobile-calculator-trigger"',
    ),
    "the loaded Calculator circle closes the row after the title",
  ).toBeGreaterThan(shellHeader.indexOf("<ScrolledPageTitle"));
  expect(shellHeader, "the wide header keeps its empty end slot").toContain(
    '<span aria-hidden="true" />',
  );
});

test("boot and the loaded shell paint the same sidebar top block", () => {
  const boot = componentSource(
    readSource("shell-boot-skeleton.tsx"),
    "export function ShellBootSkeleton",
  );
  const shell = readSource("app-shell.tsx");
  // The outer top block runs from its own wrapper to the rounded sidebar
  // panel that follows it in both frames.
  const topBlock = (source: string) => {
    const start = source.indexOf('className="shell-sidebar-top"');
    if (start < 0) return "";
    const end = source.indexOf('className="shell-sidebar-content"', start);
    return end < 0 ? "" : source.slice(start, end);
  };
  for (const [label, block] of [
    ["boot", topBlock(boot)],
    ["loaded shell", topBlock(shell)],
  ] as const) {
    expect(
      block.length,
      `the ${label} sidebar top block is still there`,
    ).toBeGreaterThan(0);
    // One order in both frames: the wordmark row, then the Search and toggle
    // pair beside it on the outer frame.
    const brandAt = block.indexOf('className="shell-brand-row"');
    const actionsAt = block.indexOf('className="shell-sidebar-actions"');
    const searchAt = block.indexOf('className="shell-search-trigger"');
    const toggleAt = block.indexOf('className="shell-sidebar-toggle"');
    expect(
      brandAt,
      `the ${label} wordmark row leads the top block`,
    ).toBeGreaterThan(-1);
    expect(
      actionsAt,
      `the ${label} action pair follows the wordmark row`,
    ).toBeGreaterThan(brandAt);
    expect(
      searchAt,
      `the ${label} Search icon sits beside the toggle`,
    ).toBeGreaterThan(actionsAt);
    expect(
      toggleAt,
      `the ${label} toggle closes the top action pair`,
    ).toBeGreaterThan(searchAt);
    expect(block, `the ${label} top block paints the real wordmark`).toContain(
      "<ThreadsWordmark",
    );
    expect(
      block,
      `the ${label} wordmark collapses on the sidebar state`,
    ).toContain("collapsed={!sidebarOpen}");
  }
  const panelBlock = (source: string) => {
    const start = source.indexOf('className="shell-sidebar-content"');
    if (start < 0) return "";
    const end = source.indexOf('className="shell-sidebar-footer"', start);
    return end < 0 ? "" : source.slice(start, end);
  };
  const bootPanel = panelBlock(boot);
  expect(
    bootPanel.indexOf("company-switcher-rail"),
    "the closed boot keeps the compact company mark in the top company row",
  ).toBeGreaterThan(bootPanel.indexOf('className="shell-company-row"'));
  expect(
    bootPanel,
    "the boot company row also paints the open company pill",
  ).toContain("company-switcher-sidebar");
  expect(
    bootPanel,
    "the wide Search bar no longer sits inside the rounded panel",
  ).not.toContain("shell-search-trigger");
  expect(
    panelBlock(shell),
    "the loaded wide Search bar no longer sits inside the rounded panel",
  ).not.toContain("shell-search-trigger");
  const bootFooterAt = boot.indexOf('className="shell-sidebar-footer"');
  expect(bootFooterAt).toBeGreaterThan(-1);
  expect(
    boot.slice(bootFooterAt, boot.indexOf("</div>", bootFooterAt)),
    "the boot sidebar footer holds no company switcher",
  ).not.toContain("company-switcher");
  const shellFooterAt = shell.indexOf('className="shell-sidebar-footer"');
  expect(shellFooterAt).toBeGreaterThan(-1);
  expect(
    shell.slice(shellFooterAt, shell.indexOf("</div>", shellFooterAt)),
    "the wide sidebar footer holds no company switcher",
  ).not.toContain("CompanySwitcher");
});

test("phone registers carry no field of their own and keep the wide inline search", () => {
  const controls = readSource("register-controls.tsx");
  const toolbar = componentSource(controls, "export function RegisterToolbar");
  // Phone's Filter / Sort control is the circle portalled into the
  // shell's bottom-left host beside the Search circle, guarded by the hidden
  // anchor, never an inline button on the heading row or in the toolbar.
  expect(
    toolbar,
    "the phone Filter / Sort circle reads the shell's bottom-left host",
  ).toContain("useContext(PhoneFilterActionHostContext)");
  expect(toolbar).toContain("mobile-shell-circle mobile-filter-circle");
  expect(toolbar).toContain("createPortal(filterCircle, filterHost)");
  expect(toolbar).toContain(
    "useAnchorVisible(filterAnchorRef, filterPortaled)",
  );
  expect(
    toolbar,
    "the heading row no longer carries an inline phone filter button",
  ).not.toContain("trailing=");
  // The inline field survives for wide only: the phone branch opens the filter
  // sheet and leaves search to the shell's own Search page.
  const phoneBranch = toolbar.indexOf("{phone ? (");
  expect(phoneBranch).toBeGreaterThan(0);
  expect(toolbar.indexOf("<InputGroup")).toBeGreaterThan(phoneBranch);
  expect(toolbar).toContain('className="register-search"');

  const chrome = readSource("register-chrome.tsx");
  const pending = componentSource(
    chrome,
    "export function PendingRegisterToolbar",
  );
  expect(
    pending,
    "the loading frame holds the same disabled bottom-left circle",
  ).toContain("mobile-shell-circle mobile-filter-circle");
  expect(pending).toContain("useContext(PhoneFilterActionHostContext)");
  expect(pending.indexOf("{!phone && (")).toBeGreaterThan(0);
  expect(pending.indexOf("<InputGroup")).toBeGreaterThan(
    pending.indexOf("{!phone && ("),
  );

  const overview = readSource("process-overview.tsx");
  expect(overview).toContain('label="Search process overview"');
  expect(overview).toContain('placeholder="Search overview"');
  expect(
    overview,
    "the overview board keeps its inline field on wide only",
  ).toMatch(
    /\{!phone && \([\s\S]{0,160}<InputGroup className="register-search"/,
  );

  const home = componentSource(
    readSource("page-skeletons.tsx"),
    "function HomeSkeleton",
  );
  expect(home).toMatch(/\{[^}]*!phone && \(/);
  expect(
    home,
    "the view choice stays in place while the field is gone",
  ).toContain("register-view-choices");

  // No page hands a register's search to the shell any more: the circle always
  // opens the whole-app Search page.
  for (const source of [
    controls,
    chrome,
    overview,
    readSource("page-skeletons.tsx"),
  ])
    expect(source).not.toContain("PhonePageSearchAnchor");
});

test("registers hold the List/Board switch on wide only, never in the filter sheet", () => {
  const controls = readSource("register-controls.tsx");
  const toolbar = componentSource(controls, "export function RegisterToolbar");
  expect(
    toolbar.length,
    "RegisterToolbar is still the register toolbar",
  ).toBeGreaterThan(0);

  // The Filter and sort sheet holds sort and the register's own filter fields,
  // so the view switch and its View label never appear inside it.
  const sheetStart = toolbar.indexOf("const filterContent = (");
  expect(
    sheetStart,
    "the phone sheet keeps its own content block",
  ).toBeGreaterThan(0);
  const sheet = toolbar.slice(
    sheetStart,
    toolbar.indexOf("return (", sheetStart),
  );
  expect(sheet.length, "the sheet content is still there").toBeGreaterThan(0);
  expect(sheet, "the Filter and sort sheet drops the View row").not.toContain(
    "viewControl",
  );
  expect(controls, "the removed View row leaves no class behind").not.toContain(
    "register-sheet-view",
  );
  expect(controls).not.toContain("register-sheet-label");

  // Phone draws no inline switch row and no inline Filter or Sort button:
  // the switch is wide-only and the Filter / Sort control is the floating
  // circle beside the bottom-left Search circle, with the sheet beside it.
  const phoneBranch = toolbar.indexOf("{phone ? (");
  expect(phoneBranch).toBeGreaterThan(0);
  const phoneRows = toolbar.slice(
    phoneBranch,
    toolbar.indexOf("<InputGroup", phoneBranch),
  );
  expect(
    phoneRows,
    "the phone branch portals the Filter / Sort circle",
  ).toContain("createPortal(filterCircle, filterHost)");
  expect(
    phoneRows,
    "the phone branch keeps the sheet for sort and filters",
  ).toContain("<FieldActionSheet");
  expect(phoneRows, "the view switch never renders on phone").not.toContain(
    "{viewControl}",
  );
  expect(toolbar, "the wide toolbar keeps the switch at its end").toMatch(
    /className="register-toolbar"[\s\S]*\{viewControl\}/,
  );

  // The loading frame draws the same disabled circle for the same registers,
  // so loading to loaded never pops the Filter / Sort control into place.
  const pending = componentSource(
    readSource("register-chrome.tsx"),
    "export function PendingRegisterToolbar",
  );
  expect(pending, "one switch serves the wide toolbar only").toMatch(
    /const viewControl = showViewControl\s*\?/,
  );
  expect(pending, "phone keeps the disabled bottom-left circle").toContain(
    "mobile-shell-circle mobile-filter-circle",
  );
  expect(pending, "the wide toolbar keeps the switch at its end").toMatch(
    /\{!phone && \([\s\S]*className="register-toolbar"[\s\S]*\{viewControl\}/,
  );
});

test("a wide work tab names the page, so the tabbed heading only stays for screen readers", () => {
  const css = readSource("shell-frame.css");
  // A selector wrapped across lines reads back as one string for `ruleBlock`.
  const wide = lastMediaBlock(css, "@media (width >= 768px)").replace(
    /\s+/g,
    " ",
  );
  expect(wide, "shell-frame.css holds its wide header block").not.toBe("");
  const topLevel =
    ".shell-tab-page .page-header:not(.work-page-heading .page-header)";

  // The label's 1px box is anchored inside its own header, so it keeps the spot
  // the visible title had: focus return and the boot frame's own title land on
  // the same coordinates.
  expect(
    ruleBlock(wide, `${topLevel} {`),
    "the top-level header anchors the clipped label",
  ).toContain("position: relative");

  // The heading stays in the accessibility tree and out of sight: clipped to a
  // 1px box, never removed, so the page keeps its one `h1`.
  const title = ruleBlock(wide, `${topLevel} .page-title {`);
  for (const declaration of [
    "position: absolute",
    "inset-block-start: 0",
    "inset-inline-start: 0",
    "width: 1px",
    "height: 1px",
    "overflow: hidden",
    "clip-path: inset(50%)",
    "white-space: nowrap",
  ]) {
    expect(title, `the hidden tabbed title paints ${declaration}`).toContain(
      declaration,
    );
  }
  expect(title, "the hidden title is never removed").not.toContain(
    "display: none",
  );

  // Only the phone `.app-shell-col` block and the wide tabbed block hide headings:
  // untabbed wide pages, signed-out/AccountAccess pages, wide Settings and a
  // wide work page's own heading paint theirs in full.
  const phone = lastMediaBlock(css, "@media (width < 768px)").replace(
    /\s+/g,
    " ",
  );
  expect(phone, "shell-frame.css holds its phone header block").not.toBe("");
  expect(
    countOf(phone, "clip-path: inset(50%)"),
    "the phone shell block clips both the page title and empty headers",
  ).toBe(2);
  expect(
    countOf(css, "clip-path: inset(50%)"),
    "only the phone shell block and the wide tabbed block clip headings",
  ).toBe(4);

  // An empty top-level header (no action and no description, where an empty
  // action cell counts as nothing) leaves the page column, so a read-only view
  // such as `Recycle bin` opens with no empty band above its content. The
  // header states both facts on itself, so the rule reads no `:has()`.
  const emptyAt = wide.search(
    /:not\(\s*\[data-has-action="true"\],\s*\[data-has-description="true"\]\s*\)/,
  );
  expect(emptyAt, "an empty-header rule is stated").toBeGreaterThan(0);
  const emptyRule = wide.slice(
    wide.lastIndexOf(".shell-tab-page", emptyAt),
    wide.indexOf("}", emptyAt),
  );
  expect(
    emptyRule,
    "an empty header takes no space in the page column",
  ).toContain("position: absolute");
  expect(emptyRule, "the collapsed header is clipped away").toContain(
    "clip-path: inset(50%)",
  );
  expect(emptyRule, "a work page's own heading is never collapsed").toContain(
    ".work-page-heading",
  );

  // A printed sheet holds no tab strip, so the heading is the page's only name
  // there and paints in full.
  const print = lastMediaBlock(css, "@media print").replace(/\s+/g, " ");
  expect(print, "print restores the tabbed heading").toContain(
    "white-space: normal",
  );
  expect(print, "print hides no heading").not.toContain(
    "clip-path: inset(50%)",
  );
});

test("route headers and the settings chrome are real, never skeleton bars", () => {
  const skeletons = readSource("page-skeletons.tsx");
  // Each of these stood for static chrome and is gone; a placeholder for a
  // known heading, nav row or toolbar control may never return.
  for (const gone of [
    "PageHeaderSkeleton",
    "SettingsNavItemSkeleton",
    "RegisterToolbarSkeleton",
  ]) {
    expect(
      skeletons,
      `page-skeletons.tsx must not bring back ${gone}`,
    ).not.toContain(gone);
  }

  const wide = componentSource(skeletons, "function SettingsWindowSkeleton");
  const phone = componentSource(skeletons, "function SettingsSkeleton");
  for (const [shape, region] of [
    ["wide", wide],
    ["phone", phone],
  ] as const) {
    expect(
      region.length,
      `the ${shape} settings frame is still there`,
    ).toBeGreaterThan(0);
    // Both shapes draw the real rail: the section labels alone, and no
    // skeleton bar standing in for any of them. The recycle bin lives in the
    // sidebar's Manage group, so no frame links to it here; Connected devices
    // is a Settings section of its own.
    expect(
      region,
      `the ${shape} settings frame paints no skeleton bar`,
    ).not.toContain("<Skeleton");
    expect(
      region,
      `the ${shape} settings frame lists the real section labels`,
    ).toContain("SETTINGS_SECTION_META[id]");
    expect(
      region,
      `the ${shape} settings frame leaves the bin to the sidebar`,
    ).not.toMatch(/"\/recycle-bin"/);
  }
  // Wide opens the dialog's own title and its selected-row marker, with the
  // section rows in one flat list.
  expect(wide, "the wide frame keeps the dialog's real title").toMatch(
    /data-slot="dialog-title"[\s\S]*?>\s*Settings\s*<\/h2>/,
  );
  expect(wide, "the selected section row is really current").toContain(
    "aria-current={id === selected",
  );
  expect(
    countOf(wide, "settings-nav-list"),
    "the wide frame keeps one list of section rows",
  ).toBe(1);
  expect(
    wide,
    "the wide frame groups rows under the loaded page's categories",
  ).toContain("SETTINGS_CATEGORIES.map(");
  // Phone keeps its real heading and every section's real label, grouped
  // under the same category headings the loaded page renders, with no
  // description line and no right-side summary value on any row.
  expect(phone, "the phone frame keeps the real Settings heading").toContain(
    '<PageHeader title="Settings" />',
  );
  expect(phone, "the phone frame paints no description line").not.toContain(
    "data-setting-description",
  );
  expect(phone, "the phone frame carries no description copy").not.toContain(
    "{description}",
  );
  expect(phone, "the phone frame keeps every section label").toContain(
    "{label}",
  );
  expect(
    phone,
    "the phone frame groups rows under the loaded page's categories",
  ).toContain("SETTINGS_CATEGORIES.map(");
  expect(
    countOf(phone, "settings-nav-group"),
    "the phone frame renders a group per category",
  ).toBe(1);
  expect(
    countOf(phone, "settings-nav-category"),
    "the phone frame renders a category heading per group",
  ).toBe(1);
  expect(
    countOf(phone, "settings-nav-list"),
    "the phone frame renders one card list per group",
  ).toBe(1);
  for (const gone of ["settings-nav-value", "data-setting-value"]) {
    expect(
      phone,
      `the phone frame carries no right-side summary (${gone})`,
    ).not.toContain(gone);
  }
});

test("the pending register toolbar keeps every static control real", () => {
  const chrome = readSource("register-chrome.tsx");
  expect(chrome).toContain("export function PendingRegisterToolbar");
  expect(
    chrome,
    "the removed toolbar skeleton must never come back",
  ).not.toContain("RegisterToolbarSkeleton");

  // The fetched count is the toolbar's only unknown: the single `<Skeleton` in
  // the file belongs to CountPillSkeleton, and the toolbar itself waits on the
  // shared pill only.
  expect(
    countOf(chrome, "<Skeleton"),
    "the count pill is the one fetched slot in the register chrome",
  ).toBe(1);
  const pill = componentSource(chrome, "export function CountPillSkeleton");
  expect(pill, "the only fetched slot renders the count pill").toContain(
    "<Skeleton",
  );

  const toolbar = componentSource(
    chrome,
    "export function PendingRegisterToolbar",
  );
  expect(
    toolbar.length,
    "PendingRegisterToolbar is still the register placeholder",
  ).toBeGreaterThan(0);
  expect(
    toolbar,
    "no static toolbar control may wait as a grey bar",
  ).not.toContain("<Skeleton");
  expect(toolbar, "the toolbar waits on the shared count pill").toContain(
    "<CountPillSkeleton />",
  );
  // The search field, the filter, the sort picker and the view switch are the
  // loaded toolbar's own controls, disabled.
  expect(toolbar).toContain("<InputGroupInput");
  expect(toolbar).toContain("aria-label={searchLabel}");
  expect(toolbar).toContain("Filters");
  expect(toolbar).toContain("{sortLabel}");
  expect(toolbar).toContain("register-view-choices");
  expect(
    toolbar,
    "the view switch shows the pressed List/Board state",
  ).toContain('aria-pressed={view === "list"}');
  expect(toolbar).toContain('aria-pressed={view === "board"}');
});

test("public pages and the Android permission list keep their chrome real", () => {
  const publicSource = readSource("public-skeletons.tsx");

  const header = componentSource(publicSource, "function PublicHeaderSkeleton");
  expect(
    header.length,
    "the public header frame is still there",
  ).toBeGreaterThan(0);
  expect(
    header,
    "the public header paints its real brand row, never a bar",
  ).not.toContain("<Skeleton");
  expect(header).toContain("<BrandLockup />");

  const auth = componentSource(publicSource, "export function AuthSkeleton");
  expect(
    auth,
    "the sign-in frame paints its real heading copy, never a bar",
  ).not.toContain("<Skeleton");
  // One sign-in screen for every role: the frame and the loaded card state
  // the same title, so the handoff swaps like for like.
  const loadedAuth = readSource("..", "pages", "auth.tsx");
  for (const copy of ["Sign in"]) {
    expect(auth, `the sign-in frame paints "${copy}"`).toContain(copy);
    expect(loadedAuth, `the loaded sign-in page paints "${copy}"`).toContain(
      copy,
    );
  }
  // No step-copy map and no role tabs survive: the server derives everything
  // from the identifier, so neither file may name a staff, owner or setup
  // step again.
  for (const [name, source] of [
    ["the boot module", publicSource],
    ["the sign-in page", loadedAuth],
  ] as const) {
    expect(source, `${name} keeps no step-copy map`).not.toContain("STEP_COPY");
  }
  expect(auth, "the sign-in frame paints no role or setup steps").not.toMatch(
    /staff|owner|setup/,
  );
  // The waiting line is the page's own first frame, so the spinner size and
  // the token spacing are the loaded block's, not a second style that jumps on
  // handoff.
  const waitingBlock =
    'className="flex flex-col items-center justify-center gap-(--space-3) py-(--space-6) text-center text-muted-foreground"';
  for (const [frame, source] of [
    ["the sign-in frame", auth],
    ["the loaded sign-in page", loadedAuth],
  ] as const) {
    expect(source, `${frame} waits in the shared status block`).toContain(
      waitingBlock,
    );
    expect(source, `${frame} waits with the default spinner`).toContain(
      "<Spinner aria-hidden />",
    );
  }

  const download = componentSource(
    publicSource,
    "export function DownloadSkeleton",
  );
  expect(download.length, "the downloads frame is still there").toBeGreaterThan(
    0,
  );
  for (const copy of [
    'className="download-title"',
    "Get the app",
    "Open web app",
    "Web app",
    "Android",
    "Desktop",
    "Download APK",
  ]) {
    expect(download, `the downloads frame renders its real ${copy}`).toContain(
      copy,
    );
  }
  // Every desktop row is the page's own: real icon, name and file pill, with
  // the manifest's version line the only thing still on its way.
  expect(download).toContain("DESKTOP_GROUPS.map(");
  expect(download).toContain("TARGET_META[target]");
  expect(download).toContain("{meta.name}");
  expect(download).toContain("{meta.ext}");
  expect(download).toContain("{TARGET_META.android.name}");
  expect(download).toContain("{TARGET_META.android.ext}");
  expect(
    countOf(download, "<Skeleton"),
    "only the fetched release version waits in the downloads frame",
  ).toBe(1);

  const permissions = readSource("android-permissions.tsx");
  const row = componentSource(permissions, "function PermissionRowSkeleton");
  expect(row.length, "the permission row frame is still there").toBeGreaterThan(
    0,
  );
  expect(row, "the permission row keeps its real title").toContain(
    "{entry.title}",
  );
  expect(row, "the permission row keeps its real summary line").toContain(
    "{entry.summary}",
  );
  expect(
    countOf(row, "<Skeleton"),
    "only the fetched status badge waits in the permission row",
  ).toBe(1);
  expect(row, "the waiting slot is the status badge itself").toContain(
    'className="status-badge h-5 w-20"',
  );
});

test("the work layer placeholder paints the page's real heading and action", () => {
  const layer = readSource("work-layer-skeleton.tsx");
  // A known title is the real heading, registered with the shell so the phone
  // title pill names the layer, so the placeholder never shows a bar where the
  // loaded page shows words.
  expect(layer).toContain('const headingRef = usePageHeading(title ?? "");');
  expect(layer).toMatch(/<h1 ref=\{headingRef\} className="page-title">/);
  // A known action label is the real, disabled button.
  expect(layer).toContain("<Button disabled>{actionLabel}</Button>");

  // The loading action uses exactly the loaded WorkPage placements: one real
  // group beside the wide heading and the same group at the phone body end.
  // A read-only layer omits the label and gets neither placement.
  expect(layer).toContain(
    'import { WorkPageActions } from "@/ui/components/work-page";',
  );
  expect(layer).toContain("const renderedActions = actionLabel ? (");
  expect(layer).toContain(
    '<WorkPageActions placement={wide ? "header" : "footer"}>',
  );
  expect(layer).toContain("{wide && renderedActions && (");
  expect(layer).toContain("{!wide && renderedActions}");
  expect(layer).toContain(
    'data-work-page-actions={wide && renderedActions ? "true" : undefined}',
  );

  // The challan history layer knows its copy before the record loads, so it
  // passes the real title instead of leaving a bar.
  const page = readSource("..", "pages", "challans.tsx");
  const historyTitleAt = page.indexOf('title="Change history"');
  expect(
    historyTitleAt,
    "the challan history layer still uses the placeholder",
  ).toBeGreaterThan(0);
  const callAt = page.lastIndexOf("<WorkLayerSkeleton", historyTitleAt);
  expect(callAt).toBeGreaterThan(0);
  const call = page.slice(callAt, page.indexOf("/>", callAt));
  expect(
    call,
    "the layer placeholder passes the loaded page's real title",
  ).toContain('title="Change history"');
  expect(call, "a read-only layer passes no footer action").not.toContain(
    "actionLabel",
  );
});

test("a lone tab's replacement never fades in from nothing", () => {
  const css = readSource("work-tabs.css");
  // The lone tab is replaced inside its own slot; a rule that faded that
  // replacement in would blank the strip for a frame, which is the flicker.
  expect(css, "no rule fades the lone tab's replacement in").not.toContain(
    "work-tab-replace-content",
  );

  const tabs = readSource("work-tabs.tsx");
  const loneAt = tabs.indexOf("if (!closingLoneTab) return;");
  expect(loneAt, "the close handler recognises the lone tab").toBeGreaterThan(
    0,
  );
  const replacementAt = tabs.indexOf(
    "knownIds.current?.add(replacement);",
    loneAt,
  );
  expect(
    replacementAt,
    "the lone tab's replacement is marked known before it paints",
  ).toBeGreaterThan(loneAt);
  // The opening motion (the one that starts the pill at opacity 0) runs only
  // for tabs the strip has not seen, so a replacement never plays it.
  expect(tabs, "the opening motion skips every known tab").toContain(
    "!knownIds.current.has(tab.id)",
  );
});

test("the count pill placeholder is one shared component, never a hand-rolled pill", () => {
  const chrome = readSource("register-chrome.tsx");
  expect(chrome).toContain("export function CountPillSkeleton");

  // The exact-height class string lives once, in the shared definition.
  // `CountPill` is 22px wide and its height floors at `--space-5` while the
  // meta line box plus padding can exceed it; any copy of this string in
  // another file is a pill height waiting to drift.
  const exactHeight =
    "h-[max(var(--space-5),calc(var(--text-meta)*var(--leading-body)+var(--space-1)))]";
  const occurrences = (source: string) => source.split(exactHeight).length - 1;
  expect(occurrences(chrome)).toBe(1);

  for (const file of [
    "register-chrome.tsx",
    "register-controls.tsx",
    "page-skeletons.tsx",
  ]) {
    const source = readSource(file);
    expect(
      source,
      `${file} renders the shared count pill placeholder`,
    ).toContain("<CountPillSkeleton />");
    expect(
      occurrences(source),
      `${file} must not hand-roll the pill's exact height`,
    ).toBe(file === "register-chrome.tsx" ? 1 : 0);
    expect(
      source,
      `${file} must not keep a placeholder shorter than CountPill`,
    ).not.toContain("min-h-(--space-5) w-8");
  }
});

test("every register page holds its card open through the loading delay", () => {
  const pagesDir = join(here, "..", "pages");
  for (const page of readdirSync(pagesDir)) {
    if (!page.endsWith(".tsx")) continue;
    const source = readSource("..", "pages", page);
    const skeletons = source.match(/<DelayedSkeleton[\s>]/g) ?? [];
    if (!skeletons.length) continue;
    const reserves = source.match(/reserve=\{/g) ?? [];
    expect(
      reserves.length,
      `${page} holds every DelayedSkeleton card open with reserve=, so no ` +
        `register card can collapse into a sliver before its skeleton reveals`,
    ).toBe(skeletons.length);
    expect(
      source,
      `${page} holds the card with the shared register-loading-reserve`,
    ).toContain("register-loading-reserve");
  }
});

test("the pending toolbar's phone control follows the register's filters", () => {
  const chrome = readSource("register-chrome.tsx");
  const toolbar = componentSource(
    chrome,
    "export function PendingRegisterToolbar",
  );
  expect(toolbar.length).toBeGreaterThan(0);

  // Phone's control is the icon-only circle beside the bottom-left
  // Search circle, holding sort and the register's filter fields: a register
  // with filter fields names it "Filter and sort" behind the filter icon, a
  // sort-only register names it "Sort" behind the arrows. Both branches must
  // come from `showFilters`, exactly as the loaded toolbar branches on its own
  // children.
  expect(toolbar).toContain('"Filter and sort"');
  expect(toolbar).toMatch(
    /aria-label=\{showFilters \? "Filter and sort" : "Sort"\}/,
  );
  expect(toolbar).toMatch(
    /showFilters \?\s*\(?\s*<ListFilter aria-hidden \/>[\s\S]{0,64}?<ArrowDownUp aria-hidden \/>/,
  );
  expect(toolbar).toContain("mobile-shell-circle mobile-filter-circle");
  expect(
    toolbar,
    "the circle is icon-only: no text label rides inside it",
  ).not.toMatch(/\{showFilters \? "Filter" : "Sort"\}/);
  expect(
    toolbar,
    "the wide filter button is the one control a sort-only register drops",
  ).toContain("{showFilters && (");

  // One docblock, not two: the duplicate pair read as two competing contracts
  // for the same component.
  expect(
    countOf(chrome, "The register toolbar's loading state"),
    "the pending toolbar states its contract once",
  ).toBe(1);
});

test("the static page header keeps its wide actions apart", () => {
  const skeletons = readSource("page-skeletons.tsx");
  const actions = componentSource(skeletons, "function StaticPageActions");
  const header = componentSource(skeletons, "function StaticPageHeader");
  expect(
    actions.length,
    "the static page actions are still there",
  ).toBeGreaterThan(0);
  expect(
    header.length,
    "the static page header frame is still there",
  ).toBeGreaterThan(0);

  // The loaded header holds a More circle and the primary capsule in one
  // wrapper whose own 8px gap separates them. Without it the two touch on
  // wide and jump apart when the page lands.
  const wrapper = 'className="flex flex-wrap items-center justify-end gap-2"';
  expect(actions, "the multi-action wrapper carries the loaded gap").toContain(
    wrapper,
  );

  // The More circle rides that wrapper on both form factors, the capsule only
  // where the loaded page keeps it beside the title.
  const wrapperAt = actions.indexOf(wrapper);
  const moreAt = actions.indexOf("<Ellipsis aria-hidden />");
  expect(moreAt, "the More circle is still rendered").toBeGreaterThan(
    wrapperAt,
  );
  expect(
    actions.slice(wrapperAt, moreAt),
    "no hidden gate stands between the wrapper and the More circle",
  ).not.toContain("hidden");

  // The capsule is the page's own primary action component, disabled: on a
  // phone that component portals it into the shell's host, so the floating
  // action is in its final place from the route skeleton onward instead of
  // arriving after the rows.
  expect(actions, "the capsule routes through the shared action").toContain(
    "<PagePrimaryAction",
  );
  expect(actions, "the loading capsule cannot act yet").toContain("disabled");
  expect(
    actions,
    "the capsule never hand-rolls the floating pill",
  ).not.toContain('className="page-primary-action"');

  // The header delegates to that shared action group.
  expect(header, "the header renders the shared action group").toContain(
    "<StaticPageActions",
  );
});

test("the work layer placeholder requires Back and paints no topline bar", () => {
  const layer = readSource("work-layer-skeleton.tsx");

  // A placeholder that opens without a Back traps staff on hardware back, so
  // the prop is required and every caller owes one.
  expect(layer, "the placeholder declares a required onBack").toMatch(
    /\n\s*onBack: \(\) => void;/,
  );
  expect(layer, "onBack may never become optional").not.toMatch(/onBack\?:/);

  // The topline holds the real Back button only: a skeleton bar beside it
  // would shift the heading once the layer's own chrome takes over.
  const toplineAt = layer.indexOf('className="work-page-topline');
  expect(toplineAt, "the topline is still there").toBeGreaterThan(0);
  const topline = layer.slice(toplineAt, layer.indexOf("</div>", toplineAt));
  expect(topline, "the topline paints no skeleton bar").not.toMatch(
    /<Skeleton[\s/>]/,
  );

  // Every call site in the renderer passes one, so no layer can mount a
  // placeholder whose Back is dead.
  const missing: string[] = [];
  let callSites = 0;
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        walk(path);
        continue;
      }
      if (!name.endsWith(".tsx") || name.includes(".test.")) continue;
      const source = readFileSync(path, "utf8");
      let index = source.indexOf("<WorkLayerSkeleton");
      while (index >= 0) {
        callSites += 1;
        const tag = source.slice(index, source.indexOf(">", index));
        if (!/\bonBack=/.test(tag)) {
          missing.push(`${name}:${source.slice(0, index).split("\n").length}`);
        }
        index = source.indexOf("<WorkLayerSkeleton", index + 1);
      }
    }
  };
  walk(join(here, ".."));
  // Five call sites remain after Masters and Color recipes moved to popup
  // dialogs and the removed staff pages left the shell; the guard fails if a
  // page drops the placeholder without the test noticing.
  expect(
    callSites,
    "the renderer still mounts the placeholder",
  ).toBeGreaterThanOrEqual(5);
  expect(
    missing.join(", "),
    "every WorkLayerSkeleton call site passes onBack=",
  ).toBe("");
});

test("a phone card fact is its own element, so an exact-text lookup finds it", () => {
  const facts = ["JW1-1", "10/12/2026", "2026-27", "SY-267"];
  const html = renderToStaticMarkup(
    createElement(RegisterCardFacts, { facts }),
  );
  // Every fact is one flex item that carries its own separator dot in a
  // fixed-width box at its inline start, hidden from assistive technology.
  // The row shifts left by that box's width and the line clips the overhang,
  // so the dot hangs invisibly at the start of every line while the dots
  // between facts on one line stay crisp: a wrapped line begins with a word
  // and no line ends on a dangling dot. The dot stands outside the fact's
  // own text element, so a screen reader hears the facts and no dots, and an
  // exact-text lookup, such as a test finding a record by its own number,
  // matches the fact's element instead of the whole line.
  const rowMatch = html.match(
    /^<p class="receipt-details"><span class="receipt-facts-row">(.*)<\/span><\/p>$/,
  );
  expect(
    rowMatch,
    "the facts render in one wrapping row inside the line",
  ).not.toBeNull();
  const items = rowMatch?.[1].split(/(?=<span class="receipt-fact[ "])/) ?? [];
  expect(items.length, "one item per fact").toBe(facts.length);
  for (const [index, item] of items.entries()) {
    const match = item.match(
      /^<span class="receipt-fact( receipt-fact-nowrap)?"><span aria-hidden="true" class="receipt-fact-dot">·<\/span><span>(.*)<\/span><\/span>$/,
    );
    expect(
      match,
      `fact ${index + 1} carries its own hidden dot box`,
    ).not.toBeNull();
    expect(
      match?.[2].replace(/<[^>]+>/g, ""),
      `fact ${index + 1} holds exactly its own text`,
    ).toBe(facts[index]);
    expect(
      item.replace(
        '<span aria-hidden="true" class="receipt-fact-dot">·</span>',
        "",
      ),
      "the dot lives only in its hidden box, never in the fact's text",
    ).not.toContain("·");
  }
  expect(
    html.replace(/<[^>]+>/g, ""),
    "the line reads each fact behind its own dot",
  ).toBe(facts.map((fact) => `·${fact}`).join(""));
  expect(
    renderToStaticMarkup(
      createElement(RegisterCardFacts, { facts: [null, undefined] }),
    ),
    "no facts renders no line",
  ).toBe("");
});

test("the sign-in page states the ended-session notice design.md owns", () => {
  // The words belong to design.md, so the page reads them from the doc here
  // instead of keeping a second copy that can drift.
  const design = readSource("..", "..", "..", "..", "design.md");
  const stated =
    /An expired session shows one status notice: \*\*(.+?)\*\*/.exec(design);
  expect(stated, "design.md states the ended-session notice").not.toBeNull();
  const copy = stated?.[1] ?? "";
  expect(copy, "the notice carries words").not.toBe("");

  const auth = readSource("..", "pages", "auth.tsx");
  // Only the store's expired reason opens the notice: a cold visit, a sign-out
  // and a fresh sign-in all leave it null, so nothing else claims the card.
  expect(auth, "the notice reads the store's ended reason").toContain(
    'const sessionEnded = useAuth((s) => s.endedReason === "expired");',
  );
  const gate = auth.indexOf("{sessionEnded && (");
  expect(
    gate,
    "the notice is gated on the ended session",
  ).toBeGreaterThanOrEqual(0);
  const close = auth.indexOf("</p>", Math.max(gate, 0));
  const notice = gate < 0 || close < 0 ? "" : auth.slice(gate, close);
  expect(notice, "the notice is the card's own status line").toContain(
    'role="status"',
  );
  // JSX wraps the sentence over two lines and renders it as one, so the page's
  // words compare against the doc's with the wrap collapsed.
  expect(
    notice.replace(/\s+/g, " "),
    "the page states the doc's copy",
  ).toContain(copy);
});
