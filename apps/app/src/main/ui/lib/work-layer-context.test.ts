import { describe, expect, test } from "bun:test";
import { workPresentation } from "./work-layer-context";

describe("windows and pages", () => {
  test("short work is a window on a PC and never on a phone", () => {
    for (const width of ["form", "compact"] as const) {
      expect(workPresentation(width, true)).toBe("window");
      expect(workPresentation(width, false)).toBe("page");
    }
  });

  test("entry work with a table always takes the whole page", () => {
    for (const width of ["standard", "wide"] as const) {
      expect(workPresentation(width, true)).toBe("page");
      expect(workPresentation(width, false)).toBe("page");
    }
  });
});
