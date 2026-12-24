import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "bun:test";

/**
 * Contracts for the shared keycap recipe. Every shortcut hint in the app
 * renders through the `Kbd` component and reads one set of tokens, so a
 * one-off pill cannot creep back into Settings, the search dialog or an input
 * group.
 */

const here = import.meta.dirname;
if (!here) throw new Error("This test needs import.meta.dirname.");

const readSource = (...segments: string[]) =>
  readFileSync(join(here, ...segments), "utf8");

/** Every block of one selector, in source order, not just the first. */
function ruleBlocks(css: string, selector: string): string[] {
  const blocks: string[] = [];
  let rest = css;
  for (;;) {
    const start = rest.indexOf(selector);
    if (start < 0) return blocks;
    const open = rest.indexOf("{", start);
    if (open < 0) return blocks;
    let depth = 0;
    let end = open;
    for (; end < rest.length; end++) {
      if (rest[end] === "{") depth += 1;
      else if (rest[end] === "}") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    blocks.push(rest.slice(start, end + 1));
    rest = rest.slice(end + 1);
  }
}

const globals = readSource("globals.css");
const appearance = readSource("components", "appearance-settings.css");
const shell = readSource("components", "shell.css");
const choiceCss = readSource("components", "choice-page.css");
const choiceTsx = readSource("components", "choice-page.tsx");
const settingsTsx = readSource("components", "settings-page.tsx");
const inputGroupTsx = readSource("components", "ui", "input-group.tsx");
const kbdTsx = readSource("components", "ui", "kbd.tsx");

test("one shared keycap recipe owns every keycap face", () => {
  const [recipe, forced] = ruleBlocks(globals, ".ui-kbd {");
  expect(recipe, "the shared recipe exists").toBeDefined();
  for (const declaration of [
    "display: inline-flex;",
    "min-width: var(--keycap-min-w);",
    "min-height: var(--keycap-h);",
    "align-items: center;",
    "justify-content: center;",
    "padding: 0 var(--keycap-px);",
    "border: var(--keycap-border-w) solid var(--keycap-border);",
    "border-block-end-width: var(--keycap-edge-w);",
    "border-block-end-color: var(--keycap-edge);",
    "border-radius: var(--keycap-radius);",
    "background: var(--keycap-bg);",
    "color: var(--keycap-fg);",
    "font-family: var(--font-sans);",
    "font-size: var(--text-xs);",
    "font-weight: 500;",
    "line-height: 1;",
    "white-space: nowrap;",
  ]) {
    expect(recipe, `the shared recipe declares ${declaration}`).toContain(
      declaration,
    );
  }

  // Compact 20px minimum square at default text size, 6px corners, 2px lip.
  expect(globals).toContain("--keycap-h: calc(20px * var(--text-scale));");
  expect(globals).toContain("--keycap-min-w: calc(20px * var(--text-scale));");
  expect(globals).toContain("--keycap-radius: var(--shape-sm);");
  expect(globals).toContain("--keycap-edge-w: 2px;");
  expect(globals).toContain(
    "--keycap-bg: color-mix(in srgb, var(--foreground) 8%, var(--card));",
  );
  expect(globals).toContain(
    "--keycap-border: color-mix(in srgb, var(--input) 55%, var(--border));",
  );
  expect(globals).toContain(
    "--keycap-edge: color-mix(in srgb, var(--input) 85%, var(--border));",
  );
  expect(globals).toContain("--keycap-fg: var(--foreground);");

  // Forced colors use the system canvas, ink and button edge.
  expect(forced, "the forced-colors rule exists").toBeDefined();
  expect(forced).toContain("border-color: ButtonText;");
  expect(forced).toContain("background: Canvas;");
  expect(forced).toContain("color: CanvasText;");
});

test("every keycap renders through the shared Kbd component", () => {
  expect(kbdTsx).toContain('data-slot="kbd"');
  expect(kbdTsx).toContain('cn("ui-kbd", className)');

  for (const [name, source] of [
    ["settings-page.tsx", settingsTsx],
    ["choice-page.tsx", choiceTsx],
  ] as const) {
    expect(source, `${name} renders no raw kbd`).not.toMatch(/<kbd[\s>]/);
    expect(source, `${name} imports the shared Kbd`).toContain(
      'from "@/ui/components/ui/kbd"',
    );
  }

  expect(settingsTsx).toContain("<Kbd key={key}>{key}</Kbd>");
  expect(settingsTsx).toContain('<Kbd aria-hidden="true">/</Kbd>');
  expect(choiceTsx).toContain(
    '<Kbd className="choice-option-enter" aria-hidden>',
  );
  expect(choiceTsx).toContain("<Kbd>&uarr;</Kbd>");
  expect(choiceTsx).toContain("<Kbd>&darr;</Kbd>");
  expect(choiceTsx).toContain("<Kbd>&#8629;</Kbd>");
});

test("no one-off keycap styles survive", () => {
  // Settings shortcut keys are a layout row of shared keycaps.
  const [shortcutKeys] = ruleBlocks(appearance, ".appearance-shortcut-keys {");
  expect(shortcutKeys, "the shortcut key row exists").toBeDefined();
  expect(shortcutKeys).toContain("display: inline-flex;");
  expect(shortcutKeys).toContain("gap: var(--space-1);");
  expect(shortcutKeys).not.toContain("border");
  expect(shortcutKeys).not.toContain("background");
  expect(shortcutKeys).not.toContain("font-size");

  // The shortcut card shows on wide fine-pointer screens only.
  expect(appearance).toContain("@media (width >= 768px) and (pointer: fine)");

  // The settings search hint uses the shared keycap, not a local pill.
  expect(shell).not.toContain(".settings-search-hint");

  // The search dialog footer and active row use the shared keycap face.
  expect(choiceCss).not.toContain(".command-palette-key kbd {");
  const [enter] = ruleBlocks(
    choiceCss,
    ".page-launcher .choice-option-enter {",
  );
  expect(enter, "the active row keycap rule exists").toBeDefined();
  expect(enter).toContain("display: inline-flex;");
  expect(enter).not.toContain("background");
  expect(enter).not.toContain("border-color");
  expect(enter).not.toContain("color:");
  expect(enter).not.toContain("min-width");

  // The active row keeps its fixed 24px trailing slot.
  const trailing = ruleBlocks(choiceCss, ".choice-option-trailing {").find(
    (block) => block.includes("width: var(--space-6);"),
  );
  expect(trailing, "the trailing slot exists").toBeDefined();
  expect(trailing).toContain("height: var(--space-6);");

  // InputGroup addons no longer restyle a keycap on their own.
  expect(inputGroupTsx).not.toContain("data-[slot=kbd]");
});
