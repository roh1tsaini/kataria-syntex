import { describe, expect, test } from "bun:test";
import {
  compareSemver,
  floorAppliesTo,
  hasUpdateFloor,
  releaseVersion,
  semverVersion,
} from "@kataria-syntex/shared";

describe("shared release and update rules", () => {
  test("compares numeric parts and treats Electron's trailing zero equally", () => {
    expect(compareSemver("0.9", "0.10")).toBeLessThan(0);
    expect(compareSemver("1.0", "0.999")).toBeGreaterThan(0);
    expect(compareSemver("v0.69.0", "0.69")).toBe(0);
    expect(semverVersion(" v0.69 ")).toBe("0.69.0");
    expect(releaseVersion("v0.69.0")).toBe("0.69");
  });
  test.each([
    undefined,
    null,
    "",
    " ",
    "0.0",
    "0.0.0",
    "garbage",
    "0.32oops",
    "0.32.0.99",
    "-1.32",
  ])("ignores an absent or invalid update floor: %j", (input) => {
    expect(hasUpdateFloor(input)).toBe(false);
    expect(floorAppliesTo(input, "0.1")).toBe(false);
  });
  test.each(["", "broken", "0.32oops", "0.32.0.99", "1e3.0"])(
    "an invalid client version cannot bypass the update floor: %s",
    (input) => {
      expect(floorAppliesTo("0.32", input)).toBe(true);
    },
  );
  test("only clients below a real floor must update", () => {
    expect(floorAppliesTo("0.32", "0.31")).toBe(true);
    expect(floorAppliesTo("0.32", "0.32.0")).toBe(false);
    expect(floorAppliesTo("0.32", "0.69")).toBe(false);
  });
});
