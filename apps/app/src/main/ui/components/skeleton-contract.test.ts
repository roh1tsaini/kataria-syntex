import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "bun:test";
import type { ReactNode } from "react";
import { SHELL_ROUTES, SHELL_SKELETONS } from "./page-skeletons";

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
  // defines its own splash screen.
  const protectedRoute = readSource("protected-route.tsx");
  expect(protectedRoute).not.toContain("Splash");
  expect(protectedRoute).toContain("AuthSkeleton");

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
  // placeholders: Security and Permissions both load a chunk with two-line
  // rows, and their counts must not drift from the panes' fallbacks.
  const skeletons = readSource("page-skeletons.tsx");
  const start = skeletons.indexOf("function SettingsSectionRowsSkeleton");
  expect(start).toBeGreaterThanOrEqual(0);
  const sectionRows = skeletons.slice(
    start,
    skeletons.indexOf("function SettingsWindowSkeleton", start),
  );
  expect(sectionRows).toContain(
    '<SettingsRowsSkeleton rows={5} twoLine label="Loading security" />',
  );
  expect(sectionRows).toContain(
    '<SettingsRowsSkeleton rows={4} twoLine label="Loading permissions" />',
  );
});

test("page transitions never start a visible frame from transparent", () => {
  const source = readSource("ui", "motion-helpers.tsx");
  // `fill: "backwards"` plus a delay paints the first keyframe — opacity 0 —
  // before the animation starts, which is the classic page flicker.
  expect(source).not.toContain('fill: "backwards"');
  expect(source).not.toContain("delay:");

  // Sibling route changes swap at once: the instant plan returns before any
  // clone is made, so route navigations never pay for a deep copy.
  const instantReturn = source.indexOf('if (plan.kind === "instant") {');
  const cloneCall = source.indexOf("prepareGhostClone(frame)");
  expect(instantReturn).toBeGreaterThanOrEqual(0);
  expect(
    cloneCall,
    "only push and pop transitions may clone the outgoing page",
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
  expect(columns).toContain("colorProgram:");
  expect(columns).toContain("devices:");
});

test("mounted register pages never swap in a toolbar skeleton", () => {
  for (const page of [
    "raw-material.tsx",
    "job-work.tsx",
    "worker-arrivals.tsx",
    "colour-program.tsx",
    "color-recipes.tsx",
    "pvc-tubes.tsx",
    "masters.tsx",
    "recycle-bin.tsx",
  ]) {
    const source = readSource("..", "pages", page);
    expect(
      source,
      `${page} renders its toolbar for real, never a skeleton`,
    ).not.toContain("RegisterToolbarSkeleton");
  }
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
