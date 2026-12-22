import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "bun:test";
import {
  DEFAULT_YARN_ROW_HEIGHT,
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
    const style = styleRecord(yarnSwatchStyle("#c67736", 8));
    expect(style.backgroundColor).toBe("#c67736");
    // Sizing belongs to the caller's layout, matching the public shade card.
    expect(style.height).toBeUndefined();
    const strands = style["--yarn-strands"];
    expect(strands).toBeDefined();
    expect(strands.startsWith("repeating-linear-gradient(180deg, ")).toBe(true);
    expect(strands.match(/rgb\(/g)?.length).toBe(48);
    expect(strands.startsWith("repeating-linear-gradient(180deg, rgb(")).toBe(
      true,
    );
    expect(strands).toContain(" 0,");
    expect(strands.endsWith(" 64px)")).toBe(true);
  });

  test("uses the shade-card default strand height and normalizes hex", () => {
    expect(DEFAULT_YARN_ROW_HEIGHT).toBe(5);
    const defaultStyle = styleRecord(yarnSwatchStyle("#C67736"));
    expect(defaultStyle.backgroundColor).toBe("#c67736");
    expect(defaultStyle["--yarn-strands"]?.endsWith(" 40px)")).toBe(true);
    expect(styleRecord(yarnSwatchStyle("#abc", 5)).backgroundColor).toBe(
      "#aabbcc",
    );
    expect(styleRecord(yarnSwatchStyle("nope", 5)).backgroundColor).toBe(
      "#808080",
    );
    const fallback = styleRecord(yarnSwatchStyle("#c67736", 0));
    expect(fallback["--yarn-strands"]?.endsWith(" 40px)")).toBe(true);
  });

  test("keeps the fixed shade-card jitter order and caches per color and row height", () => {
    const a = yarnSwatchStyle("#8e3031", 8);
    const b = yarnSwatchStyle("#8e3031", 8);
    expect(b).toBe(a);
    const five = styleRecord(yarnSwatchStyle("#8e3031", 5));
    const eight = styleRecord(yarnSwatchStyle("#8e3031", 8));
    expect(five["--yarn-strands"]).not.toBe(eight["--yarn-strands"]);
    // First crown stop: #8e3031 lightened by PROFILE 0.3 plus ROW_JITTER 0.05.
    expect(five["--yarn-strands"]).toMatch(
      /^repeating-linear-gradient\(180deg, rgb\(182 120 121\) 0,/,
    );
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
