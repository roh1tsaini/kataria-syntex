export const JOB_SEND_CREATE_SCOPE = "job-work.send.create";

export function roundJobKg(value: number): number {
  return Math.round(value * 1000) / 1000;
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
