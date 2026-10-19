/**
 * Runs electron-builder with the two-part release version.
 *
 * electron-builder and electron-updater require three-part semver, so this
 * script writes `.0` into package.json for the duration of the build and
 * restores the two-part release version afterwards. The packaged app carries
 * 0.41.0; artifact names and every UI keep 0.41 via KC_RELEASE_VERSION.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const pkgPath = resolve(root, "package.json");
const raw = readFileSync(pkgPath, "utf8");
const pkg = JSON.parse(raw) as { version?: unknown };
const version = typeof pkg.version === "string" ? pkg.version.trim() : "";

if (!/^\d+\.\d+$/.test(version)) {
  console.error(
    `apps/app/package.json version must be two numeric parts (0.41). Got: "${version}"`,
  );
  process.exit(1);
}

const normalized = raw.replace(/("version"\s*:\s*)"[^"]*"/, `$1"${version}.0"`);
if (normalized === raw) {
  console.error("Could not find the version field in package.json.");
  process.exit(1);
}

function restore(): void {
  try {
    writeFileSync(pkgPath, raw);
  } catch {
    // Best effort: a failed restore fails the next build loudly.
  }
}

process.on("exit", restore);

try {
  writeFileSync(pkgPath, normalized);
  const result = spawnSync(
    "bunx",
    ["electron-builder", ...process.argv.slice(2)],
    {
      cwd: root,
      stdio: "inherit",
      env: { ...process.env, KC_RELEASE_VERSION: version },
      shell: process.platform === "win32",
    },
  );

  if (result.error) {
    console.error(result.error.message);
    process.exitCode = 1;
  } else {
    process.exitCode = result.status ?? 1;
  }
} finally {
  restore();
}
