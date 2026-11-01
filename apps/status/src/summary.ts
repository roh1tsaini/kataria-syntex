export const components = [
  "app_frontend",
  "app_api",
  "web_frontend",
  "web_inquiry",
] as const;
export type Component = (typeof components)[number];
export const SLOT = 300_000;
export const DAY = 86_400_000;
export const STALE_AFTER = 3 * SLOT;
export const MAX_SUMMARY_BYTES = 65_536;
export type Summary = {
  generatedAt: string;
  monitorStart: string | null;
  components: {
    id: Component;
    lastCheck: string | null;
    healthy: boolean | null;
    days: {
      day: string;
      healthy: number;
      observed: number;
      expected: number;
    }[];
  }[];
  incidents: {
    component: Component;
    startedAt: string;
    endedAt: string | null;
    previousCheck: string | null;
  }[];
};

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function timestamp(value: unknown): value is string {
  if (typeof value !== "string" || value.length !== 24) return false;
  const number = Date.parse(value);
  return Number.isFinite(number) && new Date(number).toISOString() === value;
}
function count(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= 288
  );
}
function component(value: unknown): value is Component {
  return components.some((id) => id === value);
}

/** Reconstruct the public shape so unexpected/private fields never pass through. */
export function parseSummary(value: unknown, now = Date.now()): Summary | null {
  if (
    !object(value) ||
    !timestamp(value.generatedAt) ||
    Date.parse(value.generatedAt) > now + SLOT ||
    !(value.monitorStart === null || timestamp(value.monitorStart)) ||
    (value.monitorStart !== null &&
      Date.parse(value.monitorStart) > Date.parse(value.generatedAt)) ||
    !Array.isArray(value.components) ||
    value.components.length !== components.length ||
    !Array.isArray(value.incidents) ||
    value.incidents.length > 100
  )
    return null;
  const output: Summary = {
    generatedAt: value.generatedAt,
    monitorStart: value.monitorStart,
    components: [],
    incidents: [],
  };
  const seen = new Set<Component>();
  const lastDay = value.generatedAt.slice(0, 10);
  const firstDay = new Date(
    Math.floor(Date.parse(value.generatedAt) / DAY) * DAY - 89 * DAY,
  )
    .toISOString()
    .slice(0, 10);
  for (const row of value.components) {
    if (
      !object(row) ||
      !component(row.id) ||
      seen.has(row.id) ||
      !(row.lastCheck === null || timestamp(row.lastCheck)) ||
      !(row.healthy === null || typeof row.healthy === "boolean") ||
      (row.lastCheck === null && row.healthy !== null) ||
      (row.lastCheck !== null &&
        Date.parse(row.lastCheck) > Date.parse(value.generatedAt)) ||
      !Array.isArray(row.days) ||
      row.days.length > 90
    )
      return null;
    seen.add(row.id);
    const days: Summary["components"][number]["days"] = [];
    const seenDays = new Set<string>();
    for (const day of row.days) {
      if (
        !object(day) ||
        typeof day.day !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(day.day) ||
        !Number.isFinite(Date.parse(`${day.day}T00:00:00.000Z`)) ||
        new Date(`${day.day}T00:00:00.000Z`).toISOString().slice(0, 10) !==
          day.day ||
        day.day < firstDay ||
        day.day > lastDay ||
        seenDays.has(day.day) ||
        !count(day.healthy) ||
        !count(day.observed) ||
        !count(day.expected) ||
        day.expected !==
          Math.min(
            288,
            Math.floor(
              (Math.floor(Date.parse(value.generatedAt) / SLOT) * SLOT -
                Date.parse(`${day.day}T00:00:00.000Z`)) /
                SLOT,
            ) + 1,
          ) ||
        day.healthy > day.observed ||
        day.observed > day.expected
      )
        return null;
      seenDays.add(day.day);
      days.push({
        day: day.day,
        healthy: day.healthy,
        observed: day.observed,
        expected: day.expected,
      });
    }
    const checked = row.lastCheck === null ? null : Date.parse(row.lastCheck);
    output.components.push({
      id: row.id,
      lastCheck: row.lastCheck,
      healthy:
        checked === null || now - checked > STALE_AFTER ? null : row.healthy,
      days,
    });
  }
  for (const row of value.incidents) {
    if (
      !object(row) ||
      !component(row.component) ||
      !timestamp(row.startedAt) ||
      !(row.endedAt === null || timestamp(row.endedAt)) ||
      !(row.previousCheck === null || timestamp(row.previousCheck)) ||
      Date.parse(row.startedAt) > Date.parse(value.generatedAt) ||
      Date.parse(row.startedAt) <
        Math.floor(Date.parse(value.generatedAt) / SLOT) * SLOT - 90 * DAY ||
      (row.endedAt !== null &&
        (Date.parse(row.endedAt) < Date.parse(row.startedAt) ||
          Date.parse(row.endedAt) > Date.parse(value.generatedAt))) ||
      (row.previousCheck !== null &&
        Date.parse(row.previousCheck) >= Date.parse(row.startedAt))
    )
      return null;
    output.incidents.push({
      component: row.component,
      startedAt: row.startedAt,
      endedAt: row.endedAt,
      previousCheck: row.previousCheck,
    });
  }
  return output;
}
