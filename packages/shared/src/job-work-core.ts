export const JOB_SEND_CREATE_SCOPE = "job-work.send.create";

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
  return Math.max(
    0,
    Math.floor(
      (Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) -
        Date.parse(`${date}T00:00:00Z`)) /
        86_400_000,
    ),
  );
}
