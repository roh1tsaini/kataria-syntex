import { describe, expect, test } from "bun:test";
import { fmtDateTime, fmtDay, fmtRelativeTime, fmtTime } from "./format-date";

describe("format-date", () => {
  test("formats calendar days without timezone shift", () => {
    expect(fmtDay("2026-11-24")).toBe("24 Nov 2026");
  });

  test("formats local time in lowercase 12-hour form", () => {
    const sample = new Date(2026, 10, 24, 18, 58, 0);
    expect(fmtTime(sample)).toBe("6:58 pm");
    expect(fmtDateTime(sample)).toBe("24 Nov 2026, 6:58 pm");
  });

  test("pairs relative labels with exact date and time", () => {
    const now = new Date(2026, 10, 24, 19, 4, 0);
    const sixMinAgo = new Date(2026, 10, 24, 18, 58, 0);
    expect(fmtRelativeTime(sixMinAgo, { now })).toEqual({
      text: "6 min ago",
      exact: "24 Nov 2026, 6:58 pm",
    });

    const fresh = new Date(2026, 10, 24, 19, 3, 40);
    expect(fmtRelativeTime(fresh, { now }).text).toBe("Just now");
    expect(fmtRelativeTime(fresh, { now, freshLabel: "Active now" }).text).toBe(
      "Active now",
    );
  });
});
