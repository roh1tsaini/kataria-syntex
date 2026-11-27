export class JobWorkError extends Error {
  constructor(
    public readonly code:
      | "invalid_job_work"
      | "return_correction_required"
      | "worker_send_closed"
      | "stock_unavailable"
      | "job_work_conflict"
      | "colour_program_revision_conflict"
      | "not_found"
      | "stock_already_moved",
  ) {
    super(code);
  }
}

export function jobConeBatches(
  cones: number | null,
  capacity: number | null,
): (number | null)[] {
  if (cones === null) return [null];
  const size = capacity ?? cones;
  if (Math.ceil(cones / size) > 200) throw new JobWorkError("invalid_job_work");
  return Array.from({ length: Math.ceil(cones / size) }, (_, i) =>
    Math.min(size, cones - i * size),
  );
}
