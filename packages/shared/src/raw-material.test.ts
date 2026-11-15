import { describe, expect, test } from "bun:test";
import { replacesKnownRawMeasurements } from "./raw-material";

describe("receipt measurement corrections", () => {
  const known = { netKg: 100, grossKg: 110, tareKg: 10 };

  test.each([
    { netKg: 80, grossKg: 90, tareKg: 10 },
    { netKg: 100, grossKg: 111, tareKg: 11 },
    { netKg: null, grossKg: null, tareKg: null },
    { netKg: 100, grossKg: null, tareKg: 10 },
  ])(
    "replacing or clearing known measurements is a correction: %j",
    (after) => {
      expect(replacesKnownRawMeasurements(known, after)).toBe(true);
    },
  );

  test("unchanged evidence does not demand a weight correction", () => {
    expect(replacesKnownRawMeasurements(known, { ...known })).toBe(false);
  });

  test("first recording missing measurements is an observation", () => {
    expect(
      replacesKnownRawMeasurements(
        { netKg: null, grossKg: null, tareKg: null },
        known,
      ),
    ).toBe(false);
    expect(
      replacesKnownRawMeasurements(
        { netKg: 100, grossKg: null, tareKg: null },
        known,
      ),
    ).toBe(false);
  });

  test("zero tare is a known measurement", () => {
    expect(
      replacesKnownRawMeasurements(
        { netKg: 100, grossKg: 100, tareKg: 0 },
        { netKg: 100, grossKg: null, tareKg: null },
      ),
    ).toBe(true);
  });
});
