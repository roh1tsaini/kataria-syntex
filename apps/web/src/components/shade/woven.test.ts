import { expect, test } from "bun:test";
import { yarnBackground } from "./woven";

test("caches compact swatch layers for solid and melange shades", () => {
  const solid = yarnBackground(["#123456"], 8, "a");
  expect(yarnBackground(["#123456"], 8, "a")).toBe(solid);
  expect(solid["--yarn-strands" as keyof typeof solid]).toContain(" 0,");
  const melange = yarnBackground(["#123456", "#abcdef"], 8, "b");
  const tile = String(melange["--yarn-tile" as keyof typeof melange]);
  expect((tile.match(/%3Cpath/g) ?? []).length).toBe(2);
  expect(tile).not.toContain("%3Crect");
  expect(yarnBackground(["#123456", "#abcdef"], 8, "b")).toBe(melange);
});
