/**
 * Version comparison for the update system: the server's
 * `update_required` gate and every client's "is a newer version out?"
 * check run this. Deliberately dependency-free and strict: versions come
 * from package.json, never from user input, so anything unparseable
 * counts as "oldest" and a force-update wins.
 *
 * Release versions have two parts (0.41). Electron's packaging and updater
 * require three, so those boundaries append `.0`; both forms compare equal.
 *
 * Returns a negative number when a < b, positive when a > b, 0 when equal.
 */
export function compareSemver(a: string, b: string): number {
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

/** Three-part form for electron-builder and electron-updater: 0.41 → 0.41.0. */
export function semverVersion(version: string): string {
  const trimmed = version.trim().replace(/^v/, "");
  return /^\d+\.\d+$/.test(trimmed) ? `${trimmed}.0` : trimmed;
}

/** Two-part release form for display and manifests: 0.41.0 → 0.41. */
export function releaseVersion(version: string): string {
  return version
    .trim()
    .replace(/^v/, "")
    .replace(/^(\d+\.\d+)\.0$/, "$1");
}

/**
 * `minAppVersion` when no breaking change has shipped: the package.json
 * default. `0.0` is truthy as a string, so any code that tests the raw value
 * (rather than the predicate below) treats "no floor" as a real one and arms
 * the blocking update dialog on every client.
 */
const NO_UPDATE_FLOOR = "0.0";

/**
 * True only when a minVersion value actually forces an update. Anything
 * absent or equal to the sentinel means "no floor": the caller must ignore
 * it rather than raise the undismissable update dialog.
 */
export function hasUpdateFloor(minVersion: string | null | undefined): boolean {
  if (typeof minVersion !== "string") return false;
  if (minVersion.trim() === "") return false;
  return compareSemver(minVersion, NO_UPDATE_FLOOR) > 0;
}

/**
 * True only when a floor actually applies to the build that is running:
 * a real floor AND one this build is below.
 *
 * A published manifest keeps carrying `minVersion` for every later release
 * (`minAppVersion` is never reset), so a floor that the running build already
 * satisfies must not raise the blocking dialog, because it has nothing to install.
 * The server's own `426` needs no such check: it measures the client's
 * announced version and only fires below the floor.
 */
export function floorAppliesTo(
  minVersion: string | null | undefined,
  runningVersion: string,
): boolean {
  if (typeof minVersion !== "string") return false;
  if (!hasUpdateFloor(minVersion)) return false;
  return compareSemver(minVersion, runningVersion) > 0;
}

function parse(v: string): [number, number, number] {
  const match = /^v?(\d+)\.(\d+)(?:\.(\d+))?$/.exec(v.trim());
  if (!match) return [0, 0, 0];
  const parts: [number, number, number] = [
    Number(match[1]),
    Number(match[2]),
    Number(match[3] ?? 0),
  ];
  return parts.every(Number.isSafeInteger) ? parts : [0, 0, 0];
}
