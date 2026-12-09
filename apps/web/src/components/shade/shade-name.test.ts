import { expect, test } from "bun:test";
import { shades } from "@kataria-syntex/shared/shades";
import { shadeColorName } from "./shade-name";

test("names shades by their screen color family", () => {
  expect(shadeColorName("#1A237E")).toBe("Deep blue");
  expect(shadeColorName("#B3E5FC")).toBe("Light blue");
  expect(shadeColorName("#43A047")).toBe("Green");
  expect(shadeColorName("#8B4513")).toBe("Brown");
  expect(shadeColorName("#BCAAA4")).toBe("Beige");
  expect(shadeColorName("#7B1F3A")).toBe("Wine");
  expect(shadeColorName("#546E7A")).toBe("Blue grey");
  expect(shadeColorName("#FFCDD2")).toBe("Light pink");
  expect(shadeColorName("#9C27B0")).toBe("Purple");
  for (const shade of shades) expect(shadeColorName(shade.hex)).toBeTruthy();
});
