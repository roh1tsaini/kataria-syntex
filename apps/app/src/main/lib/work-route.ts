/** Job work registers share one workspace tab and have separate addresses. */
export function workTabPath(pathname: string): string {
  const path = pathname.replace(/\/+$/, "") || "/";
  return path === "/job-work/receives" || path === "/job-work/hisab"
    ? "/job-work"
    : path;
}
