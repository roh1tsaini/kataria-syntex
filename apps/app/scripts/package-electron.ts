/**
 * Runs electron-builder with the two-part release version.
 *
 * electron-builder and electron-updater require three-part semver, so this
 * script writes `.0` into package.json for the duration of the build and
 * restores the two-part release version afterwards. The packaged app carries
 * 0.43.0; artifact names and every UI keep 0.43 via KC_RELEASE_VERSION.
 */
import { spawnSync } from "node:child_process";
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const pkgPath = resolve(root, "package.json");
const raw = readFileSync(pkgPath, "utf8");
const pkg = JSON.parse(raw) as { version?: unknown };
const version = typeof pkg.version === "string" ? pkg.version.trim() : "";

if (!/^\d+\.\d+$/.test(version)) {
  console.error(
    `apps/app/package.json version must be two numeric parts (0.43). Got: "${version}"`,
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

/**
 * Unpacked output directories electron-builder creates per target. Only the
 * ones that exist are checked, so a Windows job never demands mac output.
 */
const unpackedDirs = [
  "win-unpacked",
  "win-arm64-unpacked",
  "mac",
  "mac-arm64",
  "mac-universal",
  "linux-unpacked",
  "linux-arm64-unpacked",
];

/** macOS keeps resources inside the .app bundle, not next to it. */
function resourcesDirFor(name: string, appOutDir: string): string | null {
  if (!name.startsWith("mac")) return resolve(appOutDir, "resources");
  const appBundle = readdirSync(appOutDir, { withFileTypes: true }).find(
    (entry) => entry.isDirectory() && entry.name.endsWith(".app"),
  );
  return appBundle
    ? resolve(appOutDir, appBundle.name, "Contents", "Resources")
    : null;
}

/**
 * electron-builder emits app-update.yml only when a publish block exists.
 * Without it every installed build fails its first update download, so a
 * missing file must fail the release build instead of shipping.
 */
function assertAppUpdateConfig(): void {
  const missing: string[] = [];
  let checked = 0;
  for (const name of unpackedDirs) {
    const appOutDir = resolve(root, "release", name);
    if (!existsSync(appOutDir) || !statSync(appOutDir).isDirectory()) continue;
    const resourcesDir = resourcesDirFor(name, appOutDir);
    if (resourcesDir === null) continue;
    checked += 1;
    const config = resolve(resourcesDir, "app-update.yml");
    if (!existsSync(config)) missing.push(config);
  }
  if (missing.length > 0) {
    console.error(
      [
        "app-update.yml missing from packaged output:",
        ...missing.map((file) => `  ${file}`),
        "electron-builder emits it only when electron-builder.yml has a publish block.",
      ].join("\n"),
    );
    process.exitCode = 1;
    return;
  }
  if (checked === 0) {
    // A successful builder run with no recognized unpacked output means this
    // check verified nothing. Publishing that would ship builds whose first
    // update download fails, so treat it as a release failure instead.
    console.error(
      "No recognized unpacked app directory under release, so app-update.yml " +
        "could not be verified; refusing to publish.",
    );
    process.exitCode = 1;
  }
}

const args = process.argv.slice(2);
// The publish block exists only to make electron-builder write app-update.yml.
// CI uploads artifacts to R2 itself, but electron-builder auto-publishes when
// CI detects a publish config, so publishing stays off unless explicitly asked
// for. --publish never still writes app-update.yml and the update metadata.
if (
  !args.some(
    (arg) =>
      arg === "--publish" || arg.startsWith("--publish=") || arg === "-p",
  )
) {
  args.push("--publish", "never");
}

try {
  writeFileSync(pkgPath, normalized);
  const result = spawnSync("bunx", ["electron-builder", ...args], {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, KC_RELEASE_VERSION: version },
    shell: process.platform === "win32",
  });

  if (result.error) {
    console.error(result.error.message);
    process.exitCode = 1;
  } else if (result.status === 0) {
    assertAppUpdateConfig();
  } else {
    process.exitCode = result.status ?? 1;
  }
} finally {
  restore();
}
