import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "bun:test";
import {
  DEFAULT_YARN_ROW_HEIGHT,
  yarnSwatchSeedOffset,
  yarnSwatchStyle,
} from "../../src/main/lib/yarn-swatch-style";

const here = import.meta.dirname;
if (!here) throw new Error("This test needs import.meta.dirname.");
const APP_DIR = resolve(here, "..", "..");

function styleRecord(style: ReturnType<typeof yarnSwatchStyle>) {
  return style as Record<string, string>;
}

describe("yarn swatch style", () => {
  test("builds the woven cylinder gradient stops for one strip", () => {
    const style = styleRecord(yarnSwatchStyle("#c67736", 18, "recipe-1"));
    expect(style.backgroundColor).toBe("#c67736");
    expect(style.height).toBe("18px");
    const strands = style["--yarn-strands"];
    expect(strands).toBeDefined();
    expect(strands.startsWith("repeating-linear-gradient(180deg, ")).toBe(true);
    expect(strands.match(/rgb\(/g)?.length).toBe(48);
    expect(strands.startsWith("repeating-linear-gradient(180deg, rgb(")).toBe(
      true,
    );
    expect(strands).toContain(" 0,");
    expect(strands.endsWith(" 144px)")).toBe(true);
  });

  test("normalizes hex and falls back safely for invalid input", () => {
    expect(
      styleRecord(yarnSwatchStyle("#C67736", 18, "a")).backgroundColor,
    ).toBe("#c67736");
    expect(styleRecord(yarnSwatchStyle("#abc", 18, "a")).backgroundColor).toBe(
      "#aabbcc",
    );
    expect(styleRecord(yarnSwatchStyle("nope", 18, "a")).backgroundColor).toBe(
      "#808080",
    );
    const fallback = styleRecord(yarnSwatchStyle("#c67736", 0, "a"));
    expect(fallback.height).toBe(`${DEFAULT_YARN_ROW_HEIGHT}px`);
  });

  test("the seed is deterministic and changes the jitter order", () => {
    const first = yarnSwatchSeedOffset("recipe-1");
    expect(first).toBe(yarnSwatchSeedOffset("recipe-1"));
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first).toBeLessThan(8);

    const a = styleRecord(yarnSwatchStyle("#8e3031", 18, "recipe-1"));
    const b = styleRecord(yarnSwatchStyle("#8e3031", 18, "recipe-1"));
    expect(b).toBe(a);
    expect(yarnSwatchSeedOffset("recipe-2")).not.toBe(first);
    const c = styleRecord(yarnSwatchStyle("#8e3031", 18, "recipe-2"));
    expect(c["--yarn-strands"]).not.toBe(a["--yarn-strands"]);
  });

  test("the swatch stylesheet carries the shared grain, twist and no animation", () => {
    const css = readFileSync(
      resolve(APP_DIR, "src/main/ui/components/yarn-swatch.css"),
      "utf8",
    );
    expect(css).toContain("--yarn-grain");
    expect(css).toContain("--yarn-drift");
    expect(css).toContain("--yarn-twist");
    expect(css).toContain("background-blend-mode: overlay");
    expect(css).toContain("yarn-swatch-solid");
    expect(css).not.toContain("animation:");
    expect(css).not.toContain("canvas");
  });

  test("the component marks the swatch as decorative product content", () => {
    const source = readFileSync(
      resolve(APP_DIR, "src/main/ui/components/yarn-swatch.tsx"),
      "utf8",
    );
    expect(source).toContain('aria-hidden="true"');
    expect(source).toContain("yarn-swatch yarn-swatch-solid");
    expect(source).toContain("memo(");
  });
});
