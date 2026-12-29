/**
 * Ties the Android screens to the APK they need, with nothing to remember.
 *
 * `apps/android/native-lock.json` holds a fingerprint of the native Android code
 * and the app version that last changed it. The pre-commit hook rewrites it when
 * the fingerprint moves and raises `minNativeVersionCode` in the same commit, so
 * phones get that APK offered before screens that rely on it. CI checks both.
 *
 *   bun scripts/ci/native-lock.ts          check
 *   bun scripts/ci/native-lock.ts --write  update both files when needed
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const LOCK = "apps/android/native-lock.json";
const PACKAGE = "apps/app/package.json";

export type NativeLock = { version: string; fingerprint: string };

/** Native inputs only: the web bundle and tooling never need a new APK. */
export function isNativeFile(file: string): boolean {
  if (file === "apps/android/capacitor.config.ts") return true;
  return (
    file.startsWith("apps/android/android/") && !file.endsWith("/.gitignore")
  );
}

/** Resolved native plugin versions, as bun.lock records them. */
export function nativePackages(lockfile: string): string[] {
  const found = lockfile.matchAll(
    /^\s+"(@capacitor\/(?!cli)[^"]+|@capgo\/[^"]+)": \["([^"]+)"/gm,
  );
  return [...found].map((match) => match[2] ?? "").sort();
}

/** The same arithmetic as apps/android/android/app/build.gradle. */
export function versionCode(version: string): number {
  const match = /^(\d+)\.(\d+)$/.exec(version);
  if (!match) throw new Error(`version must be two numeric parts: ${version}`);
  return Number(match[1]) * 1_000_000 + Number(match[2]) * 1_000;
}

/** Blob ids from the index, so Windows line endings never change the answer. */
export function fingerprint(root: string): string {
  const git = spawnSync("git", ["ls-files", "-s", "-z", "apps/android"], {
    cwd: root,
    encoding: "utf8",
  });
  if (git.status !== 0) throw new Error("git ls-files failed");
  const files = git.stdout
    .split("\0")
    .flatMap((entry) => {
      const [meta = "", file = ""] = entry.split("\t");
      return isNativeFile(file) ? [`${file} ${meta.split(" ")[1]}`] : [];
    })
    .sort();
  const packages = nativePackages(readFileSync(join(root, "bun.lock"), "utf8"));
  if (files.length === 0 || packages.length === 0)
    throw new Error("No native Android inputs found");
  return createHash("sha256")
    .update([...files, ...packages].join("\n"))
    .digest("hex");
}

export function lockProblem(
  lock: NativeLock,
  current: string,
  minNativeVersionCode: unknown,
): string | null {
  const fix = "Run: bun scripts/ci/native-lock.ts --write";
  if (lock.fingerprint !== current)
    return `Native Android code changed without a new APK requirement. ${fix}`;
  if (minNativeVersionCode !== versionCode(lock.version))
    return `minNativeVersionCode must be ${versionCode(lock.version)}, the APK that last changed native code. ${fix}`;
  return null;
}

function run(root: string, write: boolean): string | null {
  const read = (file: string) => readFileSync(join(root, file), "utf8");
  const manifest = read(PACKAGE);
  const app = JSON.parse(manifest) as {
    version: string;
    minNativeVersionCode: unknown;
  };
  let lock = JSON.parse(read(LOCK)) as NativeLock;
  const current = fingerprint(root);
  if (write) {
    if (lock.fingerprint !== current) {
      lock = { version: app.version, fingerprint: current };
      writeFileSync(join(root, LOCK), `${JSON.stringify(lock, null, 2)}\n`);
    }
    const floor = versionCode(lock.version);
    app.minNativeVersionCode = floor;
    writeFileSync(
      join(root, PACKAGE),
      manifest.replace(/("minNativeVersionCode":\s*)\d+/, `$1${floor}`),
    );
  }
  return lockProblem(lock, current, app.minNativeVersionCode);
}

if (import.meta.main) {
  const problem = run(
    resolve(import.meta.dir, "../.."),
    process.argv.includes("--write"),
  );
  if (problem) {
    console.error(`::error::${problem}`);
    process.exit(1);
  }
}
