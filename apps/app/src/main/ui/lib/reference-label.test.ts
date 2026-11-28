import { describe, expect, test } from "bun:test";
import { referenceLabel } from "./reference-label";

describe("referenceLabel", () => {
  test("adds the label to a bare number", () => {
    expect(referenceLabel("DO", "412")).toEqual({
      prefix: "DO",
      text: "DO 412",
    });
  });

  test("leaves the label off when the number already carries it", () => {
    expect(referenceLabel("DO", "DO-412").text).toBe("DO-412");
    expect(referenceLabel("Inv", "INV-2026-118").text).toBe("INV-2026-118");
    expect(referenceLabel("Lot", "lot 7").text).toBe("lot 7");
  });

  test("keeps the label when the number only starts with the same letters", () => {
    expect(referenceLabel("DO", "DOR-9").text).toBe("DO DOR-9");
  });
});
