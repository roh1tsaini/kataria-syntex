import { describe, expect, test } from "bun:test";
import { fmtDay } from "./format";
import { historyQuerySchema } from "./history";
import { addDays, indiaDay, indiaDayEnd, indiaDayStart } from "./india-time";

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

describe("a range of India days over saved timestamps", () => {
  test("starts and ends at midnight in India", () => {
    expect(indiaDayStart("2026-12-31")).toBe("2026-12-30T18:30:00.000Z");
    expect(indiaDayEnd("2026-12-30")).toBe("2026-12-30T18:29:59.999Z");
    expect(indiaDay(indiaDayStart("2028-03-01"))).toBe("2028-03-01");
    expect(indiaDay(indiaDayEnd("2028-02-29"))).toBe("2028-02-29");
  });

  test("Logs take two optional days and refuse a day that does not exist", () => {
    const query = { first: "2026-04-01", last: "2026-04-30" };
    expect(historyQuerySchema.parse(query)).toEqual(query);
    for (const bad of [{ first: "2026-04-31" }, { last: "today" }])
      expect(historyQuerySchema.safeParse(bad).success).toBe(false);
  });
});
