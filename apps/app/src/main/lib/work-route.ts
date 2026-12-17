/** The workspace tab a pathname belongs to: each register has one address. */
export function workTabPath(pathname: string): string {
  return pathname.replace(/\/+$/, "") || "/";
}
