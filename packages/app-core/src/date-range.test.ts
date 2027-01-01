import { expect, test } from "bun:test";
import {
  daysRange,
  rangeChoices,
  rangeDays,
  rangeLabel,
  suggestRanges,
} from "./date-range";

const TODAY = "2027-01-01";
const values = (text: string, today = TODAY) =>
  suggestRanges(text, today).map((item) => item.value);

test("ranges are whole inclusive days", () => {
  const cases: [string, string, string][] = [
    ["today", "2027-01-01", "2027-01-01"],
    ["yesterday", "2026-12-31", "2026-12-31"],
    ["last:7:days", "2026-12-26", "2027-01-01"],
    ["last:1:days", "2027-01-01", "2027-01-01"],
    ["last:2:weeks", "2026-12-19", "2027-01-01"],
    ["last:1:months", "2026-12-02", "2027-01-01"],
    ["this-month", "2027-01-01", "2027-01-01"],
    ["last-month", "2026-12-01", "2026-12-31"],
    ["month:2024-02", "2024-02-01", "2024-02-29"],
    ["fy:2026", "2026-04-01", "2027-03-31"],
  ];
  for (const [range, first, last] of cases)
    expect(rangeDays(range, TODAY)).toEqual({ first, last });
  expect(rangeDays("last:1:months", "2026-03-31")).toEqual({
    first: "2026-03-01",
    last: "2026-03-31",
  });
});

test("every date and unknown values read as no limit", () => {
  for (const range of [
    "all",
    "week",
    "days::",
    "last:x:days",
    "fy:",
    "month:1",
  ])
    expect(rangeDays(range, TODAY)).toBeNull();
  expect(rangeLabel("week")).toBe("Any date");
});

test("two picked days stand in order and may be open at one end", () => {
  expect(daysRange("2026-12-05", "2026-12-01")).toBe(
    "days:2026-12-01:2026-12-05",
  );
  expect(daysRange("", "")).toBe("all");
  expect(rangeLabel("days:2026-12-01:2026-12-05")).toBe("01 to 05 Dec 2026");
  expect(rangeLabel("days:2026-11-28:2026-12-31")).toBe(
    "28 Nov to 31 Dec 2026",
  );
  expect(rangeLabel("days:2025-12-28:2026-12-31")).toBe(
    "28 Dec 2025 to 31 Dec 2026",
  );
  expect(rangeLabel("days:2026-12-01:2026-12-01")).toBe("01 Dec 2026");
  expect(rangeLabel("days:2026-12-01:")).toBe("From 01 Dec 2026");
  expect(rangeLabel("days::2026-12-01")).toBe("Until 01 Dec 2026");
});

test("ready choices end with the three latest financial years", () => {
  expect(rangeChoices(TODAY).years.map((item) => item.label)).toEqual([
    "FY\u00a02026-27",
    "FY\u00a02025-26",
    "FY\u00a02024-25",
  ]);
  expect(rangeChoices("2027-04-01").years[0]?.value).toBe("fy:2027");
});

test("a typed number offers days, weeks and months", () => {
  expect(suggestRanges("30", TODAY).map((item) => item.label)).toEqual([
    "Last 30 days",
    "Last 30 weeks",
    "Last 30 months",
  ]);
  expect(values("1").map(rangeLabel)).toEqual([
    "Last 1 day",
    "Last 1 week",
    "Last 1 month",
  ]);
  expect(values("26")).toEqual([
    "last:26:days",
    "last:26:weeks",
    "last:26:months",
    "fy:2026",
  ]);
  expect(values("900")).toEqual(["last:900:days"]);
  expect(values("0")).toEqual([]);
});

test("a unit, a year, a month, a day and a range are understood", () => {
  expect(values("6 m")).toEqual(["last:6:months"]);
  expect(values("3w")).toEqual(["last:3:weeks"]);
  expect(values("last 10 days")).toEqual(["last:10:days"]);
  expect(values("2026-27")).toEqual(["fy:2026"]);
  expect(values("fy 25")).toEqual(["fy:2025"]);
  expect(values("2025")).toEqual(["fy:2025", "fy:2024"]);
  expect(values("dec")).toEqual(["month:2026-12", "month:2025-12"]);
  expect(values("dec 2025")).toEqual(["month:2025-12"]);
  expect(values("31/12/2026")).toEqual(["days:2026-12-31:2026-12-31"]);
  expect(values("31/12")).toEqual(["days:2026-12-31:2026-12-31"]);
  expect(values("31 dec")).toEqual(["days:2026-12-31:2026-12-31"]);
  expect(values("1 dec to 5 dec 2026")).toEqual(["days:2026-12-01:2026-12-05"]);
  expect(values("yes")).toEqual(["yesterday"]);
  expect(values("31/02/2026")).toEqual([]);
  expect(values("hello")).toEqual([]);
});
