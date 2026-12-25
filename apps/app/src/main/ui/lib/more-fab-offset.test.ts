import { describe, expect, test } from "bun:test";
import { MORE_FAB_GAP, moreFabRightOffset } from "./more-fab-offset";

describe("moreFabRightOffset", () => {
  test("places the More circle one gap left of the capsule's live box", () => {
    expect(moreFabRightOffset(18, 136, 236, 390)).toBe(18 + 136 + MORE_FAB_GAP);
    expect(moreFabRightOffset(18, 44, 328, 390)).toBe(18 + 44 + MORE_FAB_GAP);
  });

  test("falls back to the capsule's measured left edge before layout", () => {
    expect(moreFabRightOffset(Number.NaN, 136, 236, 390)).toBe(
      390 - 236 + MORE_FAB_GAP,
    );
    expect(moreFabRightOffset(18, Number.NaN, 236, 390)).toBe(
      390 - 236 + MORE_FAB_GAP,
    );
  });

  test("never returns a negative offset when the capsule is off screen", () => {
    expect(moreFabRightOffset(Number.NaN, Number.NaN, 500, 390)).toBe(0);
  });
});
