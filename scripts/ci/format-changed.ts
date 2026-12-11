/**
 * Format-checks only the files a push changed, which is what the pipeline's
 * `checks` lane uses unless the plan asks for a full repository check.
 *
 * Deleted paths are dropped (Prettier cannot read them) and `--ignore-unknown`
 * skips files it has no parser for, such as hook scripts and TOML. Bun passes
 * the names as arguments, so a path with a space or a special character stays
 * intact.
 *
 * Usage: bun scripts/ci/format-changed.ts
 *
 * Input (environment): CHANGED_FILES_JSON, the plan's changed-file JSON array.
 */
import { existsSync } from "node:fs";

/** The changed paths that still exist, in the order the plan listed them. */
export function existingPaths(
  changedFilesJson: string | undefined,
  exists: (path: string) => boolean = existsSync,
): string[] {
  const parsed: unknown = JSON.parse(changedFilesJson || "[]");
  if (!Array.isArray(parsed)) {
    throw new Error("CHANGED_FILES_JSON must be a JSON array of paths");
  }
  return parsed.filter(
    (path): path is string => typeof path === "string" && exists(path),
  );
}

function main(): void {
  const files = existingPaths(process.env.CHANGED_FILES_JSON);
  if (files.length === 0) {
    console.log("No changed files to format-check.");
    process.exit(0);
  }
  const result = Bun.spawnSync(
    ["bunx", "prettier", "--check", "--ignore-unknown", ...files],
    { stdio: ["inherit", "inherit", "inherit"] },
  );
  process.exit(result.exitCode ?? 1);
}

if (import.meta.main) main();
