import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "bun:test";

/**
 * Contracts for the Windows and Linux caption controls in the Electron shell.
 *
 * The buttons live in `title-bar.tsx` and their appearance is owned by the
 * `.wc` rules in `globals.css`. These checks keep the hover fill inside the
 * pill, under `@media (hover: hover)`, keep the focus ring and forced-colors
 * coverage, and keep macOS on its native traffic lights.
 */

const here = import.meta.dirname;
if (!here) throw new Error("This test needs import.meta.dirname.");

const readSource = (...segments: string[]) =>
  readFileSync(join(here, ...segments), "utf8");

/** The declarations of one standalone CSS rule, by its selector text. */
function ruleBlock(css: string, selector: string): string {
  const target = selector.trimEnd().replace(/\s*\{$/, "");
  let from = 0;
  for (;;) {
    const start = css.indexOf(target, from);
    if (start < 0) return "";
    let open = start + target.length;
    while (/[ \t\r]/.test(css[open] ?? "")) open += 1;
    let before = start - 1;
    while (/[ \t\r]/.test(css[before] ?? "")) before -= 1;
    const atBoundary =
      before < 0 || /[{}]/.test(css[before]) || css[before] === "\n";
    if (atBoundary && css[open] === "{") {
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
    from = start + 1;
  }
}

/** Every balanced `@media` block for a query. */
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

const tight = (css: string) => css.replace(/\s+/g, "");

const titleBar = readSource("title-bar.tsx");
const globals = readSource("..", "globals.css").replace(/\r\n/g, "\n");
const platform = readSource("..", "..", "lib", "platform.ts");
const main = readSource("..", "..", "..", "..", "electron", "main.ts");

test("macOS stays on native traffic lights while Windows and Linux draw captions", () => {
  expect(platform).toContain('hasCaptionControls: d.platform !== "darwin"');
  expect(main).toContain(
    'titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "hidden"',
  );
  expect(titleBar).toContain("if (!win?.hasCaptionControls) return null;");
});

test("caption controls keep their names, close class and drag exclusion", () => {
  expect(titleBar).toContain('label="Minimize"');
  expect(titleBar).toContain('label={maximized ? "Restore" : "Maximize"}');
  expect(titleBar).toContain('label="Close"');
  expect(titleBar).toContain('className={destructive ? "wc wc-close" : "wc"}');
  expect(titleBar).toContain('role="group"');
  expect(titleBar).toContain('aria-label="Window controls"');
  expect(titleBar).toContain("style={noDragStyle}");
  expect(titleBar).toContain("win.minimize()");
  expect(titleBar).toContain("win.toggleMaximize()");
  expect(titleBar).toContain("win.close()");
  // The app tooltip owns the label, never the browser's native title bubble.
  expect(titleBar).not.toContain("title={");
  // Hover and press colors live in CSS so the hover media query holds.
  expect(titleBar).not.toContain("hover:bg-");
  expect(titleBar).not.toContain("active:bg-");
});

test("all four caption glyphs share one rounded stroke family", () => {
  expect(titleBar).toContain("strokeWidth={1.25}");
  expect(titleBar).toContain('strokeLinecap="round"');
  expect(titleBar).toContain('strokeLinejoin="round"');
  expect(titleBar).toContain('viewBox="0 0 16 16"');
  expect(titleBar).toContain('<path d="M3.5 8h9" />');
  expect(titleBar).toContain(
    '<rect x="3.5" y="3.5" width="9" height="9" rx="1.5" />',
  );
  expect(titleBar).toContain(
    '<rect x="3.5" y="5.5" width="7" height="7" rx="1.4" />',
  );
  expect(titleBar).toContain('<path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />');
});

test("caption tokens follow the sidebar frame instead of the muted card wash", () => {
  expect(globals).toContain("--wc-icon: var(--muted-foreground);");
  expect(globals).toContain(
    "--wc-hover: color-mix(in srgb, var(--sidebar), var(--foreground) 10%);",
  );
  expect(globals).toContain(
    "--wc-active: color-mix(in srgb, var(--sidebar), var(--foreground) 16%);",
  );
  // The old muted/foreground tokens made hover nearly invisible on the frame.
  expect(globals).not.toContain("--wc-hover: var(--muted);");
  expect(globals).not.toContain("--wc-active: var(--secondary-hover);");
  expect(globals).toContain("--wc-close-hover: #c42b1c;");
  expect(globals).toContain("--wc-close-active: #b0271a;");
  expect(globals).toContain("--wc-close-foreground: #ffffff;");
});

test("the caption pill fills only on hover, press or focus", () => {
  const base = tight(ruleBlock(globals, ".wc {"));
  expect(base).toContain("width:var(--wc-btn-w);");
  expect(base).toContain("height:var(--wc-btn-h);");
  expect(base).toContain("min-height:var(--touch-min);");
  expect(base).toContain("background:transparent;");
  expect(base).toContain("color:var(--wc-icon);");
  expect(base).toContain("border-radius:var(--radius-control);");

  const pill = tight(ruleBlock(globals, ".wc::before {"));
  expect(pill).toContain("background:transparent;");
  expect(pill).toContain("width:calc(100%-2*var(--space-1));");
  expect(pill).toContain(
    "height:min(var(--control-h),calc(100%-var(--space-2)));",
  );
  expect(pill).toContain("border-radius:var(--radius-control);");
  expect(pill).toContain("z-index:-1;");

  const hover = mediaBlocks(globals, "@media (hover: hover)").join("\n");
  expect(tight(ruleBlock(hover, ".wc:hover::before"))).toContain(
    "background:var(--wc-hover);",
  );
  expect(tight(ruleBlock(hover, ".wc-close:hover::before"))).toContain(
    "background:var(--wc-close-hover);",
  );
  expect(tight(ruleBlock(hover, ".wc-close:hover"))).toContain(
    "color:var(--wc-close-foreground);",
  );
  // No hover rule for the caption controls sits outside the hover media block.
  const withoutHoverMedia = globals.replace(/\s+/g, "");
  const hoverOutside = mediaBlocks(globals, "@media (hover: hover)").reduce(
    (all, block) => all.replace(block.replace(/\s+/g, ""), ""),
    withoutHoverMedia,
  );
  expect(hoverOutside).not.toContain(".wc:hover");
  expect(hoverOutside).not.toContain(".wc-close:hover");

  expect(tight(ruleBlock(globals, ".wc:active::before"))).toContain(
    "background:var(--wc-active);",
  );
  expect(tight(ruleBlock(globals, ".wc-close:active::before"))).toContain(
    "background:var(--wc-close-active);",
  );
  expect(tight(ruleBlock(globals, ".wc-close:active"))).toContain(
    "color:var(--wc-close-foreground);",
  );
});

test("the pill carries the keyboard ring, forced colors and mode-transition pause", () => {
  const focus = tight(ruleBlock(globals, ".wc:focus-visible::before"));
  expect(focus).toContain("outline:var(--focus-outline-w)solidvar(--ring);");
  expect(focus).toContain(
    "outline-offset:calc(var(--focus-outline-offset)-var(--focus-outline-w));",
  );
  expect(tight(ruleBlock(globals, ".wc:focus-visible"))).toContain(
    "outline:none;",
  );

  const forced = mediaBlocks(globals, "@media (forced-colors: active)").find(
    (block) => block.includes(".wc"),
  );
  expect(forced).toBeDefined();
  expect(forced).toContain("color: HighlightText;");
  expect(forced).toContain("background: Highlight;");
  expect(forced).toContain("outline-color: Highlight;");

  expect(globals).toContain("      .wc,\n");
  expect(globals).toContain(":root[data-mode-transition] .wc::before");
});
