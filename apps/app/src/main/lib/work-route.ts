/** Job work registers that share the Job work tab under their own addresses. */
const JOB_WORK_REGISTERS = new Set([
  "/job-work/received",
  "/job-work/color-program",
  "/job-work/reconciliation",
]);

/** Job work registers share one workspace tab and have separate addresses. */
export function workTabPath(pathname: string): string {
  const path = pathname.replace(/\/+$/, "") || "/";
  return JOB_WORK_REGISTERS.has(path) ? "/job-work" : path;
}
