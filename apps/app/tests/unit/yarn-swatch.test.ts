import { describe, expect, test } from "bun:test";
import { yarnSwatchStyle } from "../../src/main/lib/yarn-swatch-style";

const strands = (hex: string, rowHeight?: number) =>
  Reflect.get(yarnSwatchStyle(hex, rowHeight), "--yarn-strands") as string;

describe("yarn swatch style", () => {
  test("draws eight shaded strands in the color, like the shade card", () => {
    expect(yarnSwatchStyle("#c67736", 8).backgroundColor).toBe("#c67736");
    expect(strands("#c67736", 8).match(/rgb\(/g)).toHaveLength(48);
    expect(strands("#c67736", 8).endsWith(" 64px)")).toBe(true);
    expect(strands("#c67736").endsWith(" 40px)")).toBe(true);
    // The first crown: #8e3031 lightened by 0.3 and the row's own 0.05.
    expect(strands("#8e3031")).toStartWith(
      "repeating-linear-gradient(180deg, rgb(182 120 121) 0px,",
    );
  });

  test("makes each color and strand height once", () => {
    expect(yarnSwatchStyle("#8e3031", 8)).toBe(yarnSwatchStyle("#8e3031", 8));
    expect(strands("#8e3031", 5)).not.toBe(strands("#8e3031", 8));
  });
});
