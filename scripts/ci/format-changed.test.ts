import { describe, expect, test } from "bun:test";
import { existingPaths } from "./format-changed";

const never = () => false;
const always = () => true;

describe("changed-file selection", () => {
  test("drops deleted paths and keeps the plan's order", () => {
    const json = JSON.stringify(["b.ts", "gone.ts", "a.md"]);
    const kept = existingPaths(json, (path) => path !== "gone.ts");
    expect(kept).toEqual(["b.ts", "a.md"]);
  });

  test("keeps every path that still exists", () => {
    expect(existingPaths(JSON.stringify(["a.ts", "b.md"]), always)).toEqual([
      "a.ts",
      "b.md",
    ]);
  });

  test("returns nothing for an empty or missing list", () => {
    expect(existingPaths("", never)).toEqual([]);
    expect(existingPaths(undefined, always)).toEqual([]);
    expect(existingPaths("[]", always)).toEqual([]);
  });

  test("ignores entries that are not paths", () => {
    expect(existingPaths('["a.ts", 7, null]', always)).toEqual(["a.ts"]);
  });

  test("refuses a value that is not a JSON array", () => {
    expect(() => existingPaths('{"files":["a.ts"]}', always)).toThrow();
  });
});
