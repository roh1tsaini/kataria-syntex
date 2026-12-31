import { describe, expect, test } from "bun:test";
import { fmtDay } from "./format";
import { addDays, indiaDay } from "./india-time";

describe("India time", () => {
  test("the day changes at midnight in India, wherever the clock is", () => {
    expect(indiaDay("2026-12-30T18:29:59.999Z")).toBe("2026-12-30");
    expect(indiaDay("2026-12-30T18:30:00.000Z")).toBe("2026-12-31");
    expect(indiaDay("2026-12-31T18:30:00.000Z")).toBe("2027-01-01");
    expect(indiaDay("nonsense")).toBe("");
  });

  test("days move across months and leap years", () => {
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  test("a day reads day, month, year", () => {
    expect(fmtDay("2026-12-05")).toBe("05 Dec 2026");
    expect(fmtDay("2026-12-30T18:30:00.000Z")).toBe("31 Dec 2026");
    expect(fmtDay("nonsense")).toBe("Invalid Date");
  });
});
