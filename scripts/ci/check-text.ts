/**
 * Rejects the em dash character (U+2014) in every file git tracks.
 *
 * The repository writes plain English, so a comma, a colon, brackets or a new
 * sentence replaces that character. The check walks `git ls-files -z`, skips
 * binary files the way git does (a NUL byte in the first 8000 bytes), skips
 * `.env*` and `.dev.vars` paths before opening them, decodes UTF-8 and fails
 * with one line per occurrence and a short excerpt. The pre-commit hook and
 * the Pipeline `checks` job run it, so a commit that adds the character is
 * refused.
 *
 * The character is data here, so this file writes it as the escape sequence
 * \u2014 and never as itself.
 *
 * Usage: bun scripts/ci/check-text.ts
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The banned character, escaped so this file passes its own check. */
export const EM_DASH = "\u2014";

/** Git reads this many leading bytes to decide a file is binary. */
export const BINARY_SNIFF_BYTES = 8000;

export type TextFinding = {
  path: string;
  /** 1-based line number. */
  line: number;
  /** 1-based column of the character in that line. */
  column: number;
  /** A short slice of the line around the character. */
  excerpt: string;
};

export type CheckSummary = {
  findings: TextFinding[];
  /** Tracked paths examined as text. */
  checked: number;
  /** Tracked paths skipped as binary. */
  skippedBinary: string[];
  /** Tracked paths skipped as secrets, never opened. */
  skippedPrivate: string[];
  /** Tracked paths that could not be read at all. */
  unreadable: string[];
  /** Report lines, ready to print in order. */
  report: string[];
};

export type CheckOptions = {
  root: string;
  /** Tracked paths; defaults to `listTrackedFiles(root)`. */
  files?: string[];
  /** Report sink, so a test reads the lines instead of the console. */
  log?: (line: string) => void;
};

const DECODER = new TextDecoder("utf-8");

/** `.env*` and `.dev.vars*` at any depth: never opened, never reported. */
export function isPrivateEnvPath(path: string): boolean {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return name.startsWith(".env") || name.startsWith(".dev.vars");
}

/** Git's binary rule, so the check skips what git never diffs as text. */
export function isBinary(content: Uint8Array): boolean {
  const limit = Math.min(content.length, BINARY_SNIFF_BYTES);
  for (let index = 0; index < limit; index += 1) {
    if (content[index] === 0) return true;
  }
  return false;
}

/** Every occurrence in one decoded file, one finding per occurrence. */
export function findEmDashes(path: string, text: string): TextFinding[] {
  const findings: TextFinding[] = [];
  const lines = text.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index] ?? "";
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    let column = line.indexOf(EM_DASH);
    while (column !== -1) {
      findings.push({
        path,
        line: index + 1,
        column: column + 1,
        excerpt: excerpt(line, column),
      });
      column = line.indexOf(EM_DASH, column + 1);
    }
  }
  return findings;
}

/** Up to 30 characters either side, trimmed and marked where it was cut. */
function excerpt(line: string, column: number): string {
  const start = Math.max(0, column - 30);
  const end = Math.min(line.length, column + 31);
  const text = line.slice(start, end).trim();
  return `${start > 0 ? "..." : ""}${text}${end < line.length ? "..." : ""}`;
}

/** Tracked paths from `git ls-files -z`, so odd names keep their bytes. */
export function listTrackedFiles(root: string): string[] {
  const result = spawnSync("git", ["ls-files", "-z"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`git ls-files failed: ${result.stderr.trim()}`);
  }
  return result.stdout.split("\0").filter((path) => path !== "");
}

/** The file bytes, or null when the path cannot be read. */
function readTrackedFile(root: string, path: string): Uint8Array | null {
  try {
    return readFileSync(join(root, path));
  } catch {
    return null;
  }
}

/** Scans every tracked file and builds the report the entry point prints. */
export function checkTrackedFiles(options: CheckOptions): CheckSummary {
  const files = options.files ?? listTrackedFiles(options.root);
  const findings: TextFinding[] = [];
  const skippedBinary: string[] = [];
  const skippedPrivate: string[] = [];
  const unreadable: string[] = [];
  let checked = 0;
  for (const path of files) {
    if (isPrivateEnvPath(path)) {
      skippedPrivate.push(path);
      continue;
    }
    const content = readTrackedFile(options.root, path);
    if (content === null) {
      unreadable.push(path);
      continue;
    }
    if (isBinary(content)) {
      skippedBinary.push(path);
      continue;
    }
    checked += 1;
    findings.push(...findEmDashes(path, DECODER.decode(content)));
  }
  return {
    findings,
    checked,
    skippedBinary,
    skippedPrivate,
    unreadable,
    report: buildReport(findings, checked),
  };
}

/** Findings first, then the count and how to fix it. */
export function buildReport(
  findings: TextFinding[],
  checked: number,
): string[] {
  if (findings.length === 0) {
    return [`No em dash (U+2014) in ${plural(checked, "tracked text file")}.`];
  }
  const paths = new Set(findings.map((finding) => finding.path));
  return [
    ...findings.map(
      (finding) =>
        `${finding.path}:${finding.line}:${finding.column}: ${finding.excerpt}`,
    ),
    "",
    `Found the em dash (U+2014) ${plural(findings.length, "time")} in ${plural(paths.size, "file")} of ${plural(checked, "tracked text file")}.`,
    "Rewrite each one with a comma, a colon, brackets or a new sentence.",
    "Use the \\u2014 escape only where the character itself is data.",
  ];
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** Prints the report and returns the exit code the entry point uses. */
export function runCheck(options: CheckOptions): number {
  const summary = checkTrackedFiles(options);
  const log = options.log ?? ((line: string) => console.log(line));
  for (const line of summary.report) log(line);
  return summary.findings.length === 0 ? 0 : 1;
}

if (import.meta.main) {
  try {
    process.exit(runCheck({ root: process.cwd() }));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`check-text failed: ${message}`);
    process.exit(1);
  }
}
