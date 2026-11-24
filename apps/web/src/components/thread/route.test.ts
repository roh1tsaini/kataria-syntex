import { expect, test } from "bun:test";
import { buildDepthTable, lengthAtDepth, smoothPath } from "./route";

test("smoothPath passes through every anchor in order", () => {
  const d = smoothPath([
    { x: 0, y: 0 },
    { x: 100, y: 50 },
    { x: 40, y: 200 },
  ]);
  expect(d.startsWith("M0 0C")).toBe(true);
  expect(d).toContain(" 100 50C");
  expect(d.endsWith(" 40 200")).toBe(true);
  expect(smoothPath([])).toBe("");
  expect(smoothPath([{ x: 3, y: 4 }])).toBe("M3 4");
});

test("smoothPath stays finite when two anchors coincide", () => {
  const d = smoothPath([
    { x: 10, y: 10 },
    { x: 10, y: 10 },
    { x: 50, y: 90 },
  ]);
  expect(d).not.toContain("NaN");
  expect(d).not.toContain("Infinity");
});

test("lengthAtDepth follows the deepest point and never runs backwards", () => {
  const table = buildDepthTable([
    { length: 0, y: 0 },
    { length: 10, y: 100 },
    { length: 20, y: 80 },
    { length: 30, y: 200 },
  ]);
  expect(lengthAtDepth(table, -5)).toBe(0);
  expect(lengthAtDepth(table, 50)).toBe(5);
  // The rising bend (y 100 to 80) is held at the deepest point so far.
  expect(lengthAtDepth(table, 100)).toBeGreaterThanOrEqual(10);
  expect(lengthAtDepth(table, 150)).toBe(25);
  expect(lengthAtDepth(table, 999)).toBe(30);
});
