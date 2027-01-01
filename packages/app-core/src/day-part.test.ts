import { expect, test } from "bun:test";
import { dayPart, weekday } from "./day-part";

const at = (time: string) => new Date(`2027-01-01T${time}:00+05:30`);

test("the greeting follows India's clock and never says night", () => {
  expect(dayPart(at("03:59"))).toBe("evening");
  expect(dayPart(at("04:00"))).toBe("morning");
  expect(dayPart(at("11:59"))).toBe("morning");
  expect(dayPart(at("12:00"))).toBe("afternoon");
  expect(dayPart(at("16:59"))).toBe("afternoon");
  expect(dayPart(at("17:00"))).toBe("evening");
  expect(dayPart(at("00:00"))).toBe("evening");
});

test("the weekday is the one in India", () => {
  expect(weekday(new Date("2026-12-31T18:29:00Z"))).toBe("Thursday");
  expect(weekday(new Date("2026-12-31T18:30:00Z"))).toBe("Friday");
});
