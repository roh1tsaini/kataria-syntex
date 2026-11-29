import { describe, expect, test } from "bun:test";
import {
  resolveSheetDrag,
  sheetDragProgress,
} from "@/ui/hooks/use-sheet-drag-dismiss";

describe("resolveSheetDrag", () => {
  test("a drag past the fixed distance dismisses without any speed", () => {
    expect(resolveSheetDrag({ dy: 81, height: 0, velocity: 0 })).toBe(true);
    expect(resolveSheetDrag({ dy: 300, height: 200, velocity: 0 })).toBe(true);
  });

  test("a drag that stops at the distance threshold stays put", () => {
    expect(resolveSheetDrag({ dy: 80, height: 0, velocity: 0 })).toBe(false);
  });

  test("a proportional share of a tall sheet dismisses", () => {
    expect(resolveSheetDrag({ dy: 61, height: 200, velocity: 0 })).toBe(true);
    expect(resolveSheetDrag({ dy: 91, height: 300, velocity: 0 })).toBe(true);
  });

  test("a drag short of the proportional share stays put", () => {
    expect(resolveSheetDrag({ dy: 60, height: 200, velocity: 0 })).toBe(false);
    expect(resolveSheetDrag({ dy: 45, height: 150, velocity: 0 })).toBe(false);
  });

  test("a fast short flick dismisses past the minimum distance", () => {
    expect(resolveSheetDrag({ dy: 25, height: 1000, velocity: 0.6 })).toBe(
      true,
    );
    expect(resolveSheetDrag({ dy: 40, height: 1000, velocity: 1.2 })).toBe(
      true,
    );
  });

  test("a tiny flick and a slow short drag both stay put", () => {
    expect(resolveSheetDrag({ dy: 24, height: 1000, velocity: 2 })).toBe(false);
    expect(resolveSheetDrag({ dy: 25, height: 1000, velocity: 0.5 })).toBe(
      false,
    );
    expect(resolveSheetDrag({ dy: 70, height: 1000, velocity: 0.1 })).toBe(
      false,
    );
  });

  test("a release at or above the start never dismisses", () => {
    expect(resolveSheetDrag({ dy: 0, height: 400, velocity: 4 })).toBe(false);
    expect(resolveSheetDrag({ dy: -40, height: 400, velocity: 4 })).toBe(false);
  });
});

describe("sheetDragProgress", () => {
  test("maps the first half of the sheet height onto 0..1", () => {
    expect(sheetDragProgress(0, 400)).toBe(0);
    expect(sheetDragProgress(100, 400)).toBe(0.5);
    expect(sheetDragProgress(200, 400)).toBe(1);
  });

  test("clamps beyond both ends of the range", () => {
    expect(sheetDragProgress(-20, 400)).toBe(0);
    expect(sheetDragProgress(300, 400)).toBe(1);
    expect(sheetDragProgress(4000, 400)).toBe(1);
  });

  test("a sheet without height resolves without dividing by zero", () => {
    expect(sheetDragProgress(0, 0)).toBe(0);
    expect(sheetDragProgress(10, 0)).toBe(1);
  });
});
