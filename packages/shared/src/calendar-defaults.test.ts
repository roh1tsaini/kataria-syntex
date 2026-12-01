import { describe, expect, test } from "bun:test";
import {
  currentYearMonth,
  jobPendingDays,
  pvcFinancialYear,
} from "@kataria-syntex/shared";

/**
 * Cloudflare Workers run on UTC, so every business-calendar default reads the
 * shop's day in IST (UTC+05:30). Between 18:30 and 23:59 UTC the UTC calendar
 * is still the previous day, which used to default the month to March and the
 * PVC financial year to the year before.
 */
describe("business calendar defaults use IST", () => {
  test("the reconciliation month rolls over at 00:00 IST, not 00:00 UTC", () => {
    expect(currentYearMonth(new Date("2026-03-31T19:00:00Z"))).toBe("2026-04");
    expect(currentYearMonth(new Date("2026-03-31T18:29:59Z"))).toBe("2026-03");
    expect(currentYearMonth(new Date("2026-12-31T19:00:00Z"))).toBe("2027-01");
    expect(currentYearMonth(new Date("2026-04-30T18:29:59Z"))).toBe("2026-04");
  });

  test("the PVC financial year starts on 1 April IST", () => {
    expect(pvcFinancialYear(new Date("2026-03-31T19:00:00Z"))).toBe("2026-27");
    expect(pvcFinancialYear(new Date("2026-03-31T18:29:59Z"))).toBe("2025-26");
    expect(pvcFinancialYear(new Date("2027-03-31T19:00:00Z"))).toBe("2027-28");
  });

  test("pending job-work days count from the IST date", () => {
    // 00:30 IST on 1 April is still 31 March in UTC: one full day pending.
    expect(jobPendingDays("2026-03-31", new Date("2026-03-31T19:00:00Z"))).toBe(
      1,
    );
    expect(jobPendingDays("2026-03-31", new Date("2026-03-31T18:29:59Z"))).toBe(
      0,
    );
    expect(jobPendingDays("2026-04-01", new Date("2026-03-31T19:00:00Z"))).toBe(
      0,
    );
    // A future send date never reads as pending.
    expect(jobPendingDays("2026-05-01", new Date("2026-03-31T19:00:00Z"))).toBe(
      0,
    );
  });
});
