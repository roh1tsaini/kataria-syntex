import { describe, expect, test } from "bun:test";
import {
  components,
  DAY,
  expectedDailyChecks,
  parseSummary,
  SLOT,
  STALE_AFTER,
  utcDayWindow,
  type Summary,
} from "./summary";

const now = Date.parse("2026-10-29T12:00:00.000Z");
function sample(): Summary {
  return {
    generatedAt: new Date(now).toISOString(),
    monitorStart: new Date(now - SLOT).toISOString(),
    components: components.map((id) => ({
      id,
      lastCheck: new Date(now).toISOString(),
      healthy: true,
      days: [{ day: "2026-10-29", healthy: 1, observed: 1, expected: 145 }],
    })),
    incidents: [
      {
        component: "app_api",
        startedAt: new Date(now - SLOT).toISOString(),
        endedAt: new Date(now).toISOString(),
        previousCheck: new Date(now - 2 * SLOT).toISOString(),
      },
    ],
  };
}
describe("public status schema", () => {
  test("UTC day windows end on the snapshot day and count through its current slot", () => {
    const before = Date.parse("2026-11-21T23:59:59.999Z");
    const after = before + 1;
    const previousWindow = utcDayWindow(before);
    const nextWindow = utcDayWindow(after);
    expect(previousWindow).toHaveLength(90);
    expect(previousWindow.at(-1)).toBe("2026-11-21");
    expect(nextWindow).toEqual([...previousWindow.slice(1), "2026-11-22"]);
    expect(expectedDailyChecks("2026-11-21", before)).toBe(288);
    expect(expectedDailyChecks("2026-11-22", after)).toBe(1);
  });
  test("valid samples retain coverage while stale current state becomes unknown", () => {
    expect(parseSummary(sample(), now)).toEqual(sample());
    expect(
      parseSummary(sample(), now + STALE_AFTER + 1)?.components.every(
        (row) => row.healthy === null,
      ),
    ).toBe(true);
  });
  test.each([
    (v: Summary) => {
      v.generatedAt = "private-origin";
    },
    (v: Summary) => {
      v.generatedAt = new Date(now + DAY).toISOString();
    },
    (v: Summary) => {
      v.monitorStart = new Date(now + SLOT).toISOString();
    },
    (v: Summary) => {
      v.components.pop();
    },
    (v: Summary) => {
      v.components[1] = { ...v.components[0] };
    },
    (v: Summary) => {
      v.components[0].lastCheck = new Date(now + 1).toISOString();
    },
    (v: Summary) => {
      v.components[0].lastCheck = null;
    },
    (v: Summary) => {
      v.components[0].days[0].healthy = 2;
    },
    (v: Summary) => {
      v.components[0].days[0].observed = 200;
    },
    (v: Summary) => {
      v.components[0].days[0].expected = 288;
    },
    (v: Summary) => {
      v.components[0].days[0].day = "2026-02-31";
    },
    (v: Summary) => {
      v.components[0].days[0].day = "2026-01-01";
    },
    (v: Summary) => {
      v.components[0].days.push({ ...v.components[0].days[0] });
    },
    (v: Summary) => {
      v.incidents[0].startedAt = new Date(now + 1).toISOString();
    },
    (v: Summary) => {
      v.incidents[0].startedAt = new Date(now - 91 * DAY).toISOString();
    },
    (v: Summary) => {
      v.incidents[0].endedAt = new Date(now - 2 * SLOT).toISOString();
    },
    (v: Summary) => {
      v.incidents[0].previousCheck = new Date(now).toISOString();
    },
  ])("invalid or contradictory public data is rejected (%#)", (mutate) => {
    const value = sample();
    mutate(value);
    expect(parseSummary(value, now)).toBeNull();
  });
  test.each(
    [null, [], "secret", 1, {}, { components: new Array(100_000) }].map(
      (value) => ({ value }),
    ),
  )("untrusted shape is rejected", ({ value }) => {
    expect(parseSummary(value, now)).toBeNull();
  });
});
