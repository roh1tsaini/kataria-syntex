import { describe, expect, test } from "bun:test";
import { fmtDateTime, fmtDay, fmtRelativeTime } from "./format-date";

describe("format-date", () => {
  test("formats calendar days without timezone shift", () => {
    expect(fmtDay("2026-11-24")).toBe("24 Nov 2026");
  });

  test("formats India time in lowercase 12-hour form", () => {
    const sample = new Date("2026-11-24T18:58:00+05:30");
    expect(fmtDateTime(sample)).toBe("24 Nov 2026, 6:58 pm");
  });

  test("pairs relative labels with exact date and time", () => {
    const now = new Date("2026-11-24T19:04:00+05:30");
    const sixMinAgo = new Date("2026-11-24T18:58:00+05:30");
    expect(fmtRelativeTime(sixMinAgo, { now })).toEqual({
      text: "6 min ago",
      exact: "24 Nov 2026, 6:58 pm",
    });

    const fresh = new Date("2026-11-24T19:03:40+05:30");
    expect(fmtRelativeTime(fresh, { now }).text).toBe("Just now");
    expect(fmtRelativeTime(fresh, { now, freshLabel: "Active now" }).text).toBe(
      "Active now",
    );
  });
});
