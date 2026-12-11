export const JOB_SEND_CREATE_SCOPE = "job-work.send.create";
/**
 * One quality key per job send: typing and spacing are trimmed, and a send
 * without a denier buckets under "Unspecified" instead of a blank key.
 */
export function normalizeQualityKey(denier: string | null | undefined): string {
  const trimmed = denier?.trim() ?? "";
  return trimmed || "Unspecified";
}

/** India Standard Time never shifts: the shop's calendar is always UTC+05:30. */
const IST_OFFSET_MS = 330 * 60_000;

/**
 * The shop's calendar day, month and year for a moment in time. Cloudflare
 * Workers run on UTC, so local-time getters would lag IST between 18:30 and
 * midnight UTC and default the month or financial year to the day before.
 */
export function istCalendarParts(date: Date): {
  year: number;
  month: number;
  day: number;
} {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  return {
    year: ist.getUTCFullYear(),
    month: ist.getUTCMonth() + 1,
    day: ist.getUTCDate(),
  };
}

export function roundJobKg(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Expected return weight including any deliberate send allowance (e.g. +20 kg). */
export function jobSendExpectedReturnKg(
  sentNetKg: number,
  allowanceKg?: number | null,
): number {
  return roundJobKg(sentNetKg + (allowanceKg ?? 0));
}

/** Signed difference against the expected return target (0 means exact allowance target met). */
export function jobSendAllowanceDifferenceKg(
  receivedKnownNetKg: number,
  sentNetKg: number,
  allowanceKg?: number | null,
): number {
  return roundJobKg(
    receivedKnownNetKg - jobSendExpectedReturnKg(sentNetKg, allowanceKg),
  );
}

export function jobPendingDays(date: string, today = new Date()): number {
  const { year, month, day } = istCalendarParts(today);
  return Math.max(
    0,
    Math.floor(
      (Date.UTC(year, month - 1, day) - Date.parse(`${date}T00:00:00Z`)) /
        86_400_000,
    ),
  );
}
